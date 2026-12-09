import {useEffect,useState} from 'react';
import {consent,CONSENT_KEY,collect,privacySignal,remember,type Choice} from './consent';
import type {Metric} from './events';
export const measurementEnabled=import.meta.env.VITE_SORAIA_ANALYTICS==='1';
export const measure=(event:Metric)=>collect(event,measurementEnabled);
const signal='soraia:cookie-settings';
export function CookieSettingsLink(){return <button type="button" onClick={()=>window.dispatchEvent(new Event(signal))}>Cookie settings</button>}
export function CookieControls({showroom=false}:{showroom?:boolean}) {
  const [choice,setChoice]=useState(()=>consent());const [editing,setEditing]=useState(false);
  const [temporary,setTemporary]=useState(false);
  useEffect(()=>{
    const open=()=>setEditing(true);
    const sync=(event:StorageEvent)=>{if(event.key===CONSENT_KEY||event.key===null){setChoice(consent());setTemporary(false)}};
    window.addEventListener(signal,open);window.addEventListener('storage',sync);
    return ()=>{window.removeEventListener(signal,open);window.removeEventListener('storage',sync)};
  },[]);
  useEffect(()=>{if(showroom&&choice==='allow')measure('showroom_view')},[choice,showroom]);
  if(!editing&&(!measurementEnabled||choice!==null||temporary))return null;
  const locked=privacySignal(navigator);
  const choose=(value:Choice)=>{const saved=remember(value);setTemporary(!saved);setChoice(saved?consent():'decline');setEditing(false)};
  const btn='border border-[#252620] rounded-sm px-4 py-2 text-sm text-[#202118] bg-white hover:bg-stone-100 focus-visible:outline-2';
  return <aside aria-label="Cookie settings" className="fixed z-[10000] bottom-3 left-3 right-3 sm:left-auto sm:right-5 sm:bottom-5 sm:max-w-md max-h-[70vh] overflow-auto border border-stone-400 bg-[#fbfaf7] text-stone-900 p-5 shadow-lg">
    <h2 className="font-serif text-2xl mb-2">Cookie settings</h2>
    {(!measurementEnabled||locked)?<><p className="text-sm">{!measurementEnabled?'Optional store analytics are off on this site.':'Your browser’s privacy signal is on. Optional store analytics are off.'}</p><button className={btn+' mt-3'} onClick={()=>setEditing(false)}>Close</button></>:
    <><p className="mb-3 text-sm">May we count showroom views, garment inspections and items added to bags? We count actions, not individual shoppers. You can shop either way.</p><a className="underline text-sm" href="/cookie-policy">Read the cookie policy</a>
    <div className="flex flex-wrap gap-2 mt-3"><button type="button" className={btn} onClick={()=>choose('decline')}>Decline analytics</button><button type="button" className={btn} onClick={()=>choose('allow')}>Allow analytics</button></div></>}
  </aside>;
}
