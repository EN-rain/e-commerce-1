import express from 'express';
import {mountCheckout,mountWebhooks} from '../src/checkout/routes.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import type {Request} from 'express';
import {cartId,input,loadLines,loadSession,reserve,settle,recordRefund,cancelOpen,bind,type Session,type Tx,type Store,type Paid,type Item} from '../src/checkout/ledger.ts';
import {providerSettings,paidStripe,paidPayPal,webhook,checkProvider,openProvider} from '../src/checkout/providers.ts';
const rows=(M:number)=>({XS:0,S:0,M,L:0,XL:0});
const product={sku:'DEMO',name:'Garment',priceUsd:20,weightGrams:400,colorways:[{id:'navy',name:'Navy'},{id:'grey',name:'Grey'}],stockBySize:rows(3),stockByColorway:{navy:rows(1),grey:rows(2)}};
const address={name:'Fixture',line1:'Fixture Road',city:'Fixture City',state:'',postalCode:'1000',countryCode:'PH'};
const item:Item={productId:'dress',quantity:1,size:'M',colorwayId:'navy',expectedPriceCents:2000};
const now=1e6;
function memory(){
 let state=new Map<string,any>([['products/dress',structuredClone(product)]]);let queue=Promise.resolve();
 const store:Store={run(fn){const job=queue.then(async()=>{const staged=structuredClone(state);let written=false;
 const tx:Tx={async read(path){assert.ok(!written,'Firestore transaction read after write');return structuredClone(staged.get(path)??null)},write(path,data){written=true;staged.set(path,structuredClone(data))},patch(path,data){written=true;assert.ok(staged.has(path));staged.set(path,{...staged.get(path),...structuredClone(data)})}};
 const ret=await fn(tx);state=staged;return ret});queue=job.then(()=>{},()=>{});return job}};
 return {store,get:(p:string)=>structuredClone(state.get(p)),count:(prefix:string)=>Array.from(state.keys()).filter(k=>k.startsWith(prefix)).length};
}
async function make(store:Store,c='1',i=item){const lines=await loadLines(store,[i]);const s:Session={id:cartId(c.repeat(64)),state:'open',clientFingerprint:c,fingerprint:c,provider:'stripe',mode:'test',customerEmail:'customer@example.test',userId:null,address,lines,fulfillmentQuote:{shipmentId:'shp_fixture_'+c,rateId:'rate_fixture',carrierName:'Carrier',serviceName:'Standard',taxCalculationId:'taxcalc_fixture_'+c,expiresAt:now+80,shippingCents:420,taxCents:110},subtotal:2000,total:2530,createdAt:now,providerExpiresAt:now+100,holdUntil:now+110};return s}
const pay=(s:Session):Paid=>({provider:s.provider,providerId:'cs_fixture',sessionId:s.id,captureId:'pi_fixture',mode:s.mode,amount:s.total,currency:'USD'});
test('authoritative price, input validation and independent color allocation',async()=>{
 const m=memory();assert.throws(()=>cartId('not a checkout capability'));assert.throws(()=>input({address,customerEmail:'x@example.test',items:[item,item]}));
 await assert.rejects(loadLines(m.store,[{...item,expectedPriceCents:1999}]),(e:any)=>e.httpStatus===409&&e.code===undefined&&/price changed/.test(e.message));
 const [a,b,c]=await Promise.all([make(m.store),make(m.store,'2'),make(m.store,'3',{...item,colorwayId:'grey',quantity:2})]);
 const concurrent=await Promise.allSettled([reserve(m.store,a,now),reserve(m.store,b,now)]);assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);await reserve(m.store,c,now);
 assert.deepEqual(m.get('products/dress').stockBySize,rows(3));assert.equal(m.count('orders/'),0);
});
test('webhook, refresh and repeated start commit one order, physical decrement, tax and receipt',async()=>{
 const m=memory(),s=await make(m.store);await reserve(m.store,s,now);await reserve(m.store,s,now);await bind(m.store,s.id,'cs_fixture','https://checkout.stripe.com/demo');
 for(const changed of [{amount:1},{currency:'PHP'},{mode:'live'},{provider:'paypal'},{providerId:'cs_other'}])await assert.rejects(settle(m.store,{...pay(s),...changed} as Paid,now),/did not match/);
 assert.equal(m.count('orders/'),0);assert.deepEqual(await Promise.all([settle(m.store,pay(s),now),settle(m.store,pay(s),now)]),['confirmed','confirmed']);
 assert.equal(m.count('orders/'),1);assert.equal(m.count('inventoryLogs/'),1);assert.equal(m.count('mailOutbox/'),1);assert.equal(m.count('taxOutbox/'),1);
 assert.equal(m.get('orders/'+s.id).trackingCode,'');assert.equal(m.get('products/dress').stockByColorway.navy.M,0);assert.equal(m.get('products/dress').stockByColorway.grey.M,2);assert.deepEqual(m.get('checkoutHolds/dress').holds,{});
 await assert.rejects(settle(m.store,{...pay(s),captureId:'pi_other'},now),/conflict/);
});
test('provider cancellation releases holds; late settlements do not oversell',async()=>{
 const m=memory(),a=await make(m.store),b=await make(m.store,'2');await reserve(m.store,a,now);
 await cancelOpen(m.store,a.id,'stripe','cs_fixture',now);await reserve(m.store,b,now);assert.equal((await loadSession(m.store,a.id))?.state,'cancelled');
 assert.equal(await settle(m.store,pay(a),now),'review');assert.equal(m.count('orders/'),0);assert.equal(m.count('checkoutAlerts/'),1);assert.equal(m.get('products/dress').stockBySize.M,3);
 assert.equal(await settle(m.store,{...pay(b),providerId:'cs_two',captureId:'pi_two'},now),'confirmed');
});
test('refund retries and partial-to-full transition are idempotent; never restock dispatched goods',async()=>{
 for(const shipped of [true,false]){const m=memory(),s=await make(m.store);await reserve(m.store,s,now);await settle(m.store,pay(s),now);
 if(shipped)await m.store.run(async t=>{t.patch('orders/'+s.id,{status:'shipped'})});
 const base={provider:'stripe' as const,mode:'test' as const,captureId:'pi_fixture'};await recordRefund(m.store,{...base,eventId:'partial',full:false},now);assert.equal((await loadSession(m.store,s.id))?.state,'review');assert.equal(m.get('products/dress').stockByColorway.navy.M,0);
 await Promise.all([recordRefund(m.store,{...base,eventId:'full1',full:true},now),recordRefund(m.store,{...base,eventId:'full2',full:true},now)]);assert.equal(m.get('orders/'+s.id).status,'refunded');assert.equal(m.get('products/dress').stockByColorway.navy.M,shipped?0:1);assert.equal(m.count('inventoryLogs/'),shipped?1:2);assert.equal(m.count('taxOutbox/'),2);assert.equal(m.count('mailOutbox/'),2)}
});
test('expired leases can be reclaimed; late paid checkout cannot take a new customer reservation',async()=>{const m=memory(),a=await make(m.store),b=await make(m.store,'2');await reserve(m.store,a,now);b.holdUntil=a.holdUntil+100;b.providerExpiresAt=a.holdUntil+80;await reserve(m.store,b,a.holdUntil+1);assert.equal(await settle(m.store,pay(a),a.holdUntil+2),'review');assert.equal(m.get('products/dress').stockBySize.M,3)});
test('unconfigured providers do not announce a live payment option',()=>{const e={...process.env};try{delete process.env.STRIPE_SECRET_KEY;delete process.env.PAYPAL_MERCHANT_ID;assert.equal(providerSettings().paypal,false);assert.equal(providerSettings().stripe,false)}finally{process.env=e}});
test('Stripe requires verified and environment-matched signature, complete paid state and amount',async()=>{
 const env={...process.env};try{Object.assign(process.env,{STRIPE_SECRET_KEY:'sk_test_mock_only',STRIPE_WEBHOOK_SECRET:'whsec_mock',SORAIA_PAYMENT_MODE:'test',SORAIA_CHECKOUT_ORIGIN:'https://store.example.test'});
 const sid=cartId('a'.repeat(64)),obj:any={id:'cs_fixture',mode:'payment',livemode:false,status:'complete',payment_status:'paid',client_reference_id:sid,metadata:{soraiaCheckout:sid},payment_intent:'pi_fixture',amount_total:2500,currency:'usd'};
 assert.equal(paidStripe({...obj,payment_status:'unpaid'}),null);assert.throws(()=>paidStripe({...obj,client_reference_id:'other'}));
 const body=JSON.stringify({id:'evt_fixture',type:'checkout.session.completed',livemode:false,data:{object:obj}});
 const signature=Stripe.webhooks.generateTestHeaderString({payload:body,secret:process.env.STRIPE_WEBHOOK_SECRET!});const req=(sig:string)=>({body:Buffer.from(body),get:()=>sig}) as unknown as Request;
 await assert.rejects(webhook('stripe',req('invalid')),/signature/);const result=await webhook('stripe',req(signature));assert.equal(result.type,'paid');if(result.type==='paid')assert.equal(result.paid.amount,2500);
 }finally{process.env=env}});
test('PayPal uses authenticated order creation, bound approval, canonical capture and signature verification',async()=>{
 const env={...process.env},original=globalThis.fetch;try{Object.assign(process.env,{SORAIA_PAYMENT_MODE:'test',SORAIA_CHECKOUT_ORIGIN:'https://store.example.test',PAYPAL_ENV:'sandbox',PAYPAL_MERCHANT_ID:'MERCHANT_FIXTURE',PAYPAL_CLIENT_ID:'fixture',PAYPAL_CLIENT_SECRET:'fixture',PAYPAL_WEBHOOK_ID:'webhook_fixture'});
 const m=memory(),s=await make(m.store);s.provider='paypal';s.providerExpiresAt=Date.now()+60000;
 const unit={reference_id:s.id,custom_id:s.id,payee:{merchant_id:'MERCHANT_FIXTURE'},amount:{currency_code:'USD',value:'25.30'}},cap={id:'CAPTURE_FIXTURE',final_capture:true,status:'COMPLETED',amount:unit.amount},base={id:'ORDER_FIXTURE',intent:'CAPTURE'},approved={...base,status:'APPROVED',purchase_units:[unit]},done={...base,status:'COMPLETED',purchase_units:[{...unit,payments:{captures:[cap]}}]};
 assert.equal(paidPayPal(approved),null);assert.throws(()=>paidPayPal({...done,purchase_units:[{...done.purchase_units[0],payee:{merchant_id:'different'}}]}));
 const calls:string[]=[];let captured=false,verified=false;
 globalThis.fetch=async(url,opts)=>{const u=new URL(String(url));assert.equal(u.origin,'https://api-m.sandbox.paypal.com');const path=u.pathname;calls.push(path);
 if(path==='/v1/oauth2/token')return Response.json({access_token:'mock-token'});const headers=new Headers(opts?.headers);assert.equal(headers.get('Authorization'),'Bearer mock-token');
 if(path==='/v1/notifications/verify-webhook-signature')return Response.json({verification_status:verified?'SUCCESS':'FAILURE'});
 if(path==='/v2/checkout/orders'){assert.ok(headers.get('PayPal-Request-Id'));const sent=JSON.parse(String(opts?.body));assert.equal(sent.purchase_units[0].amount.value,'25.30');return Response.json({...base,links:[{rel:'payer-action',href:'https://www.sandbox.paypal.com/checkoutnow?token=ORDER_FIXTURE'}]})}
 if(path.endsWith('/capture')){assert.ok(headers.get('PayPal-Request-Id'));captured=true;return Response.json(done)}
 assert.equal(path,'/v2/checkout/orders/ORDER_FIXTURE');return Response.json(captured?done:approved)};
 const remote=await openProvider(s);s.providerId=remote.id;assert.equal(await checkProvider(s,false),null);assert.equal(captured,false);assert.equal((await checkProvider(s,true))?.captureId,cap.id);
 const req={body:Buffer.from(JSON.stringify({id:'HOOK_EVENT',event_type:'PAYMENT.CAPTURE.COMPLETED',resource:{supplementary_data:{related_ids:{order_id:remote.id}}}})),get:()=> 'fixture-header'} as unknown as Request;
 await assert.rejects(webhook('paypal',req),/signature/);verified=true;assert.equal((await webhook('paypal',req)).type,'paid');
 }finally{globalThis.fetch=original;process.env=env}});

test('actual Express guest quote, start, webhook and return routes converge on one order',async()=>{
 const env={...process.env},realFetch=fetch,m=memory(),app=express();
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+(server.address() as any).port;
 try{
 Object.assign(process.env,{SORAIA_CHECKOUT_ENABLED:'0',SORAIA_CHECKOUT_ORIGIN:base,SORAIA_PAYMENT_MODE:'test',PAYPAL_ENV:'sandbox',PAYPAL_MERCHANT_ID:'M123',PAYPAL_CLIENT_ID:'fixture',PAYPAL_CLIENT_SECRET:'fixture',PAYPAL_WEBHOOK_ID:'fixture',SORAIA_FIREBASE_PROJECT_ID:'demo-fixture',SORAIA_FIRESTORE_DATABASE_ID:'(default)',SORAIA_FIREBASE_WEB_APP_ID:'stub',SORAIA_TAX_PROVIDER:'stripe-tax',SORAIA_SHIPPING_PROVIDER:'easypost',SORAIA_SHIPPING_ENABLED:'1',SORAIA_TAX_READY:'1',EASYPOST_API_KEY:'fixture',SORAIA_STRIPE_TAX_KEY:'sk_test_fixture',SORAIA_GARMENT_TAX_CODE:'txcd_10000000',SORAIA_QUOTE_SECRET:'x'.repeat(48),
 SORAIA_SHIP_FROM_JSON:JSON.stringify({name:'Fixture',street1:'1 Fixture Road',city:'Fixture City',zip:'10001',country:'US'}),SORAIA_PARCEL_JSON:JSON.stringify({lengthIn:10,widthIn:9,heightIn:2,tareGrams:30,maxGoodsGrams:2000,maxItems:5}),VITE_COMMERCE_POLICIES_REVIEWED:'1',VITE_PRIVACY_OPERATOR:'Fixture',VITE_PRIVACY_EMAIL:'privacy@example.test',VITE_PRIVACY_RETENTION_NOTICE:'Fixture only',VITE_STORE_ADDRESS:'Fixture address',VITE_STORE_PHONE:'+1 555 555 5555',VITE_STORE_SUPPORT_EMAIL:'store@example.test',VITE_STORE_SHIPPING_NOTICE:'Fixture',VITE_STORE_RETURNS_NOTICE:'Fixture'});
 delete process.env.FIRESTORE_EMULATOR_HOST;delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
 const deps={openStore:async()=>m.store,identify:async(req:Request)=>{if(req.get('X-Firebase-AppCheck')!=='fake-proof')throw Object.assign(Error(),{status:401});return null}};
 mountWebhooks(app,deps.openStore);app.use(express.json());mountCheckout(app,deps);
 const api=async(path:string,body:any,proof=true)=>realFetch(base+'/api/checkout/'+path,{method:'POST',headers:{'Content-Type':'application/json',...(proof?{'X-Firebase-AppCheck':'fake-proof'}:{})},body:JSON.stringify(body)});
 const config=async()=>await (await realFetch(base+'/api/payments/config')).json();assert.equal((await config()).enabled,false);
 assert.equal((await api('start',{})).status,503);process.env.SORAIA_CHECKOUT_ENABLED='1';assert.equal((await config()).enabled,true);
 const nonce='1'.repeat(64),sid=cartId(nonce),args={address:{...address,countryCode:'US'},customerEmail:'buyer@example.test',items:[item]};
 const u={reference_id:sid,custom_id:sid,payee:{merchant_id:'M123'},amount:{currency_code:'USD',value:'25.30'}},order={id:'ORDER_TEST',intent:'CAPTURE'},capture={id:'CAPTURE_TEST',status:'COMPLETED',final_capture:true,amount:u.amount};
 let captures=0,creates=0;
 globalThis.fetch=async(url,opts)=>{const {host,pathname:p}=new URL(String(url));if(host==='api.easypost.com')return Response.json({id:'shp_test',mode:'test',rates:[{id:'rate_test',shipment_id:'shp_test',rate:'4.20',currency:'USD',carrier:'Fixture',service:'Tracked',delivery_days:2}]});
 if(host==='api.stripe.com')return Response.json({id:'taxcalc_test',livemode:false,tax_breakdown:[{taxability_reason:'standard_rated'}],currency:'usd',amount_total:2530,tax_amount_exclusive:110,expires_at:Date.now()/1000+900});
 assert.equal(host,'api-m.sandbox.paypal.com');if(p==='/v1/oauth2/token')return Response.json({access_token:'stub'});if(p.endsWith('/verify-webhook-signature'))return Response.json({verification_status:'SUCCESS'});
 if(p==='/v2/checkout/orders'){creates++;return Response.json({...order,links:[{rel:'payer-action',href:'https://www.sandbox.paypal.com/checkoutnow?token=ORDER_TEST'}]})}
 if(p.endsWith('/capture'))captures=1;return Response.json({...order,status:captures?'COMPLETED':'APPROVED',purchase_units:[captures?{...u,payments:{captures:[capture]}}:u]})};
 assert.equal((await api('quote',args,false)).status,401);let q=await api('quote',args);assert.equal(q.status,200);const quoteId=(await q.json()).rates[0].id;
 const params={...args,provider:'paypal',nonce,quoteId};for(let i=0;i<2;i++){const start=await api('start',params);assert.equal(start.status,200);assert.ok((await start.json()).url.startsWith('https://www.sandbox.paypal.com/'))}assert.equal(creates,1);
 assert.equal((await (await api('status',{nonce})).json()).state,'open');assert.equal(m.count('orders/'),0);
 const hook=(event_type:string,resource:any)=>realFetch(base+'/api/webhooks/paypal',{method:'POST',headers:Object.fromEntries([['Content-Type','application/json'],...['auth-algo','cert-url','transmission-id','transmission-sig','transmission-time'].map(k=>['paypal-'+k,'fixture'])]),body:JSON.stringify({id:'HOOK_ID',event_type,resource})});
 assert.equal((await hook('CHECKOUT.ORDER.APPROVED',{id:order.id,purchase_units:[u]})).status,200);
 assert.equal((await hook('PAYMENT.CAPTURE.COMPLETED',{supplementary_data:{related_ids:{order_id:order.id}}})).status,200);
 assert.equal((await (await api('capture',{nonce})).json()).state,'confirmed');assert.equal(m.count('orders/'),1);assert.equal(m.count('inventoryLogs/'),1);assert.equal(m.count('mailOutbox/'),1);
 assert.equal((await api('status',{nonce:'c'.repeat(64)})).status,404);assert.equal((await realFetch(base+'/api/payments/stripe/create',{method:'POST'})).status,404);
 }finally{globalThis.fetch=realFetch;process.env=env;server.closeAllConnections();server.close()}
});
