import express,{type Express,type Request,type Response} from 'express';
import {INITIAL_CATALOG,type Product} from '../data/catalog.ts';
import {eventRef,localPromoRequest,PromoError,promoCode,promoLedger,promoQuote,promoRef,promoSettings,reconcilePromo,startPromo,stripeTestGateway,type PromoGateway,type PromoLedger} from './promoSandbox.ts';

let localBook:PromoLedger|undefined;
export type PromoDeps={book?:()=>PromoLedger;gateway?:typeof stripeTestGateway;catalog?:()=>Promise<Product[]>};
function guarded(fn:(req:Request,res:Response,book:()=>PromoLedger,gateway:()=>PromoGateway)=>Promise<unknown>,deps:PromoDeps){
 return (req:Request,res:Response)=>{res.set('Cache-Control','no-store');
  const cfg=promoSettings();
  // Checking both the configured origin and actual socket prevents a public dev
  // server or reconfigured proxy from exposing a card-testing endpoint.
  if(!cfg||!localPromoRequest(req,cfg))return res.status(404).json({error:'This promo code is not available.'});
  const book=deps.book??(()=>localBook??=promoLedger()),gateway=()=> (deps.gateway??stripeTestGateway)(cfg);
  Promise.resolve().then(()=>fn(req,res,book,gateway)).catch(e=>{if(e instanceof PromoError){if(e.status===429)res.set('Retry-After','3600');return res.status(e.status).json({error:e.message});}
   res.status(503).json({error:'Test provider unavailable. Keep this reference and check its status again.'})});
 };
}
export function mountPromoWebhook(app:Express,deps:PromoDeps={}){
 app.post('/api/webhooks/stripe-card-test',express.raw({type:'application/json',limit:'150kb'}),guarded(async(req,res,book,gateway)=>{
  const g=gateway();let ev;try{ev=g.event(req.body,req.get('stripe-signature')??'');}catch{throw new PromoError(400,'Invalid test signature.');}
  const ref=eventRef(ev);if(ref)await reconcilePromo(book(),g,ref.id,ref.session);
  res.json({received:true});
 },deps));
}
export function mountPromoRoutes(app:Express,deps:PromoDeps={}){
 const quote=async(req:Request)=>{promoCode(req.body?.promoCode);return promoQuote(req.body?.items,await (deps.catalog?.()??Promise.resolve(INITIAL_CATALOG)));};
 app.post('/api/checkout/promo/quote',guarded(async(req,res)=>{const {lines,...q}=await quote(req);res.json(q);},deps));
 app.post('/api/checkout/promo/start',guarded(async(req,res,book,gateway)=>{const q=await quote(req);const id=promoRef(req.body?.nonce);res.json(await startPromo(book(),gateway(),id,q));},deps));
 app.post('/api/checkout/promo/status',guarded(async(req,res,book,gateway)=>{const id=promoRef(req.body?.nonce);res.json(await reconcilePromo(book(),gateway(),id));},deps));
}
