import test from 'node:test';
import assert from 'node:assert/strict';
import {fulfillmentSettingsReady,fulfillmentCountry,quoteCheckout,verifyCheckoutQuote,QuoteError,type QuoteInput} from '../src/fulfillment/quote.ts';
import {makeOrderNotice,makeTaxJob,renderNotice,sendNotice,writeTaxTransaction} from '../src/fulfillment/notices.ts';
import {checkTransition,changeDispatch} from '../src/fulfillment/routes.ts';
import {purchaseLabel,drainQueue} from '../src/fulfillment/worker.ts';
const now=1723456789000;
const environment={SORAIA_SHIPPING_ENABLED:'1',SORAIA_TAX_READY:'1',EASYPOST_API_KEY:'test-fake',SORAIA_STRIPE_TAX_KEY:'test-fake',SORAIA_GARMENT_TAX_CODE:'txcd_10000000',SORAIA_QUOTE_SECRET:'a'.repeat(40),
 SORAIA_SHIP_FROM_JSON:JSON.stringify({name:'Warehouse',street1:'1 Example',city:'Portland',zip:'97201',country:'US'}),SORAIA_PARCEL_JSON:JSON.stringify({lengthIn:10,widthIn:6,heightIn:1,tareGrams:50,maxGoodsGrams:1200,maxItems:3})};
const input:QuoteInput={address:{name:'Test Only',line1:'2 Example',city:'Portland',postalCode:'97201',countryCode:'US'},items:[{productId:'sock',size:'S',colorwayId:'blue',unitPriceCents:500,quantity:2,weightGrams:100}],subtotalCents:1000,currency:'USD'};
const ok=(obj:any)=>new Response(JSON.stringify(obj),{status:200,headers:{'Content-Type':'application/json'}});
const counts={ep:0,tax:0};
const fetcher:typeof fetch=async(u,opts)=>{
 if(String(u)==='https://api.easypost.com/v2/shipments'){counts.ep++;assert.equal(opts?.method,'POST');const {shipment}=JSON.parse(String(opts!.body));assert.equal(shipment.to_address.country,'US');assert.equal(shipment.parcel.weight,8.82);return ok({id:'shp_test',mode:'test',rates:[{id:'rate_test',shipment_id:'shp_test',rate:'3.45',currency:'USD',carrier:'Fixture Carrier',service:'Tracked',delivery_days:2}]})}
 if(String(u)==='https://api.stripe.com/v1/tax/calculations'){counts.tax++;const f=opts!.body as URLSearchParams;assert.equal(f.get('line_items[0][amount]'),'1000');assert.equal(f.get('line_items[0][quantity]'),'2');assert.equal(f.get('shipping_cost[amount]'),'345');return ok({id:'taxcalc_test',livemode:false,tax_breakdown:[{taxability_reason:'standard_rated'}],currency:'usd',amount_total:1455,tax_amount_exclusive:110,expires_at:now/1000+900})}
 throw Error('No real networking in fixture.');
};
test('quote requires explicit configuration; unsupported countries and oversized parcels never contact a provider',async()=>{
 let calls=0;const dontFetch=async()=>{calls++;throw Error('unreachable')};
 await assert.rejects(quoteCheckout(input,{env:{},fetcher:dontFetch}),QuoteError);
 const options={env:environment,fetcher:dontFetch};
 await assert.rejects(quoteCheckout({...input,address:{...input.address,countryCode:'SG'}},options),/International checkout/);
 await assert.rejects(quoteCheckout({...input,items:[{...input.items[0],weightGrams:9000}]},options),/packing/);
 await assert.rejects(quoteCheckout({...input,subtotalCents:90},options),/changed/);assert.equal(calls,0);
});
test('live carrier/tax response is bound to actual bag and shipping address; zero fake tracking',async()=>{
 const opts={env:environment,fetcher,now:()=>now},q=await quoteCheckout(input,opts);
 assert.equal(q.rates.length,1);const x=q.rates[0];assert.equal(x.shippingCents,345);assert.equal(x.taxCents,110);assert.equal('trackingCode' in x,false);
 assert.equal(verifyCheckoutQuote(input,x.id,opts).taxCalculationId,'taxcalc_test');
 assert.throws(()=>verifyCheckoutQuote({...input,address:{...input.address,city:'Other'}},x.id,opts),/changed/);
 assert.throws(()=>verifyCheckoutQuote({...input,items:[{...input.items[0],colorwayId:'other'}]},x.id,opts),/changed/);
 assert.throws(()=>verifyCheckoutQuote(input,x.id+'x',opts),/current/);
 assert.throws(()=>verifyCheckoutQuote(input,x.id,{...opts,now:()=>now+600001}),/expired/);
 await assert.rejects(quoteCheckout(input,{...opts,fetcher:async()=>new Response('',{status:500})}),/provider/);
});
test('mail and tax integrations use fixed provider endpoints and idempotent job ids',async()=>{
 const env={...environment,SORAIA_SEND_EMAIL:'1',RESEND_API_KEY:'test-only',SORAIA_RECEIPTS_FROM:'orders@example.test',SORAIA_TAX_RECORDING:'1'};
 const notice=makeOrderNotice('ORD1','confirmed','customer@example.test',now),t=makeTaxJob('ORD1','confirmed','taxcalc_test',now);assert.equal(notice.id,t.id);assert.equal(notice.data.state,'pending');
 const message=renderNotice({orderNumber:'ORD1',currency:'USD',totalLocal:14.55},'ORD1','confirmed');
 assert.match(message.text,/14.55/);
 const seen:string[]=[];
 const fake:typeof fetch=async(url,opts)=>{const u=String(url),hdr=new Headers(opts!.headers);assert.ok(hdr.get('Idempotency-Key'));seen.push(u);
 if(u.endsWith('/emails')) {const email=JSON.parse(opts!.body as string);assert.deepEqual(email.to,['customer@example.test']);assert.ok(!email.html);return ok({id:'accepted-1'})}
 if(u.endsWith('/create_reversal'))assert.equal((opts!.body as URLSearchParams).get('original_transaction'),'tax_1');
 return ok({id:'tax_1'})};
 await assert.rejects(sendNotice(notice.id,notice.data.recipient,message,{},fake));
 assert.equal(await sendNotice(notice.id,notice.data.recipient,message,env,fake),'accepted-1');
 assert.equal(await writeTaxTransaction(t.id,'confirmed','taxcalc_test',undefined,env,fake),'tax_1');
 await assert.rejects(writeTaxTransaction('ORD1_refunded','refunded','taxcalc_test',undefined,env,fake),/Awaiting/);
 await writeTaxTransaction('ORD1_refunded','refunded','taxcalc_test','tax_1',env,fake);
 assert.equal(seen.length,3);
});
function fakeStore(seed:Record<string,any>){const map=new Map(Object.entries(seed));
 const ref=(path:string)=>({path,id:path.split('/').at(-1),async update(v:any){map.set(path,{...map.get(path),...v})}});
 const snap=(r:any)=>({exists:map.has(r.path),id:r.id,ref:r,data:()=>map.has(r.path)?{...map.get(r.path)}:undefined});
 return {map,db:{doc:ref,runTransaction:async(fn:any)=>{const ops:(()=>void)[]=[];
 const tx={get:async(r:any)=>snap(r),getAll:async(...rs:any[])=>rs.map(snap),create:(r:any,v:any)=>{if(map.has(r.path))throw Error('exists');ops.push(()=>{map.set(r.path,v)})},update:(r:any,v:any)=>ops.push(()=>{map.set(r.path,{...map.get(r.path),...v})})};const x=await fn(tx);ops.forEach(f=>f());return x},
 collection:(q:string)=>({where:(_a:string,_op:string,t:number)=>({orderBy:()=>({limit:()=>({get:async()=>({docs:[...map].filter(([k,v])=>k.startsWith(q+'/')&&typeof v.nextAt==='number'&&v.nextAt<=t).map(([k])=>snap(ref(k)))})})})})})} as any};
}
test('only ordered staff transitions with actual tracking; shipping outbox and audit share one transaction',async()=>{
 const {db,map}=fakeStore({'orders/O1':{status:'confirmed',customerEmail:'buyer@example.test'},'checkoutSessions/O1':{state:'confirmed'},'admins/u1':{}});
 await assert.rejects(changeDispatch(db,'wrong','O1',{status:'packed'}),/Staff/);
 await assert.rejects(changeDispatch(db,'u1','O1',{status:'shipped',trackingCode:'ABC123456'}),/changed/);
 await changeDispatch(db,'u1','O1',{status:'packed'});
 await assert.rejects(changeDispatch(db,'u1','O1',{status:'shipped'}),/tracking/);
 await changeDispatch(db,'u1','O1',{status:'shipped',trackingCode:'ABC123456'});await changeDispatch(db,'u1','O1',{status:'shipped',trackingCode:'ABC123456'});
 assert.equal(map.get('mailOutbox/O1_shipped').state,'pending');assert.ok(map.has('fulfillmentAudit/O1_shipped'));await changeDispatch(db,'u1','O1',{status:'delivered'});
 assert.throws(()=>checkTransition({status:'refunded'},{status:'packed'}),/changed/);
});
test('outbox sends once and erases recipient, refund registration waits for confirmed tax',async()=>{
 const notice=makeOrderNotice('ord','confirmed','one@example.test',now),sale=makeTaxJob('ord','confirmed','taxcalc_test',now),reversal=makeTaxJob('ord','refunded','taxcalc_test',now);
 const {db,map}=fakeStore({'orders/ord':{orderNumber:'ORD'},['mailOutbox/'+notice.id]:notice.data,['taxOutbox/'+reversal.id]:reversal.data,['taxOutbox/'+sale.id]:sale.data});
 const opts={env:{...environment,SORAIA_SEND_EMAIL:'1',RESEND_API_KEY:'fake',SORAIA_RECEIPTS_FROM:'receipts@example.test',SORAIA_TAX_RECORDING:'1'},fetcher:async(u:any)=>ok({id:String(u).includes('stripe.com')?'tax_abc':'sent'}),now:()=>now};
 assert.equal((await drainQueue(db,'mailOutbox',opts)).processed,1);assert.equal((await drainQueue(db,'mailOutbox',opts)).processed,0);
 assert.equal(map.get('mailOutbox/'+notice.id).state,'done');assert.notEqual(map.get('mailOutbox/'+notice.id).recipient,notice.data.recipient);
 await drainQueue(db,'taxOutbox',opts);assert.equal(map.get('taxOutbox/'+reversal.id).state,'pending');
 await drainQueue(db,'taxOutbox',{...opts,now:()=>now+60001});assert.equal(map.get('taxOutbox/'+reversal.id).state,'done');
});
test('label buy requires a packed order and cost ceiling, without marking parcel shipped; no duplicate or blind retries',async()=>{
 const {db,map}=fakeStore({'orders/O2':{status:'packed'},'checkoutSessions/O2':{state:'confirmed',fulfillmentQuote:{shipmentId:'shp_1',rateId:'rate_1',shippingCents:345}}});
 const cfg={env:{SORAIA_LABEL_PURCHASE:'1',EASYPOST_API_KEY:'fake'},fetcher:async(u:any)=>String(u).endsWith('/buy')?ok({id:'shp_1',selected_rate:{id:'rate_1'},tracking_code:'ABC123456',postage_label:{label_url:'https://label.example.test'}}):ok({id:'shp_1',mode:'test',rates:[{id:'rate_1',currency:'USD',rate:'3.45'}]})};
 await assert.rejects(purchaseLabel(db,'O2',200,cfg),/acceptable/);
 await purchaseLabel(db,'O2',345,cfg);assert.equal(map.get('fulfillmentLabels/O2').state,'purchased');assert.equal(map.get('orders/O2').status,'packed');
 await assert.rejects(purchaseLabel(db,'O2',345,cfg),/Existing/);
});
const phPolicy={country:'PH',regime:'Fictional test classification',revision:'fixture-policy-1',basis:'Fixture only; not a legal conclusion',validFrom:'2024-01-01',validThrough:'2024-12-31',approved:true,mode:'inclusive',rateBasisPoints:700,shippingTaxable:false};
const lane={carrier:'Example Courier',service:'Standard',postalCodes:['1000'],maxPackedGrams:500,shippingCents:300,transit:'Estimate supplied by merchant'};
const phCard={country:'PH',revision:'fixture-lanes-1',validFrom:phPolicy.validFrom,validThrough:phPolicy.validThrough,approved:true,lanes:[{...lane,maxPackedGrams:900,shippingCents:990},lane]};
const phEnv={...environment,EASYPOST_API_KEY:undefined,SORAIA_STRIPE_TAX_KEY:undefined,SORAIA_SHIP_FROM_JSON:JSON.stringify({name:'Fixture',street1:'1 Test',city:'Manila',zip:'1000',country:'PH'}),SORAIA_TAX_PROVIDER:'reviewed-ph',SORAIA_REVIEWED_PH_TAX_JSON:JSON.stringify(phPolicy),SORAIA_SHIPPING_PROVIDER:'verified-domestic',SORAIA_VERIFIED_RATES_JSON:JSON.stringify(phCard)};
const phInput={...input,address:{...input.address,city:'Manila',countryCode:'PH',postalCode:'1000'}};
const offline:typeof fetch=async()=>{throw Error('no provider allowed for domestic mode')};
test('reviewed PH physical-goods config: real lane only, tax included versus on top, never assumes a national tax rate or provider',async()=>{
 const opts={env:phEnv,now:()=>now,fetcher:offline};
 const quote=await quoteCheckout(phInput,opts),q=quote.rates[0];
 assert.equal(quote.rates.length,1);assert.equal(q.shippingCents,300);assert.equal(q.taxCents,0);assert.equal(q.includedTaxCents,65);
 const signed=verifyCheckoutQuote(phInput,q.id,opts);assert.match(signed.taxCalculationId,/^domtax_/);assert.equal(signed.taxPolicyRevision,phPolicy.revision);assert.equal(signed.taxMode,'inclusive');
 const exclusive={...opts,env:{...phEnv,SORAIA_REVIEWED_PH_TAX_JSON:JSON.stringify({...phPolicy,shippingTaxable:true,mode:'exclusive'})}};
 const other=(await quoteCheckout(phInput,exclusive)).rates[0];assert.equal(other.taxCents,91);assert.equal(other.includedTaxCents,0);
 assert.throws(()=>verifyCheckoutQuote(phInput,q.id,exclusive),/changed/);
 await assert.rejects(quoteCheckout({...phInput,address:{...phInput.address,postalCode:'4040'}},opts),/carrier service/);
 await assert.rejects(quoteCheckout(phInput,{...opts,now:()=>Date.UTC(2025,0)}),/expired/);
 for(const bad of [{...phPolicy,rateBasisPoints:0},{...phPolicy,approved:false},{...phPolicy,regime:''},{...phPolicy,basis:''}])await assert.rejects(quoteCheckout(phInput,{...opts,env:{...phEnv,SORAIA_REVIEWED_PH_TAX_JSON:JSON.stringify(bad)}}),/policy/);
 await assert.rejects(quoteCheckout(phInput,{...opts,env:{...phEnv,SORAIA_TAX_PROVIDER:'stripe-tax',SORAIA_STRIPE_TAX_KEY:'fixture'}}),/physical-goods/);
 assert.equal(fulfillmentCountry(environment),'US');assert.equal(fulfillmentSettingsReady({}),false);assert.equal(fulfillmentSettingsReady({...environment,SORAIA_TAX_PROVIDER:'typo'}),false);
});
test('reviewed tax worker persists original and full reversal including included tax, without calling a tax provider',async()=>{
 const q=(await quoteCheckout(phInput,{env:phEnv,fetcher:offline,now:()=>now})).rates[0],fulfillmentQuote=verifyCheckoutQuote(phInput,q.id,{env:phEnv,now:()=>now});
 const sale=makeTaxJob('ph','confirmed',fulfillmentQuote.taxCalculationId,now),refund=makeTaxJob('ph','refunded',fulfillmentQuote.taxCalculationId,now);
 const {db,map}=fakeStore({'checkoutSessions/ph':{state:'refunded',fulfillmentQuote,subtotal:1000,total:1300},['taxOutbox/'+refund.id]:refund.data,['taxOutbox/'+sale.id]:sale.data});
 const opts={env:{...phEnv,SORAIA_TAX_RECORDING:'1'},fetcher:offline,now:()=>now};assert.equal((await drainQueue(db,'taxOutbox',opts)).processed,1);
 assert.equal((await drainQueue(db,'taxOutbox',{...opts,now:()=>now+60001})).processed,1);
 const a=map.get('fulfillmentTaxRecords/ph_confirmed'),b=map.get('fulfillmentTaxRecords/ph_refunded');
 assert.equal(a.includedTaxCents,65);assert.equal(b.includedTaxCents,-65);assert.equal(b.grossCents,-1300);assert.equal(b.original,'local_ph_confirmed');assert.equal(a.policyRevision,phPolicy.revision);assert.equal(b.addedTaxCents+0,0);
 assert.equal((await drainQueue(db,'taxOutbox',{...opts,now:()=>now+120000})).processed,0);
});
