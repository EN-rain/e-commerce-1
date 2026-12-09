import type {Express} from 'express';
import {FieldPath,type Firestore,type Query} from 'firebase-admin/firestore';
import {getSoraiaFirestore,requireStockStaff,AccessError} from './firebaseRuntime.ts';
import {isOpsView,type OpsView,type OpsPage,type OpsEntry} from '../src/fulfillment/ops-contract.ts';

const pageSize=15;
type Mode='recent'|'late'|'state';
type Feed={collection:string;mode:Mode;state?:string};
const feeds:Record<OpsView,Feed>={
 payments:{collection:'checkoutAlerts',mode:'recent'},
 mailLate:{collection:'mailOutbox',mode:'late'},mailReview:{collection:'mailOutbox',mode:'state',state:'review'},
 taxLate:{collection:'taxOutbox',mode:'late'},taxReview:{collection:'taxOutbox',mode:'state',state:'review'},
 labelReview:{collection:'fulfillmentLabels',mode:'state',state:'review'},labelReserved:{collection:'fulfillmentLabels',mode:'state',state:'reserved'},
};
const cursorId=/^[a-f0-9]{64}(?:_(?:confirmed|shipped|refunded))?$/;
const validTime=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=8640000000000000;
function ms(v:unknown):number|null{
 const n=v instanceof Date?v.getTime():v&&typeof v==='object'&&'toMillis' in v&&typeof v.toMillis==='function'?v.toMillis():v;
 return validTime(n)?n:null;
}
function cursorPart(view:OpsView,raw:unknown){
 if(raw===undefined)return null;
 if(typeof raw!=='string'||raw.length>150)throw new AccessError(400,'Invalid page cursor.');
 const parts=raw.split('.');
 if(parts.length!==3||parts[0]!==view||!cursorId.test(parts[2])||!/^\d{1,16}$/.test(parts[1])||!validTime(Number(parts[1])))throw new AccessError(400,'Invalid page cursor.');
 return {time:Number(parts[1]),id:parts[2]};
}
const reasonText:Record<string,string>={'paid-stock-review':'Paid checkout could not be fulfilled','partial-refund-review':'Partial refund needs reconciliation','undispatched-payment-refunded':'Undispatched payment refunded','refund-stock-review':'Refund recorded; inspect stock or return'};
const kindText:Record<string,string>={confirmed:'Sale confirmation',shipped:'Shipment notification',refunded:'Refund notice'};
const issueText:Record<string,string>={'idempotency-window':'Retry window expired','original-sale-needs-review':'Original sale needs review','unverified-domestic-tax-record':'Tax details need verification','tax-key-not-configured':'Tax service not configured','no-order':'Original order is missing','provider-incomplete':'Provider result needs checking'};
const safeText=(v:unknown,allow:Record<string,string>,fallback:string)=>typeof v==='string'&&Object.hasOwn(allow,v)?allow[v]:fallback;
export function projectOpsRow(view:OpsView,id:string,d:Record<string,unknown>):OpsEntry{
 const key=id.split('_')[0],reference=/^[a-f0-9]{64}$/.test(key)?'SOR-'+key.slice(0,12).toUpperCase():null;
 if(view==='payments')return {reference,summary:safeText(d.reason,reasonText,'Payment exception: inspect privately'),at:ms(d.createdAt)};
 if(view.startsWith('label'))return {reference,summary:view==='labelReview'?'Carrier purchase not verified':'Carrier purchase reserved',at:ms(d.updatedAt)??ms(d.at)};
 const basis=view.startsWith('tax')?(d.kind==='refunded'?'Tax reversal':'Tax record'):safeText(d.kind,kindText,'Receipt');
 const late=feeds[view].mode==='late';
 return {reference,summary:basis+' — '+safeText(d.lastError,issueText,late?'Overdue':'Manual review'),at:ms(late?d.nextAt:d.createdAt)};
}
export async function queryOperations(db:Firestore,view:OpsView,after:ReturnType<typeof cursorPart>,now=Date.now()):Promise<OpsPage>{
 const f=feeds[view],id=FieldPath.documentId();
 let q:Query=db.collection(f.collection);
 if(f.mode==='recent')q=q.orderBy('createdAt','desc').orderBy(id,'desc');
 else if(f.mode==='late')q=q.where('nextAt','<=',now-15*60000).orderBy('nextAt').orderBy(id);
 else q=q.where('state','==',f.state).orderBy(id);
 if(after)q=f.mode==='state'?q.startAfter(after.id):q.startAfter(after.time,after.id);
 // Project only allowlisted operational fields at the database. Do not fetch the order or contents of a notice.
 const snap=await q.select('state','createdAt','at','updatedAt','nextAt','kind','reason','lastError').limit(pageSize+1).get();
 const docs=snap.docs.slice(0,pageSize),last=docs.at(-1),more=snap.size>pageSize;
 const time=last?(f.mode==='recent'?ms(last.get('createdAt')):f.mode==='late'?ms(last.get('nextAt')):0):null;
 const next=more&&last&&cursorId.test(last.id)&&time!==null?view+'.'+time+'.'+last.id:null;
 return {view,checkedAt:now,entries:docs.map(d=>projectOpsRow(view,d.id,d.data())),next,more};
}
export function mountFulfillmentOperations(app:Express,overrides?:{authorize?:typeof requireStockStaff;read?:(view:OpsView,after:ReturnType<typeof cursorPart>)=>Promise<OpsPage>}){
 app.get('/api/inventory/operations',async(req,res)=>{
   res.set('Cache-Control','private, no-store');
   try{
     await (overrides?.authorize??requireStockStaff)(req);
     const view=req.query.view;
     if(!isOpsView(view)||Object.keys(req.query).some(k=>k!=='view'&&k!=='after'))throw new AccessError(400,'Choose a supported operations view.');
     const after=cursorPart(view,req.query.after),page=overrides?.read?await overrides.read(view,after):await queryOperations(await getSoraiaFirestore(),view,after);
     res.json(page);
   }catch(e){const error=e instanceof AccessError?e:new AccessError(503,'Operations data is unavailable. Try again later.');res.status(error.status).json({error:error.message});}
 });
}
