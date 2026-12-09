import React,{useEffect,useRef,useState} from 'react';
type Item={productId:string;colorwayId:string;size:string;quantity:number;expectedPriceCents:number};
type Quote={subtotalCents:number;discountCents:number;totalCents:number;authorizationCents:number};
type Result=Quote&{state:'open'|'authorized'|'voided'|'expired'|'failed'};
const refKey='soraia.sandbox.rehearsal.v1';
export function pendingPromo(){try{return sessionStorage.getItem(refKey)??''}catch{return ''}}
const usd=(c:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
async function api(action:string,data:unknown){
 const r=await fetch('/api/checkout/promo/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'});
 const j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||'Could not run the test.');return j;
}
export function CheckoutPromoPanel({items,available,code,onCode,onLeave,onPending,receipt=false}:{items:Item[];available:boolean;code:string;onCode:(s:string)=>void;onLeave:()=>void;onPending:()=>void;receipt?:boolean}){
 const [quote,setQuote]=useState<Quote|null>(null),[result,setResult]=useState<Result|null>(null),[error,setError]=useState(''),[working,setWorking]=useState(false);
 const locked=useRef(false),[approved,setApproved]=useState(''),fingerprint=JSON.stringify([code.trim().toUpperCase(),items]);
 const run=async(fn:()=>Promise<void>)=>{if(locked.current)return;locked.current=true;setWorking(true);setError('');try{await fn()}catch(e){setError(e instanceof Error?e.message:'Test unavailable.')}finally{locked.current=false;setWorking(false)}};
 const checkStatus=async()=>{const n=pendingPromo();if(!n)throw Error('No test reference in this tab.');setResult(await api('status',{nonce:n}) )};
 useEffect(()=>{if(receipt)void run(checkStatus)},[receipt]);
 const leave=()=>{sessionStorage.removeItem(refKey);setResult(null);setError('');onLeave();};
 const press=async()=>{if(!available)throw Error('That promo code is not available.');const q=await api('quote',{items,promoCode:code});setQuote(q);setApproved(fingerprint);};
 const start=async()=>{
  const n=pendingPromo()||Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
  sessionStorage.setItem(refKey,n);
  const d=await api('start',{nonce:n,items,promoCode:code});onPending();location.assign(d.url);
 };
 if(receipt)return <section aria-label="Test checkout status" className="space-y-3">
  <h3 className="font-serif text-xl">{result?.state==='voided'?'Test complete: $1 authorization released':result?.state==='expired'?'Test checkout closed':result?.state==='failed'?'Test needs review':'Checking test authorization'}</h3>
  <p className="text-sm">{result?.state==='voided'?'Merchandise total $0.00. The simulated $1.00 hold was canceled, not charged.':result?.state==='failed'?'The test provider returned an unexpected state. Review it in the Stripe sandbox.':result?.state==='expired'?'This session ended without a verified authorization.':'Your return from Stripe is not proof of a payment. The server checks the test authorization and cancels it.'} No merchandise will be shipped.</p>
  <button className="underline" type="button" disabled={working} onClick={()=>void run(checkStatus)}>Check test status</button>
  <button type="button" className="block underline" onClick={leave}>Back to bag</button>
  {error&&<p role="alert">{error}</p>}</section>;
 return <section aria-label="Optional promo code" className="border-y py-3 space-y-2">
  <label className="block text-sm">Promo code (optional)<input value={code} autoComplete="off" maxLength={64} disabled={working} onChange={e=>{onCode(e.target.value);setError('');setQuote(null);}} className="border p-2 block w-full"/></label>
  {code.trim()&&<><button className="underline" type="button" disabled={working} onClick={()=>void run(press)}>Apply code</button>
   <button className="underline ml-4" type="button" disabled={working} onClick={()=>{onCode('');setError('');setQuote(null)}}>Remove code</button></>}
  {quote&&approved===fingerprint&&<div className="bg-white border p-3 text-sm space-y-2" aria-live="polite"><p><strong>Sandbox rehearsal only</strong></p>
   <p>Merchandise {usd(quote.subtotalCents)} · Promo −{usd(quote.discountCents)}<br/>Order total {usd(quote.totalCents)} USD. No shipping or tax.</p>
   <p>Stripe will simulate a separate $1.00 USD authorization, then Soraia will cancel it. Use a Stripe test card only, not your real card. This never places a real order.</p>
   <button type="button" className="w-full bg-[#18181A] text-white px-4 py-3 disabled:opacity-50" disabled={working} onClick={()=>void run(start)}>Test $1 authorization with Stripe</button>
  </div>}
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}{working&&<p role="status">Working.</p>}
 </section>;
}
