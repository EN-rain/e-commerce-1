import express,{type Express,type Request,type Response,type NextFunction} from 'express';
import {INITIAL_CATALOG,type Product} from '../src/data/catalog.ts';
import {cloudStore,localStore,type State,type StudioStore} from './store.ts';
import {cents,digest,grantVersion,hashPass,matches,sameToken,strong,token,validUser} from './security.ts';
import {page,signIn,desk,adminSettings} from './pages.ts';
import {normalizeEmail,staffIdentity,verifyStaffToken} from './identity.ts';
import {STAFF_SIGN_IN as signinPath,STAFF_GOOGLE} from './paths.ts';
import {analyticsView} from './analytics-view.ts';

export const ROBOTS='User-agent: *\nAllow: /\n';
export interface Settings{store:StudioStore; origin:string; local:boolean; initialUser?:string; initialPassword?:string; verifyIdentity?:typeof verifyStaffToken}
export function settingsFromEnv():Settings|undefined{
 if(process.env.STUDIO_LOCAL==='1'&&process.env.NODE_ENV!=='production'&&!process.env.VERCEL){
   const port=Number(process.env.PORT)||3000;
   return {local:true,origin:'http://127.0.0.1:'+port,store:localStore()};
 }
 if(!process.env.STUDIO_ORIGIN)return;
 const url=new URL(process.env.STUDIO_ORIGIN);
 if(url.protocol!=='https:'||url.origin!==process.env.STUDIO_ORIGIN)throw Error('STUDIO_ORIGIN must be an HTTPS origin without a path.');
 const initialUser=process.env.STUDIO_INITIAL_USER,initialPassword=process.env.STUDIO_INITIAL_PASSWORD;
 if((initialUser!==undefined||initialPassword!==undefined)&&(!validUser(initialUser)||!strong(initialPassword)))throw Error('Invalid studio provisioning settings.');
 return {local:false,origin:url.origin,store:cloudStore(),initialUser,initialPassword};
}
const robot=(_req:Request,res:Response)=>res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}).type('text/plain').send(ROBOTS);
const exact=(v:unknown,keys:string[])=>v!==null&&typeof v==='object'&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)&&typeof (v as any)[k]==='string');
const asyncRoute=(fn:(r:Request,s:Response)=>Promise<any>)=>(r:Request,s:Response,n:NextFunction)=>{void fn(r,s).catch(n)};
const stop=(res:Response,code:number,message:string,path='/admin')=>res.status(code).type('html').send(page('Request not saved','<section><h1>Request not saved</h1><p>'+message+'</p><a href="'+path+'">Go back</a></section>'));
const cooldown=(res:Response,seconds:number,path=signinPath)=>stop(res.set('Retry-After',String(seconds)),429,'Too many attempts. Try again later.',path);
export function mountStudio(app:Express,cfg?:Settings){
 app.get('/robots.txt',robot);
 // Retire old routes explicitly, rather than letting the storefront SPA answer them.
 app.use(['/staff/sign-in','/staff/google'],(_req,res)=>res.status(404).set('Cache-Control','no-store').type('text/plain').send('Not found.'));
 if(!cfg){app.use(['/admin',signinPath,STAFF_GOOGLE],robot);return}
 const {store,origin,local}=cfg;const cookie=local?'studio_dev':'__Host-soraia_staff';
 if(local&&(process.env.NODE_ENV==='production'||process.env.VERCEL||store.kind!=='local'||!/^http:\/\/127\.0\.0\.1(?::\d+)?$/.test(origin)))
   throw Error('The development desk requires local storage and a loopback-only origin.');
 const opts={httpOnly:true,sameSite:'strict' as const,secure:!local,path:'/'};
 let initial:Promise<State|null>|undefined;
 const starter=()=>initial??=(async()=>{
   const user=local?'admin':cfg.initialUser,pass=local?'admin':cfg.initialPassword;
   if(!user||!pass||(!local&&(!validUser(user)||!strong(pass))))return null;
   return {user,verifier:await hashPass(pass),rotate:true,sessions:[],attempts:[]};
 })();
 const sessionKey=(req:Request)=>{
   const v=req.headers.cookie?.split(';').map(c=>c.trim()).find(c=>c.startsWith(cookie+'='))?.slice(cookie.length+1);
   return v&&/^[a-f0-9]{64}$/.test(v)?digest(v):'';
 };
 const session=(state:State|null,key:string)=>state?.sessions.find(s=>s.key===key&&s.until>Date.now()&&
   (!s.memberEmail||(!state.rotate&&state.members?.some(m=>m.email===s.memberEmail&&m.uid))));
 const addSession=(state:State,raw:string,now:number,memberEmail?:string)=>{
   const live=state.sessions.filter(s=>s.until>now);
   return [...live.filter(s=>s.memberEmail!==memberEmail),...live.filter(s=>s.memberEmail===memberEmail).slice(-7),
     {key:digest(raw),csrf:token(),until:now+3600000,...(memberEmail?{memberEmail}:{})}];
 };
 // Allocate the slot before scrypt / Firebase work. Each path has its own budget,
 // and a successful request cannot reset slots reserved by a concurrent request.
 const reserve=async(kind:'attempts'|'googleAttempts'|'rotationAttempts',authorize?:(s:State)=>boolean)=>{
   const seed=kind==='attempts'?await starter():null;
   const [limit,windowMs]=kind==='googleAttempts'?[30,5*60_000]:[10,10*60_000];
   type Result={kind:'ok';user:string;verifier:string}|{kind:'blocked';retry:number}|{kind:'denied'};
   return store.run<Result>(false,({state})=>{
     state=state??seed;if(!state||authorize&&!authorize(state))return {value:{kind:'denied'}};
     const now=Date.now(),attempts=(state[kind]??[]).filter(t=>t>now-windowMs);
     if(attempts.length>=limit)return {value:{kind:'blocked',retry:Math.max(1,Math.ceil((Math.min(...attempts)+windowMs-now)/1000))}};
     return {state:{...state,[kind]:[...attempts,now]},value:{kind:'ok',user:state.user,verifier:state.verifier}};
   });
 };
 const validHost=(req:Request)=>req.get('host')===new URL(origin).host&&(!local||(
   ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??'')&&
   !['forwarded','x-forwarded-for','x-forwarded-host','x-forwarded-proto','x-real-ip'].some(header=>req.get(header)!==undefined)));
 app.use(STAFF_GOOGLE,(req,res,next)=>{
   if(!validHost(req))return robot(req,res);
   if(req.method!=='GET'&&req.method!=='HEAD')return res.sendStatus(405);
   res.set({'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'});
   next();
 });
 app.use(['/admin',signinPath],(req,res,next)=>{
   res.set({'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});
   if(!validHost(req))return robot(req,res);
   next();
 });
 app.get(signinPath,(_req,res)=>res.type('html').send(signIn()));
 // Hide all private routes, including POSTs, before parsing request bodies.
 app.use('/admin',(req,res,next)=>{ void (async()=>{
   const key=sessionKey(req),known=key&&await store.run(false,({state})=>({value:!!session(state,key)}));
   if(!known)return robot(req,res);
   next();
 })().catch(next); });
 const parse=express.urlencoded({extended:false,limit:'6kb',parameterLimit:12});
 app.use(['/admin',signinPath],(req,res,next)=>{
   if(req.method!=='POST')return next();
   if(req.get('origin')!==origin||!req.is('application/x-www-form-urlencoded'))return stop(res,403,'This form must be submitted from this site.');
   parse(req,res,e=>e?stop(res,400,'Form data is invalid.'):next());
 });
 app.post(signinPath,asyncRoute(async(req,res)=>{
   const b=req.body;
   if(exact(b,['googleToken'])){
     const idToken=b.googleToken;
     if(!idToken||idToken.length>5500)return stop(res,401,'Staff sign-in was not accepted.',signinPath);
     const allowed=await reserve('googleAttempts',state=>!state.rotate&&!!state.members?.length);
     if(allowed.kind==='blocked')return cooldown(res,allowed.retry);
     if(allowed.kind==='denied')return stop(res,403,'Staff sign-in was not accepted.',signinPath);
     const claims=await (cfg.verifyIdentity??verifyStaffToken)(idToken);
     if(!staffIdentity(claims))return stop(res,401,'Staff sign-in was not accepted.',signinPath);
     const raw=token(),proof=digest(idToken);
     const accepted=await store.run(false,({state})=>{
       if(!state||state.rotate||state.verifier!==allowed.verifier)return {value:false};
       const now=Date.now(),identity=staffIdentity(claims,now);
       if(!identity)return {value:false};
       const members=state.members??[],match=members.find(m=>m.email===identity.email);
       if(!match||(match.uid!==null&&match.uid!==identity.uid))return {value:false};
       const used=(state.usedGoogleTokens??[]).filter(p=>p.until>now);
       if(used.some(p=>p.key===proof))return {value:false};
       return {value:true,state:{...state,members:members.map(m=>m===match?{...m,uid:identity.uid}:m),
         usedGoogleTokens:[...used,{key:proof,until:now+10*60_000}],
         sessions:addSession(state,raw,now,identity.email)}};
     });
     if(!accepted)return stop(res,403,'This account does not have catalog desk access.',signinPath);
     res.cookie(cookie,raw,{...opts,maxAge:3600000});return res.redirect(303,'/admin');
   }
   if(!exact(b,['username','password'])||!validUser(b.username)||!b.password||b.password.length>128)return stop(res,401,'Sign-in was not accepted.',signinPath);
   const expected=await reserve('attempts');
   if(expected.kind==='blocked')return cooldown(res,expected.retry);
   if(expected.kind==='denied')return stop(res,401,'Sign-in was not accepted.',signinPath);
   const ok=await matches(b.password,expected.verifier);if(!ok||b.username!==expected.user)return stop(res,401,'Sign-in was not accepted.',signinPath);
   const raw=token(),now=Date.now();
   const saved=await store.run(false,({state})=>{
     if(!state||state.user!==expected.user||state.verifier!==expected.verifier)return {value:false};
     const sessions=addSession(state,raw,now);
     return {state:{...state,sessions},value:true};
   });
   if(!saved)return stop(res,401,'Please sign in again.',signinPath);
   res.cookie(cookie,raw,{...opts,maxAge:3600000});return res.redirect(303,'/admin');
 }));
 app.get('/admin',asyncRoute(async(req,res)=>{
   const data=await store.run(true,({state,products})=>{const s=session(state,sessionKey(req));return {value:s?desk(s.csrf,state!.rotate,products,state!.user,req.query.saved==='1'?'Saved to the collection.':'',!s.memberEmail):null}});
   return data===null?robot(req,res):res.type('html').send(data);
 }));
 app.get('/admin/settings',asyncRoute(async(req,res)=>{
   const data=await store.run(false,({state})=>{
     const s=session(state,sessionKey(req));
     return {value:state&&s&&!s.memberEmail&&!state.rotate?adminSettings(s.csrf,state.members??[],req.query.result):null};
   });
   return data===null?stop(res,403,'Only the owner with updated credentials can manage administrators.'):res.type('html').send(data);
 }));
 app.get('/admin/analytics',asyncRoute(async(req,res)=>{
   const owner=await store.run(false,({state})=>{
     const s=session(state,sessionKey(req));
     return {value:!!state&&!!s&&!s.memberEmail&&!state.rotate};
   });
   if(!owner)return stop(res,403,'Only the owner with updated credentials can view analytics.');
   return res.type('html').send(await analyticsView(cfg));
 }));
 const changeGrant=(remove:boolean)=>asyncRoute(async(req,res)=>{
   const b=req.body,key=sessionKey(req);
   if(!exact(b,remove?['csrf','email','grant']:['csrf','email']))return stop(res,400,'Check the form fields.','/admin/settings');
   const email=normalizeEmail(b.email);
   if(!email)return stop(res,400,'Enter a valid email address.','/admin/settings');
   const result=await store.run(false,({state})=>{
     const s=session(state,key);
     if(!state||!s||s.memberEmail||state.rotate||!sameToken(s.csrf,b.csrf))return {value:'forbidden'};
     const members=state.members??[],existing=members.find(m=>m.email===email);
     if(remove){
       if(!existing||!sameToken(grantVersion(existing),b.grant))return {value:'stale'};
       return {value:'removed',state:{...state,members:members.filter(m=>m!==existing),sessions:state.sessions.filter(s=>s.memberEmail!==email)}};
     }
     if(existing)return {value:'exists'};
     if(members.length>=100)return {value:'full'};
     return {value:'added',state:{...state,members:[...members,{email,uid:null,addedAt:Date.now(),grantId:token()}]}};
   });
   if(result==='forbidden')return stop(res,403,'This action requires the owner and a current form.','/admin');
   if(result==='full')return stop(res,409,'The desk already has 100 email grants.','/admin/settings');
   if(result==='stale')return stop(res,409,'The grant changed. Reload Settings before removing access.','/admin/settings');
   return res.redirect(303,'/admin/settings?result='+result);
 });
 app.post('/admin/settings/admins',changeGrant(false));
 app.post('/admin/settings/admins/remove',changeGrant(true));
 // Route registration supplies the operation; URL casing and a trailing slash
 // cannot accidentally select the wrong validation or transaction behavior.
 const mutate=(op:'credentials'|'sign-out'|'price'|'products')=>asyncRoute(async(req,res)=>{
   const b=req.body,key=sessionKey(req),keys=op==='credentials'?['csrf','username','current','password']:op==='sign-out'?['csrf']:op==='price'?['csrf','id','price','previous']:['csrf','name','sku','price','template','stock'];
   if(op==='products'&&b&&typeof b==='object')for(const k of ['photo','fabric','origin'])if(Object.hasOwn(b,k))keys.push(k);
   if(!exact(b,keys))return stop(res,400,'Check the form fields.');
   const auth=await store.run(false,({state})=>{const s=session(state,key);return {value:s&&sameToken(s.csrf,b.csrf)&&(op!=='credentials'||!s.memberEmail)?{verifier:state!.verifier,rotate:state!.rotate}:null}});
   if(!auth)return stop(res,403,'This form expired. Reload the page.');
   let newVerifier='';
   if(op==='credentials'){
     if(!validUser(b.username)||!strong(b.password)||b.current===b.password||b.current.length>128)return stop(res,400,'Use a valid username and a different password of at least 14 characters.');
     const allowed=await reserve('rotationAttempts',state=>{
       const s=session(state,key);
       return !!s&&!s.memberEmail&&sameToken(s.csrf,b.csrf)&&state.verifier===auth.verifier;
     });
     if(allowed.kind==='blocked')return cooldown(res,allowed.retry,'/admin');
     if(allowed.kind==='denied')return stop(res,403,'This form expired. Reload the page.');
     if(!await matches(b.current,auth.verifier))return stop(res,403,'Current password was not accepted.');
     newVerifier=await hashPass(b.password);
   }
   const catalog=op==='price'||op==='products';
   if(catalog&&auth.rotate)return stop(res,403,'Change your temporary credentials first.');
   const outcome=await store.run<number>(catalog,({state,products})=>{
     const s=session(state,key);
     if(!state||!s||!sameToken(s.csrf,b.csrf)||state.verifier!==auth.verifier||(op==='credentials'&&s.memberEmail))return {value:403};
     if(op==='sign-out') return {value:204,state:{...state,sessions:state.sessions.filter(t=>t.key!==key)}};
     if(op==='credentials')return {value:204,state:{...state,user:b.username,verifier:newVerifier,rotate:false,sessions:[]}};
     if(state.rotate)return {value:403};
     const price=cents(b.price);if(!price)return {value:400};
     if(op==='price'){
       const p=products.find(p=>p.id===b.id);if(!p)return {value:404};
       if(cents(b.previous)!==Math.round(p.priceUsd*100))return {value:409};
       return {value:200,put:[{...p,priceUsd:price/100}]};
     }
     const template=INITIAL_CATALOG.find(p=>p.id===b.template),sku=b.sku.trim().toUpperCase(),name=b.name.trim();
     if(!template||!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(sku)||name.length<2||name.length>100||/[\u0000-\u001f\u007f]/.test(name)||!/^\d{1,4}$/.test(b.stock))return {value:400};
     const id='piece-'+sku.toLowerCase();if(products.length>=500||products.some(p=>p.id===id||p.sku.toUpperCase()===sku))return {value:409};
     const photo=(b.photo??'').trim(), fabric=(b.fabric??'').trim(), originName=(b.origin??'').trim();
     if((photo&&!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,89}\.(?:webp|png|jpe?g)$/i.test(photo)) ||
        [fabric,originName].some(v=>v.length===1||/[\u0000-\u001f\u007f]/.test(v)) || fabric.length>160||originName.length>120)return {value:400};
     const n=Number(b.stock);const p:Product={...template,id,sku,name,imageUrl:photo?'/assets/products/'+photo:template.imageUrl,fabric:fabric||template.fabric,origin:originName||template.origin,priceUsd:price/100,stockBySize:{XS:n,S:n,M:n,L:n,XL:n},sortOrder:Math.max(0,...products.map(p=>p.sortOrder))+1};
     // Template stock is synthetic and must never become live color inventory.
     delete p.stockByColorway;
     return {value:200,put:[p]};
   });
   if(outcome===204){res.clearCookie(cookie,opts);return res.redirect(303,signinPath)}
   if(outcome!==200)return stop(res,outcome,outcome===409?'This SKU already exists, the collection is full, or the price changed in another session. Reload before retrying.':'The request was not saved. Check the values and your session.');
   return res.redirect(303,'/admin?saved=1');
 });
 app.post('/admin/credentials',mutate('credentials'));
 app.post('/admin/sign-out',mutate('sign-out'));
 app.post('/admin/price',mutate('price'));
 app.post('/admin/products',mutate('products'));
 app.use(['/admin',signinPath],robot);
 app.use(['/admin',signinPath],(err:unknown,_req:Request,res:Response,_next:NextFunction)=>{res.status(503).type('text/plain').send('Studio temporarily unavailable.')});
}
