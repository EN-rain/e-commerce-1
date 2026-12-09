import {createRoot} from 'react-dom/client';
import {STAFF_GOOGLE} from '../studio/paths';
import './index.css';

const root=createRoot(document.getElementById('root')!);
const path=window.location.pathname.replace(/\/$/,'')||'/';
if(path===STAFF_GOOGLE){
  void import('./components/StaffGoogleSignIn').then(({StaffGoogleSignIn})=>root.render(<StaffGoogleSignIn />));
}else if(path==='/privacy-policy'||path==='/cookie-policy'){
  void import('./privacy/Policies').then(({default:Policies})=>root.render(<Policies kind={path==='/privacy-policy'?'privacy':'cookies'}/>));
}else{
  void import('./App').then(({default:App})=>root.render(<App />));
}
