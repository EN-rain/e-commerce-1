// Reviewable infrastructure config. Run manually after changing the policy.
import {readFileSync,writeFileSync} from 'node:fs';
import {publicContentSecurityPolicy} from '../src/server/platform.ts';
const file=new URL('../vercel.json',import.meta.url);
const config=JSON.parse(readFileSync(file,'utf8'));
const publicSource='/((?!api(?:/|$)|admin(?:/|$)|_/staff/sign-in(?:/|$)).*)';
const all={source:'/(.*)',headers:[
 {key:'X-Content-Type-Options',value:'nosniff'},
 {key:'X-Frame-Options',value:'DENY'},
 {key:'Referrer-Policy',value:'no-referrer'},
 {key:'Permissions-Policy',value:'camera=(), microphone=(), geolocation=()'},
 {key:'Cross-Origin-Opener-Policy',value:'same-origin-allow-popups'},
 {key:'Strict-Transport-Security',value:'max-age=31536000'}
]};
const publicHeaders={source:publicSource,headers:[{key:'Content-Security-Policy',value:publicContentSecurityPolicy(process.env.VITE_SORAIA_FIREBASE_AUTH_DOMAIN)}]};
config.headers=[all,publicHeaders,...config.headers.filter(h=>![all.source,publicSource].includes(h.source))];
// Only rewrite known pregenerated pages, leaving unknown/dynamic products to the SPA.
const routes=config.rewrites.filter(r=>!(r.source.startsWith('/products/')&&r.destination.endsWith('/index.html')));
const last=routes.findIndex(r=>r.source==='/(.*)');if(last<0)throw Error('Review SPA fallback order.');
const {INITIAL_CATALOG}=await import('../src/data/catalog.ts');
routes.splice(last,0,...INITIAL_CATALOG.map(p=>({source:'/products/'+p.id,destination:'/products/'+p.id+'/index.html'})));
config.rewrites=routes;
writeFileSync(file,JSON.stringify(config,null,2)+'\n');
