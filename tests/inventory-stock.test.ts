import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {INITIAL_CATALOG, GARMENT_SIZES} from '../src/data/catalog.ts';
import {hasAllocatedStock,readVariantStock,adjustVariantStock,emptySizes,validateAllocation} from '../src/data/variantStock.ts';
import {mountStockRoutes,applyStock} from '../studio/stockRoutes.ts';
import {AccessError,firebaseTarget} from '../studio/firebaseRuntime.ts';
test('legacy stock is not duplicated; migration conserves each physical size; adjustments isolate variants',()=>{
 const demo=INITIAL_CATALOG[0],p={...demo,stockByColorway:undefined};
 assert.equal(hasAllocatedStock(p),false); assert.equal(readVariantStock(p,p.colorways[0].id,'M'),0);
 const counts=Object.fromEntries(p.colorways.map((c,i)=>[c.id,i?emptySizes():{...p.stockBySize}]));
 assert.deepEqual(applyStock(p,{action:'allocate',counts}).stockBySize,p.stockBySize);
 assert.throws(()=>validateAllocation(p,{...counts,[p.colorways[1].id]:{...p.stockBySize}}));
 assert.throws(()=>applyStock({...p,stockByColorway:counts},{action:'allocate',counts}));
 let stocked={...p,stockByColorway:counts};
 assert.throws(()=>adjustVariantStock(stocked,p.colorways[1].id,'M',-1));
 const delta=adjustVariantStock(stocked,p.colorways[0].id,'M',-1);
 assert.equal(delta.stockBySize.M,p.stockBySize.M-1);
 assert.equal(delta.stockByColorway[p.colorways[1].id].M,0);
 for(const product of INITIAL_CATALOG){assert.ok(hasAllocatedStock(product));for(const size of GARMENT_SIZES)assert.equal(product.stockBySize[size],product.colorways.reduce((sum,c)=>sum+readVariantStock(product,c.id,size),0));}
});
test('stock route requires authorized user and valid action before mutation',async()=>{
 const app=express();app.use(express.json());let called=0;
 mountStockRoutes(app,{authorize:async req=>{if(req.get('authorization')!=='fixture staff')throw new AccessError(403,'Denied');return {uid:'test-staff',email:'staff@example.test'};},mutate:async()=>{called++;}});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 try{const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/inventory/products/example/adjust';
 const post=(staff:boolean,delta:number)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(staff?{authorization:'fixture staff'}:{})},body:JSON.stringify({operationId:crypto.randomUUID(),colorwayId:'blue',size:'M',delta})});
 assert.equal((await post(false,1)).status,403);assert.equal((await post(true,2)).status,400);assert.equal(called,0);assert.equal((await post(true,1)).status,204);assert.equal(called,1);
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
test('no implicit production target or emulator with production IAM',()=>{
 const keys=['SORAIA_FIREBASE_PROJECT_ID','SORAIA_FIRESTORE_DATABASE_ID','FIRESTORE_EMULATOR_HOST','NODE_ENV'] as const;
 const orig=keys.map(k=>process.env[k]);try{
   process.env.NODE_ENV='production';delete process.env.SORAIA_FIREBASE_PROJECT_ID;assert.throws(firebaseTarget);
   process.env.SORAIA_FIREBASE_PROJECT_ID='example-store';process.env.SORAIA_FIRESTORE_DATABASE_ID='(default)';process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8080';assert.throws(firebaseTarget);
 }finally{keys.forEach((k,i)=>{if(orig[i]===undefined)delete process.env[k];else process.env[k]=orig[i]})}
});
