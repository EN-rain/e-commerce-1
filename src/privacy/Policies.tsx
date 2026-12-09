import {useEffect,type ReactNode} from 'react';
import {CookieControls,CookieSettingsLink} from './Controls';
const owner=import.meta.env.VITE_PRIVACY_OPERATOR?.trim();
const email=import.meta.env.VITE_PRIVACY_EMAIL?.trim();
const contact=email && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email)?email:undefined;
const retention=import.meta.env.VITE_PRIVACY_RETENTION_NOTICE?.trim();
const section=(title:string,body:ReactNode)=><section className="my-7"><h2 className="text-2xl font-serif mb-2">{title}</h2><div className="space-y-2 leading-relaxed text-stone-700">{body}</div></section>;
function Privacy(){return <>
  {section('Who handles your information',<p>{owner||'Soraia'} operates this storefront. {contact?<>For privacy questions and requests, email <a href={'mailto:'+contact}>{contact}</a>.</>:<>The operator has not yet published a privacy contact. Please do not submit personal information to this preview.</>}</p>)}
  {section('When you browse or sign in',<><p>Our web host receives connection details needed to serve and secure the site, such as your IP address and the page requested. Your browser requests typefaces from Google Fonts. The shop loads its catalog from its own server or Google Firebase.</p><p>If you sign in with Google, Firebase Authentication supplies your account ID and profile details, including your name, email and verification status. The shop uses these to identify your account and show your orders. Staff sign-in is separate.</p></>)}
  {section('Orders and payment',<><p>At checkout we use your contact name and email, delivery address, selected items, prices and currency to quote shipping and record your order. An order record may include your account ID, payment provider, payment reference, order and tracking numbers, and order status.</p><p>When a payment provider is enabled, Stripe or PayPal handles the payment or authorization. Soraia records the result and reference, not a full card number. Google Cloud Firestore stores shop records. Authorized staff can use them to administer orders, stock and fulfillment.</p></>)}
  {section('Optional measurement',<p>Only with your permission, the storefront sends a fixed event label to our own server when you view the showroom, inspect a garment or add an item to the bag. It stores daily totals, not a history for each shopper. No analytics cookie, advertising ID, account ID, email, product name, order number or page URL is included in the event. Your network connection still reaches the web host. <a href="/cookie-policy">See how to change your choice.</a></p>)}
  {section('Keeping records',<><p>{retention||'Sign-in and shop records are separate from analytics totals. An order record is not deleted just because you sign out or clear your browser data. The operator has not yet published a retention schedule for order and account records.'}</p><p>The analytics dashboard covers the latest 30 UTC dates. The store uses up to 30 rotating daily totals; old slots are overwritten when used again, not tied back to a person.</p></>)}
  {section('Your choices',<p>You can decline or withdraw analytics without affecting shopping. Depending on the law that applies, you may also request access, correction or deletion, object to processing, or complain to a relevant privacy authority. Clearing browser storage does not remove a server-side order. {contact?<>Contact <a href={'mailto:'+contact}>{contact}</a> to make a request; do not send passwords or card details.</>:null}</p>)}
</>}
function Cookies(){return <>
  <p className="leading-relaxed text-stone-700">This policy covers cookies and related browser storage. Shopping does not require optional analytics.</p>
  {section('Sign-in and checkout',<><p>Firebase Authentication uses browser storage to keep a Google sign-in active across visits when your browser allows it. Sign out to end that sign-in. The staff catalog desk separately sets an HTTP-only session cookie for up to one hour; signing out invalidates the session. In production this cookie is named <code>__Host-soraia_staff</code> (locally, <code>studio_dev</code>).</p><p>When you use payment or identity services, they may use their own storage for authentication, payment security or fraud prevention. See <a href="https://stripe.com/privacy">Stripe</a>, <a href="https://www.paypal.com/privacy">PayPal</a> and <a href="https://policies.google.com/privacy">Google</a> for their practices.</p></>)}
  {section('Your analytics choice',<><p>Analytics start off. If you make a choice, we store “allow” or “decline” and the time on this browser under <code>soraia.measurement.v1</code> for up to 180 days of validity. There is no visitor identifier. A fresh browser or cleared storage starts with analytics off. We also leave analytics off if your browser sends Global Privacy Control or Do Not Track.</p><p>Allowing measurement sends only a showroom-view, garment-inspection or item-added label to the store’s server so it can increment a daily total. We do not add analytics scripts from advertising or measurement companies. Changing your choice stops future events; past daily totals cannot be linked back to you.</p><CookieSettingsLink/></>)}
  {section('Browser controls',<p>You can clear this site’s data in your browser. This may sign you out and reset your choice. The bag lives in the open shop page and is not an analytics identifier.</p>)}
</>}
export default function Policies({kind}:{kind:'privacy'|'cookies'}) {
  const title=kind==='privacy'?'Privacy policy':'Cookie policy';
  useEffect(()=>{document.title=title+' | Soraia'},[title]);
  return <main className="min-h-screen bg-[#faf9f6] text-stone-900 px-6 py-12 [&_a]:underline [&_button]:underline"><article className="mx-auto max-w-2xl">
    <a href="/" className="text-xs uppercase tracking-widest">Soraia / Back to the shop</a>
    <h1 className="font-serif text-5xl mt-10 mb-4">{title}</h1>
    {(!owner||!contact||!retention)&&<p className="border-l-2 px-3 my-4 text-sm">Preview notice: the operator’s legal and retention details must be confirmed before launch.</p>}
    {kind==='privacy'?<Privacy/>:<Cookies/>}
    <nav aria-label="Privacy information" className="border-t pt-5 mt-10 flex flex-wrap gap-5 text-sm"><a href="/privacy-policy">Privacy policy</a><a href="/cookie-policy">Cookie policy</a><CookieSettingsLink/></nav>
  </article><CookieControls/></main>;
}
