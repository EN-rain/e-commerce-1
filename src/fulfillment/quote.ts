import {localTax,localRates,computeLocalTax,matchedLanes} from './domestic.ts';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';

export type QuoteInput = {address:{line1:string;city:string;state?:string;postalCode:string;countryCode:string;name?:string},items:{productId:string;quantity:number;unitPriceCents:number;weightGrams:number;size?:string;colorwayId?:string}[],subtotalCents:number,currency:string};
export type Delivery = {carrierName:string,serviceName:string,etaDays:string,shippingCents:number,taxCents:number,shipmentId:string,rateId:string,taxCalculationId:string,expiresAt:number,includedTaxCents?:number,taxPolicyRevision?:string,taxRegime?:string,taxMode?:string,rateBasisPoints?:number,shippingTaxable?:boolean,shippingSource?:string};
export type FulfillmentEnv = Record<string,string|undefined>;
type Options = {env?:FulfillmentEnv;fetcher?:typeof fetch;now?:()=>number};
export class QuoteError extends Error {constructor(message:string,public statusCode=503){super(message)}}
const fail=(msg:string,status=503):never=>{throw new QuoteError(msg,status)};
function clean(v:unknown,limit:number,required=true){if(typeof v!=='string'||v.trim().length>limit||/[\x00-\x1f\x7f]/.test(v)||required&&!v.trim())return fail('Please provide a complete shipping address.',400);return v.trim()}
const bound=(n:number,min:number,max:number)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
function prepare(i:QuoteInput){
  if(i?.currency!=='USD')return fail('Checkout is available in USD only.',400);
  if(!i.address||!Array.isArray(i.items)||!i.items.length||i.items.length>25)return fail('Complete the shipping address and bag first.',400);
  const a=i.address, address={line1:clean(a.line1,200),city:clean(a.city,100),state:clean(a.state||'',100,false),postalCode:clean(a.postalCode,20),countryCode:clean(a.countryCode,2).toUpperCase(),name:clean(a.name||'',100,false)};
  if(!/^[A-Z]{2}$/.test(address.countryCode))return fail('Invalid destination country.',400);
  const items=i.items.map(x=>{if(!x||typeof x.productId!=='string'||!x.productId||!bound(x.quantity,1,100)||!bound(x.unitPriceCents,1,10000000)||!bound(x.weightGrams,1,50000))return fail('Invalid cart line.',400);return {productId:x.productId,quantity:x.quantity,unitPriceCents:x.unitPriceCents,weightGrams:x.weightGrams,size:x.size||'',colorwayId:x.colorwayId||''}}).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const total=items.reduce((v,x)=>v+x.quantity*x.unitPriceCents,0);
  if(!bound(i.subtotalCents,1,99999999)||total!==i.subtotalCents)return fail('Cart total changed; refresh your bag.',409);
  return {address,items,subtotalCents:i.subtotalCents,currency:'USD'};
}
function config(env:FulfillmentEnv,now:number){
  const secret=env.SORAIA_QUOTE_SECRET||'',ep=env.EASYPOST_API_KEY||'',stripe=env.SORAIA_STRIPE_TAX_KEY||env.STRIPE_SECRET_KEY||'',taxCode=env.SORAIA_GARMENT_TAX_CODE||'';
  if(!['easypost','verified-domestic'].includes(env.SORAIA_SHIPPING_PROVIDER??'easypost')||!['stripe-tax','reviewed-ph'].includes(env.SORAIA_TAX_PROVIDER??'stripe-tax'))return fail('Unknown shipping or tax provider configuration.');
  let localPolicy:ReturnType<typeof localTax>|undefined,rateCard:ReturnType<typeof localRates>|undefined;try{if(env.SORAIA_TAX_PROVIDER==='reviewed-ph')localPolicy=localTax(env.SORAIA_REVIEWED_PH_TAX_JSON,now);if(env.SORAIA_SHIPPING_PROVIDER==='verified-domestic')rateCard=localRates(env.SORAIA_VERIFIED_RATES_JSON,now)}catch{return fail('Reviewed shipping or tax policy is missing or expired.')}
  if(env.SORAIA_SHIPPING_ENABLED!=='1'||env.SORAIA_TAX_READY!=='1'||Buffer.byteLength(secret)<32||(!rateCard&&!ep)||(!localPolicy&&(!stripe||!/^txcd_\d+$/.test(taxCode))))return fail('Shipping and tax are not configured. No payment will be taken.');
  let origin:Record<string,string>,box:{lengthIn:number;widthIn:number;heightIn:number;tareGrams:number;maxGoodsGrams:number;maxItems:number};
  try{origin=JSON.parse(env.SORAIA_SHIP_FROM_JSON||'');box=JSON.parse(env.SORAIA_PARCEL_JSON||'')}catch{return fail('Shipping origin or parcel is not configured.')}
  if(!origin||!['name','street1','city','zip','country'].every(k=>typeof origin[k]==='string'&&origin[k].trim())||!/^[A-Z]{2}$/.test(origin.country)||!box||![box.lengthIn,box.widthIn,box.heightIn].every(n=>Number.isFinite(n)&&n>0&&n<=120)||!bound(box.tareGrams,1,10000)||!bound(box.maxGoodsGrams,1,70000)||!bound(box.maxItems,1,100))return fail('Shipping origin or parcel is invalid.');
  if((localPolicy&&origin.country!==localPolicy.country)||(rateCard&&origin.country!==rateCard.country)||(!localPolicy&&origin.country==='PH'))return fail('A verified Philippine physical-goods tax policy is required for this origin.');
  return {secret,ep,stripe,taxCode,origin,box,localPolicy,rateCard,live:env.SORAIA_PAYMENT_MODE==='live'};
}
const json=(v:unknown)=>JSON.stringify(v);
const hash=(v:unknown)=>createHash('sha256').update(json(v)).digest('hex');
const excerpt=(v:unknown,len=80)=>typeof v==='string'?v.slice(0,len):'';
export async function requestJson(fetcher:typeof fetch,url:string,opts:RequestInit){
  let response:Response;
  try{response=await fetcher(url,{...opts,redirect:'error',signal:AbortSignal.timeout(10000)})}catch{return fail('The fulfillment provider is unavailable. Please try again.')}
  if(!response.ok)return fail('The fulfillment provider could not complete the request.');
  try{return await response.json()}catch{return fail('Invalid response from the fulfillment provider.')}
}
export const epAuth=(key:string)=>'Basic '+Buffer.from(key+':').toString('base64');
function sign(binding:string,d:Delivery,secret:string){const raw=Buffer.from(json([1,binding,d])).toString('base64url');return raw+'.'+createHmac('sha256',secret).update(raw).digest('base64url')}
function cost(v:unknown):number|undefined{if(typeof v!=='string'||!/^\d{1,6}(\.\d{1,2})?$/.test(v))return;const [whole,frac='']=v.split('.');return Number(whole)*100+Number(frac.padEnd(2,'0'))}
export function verifyCheckoutQuote(input:QuoteInput,token:string,opts:Options={}):Delivery{
  const cfg=config(opts.env??process.env,(opts.now??Date.now)()), p=prepare(input);
  if(typeof token!=='string'||token.length>4096)return fail('Choose a current shipping quote.',400);
  const [raw,mac,extra]=token.split('.'), expected=createHmac('sha256',cfg.secret).update(raw||'').digest('base64url');
  if(extra!==undefined||!mac||Buffer.byteLength(mac)!==expected.length||!timingSafeEqual(Buffer.from(expected),Buffer.from(mac)))return fail('Choose a current shipping quote.',400);
  let v;try{v=JSON.parse(Buffer.from(raw,'base64url').toString('utf8'))}catch{return fail('Invalid shipping quote.',400)}
  if(v[0]!==1||v[1]!==hash([p,cfg.origin,cfg.box,cfg.taxCode,cfg.live,cfg.localPolicy,cfg.rateCard])||v[2]?.expiresAt<=(opts.now??Date.now)()||p.address.countryCode!==cfg.origin.country)return fail('Shipping quote expired or address/cart changed; quote again.',409);
  return v[2];
}
export async function quoteCheckout(input:QuoteInput,opts:Options={}){
  const p=prepare(input),cfg=config(opts.env??process.env,(opts.now??Date.now)()),fetcher=opts.fetcher??fetch,now=(opts.now??Date.now)();
  const {address:a,items}=p, goods=items.reduce((s,x)=>s+x.quantity*x.weightGrams,0);
  if(a.countryCode!==cfg.origin.country)return fail('International checkout is not offered for this destination. No payment will be taken.',422);
  if(goods>cfg.box.maxGoodsGrams||items.reduce((s,x)=>s+x.quantity,0)>cfg.box.maxItems)return fail('This order needs a separate packing quote.',422);
  const manualId='manual_'+hash([cfg.rateCard,p]).slice(0,28);
  const shipment=cfg.rateCard?{id:manualId,mode:cfg.live?'production':'test',rates:matchedLanes(cfg.rateCard,a.postalCode,goods+cfg.box.tareGrams).map(({r,k})=>({id:'rate_manual_'+k,shipment_id:manualId,currency:'USD',rate:(r.shippingCents/100).toFixed(2),carrier:r.carrier,service:r.service,transit:r.transit}))}:await requestJson(fetcher,'https://api.easypost.com/v2/shipments',{method:'POST',headers:{Authorization:epAuth(cfg.ep),'Content-Type':'application/json'},body:json({shipment:{from_address:cfg.origin,to_address:{name:a.name||undefined,street1:a.line1,city:a.city,state:a.state||undefined,zip:a.postalCode,country:a.countryCode},parcel:{weight:Math.ceil((goods+cfg.box.tareGrams)/28.349523125*100)/100,length:cfg.box.lengthIn,width:cfg.box.widthIn,height:cfg.box.heightIn}}})});
  if(shipment.mode!==(cfg.live?'production':'test')||typeof shipment.id!=='string'||!(cfg.rateCard?/^manual_[\w-]+$/:/^shp_[\w-]+$/).test(shipment.id)||!Array.isArray(shipment.rates))return fail('Carrier returned no valid shipment.');
  const priced=shipment.rates.map((r:any)=>({r,c:cost(r.rate)})).filter(({r,c}:any)=>c!==undefined&&r.currency==='USD'&&r.shipment_id===shipment.id&&/^rate_[\w-]+$/.test(r.id)&&r.carrier&&r.service).sort((a:any,b:any)=>a.c-b.c).slice(0,3);
  if(!priced.length)return fail('No bookable carrier service is available for this parcel.',422);
  const rates=await Promise.all(priced.map(async({r,c}:{r:any;c:number})=>{
    const f=new URLSearchParams({currency:'usd','customer_details[address_source]':'shipping','shipping_cost[amount]':String(c),'shipping_cost[tax_behavior]':'exclusive'});
    for(const [k,v]of Object.entries({line1:a.line1,city:a.city,state:a.state,postal_code:a.postalCode,country:a.countryCode}))if(v)f.set('customer_details[address]['+k+']',v);
    for(const [k,v]of Object.entries({line1:cfg.origin.street1,city:cfg.origin.city,state:cfg.origin.state,postal_code:cfg.origin.zip,country:cfg.origin.country}))if(v)f.set('ship_from_details[address]['+k+']',v);
    items.forEach((x,idx)=>{const n='line_items['+idx+']';for(const [k,v]of Object.entries({amount:x.quantity*x.unitPriceCents,quantity:x.quantity,reference:String(idx+1)+'-'+x.productId,tax_code:cfg.taxCode,tax_behavior:'exclusive'}))f.set(n+'['+k+']',String(v))});
    const local=cfg.localPolicy?computeLocalTax(cfg.localPolicy,p.subtotalCents,c):undefined;
    const localId='domtax_'+hash([p,c,r.id,cfg.localPolicy]).slice(0,32);
    const tx=local?{id:localId,livemode:cfg.live,currency:'usd',tax_breakdown:[{taxability_reason:'merchant_reviewed'}],tax_amount_exclusive:local.taxCents,amount_total:p.subtotalCents+c+local.taxCents,expires_at:Math.floor(now/1000)+600}:await requestJson(fetcher,'https://api.stripe.com/v1/tax/calculations',{method:'POST',headers:{Authorization:'Bearer '+cfg.stripe,'Content-Type':'application/x-www-form-urlencoded'},body:f});
    if(tx.livemode!==cfg.live||!Array.isArray(tx.tax_breakdown)||!tx.tax_breakdown.length||tx.tax_breakdown.some((b:any)=>!b||!b.taxability_reason||['not_supported','not_available','not_collecting'].includes(b.taxability_reason))||!(local?/^domtax_[\w-]+$/:/^taxcalc_[\w-]+$/).test(tx.id)||tx.currency!=='usd'||!bound(tx.tax_amount_exclusive,0,99999999)||tx.amount_total!==p.subtotalCents+c+tx.tax_amount_exclusive||!(tx.expires_at>Math.floor(now/1000)))return fail('Tax calculation was not confirmed. No payment will be taken.');
    const d:Delivery={carrierName:excerpt(r.carrier),serviceName:excerpt(r.service),etaDays:cfg.rateCard?r.transit:bound(r.delivery_days,1,90)?String(r.delivery_days)+' business days (estimate)':'Carrier estimate unavailable',shippingCents:c,taxCents:tx.tax_amount_exclusive,shipmentId:shipment.id,rateId:r.id,shippingSource:cfg.rateCard?'verified-domestic':'easypost',...(local?{includedTaxCents:local.includedTaxCents,taxPolicyRevision:cfg.localPolicy!.revision,taxRegime:cfg.localPolicy!.regime,taxMode:cfg.localPolicy!.mode,rateBasisPoints:cfg.localPolicy!.rateBasisPoints,shippingTaxable:cfg.localPolicy!.shippingTaxable}:{}),taxCalculationId:tx.id,expiresAt:Math.min(now+10*60000,tx.expires_at*1000)};
    const id=sign(hash([p,cfg.origin,cfg.box,cfg.taxCode,cfg.live,cfg.localPolicy,cfg.rateCard]),d,cfg.secret);return {id,quoteToken:id,carrierName:d.carrierName,serviceName:d.serviceName,etaDays:d.etaDays,shippingCents:c,taxCents:d.taxCents,includedTaxCents:d.includedTaxCents??0};
  }));
  return {rates,subtotalCents:p.subtotalCents,currency:'USD' as const};
}
export function fulfillmentSettingsReady(env:FulfillmentEnv=process.env):boolean {try{config(env,Date.now());return true}catch{return false}}
export function fulfillmentCountry(env:FulfillmentEnv=process.env):string|null {try{return config(env,Date.now()).origin.country}catch{return null}}
