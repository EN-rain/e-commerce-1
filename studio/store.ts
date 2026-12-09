import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import type { Product } from '../src/data/catalog.ts';
import { INITIAL_CATALOG } from '../src/data/catalog.ts';
import config from '../firebase-applet-config.json' with {type:'json'};

// Legacy password-owner sessions have no member email.
export interface Session { key:string; csrf:string; until:number; memberEmail?:string }
export interface StudioMember { email:string; uid:string|null; addedAt:number; grantId?:string }
export interface State {
  user:string; verifier:string; rotate:boolean; sessions:Session[];
  attempts:number[]; googleAttempts?:number[]; rotationAttempts?:number[];
  usedGoogleTokens?:{key:string;until:number}[]; members?:StudioMember[];
}
export interface Snapshot { state:State|null; products:Product[] }
export interface Change<T> { value:T; state?:State; put?:Product[] }
export interface StudioStore {
  kind:'local'|'firestore';
  catalog(ids?:string[]):Promise<Product[]>;
  run<T>(withProducts:boolean, fn:(s:Snapshot)=>Change<T>):Promise<T>;
}
function combined(rows:Product[]) {
  const catalog = new Map(INITIAL_CATALOG.map(p=>[p.id,p]));
  for(const row of rows) catalog.set(row.id,{...catalog.get(row.id),...row,hangerEndY:row.hangerEndY??catalog.get(row.id)?.hangerEndY??0.16,baseClothLum:row.baseClothLum??catalog.get(row.id)?.baseClothLum??145});
  return [...catalog.values()].sort((a,b)=>a.sortOrder-b.sortOrder);
}
export function localStore(file=resolve(homedir(),'.soraia-studio','catalog.sqlite')):StudioStore {
  const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY,data TEXT NOT NULL)");
  const upsert=db.prepare("INSERT INTO records(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data");
  const readCatalog=()=>combined(db.prepare("SELECT data FROM records WHERE id LIKE 'p:%'").all().map(r=>JSON.parse(String(r.data))));
  return {kind:'local',async catalog(ids){const rows=readCatalog();return ids?rows.filter(p=>ids.includes(p.id)):rows},async run(withProducts, fn){
    db.exec('BEGIN IMMEDIATE');
    try{
      const row=db.prepare("SELECT data FROM records WHERE id='state'").get();
      const products=withProducts?combined(db.prepare("SELECT data FROM records WHERE id LIKE 'p:%'").all().map(r=>JSON.parse(String(r.data)))):[];
      const result=fn({state:row?JSON.parse(String(row.data)):null,products});
      if(result.state) upsert.run('state',JSON.stringify(result.state));
      for(const p of result.put??[]) upsert.run('p:'+p.id,JSON.stringify(p));
      db.exec('COMMIT'); return result.value;
    }catch(e){db.exec('ROLLBACK');throw e}
  }};
}
export function cloudStore():StudioStore {
  const connect=async()=>{
    const [{initializeApp,getApps,applicationDefault},{getFirestore,FieldValue}]=await Promise.all([import('firebase-admin/app'),import('firebase-admin/firestore')]);
    const app=getApps().find(a=>a.name==='soraia-studio')??initializeApp({credential:applicationDefault(),projectId:config.projectId},'soraia-studio');
    return {db:getFirestore(app,config.firestoreDatabaseId),FieldValue};
  };
  let ready:ReturnType<typeof connect>|undefined;
  return {kind:'firestore',async catalog(ids){
    const {db}=await (ready??=connect());const col=db.collection('products');
    const docs=ids?(ids.length?await db.getAll(...ids.map(id=>col.doc(id))):[]):(await col.orderBy('sortOrder').limit(500).get()).docs;
    const rows=combined(docs.filter(d=>d.exists).map(d=>({...d.data(),id:d.id} as Product)));
    return ids?rows.filter(p=>ids.includes(p.id)):rows;
  },async run(withProducts,fn){
    const {db,FieldValue}=await (ready??=connect());
    const stateDoc=db.doc('studioPrivate/control'), col=db.collection('products');
    return db.runTransaction(async tx=>{
      const a=await tx.get(stateDoc);
      const docs=withProducts?(await tx.get(col.orderBy('sortOrder').limit(501))).docs:[];
      if(docs.length>500) throw new Error('Catalog capacity exceeded');
      const products=withProducts?combined(docs.map(d=>({...d.data(),id:d.id} as Product))):[];
      const result=fn({state:a.exists?a.data() as State:null,products});
      if(result.state) tx.set(stateDoc,result.state);
      if(result.put?.length){
        const existing=new Set(docs.map(d=>d.id));
        const writes=new Map(INITIAL_CATALOG.filter(p=>!existing.has(p.id)).map(p=>[p.id,p]));
        for(const p of result.put)writes.set(p.id,p);
        for(const p of writes.values()){
          const {hangerEndY,baseClothLum,...doc}=p;
          tx.set(col.doc(p.id),{...doc,updatedAt:FieldValue.serverTimestamp()},{merge:true});
        }
      }
      return result.value;
    });
  }};
}
