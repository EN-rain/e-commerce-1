import {mountFulfillmentOperations} from './fulfillmentOps.ts';
import type {Express,Request} from 'express';
import {FieldValue} from 'firebase-admin/firestore';
import {getSoraiaFirestore,requireStockStaff,AccessError} from './firebaseRuntime.ts';
import {adjustVariantStock,validateAllocation,hasAllocatedStock,type VariantStock} from '../src/data/variantStock.ts';
import {GARMENT_SIZES,type Product,type GarmentSize} from '../src/data/catalog.ts';
import {createHash} from 'node:crypto';
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
export type Mutation={action:'allocate';counts:unknown}|{action:'adjust';colorwayId:string;size:GarmentSize;delta:number};
export function applyStock(p:Product,m:Mutation){
  if(m.action==='allocate'){
    if(p.stockByColorway!==undefined)throw new AccessError(409,'This product already has a color allocation. Refresh the inventory.');
    try{validateAllocation(p,m.counts);}catch{throw new AccessError(409,'Color counts must match current stock for every size.');}
    return {stockBySize:p.stockBySize,stockByColorway:m.counts as VariantStock};
  }
  if(!hasAllocatedStock(p))throw new AccessError(409,'Allocate the physical stock by color first.');
  try{return adjustVariantStock(p,m.colorwayId,m.size,m.delta);}catch{throw new AccessError(409,'The change exceeds available stock. Refresh inventory.');}
}
export async function mutateStock(id:string,operation:string,staff:{uid:string;email:string},m:Mutation){
  const db=await getSoraiaFirestore();
  const product=db.collection('products').doc(id), role=db.collection('admins').doc(staff.uid);
  const audit=db.collection('inventoryLogs').doc(createHash('sha256').update(JSON.stringify([staff.uid,operation])).digest('hex'));
  const fingerprint=createHash('sha256').update(JSON.stringify([id,m])).digest('hex');
  await db.runTransaction(async tx=>{
    const [marker,p,earlier,reservations]=await tx.getAll(role,product,audit,db.collection('checkoutHolds').doc(id));
    if(!marker.exists)throw new AccessError(403,'Stock access is not active.');
    if(earlier.exists){
      if(earlier.get('fingerprint')!==fingerprint)throw new AccessError(409,'Stock operation ID already used.');
      return;
    }
    if(!p.exists)throw new AccessError(404,'Catalog item was not found.');
    const current=p.data() as Product;
    const next=applyStock(current,m);
    if(m.action==='adjust'&&m.delta<0){
      const holds=Object.values(reservations.get('holds')??{}) as {until:number;lines:{colorwayId:string;size:GarmentSize;quantity:number}[]}[];
      const reserved=holds.filter(h=>h.until>Date.now()).flatMap(h=>h.lines).filter(l=>l.colorwayId===m.colorwayId&&l.size===m.size).reduce((n,l)=>n+l.quantity,0);
      if(next.stockByColorway[m.colorwayId][m.size]<reserved)throw new AccessError(409,'Units are reserved for pending orders.');
    }
    tx.update(product,{...next,updatedAt:FieldValue.serverTimestamp()});
    const fields=m.action==='adjust'?{colorwayId:m.colorwayId,size:m.size,delta:m.delta,newStock:next.stockByColorway[m.colorwayId][m.size],reason:m.delta>0?'admin_restock':'admin_adjust'}:
      {colorwayId:'',size:'',delta:0,newStock:0,reason:'allocate_colors',allocation:next.stockByColorway};
    tx.create(audit,{...fields,productId:id,productName:current.name,actorUid:staff.uid,actorEmail:staff.email,fingerprint,createdAt:FieldValue.serverTimestamp()});
  });
}
export function mountStockRoutes(app:Express,overrides?:{authorize?:typeof requireStockStaff;mutate?:typeof mutateStock}){
  mountFulfillmentOperations(app,{authorize:overrides?.authorize});
  for(const action of ['adjust','allocate'] as const)app.post('/api/inventory/products/:id/'+action,async(req:Request,res)=>{
    res.set('Cache-Control','no-store');
    try{
      const staff=await (overrides?.authorize??requireStockStaff)(req),b=req.body,id=req.params.id;
      if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)||!req.is('application/json')||!b||!uuid(b.operationId))throw new AccessError(400,'Invalid inventory action.');
      let m:Mutation;
      if(action==='adjust'){
        if(!GARMENT_SIZES.includes(b.size)||typeof b.colorwayId!=='string'||b.colorwayId.length>64||(b.delta!==-1&&b.delta!==1))throw new AccessError(400,'Invalid size, color or stock change.');
        m={action,colorwayId:b.colorwayId,size:b.size,delta:b.delta};
      }else{m={action,counts:b.counts};}
      await (overrides?.mutate??mutateStock)(id,b.operationId,staff,m);res.status(204).end();
    }catch(error){
      const e=error instanceof AccessError?error:new AccessError(503,'Inventory is temporarily unavailable.');
      res.status(e.status).json({error:e.message});
    }
  });
}
