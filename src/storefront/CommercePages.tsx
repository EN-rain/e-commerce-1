import { useEffect } from 'react';
import { commerceSettings, commercePolicyReady } from './commerce-settings';
const config = commerceSettings(import.meta.env), ready=commercePolicyReady(import.meta.env);

export function SellerContact({compact=false}:{compact?:boolean}) {
  const hasEmail = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(config.support);
  const phone = config.phone.replace(/[^+\d]/g,'');
  if (!config.operator && !hasEmail && !config.phone && !config.address) {
    return <p>Store preview. Seller details and customer support are not yet published.</p>;
  }
  return <address className={compact?'not-italic flex flex-wrap gap-x-4 gap-y-1':'not-italic grid gap-2'}>
    {config.operator&&<strong>{config.operator}</strong>}
    {config.address&&<span>{config.address}</span>}
    {hasEmail&&<a className="underline" href={'mailto:'+config.support}>{config.support}</a>}
    {phone&&<a className="underline" href={'tel:'+phone}>{config.phone}</a>}
  </address>;
}
const pages = { '/terms':'Terms of sale', '/shipping-and-returns':'Shipping and returns', '/contact':'Contact Soraia' } as const;
export type CommercePath=keyof typeof pages;
export default function CommercePages({path}:{path:CommercePath}) {
  const title=pages[path];
  useEffect(()=>{document.title=title+' | Soraia'},[title]);
  return <main className="min-h-screen bg-[#faf9f6] text-stone-900 px-6 py-12">
    <article className="mx-auto max-w-2xl [&_a]:underline [&_h2]:font-serif [&_h2]:text-2xl [&_h2]:mt-8 [&_p]:my-3 [&_p]:leading-relaxed text-stone-700">
      <a href="/" className="text-xs uppercase tracking-widest">Back to Soraia</a>
      <h1 className="font-serif text-5xl mt-10 mb-4 text-stone-900">{title}</h1>
      {!ready&&<p role="note" className="border-l-2 border-stone-500 px-3 py-1 bg-stone-100">Store preview. These details have not been finalized; this preview is not open for paid orders.</p>}
      {path==='/terms'&&<>
        <h2>Buying a garment</h2><p>Check the garment, size, color, price and currency in your bag. A bag is not a reservation. Review the final total, delivery option and destination before authorizing payment.</p>
        <h2>After payment</h2><p>Retain your order number and payment confirmation. If an amount appears on your statement without a matching order, contact support before paying again. Do not send passwords or card details.</p>
        <h2>Delivery and returns</h2><p>See the <a href="/shipping-and-returns">shipping and returns policy</a> for delivery information and how to report an issue. These terms do not limit rights you may have under applicable law.</p>
      </>}
      {path==='/shipping-and-returns'&&<>
        <h2>Delivery</h2><p className="whitespace-pre-line">{config.shipping||'The operator has not yet confirmed shipping destinations, costs, dispatch times or who pays import duties. Orders are not being accepted on the basis of this draft.'}</p>
        <h2>Returns and refunds</h2><p className="whitespace-pre-line">{config.returns||'The return address, process, timeframes and responsibility for shipping costs have not yet been published. Do not mail a return before receiving the correct instructions.'}</p>
        <h2>A problem with your order?</h2><p>Keep the order reference and describe the problem. Never include payment card numbers or passwords. Statutory rights for defective or misdescribed goods are not limited by this policy.</p>
      </>}
      {path==='/contact'&&<p>For an order question, delivery problem or refund request, include your order number and a short description. Do not include card details, codes or passwords. For privacy requests, see the <a href="/privacy-policy">privacy policy</a>.</p>}
      <h2>Seller and customer support</h2><SellerContact/>
      <nav className="mt-10 pt-4 border-t flex flex-wrap gap-4 text-sm" aria-label="Store information">
        <a href="/terms">Terms of sale</a><a href="/shipping-and-returns">Shipping and returns</a><a href="/contact">Contact</a><a href="/privacy-policy">Privacy policy</a><a href="/cookie-policy">Cookie policy</a>
      </nav>
    </article></main>;
}
