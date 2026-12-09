import {randomBytes,scrypt,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(scrypt);
export const token=()=>randomBytes(32).toString('hex');
export const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
export function sameToken(a:string,b:string){
  return /^[a-f0-9]{64}$/.test(a)&&/^[a-f0-9]{64}$/.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
}
export function grantVersion(member:{email:string;addedAt:number;grantId?:string}){
  return member.grantId??digest(member.email+':'+member.addedAt);
}
export const strong=(s:unknown):s is string=>typeof s==='string'&&s.length>=14&&s.length<=128&&s.trim().length>=14&&!/[\u0000-\u001f\u007f]/.test(s);
export const validUser=(s:unknown):s is string=>typeof s==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}$/.test(s);
export const validVerifier=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(s);
export async function hashPass(pass:string){const salt=randomBytes(16).toString('hex');return salt+':'+((await derive(pass,salt,64)) as Buffer).toString('hex')}
export async function matches(pass:string, v:string){if(!validVerifier(v)||pass.length>128)return false;const [salt,hash]=v.split(':');return timingSafeEqual(await derive(pass,salt,64) as Buffer,Buffer.from(hash,'hex'))}
export function cents(s:unknown){if(typeof s!=='string'||!/^\d{1,5}(?:\.\d{1,2})?$/.test(s))return 0;const [d,f='']=s.split('.');const n=Number(d)*100+Number(f.padEnd(2,'0'));return n>=1&&n<=1000000?n:0}
export const esc=(s:unknown)=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
