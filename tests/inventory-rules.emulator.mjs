// Run ONLY via the local Firestore emulator. Requires no Google account or remote data.
import assert from 'node:assert/strict';
import {initializeApp as serverApp,deleteApp as stopServer} from 'firebase-admin/app';
import {getFirestore as serverDb} from 'firebase-admin/firestore';
import {initializeApp,deleteApp} from 'firebase/app';
import {getFirestore,doc,getDoc,getDocs,collection,query,where,setDoc,connectFirestoreEmulator,terminate} from 'firebase/firestore';
const host=process.env.FIRESTORE_EMULATOR_HOST,projectId='demo-soraia';
if(!/^127\.0\.0\.1:\d+$/.test(host??'') || process.env.GCLOUD_PROJECT!==projectId)throw Error('Requires loopback emulator and project demo-soraia.');
const app=serverApp({projectId}),admin=serverDb(app),suffix=crypto.randomUUID();
const own='sample-owner',staff='sample-stock-staff',product='fixture-'+suffix,order='sample-order-'+suffix;
const apps=[];
function client(uid,verified=true){
 const c=initializeApp({projectId,apiKey:'fake'},'fixture-'+crypto.randomUUID());
 const db=getFirestore(c);connectFirestoreEmulator(db,'127.0.0.1',Number(host.split(':')[1]),uid?{mockUserToken:{sub:uid,email_verified:verified,email:uid+'@example.test'}}:{});
 apps.push([c,db]);return db;
}
const denied=async work=>assert.rejects(work,e=>e.code==='permission-denied');
try{
 await Promise.all([admin.doc('admins/'+staff).set({provisioned:true}),admin.doc('products/'+product).set({name:'test fixture'}),admin.doc('orders/'+order).set({userId:own}),admin.doc('inventoryLogs/'+order).set({reason:'fixture'})]);
 const guest=client(null),owner=client(own),other=client('other-buyer'),operator=client(staff),unverified=client(staff,false);
 assert.ok((await getDoc(doc(guest,'products',product))).exists());assert.ok((await getDoc(doc(owner,'orders',order))).exists());
 assert.ok((await getDocs(query(collection(owner,'orders'),where('userId','==',own)))).docs.length>0);
 await denied(getDoc(doc(other,'orders',order)));await denied(getDocs(collection(owner,'orders')));
 assert.ok((await getDoc(doc(operator,'orders',order))).exists());assert.ok((await getDoc(doc(operator,'inventoryLogs',order))).exists());
 await denied(getDoc(doc(unverified,'inventoryLogs',order)));
 for(const db of [owner,operator]){
  for(const name of ['products','orders','admins','inventoryLogs','checkoutSessions','checkoutOperations','paymentEvents','mailOutbox'])await denied(setDoc(doc(db,name,'sample-no-client-writes'),{sample:true}));
 }
 await admin.doc('admins/'+staff).delete();await denied(getDoc(doc(operator,'inventoryLogs',order)));
 console.log('PASS emulator: showroom, own orders, scoped list, verified stock staff, revocation and server-only writes');
}finally{for(const [app,db] of apps){await terminate(db);await deleteApp(app)}await stopServer(app);}
