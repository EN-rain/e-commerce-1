import type {Metric} from './events';
export const CONSENT_KEY = 'soraia.measurement.v1';
export const CONSENT_LIFETIME = 180 * 86_400_000;
export type Choice = 'allow' | 'decline';
const disabledHere = new WeakSet<object>();
type Host = Pick<Window,'location'|'navigator'|'localStorage'|'fetch'>;
export function privacySignal(navigator: Navigator) {
  return navigator.doNotTrack === '1' || (navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl === true;
}
export function consent(host:Host = window, now=Date.now()): Choice|null {
  if (disabledHere.has(host) || privacySignal(host.navigator)) return 'decline';
  try {
    const value = JSON.parse(host.localStorage.getItem(CONSENT_KEY) || 'null');
    if ((value?.choice === 'allow' || value?.choice === 'decline') && Number.isFinite(value.at) && value.at <= now && now - value.at < CONSENT_LIFETIME) return value.choice;
    if (value !== null) host.localStorage.removeItem(CONSENT_KEY);
  } catch { /* No local storage, no optional measurement. */ }
  return null;
}
export function remember(choice:Choice,host:Host=window,now=Date.now()) {
  try {host.localStorage.setItem(CONSENT_KEY,JSON.stringify({choice:privacySignal(host.navigator)?'decline':choice,at:now})); disabledHere.delete(host);return true;} catch {disabledHere.add(host);return false}
}
export function collect(metric:Metric, enabled:boolean, host:Host=window):void {
  if (!enabled || host.location.pathname !== '/' || host.location.search || host.location.hash || consent(host) !== 'allow') return;
  // The browser transmits a fixed label, never a URL, product, user or order identifier.
  try {void host.fetch('/api/metrics/event',{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',headers:{'Content-Type':'application/json','X-Soraia-Consent':'allow-v1'},body:JSON.stringify({event:metric})}).catch(()=>{});} catch { /* counting is best effort */ }
}
