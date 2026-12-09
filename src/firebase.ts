import {initializeApp} from 'firebase/app';
import {GoogleAuthProvider,getAuth,connectAuthEmulator} from 'firebase/auth';
import {getFirestore,connectFirestoreEmulator} from 'firebase/firestore';
import {firebaseSettings,initializeStoreAppCheck,proofFor} from './firebaseClientConfig';
const app=initializeApp(firebaseSettings.config);
const appCheck=initializeStoreAppCheck(app);
export const db=getFirestore(app,firebaseSettings.databaseId);
export const auth=getAuth(app);
if(firebaseSettings.emulator){
  connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
  connectFirestoreEmulator(db,'127.0.0.1',8080);
}
export const googleProvider=new GoogleAuthProvider();
googleProvider.setCustomParameters({prompt:'select_account'});
export async function getStorefrontProofHeaders():Promise<Record<string,string>>{
  const headers=await proofFor(appCheck),user=auth.currentUser;
  if(user)headers.Authorization='Bearer '+await user.getIdToken();
  return headers;
}
export enum OperationType {CREATE='create',UPDATE='update',DELETE='delete',LIST='list',GET='get',WRITE='write'}
export function handleFirestoreError(_error:unknown,operationType:OperationType,_path:string):never {
  // No account details, tokens, customer data, or Firestore paths in client diagnostics.
  throw Error('Store data unavailable ('+operationType+'). Try again later.');
}
