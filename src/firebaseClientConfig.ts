import {initializeAppCheck,ReCaptchaEnterpriseProvider,getToken,type AppCheck} from 'firebase/app-check';
import type {FirebaseApp} from 'firebase/app';
type Env=Record<string,string|boolean|undefined>;
export function clientFirebaseSettings(env:Env){
  const text=(key:string)=>typeof env[key]==='string'?(env[key] as string).trim():'';
  const emulator=env.DEV===true&&!text('VITE_SORAIA_FIREBASE_PROJECT_ID');
  if(emulator){
    return {config:{projectId:'demo-soraia',authDomain:'demo-soraia.firebaseapp.com',apiKey:'demo-placeholder-not-a-key',appId:'1:000000000000:web:00000000000000000000'},databaseId:'(default)',siteKey:'',emulator:true};
  }
  const config={apiKey:text('VITE_SORAIA_FIREBASE_API_KEY'),appId:text('VITE_SORAIA_FIREBASE_APP_ID'),authDomain:text('VITE_SORAIA_FIREBASE_AUTH_DOMAIN'),projectId:text('VITE_SORAIA_FIREBASE_PROJECT_ID')};
  const databaseId=text('VITE_SORAIA_FIRESTORE_DATABASE_ID'),siteKey=text('VITE_SORAIA_APPCHECK_SITE_KEY');
  if(Object.values(config).some(v=>!v)||!databaseId||!siteKey||config.projectId.startsWith('demo-'))throw Error('Store authentication is not configured.');
  return {config,databaseId,siteKey,emulator:false};
}
export const firebaseSettings=clientFirebaseSettings(import.meta.env);
export function initializeStoreAppCheck(app:FirebaseApp):AppCheck|null{
  return firebaseSettings.emulator?null:initializeAppCheck(app,{provider:new ReCaptchaEnterpriseProvider(firebaseSettings.siteKey),isTokenAutoRefreshEnabled:true});
}
export async function proofFor(check:AppCheck|null){
  const headers:Record<string,string>={};if(check)headers['X-Firebase-AppCheck']=(await getToken(check)).token;return headers;
}
