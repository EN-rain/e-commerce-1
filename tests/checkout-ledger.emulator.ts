// No production target, settings, ADC or remote fallback.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {firestoreStore,cartId,loadLines,reserve,bind,settle,recordRefund,type Item,type Session} from '../src/checkout/ledger.ts';
const project='demo-soraia',host=process.env.FIRESTORE_EMULATOR_HOST;
if(!/^127\.0\.0\.1:\d+$/.test(host??'')||process.env.GCLOUD_PROJECT!==project)throw Error('Requires isolated loopback Firestore emulator with demo-soraia.');
const app=initializeApp({projectId:project}),db=getFirestore(app),store=firestoreStore(db);
try{
 const now=Date.now(),pid='garment-'+randomBytes(8).toString('hex'),stock={XS:0,S:0,M:1,L:0,XL:0};
 await db.doc('products/'+pid).set({sku:'fixture',name:'Emulator garment',priceUsd:20,weightGrams:100,colorways:[{id:'navy',name:'Navy'}],stockBySize:stock,stockByColorway:{navy:stock}});
 const item:Item={productId:pid,colorwayId:'navy',size:'M',quantity:1,expectedPriceCents:2000},lines=await loadLines(store,[item]);
 const make=():Session=>{const id=cartId(randomBytes(32).toString('hex'));return {id,provider:'stripe',mode:'test',state:'open',createdAt:now,holdUntil:now+3e6,providerExpiresAt:now+2e6,userId:null,customerEmail:'fixture@example.test',address:{name:'Fixture',line1:'1 Test Road',city:'Example',state:'',postalCode:'1000',countryCode:'PH'},lines,fulfillmentQuote:{carrierName:'Fixture',serviceName:'Tracked',shippingCents:100,taxCents:35,shipmentId:'shp_'+id,rateId:'rate_fixture',taxCalculationId:'taxcalc_'+id,expiresAt:now+1e5},clientFingerprint:id,fingerprint:id,total:2135,subtotal:2000}};
 console.log('seeded product and read canonical cart');const competitors=[make(),make()],held=await Promise.allSettled(competitors.map(s=>reserve(store,s)));
 assert.equal(held.filter(x=>x.status==='fulfilled').length,1);
 console.log('resolved contested reservation');const s=competitors[held.findIndex(x=>x.status==='fulfilled')];const providerId='cs_'+s.id,captureId='pi_'+s.id;
 await bind(store,s.id,providerId,'https://checkout.stripe.com/fixture');
 const p={provider:'stripe' as const,providerId,captureId,sessionId:s.id,amount:s.total,currency:'USD',mode:'test' as const};
 assert.deepEqual(await Promise.all([settle(store,p),settle(store,p),settle(store,p)]),['confirmed','confirmed','confirmed']);
 console.log('replayed verified capture');const order=db.doc('orders/'+s.id),itemDoc=db.doc('products/'+pid);
 assert.equal((await itemDoc.get()).get('stockByColorway.navy.M'),0);assert.equal((await order.get()).get('status'),'confirmed');assert.equal((await db.collection('inventoryLogs').where('orderId','==',s.id).get()).size,1);assert.ok((await db.doc('mailOutbox/'+s.id+'_confirmed').get()).exists);
 const rf={provider:'stripe' as const,captureId,full:true,eventId:'evt_'+s.id,mode:'test' as const};await Promise.all([recordRefund(store,rf),recordRefund(store,rf)]);
 assert.equal((await itemDoc.get()).get('stockByColorway.navy.M'),1);assert.equal((await order.get()).get('status'),'refunded');assert.equal((await db.collection('inventoryLogs').where('orderId','==',s.id).get()).size,2);assert.ok((await db.doc('taxOutbox/'+s.id+'_refunded').get()).exists);
 console.log('PASS actual Firebase Admin transactions on loopback Firestore emulator: contested last unit, callback races, single order/stock decrement, outbox and idempotent refund.');
}finally{await db.terminate();await deleteApp(app)}
