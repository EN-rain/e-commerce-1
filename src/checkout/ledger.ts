import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { GARMENT_SIZES, type GarmentSize, type Product } from '../data/catalog.ts';
import { adjustVariantStock, readVariantStock } from '../data/variantStock.ts';
import { makeOrderNotice,makeTaxJob } from '../fulfillment/notices.ts';

export class CheckoutError extends Error { constructor(public httpStatus:number, message:string){super(message)} }
export function check(value:unknown, status:number, message:string):asserts value { if(!value) throw new CheckoutError(status,message) }
export type Provider='stripe'|'paypal';
export type Address={line1:string;city:string;state:string;postalCode:string;countryCode:string;name:string};
export type Item={productId:string;size:GarmentSize;colorwayId:string;quantity:number;expectedPriceCents:number};
export type Line=Item & {sku:string;name:string;imageUrl:string;colorwayName:string;unitPriceCents:number;weightGrams:number};
export type Quote={id?:string;carrierName:string;serviceName:string;shippingCents:number;taxCents:number;includedTaxCents?:number;taxPolicyRevision?:string;shipmentId:string;rateId:string;taxCalculationId:string;expiresAt:number};
export type Session={id:string;fingerprint:string;clientFingerprint:string;state:'open'|'confirmed'|'review'|'refunded'|'cancelled';provider:Provider;providerId?:string;url?:string;captureId?:string;mode:'test'|'live';userId:string|null;customerEmail:string;address:Address;lines:Line[];fulfillmentQuote:Quote;subtotal:number;total:number;createdAt:number;holdUntil:number;providerExpiresAt:number};
type Raw=Record<string,any>;
export interface Tx { read(path:string):Promise<Raw|null>; write(path:string,value:Raw):void; patch(path:string,value:Raw):void }
export interface Store{run<T>(fn:(tx:Tx)=>Promise<T>):Promise<T>}
export const firestoreStore=(db:Firestore):Store=>({run:fn=>db.runTransaction(t=>fn({
  async read(path){const d=await t.get(db.doc(path));return d.exists?d.data()!:null},
  write(path,v){t.set(db.doc(path),v)},patch(path,v){t.update(db.doc(path),v)}
}))});
const identifier=/^[a-zA-Z0-9_-]{1,100}$/;
export const digest=(v:string)=>createHash('sha256').update(v).digest('hex');
export const cartId=(nonce:unknown)=>{check(typeof nonce==='string'&&/^[a-f0-9]{64}$/.test(nonce),400,'Invalid checkout reference.');return digest('soraia-checkout-v1:'+nonce)};
const safeText=(v:unknown,n:number)=>typeof v==='string'&&!/[\u0000-\u001f\u007f]/.test(v)&&v.trim().length>=1&&v.trim().length<=n;
export function input(body:any){
 const a=body?.address;check(a&&safeText(a.name,100)&&safeText(a.line1,160)&&safeText(a.city,100)&&safeText(a.postalCode,20)&&typeof a.countryCode==='string'&&/^[A-Z]{2}$/.test(a.countryCode)&&(!a.state||safeText(a.state,80)),400,'Enter a valid recipient, address and postal code.');
 const address:Address={name:a.name.trim(),line1:a.line1.trim(),city:a.city.trim(),postalCode:a.postalCode.trim(),countryCode:a.countryCode,state:(a.state||'').trim()};
 const customerEmail=String(body.customerEmail??'').trim();check(customerEmail.length<=180&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail),400,'Enter a receipt email.');
 check(Array.isArray(body.items)&&body.items.length>0&&body.items.length<=25,400,'Choose between 1 and 25 variants.');
 const seen=new Set<string>();const items:Item[]=body.items.map((i:any)=>{check(i&&typeof i.productId==='string'&&identifier.test(i.productId)&&typeof i.colorwayId==='string'&&identifier.test(i.colorwayId)&&GARMENT_SIZES.includes(i.size)&&Number.isSafeInteger(i.quantity)&&i.quantity>=1&&i.quantity<=20&&Number.isSafeInteger(i.expectedPriceCents)&&i.expectedPriceCents>0,400,'Invalid cart item.');const k=JSON.stringify([i.productId,i.colorwayId,i.size]);check(!seen.has(k),400,'Duplicate cart variant.');seen.add(k);return {productId:i.productId,size:i.size,colorwayId:i.colorwayId,quantity:i.quantity,expectedPriceCents:i.expectedPriceCents}});
 return {address,customerEmail,items};
}
const path=(id:string)=>'checkoutSessions/'+id;
function lineFor(p:Raw|null,i:Item):Line{check(p,409,'A garment is no longer available.');const prod=p as Product,c=prod.colorways?.find(x=>x.id===i.colorwayId),price=Math.round(prod.priceUsd*100);
 check(c&&Number.isSafeInteger(price)&&price>0&&price===i.expectedPriceCents,409,'A garment or price changed. Refresh your bag.');
 check(readVariantStock(prod,i.colorwayId,i.size)>=i.quantity,409,'Not enough allocated stock for the selected color and size.');
 check(Number.isSafeInteger(prod.weightGrams)&&prod.weightGrams>0&&prod.weightGrams<=30000,409,'Garment shipping information is unavailable.');
 return {...i,sku:prod.sku,name:prod.name,imageUrl:prod.imageUrl??'',colorwayName:c.name,unitPriceCents:price,weightGrams:prod.weightGrams};
}
const idsFor=(items:Item[])=>[...new Set(items.map(i=>i.productId))];
async function products(tx:Tx,ids:string[]){return new Map(await Promise.all(ids.map(async id=>[id,await tx.read('products/'+id)] as const)))}
export async function loadLines(store:Store,items:Item[]){return store.run(async tx=>{const docs=await products(tx,idsFor(items));return items.map(i=>lineFor(docs.get(i.productId)??null,i))})}
export const quoteInput=(address:Address,lines:Line[])=>({address,items:lines.map(x=>({productId:x.productId,size:x.size,colorwayId:x.colorwayId,quantity:x.quantity,unitPriceCents:x.unitPriceCents,weightGrams:x.weightGrams})),subtotalCents:lines.reduce((n,i)=>n+i.quantity*i.unitPriceCents,0),currency:'USD' as const});
type Hold={until:number;lines:{size:GarmentSize;colorwayId:string;quantity:number}[]};
function active(raw:Raw|null,now:number){return Object.fromEntries(Object.entries((raw?.holds??{}) as Record<string,Hold>).filter(([,v])=>v.until>now))}
export async function reserve(store:Store,s:Session,now=Date.now()){return store.run(async tx=>{
 const existing=await tx.read(path(s.id)) as Session|null;if(existing){check(existing.fingerprint===s.fingerprint,409,'Checkout changed; start a new order.');return existing}
 check(s.holdUntil>now&&s.providerExpiresAt>now,409,'This reservation expired.');
 const ids=idsFor(s.lines),ps=await products(tx,ids);
 const holds=await Promise.all(ids.map(id=>tx.read('checkoutHolds/'+id)));
 // A real carrier shipment and Stripe Tax calculation may each back only one order.
 const q=s.fulfillmentQuote,claims=[...(q.shipmentId.startsWith('shp_')?[q.shipmentId]:[]),...(q.taxCalculationId.startsWith('taxcalc_')?[q.taxCalculationId]:[])].map(id=>'checkoutQuoteClaims/'+digest(s.mode+':'+id));
 const claimed=await Promise.all(claims.map(id=>tx.read(id)));check(claimed.every(c=>!c||c.sessionId===s.id),409,'This shipping quote was already used. Request a new quote.');
 const fresh=s.lines.map(i=>lineFor(ps.get(i.productId)??null,i));check(JSON.stringify(fresh)===JSON.stringify(s.lines),409,'Review the updated bag before paying.');
 const updates=ids.map((id,ix)=>{const h=active(holds[ix],now),lines=s.lines.filter(x=>x.productId===id);check(Object.keys(h).length<120,409,'This garment is busy; try again later.');
 for(const i of lines){const held=Object.values(h).flatMap(x=>x.lines).filter(x=>x.size===i.size&&x.colorwayId===i.colorwayId).reduce((v,x)=>v+x.quantity,0);
 check(readVariantStock(ps.get(id) as Product,i.colorwayId,i.size)-held>=i.quantity,409,'The last unit is reserved for another checkout.')}
 h[s.id]={until:s.holdUntil,lines:lines.map(({size,colorwayId,quantity})=>({size,colorwayId,quantity}))};return h});
 claims.forEach(id=>tx.write(id,{sessionId:s.id,createdAt:now}));ids.forEach((id,ix)=>tx.write('checkoutHolds/'+id,{holds:updates[ix]}));tx.write(path(s.id),s);return s;
})}
export const loadSession=(store:Store,id:string)=>store.run(async tx=>await tx.read(path(id)) as Session|null);
export async function bind(store:Store,id:string,providerId:string,url:string){return store.run(async tx=>{const s=await tx.read(path(id));check(s&&(!s.providerId||s.providerId===providerId),409,'Payment link conflict.');tx.patch(path(id),{providerId,url});return {providerId,url}})}
// Only release early on a provider-confirmed expiration, or after the local
// capture window (PayPal captures can only be initiated by this server).
export async function cancelOpen(store:Store,id:string,provider:Provider,providerId:string|undefined,now=Date.now()){
 return store.run(async tx=>{
  const s=await tx.read(path(id)) as Session|null;
  if(!s||s.provider!==provider||(s.providerId&&s.providerId!==providerId)||s.state!=='open')return;
  const ids=idsFor(s.lines),h=await Promise.all(ids.map(i=>tx.read('checkoutHolds/'+i)));
  ids.forEach((i,n)=>{const kept=active(h[n],now);delete kept[id];tx.write('checkoutHolds/'+i,{holds:kept})});
  tx.patch(path(id),{state:'cancelled',cancelledAt:now});
 });
}
export type Paid={provider:Provider;providerId:string;sessionId:string;captureId:string;amount:number;currency:string;mode:'live'|'test'};
export async function settle(store:Store,p:Paid,now=Date.now()){return store.run(async tx=>{
 const s=await tx.read(path(p.sessionId)) as Session|null;
 check(s&&s.provider===p.provider&&s.mode===p.mode&&(!s.providerId||s.providerId===p.providerId)&&p.amount===s.total&&p.currency==='USD'&&p.captureId,409,'Payment did not match the stored checkout.');
 if(s.state==='confirmed'||s.state==='refunded'||s.state==='review'){check(s.captureId===p.captureId,409,'Settlement conflict.');return s.state}
 const capturePath='checkoutOperations/'+digest(p.provider+':'+p.captureId),op=await tx.read(capturePath);check(!op||op.sessionId===s.id,409,'Payment reference conflict.');
 const ids=idsFor(s.lines),ps=await products(tx,ids);const h=await Promise.all(ids.map(id=>tx.read('checkoutHolds/'+id)));
 const stock=new Map<string,Product>();const logs:Raw[]=[];let available=s.state==='open';
 for(const i of s.lines){const doc=stock.get(i.productId)??ps.get(i.productId) as Product|null;
 const otherHeld=Object.entries(active(h[ids.indexOf(i.productId)],now)).filter(([k])=>k!==s.id).flatMap(([,v])=>v.lines).filter(x=>x.colorwayId===i.colorwayId&&x.size===i.size).reduce((a,x)=>a+x.quantity,0);
 if(!doc||readVariantStock(doc,i.colorwayId,i.size)-otherHeld<i.quantity){available=false;break}
 const next={...doc,...adjustVariantStock(doc,i.colorwayId,i.size,-i.quantity)};stock.set(i.productId,next);
 logs.push({orderId:s.id,productId:i.productId,productName:i.name,colorwayId:i.colorwayId,size:i.size,delta:-i.quantity,newStock:readVariantStock(next,i.colorwayId,i.size),reason:'order_purchase',actorUid:'server',actorEmail:'',createdAt:new Date(now)});
 }
 for(let ix=0;ix<ids.length;ix++){const kept=active(h[ix],now);delete kept[s.id];tx.write('checkoutHolds/'+ids[ix],{holds:kept})}
 const state=available?'confirmed':'review';
 tx.patch(path(s.id),{state,providerId:p.providerId,captureId:p.captureId,settledAt:now});tx.write(capturePath,{sessionId:s.id});
 if(!available){tx.write('checkoutAlerts/'+s.id,{reason:'paid-stock-review',sessionId:s.id,createdAt:now});return state}
 for(const [id,prod] of stock)tx.patch('products/'+id,{stockBySize:prod.stockBySize,stockByColorway:prod.stockByColorway,updatedAt:new Date(now)});
 logs.forEach((v,ix)=>tx.write('inventoryLogs/'+s.id+'_'+ix,v));
 tx.write('orders/'+s.id,{id:s.id,orderNumber:'SOR-'+s.id.slice(0,12).toUpperCase(),userId:s.userId,customerEmail:s.customerEmail,customerName:s.address.name,
 shippingAddress:{...s.address,countryName:s.address.countryCode},carrierName:s.fulfillmentQuote.carrierName,trackingCode:'',currency:'USD',subtotalLocal:s.subtotal/100,shippingLocal:s.fulfillmentQuote.shippingCents/100,dutyLocal:0,taxLocal:s.fulfillmentQuote.taxCents/100,taxIncludedLocal:(s.fulfillmentQuote.includedTaxCents??0)/100,...(s.fulfillmentQuote.taxPolicyRevision?{taxPolicyRevision:s.fulfillmentQuote.taxPolicyRevision}:{}),totalLocal:s.total/100,paymentProvider:s.provider,paymentMode:s.mode==='live'?'live':'sandbox',paymentReference:p.captureId,status:'confirmed',items:s.lines.map(i=>({productId:i.productId,sku:i.sku,name:i.name,size:i.size,colorwayId:i.colorwayId,colorwayName:i.colorwayName,quantity:i.quantity,unitPriceLocal:i.unitPriceCents/100,imageUrl:i.imageUrl})),createdAt:new Date(now),updatedAt:new Date(now)});
 const notice=makeOrderNotice(s.id,'confirmed',s.customerEmail);tx.write('mailOutbox/'+notice.id,notice.data);
 const tax=makeTaxJob(s.id,'confirmed',s.fulfillmentQuote.taxCalculationId);tx.write('taxOutbox/'+tax.id,tax.data);
 return state;
})}
export async function recordRefund(store:Store,p:{provider:Provider;captureId:string;full:boolean;eventId:string;mode:'test'|'live'},now=Date.now()){return store.run(async tx=>{
 const op=await tx.read('checkoutOperations/'+digest(p.provider+':'+p.captureId));check(op,503,'Payment settlement has not been recorded. Retry.');
 const s=await tx.read(path(op.sessionId)) as Session|null;check(s&&s.captureId===p.captureId&&s.mode===p.mode,409,'Refund mismatch.');
 const ep='paymentEvents/'+digest(p.provider+':'+p.eventId);if(await tx.read(ep))return;
 if(!p.full){if(s.state==='refunded')return;const order=await tx.read('orders/'+s.id);if(order)tx.patch('orders/'+s.id,{paymentReview:true,updatedAt:new Date(now)});if(s.state==='confirmed')tx.patch(path(s.id),{state:'review',reviewReason:'partial-refund'});tx.write(ep,{sessionId:s.id,kind:'partial-refund',createdAt:now});tx.write('checkoutAlerts/'+s.id,{sessionId:s.id,reason:'partial-refund-review',createdAt:now});return}
 if(s.state==='refunded')return;
 const order=await tx.read('orders/'+s.id);const canRestore=order&&['confirmed','packed'].includes(order.status);
 const docs=canRestore?await products(tx,idsFor(s.lines)):new Map();
 const restored=new Map<string,Product>();let okay=!!canRestore;
 if(canRestore)for(const i of s.lines){const doc=restored.get(i.productId)??docs.get(i.productId);try{if(!doc)throw Error();const change=adjustVariantStock(doc,i.colorwayId,i.size,i.quantity);restored.set(i.productId,{...doc,...change})}catch{okay=false;break}}
 if(okay){for(const [id,v] of restored)tx.patch('products/'+id,{stockByColorway:v.stockByColorway,stockBySize:v.stockBySize,updatedAt:new Date(now)});s.lines.forEach((i,n)=>tx.write('inventoryLogs/'+s.id+'_return_'+n,{orderId:s.id,productId:i.productId,productName:i.name,colorwayId:i.colorwayId,size:i.size,delta:i.quantity,newStock:readVariantStock(restored.get(i.productId)!,i.colorwayId,i.size),reason:'order_refund',actorUid:'server',actorEmail:'',createdAt:new Date(now)}))}
 if(order){tx.patch('orders/'+s.id,{status:'refunded',paymentReview:false,restocked:okay,updatedAt:new Date(now)});const n=makeOrderNotice(s.id,'refunded',s.customerEmail);tx.write('mailOutbox/'+n.id,n.data);const tax=makeTaxJob(s.id,'refunded',s.fulfillmentQuote.taxCalculationId);tx.write('taxOutbox/'+tax.id,tax.data)}
 if(!order)tx.write('checkoutAlerts/'+s.id,{sessionId:s.id,reason:'undispatched-payment-refunded',createdAt:now});
 if(order&&!okay)tx.write('checkoutAlerts/'+s.id,{sessionId:s.id,reason:'refund-stock-review',createdAt:now});
 tx.patch(path(s.id),{state:'refunded',refundedAt:now});tx.write(ep,{sessionId:s.id,kind:'full-refund',createdAt:now});
})}
