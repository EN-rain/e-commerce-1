import type {Request} from 'express';
import {getApps,initializeApp,applicationDefault} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {getAuth} from 'firebase-admin/auth';
import {getAppCheck} from 'firebase-admin/app-check';

const hosted=()=>process.env.NODE_ENV==='production'||!!process.env.VERCEL;
const loopback=(host?:string)=>/^(127\.0\.0\.1|localhost):\d{1,5}$/.test(host??'');
export class AccessError extends Error{constructor(readonly status:number,message:string){super(message);}}
export function firebaseTarget(){
  const {SORAIA_FIREBASE_PROJECT_ID:projectId,SORAIA_FIRESTORE_DATABASE_ID:databaseId,FIRESTORE_EMULATOR_HOST:fs,FIREBASE_AUTH_EMULATOR_HOST:auth}=process.env;
  if(!projectId||!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)||!databaseId||!(databaseId==='(default)'||/^[a-z][a-z0-9-]{2,61}[a-z0-9]$/.test(databaseId)))
    throw new AccessError(503,'Firebase is not configured for this environment.');
  if(hosted()&&(fs||auth||projectId.startsWith('demo-')))throw new AccessError(503,'Hosted Firebase configuration is invalid.');
  if((fs||auth)&&(!loopback(fs)||!loopback(auth)||!projectId.startsWith('demo-')))throw new AccessError(503,'Emulators require loopback endpoints and a demo project.');
  return {projectId,databaseId};
}
export async function getSoraiaAdminApp(){
  const {projectId}=firebaseTarget(),name='soraia-trusted-'+projectId;
  return getApps().find(a=>a.name===name)??initializeApp({projectId,credential:applicationDefault()},name);
}
export async function getSoraiaFirestore(){const {databaseId}=firebaseTarget();return getFirestore(await getSoraiaAdminApp(),databaseId);}
export async function verifyAppCheckToken(req:Request):Promise<void>{
  const {projectId}=firebaseTarget();
  if(!hosted()&&process.env.SORAIA_ALLOW_EMULATOR_APPCHECK==='1'&&projectId.startsWith('demo-')&&loopback(process.env.FIRESTORE_EMULATOR_HOST)&&loopback(process.env.FIREBASE_AUTH_EMULATOR_HOST))return;
  const appId=process.env.SORAIA_FIREBASE_WEB_APP_ID;
  if(!appId)throw new AccessError(503,'App verification is not configured.');
  const token=req.get('X-Firebase-AppCheck');
  if(!token||token.length>8192)throw new AccessError(401,'App verification required.');
  const app=await getSoraiaAdminApp();
  try{const proof=await getAppCheck(app).verifyToken(token);if(proof.appId!==appId)throw Error();}
  catch{throw new AccessError(401,'App verification failed.');}
}
export async function requireStockStaff(req:Request){
  await verifyAppCheckToken(req);
  const token=req.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{10,8192})$/)?.[1];
  if(!token)throw new AccessError(401,'Staff sign-in required.');
  const app=await getSoraiaAdminApp();
  let decoded;
  try { decoded=await getAuth(app).verifyIdToken(token,true); }catch{throw new AccessError(401,'Refresh your staff sign-in.');}
  if(!decoded.email||decoded.email_verified!==true||decoded.firebase?.tenant)throw new AccessError(403,'Stock staff access required.');
  const db=await getSoraiaFirestore();
  if(!(await db.collection('admins').doc(decoded.uid).get()).exists)throw new AccessError(403,'Stock staff access required.');
  return {uid:decoded.uid,email:decoded.email};
}
