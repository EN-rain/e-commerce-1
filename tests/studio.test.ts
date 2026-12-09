import test from 'node:test';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import {localStore} from '../studio/store.ts';
import {ROBOTS,settingsFromEnv,type Settings} from '../studio/routes.ts';
import {createApp} from '../src/server-app.ts';
import {cents} from '../studio/security.ts';
import {normalizeEmail,staffIdentity,type VerifiedClaims} from '../studio/identity.ts';
import {STAFF_SIGN_IN,STAFF_GOOGLE} from '../studio/paths.ts';

test('catalog grants only bind normalized addresses to verified, fresh Google identities',()=>{
 const claims:VerifiedClaims={uid:'person-a',email:'  Artist+Desk@Example.COM ',email_verified:true,auth_time:100,
   firebase:{sign_in_provider:'google.com'}};
 assert.deepEqual(staffIdentity(claims,100000),{uid:'person-a',email:'artist+desk@example.com'});
 for(const rejected of [{email_verified:false},{email:'not-an-address'},{auth_time:-500},{auth_time:Infinity},
   {firebase:{sign_in_provider:'password'}},{firebase:{sign_in_provider:'google.com',tenant:'other'}}]){
   assert.equal(staffIdentity({...claims,...rejected},100000),null);
 }
 for(const input of ['a@','a@@example.com','a@.example.com','a@a-.com','a b@example.com','a..b@example.com','x\nfoo@example.com',null])assert.equal(normalizeEmail(input),null);
});

test('owner settings grant and revoke catalog access without sharing the owner login',async t=>{
 const db=join(mkdtempSync(join(tmpdir(),'soraia-member-')),'fixture.sqlite');
 const store=localStore(db),email='member@example.test';
 const claims:VerifiedClaims={uid:'member-uid',email,email_verified:true,auth_time:Math.floor(Date.now()/1000),firebase:{sign_in_provider:'google.com'}};
 const ids:Record<string,VerifiedClaims>={member:claims,other:{...claims,email:'other@example.test'},unverified:{...claims,email_verified:false},recreated:{...claims,uid:'another-uid'}};
 let enterVerification!:()=>void,finishVerification!:()=>void;
 const entered=new Promise<void>(resolve=>{enterVerification=resolve});
 const finished=new Promise<void>(resolve=>{finishVerification=resolve});
 const server=createServer().listen(0,'127.0.0.1');
 await new Promise<void>(r=>server.once('listening',r));t.after(()=>{server.closeAllConnections();server.close()});
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 const config:Settings={origin:base,local:true,store,verifyIdentity:async token=>{
   if(token==='service-unavailable')throw Error('Simulated identity service outage');
   if(token==='delayed'){
     enterVerification();await finished;return claims;
   }
   return Object.hasOwn(ids,token)?ids[token]:null;
 }};
 const apps=[createApp(config),createApp({...config,store:localStore(db)})];
 let instance=0;
 server.on('request',(req,res)=>apps[instance++%apps.length](req,res));
 const post=(path:string,body:Record<string,string>,cookie='',origin=base)=>fetch(base+path,{method:'POST',redirect:'manual',headers:{Origin:origin,Cookie:cookie},body:new URLSearchParams(body)});
 const get=async(path:string,cookie='')=>(await fetch(base+path,{headers:{Cookie:cookie}})).text();
 const cookie=(r:Response)=>{assert.equal(r.status,303);return r.headers.get('set-cookie')!.split(';')[0]};
 const csrf=(html:string)=>{const match=html.match(/name="csrf" value="([a-f0-9]+)"/);assert.ok(match);return match[1]};
 const grantVersion=(html:string)=>{const m=html.match(/name="grant" value="([a-f0-9]{64})"/);assert.ok(m);return m[1]};
 const grant='/admin/settings/admins';
 assert.equal(await get('/admin/settings'),ROBOTS);
 assert.equal(await get('/admin/analytics'),ROBOTS);
 assert.equal(await(await post(grant,{csrf:'bad',email})).text(),ROBOTS);
 assert.match(await get('/_/staff/sign-in'),/href="\/_\/staff\/google"/);
 const boot=cookie(await post('/_/staff/sign-in',{username:'admin',password:'admin'}));
 assert.equal((await fetch(base+'/admin/analytics',{headers:{cookie:boot}})).status,403);
 assert.equal((await post(grant,{csrf:csrf(await get('/admin',boot)),email},boot)).status,403);
 const password=randomBytes(20).toString('hex');
 await post('/admin/credentials',{csrf:csrf(await get('/admin',boot)),username:'owner',current:'admin',password},boot);
 const owner=cookie(await post('/_/staff/sign-in',{username:'owner',password}));
 assert.match(await get('/admin',owner),/href="\/admin\/settings"/);
 assert.match(await get('/admin/analytics',owner),/Analytics/i);
 const ownerCsrf=csrf(await get('/admin/settings',owner));
 const add=(address:string)=>post(grant,{csrf:ownerCsrf,email:address},owner);
 assert.equal((await add('not an email')).status,400);
 assert.equal((await post(grant,{csrf:'bad',email},owner)).status,403);
 assert.equal((await post(grant,{csrf:ownerCsrf,email},owner,'https://other.example')).status,403);
 const duplicates=await Promise.all([add('  MEMBER@Example.Test '),add(email)]);
 assert.deepEqual(duplicates.map(r=>r.headers.get('location')).sort(),['/admin/settings?result=added','/admin/settings?result=exists']);
 const initialSettings=await get('/admin/settings',owner),version=grantVersion(initialSettings);
 assert.match(initialSettings,/Awaiting first sign-in/);
 const memberLogin=(googleToken:string)=>post('/_/staff/sign-in',{googleToken});
 const offline=await memberLogin('service-unavailable');assert.equal(offline.status,503);assert.equal(offline.headers.get('set-cookie'),null);
 assert.match(await get('/admin/settings',owner),/Awaiting first sign-in/);
 assert.equal((await memberLogin('unknown')).status,401);
 assert.equal((await memberLogin('unverified')).status,401);
 assert.equal((await memberLogin('other')).status,403);
 const exchanges=await Promise.all([memberLogin('member'),memberLogin('member')]);
 assert.deepEqual(exchanges.map(r=>r.status).sort(),[303,403]);
 const member=cookie(exchanges.find(r=>r.status===303)!),desk=await get('/admin',member),memberCsrf=csrf(desk);
 assert.match(desk,/Product prices/);assert.doesNotMatch(desk,/\/admin\/(credentials|settings)/);
 assert.equal((await memberLogin('recreated')).status,403);
 assert.equal((await fetch(base+'/admin/settings',{headers:{cookie:member}})).status,403);
 assert.equal((await fetch(base+'/admin/analytics',{headers:{cookie:member}})).status,403);
 assert.equal((await post(grant,{csrf:memberCsrf,email:'third@example.test'},member)).status,403);
 assert.equal((await post(grant+'/remove',{csrf:memberCsrf,email,grant:version},member)).status,403);
 assert.equal((await post('/admin/credentials',{csrf:memberCsrf,username:'changed',current:password,password:password+'a'},member)).status,403);
 assert.equal((await post('/admin/price',{csrf:memberCsrf,id:'merino-ribbed-crew',previous:'185.00',price:'50.00'},member)).status,303);
 const persisted=await localStore(db).run(false,({state})=>({value:state?.members??[]}));
 assert.equal(persisted.length,1);assert.equal(persisted[0].uid,'member-uid');
 const remove=(grantId:string)=>post(grant+'/remove',{csrf:ownerCsrf,email,grant:grantId},owner);
 const inFlight=memberLogin('delayed');
 await entered;
 try{assert.equal((await remove(version)).headers.get('location'),'/admin/settings?result=removed')}
 finally{finishVerification()}
 assert.equal((await inFlight).status,403,'cannot create a session after pending verification if access was removed');
 assert.equal(await get('/admin',member),ROBOTS);assert.equal((await memberLogin('member')).status,403);
 assert.match(await get('/admin/settings',owner),/No email-based admins yet/);
 await add(email);
 const nextVersion=grantVersion(await get('/admin/settings',owner));
 assert.notEqual(nextVersion,version);assert.equal((await remove(version)).status,409);
 assert.equal((await memberLogin('member')).status,403,'used proof stays spent even after re-grant');
 // Exercise the remaining slots and rejected requests concurrently across both apps.
 const spent=(await store.run(false,({state})=>({value:state?.googleAttempts?.length??0})));
 const spam=await Promise.all(Array.from({length:35-spent},()=>memberLogin('unknown')));
 assert.equal(spam.filter(r=>r.status===401).length,30-spent);
 assert.equal(spam.filter(r=>r.status===429&&Number(r.headers.get('retry-after'))>0).length,5);
 assert.equal((await post(STAFF_SIGN_IN,{username:'owner',password})).status,303,'Google throttle does not block password owner');
 const used=await store.run(false,({state})=>({value:state?.rotationAttempts?.length??0}));
 const checks=await Promise.all(Array.from({length:12},()=>post('/admin/credentials',{
   csrf:ownerCsrf,username:'owner',current:'wrong',password:password+'a',
 },owner)));
 assert.equal(checks.filter(r=>r.status===403).length,10-used);
 assert.equal(checks.filter(r=>r.status===429&&Number(r.headers.get('retry-after'))>0).length,2+used);
});
test('exact minor units and required production setup',()=>{
 for(const v of ['-1','0','10.999','1e2','10000.01',12,null])assert.equal(cents(v),0);
 assert.equal(cents('0.01'),1);assert.equal(cents('10000.00'),1000000);
 const env={...process.env};try{
   process.env.NODE_ENV='production';process.env.STUDIO_LOCAL='1';delete process.env.STUDIO_ORIGIN;
   assert.equal(settingsFromEnv(),undefined);
   process.env.STUDIO_ORIGIN='https://studio.example';process.env.STUDIO_INITIAL_USER='admin';process.env.STUDIO_INITIAL_PASSWORD='admin';
   assert.throws(settingsFromEnv);
   delete process.env.STUDIO_INITIAL_USER;delete process.env.STUDIO_INITIAL_PASSWORD;process.env.VERCEL='1';
   const hosted=settingsFromEnv();
   assert.equal(hosted?.local,false);assert.equal(hosted?.store.kind,'firestore');
 }finally {for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env)}
});
test('isolated admin HTTP lifecycle, catalog persistence and authoritative quote',async t=>{
 const file=join(mkdtempSync(join(tmpdir(),'soraia-qa-')),'fixture.sqlite');
 const config:Settings={local:true,store:localStore(file),origin:'http://127.0.0.1'};
 const server=createServer().listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));t.after(()=>{server.closeAllConnections();server.close()});
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;config.origin=base;
 const apps=[createApp(config),createApp({...config,store:localStore(file)})];
 let instance=0;
 server.on('request',(req,res)=>apps[instance++%apps.length](req,res));
 const req=(path:string,opt:RequestInit={})=>fetch(base+path,{redirect:'manual',...opt});
 const post=(path:string,data:Record<string,string>,cookie='',origin=config.origin)=>req(path,{method:'POST',headers:{Cookie:cookie,Origin:origin},body:new URLSearchParams(data)});
 const nativeFetch=globalThis.fetch;
 globalThis.fetch=((url:any,init:any)=>String(url).startsWith(base)?nativeFetch(url,init):Promise.reject(Error('external requests disabled in QA'))) as typeof fetch;
 t.after(()=>{globalThis.fetch=nativeFetch});
 assert.equal(await(await req('/robots.txt')).text(),ROBOTS);
 assert.equal((await req('/staff/sign-in')).status,404);
 assert.equal((await post('/staff/sign-in',{username:'admin',password:'admin'})).status,404);
 assert.equal((await req('/staff/google')).status,404);
 assert.equal((await req(STAFF_GOOGLE,{method:'POST'})).status,405);
 assert.equal(await(await req(STAFF_SIGN_IN,{headers:{'X-Forwarded-For':'203.0.113.4'}})).text(),ROBOTS);
 for(const path of ['/admin','/admin/child','/admin/price']){
   const r=await req(path,{method:path.endsWith('price')?'POST':'GET'});assert.match(r.headers.get('content-type')!,/text\/plain/);assert.equal(await r.text(),ROBOTS);
 }
 const login=async(user:string,password:string)=>{const r=await post('/_/staff/sign-in',{username:user,password});assert.equal(r.status,303);const set=r.headers.get('set-cookie')!;assert.match(set,/HttpOnly/);assert.match(set,/SameSite=Strict/);return set.split(';')[0]};
 const csrf=async(cookie:string)=>{const body=await(await req('/admin',{headers:{cookie}})).text();const m=body.match(/name="csrf" value="([a-f0-9]+)"/);assert.ok(m);return m[1]};
 const boot=await login('admin','admin'),other=await login('admin','admin'),c=await csrf(boot);
 const first={id:'merino-ribbed-crew',previous:'185.00',price:'42.05',csrf:c};
 assert.equal((await post('/admin/price',first,boot)).status,403);
 const pass=randomBytes(24).toString('hex'),cred={csrf:c,username:'curator',current:'admin',password:pass};
 assert.equal((await post('/admin/credentials',{...cred,current:'wrong'},boot)).status,403);
 const rotate=await Promise.all([post('/admin/credentials',cred,boot),post('/admin/credentials',cred,boot)]);
 assert.equal(rotate.filter(r=>r.status===303).length,1);
 assert.ok([200,403].includes(rotate.find(r=>r.status!==303)!.status));
 assert.equal(await(await req('/admin',{headers:{cookie:other}})).text(),ROBOTS);
 assert.equal((await post('/_/staff/sign-in',{username:'admin',password:'admin'})).status,401);
 const cookie=await login('curator',pass),xsrf=await csrf(cookie);
 const add={csrf:xsrf,template:first.id,price:'29.95',stock:'8',name:'Field Crew',sku:'QA-CREW',photo:'field-crew.webp',fabric:'Cotton',origin:'Philippines'};
 assert.equal((await post('/admin/products',{...add,csrf:'invalid'},cookie)).status,403);
 assert.equal((await post('/admin/products',add,cookie,'https://wrong.example')).status,403);
 assert.equal((await post('/admin/products',{...add,photo:'not a filename'},cookie)).status,400);
 assert.equal((await post('/admin/products',{...add,price:'-4'},cookie)).status,400);
 assert.equal((await post('/admin/products',{...add,unexpected:'x'},cookie)).status,400);
 const submitTwice=async(path:string,data:Record<string,string>)=>assert.deepEqual(
   (await Promise.all([post(path,data,cookie),post(path,data,cookie)])).map(r=>r.status).sort(),[303,409]);
 await submitTwice('/admin/products',add);
 assert.equal((await post('/admin/products/',add,cookie)).status,409);
 assert.equal((await post('/admin/PRICE/',{...first,csrf:xsrf,price:'-1'},cookie)).status,400);
 await submitTwice('/admin/price',{...first,csrf:xsrf});
 const products=(await(await req('/api/catalog/products')).json()).products;
 assert.equal(products.find((x:any)=>x.id===first.id).priceUsd,42.05);
 assert.equal(products.find((x:any)=>x.sku===add.sku).priceUsd,29.95);
 const again=localStore(file);assert.equal((await again.catalog()).find(p=>p.sku===add.sku)?.name,add.name);
 const quote=await req('/api/shipping/rates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({countryCode:'US',currency:'USD',items:[{productId:'piece-qa-crew',size:'M',quantity:2},{productId:first.id,size:'S',quantity:1}]})});
 const stale=await req('/api/shipping/rates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({items:[{productId:first.id,size:'M',quantity:1,expectedPriceCents:99}]})});assert.equal(stale.status,400);
 assert.equal(quote.status,200);assert.equal((await quote.json()).subtotalLocal,101.95);
 assert.equal((await post('/admin/sign-out',{csrf:xsrf},cookie)).status,303);
 assert.equal(await(await req('/admin',{headers:{cookie}})).text(),ROBOTS);
 const spent=await config.store.run(false,({state})=>({value:state!.attempts.length}));
 assert.equal(spent,4,'successful logins and credential changes do not clear reservations');
 const batch=await Promise.all(Array.from({length:12},()=>post(STAFF_SIGN_IN,{username:'curator',password:'wrong'})));
 assert.equal(batch.filter(r=>r.status===401).length,10-spent);
 assert.equal(batch.filter(r=>r.status===429&&Number(r.headers.get('retry-after'))>0).length,12-10+spent);
 await config.store.run(false,({state})=>({value:null,state:{...state!,attempts:state!.attempts.map(t=>t-11*60_000)}}));
 assert.equal((await post(STAFF_SIGN_IN,{username:'curator',password:pass})).status,303);
});
