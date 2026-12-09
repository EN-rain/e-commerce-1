import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import express,{type Request} from 'express';
import {AccessError} from '../studio/firebaseRuntime.ts';
import {mountFulfillmentOperations,projectOpsRow} from '../studio/fulfillmentOps.ts';

const id='f'.repeat(64);
test('rows report allowlisted descriptions and display reference only',()=>{
 const d={recipient:'sensitive',labelUrl:'sensitive',providerId:'sensitive',trackingCode:'sensitive',lastError:'sensitive',reason:'sensitive',createdAt:321,kind:'confirmed'};
 const payment=projectOpsRow('payments',id,d);
 assert.deepEqual(payment,{reference:'SOR-FFFFFFFFFFFF',summary:'Payment exception: inspect privately',at:321});
 assert.equal(projectOpsRow('mailLate',id+'_confirmed',{...d,nextAt:555}).at,555);
 assert.equal(projectOpsRow('mailReview','unsafe@example.test',d).reference,null);
 assert.equal(projectOpsRow('payments',id,{reason:'paid-stock-review'}).summary,'Paid checkout could not be fulfilled');
 assert.equal(projectOpsRow('labelReserved',id,{at:{toMillis:()=>500}}).at,500);
 for(const v of ['payments','mailReview','mailLate','taxReview','taxLate','labelReview','labelReserved'] as const){
  assert.ok(!JSON.stringify(projectOpsRow(v,id,d)).includes('sensitive'));
 }
});
test('operational reads require fresh stock-staff authorization on every page and fail closed',async t=>{
 const app=express();let allowed=false,reads=0,checks=0;
 mountFulfillmentOperations(app,{authorize:async(req:Request)=>{checks++;if(!allowed)throw new AccessError(403,'Staff access required.');return {uid:'fixture',email:'fixture@example.test'}},
  read:async(view,after)=>{reads++;if(view==='labelReview')throw Error('sensitive provider report');return {view,checkedAt:42,entries:[],next:null,more:false}}});
 const server=createServer(app).listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));t.after(()=>{server.closeAllConnections();server.close()});
 const addr=server.address();assert.ok(addr&&typeof addr!=='string');const base='http://127.0.0.1:'+addr.port+'/api/inventory/operations';
 assert.equal((await fetch(base+'?view=payments')).status,403);assert.equal(reads,0);
 allowed=true;const r=await fetch(base+'?view=mailReview');assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');
 assert.equal((await r.json()).view,'mailReview');
 assert.equal((await fetch(base+'?view=mailReview&after=mailReview.0.'+id+'_confirmed')).status,200);
 for(const tail of ['?view=staging','?view=mailReview&after=payments.0.'+id,'?view=payments&limit=200','?view[]=mailLate','?view=payments&after=./x']){
  assert.equal((await fetch(base+tail)).status,400);
 }
 allowed=false;assert.equal((await fetch(base+'?view=mailReview&after=mailReview.0.'+id+'_confirmed')).status,403);assert.equal(reads,2);
 allowed=true;const failure=await fetch(base+'?view=labelReview');assert.equal(failure.status,503);assert.ok(!(await failure.text()).includes('sensitive'));assert.equal(reads,3);
 assert.ok(checks>=9);assert.equal((await fetch(base+'?view=payments',{method:'POST'})).status,404);
});
