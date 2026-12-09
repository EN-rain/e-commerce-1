// Optional local recovery after an interrupted Stripe CLI or browser return.
import 'dotenv/config';
import {promoLedger,promoSettings,reconcilePromo,stripeTestGateway} from '../src/checkout/promoSandbox.ts';
const cfg=promoSettings();
if(!cfg)throw Error('Enable the isolated local test configuration first.');
const book=promoLedger(),g=stripeTestGateway(cfg);
let pending=0,closed=0,errors=0;
try{
 for(const ref of book.pending()){
  try{const r=await reconcilePromo(book,g,ref); if(r.state==='open'||r.state==='authorized')pending++;else closed++;}
  catch{errors++;}
 }
}finally{book.close();}
console.log(JSON.stringify({pending,closed,errors}));if(errors)process.exitCode=1;
