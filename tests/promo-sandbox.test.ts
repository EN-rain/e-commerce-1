import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import express from 'express';
import Stripe from 'stripe';
import {INITIAL_CATALOG} from '../src/data/catalog.ts';
import {mountPromoRoutes,mountPromoWebhook} from '../src/checkout/promoRoutes.ts';
import {eventRef,localPromoRequest,promoCode,promoLedger,promoQuote,promoRef,promoSettings,reconcilePromo,startPromo,testParams,type PromoGateway} from '../src/checkout/promoSandbox.ts';
const code='SORAIA-TEST-100', nonce=()=>randomBytes(32).toString('hex');
const items=INITIAL_CATALOG.slice(0,2).map((p,i)=>({productId:p.id,colorwayId:p.colorways[0].id,expectedPriceCents:Math.round(p.priceUsd*100),quantity:1+i,size:'M'}));
const quote=()=>promoQuote(items,INITIAL_CATALOG);
const config={SORAIA_TEST_PROMO_ENABLED:'1',NODE_ENV:'test',SORAIA_PAYMENT_MODE:'test',SORAIA_CHECKOUT_ORIGIN:'http://127.0.0.1:3000',SORAIA_TEST_PROMO_STRIPE_KEY:'sk_test_fixture',SORAIA_TEST_PROMO_WEBHOOK_SECRET:'whsec_fixture'};
const sdk=new Stripe('sk_test_fixture');
function provider(){
 let created=0,canceled=0,reads=0,s:any,p:any;
 const g={
  create:async(r:any)=>{created++;const params=testParams(r,config.SORAIA_CHECKOUT_ORIGIN);p={id:'pi_fixture',livemode:false,currency:'usd',amount:100,capture_method:'manual',metadata:params.payment_intent_data!.metadata,amount_received:0,amount_capturable:100,status:'requires_capture'};
   return s={id:'cs_test_fixture',status:'open',mode:'payment',amount_total:100,currency:'usd',metadata:params.metadata,client_reference_id:r.id,livemode:false,url:'https://checkout.stripe.com/c/pay/fixture',payment_intent:null};},
  read:async(id:string)=>{assert.equal(id,s.id);reads++;return s;},
  cancel:async(id:string,ref:string)=>{assert.equal(id,p.id);assert.equal(ref,p.metadata.soraiaTest);canceled++;p.status='canceled';p.amount_capturable=0;return p;},
  event:(raw:Buffer,sig:string)=>sdk.webhooks.constructEvent(raw,sig,'whsec_fixture')
 } as unknown as PromoGateway;
 return {g,complete(){s.status='complete';s.payment_intent=p},get p(){return p},get s(){return s},get calls(){return {created,canceled,reads}}};
}
test('explicit opt-in, loopback origin/socket and dedicated test credentials only',()=>{
 assert.ok(promoSettings(config));
 for(const e of [{SORAIA_TEST_PROMO_ENABLED:'0'},{NODE_ENV:'production'},{VERCEL:'1'},{SORAIA_PAYMENT_MODE:'live'},{SORAIA_TEST_PROMO_STRIPE_KEY:'sk_live_fixture'},{SORAIA_TEST_PROMO_WEBHOOK_SECRET:''},{SORAIA_CHECKOUT_ORIGIN:'https://store.example'},{SORAIA_CHECKOUT_ORIGIN:'http://localhost:3000/path'}])assert.equal(promoSettings({...config,...e}),null);
 const cfg=promoSettings(config), address=(headers:Record<string,string>,ip='127.0.0.1')=>({socket:{remoteAddress:ip},get:(k:string)=>headers[k]} as any);
 assert.ok(localPromoRequest(address({host:'127.0.0.1:3000'}),cfg));
 for(const req of [address({host:'store.example'}),address({host:'127.0.0.1:3000',origin:'https://elsewhere.example'}),address({host:'127.0.0.1:3000','x-forwarded-for':'127.0.0.1'}),address({host:'127.0.0.1:3000'},'192.0.2.1')])assert.equal(localPromoRequest(req,cfg),false);
});
test('100% server-computed merchandise discount across items and quantities; invalid code, stale SKU or line fails',()=>{
 promoCode('  soraia-test-100  ');assert.throws(()=>promoCode('x'));assert.throws(()=>promoRef('weak'));
 const q=quote();assert.equal(q.subtotalCents,items.reduce((sum,i)=>sum+i.expectedPriceCents*i.quantity,0));assert.equal(q.discountCents,q.subtotalCents);assert.equal(q.totalCents+q.shippingCents+q.taxCents,0);assert.equal(q.authorizationCents,100);
 for(const line of [{...items[0],expectedPriceCents:1},{...items[0],size:'BAD'},{...items[0],quantity:-1},{...items[0],colorwayId:'missing'},{...items[0],productId:'missing'}])assert.throws(()=>promoQuote([line],INITIAL_CATALOG));
 assert.throws(()=>promoQuote([items[0],items[0]],INITIAL_CATALOG));
});
test('durable reservations are idempotent, cart-bound, and capped across connections',()=>{
 const dir=mkdtempSync(join(tmpdir(),'soraia-promo-')),file=join(dir,'fixture.sqlite'),ref=promoRef(nonce()),q=quote();let b=promoLedger(file);
 try{b.reserve(ref,q);b.close();b=promoLedger(file);assert.equal(b.get(ref)?.state,'open');assert.deepEqual(b.pending(),[ref]);b.reserve(ref,q);
  assert.throws(()=>b.reserve(ref,promoQuote([items[0]],INITIAL_CATALOG)),/bag changed/);for(let i=1;i<12;i++)b.reserve(promoRef(nonce()),q);
  assert.throws(()=>b.reserve(promoRef(nonce()),q),/test limit/);assert.equal(b.pending().length,12);
 }finally{b.close();rmSync(dir,{recursive:true});}
});
test('manual authorization only; verified zero-capture cancellation, replay, and no capture/fulfillment calls',async()=>{
 const b=promoLedger(':memory:'),pr=provider(),id=promoRef(nonce());try{
  const r=b.reserve(id,quote()),params=testParams(r,config.SORAIA_CHECKOUT_ORIGIN);assert.equal(params.payment_intent_data?.capture_method,'manual');assert.equal(params.line_items?.[0].price_data?.unit_amount,100);assert.equal(params.line_items?.length,1);assert.equal(params.metadata?.soraiaCheckout,undefined);
  await startPromo(b,pr.g,id,quote());await startPromo(b,pr.g,id,quote());assert.equal(pr.calls.created,1);
  assert.equal((await reconcilePromo(b,pr.g,id)).state,'open');assert.equal(pr.calls.canceled,0);
  pr.complete();const result=await reconcilePromo(b,pr.g,id);assert.equal(result.state,'voided');assert.equal(result.chargedCents,0);assert.equal(pr.calls.canceled,1);assert.deepEqual(b.pending(),[]);
  assert.equal((await reconcilePromo(b,pr.g,id,pr.s.id)).state,'voided');assert.equal(pr.calls.canceled,1);
  await assert.rejects(()=>reconcilePromo(b,pr.g,id,'cs_test_other'),/Different test session/);
 }finally{b.close();}
});
test('bad provider data, captured PI, and expiration cannot fabricate a successful test',async()=>{
 for(const mode of ['live','value','captured','abandoned','canceled'] as const){
  const b=promoLedger(':memory:'),pr=provider(),id=promoRef(nonce());try{
   await startPromo(b,pr.g,id,quote());pr.complete();
   if(mode==='live'){pr.s.livemode=true;await assert.rejects(()=>reconcilePromo(b,pr.g,id),/does not match/);}
   if(mode==='value'){pr.p.amount=200;await assert.rejects(()=>reconcilePromo(b,pr.g,id),/does not match/);}
   if(mode==='captured'){pr.p.amount_received=100;pr.p.status='succeeded';const r=await reconcilePromo(b,pr.g,id);assert.equal(r.state,'failed');assert.equal(r.chargedCents,null);}
   if(mode==='abandoned'){pr.s.status='expired';assert.equal((await reconcilePromo(b,pr.g,id)).state,'expired');}
   if(mode==='canceled'){pr.p.status='canceled';pr.p.amount_capturable=0;assert.equal((await reconcilePromo(b,pr.g,id)).state,'expired');}
   assert.equal(pr.calls.canceled,0);
  }finally{b.close();}
 }
});
test('lost cancel response recovers from persisted authorization; duplicate callback never recharges',async()=>{
 const b=promoLedger(':memory:'),pr=provider(),id=promoRef(nonce());try{
  await startPromo(b,pr.g,id,quote());pr.complete();
  const flaky={...pr.g,cancel:async(pi:string,ref:string)=>{await pr.g.cancel(pi,ref);throw Error('timeout')}} as PromoGateway;
  await assert.rejects(()=>reconcilePromo(b,flaky,id),/timeout/);assert.equal(b.get(id)?.state,'authorized');
  assert.equal((await reconcilePromo(b,pr.g,id)).state,'voided');assert.equal(pr.calls.canceled,1);
 }finally{b.close();}
});
test('actual HTTP routes: hosted test start, signed webhook with no browser return, private poll, production 404',async()=>{
 const b=promoLedger(':memory:'),pr=provider(),app=express(),deps={book:()=>b,gateway:()=>pr.g};
 mountPromoWebhook(app,deps);app.use(express.json());mountPromoRoutes(app,deps);
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(res=>server.on('listening',res));
 const port=(server.address() as any).port,base='http://127.0.0.1:'+port,n=nonce();
 const original=Object.fromEntries([...Object.keys(config),'VERCEL'].map(k=>[k,process.env[k]]));
 Object.assign(process.env,config,{SORAIA_CHECKOUT_ORIGIN:base});delete process.env.VERCEL;
 const post=(path:string,data:any,headers:Record<string,string>={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 try{
  assert.equal((await post('/api/checkout/promo/quote',{promoCode:'wrong',items})).status,400);
  const q=await post('/api/checkout/promo/quote',{promoCode:code,items});assert.equal(q.status,200);assert.equal((await q.json()).totalCents,0);
  const s=await post('/api/checkout/promo/start',{promoCode:code,items,nonce:n});assert.equal(s.status,200);assert.equal((await s.json()).authorizationCents,100);pr.complete();
  const ev={type:'checkout.session.completed',livemode:false,data:{object:structuredClone(pr.s)}},path='/api/webhooks/stripe-card-test';
  assert.throws(()=>eventRef({...ev,livemode:true} as any),/sandbox/);
  assert.equal((await post(path,ev,{'stripe-signature':'invalid'})).status,400);assert.equal(pr.calls.canceled,0);
  const sig=sdk.webhooks.generateTestHeaderString({payload:JSON.stringify(ev),secret:'whsec_fixture'});
  for(let i=0;i<2;i++)assert.equal((await post(path,ev,{'stripe-signature':sig})).status,200);assert.equal(pr.calls.canceled,1);
  const r=await post('/api/checkout/promo/status',{nonce:n});assert.equal((await r.json()).state,'voided');
  assert.equal((await post('/api/checkout/promo/status',{nonce:nonce()})).status,404);
  process.env.NODE_ENV='production';assert.equal((await post('/api/checkout/promo/start',{promoCode:code,items,nonce:nonce()})).status,404);
 }finally{for(const [k,v] of Object.entries(original))if(v===undefined)delete process.env[k];else process.env[k]=v;
  await new Promise<void>((res,rej)=>server.close(e=>e?rej(e):res()));b.close();}
});
