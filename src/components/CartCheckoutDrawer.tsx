import React,{useEffect,useRef,useState} from 'react';
import {AnimatePresence,motion} from 'motion/react';
import {ArrowLeft,Minus,Package,Plus,Trash2,X} from 'lucide-react';
import {useStore} from '../context/StoreContext';
import {getStorefrontProofHeaders} from '../firebase';
import {CheckoutPromoPanel,pendingPromo} from './CheckoutPromoPanel';
import {GarmentRenderer} from './GarmentRenderer';
type Props={open:boolean;onClose:()=>void;onViewOrders:()=>void};
type Rate={id:string;carrierName:string;serviceName:string;etaDays:string;shippingCents:number;taxCents:number;includedTaxCents?:number};
type Summary={state:string;orderNumber:string|null;totalCents:number;expired:boolean;mode:string};
const key='soraia.checkout.reference.v1',bagKey='soraia.checkout.bag.v1';
const usd=(n:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
async function api(route:string,b:unknown){const r=await fetch('/api/checkout/'+route,{method:'POST',headers:{'Content-Type':'application/json',...await getStorefrontProofHeaders()},body:JSON.stringify(b),cache:'no-store'});const d=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(d.error||'Checkout is temporarily unavailable.') as Error&{code:number};e.code=r.status;throw e}return d}
function getPending(){try{return sessionStorage.getItem(key)??''}catch{return ''}}
const generate=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
const btn='w-full bg-[#18181A] text-white px-4 py-3 text-sm disabled:opacity-50 cursor-pointer';
export function CartCheckoutDrawer({open,onClose,onViewOrders}:Props){
 const {user,products,cart,cartCount,cartSubtotalUsd,updateCartQuantity,removeFromCart,clearCart,currency,formatUsd,paymentConfig,authReady}=useStore();
 const [step,setStep]=useState<'bag'|'checkout'|'receipt'|'promoReceipt'>(()=>pendingPromo()?'promoReceipt':getPending()?'receipt':'bag');
 const [address,setAddress]=useState({name:'',line1:'',city:'',state:'',postalCode:'',countryCode:''}),[email,setEmail]=useState('');
 const [rates,setRates]=useState<Rate[]>([]),[rateId,setRateId]=useState(''),[subtotal,setSubtotal]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[summary,setSummary]=useState<Summary|null>(null),[resumeUrl,setResumeUrl]=useState('');
 const [promo,setPromo]=useState('');
 const inFlight=useRef(false);
 const items=cart.map(i=>({productId:i.productId,size:i.size,colorwayId:i.colorwayId,quantity:i.quantity,expectedPriceCents:Math.round(i.unitPriceUsd*100)}));
 const bagSignature=JSON.stringify(items.map(i=>JSON.stringify([i.productId,i.size,i.colorwayId,i.quantity])).sort());
 const body={address,customerEmail:email,items};const signature=JSON.stringify(body),[quoted,setQuoted]=useState('');
 const selected=quoted===signature?rates.find(r=>r.id===rateId):undefined;
 useEffect(()=>{if(paymentConfig.countryCode)setAddress(a=>({...a,countryCode:a.countryCode||paymentConfig.countryCode!}))},[paymentConfig.countryCode]);
 useEffect(()=>{if(user){setEmail(v=>v||user.email||'');setAddress(a=>({...a,name:a.name||user.displayName||''}))}},[user]);
 const operation=async(fn:()=>Promise<void>)=>{if(inFlight.current)return;inFlight.current=true;setBusy(true);setError('');try{await fn()}catch(e){setError(e instanceof Error?e.message:'Checkout is temporarily unavailable.')}finally{inFlight.current=false;setBusy(false)}};
 const clearReference=()=>{sessionStorage.removeItem(key);sessionStorage.removeItem(bagKey);setResumeUrl('');setSummary(null);setError('');setStep('bag')};
 const refresh=async(capture=false)=>{const nonce=getPending();if(!nonce)throw Error('No checkout reference was found in this tab. Check your email before retrying.');try{const d=await api(capture?'capture':'status',{nonce});setSummary(d);setResumeUrl(d.url??'')}catch(e){if((e as any)?.code===404)clearReference();throw e}};
 useEffect(()=>{if(!open||!authReady)return;if(pendingPromo()){const qs=new URLSearchParams(location.search);if(['promo-return','promo-cancel'].includes(qs.get('checkout')??'')){qs.delete('checkout');history.replaceState({},'',location.pathname+(qs.size?'?'+qs:'')+location.hash)}setStep('promoReceipt');return;}if(!getPending())return;const qs=new URLSearchParams(location.search),ret=qs.get('checkout');if(ret==='return'||ret==='cancel'){for(const name of ['checkout','token','PayerID'])qs.delete(name);history.replaceState({},'',location.pathname+(qs.size?'?'+qs:'')+location.hash)}setStep('receipt');void operation(()=>refresh(ret==='return'));},[open,authReady]);
 // Retain new or changed items if the bag changed while the provider was open.
 useEffect(()=>{if(summary?.state==='confirmed'&&cart.length&&sessionStorage.getItem(bagKey)===bagSignature){sessionStorage.removeItem(bagKey);clearCart()}},[summary?.state,bagSignature,cart.length,clearCart]);
 const quote=()=>operation(async()=>{setRates([]);setQuoted('');const q=await api('quote',body);setRates(q.rates);setRateId(q.rates[0]?.id??'');setSubtotal(q.subtotalCents);setQuoted(signature)});
 const start=(provider:'paypal'|'stripe')=>operation(async()=>{if(!selected)throw Error('Get a current shipping quote first.');if(getPending()){setStep('receipt');await refresh();return}const nonce=generate();sessionStorage.setItem(bagKey,bagSignature);sessionStorage.setItem(key,nonce);try{const d=await api('start',{...body,nonce,quoteId:selected.id,provider});setResumeUrl(d.url);setStep('receipt');location.assign(d.url)}catch(e){setStep('receipt');throw e}});
 return (<AnimatePresence>{open&&<div className="fixed inset-0 z-[60] flex justify-end"><motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} onClick={onClose} className="fixed inset-0 bg-[#18181A]/35 backdrop-blur-[2px]"/><motion.aside role="dialog" aria-modal="true" aria-label="Shopping Bag and Global Checkout" initial={{x:'100%'}} animate={{x:0}} exit={{x:'100%'}} className="relative z-10 w-full max-w-[540px] bg-[#FAF9F5] h-full flex flex-col shadow-2xl">
 <div className="px-6 py-5 border-b border-[#E2DED5] bg-white flex items-center justify-between gap-3">{step==='checkout'&&<button aria-label="Back to shopping bag" onClick={()=>setStep('bag')}><ArrowLeft/></button>}<h2 className="font-serif text-2xl">{step==='bag'?'Shopping Bag ('+cartCount+')':step==='receipt'?'Order status':step==='promoReceipt'?'Test checkout':'Secure checkout'}</h2><button aria-label="Close drawer" onClick={onClose}><X/></button></div>
 <div data-lenis-prevent className="flex-1 overflow-y-auto px-6 py-6">
{step === 'bag' && (
                <>
                  {cart.length === 0 ? (
                    <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center px-6 space-y-4">
                      <Package className="w-8 h-8 text-[#A29E96]" strokeWidth={1.5} />
                      <div>
                        <h3 className="font-serif text-2xl text-[#18181A]">Your bag is empty</h3>
                        <p className="text-sm text-[#63605B] mt-1">
                          Explore the wardrobe rail and select a garment to add to your bag.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onClose}
                        className="px-5 py-2.5 text-xs font-medium bg-[#18181A] text-white hover:bg-[#2F2F33] cursor-pointer"
                      >
                        Return to wardrobe rail
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {/* Itemized Cart Lines */}
                      <ul className="divide-y divide-[#E2DED5] border-y border-[#E2DED5]">
                        {cart.map((item) => {
                          const liveProd = products.find((p) => p.id === item.productId);
                          const liveColorway = liveProd?.colorways.find((c) => c.id === item.colorwayId);
                          return (
                          <li
                            key={`${item.productId}-${item.size}-${item.colorwayId}`}
                            className="py-4 flex gap-4"
                          >
                            <div className="w-20 h-24 bg-[#F4F2EC] border border-[#E8E4DC] shrink-0 flex items-center justify-center p-1.5">
                              {liveProd ? (
                                <GarmentRenderer
                                  product={liveProd}
                                  colorway={liveColorway}
                                  dropShadow={false}
                                />
                              ) : (
                                <img
                                  src={item.imageUrl}
                                  alt={item.name}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-contain"
                                />
                              )}
                            </div>

                            <div className="flex-1 min-w-0 flex flex-col justify-between">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <h4 className="font-serif text-lg text-[#18181A] leading-snug">
                                    {item.name}
                                  </h4>
                                  <p className="text-xs text-[#63605B] mt-0.5">
                                    {item.colorwayName} · Size {item.size}
                                  </p>
                                </div>
                                <span className="font-mono text-sm text-[#18181A] tabular-nums shrink-0">
                                  {formatUsd(item.unitPriceUsd * item.quantity)}
                                </span>
                              </div>

                              <div className="flex items-center justify-between pt-3">
                                <div className="inline-flex items-center border border-[#D8D4CB] bg-white">
                                  <button
                                    type="button"
                                    aria-label="Decrease quantity"
                                    onClick={() =>
                                      updateCartQuantity(
                                        item.productId,
                                        item.size,
                                        item.colorwayId,
                                        -1,
                                      )
                                    }
                                    className="w-8 h-8 flex items-center justify-center text-[#18181A] hover:bg-[#F4F2EC] cursor-pointer"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <span className="w-8 text-center font-mono text-xs tabular-nums">
                                    {item.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label="Increase quantity"
                                    onClick={() =>
                                      updateCartQuantity(
                                        item.productId,
                                        item.size,
                                        item.colorwayId,
                                        1,
                                      )
                                    }
                                    className="w-8 h-8 flex items-center justify-center text-[#18181A] hover:bg-[#F4F2EC] cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    removeFromCart(item.productId, item.size, item.colorwayId)
                                  }
                                  aria-label={`Remove ${item.name}`}
                                  className="text-xs text-[#63605B] hover:text-[#B42318] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </div>
                          </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </>
              )}
 {step==='checkout'&&<div className="space-y-5"><p className="text-sm">{paymentConfig.mode==='test'?'Test checkout. No live payments.':'Checkout in USD. Review shipping and tax before payment.'}</p><p className="text-xs">{user?'Signed-in checkout':'Guest checkout'} · Payment details stay with your provider.</p>
 <CheckoutPromoPanel items={items} available={!!paymentConfig.sandboxPromo} code={promo} onCode={setPromo} onPending={()=>setStep('promoReceipt')} onLeave={()=>setStep('bag')}/>
 {!promo.trim()&&paymentConfig.enabled&&<><form className="space-y-3" onSubmit={e=>{e.preventDefault();void quote()}}><label className="block text-sm">Receipt email<input type="email" required autoComplete="email" maxLength={180} value={email} onChange={e=>setEmail(e.target.value)} className="border p-2 block w-full"/></label>
 {([['name','Recipient name','name'],['line1','Street address','street-address'],['city','City','address-level2'],['state','Province or state','address-level1'],['postalCode','Postal code','postal-code'],['countryCode','Country (2-letter code)','country']] as const).map(([k,l,ac])=><label key={k} className="block text-sm">{l}<input value={address[k]} required={k!=='state'} autoComplete={ac} maxLength={k==='countryCode'?2:160} onChange={e=>setAddress(a=>({...a,[k]:k==='countryCode'?e.target.value.toUpperCase():e.target.value}))} className="border p-2 block w-full"/></label>)}
 <button className={btn} disabled={busy||!paymentConfig.enabled}>Get shipping and tax</button></form>
 {quoted===signature&&rates.map(r=><label key={r.id} className="block border p-3 text-sm"><input type="radio" name="delivery" checked={r.id===rateId} onChange={()=>setRateId(r.id)}/> {r.carrierName} {r.serviceName} · {usd(r.shippingCents)}<span className="block text-xs">{r.etaDays}</span></label>)}
 {selected&&<div className="border-t pt-3 space-y-3 text-sm"><p>Items {usd(subtotal)} · Shipping {usd(selected.shippingCents)} · Tax {usd(selected.taxCents)}</p>{!!selected.includedTaxCents&&<p>Included in these prices: {usd(selected.includedTaxCents)} tax.</p>}<p className="font-medium">Total {usd(subtotal+selected.shippingCents+selected.taxCents)} USD</p>{(['stripe','paypal'] as const).filter(p=>paymentConfig.providers[p]).map(p=><button key={p} className={btn} disabled={busy} onClick={()=>void start(p)}>Continue to {p==='stripe'?'Stripe':'PayPal'}</button>)}</div>}</>}{!paymentConfig.enabled&&!promo.trim()&&<p className="text-sm">Paid orders are closed. A local sandbox code can be used for a test rehearsal only.</p>}</div>}
 {step==='promoReceipt'&&<CheckoutPromoPanel receipt items={items} available={!!paymentConfig.sandboxPromo} code={promo} onCode={setPromo} onPending={()=>{}} onLeave={()=>{setPromo('');setStep('bag')}}/>}
 {step==='receipt'&&<div className="space-y-4"><h3 className="font-serif text-xl">{summary?.state==='confirmed'?'Order confirmed':summary?.state==='refunded'?'Refund confirmed':summary?.state==='cancelled'?'Checkout cancelled':summary?.state==='review'?'Payment received, order under review':'Checking your payment'}</h3>
 {summary?.orderNumber&&<p>{summary.orderNumber} · {usd(summary.totalCents)} USD</p>}
 {summary?.state==='review'&&<p>Please do not pay again. Contact the store with your order number.</p>}
 {(!summary||summary.state==='open')&&<p className="text-sm">{summary?.expired?'This payment window has expired. Check your payment status before starting over.':'Your order is confirmed only after the payment provider verifies it.'}</p>}
 {!resumeUrl&&summary?.state==='open'&&!summary.expired&&<button className="underline" onClick={()=>void operation(async()=>{const d=await api('resume',{nonce:getPending()});location.assign(d.url)})}>Resume hosted payment</button>}
 {resumeUrl&&!summary?.expired&&(!summary||summary.state==='open')&&<a className="block underline" href={resumeUrl}>Resume hosted payment</a>}
 <button className={btn} disabled={busy} onClick={()=>void operation(()=>refresh(true))}>Check payment status</button>
 {(summary?.state==='confirmed'||summary?.state==='refunded'||summary?.state==='cancelled'||(summary?.expired&&summary.state==='open'))&&<button className="underline" onClick={clearReference}>Continue shopping</button>}
 {user&&summary?.state==='confirmed'&&<button className="block underline" onClick={()=>{onClose();onViewOrders()}}>My orders</button>}</div>}
 {error&&<p role="alert" className="mt-4 text-sm text-red-800">{error}</p>}{busy&&<p role="status" className="mt-4 text-sm">Working…</p>}
 </div>{step==='bag'&&cart.length>0&&<div className="p-5 border-t space-y-2"><p>Estimated subtotal ({currency}) {formatUsd(cartSubtotalUsd)}</p><p className="text-xs">{paymentConfig.enabled?'Shipping and tax are calculated before payment.':paymentConfig.sandboxPromo?'Paid orders are closed. A sandbox card rehearsal is available.':'Checkout is not open yet. You can keep items in your bag.'}</p><button className={btn} disabled={!paymentConfig.enabled&&!paymentConfig.sandboxPromo} onClick={()=>{setError('');setPromo('');setStep('checkout')}}>Proceed to checkout</button></div>}</motion.aside></div>}</AnimatePresence>);
}
