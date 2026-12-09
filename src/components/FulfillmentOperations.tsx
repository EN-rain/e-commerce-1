import {useEffect,useRef,useState} from 'react';
import {auth,getStorefrontProofHeaders} from '../firebase';
import {OPS_VIEWS,isOpsView,type OpsView,type OpsPage} from '../fulfillment/ops-contract';

export function FulfillmentOperations({uid}:{uid:string}){
 const [view,setView]=useState<OpsView>('payments'),[data,setData]=useState<OpsPage|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),active=useRef<AbortController|null>(null);
 useEffect(()=>()=>active.current?.abort(),[uid]);
 function choose(v:string){
   if(!isOpsView(v))return;
   active.current?.abort();active.current=null;setBusy(false);setError('');setData(null);setView(v);
 }
 async function load(after?:string){
   active.current?.abort();const c=new AbortController();active.current=c;setBusy(true);setData(null);setError('');
   try{
     if(auth.currentUser?.uid!==uid)throw Error('Refresh your staff sign-in.');
     const q=new URLSearchParams({view});if(after)q.set('after',after);
     const r=await fetch('/api/inventory/operations?'+q,{headers:await getStorefrontProofHeaders(),signal:c.signal,cache:'no-store',credentials:'same-origin',referrerPolicy:'no-referrer'});
     if(!r.ok)throw Error(r.status===401||r.status===403?'Refresh your staff sign-in.':'Operations data could not be loaded. Please retry.');
     const p=await r.json() as OpsPage;
     if(p.view!==view||!Array.isArray(p.entries))throw Error('Operations data could not be loaded. Please retry.');
     if(!c.signal.aborted&&auth.currentUser?.uid===uid)setData(p);
   }catch(e){if(!c.signal.aborted)setError(e instanceof Error&&e.message==='Refresh your staff sign-in.'?e.message:'Operations data could not be loaded. Please retry.');}
   finally{if(!c.signal.aborted)setBusy(false);}
 }
 const time=(ms:number)=>new Date(ms).toLocaleString(undefined,{timeZone:'UTC'});
 return <section aria-labelledby="exceptions-title" className="bg-white border border-[#E2DED5] p-5 space-y-3">
   <h2 id="exceptions-title" className="font-serif text-2xl">Operations review</h2>
   <p className="text-sm text-[#63605B]">Read-only. Check exceptions before contacting a customer or handing a parcel to the carrier.</p>
   <div className="flex flex-wrap items-end gap-3">
    <label className="text-sm">Queue<select className="border block px-2 py-2" value={view} onChange={e=>choose(e.target.value)}>{Object.entries(OPS_VIEWS).map(([k,v])=><option key={k} value={k}>{v.label}</option>)}</select></label>
    <button type="button" disabled={busy} onClick={()=>void load()} className="border px-3 py-2 text-sm disabled:opacity-50">{data?'Refresh from start':'Check queue'}</button>
   </div>
   <p className="text-sm">{OPS_VIEWS[view].hint}</p>
   <div role="status" aria-live="polite" className="text-sm">{busy?'Checking…':error||(!data?'Queue not checked yet.':data.entries.length===0?'No matching records on this page.':data.entries.length+' records on this page.')}</div>
   {data&&<><p className="text-xs">Checked {time(data.checkedAt)} UTC. This is a snapshot, not live monitoring.</p>
   {!!data.entries.length&&<ul className="divide-y">{data.entries.map((row,i)=><li className="py-2 text-sm" key={i}><strong>{row.reference??'Reference unavailable'}</strong> · {row.summary}{row.at!==null&&<span className="block text-xs">{time(row.at)} UTC</span>}</li>)}</ul>}
   {data.next&&<button className="border px-3 py-2 text-sm" type="button" onClick={()=>void load(data.next!)}>Next page</button>}
   {data.more&&!data.next&&<p className="text-sm">More records exist. This legacy entry has no supported cursor; ask an authorized operator to reconcile the private records.</p>}</>}
 </section>;
}
