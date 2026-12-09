import express, {type Express,type Request,type Response} from 'express';
import { getAuth } from 'firebase-admin/auth';
import { getSoraiaAdminApp,getSoraiaFirestore,verifyAppCheckToken,firebaseTarget } from '../../studio/firebaseRuntime.ts';
import { commercePolicyReady } from '../storefront/commerce-settings.ts';
import { quoteCheckout,verifyCheckoutQuote,fulfillmentSettingsReady,fulfillmentCountry,QuoteError } from '../fulfillment/quote.ts';
import { bind,cancelOpen,cartId,check,CheckoutError,digest,firestoreStore,input,loadLines,loadSession,quoteInput,recordRefund,reserve,settle,type Session,type Store } from './ledger.ts';
import {localPromoRequest} from './promoSandbox.ts';
import { checkProvider,openProvider,providerSettings,webhook } from './providers.ts';
const db=async()=>firestoreStore(await getSoraiaFirestore());
const cfg=()=>{const p=providerSettings();let target=false;try{firebaseTarget();target=!!process.env.SORAIA_FIREBASE_WEB_APP_ID}catch{}
 const receipts=!p.live||(process.env.SORAIA_SEND_EMAIL==='1'&&!!process.env.RESEND_API_KEY&&!!process.env.SORAIA_RECEIPTS_FROM&&process.env.SORAIA_TAX_RECORDING==='1');
 return {enabled:target&&receipts&&process.env.SORAIA_CHECKOUT_ENABLED==='1'&&commercePolicyReady(process.env)&&fulfillmentSettingsReady(process.env)&&!!(p.stripe||p.paypal),...p}};
async function identity(req:Request){
 await verifyAppCheckToken(req);
 if(!req.get('Authorization'))return null;
 const m=req.get('Authorization')!.match(/^Bearer ([^\s]+)$/i);check(m,401,'Please sign in again.');
 try{const t=await getAuth(await getSoraiaAdminApp()).verifyIdToken(m[1],true);return t.uid;}catch{throw new CheckoutError(401,'Please sign in again.')}
}
type Fn=(req:Request,res:Response)=>Promise<unknown>;
const guard=(fn:Fn)=>(req:Request,res:Response)=>{res.set('Cache-Control','no-store');void Promise.resolve().then(()=>fn(req,res)).catch((e)=>{const code=e instanceof CheckoutError?e.httpStatus:e instanceof QuoteError?e.statusCode:Number(e?.statusCode??e?.status)||503;
 res.status(code>=400&&code<=599?code:503).json({error:e instanceof CheckoutError||e instanceof QuoteError?e.message:code===401||code===403?'Request verification required.':'Checkout is temporarily unavailable.'});})};
const uidMatch=(s:Session,uid:string|null)=>check(!s.userId||s.userId===uid,403,'Checkout access denied.');
const summary=(s:Session)=>({state:s.state,orderNumber:(s.state==='confirmed'||s.state==='refunded'||s.state==='review')?'SOR-'+s.id.slice(0,12).toUpperCase():null,totalCents:s.total,currency:'USD',provider:s.provider,url:s.state==='open'&&Date.now()<s.providerExpiresAt?s.url:null,expired:Date.now()>=s.providerExpiresAt,mode:s.mode});
export function mountWebhooks(app:Express, openStore:()=>Promise<Store>=db){
 for(const provider of ['stripe','paypal'] as const) app.post('/api/webhooks/'+provider,express.raw({type:'application/json',limit:'150kb'}),guard(async(req,res)=>{
  const ev=await webhook(provider,req);if(ev.type!=='ignore'){const st=await openStore();
   if(ev.type==='paid')await settle(st,ev.paid);
   if(ev.type==='refund')await recordRefund(st,ev.refund);
   if(ev.type==='expired')await cancelOpen(st,ev.sid,provider,ev.pid);
   if(ev.type==='approved'){const s=await loadSession(st,ev.sid);if(s&&s.provider==='paypal'&&!s.providerId&&s.state==='open')throw new CheckoutError(503,'Payment is still being linked. Retry.');if(s&&s.provider==='paypal'&&s.providerId===ev.pid&&s.state==='open'&&Date.now()<s.providerExpiresAt){const paid=await checkProvider(s,true);if(paid)await settle(st,paid)}}
  }
  res.json({received:true})
 }));
}
export function mountCheckout(app:Express, deps:{openStore?:()=>Promise<Store>;identify?:typeof identity}={}){
 const openStore=deps.openStore??db,identify=deps.identify??identity;
 app.get('/api/payments/config',(req,res)=>{const c=cfg();res.set('Cache-Control','no-store').json({enabled:c.enabled,sandboxPromo:localPromoRequest(req),countryCode:fulfillmentCountry(process.env),providers:{stripe:c.enabled&&c.stripe,paypal:c.enabled&&c.paypal},mode:c.mode,currency:'USD'})});
 app.post('/api/checkout/quote',guard(async(req,res)=>{
  check(!req.body?.promoCode,400,'That promo code cannot be used for a paid order.');check(cfg().enabled,503,'Checkout is not open yet.');await identify(req);
  const data=input(req.body);const st=await openStore();const lines=await loadLines(st,data.items);
  const q=await quoteCheckout(quoteInput(data.address,lines));res.json(q);
 }));
 app.post('/api/checkout/start',guard(async(req,res)=>{
  check(!req.body?.promoCode,400,'That promo code cannot be used for a paid order.');const config=cfg(),p:unknown=req.body?.provider;check(config.enabled&&(p==='stripe'||p==='paypal')&&(p==='stripe'?config.stripe:config.paypal),503,'This payment method is unavailable.');
  const uid=await identify(req),id=cartId(req.body.nonce),data=input(req.body),rate=req.body.quoteId;
  check(typeof rate==='string'&&rate.length<=16000,400,'Select a current shipping rate.');
  const clientFingerprint=digest(JSON.stringify([uid,p,data,rate])),st=await openStore();
  const prev=await loadSession(st,id);let sess:Session;
  if(prev){uidMatch(prev,uid);check(prev.clientFingerprint===clientFingerprint,409,'Bag or shipping changed. Restart checkout.');sess=prev}
  else{const lines=await loadLines(st,data.items),qi=quoteInput(data.address,lines),q=verifyCheckoutQuote(qi,rate);
   const now=Date.now(),subtotal=qi.subtotalCents,total=subtotal+q.shippingCents+q.taxCents;
   check([q.shippingCents,q.taxCents,total].every(n=>Number.isSafeInteger(n)&&n>=0)&&total>=50&&total<=99999999,400,'Order amount is outside supported limits.');
   sess=await reserve(st,{id,clientFingerprint,fingerprint:digest(clientFingerprint+':'+total),provider:p,state:'open',mode:config.mode,userId:uid,customerEmail:data.customerEmail,address:data.address,lines,fulfillmentQuote:q,subtotal,total,createdAt:now,providerExpiresAt:Math.floor((now+50*60000)/1000)*1000,holdUntil:now+65*60000});
  }
  check(sess.state==='open'&&sess.mode===config.mode&&Date.now()+60_000<sess.providerExpiresAt,409,'Checkout already closed or expired.');
  if(!sess.url){const handle=await openProvider(sess);await bind(st,id,handle.id,handle.url);sess.url=handle.url}
  res.json({url:sess.url,mode:sess.mode});
 }));
 const status=(capture:boolean)=>guard(async(req,res)=>{
  const uid=await identify(req),st=await openStore(),sid=cartId(req.body?.nonce);let s=await loadSession(st,sid);check(s,404,'Checkout was not found.');uidMatch(s,uid);
  if(s.state==='open'&&s.providerId&&providerSettings()[s.provider]&&s.mode===providerSettings().mode){const paid=await checkProvider(s,capture&&s.provider==='paypal'&&Date.now()<s.providerExpiresAt);if(paid){await settle(st,paid);s=(await loadSession(st,sid))!}}
  if(s.provider==='paypal'&&s.state==='open'&&Date.now()>=s.holdUntil){await cancelOpen(st,s.id,'paypal',s.providerId);s=(await loadSession(st,sid))!}
  res.json(summary(s));
 });
 app.post('/api/checkout/resume',guard(async(req,res)=>{
  const uid=await identify(req),st=await openStore(),id=cartId(req.body?.nonce),s=await loadSession(st,id);check(s,404,'Checkout was not found.');uidMatch(s,uid);check(cfg().enabled&&cfg()[s.provider]&&s.mode===cfg().mode&&s.state==='open'&&Date.now()+60_000<s.providerExpiresAt,409,'This checkout cannot be resumed.');
  if(s.url)return res.json({url:s.url});const h=await openProvider(s);await bind(st,id,h.id,h.url);return res.json({url:h.url});
 }));
 app.post('/api/checkout/status',status(false));app.post('/api/checkout/capture',status(true));
}
