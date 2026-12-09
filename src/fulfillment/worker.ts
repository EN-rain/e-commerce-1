import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {FieldValue,type Firestore} from 'firebase-admin/firestore';
import {getSoraiaFirestore} from '../../studio/firebaseRuntime.ts';
import {sendNotice,renderNotice,writeTaxTransaction} from './notices.ts';
import {requestJson,epAuth,type Delivery,type FulfillmentEnv} from './quote.ts';
import {validOrderId,validTracking} from './routes.ts';

const HOUR=3600000;
type Options={env?:FulfillmentEnv,fetcher?:typeof fetch,now?:()=>number};
export async function drainQueue(db:Firestore,queue:'mailOutbox'|'taxOutbox',opts:Options={}){
 const env=opts.env??process.env, now=opts.now??Date.now;
 if(queue==='mailOutbox'&&(env.SORAIA_SEND_EMAIL!=='1'||!env.RESEND_API_KEY||!env.SORAIA_RECEIPTS_FROM)||queue==='taxOutbox'&&env.SORAIA_TAX_RECORDING!=='1')return {enabled:false,processed:0};
 const pending=await db.collection(queue).where('nextAt','<=',now()).orderBy('nextAt').limit(30).get();
 let processed=0;
 for(const doc of pending.docs){
  const token=randomUUID(),start=now();
  const job=await db.runTransaction<Record<string,any>|undefined>(async tx=>{
   const data=(await tx.get(doc.ref)).data();
   if(!data||!['pending','working'].includes(data.state)||data.nextAt>start)return;
   if(data.firstAttempt&&start-data.firstAttempt>20*HOUR){tx.update(doc.ref,{state:'review',nextAt:FieldValue.delete(),lastError:'idempotency-window'});return}
   // A refund tax reversal cannot precede its original sale transaction.
   if(queue==='taxOutbox'&&data.kind==='refunded'){
    const sale=(await tx.get(db.doc('taxOutbox/'+data.orderId+'_confirmed'))).data();
    if(!sale||sale.state==='review'){tx.update(doc.ref,{state:'review',nextAt:FieldValue.delete(),lastError:'original-sale-needs-review'});return}
    if(sale.state!=='done'){tx.update(doc.ref,{nextAt:start+60000});return}
    data.original=sale.providerId;
   }
   if(queue==='taxOutbox'&&typeof data.taxCalculationId==='string'&&data.taxCalculationId.startsWith('domtax_')){
    const session=(await tx.get(db.doc('checkoutSessions/'+data.orderId))).data(), q=session?.fulfillmentQuote;
    if(!session||!q||!['confirmed','refunded','review'].includes(session.state)||data.kind==='refunded'&&session.state!=='refunded'||q.taxCalculationId!==data.taxCalculationId||!q.taxPolicyRevision||!q.taxRegime||!['inclusive','exclusive'].includes(q.taxMode)||![q.rateBasisPoints,q.shippingCents,q.taxCents,q.includedTaxCents,session.subtotal,session.total].every(x=>Number.isSafeInteger(x)&&x>=0)||session.total!==session.subtotal+q.shippingCents+q.taxCents||typeof q.shippingTaxable!=='boolean'){
     tx.update(doc.ref,{state:'review',nextAt:FieldValue.delete(),lastError:'unverified-domestic-tax-record'});return
    }
    const reversal=data.kind==='refunded', sign=reversal?-1:1;
    const ledgerId='local_'+doc.id;
    tx.create(db.doc('fulfillmentTaxRecords/'+doc.id),{orderId:data.orderId,kind:data.kind,calculationId:q.taxCalculationId,currency:'USD',policyRevision:q.taxPolicyRevision,regime:q.taxRegime,mode:q.taxMode,rateBasisPoints:q.rateBasisPoints,shippingTaxable:q.shippingTaxable,subtotalCents:sign*session.subtotal,shippingCents:sign*q.shippingCents,addedTaxCents:sign*q.taxCents,includedTaxCents:sign*q.includedTaxCents,grossCents:sign*session.total,original:reversal?data.original:null,recordedAt:start});
    tx.update(doc.ref,{state:'done',providerId:ledgerId,doneAt:start,nextAt:FieldValue.delete()});return {completedLocally:true};
   }
   if(queue==='taxOutbox'&&!(env.SORAIA_STRIPE_TAX_KEY||env.STRIPE_SECRET_KEY)){tx.update(doc.ref,{nextAt:start+15*60000,lastError:'tax-key-not-configured'});return}
   let message=data.message;
   if(queue==='mailOutbox'&&!message){const o=(await tx.get(db.doc('orders/'+data.orderId))).data();if(!o){tx.update(doc.ref,{state:'review',nextAt:FieldValue.delete(),lastError:'no-order'});return}message=renderNotice(o,data.orderId,data.kind);}
   tx.update(doc.ref,{state:'working',token,firstAttempt:data.firstAttempt||start,attempt:(data.attempt||0)+1,nextAt:start+60000,...(message?{message}:{})});
   return {...data,message};
  });
  if(!job)continue;
  if(job.completedLocally){processed++;continue}
  let id:string|undefined;
  try{id=queue==='mailOutbox'?await sendNotice('soraia-mail-'+doc.id,job.recipient,job.message,env,opts.fetcher):await writeTaxTransaction('soraia-tax-'+doc.id,job.kind,job.taxCalculationId,job.original,env,opts.fetcher)}catch{/* Do not log live addresses, provider payloads or secrets. */}
  const completed=await db.runTransaction(async tx=>{const live=(await tx.get(doc.ref)).data();if(!live||live.token!==token)return;
   if(id){tx.update(doc.ref,{state:'done',providerId:id,doneAt:now(),nextAt:FieldValue.delete(),token:FieldValue.delete(),message:FieldValue.delete(),recipient:FieldValue.delete()});return true}
   else {const review=live.attempt>=6;tx.update(doc.ref,{state:review?'review':'pending',token:FieldValue.delete(),lastError:'provider-incomplete',nextAt:review?FieldValue.delete():now()+Math.min(3600000,30000*2**live.attempt)})}
  });
  if(completed)processed++;
 }
 return {enabled:true,processed};
}
export async function purchaseLabel(db:Firestore,id:string,maxCents:number,opts:Options={}){
 const env=opts.env??process.env,f=opts.fetcher??fetch;
 if(!validOrderId(id)||!Number.isSafeInteger(maxCents)||maxCents<0||env.SORAIA_LABEL_PURCHASE!=='1'||!env.EASYPOST_API_KEY)throw Error('Label purchasing disabled or invalid input.');
 const order=db.doc('orders/'+id),session=db.doc('checkoutSessions/'+id),label=db.doc('fulfillmentLabels/'+id);
 const quote=await db.runTransaction(async tx=>{
  const [o,s,l]=await tx.getAll(order,session,label),q=s.data()?.fulfillmentQuote as Delivery|undefined;
  if(o.data()?.status!=='packed'||s.data()?.state!=='confirmed'||!q||q.shippingCents>maxCents||!/^shp_[a-zA-Z0-9_-]+$/.test(q.shipmentId)||!/^rate_[a-zA-Z0-9_-]+$/.test(q.rateId))throw Error('A packed verified order and acceptable carrier quote are required.');
  if(l.exists)throw Error('Existing label operation: inspect fulfillmentLabels and the carrier portal before taking any action.');
  const ownership=db.doc('fulfillmentShipmentClaims/'+q.shipmentId);if((await tx.get(ownership)).exists)throw Error('This carrier shipment is already claimed.');
  tx.create(ownership,{orderId:id});tx.create(label,{state:'reserved',shipmentId:q.shipmentId,rateId:q.rateId,at:new Date()});return q;
 });
 try{
  const url='https://api.easypost.com/v2/shipments/'+quote.shipmentId,headers={Authorization:epAuth(env.EASYPOST_API_KEY),'Content-Type':'application/json'};
  const existing=await requestJson(f,url,{headers});const r=existing.rates?.find((r:any)=>r.id===quote.rateId&&r.currency==='USD');
  if(existing.mode!==(env.SORAIA_PAYMENT_MODE==='live'?'production':'test')||existing.id!==quote.shipmentId||existing.postage_label||existing.selected_rate||!r||!/^\d+(\.\d{1,2})?$/.test(r.rate)||Math.round(Number(r.rate)*100)!==quote.shippingCents)throw Error('Label quote or purchase state changed.');
  // No automatic retry on buy. Reconcile ambiguous provider responses before any subsequent purchase.
  const result=await requestJson(f,url+'/buy',{method:'POST',headers,body:JSON.stringify({rate:{id:quote.rateId}})});
  if(result.id!==quote.shipmentId||result.selected_rate?.id!==quote.rateId||!validTracking(result.tracking_code)||!result.postage_label?.label_url)throw Error('Carrier did not confirm the label.');
  await label.update({state:'purchased',trackingCode:result.tracking_code,labelUrl:result.postage_label.label_url,updatedAt:new Date()});
  // Buying postage does not mean a parcel has actually shipped.
  return {state:'purchased',trackingCode:result.tracking_code};
 }catch{await label.update({state:'review',updatedAt:new Date()});throw Error('Label operation needs manual reconciliation. Never blindly retry a purchase.')}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [command,id,max]=process.argv.slice(2);
 try{
  if(command==='dispatch'){const db=await getSoraiaFirestore();console.log({mail:await drainQueue(db,'mailOutbox'),tax:await drainQueue(db,'taxOutbox')})}
  else if(command==='buy-label'&&process.argv.includes('--confirm-postage-charge'))console.log((await purchaseLabel(await getSoraiaFirestore(),id,Number(max))).state);
  else throw Error('Use dispatch, or buy-label ORDER_ID MAX_USD_CENTS --confirm-postage-charge.');
 }catch{console.error('Fulfillment operation did not complete. Inspect private job status; no automatic label retry.');process.exitCode=1}
}
