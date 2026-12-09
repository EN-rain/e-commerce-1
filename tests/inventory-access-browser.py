"""Offline storefront inventory, session-switch, and guest catalog checks."""
import os
import subprocess
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = r"""
import { createServer } from 'vite';
import { createServer as createHttpServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './src/server-app.ts';
import { localStore } from './studio/store.ts';

const auth = `
const observers = new Set();
const buyer = {uid:'fixture-buyer',email:'shopper@example.test',emailVerified:true};
const auth = {currentUser:null};
let roleEmail;
let initialEmitted = false;
function change(user) {
  initialEmitted = true;
  auth.currentUser = user;
  for (const notify of observers) notify(user);
}
window.__fakeInventoryAuth = {
  setAccount(kind,email=roleEmail) {
    roleEmail=email;
    change(kind==='guest' ? null : kind==='buyer' ? buyer :
      {uid:'fixture-staff',email,emailVerified:kind==='staff',getIdToken:async()=>'fixture-staff-token'});
  },
};
export const getAuth = () => auth; export const connectAuthEmulator=()=>{};
export class GoogleAuthProvider { setCustomParameters(){} }
export const signInWithPopup = async () => {change(buyer);return {user:buyer}};
export const signOut = async () => change(null);
export const onIdTokenChanged = (_auth, notify) => {
  observers.add(notify);
  window.__fakeInventoryAuth.ready=true;
  if (initialEmitted) queueMicrotask(() => notify(auth.currentUser));
  return () => observers.delete(notify);
};
`;
const firestore = `
window.__inventoryReads=[];
export const getFirestore = () => ({}); export const connectFirestoreEmulator=()=>{};
export const doc = (_db,path,id) => ({path,id});
export const collection = (_db,path) => ({path});
export const getDocFromServer = async () => ({exists:()=>false});
export const limit = (n) => ({n});
export const orderBy = (...args) => ({args});
export const where = (_name,_op,uid) => ({uid});
export const query = (ref,...clauses) => ({...ref,uid:clauses.find(c=>c.uid)?.uid});
const noWrites = () => {throw Error('Writes disabled in UI fixture')};
export {noWrites as runTransaction,noWrites as setDoc,noWrites as updateDoc,noWrites as writeBatch};
export const serverTimestamp = () => null;
function order(uid,number) {
  return {id:number,data:()=>({
    userId:uid,orderNumber:number,customerName:'Fixture',carrierName:'UPS',trackingCode:'TRACK',
    shippingAddress:{line1:'Example address',city:'Example City',countryName:'US'},
    totalLocal:20,currency:'USD',paymentProvider:'stripe',paymentMode:'sandbox',
    paymentReference:'fixture-payment',status:'confirmed',items:[],
  })};
}
export const onSnapshot = (ref, ...args) => {
  const notify=args.find(a=>typeof a==='function');
  if(ref.path==='admins'){
    const t=setTimeout(()=>notify({exists:()=>ref.id==='fixture-staff',metadata:{fromCache:false,hasPendingWrites:false}}),1);
    return ()=>clearTimeout(t);
  }
  window.__inventoryReads.push({path:ref.path,uid:ref.uid});
  const t=setTimeout(()=>{
    // The owner query deliberately receives an extra fixture row so the view's
    // scope check is exercised independently of Firestore's existing rules.
    const own = order('fixture-buyer','BUYER-ORDER');
    const other = order('fixture-other','STAFF-ONLY-ORDER');
    notify({docs:ref.path==='orders' ? [own,other] : [],empty:ref.path!=='orders'});
  },150);
  return ()=>clearTimeout(t);
};
`;
const modules = {
  'firebase/app':'export const initializeApp=()=>({});',
  'firebase/auth':auth,
  'firebase/app-check':'export class ReCaptchaEnterpriseProvider{}; export const initializeAppCheck=()=>({}); export const getToken=async()=>({token:"fixture"});',
  'firebase/firestore':firestore,
};
const s = await new Promise(resolve=>{
  const server=createHttpServer().listen(0,'127.0.0.1',()=>resolve(server));
});
const origin='http://127.0.0.1:'+s.address().port;
const fixtureApp=createApp({local:true,origin,store:localStore(':memory:')});
s.on('request',fixtureApp);
const vite=await createServer({
  logLevel:'silent',cacheDir:mkdtempSync(join(tmpdir(),'soraia-inventory-vite-')),
  server:{middlewareMode:true,hmr:false},appType:'spa',
  optimizeDeps:{exclude:Object.keys(modules)},
  plugins:[{
    name:'soraia-inventory-fixture',enforce:'pre',
    resolveId(id){if(Object.hasOwn(modules,id)) return '\0inventory:'+id},
    load(id){if(id.startsWith('\0inventory:')) return modules[id.slice('\0inventory:'.length)]},
  }],
});
fixtureApp.use(vite.middlewares);
console.log(origin);
"""

server = subprocess.Popen(
    ['node', '--import', 'tsx', '--input-type=module', '-e', FIXTURE],
    cwd=ROOT, stdout=subprocess.PIPE, text=True,
)
try:
    base = server.stdout.readline().strip()
    assert base.startswith('http://127.0.0.1:'), base
    with sync_playwright() as pw:
        chrome = Path(os.environ.get('PROGRAMFILES', ''))/'Google/Chrome/Application/chrome.exe'
        browser = pw.chromium.launch(headless=True, executable_path=str(chrome) if chrome.is_file() else None)
        ctx = browser.new_context(viewport={'width': 1280, 'height': 860})
        requested = []

        def stop_offline(route):
            requested.append(route.request.url)
            return route.continue_() if route.request.url.startswith(base+'/') else route.abort()

        ctx.route('**/*', stop_offline)
        page = ctx.new_page()
        page.goto(base+'/inventory')
        page.wait_for_function('window.__fakeInventoryAuth?.ready')
        page.locator('[role="presentation"].fixed').first.wait_for(state='detached')

        def account(kind):
            page.evaluate(
                """async (kind) => {
                  window.__fakeInventoryAuth.setAccount(kind,'inventory@example.test');
                }""", kind,
            )

        def inventory_links():
            return page.get_by_text('Inventory', exact=True)

        def is_hidden():
            expect(inventory_links()).to_have_count(0)
            expect(page.get_by_role('heading', name='Studio Stock & Fulfillment')).to_have_count(0)

        is_hidden()  # Firebase hasn't reported any identity yet.
        account('guest')
        is_hidden()
        assert not any('InventoryAdminView' in url for url in requested)
        assert page.request.get(base+'/admin').text() == page.request.get(base+'/robots.txt').text()
        assert page.request.get(base+'/api/catalog/products').json()['products']
        page.locator('#navbar-bag-button').click()
        expect(page.locator('[aria-label="Shopping Bag and Global Checkout"]')).to_be_visible()
        page.get_by_role('button', name='Close drawer').click()
        page.get_by_role('button', name='Orders', exact=True).first.click()
        page.get_by_role('button', name='Sign in with Google').click()
        expect(page.get_by_text('BUYER-ORDER', exact=True)).to_be_visible()
        expect(page.get_by_text('STAFF-ONLY-ORDER', exact=True)).to_have_count(0)
        is_hidden()
        account('unverified')
        is_hidden()
        assert not any('InventoryAdminView' in url for url in requested)
        assert not page.evaluate("window.__inventoryReads.some(r => r.path==='inventoryLogs')")
        account('staff')
        expect(inventory_links()).to_have_count(3)  # desktop, compact navigation and footer
        expect(page.get_by_text('STAFF-ONLY-ORDER', exact=True)).to_be_visible()
        account('buyer')
        expect(page.get_by_text('STAFF-ONLY-ORDER', exact=True)).to_have_count(0)
        expect(page.get_by_text('BUYER-ORDER', exact=True)).to_be_visible()
        is_hidden()
        account('staff')
        page.get_by_role('navigation', name='Primary', exact=True).get_by_role('button', name='Inventory').click()
        expect(page.get_by_role('heading', name='Studio Stock & Fulfillment')).to_be_visible()
        assert any('InventoryAdminView' in url for url in requested)
        assert page.evaluate("window.__inventoryReads.some(r => r.path==='inventoryLogs')")
        assert not any('/api/inventory/operations' in url for url in requested)
        ops_calls = []
        def ops_fixture(route):
            from urllib.parse import urlsplit, parse_qs
            args = parse_qs(urlsplit(route.request.url).query)
            assert route.request.headers.get('authorization') == 'Bearer fixture-staff-token'
            ops_calls.append(args)
            if args['view'] != ['payments']:
                return route.fulfill(status=503, json={'error': 'Fixture unavailable'})
            next_token = 'payments.1.' + 'a' * 64
            again = 'after' in args
            if again:
                assert args['after'] == [next_token]
            route.fulfill(json={'view':'payments', 'checkedAt':1731000000000, 'entries':[] if again else [
                {'reference':'SOR-0123456789AB','summary':'Paid checkout could not be fulfilled','at':1731000000000}],
                'more':not again, 'next':None if again else next_token})
        page.route('**/api/inventory/operations?*', ops_fixture)
        ops = page.get_by_role('region', name='Operations review')
        expect(ops).to_be_visible()
        expect(ops.get_by_text('Queue not checked yet.')).to_be_visible()
        ops.get_by_role('button', name='Check queue').click()
        expect(ops.get_by_text('SOR-0123456789AB')).to_be_visible()
        ops.get_by_role('button', name='Next page').click()
        expect(ops.get_by_text('No matching records on this page.')).to_be_visible()
        ops.get_by_role('combobox').select_option('taxReview')
        ops.get_by_role('button', name='Check queue').click()
        expect(ops.get_by_text('Operations data could not be loaded. Please retry.')).to_be_visible()
        expect(ops.get_by_text('SOR-0123456789AB')).to_have_count(0)
        assert len(ops_calls) == 3
        page.set_viewport_size({'width': 390, 'height': 844})
        expect(page.get_by_role('button', name='Inventory', exact=True).first).to_be_visible()
        account('guest')
        is_hidden()
        expect(page.get_by_role('region', name='Operations review')).to_have_count(0)
        expect(page.locator('#wardrobe-rail')).to_be_visible()
        ctx.close()
        browser.close()
        print('PASS unresolved auth, guest/buyer/unverified roles, staff inventory, scope changes, and public catalog')
finally:
    server.terminate()
    server.wait(timeout=15)
