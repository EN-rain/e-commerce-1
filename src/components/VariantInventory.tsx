import {useState} from 'react';
import {GARMENT_SIZES,type GarmentSize,type Product} from '../data/catalog';
import {emptySizes,hasAllocatedStock,readVariantStock,type VariantStock} from '../data/variantStock';
import {useStore} from '../context/StoreContext';

export function VariantInventory({product:p}:{product:Product}){
  const {adjustStock,allocateStock,isFirestoreSynced}=useStore();
  const [draft,setDraft]=useState<VariantStock>(()=>Object.fromEntries(p.colorways.map(c=>[c.id,emptySizes()])));
  const [busy,setBusy]=useState(false),[note,setNote]=useState('');
  const ready=hasAllocatedStock(p),locked=busy||!isFirestoreSynced;
  const matches=GARMENT_SIZES.every(s=>p.colorways.reduce((n,c)=>n+(draft[c.id]?.[s]??0),0)===p.stockBySize[s]);
  async function save(f:()=>Promise<void>){setBusy(true);setNote('');try{await f();setNote('Saved.');}catch(e){setNote(e instanceof Error?e.message:'Stock change failed.');}finally{setBusy(false);}}
  function setQty(c:string,s:GarmentSize,n:number){if(Number.isSafeInteger(n)&&n>=0&&n<=9999)setDraft(prev=>({...prev,[c]:{...prev[c],[s]:n}}));}
  return <article className="px-6 py-4 border-t border-[#E2DED5]">
    <h3 className="font-medium">{p.name} <small>{p.sku}</small></h3>
    {!ready&&<p className="text-sm my-2">Not available to order yet. Count each color and enter the amounts below. The totals must match your saved inventory.</p>}
    <div className="overflow-x-auto"><table className="text-sm w-full"><thead><tr><th className="text-left">Color</th>{GARMENT_SIZES.map(s=><th key={s}>{s}</th>)}</tr></thead>
    <tbody>{p.colorways.map(c=><tr key={c.id}><th className="text-left font-normal">{c.name}</th>{GARMENT_SIZES.map(s=>{const qty=readVariantStock(p,c.id,s);return <td key={s} className="text-center py-1">
      {ready?<span className="inline-flex gap-2 items-center"><button type="button" disabled={locked||qty<=0} aria-label={'Decrease '+p.name+' '+c.name+' '+s} onClick={()=>void save(()=>adjustStock(p.id,c.id,s,-1))}>−</button><span className="tabular-nums w-6">{qty}</span><button type="button" disabled={locked||p.stockBySize[s]>=9999} aria-label={'Increase '+p.name+' '+c.name+' '+s} onClick={()=>void save(()=>adjustStock(p.id,c.id,s,1))}>+</button></span>:<input className="w-16 border text-center" aria-label={p.name+' '+c.name+' '+s+' count'} type="number" min="0" max="9999" step="1" disabled={locked} value={draft[c.id]?.[s]??0} onChange={e=>setQty(c.id,s,Number(e.target.value))}/>}
    </td>})}</tr>)}
    <tr><th className="text-left">Physical totals</th>{GARMENT_SIZES.map(s=><td key={s} className="text-center">{p.stockBySize[s]}</td>)}</tr>
    </tbody></table></div>
    {!ready&&<button className="border px-3 py-2 my-2 disabled:opacity-40" type="button" disabled={locked||!matches||p.stockByColorway!==undefined} onClick={()=>void save(()=>allocateStock(p.id,draft))}>Confirm physical allocation</button>}
    <p role="status" className="text-xs">{note}</p>
  </article>;
}
