import Stripe from 'stripe';
import type { Request } from 'express';
import { check, CheckoutError, type Paid, type Provider, type Session } from './ledger.ts';
const env=()=>process.env;
export function providerSettings(){
 const e=env(),mode=e.SORAIA_PAYMENT_MODE==='live'?'live':'test';
 const key=e.STRIPE_SECRET_KEY??'',stripe=!!(key&&e.STRIPE_WEBHOOK_SECRET&&((mode==='live'&&/^(sk|rk)_live_/.test(key))||(mode==='test'&&/^(sk|rk)_test_/.test(key))));
 const paypal=!!(e.PAYPAL_CLIENT_ID&&e.PAYPAL_CLIENT_SECRET&&e.PAYPAL_WEBHOOK_ID&&e.PAYPAL_MERCHANT_ID&&(mode==='live'?e.PAYPAL_ENV==='live':e.PAYPAL_ENV==='sandbox'));
 const host=e.SORAIA_CHECKOUT_ORIGIN??'';let origin='';try{const u=new URL(host);if(u.origin===host&&(u.protocol==='https:'||(mode==='test'&&u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))))origin=u.origin}catch{}
 return {mode:mode as 'live'|'test',origin,stripe:!!origin&&stripe,paypal:!!origin&&paypal,live:mode==='live'};
}
const stripe=()=>new Stripe(process.env.STRIPE_SECRET_KEY!,{timeout:10000,maxNetworkRetries:1});
const ppBase=()=>providerSettings().live?'https://api-m.paypal.com':'https://api-m.sandbox.paypal.com';
const idPattern=/^[A-Za-z0-9_-]{4,160}$/;
function id(v:any):string{check(typeof v==='string'&&idPattern.test(v),400,'Invalid provider reference.');return v}
async function pp(method:string,path:string,body?:unknown,key?:string):Promise<any>{
 const encoded=Buffer.from(process.env.PAYPAL_CLIENT_ID+':'+process.env.PAYPAL_CLIENT_SECRET).toString('base64');
 const token=await fetch(ppBase()+'/v1/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+encoded,'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials',signal:AbortSignal.timeout(12000)});
 check(token.ok,503,'PayPal is temporarily unavailable.');const auth=await token.json();check(typeof auth.access_token==='string',503,'PayPal authentication unavailable.');
 const r=await fetch(ppBase()+path,{method,headers:{Authorization:'Bearer '+auth.access_token,'Content-Type':'application/json',Prefer:'return=representation',...(key?{'PayPal-Request-Id':key}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 if(!r.ok){const b=await r.json().catch(()=>({}));if(b.details?.some((x:any)=>x.issue==='ORDER_ALREADY_CAPTURED'))return null;throw new CheckoutError(r.status===422?409:503,'PayPal cannot complete this request.')}
 return r.json();
}
export async function openProvider(s:Session){
 const cfg=providerSettings(),returnUrl=cfg.origin+'/?checkout=return',cancelUrl=cfg.origin+'/?checkout=cancel';
 if(s.provider==='stripe'){
  const cs=await stripe().checkout.sessions.create({mode:'payment',allowed_payment_method_types:['card'],client_reference_id:s.id,metadata:{soraiaCheckout:s.id},payment_intent_data:{metadata:{soraiaCheckout:s.id}},expires_at:s.providerExpiresAt/1000,customer_email:s.customerEmail,success_url:returnUrl,cancel_url:cancelUrl,
  line_items:[...s.lines.map(x=>({quantity:x.quantity,price_data:{currency:'usd',unit_amount:x.unitPriceCents,product_data:{name:x.name+' · '+x.colorwayName+' · '+x.size}}})),...[['Delivery',s.fulfillmentQuote.shippingCents],['Sales tax',s.fulfillmentQuote.taxCents]].filter(([,n])=>Number(n)>0).map(([n,v])=>({quantity:1,price_data:{currency:'usd',unit_amount:Number(v),product_data:{name:String(n)}}}))]}, {idempotencyKey:'so_'+s.id});
  check(cs.url&&new URL(cs.url).hostname==='checkout.stripe.com',503,'Stripe checkout link unavailable.');return {id:cs.id,url:cs.url}
 }
 const a=s.address;const ppOrder=await pp('POST','/v2/checkout/orders',{intent:'CAPTURE',purchase_units:[{reference_id:s.id,custom_id:s.id,invoice_id:'SOR-'+s.id.slice(0,24),amount:{currency_code:'USD',value:(s.total/100).toFixed(2)},shipping:{name:{full_name:a.name},address:{address_line_1:a.line1,admin_area_2:a.city,...(a.state?{admin_area_1:a.state}:{}),postal_code:a.postalCode,country_code:a.countryCode}}}],payment_source:{paypal:{experience_context:{shipping_preference:'SET_PROVIDED_ADDRESS',user_action:'PAY_NOW',return_url:returnUrl,cancel_url:cancelUrl}}}},s.id.slice(0,32));
 const url=ppOrder?.links?.find((v:any)=>['payer-action','approve'].includes(v.rel))?.href;
 check(typeof url==='string'&&new URL(url).protocol==='https:'&&new URL(url).hostname===(cfg.live?'www.paypal.com':'www.sandbox.paypal.com'),503,'PayPal approval link unavailable.');return {id:id(ppOrder.id),url}
}
export function paidStripe(s:Stripe.Checkout.Session):Paid|null{
 if(s.payment_status!=='paid'||s.status!=='complete'||s.mode!=='payment')return null;
 check(typeof s.payment_intent==='string'&&s.client_reference_id&&s.client_reference_id===s.metadata?.soraiaCheckout&&s.amount_total!==null,409,'Incomplete Stripe settlement.');
 return {provider:'stripe',providerId:s.id,sessionId:s.client_reference_id,captureId:s.payment_intent,amount:s.amount_total,currency:(s.currency??'').toUpperCase(),mode:s.livemode?'live':'test'};
}
export function paidPayPal(o:any,historical=false):Paid|null{
 if(o?.status!=='COMPLETED')return null;const u=o.purchase_units?.[0],c=u?.payments?.captures?.[0];
 check(o.intent==='CAPTURE'&&o.purchase_units?.length===1&&u?.payee?.merchant_id===process.env.PAYPAL_MERCHANT_ID&&u.custom_id===u.reference_id&&/^([a-f0-9]{64})$/.test(u.reference_id)&&u.payments?.captures?.length===1,409,'Unexpected PayPal settlement details.');
 if(c?.status!=='COMPLETED'&&!(historical&&['PARTIALLY_REFUNDED','REFUNDED'].includes(c?.status)))return null;
 check(c.final_capture===true&&c.amount?.currency_code==='USD'&&/^\d{1,10}\.\d{2}$/.test(c.amount.value)&&u.amount?.currency_code==='USD'&&u.amount?.value===c.amount.value,409,'PayPal capture amount mismatch.');
 return {provider:'paypal',providerId:id(o.id),sessionId:u.reference_id,captureId:id(c.id),amount:Number(c.amount.value.replace('.','')),currency:'USD',mode:providerSettings().mode};
}
export async function checkProvider(s:Session,capture:boolean):Promise<Paid|null>{
 if(!s.providerId)return null;
 if(s.provider==='stripe')return paidStripe(await stripe().checkout.sessions.retrieve(id(s.providerId)));
 let o=await pp('GET','/v2/checkout/orders/'+id(s.providerId));
 if(capture&&o?.status==='APPROVED'){
  const u=o.purchase_units?.[0];check(o.purchase_units?.length===1&&u?.custom_id===s.id&&u?.reference_id===s.id&&u?.payee?.merchant_id===process.env.PAYPAL_MERCHANT_ID&&u?.amount?.value===(s.total/100).toFixed(2)&&u?.amount?.currency_code==='USD',409,'PayPal order does not match your purchase.');
  check(s.state==='open'&&Date.now()<s.providerExpiresAt,409,'This checkout expired before capture.');
  const c=await pp('POST','/v2/checkout/orders/'+id(s.providerId)+'/capture',{},'cap-'+s.id.slice(0,29));o=c??await pp('GET','/v2/checkout/orders/'+id(s.providerId));
 }
 return paidPayPal(o);
}
export type HookAction={type:'paid';paid:Paid}|{type:'refund';refund:{provider:Provider;captureId:string;full:boolean;eventId:string;mode:'test'|'live'}}|{type:'approved';sid:string;pid:string}|{type:'expired';sid:string;pid:string}|{type:'ignore'};
export async function webhook(provider:Provider,req:Request):Promise<HookAction>{
 const cfg=providerSettings();check(cfg[provider],503,'Provider webhook unavailable.');
 if(provider==='stripe'){
  let ev:Stripe.Event;try{ev=stripe().webhooks.constructEvent(req.body,req.get('stripe-signature')??'',process.env.STRIPE_WEBHOOK_SECRET!)}catch{throw new CheckoutError(400,'Invalid Stripe signature.')}
  check(ev.livemode===cfg.live,400,'Wrong payment environment.');
  if(ev.type==='checkout.session.completed'||ev.type==='checkout.session.async_payment_succeeded'){const obj=ev.data.object;if(!obj.metadata?.soraiaCheckout)return {type:'ignore'};const paid=paidStripe(obj);return paid?{type:'paid',paid}:{type:'ignore'}}
  if(ev.type==='checkout.session.expired'){const o=ev.data.object;if(o.status==='expired'&&o.metadata?.soraiaCheckout&&o.metadata.soraiaCheckout===o.client_reference_id)return {type:'expired',sid:o.client_reference_id,pid:o.id}}
  if(ev.type==='charge.refunded'||ev.type==='refund.updated'||ev.type==='refund.created'){let c:Stripe.Charge;if(ev.type==='charge.refunded')c=ev.data.object;else{const r=ev.data.object;if(r.status!=='succeeded'||typeof r.charge!=='string')return {type:'ignore'};c=await stripe().charges.retrieve(r.charge)}if(!c.metadata?.soraiaCheckout||typeof c.payment_intent!=='string')return {type:'ignore'};let amount=0;for await(const r of stripe().refunds.list({charge:c.id,limit:100})){if(r.status==='succeeded')amount+=r.amount}if(!amount)return {type:'ignore'};return {type:'refund',refund:{provider,captureId:c.payment_intent,full:amount===c.amount,eventId:ev.id,mode:cfg.mode}}}
  return {type:'ignore'};
 }
 let ev:any;try{ev=JSON.parse(req.body.toString('utf8'))}catch{throw new CheckoutError(400,'Invalid PayPal webhook.')}
 const fields=['auth-algo','cert-url','transmission-id','transmission-sig','transmission-time'];check(fields.every(k=>!!req.get('paypal-'+k)),400,'Missing PayPal signature.');
 const v=await pp('POST','/v1/notifications/verify-webhook-signature',{auth_algo:req.get('paypal-auth-algo'),cert_url:req.get('paypal-cert-url'),transmission_id:req.get('paypal-transmission-id'),transmission_sig:req.get('paypal-transmission-sig'),transmission_time:req.get('paypal-transmission-time'),webhook_id:process.env.PAYPAL_WEBHOOK_ID,webhook_event:ev});
 check(v.verification_status==='SUCCESS',400,'Invalid PayPal signature.');
 if(ev.event_type==='CHECKOUT.ORDER.APPROVED'){const u=ev.resource?.purchase_units?.[0];return u?.reference_id&&/^[a-f0-9]{64}$/.test(u.reference_id)?{type:'approved',pid:id(ev.resource.id),sid:u.reference_id}:{type:'ignore'}}
 if(ev.event_type==='PAYMENT.CAPTURE.COMPLETED'){const orderId=ev.resource?.supplementary_data?.related_ids?.order_id;if(!orderId)return {type:'ignore'};const order=await pp('GET','/v2/checkout/orders/'+id(orderId));if(!/^[a-f0-9]{64}$/.test(order?.purchase_units?.[0]?.custom_id??''))return {type:'ignore'};const paid=paidPayPal(order,true);return paid?{type:'paid',paid}:{type:'ignore'}}
 if(ev.event_type==='PAYMENT.CAPTURE.REFUNDED'){const up=ev.resource?.links?.find((x:any)=>x.rel==='up')?.href;let cap=ev.resource?.supplementary_data?.related_ids?.capture_id;if(!cap&&typeof up==='string'){cap=new URL(up).pathname.match(/^\/v2\/payments\/captures\/([A-Za-z0-9_-]+)$/)?.[1]}if(!cap||ev.resource?.status!=='COMPLETED')return {type:'ignore'};const c=await pp('GET','/v2/payments/captures/'+id(cap));if(!/^[a-f0-9]{64}$/.test(c.custom_id??'')&&!String(c.invoice_id??'').startsWith('SOR-'))return {type:'ignore'};return {type:'refund',refund:{provider,captureId:id(c.id),full:c.status==='REFUNDED',eventId:id(ev.id),mode:cfg.mode}}}
 return {type:'ignore'}
}
