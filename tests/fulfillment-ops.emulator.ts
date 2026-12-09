import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {queryOperations} from '../studio/fulfillmentOps.ts';
const project='demo-soraia-ops',host=process.env.FIRESTORE_EMULATOR_HOST;
if(!/^127\.0\.0\.1:\d+$/.test(host??'')||process.env.GCLOUD_PROJECT!==project)throw Error('Run only against a dedicated loopback emulator and demo-soraia-ops.');
const app=initializeApp({projectId:project}),db=getFirestore(app);
try{
 const now=Date.now(),id=(n:number)=>String(n).padStart(64,'0');
 const batch=db.batch();
 for(let i=0;i<17;i++)batch.set(db.doc('checkoutAlerts/'+id(i)),{createdAt:now,reason:'partial-refund-review',recipient:'omitted',providerId:'omitted'});
 for(const [n,state,due] of [[1,'pending',now-16*60000],[2,'working',now-60000],[3,'review',null],[4,'done',null]] as const){
   batch.set(db.doc('mailOutbox/'+id(n)+'_confirmed'),{state,kind:'confirmed',recipient:'omitted',createdAt:now-30*60000,...(due?{nextAt:due}:{})});
 }
 batch.set(db.doc('fulfillmentLabels/'+id(1)),{state:'review',updatedAt:new Date(now),labelUrl:'omitted'});
 await batch.commit();
 const p=await queryOperations(db,'payments',null,now);assert.equal(p.entries.length,15);assert.equal(p.more,true);assert.ok(p.next);
 const [view,time,last]=p.next.split('.');assert.equal(view,'payments');assert.equal(last,id(2));
 const p2=await queryOperations(db,'payments',{time:Number(time),id:last},now);assert.equal(p2.entries.length,2);assert.equal(p2.next,null);assert.equal(p2.more,false);
 const late=await queryOperations(db,'mailLate',null,now);assert.equal(late.entries.length,1);assert.equal(late.entries[0].at,now-16*60000);
 const review=await queryOperations(db,'mailReview',null,now);assert.equal(review.entries.length,1);
 const labels=await queryOperations(db,'labelReview',null,now);assert.equal(labels.entries.length,1);assert.equal(labels.entries[0].at,now);
 assert.equal((await queryOperations(db,'taxReview',null,now)).entries.length,0);
 assert.ok(!JSON.stringify([p,p2,late,review,labels]).includes('omitted'));
 console.log('PASS actual Firestore queries: bounded pagination with equal timestamps, review filters, late cutoff, label timestamp, no sensitive data.');
}finally{await deleteApp(app)}
