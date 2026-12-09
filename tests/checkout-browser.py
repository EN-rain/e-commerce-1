"""Real checkout drawer, guest hosted redirect and return. Browser/API data are isolated fixtures."""
from pathlib import Path
import os, subprocess, json
from playwright.sync_api import sync_playwright, expect
ROOT = Path(__file__).resolve().parents[1]
FIXTURE = r"""
import {createServer} from 'vite';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const item={sku:'FIXTURE',productId:'fixture',name:'Fixture Garment',size:'M',colorwayId:'navy',colorwayName:'Navy',quantity:1,unitPriceUsd:20,imageUrl:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'};
const mock=`
  const item=${JSON.stringify(item)};
  export const useStore=()=>({user:null,products:[],cart:[item],cartCount:1,cartSubtotalUsd:20,updateCartQuantity(){},removeFromCart(){},clearCart(){sessionStorage.setItem('cleared-count',String(1+Number(sessionStorage.getItem('cleared-count')||0)))},currency:'USD',formatUsd:n=>'$'+n,paymentConfig:{enabled:true,sandboxPromo:true,providers:{stripe:true,paypal:true},mode:'test',countryCode:'PH'},authReady:true});
`;
const vite=await createServer({configFile:false,logLevel:'silent',cacheDir:mkdtempSync(join(tmpdir(),'soraia-checkout-vite-')), server:{host:'127.0.0.1',port:0,hmr:false},esbuild:{jsx:'automatic'},plugins:[{
 name:'fixture',enforce:'pre',
 configureServer(s){s.middlewares.use((req,res,next)=>{if(req.url?.split('?')[0]==='/'){res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script type="module" src="/fixture-entry.js"></script>');return}next()})},
 resolveId(id,importer){if(id==='/fixture-entry.js')return id;if(importer?.includes('CartCheckoutDrawer')&&id==='../context/StoreContext')return '/fixture-store.js';if(importer?.includes('CartCheckoutDrawer')&&id==='../firebase')return '/fixture-firebase.js'},
 load(id){if(id==='/fixture-entry.js')return "import React from 'react';import {createRoot} from 'react-dom/client';import {CartCheckoutDrawer} from '/src/components/CartCheckoutDrawer.tsx';createRoot(document.querySelector('#root')).render(React.createElement(CartCheckoutDrawer,{open:true,onClose:()=>{},onViewOrders:()=>{}}));";if(id==='/fixture-store.js')return mock;if(id==='/fixture-firebase.js')return "export const getStorefrontProofHeaders=async()=>({'X-Firebase-AppCheck':'fixture'});"}
}]});
await vite.listen();console.log('http://127.0.0.1:'+vite.httpServer.address().port);
"""
server=subprocess.Popen(['node','--input-type=module','-e',FIXTURE],cwd=ROOT,stdout=subprocess.PIPE,text=True)
try:
    base=server.stdout.readline().strip()
    assert base.startswith('http://127.0.0.1:'),base
    with sync_playwright() as pw:
        chrome=Path(os.environ.get('PROGRAMFILES',''))/'Google/Chrome/Application/chrome.exe'
        b=pw.chromium.launch(headless=True,executable_path=str(chrome) if chrome.is_file() else None)
        ctx=b.new_context()
        events=[]; ref={}
        def local(r):
            q=r.request
            if not q.url.startswith(base+'/'):return r.abort()
            if '/api/checkout/' not in q.url:return r.continue_()
            path=q.url.split('/api/checkout/')[1]; data=q.post_data_json; events.append(path)
            assert q.headers.get('x-firebase-appcheck')=='fixture'
            if path=='quote':
                assert data['address']['countryCode']=='PH' and data['items'][0]['expectedPriceCents']==2000
                result={'subtotalCents':2000,'rates':[{'id':'quote','carrierName':'Carrier','serviceName':'Standard','etaDays':'3 days','shippingCents':400,'taxCents':150,'includedTaxCents':0}]}
            elif path=='start':
                assert data['provider']=='stripe' and data['quoteId']=='quote';ref['nonce']=data['nonce'];assert len(ref['nonce'])==64
                # The provider is simulated only in this isolated test. Return alone must not report paid.
                result={'url':base+'/?checkout=return'}
            else:
                assert path in ('capture','status') and data['nonce']==ref['nonce']
                result={'state':'confirmed','orderNumber':'SOR-DEMO','totalCents':2550,'expired':False,'mode':'test'}
            return r.fulfill(json=result)
        ctx.route('**/*',local)
        page=ctx.new_page()
        page.goto(base)
        page.get_by_role('button',name='Proceed to checkout').click()
        expect(page.get_by_text('Guest checkout',exact=False)).to_be_visible()
        for k,v in [('Receipt email','buyer@example.test'),('Recipient name','Test User'),('Street address','1 Test St'),('City','Test City'),('Postal code','1000')]:
            page.get_by_label(k,exact=True).fill(v)
        assert events==[],events
        page.get_by_role('button',name='Get shipping and tax').click()
        expect(page.get_by_text('Total $25.50 USD',exact=True)).to_be_visible()
        assert page.locator('input[autocomplete^="cc-"]').count()==0
        page.get_by_role('button',name='Continue to Stripe').click()
        expect(page.get_by_text('Order confirmed',exact=True)).to_be_visible()
        expect(page.get_by_text('SOR-DEMO',exact=False)).to_be_visible()
        assert events==['quote','start','capture'],events
        assert page.evaluate("sessionStorage.getItem('cleared-count')")=='1'
        page.reload()
        expect(page.get_by_text('Order confirmed',exact=True)).to_be_visible()
        assert events[-1]=='status' and page.evaluate("sessionStorage.getItem('cleared-count')")=='1'
        print('PASS: offline guest quote, hosted redirect, verified return, replay-safe bag cleanup.')
        ctx.close()
        # A separate rehearsal must neither submit a customer order nor clear their bag.
        ctx=b.new_context(); used=[]; nonce={}
        def promo_route(r):
            if not r.request.url.startswith(base+'/'):return r.abort()
            if '/api/checkout/' not in r.request.url:return r.continue_()
            path=r.request.url.split('/api/checkout/')[1]; data=r.request.post_data_json;used.append(path)
            if path=='promo/quote':
                if data['promoCode']=='WRONG':return r.fulfill(status=400,json={'error':'That promo code is not available.'})
                assert data['promoCode']=='SORAIA-TEST-100' and data['items'][0]['expectedPriceCents']==2000
                out={'subtotalCents':2000,'discountCents':2000,'totalCents':0,'authorizationCents':100}
            elif path=='promo/start':
                nonce['id']=data['nonce'];assert len(nonce['id'])==64
                out={'url':base+'/?checkout=promo-return'}
            elif path=='promo/status':
                assert data=={'nonce':nonce['id']};out={'state':'voided','totalCents':0,'chargedCents':0,'authorizationCents':100}
            else:raise AssertionError('Unexpected customer order API: '+path)
            return r.fulfill(json=out)
        ctx.route('**/*',promo_route); p=ctx.new_page();p.goto(base)
        p.get_by_role('button',name='Proceed to checkout').click()
        field=p.get_by_label('Promo code (optional)');field.fill('WRONG');p.get_by_role('button',name='Apply code').click()
        expect(p.get_by_role('alert')).to_have_text('That promo code is not available.')
        p.get_by_role('button',name='Remove code').click();expect(p.get_by_label('Receipt email',exact=True)).to_be_visible()
        field.fill('SORAIA-TEST-100');p.get_by_role('button',name='Apply code').click()
        expect(p.get_by_text('Order total $0.00 USD.',exact=False)).to_be_visible()
        expect(p.get_by_text('Use a Stripe test card only',exact=False)).to_be_visible()
        assert p.get_by_label('Receipt email',exact=True).count()==0
        p.get_by_role('button',name='Test $1 authorization with Stripe').click()
        expect(p.get_by_text('Test complete: $1 authorization released')).to_be_visible()
        assert used[:3]==['promo/quote','promo/quote','promo/start'] and set(used[3:])=={'promo/status'},used
        assert p.evaluate("sessionStorage.getItem('cleared-count')") is None
        p.get_by_role('button',name='Back to bag').click();expect(p.get_by_text('Fixture Garment')).to_be_visible()
        print('PASS: optional promo, invalid-code recovery, free test cart, released simulated hold, no order or bag change.')
        ctx.close();b.close()
finally:
    server.terminate();server.wait(timeout=15)
