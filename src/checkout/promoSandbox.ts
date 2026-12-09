// Local payment rehearsal. This module deliberately has no Firestore, order,
// inventory, fulfillment, customer-email, capture, or refund dependency.
import {createHash, timingSafeEqual} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {resolve,dirname} from 'node:path';
import {createRequire} from 'node:module';
import Stripe from 'stripe';
import {GARMENT_SIZES,type Product} from '../data/catalog.ts';
import type {Request} from 'express';

const CODE='SORAIA-TEST-100'; // A local test fixture, never an authorization credential.
const HOLD=100, MAX_PER_HOUR=12;
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
export class PromoError extends Error {constructor(public status:number,message:string){super(message)}}
function assert(ok:unknown,status:number,msg:string):asserts ok{if(!ok)throw new PromoError(status,msg)}
const invalid='That promo code is not available.';
type Settings={origin:string;key:string;signingSecret:string};
export function promoSettings(e:NodeJS.ProcessEnv=process.env):Settings|null {
 if(e.SORAIA_TEST_PROMO_ENABLED!=='1'||!['development','test'].includes(e.NODE_ENV??'')||e.VERCEL||e.SORAIA_PAYMENT_MODE!=='test')return null;
 const origin=e.SORAIA_CHECKOUT_ORIGIN??'',key=e.SORAIA_TEST_PROMO_STRIPE_KEY??'',signingSecret=e.SORAIA_TEST_PROMO_WEBHOOK_SECRET??'';
 try{const u=new URL(origin);if(u.origin!==origin||u.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(u.hostname))return null}catch{return null}
 return /^sk_test_[a-zA-Z0-9_]+$/.test(key)&&/^whsec_[a-zA-Z0-9_]+$/.test(signingSecret)?{origin,key,signingSecret}:null;
}
export function localPromoRequest(req:Request,settings=promoSettings()){
 return !!settings && ['::1','127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??'') && req.get('host')===new URL(settings.origin).host && (!req.get('origin')||req.get('origin')===settings.origin) && !req.get('x-forwarded-for') && !req.get('forwarded');
}
export function promoCode(code:unknown){
 const norm=typeof code==='string'&&code.length<=64?code.trim().toUpperCase():'';
 assert(timingSafeEqual(Buffer.from(digest(norm)),Buffer.from(digest(CODE))),400,invalid);
}
export function promoQuote(items:any,products:Product[]){
 assert(Array.isArray(items)&&items.length>0&&items.length<=25,400,'Choose between 1 and 25 variants.');
 const seen=new Set<string>();
 const lines=items.map(x=>{
  const p=products.find(i=>i.id===x?.productId),c=p?.colorways.find(i=>i.id===x?.colorwayId),qty=x?.quantity,price=Math.round(Number(p?.priceUsd)*100);
  assert(p&&c&&GARMENT_SIZES.includes(x?.size)&&Number.isSafeInteger(qty)&&qty>=1&&qty<=20&&Number.isSafeInteger(price)&&price>0&&price===x.expectedPriceCents,409,'Refresh the bag before testing.');
  const line=JSON.stringify([p.id,c.id,x.size]);assert(!seen.has(line),400,'Duplicate variant.');seen.add(line);
  return {productId:p.id,colorwayId:c.id,size:x.size,quantity:qty,unitPriceCents:price};
 }).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 const subtotalCents=lines.reduce((n,x)=>n+x.unitPriceCents*x.quantity,0);
 assert(Number.isSafeInteger(subtotalCents),400,'Invalid subtotal.');
 return {lines,subtotalCents,discountCents:subtotalCents,totalCents:0,shippingCents:0,taxCents:0,authorizationCents:HOLD,currency:'USD' as const};
}
export const promoRef=(nonce:unknown)=>{
 assert(typeof nonce==='string'&&/^[0-9a-f]{64}$/.test(nonce),400,'Invalid test reference.');
 return digest('soraia-local-test-v1:'+nonce);
};
type State='open'|'authorized'|'voided'|'expired'|'failed';
type Row={id:string;bag:string;subtotal:number;created:number;expires:number;session:string|null;intent:string|null;state:State};
export function promoLedger(file=resolve(homedir(),'.soraia-tests','card-promos.sqlite')){
 const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
 if(file!==':memory:')mkdirSync(dirname(file),{recursive:true,mode:0o700});
 const db=new DatabaseSync(file); db.exec("PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS promo_rehearsals (id TEXT PRIMARY KEY, bag TEXT NOT NULL, subtotal INTEGER NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, session TEXT UNIQUE, intent TEXT UNIQUE, state TEXT NOT NULL); CREATE INDEX IF NOT EXISTS promo_created_idx ON promo_rehearsals(created)");
 const get=(id:string)=>db.prepare('SELECT * FROM promo_rehearsals WHERE id=?').get(id) as unknown as Row|undefined;
 return {get,close:()=>db.close(),
  pending(){return db.prepare("SELECT id FROM promo_rehearsals WHERE state IN ('open','authorized') ORDER BY created").all().map(r=>String(r.id));},
  reserve(id:string,quote:ReturnType<typeof promoQuote>,now=Date.now()){
   const bag=digest(JSON.stringify(quote));db.exec('BEGIN IMMEDIATE');
   try{let row=get(id); if(row){assert(row.bag===bag,409,'The test bag changed. Restart the rehearsal.');}
    else{const {n}=db.prepare('SELECT COUNT(*) AS n FROM promo_rehearsals WHERE created>?').get(now-3600000)!;
     assert(Number(n)<MAX_PER_HOUR,429,'Local test limit reached. Try again later.');
     db.prepare("INSERT INTO promo_rehearsals(id,bag,subtotal,created,expires,state) VALUES(?,?,?,?,?,'open')").run(id,bag,quote.subtotalCents,now,Math.floor(now/1000+45*60));row=get(id)!}
    db.exec('COMMIT');return row;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  bind(id:string,session:string){assert(db.prepare("UPDATE promo_rehearsals SET session=? WHERE id=? AND (session IS NULL OR session=?)").run(session,id,session).changes===1,409,'Test session binding mismatch.');},
  authorized(id:string,intent:string){db.prepare("UPDATE promo_rehearsals SET state='authorized',intent=? WHERE id=? AND state IN ('open','authorized') AND (intent IS NULL OR intent=?)").run(intent,id,intent);const r=get(id);assert(r?.intent===intent&&(r.state==='authorized'||r.state==='voided'),409,'Test authorization could not be matched.');},
  finish(id:string,state:'voided'|'expired'|'failed'){const from=state==='voided'?"state='authorized'":state==='expired'?"state='open'":"state IN ('open','authorized')";db.prepare('UPDATE promo_rehearsals SET state=? WHERE id=? AND '+from).run(state,id);}
 };
}
export type PromoLedger=ReturnType<typeof promoLedger>;
const tag='soraia_local_card_rehearsal';
export const testParams=(r:Row,origin:string):Stripe.Checkout.SessionCreateParams=>({
 mode:'payment',allowed_payment_method_types:['card'],client_reference_id:r.id,metadata:{purpose:tag,soraiaTest:r.id},
 payment_intent_data:{capture_method:'manual',metadata:{purpose:tag,soraiaTest:r.id}},
 line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:HOLD,product_data:{name:'TEST ONLY: temporary card authorization',description:'USD 1.00 simulated hold. The test merchandise is free; no goods will be shipped.'}}}],
 success_url:origin+'/?checkout=promo-return',cancel_url:origin+'/?checkout=promo-cancel',expires_at:r.expires
});
const gateway=(s:Settings)=>{const stripe=new Stripe(s.key,{timeout:10000,maxNetworkRetries:1});return {
 create:(r:Row)=>stripe.checkout.sessions.create(testParams(r,s.origin),{idempotencyKey:'promo-open-'+r.id}),
 read:(id:string)=>stripe.checkout.sessions.retrieve(id,{expand:['payment_intent']}),
 cancel:(id:string,ref:string)=>stripe.paymentIntents.cancel(id,{}, {idempotencyKey:'promo-void-'+ref}),
 event:(raw:Buffer,sig:string)=>stripe.webhooks.constructEvent(raw,sig,s.signingSecret)
}};
export type PromoGateway=ReturnType<typeof gateway>;
export const stripeTestGateway=gateway;
function verified(s:Stripe.Checkout.Session,r:Row){
 assert(s.livemode===false&&s.id.startsWith('cs_test_')&&s.mode==='payment'&&s.client_reference_id===r.id&&s.metadata?.purpose===tag&&s.metadata?.soraiaTest===r.id&&s.amount_total===HOLD&&s.currency==='usd'&&(!r.session||r.session===s.id),409,'Provider test session does not match.');
}
function intentVerified(p:Stripe.PaymentIntent,id:string){
 assert(p.livemode===false&&p.currency==='usd'&&p.amount===HOLD&&p.capture_method==='manual'&&p.metadata?.purpose===tag&&p.metadata.soraiaTest===id&&typeof p.id==='string'&&p.id.startsWith('pi_'),409,'Provider authorization does not match.');
}
function summary(r:Row){return {state:r.state,subtotalCents:r.subtotal,discountCents:r.subtotal,totalCents:0,authorizationCents:HOLD,chargedCents:r.state==='failed'?null:0,currency:'USD',testOnly:true};}
export async function startPromo(book:PromoLedger,g:PromoGateway,id:string,q:ReturnType<typeof promoQuote>){
 const r=book.reserve(id,q);assert(r.state==='open'&&Date.now()<r.expires*1000,409,'This test checkout is no longer open.');
 const s=r.session?await g.read(r.session):await g.create(r);verified(s,r);
 assert(s.status==='open'&&s.url&&new URL(s.url).origin==='https://checkout.stripe.com',409,'Test checkout is no longer open. Check test status.');
 book.bind(id,s.id);return {url:s.url,...summary(r)};
}
export async function reconcilePromo(book:PromoLedger,g:PromoGateway,id:string,hookSession?:string){
 const r=book.get(id);assert(r,404,'Test checkout not found.');
 if(hookSession&&r.session)assert(hookSession===r.session,409,'Different test session.');
 if(['voided','expired','failed'].includes(r.state))return summary(r);
 const cs=r.session??hookSession;
 if(!cs){if(Date.now()>=r.expires*1000)book.finish(id,'expired');return summary(book.get(id)!);}
 const s=await g.read(cs);verified(s,r);book.bind(id,s.id);
 if(s.status==='expired'){book.finish(id,'expired');return summary(book.get(id)!);}
 if(s.status!=='complete'||!s.payment_intent)return summary(r);
 const p=s.payment_intent;assert(typeof p!=='string',503,'Authorization details are not ready.');intentVerified(p,id);
 if(p.amount_received!==0||p.status==='succeeded'){book.finish(id,'failed');return summary(book.get(id)!);}
 if(p.status==='requires_capture'){
  assert(p.amount_capturable===HOLD,409,'Test authorization amount mismatch.');book.authorized(id,p.id);
  const result=await g.cancel(p.id,id);intentVerified(result,id);
  assert(result.id===p.id&&result.status==='canceled'&&result.amount_received===0&&result.amount_capturable===0,503,'Cancellation not yet verified.');
  book.finish(id,'voided');
 }else if(p.status==='canceled'){
  if(book.get(id)?.intent===p.id&&p.amount_capturable===0)book.finish(id,'voided');else book.finish(id,'expired');
 }
 return summary(book.get(id)!);
}
export function eventRef(ev:Stripe.Event){
 assert(ev.livemode===false,400,'Not a sandbox event.');
 if(ev.type!=='checkout.session.completed'&&ev.type!=='checkout.session.expired')return null;
 const s=ev.data.object;if(s.metadata?.purpose!==tag)return null;
 assert(s.livemode===false&&s.client_reference_id&&/^[a-f0-9]{64}$/.test(s.client_reference_id)&&s.metadata.soraiaTest===s.client_reference_id&&s.id.startsWith('cs_test_'),400,'Unrecognized test event.');
 return {id:s.client_reference_id,session:s.id};
}
