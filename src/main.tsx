import {createRoot} from 'react-dom/client';
import {STAFF_GOOGLE} from '../studio/paths';
import './index.css';

const root=createRoot(document.getElementById('root')!);
const path=window.location.pathname.replace(/\/$/,'')||'/';
function unavailable() {
  root.render(<main className="max-w-xl mx-auto p-8"><h1 className="font-serif text-3xl">This page is unavailable</h1><p className="my-4">Store setup may be incomplete. No payment has been taken by opening this page.</p><a className="underline" href="/contact">Contact Soraia</a></main>);
}
if(path===STAFF_GOOGLE){
  void import('./components/StaffGoogleSignIn').then(({StaffGoogleSignIn})=>root.render(<StaffGoogleSignIn />)).catch(unavailable);
}else if(path==='/privacy-policy'||path==='/cookie-policy'){
  void import('./privacy/Policies').then(({default:Policies})=>root.render(<Policies kind={path==='/privacy-policy'?'privacy':'cookies'}/>)).catch(unavailable);
}else if(path==='/terms'||path==='/shipping-and-returns'||path==='/contact'){
  void import('./storefront/CommercePages').then(({default:Pages})=>root.render(<Pages path={path}/>)).catch(unavailable);
}else{
  void import('./App').then(({default:App})=>root.render(<App />)).catch(unavailable);
}
