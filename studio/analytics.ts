import express,{type Express} from 'express';
import {mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,join} from 'node:path';
import {createRequire} from 'node:module';
import config from '../firebase-applet-config.json' with {type:'json'};
import {isMetric,METRICS,type Metric} from '../src/privacy/events.ts';
import type {Settings} from './routes.ts';

const DAY=86_400_000, SLOTS=30;
export type Counts = Record<Metric,number>;
export type Row = Counts & {day:number};
export interface Counters {increment(metric:Metric,day:number):Promise<void>; recent(day:number):Promise<Row[]>}
const zeros=():Counts=>({showroom_view:0,garment_inspection:0,item_added:0});
export const today=(time=Date.now())=>Math.floor(time/DAY);
const recent=(rows:Row[],day:number)=>rows.filter(r=>Number.isInteger(r.day)&&r.day<=day&&r.day>day-SLOTS).sort((a,b)=>b.day-a.day).map(row=>({...row}));
export function sqliteCounters(file=join(homedir(),'.soraia-studio','measurement.sqlite')):Counters {
  const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
  if (file!==':memory:') mkdirSync(dirname(file),{recursive:true,mode:0o700});
  const db=new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS counts (slot INTEGER PRIMARY KEY,day INTEGER NOT NULL,showroom_view INTEGER NOT NULL,garment_inspection INTEGER NOT NULL,item_added INTEGER NOT NULL)');
  const add=db.prepare('INSERT INTO counts VALUES(?,?,?,?,?) ON CONFLICT(slot) DO UPDATE SET day=excluded.day,'+METRICS.map(k=>k+'=CASE WHEN counts.day=excluded.day THEN counts.'+k+'+excluded.'+k+' ELSE excluded.'+k+' END').join(',')+' WHERE counts.day<=excluded.day');
  return {async increment(e,day){add.run(day%SLOTS,day,...METRICS.map(k=>Number(k===e)));},async recent(day){return recent(db.prepare('SELECT day,showroom_view,garment_inspection,item_added FROM counts').all() as Row[],day);}};
}
function firestoreCounters():Counters {
  const connect=async()=>{
    const [{initializeApp,getApps,applicationDefault},{getFirestore}]=await Promise.all([import('firebase-admin/app'),import('firebase-admin/firestore')]);
    const name='soraia-measurement';
    const app=getApps().find(a=>a.name===name)??initializeApp({credential:applicationDefault(),projectId:config.projectId},name);
    return getFirestore(app,config.firestoreDatabaseId);
  };
  let connection:ReturnType<typeof connect>|undefined;
  const db=()=>connection??=connect();
  return {async increment(e,day){const d=await db(),ref=d.collection('studioMetrics').doc(String(day%SLOTS));
    await d.runTransaction(async tx=>{const prev=(await tx.get(ref)).data();if(prev&&prev.day>day)return;
      const next:Row={day,...zeros()};if(prev?.day===day)for(const key of METRICS) next[key]=Number.isSafeInteger(prev[key])?prev[key]:0;
      next[e]++;tx.set(ref,next);
    });
  },async recent(day){const documents=await (await db()).collection('studioMetrics').limit(SLOTS).get();return recent(documents.docs.map(d=>d.data() as Row),day);}};
}
const stores=new WeakMap<Settings,Counters>();
export function metricsFor(cfg?:Settings):Counters|null {
  if (!cfg || process.env.SORAIA_ANALYTICS!=='1') return null;
  let store=stores.get(cfg);if(!store){store=cfg.local?sqliteCounters():firestoreCounters();stores.set(cfg,store);}
  return store;
}
export function mountMetrics(app:Express,cfg?:Settings,provider:()=>Counters|null=()=>metricsFor(cfg),clock:()=>number=Date.now){
  let period=-1,used=0;
  app.post('/api/metrics/event',(req,res,next)=>{
    res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    if(!cfg||req.get('origin')!==cfg.origin||req.get('X-Soraia-Consent')!=='allow-v1'||
      (req.get('sec-fetch-site') && req.get('sec-fetch-site')!=='same-origin')||req.get('sec-gpc')==='1'||req.get('dnt')==='1'||
      req.originalUrl!=='/api/metrics/event'||!req.is('application/json')){res.sendStatus(403);return;}
    const minute=Math.floor(clock()/60000);if(period!==minute){period=minute;used=0;}
    if(used>=600){res.set('Retry-After','60').sendStatus(429);return;}used++;
    express.json({limit:160,strict:true,inflate:false})(req,res,err=>err?res.sendStatus(400):next());
  },async(req,res)=>{
    const body=req.body;
    if(!body||Object.keys(body).length!==1||!Object.hasOwn(body,'event')||!isMetric(body.event)){res.sendStatus(400);return;}
    try{const counters=provider();if(!counters){res.sendStatus(404);return;}
      await counters.increment(body.event,today(clock()));res.status(204).end();
    }catch{res.sendStatus(503);}
  });
}
