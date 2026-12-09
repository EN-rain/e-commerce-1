import {requestJson,type FulfillmentEnv} from './quote.ts';

export type NoticeKind='confirmed'|'shipped'|'refunded';
export type TaxKind='confirmed'|'refunded';
export function makeOrderNotice(orderId:string,kind:NoticeKind,recipient:string,now=Date.now()){
  return {id:orderId+'_'+kind,data:{orderId,kind,state:'pending' as const,recipient,createdAt:now,nextAt:now}};
}
export function makeTaxJob(orderId:string,kind:TaxKind,taxCalculationId:string,now=Date.now()){
  return {id:orderId+'_'+kind,data:{orderId,kind,state:'pending' as const,taxCalculationId,createdAt:now,nextAt:now}};
}
export const mailValid=(s:unknown):s is string=>typeof s==='string'&&s.length<=254&&/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(s);
export function renderNotice(order:{orderNumber?:string;totalLocal?:number;currency?:string;trackingCode?:string;carrierName?:string},id:string,kind:NoticeKind){
  const number=String(order.orderNumber||id).replace(/[\r\n]/g,' ').slice(0,100);
  const total=Number.isFinite(order.totalLocal)&&order.currency?new Intl.NumberFormat('en',{style:'currency',currency:order.currency}).format(order.totalLocal!):'';
  if(kind==='refunded')return {subject:'Soraia refund confirmed: '+number,text:'Your full refund for order '+number+(total?' ('+total+')':'')+' has been confirmed by the payment provider. Posting time depends on your payment method.'};
  if(kind==='shipped'){if(!order.trackingCode)throw Error('No carrier tracking for shipment notice.');return {subject:'Your Soraia order has shipped: '+number,text:'Order '+number+' has been dispatched. Carrier: '+order.carrierName+'. Tracking number: '+order.trackingCode+'.'};}
  return {subject:'Soraia order confirmed: '+number,text:'Your payment'+(total?' of '+total:'')+' was confirmed for order '+number+'. We will send tracking after dispatch. This message is an order confirmation, not a tax invoice.'};
}
export async function sendNotice(key:string,recipient:string,message:{subject:string;text:string},env:FulfillmentEnv,fetcher:typeof fetch=fetch){
  if(env.SORAIA_SEND_EMAIL!=='1'||!env.RESEND_API_KEY||!mailValid(env.SORAIA_RECEIPTS_FROM)||!mailValid(recipient))throw Error('Receipt sender or recipient unavailable.');
  const response=await requestJson(fetcher,'https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({from:env.SORAIA_RECEIPTS_FROM,to:[recipient],...message})});
  if(typeof response.id!=='string'||!response.id)throw Error('Receipt not accepted.');return response.id as string;
}
export async function writeTaxTransaction(key:string,kind:TaxKind,calculation:string,original:string|undefined,env:FulfillmentEnv,fetcher:typeof fetch=fetch){
  const sk=env.SORAIA_STRIPE_TAX_KEY||env.STRIPE_SECRET_KEY;
  if(env.SORAIA_TAX_RECORDING!=='1'||!sk)throw Error('Tax recording not configured.');
  if(kind==='refunded'&&!original)throw Error('Awaiting original sale transaction.');
  const path=kind==='confirmed'?'create_from_calculation':'create_reversal';
  const f=new URLSearchParams({reference:key});if(kind==='confirmed')f.set('calculation',calculation);else{f.set('original_transaction',original!);f.set('mode','full');}
  const response=await requestJson(fetcher,'https://api.stripe.com/v1/tax/transactions/'+path,{method:'POST',headers:{Authorization:'Bearer '+sk,'Idempotency-Key':key,'Content-Type':'application/x-www-form-urlencoded'},body:f});
  if(typeof response.id!=='string'||!response.id.startsWith('tax_'))throw Error('Tax transaction not confirmed.');return response.id as string;
}
