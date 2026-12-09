import config from '../firebase-applet-config.json' with {type:'json'};

export function normalizeEmail(input:unknown):string|null {
  if(typeof input!=='string')return null;
  const email=input.trim().toLowerCase();
  if(email.length>254)return null;
  const [local,domain,...rest]=email.split('@');
  if(!local||local.length>64||!domain||rest.length||local.startsWith('.')||local.endsWith('.')||local.includes('..'))return null;
  if(!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local))return null;
  if(!domain.includes('.')||!domain.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))return null;
  return email;
}

export interface VerifiedClaims {
  uid:string; email?:string; email_verified?:boolean; auth_time:number;
  firebase:{sign_in_provider:string; tenant?:string};
}
type Verify = (token:string)=>Promise<VerifiedClaims|null>;
export const verifyStaffToken:Verify=async token=>{
  if((process.env.NODE_ENV==='production'||process.env.VERCEL)&&process.env.FIREBASE_AUTH_EMULATOR_HOST)
    throw Error('Staff sign-in requires production token verification.');
  const [{initializeApp,getApps,applicationDefault},{getAuth}]=await Promise.all([import('firebase-admin/app'),import('firebase-admin/auth')]);
  const app=getApps().find(a=>a.name==='soraia-studio')??initializeApp({projectId:config.projectId,credential:applicationDefault()},'soraia-studio');
  try {
    return await getAuth(app).verifyIdToken(token,true);
  } catch(error) {
    const code=(error as {code?:string}).code;
    if(['auth/argument-error','auth/invalid-id-token','auth/id-token-expired','auth/id-token-revoked','auth/user-disabled','auth/user-not-found'].includes(code??''))return null;
    throw error;
  }
};

export function staffIdentity(claims:VerifiedClaims|null,now=Date.now()) {
  if(!claims?.uid||claims.email_verified!==true||claims.firebase?.sign_in_provider!=='google.com'||claims.firebase.tenant)return null;
  const age=now/1000-claims.auth_time;
  if(!Number.isFinite(age)||age< -60||age>300)return null;
  const email=normalizeEmail(claims.email);
  return email?{email,uid:claims.uid}:null;
}
