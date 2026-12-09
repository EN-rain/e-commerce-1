// Offline policy is deliberately operator supplied. No embedded PH VAT rates or carrier promises.
export type LocalTax={country:'PH';revision:string;regime:string;mode:'inclusive'|'exclusive';rateBasisPoints:number;shippingTaxable:boolean;validFrom:string;validThrough:string};
export type Lane={carrier:string;service:string;postalCodes:string[];maxPackedGrams:number;shippingCents:number;transit:string};
type RateCard={country:string;revision:string;validFrom:string;validThrough:string;lanes:Lane[]};
const str=(v:unknown,n:number)=>typeof v==='string'&&v.trim().length>0&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v);
const dateOk=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&new Date(v+'T00:00:00Z').toJSON()?.slice(0,10)===v;
function read(raw:string|undefined,now:number){
 let x;try{x=JSON.parse(raw||'')}catch{throw Error('No approved domestic configuration')}
 const date=new Date(now).toISOString().slice(0,10);
 if(!x||!str(x.revision,80)||!dateOk(x.validFrom)||!dateOk(x.validThrough)||date<x.validFrom||date>x.validThrough||x.approved!==true)throw Error('Domestic configuration is missing, unapproved, or expired.');
 return x;
}
export function localTax(raw:string|undefined,now:number):LocalTax{
 const x=read(raw,now);
 if(x.country!=='PH'||!str(x.regime,100)||!['inclusive','exclusive'].includes(x.mode)||!Number.isInteger(x.rateBasisPoints)||x.rateBasisPoints<0||x.rateBasisPoints>10000||typeof x.shippingTaxable!=='boolean'||!str(x.basis,200)||x.rateBasisPoints===0&&!str(x.zeroRateReason,200))throw Error('Incomplete merchant-reviewed domestic tax settings.');
 return x;
}
export function localRates(raw:string|undefined,now:number):RateCard{
 const x=read(raw,now);
 if(!/^[A-Z]{2}$/.test(x.country)||!Array.isArray(x.lanes)||!x.lanes.length||x.lanes.length>100||x.lanes.some((r:Lane)=>!r||!str(r.carrier,60)||!str(r.service,80)||!str(r.transit,80)||!Array.isArray(r.postalCodes)||!r.postalCodes.length||r.postalCodes.length>2000||r.postalCodes.some(z=>!str(z,16)||!/^[- 0-9A-Z]+$/.test(z))||!Number.isSafeInteger(r.maxPackedGrams)||r.maxPackedGrams<=0||!Number.isSafeInteger(r.shippingCents)||r.shippingCents<0||r.shippingCents>10000000))throw Error('Incomplete merchant-verified domestic carrier rates.');
 return x;
}
export function computeLocalTax(cfg:LocalTax,subtotal:number,shipping:number){
 const base=subtotal+(cfg.shippingTaxable?shipping:0), inclusive=cfg.mode==='inclusive';
 const tax=Math.round(base*cfg.rateBasisPoints/(inclusive?10000+cfg.rateBasisPoints:10000));
 return {taxCents:inclusive?0:tax,includedTaxCents:inclusive?tax:0};
}
export function matchedLanes(card:RateCard,postal:string,packedGrams:number){
 const services=new Map<string,{r:Lane,k:number}>();
 card.lanes.forEach((r,k)=>{if(r.maxPackedGrams<packedGrams||!r.postalCodes.includes(postal.toUpperCase()))return;const id=JSON.stringify([r.carrier,r.service]);const existing=services.get(id);
 if(existing&&existing.r.maxPackedGrams===r.maxPackedGrams&&(existing.r.shippingCents!==r.shippingCents||existing.r.transit!==r.transit))throw Error('Conflicting merchant rates for this lane.');
 if(!existing||r.maxPackedGrams<existing.r.maxPackedGrams)services.set(id,{r,k})});
 return Array.from(services.values());
}
