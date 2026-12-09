import { useState } from 'react';
import { initializeApp, getApps } from 'firebase/app';
import { GoogleAuthProvider, initializeAuth, inMemoryPersistence, connectAuthEmulator, browserPopupRedirectResolver, signInWithPopup } from 'firebase/auth';
import {firebaseSettings,initializeStoreAppCheck} from '../firebaseClientConfig';
import {STAFF_SIGN_IN} from '../../studio/paths';

// Keep this exchange separate from the storefront user's persistent login.
const name='soraia-desk-sign-in';
const app=getApps().find(app=>app.name===name)??initializeApp(firebaseSettings.config,name);
initializeStoreAppCheck(app);
const auth=initializeAuth(app,{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
if(firebaseSettings.emulator)connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
const provider=new GoogleAuthProvider();
provider.setCustomParameters({prompt:'select_account'});

export function StaffGoogleSignIn(){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function signIn(){
   setBusy(true);setError('');
   try{
     const {user}=await signInWithPopup(auth,provider);
     const input=document.createElement('input');
     input.type='hidden';input.name='googleToken';input.value=await user.getIdToken();
     const form=document.createElement('form');
     form.method='post';form.action=STAFF_SIGN_IN;form.append(input);document.body.append(form);form.submit();
   }catch{
     setError('Google sign-in did not finish. Allow the sign-in window and try again.');setBusy(false);
   }
 }
 return <main className="mx-auto max-w-lg p-6 pt-16 text-[#202923]">
   <p className="uppercase text-xs tracking-widest">Soraia / Catalog desk</p>
   <h1 className="font-serif text-4xl my-4">Staff sign-in</h1>
   <p>Choose the Google account the catalog owner added in Settings.</p>
   {error&&<p className="mt-4" role="alert">{error}</p>}
   <button type="button" className="my-6 block px-6 py-3 bg-[#28483b] text-white disabled:opacity-60" disabled={busy} onClick={()=>void signIn()}>
     {busy?'Signing in…':'Continue with Google'}
   </button><a className="underline" href={STAFF_SIGN_IN}>Back to password sign-in</a>
 </main>;
}
