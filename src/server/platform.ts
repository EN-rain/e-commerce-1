import helmet from 'helmet';
import {randomUUID} from 'node:crypto';
import {isIP} from 'node:net';
import type {Express,Request,Response,ErrorRequestHandler} from 'express';

const CSP = {
  defaultSrc:["'self'"],baseUri:["'self'"],objectSrc:["'none'"],frameAncestors:["'none'"],
  scriptSrc:["'self'",'https://apis.google.com','https://www.google.com/recaptcha/','https://www.gstatic.com/recaptcha/','https://www.recaptcha.net/recaptcha/','https://js.stripe.com','https://www.paypal.com','https://www.sandbox.paypal.com'],
  styleSrc:["'self'","'unsafe-inline'",'https://fonts.googleapis.com'],
  fontSrc:["'self'",'https://fonts.gstatic.com','data:'],
  imgSrc:["'self'",'data:','blob:','https:'],workerSrc:["'self'",'blob:'],
  connectSrc:["'self'",'https://*.googleapis.com','https://*.firebaseio.com','wss://*.firebaseio.com','https://*.firebaseapp.com','https://www.google.com/recaptcha/','https://www.recaptcha.net/recaptcha/','https://*.stripe.com','https://*.paypal.com'],
  frameSrc:["'self'",'https://*.firebaseapp.com','https://accounts.google.com','https://www.google.com/recaptcha/','https://www.recaptcha.net/recaptcha/','https://recaptcha.google.com','https://*.stripe.com','https://*.paypal.com'],
  formAction:["'self'"]
};
function contentDirectives(customDomain?:string){
  if(!customDomain)return CSP;
  if(!/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/i.test(customDomain))throw Error('VITE_SORAIA_FIREBASE_AUTH_DOMAIN must be a hostname.');
  const host='https://'+customDomain;
  return {...CSP,frameSrc:[...CSP.frameSrc,host],connectSrc:[...CSP.connectSrc,host]};
}
export function publicContentSecurityPolicy(customDomain?:string){
  return Object.entries(contentDirectives(customDomain)).map(([key,values])=>key.replace(/[A-Z]/g,m=>'-'+m.toLowerCase())+' '+values.join(' ')).join('; ')+'; upgrade-insecure-requests';
}
type Group='checkout'|'callback'|'catalog'|'metrics'|'api';
const limits:Record<Group,number>={checkout:45,callback:600,catalog:240,metrics:90,api:150};
export type SafeRecord={event:'http_request';id:string;method:string;group:Group;status:number;durationMs:number};
type Options={production?:boolean;vercel?:boolean;origins?:string[];proxy?:string;now?:()=>number;log?:(record:SafeRecord)=>void;budget?:Partial<Record<Group,number>>};
function groupFor(path:string):Group{
  const section=path.toLowerCase().split('/')[2] ?? '';
  return section==='checkout'||section==='payments'||section==='shipping'?'checkout':section==='webhooks'?'callback':section==='metrics'?'metrics':section==='catalog'?'catalog':'api';
}
function apiPath(path:string){return /^\/api(?:\/|$)/i.test(path);}
function exactOrigin(raw:string,prod:boolean){
  try{const u=new URL(raw);return u.origin===raw&&(u.protocol==='https:'||(!prod&&u.protocol==='http:'))?u.origin:null}catch{return null}
}
function loopbackHost(host:string){try{return ['localhost','127.0.0.1','[::1]'].includes(new URL('http://'+host).hostname)}catch{return false}}
// Fixed 64-bit network prefix also prevents a single IPv6 client from obtaining
// a new per-address bucket for every privacy/temporary address.
function addressKey(raw:string){
  if(raw.startsWith('::ffff:')&&isIP(raw.slice(7))===4)raw=raw.slice(7);
  if(isIP(raw)===4)return raw;
  if(isIP(raw)!==6)return 'unknown';
  const canonical=new URL('http://['+raw+']/').hostname.slice(1,-1);
  const [a,b]=canonical.split('::'),left=a?a.split(':'):[],right=b?b.split(':'):[];
  return [...left,...Array(8-left.length-right.length).fill('0'),...right].slice(0,4).join(':')+'/64';
}
function parseTrustedProxies(input:string){
  const peers=input.split(',').map(p=>p.trim()).filter(Boolean);
  for(const peer of peers){const [ip,bits,extra]=peer.split('/');const family=isIP(ip);
    if(!family||extra!==undefined||(bits!==undefined&&(!/^\d+$/.test(bits)||Number(bits)<1||Number(bits)>(family===4?32:128))))throw Error('Invalid SORAIA_TRUSTED_PROXIES. Supply explicit ingress IPs or CIDRs.');}
  return peers;
}
export function mountPlatform(app:Express,options:Options={}){
  const prod=options.production??(process.env.NODE_ENV==='production'||process.env.VERCEL==='1'),vercel=options.vercel??process.env.VERCEL==='1';
  const rawOrigins=options.origins??[process.env.SORAIA_PUBLIC_ORIGIN,process.env.STUDIO_ORIGIN,vercel&&process.env.VERCEL_URL?'https://'+process.env.VERCEL_URL:undefined].filter((v):v is string=>!!v);
  const origins=new Set(rawOrigins.map(v=>{const o=exactOrigin(v,prod);if(!o)throw Error('Set an exact public HTTPS origin without a path.');return o;}));
  app.disable('x-powered-by');
  const peers=parseTrustedProxies(options.proxy??process.env.SORAIA_TRUSTED_PROXIES??'');
  app.set('trust proxy',!vercel&&peers.length?peers:false);
  app.use(helmet({contentSecurityPolicy:prod?{directives:contentDirectives(process.env.VITE_SORAIA_FIREBASE_AUTH_DOMAIN)}:false,crossOriginOpenerPolicy:{policy:'same-origin-allow-popups'},strictTransportSecurity:prod?{maxAge:31536000,includeSubDomains:false}:false,referrerPolicy:{policy:'no-referrer'},xFrameOptions:{action:'deny'}}));
  const now=options.now??Date.now,log=options.log??((rec:SafeRecord)=>{if(prod)console.info(JSON.stringify(rec))});
  const budget={...limits,...options.budget},buckets=new Map<string,{until:number;n:number}>(),maxKeys=8192;
  let nextSweep=0;
  app.use((req,res,next)=>{
    const isApi=apiPath(req.path);
    const group=groupFor(req.path),start=now(),id=randomUUID();
    res.set('X-Request-Id',id);
    res.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');
    if(isApi){
      res.set('Cache-Control','no-store');
      res.once('finish',()=>{try{log({event:'http_request',id,method:['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(req.method)?req.method:'OTHER',group,status:res.statusCode,durationMs:Math.max(0,now()-start)});}catch{/* log sink errors cannot break responses */}});
    }
    // No redirect using untrusted Host. Terminate HTTP -> HTTPS at your edge.
    const secure=vercel?req.get('x-forwarded-proto')==='https':req.secure;
    if(prod&&!secure){res.removeHeader('Strict-Transport-Security');res.status(400).json({error:'HTTPS is required.'});return;}
    if(!isApi){next();return;}
    const ip=vercel?(req.get('x-vercel-forwarded-for')??req.get('x-forwarded-for')??'').trim():(req.ip??req.socket.remoteAddress??'');
    const at=now(),key=group+':'+addressKey(ip);
    if(at>=nextSweep){for(const [k,v] of buckets)if(v.until<=at)buckets.delete(k);nextSweep=at+60000;}
    let slot=buckets.get(key);
    if(!slot||slot.until<=at){
      if(!slot&&buckets.size>=maxKeys){res.set('Retry-After','60').status(429).json({error:'Too many requests.'});return;}
      slot={until:at+60000,n:0};buckets.set(key,slot);
    }
    if(slot.n>=budget[group]){res.set('Retry-After',String(Math.max(1,Math.ceil((slot.until-at)/1000)))).status(429).json({error:'Too many requests.'});return;}slot.n++;
    // Single-origin deployment: never emit wildcard credentials/CORS. Webhooks,
    // CLI and server calls can omit Origin; endpoint auth is always independent.
    const origin=req.get('origin'),host=req.get('host')??'';
    res.vary('Origin');
    if(origin){
      const parsed=exactOrigin(origin,prod);
      const allowed=!!parsed&&new URL(parsed).host===host&&(origins.has(parsed)||(!prod&&loopbackHost(host)));
      if(!allowed){res.status(403).json({error:'Origin not permitted.'});return;}
      res.set('Access-Control-Allow-Origin',parsed);
    }
    if(req.method==='OPTIONS'){
      if(!origin){res.sendStatus(403);return;}
      const method=req.get('access-control-request-method')?.toUpperCase();
      const headers=(req.get('access-control-request-headers')??'').toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
      const allow=['authorization','content-type','x-soraia-consent','x-firebase-appcheck','idempotency-key','x-checkout-key'];
      if((method&&!['GET','HEAD','POST'].includes(method))||headers.some(x=>!allow.includes(x))){res.sendStatus(403);return;}
      res.set({'Access-Control-Allow-Methods':'GET, HEAD, POST','Access-Control-Allow-Headers':allow.join(', '),'Access-Control-Max-Age':'300'}).status(204).end();return;
    }
    next();
  });
}
export const platformErrors:ErrorRequestHandler=(err,req,res,next)=>{
  if(res.headersSent){next(err);return;}
  const n=typeof err?.status==='number'?err.status:500;
  const status=Number.isInteger(n)&&n>=400&&n<=599?n:500;
  res.status(status).set('Cache-Control','no-store').json({error:status>=500?'Service temporarily unavailable.':status===413?'Request too large.':'Invalid request.',requestId:res.get('X-Request-Id')});
};
export function apiNotFound(req:Request,res:Response){res.status(404).set('Cache-Control','no-store').json({error:'API route not found.'});}
