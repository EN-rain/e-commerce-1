import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import express from 'express';
import {mountPlatform,platformErrors,apiNotFound,type SafeRecord} from '../src/server/platform.ts';

async function fixture(options:NonNullable<Parameters<typeof mountPlatform>[1]>){
  const app=express();const server=createServer(app).listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
  const authority='127.0.0.1:'+(server.address() as AddressInfo).port;mountPlatform(app,{...options,origins:options.origins?.map(v=>v.replace('fixture.invalid',authority))});
  app.get('/api/health',(req,res)=>res.json({ok:true}));
  app.post('/api/checkout/start',express.json({limit:40}),(_req,res)=>res.json({ok:true}));
  app.post('/api/webhooks/stripe',express.raw({type:'application/json'}),(req,res)=>res.send(req.body));
  app.get('/api/failure',()=>{throw Error('fixture-private-diagnostic')});
  app.use('/api',apiNotFound);app.use(platformErrors);
  return {base:'http://127.0.0.1:'+(server.address() as AddressInfo).port,close:()=>{server.closeAllConnections();server.close()}};
}
test('production enforces TLS from trusted transport and only canonical origins',async t=>{
  const records:SafeRecord[]=[];
  const {base,close}=await fixture({production:true,vercel:false,proxy:'127.0.0.1',origins:['https://fixture.invalid'],log:r=>records.push(r)});
  t.after(close);
  assert.equal((await fetch(base+'/api/health')).status,400);
  const origin=base.replace('http:','https:');const headers={'X-Forwarded-Proto':'https',Origin:origin};
  const accepted=await fetch(base+'/api/health?example=secret',{headers});assert.equal(accepted.status,200);
  assert.equal(accepted.headers.get('Access-Control-Allow-Origin'),origin);assert.equal(accepted.headers.get('X-Powered-By'),null);
  for(const h of ['X-Request-Id','Strict-Transport-Security','Content-Security-Policy','X-Content-Type-Options','X-Frame-Options','Permissions-Policy'])assert.ok(accepted.headers.get(h),h);
  assert.equal((await fetch(base+'/api/health',{headers:{...headers,Origin:'https://other.test'}})).status,403);
  assert.equal((await fetch(base+'/api/health',{headers:{...headers,Origin:'null'}})).status,403);
  assert.equal((await fetch(base+'/api/health',{method:'OPTIONS',headers:{...headers,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization, content-type'}})).status,204);
  const bad=await fetch(base+'/api/failure?customer=fixture-secret',{headers});assert.equal(bad.status,500);assert.doesNotMatch(await bad.text(),/diagnostic|fixture-secret/);
  const missing=await fetch(base+'/api/missing?field=fixture-secret',{headers});assert.equal(missing.status,404);assert.doesNotMatch(await missing.text(),/fixture-secret/);
  assert.doesNotMatch(JSON.stringify(records),/fixture-secret|diagnostic|example=|shop\.test|127\.0\.0\.1/);
});
test('untrusted self-hosted forwarded protocol is ignored',async t=>{
  const {base,close}=await fixture({production:true,vercel:false,proxy:'',origins:[],log:()=>{}});t.after(close);
  assert.equal((await fetch(base+'/api/health',{headers:{'X-Forwarded-Proto':'https'}})).status,400);
});
test('checkout and signed-callback transport have independent budgets and preserve raw bytes',async t=>{
  let now=200000;
  const {base,close}=await fixture({production:false,vercel:false,origins:[],now:()=>now,budget:{checkout:1,callback:1}});t.after(close);
  const headers={'Content-Type':'application/json',Origin:base};
  const checkout=()=>fetch(base+'/api/checkout/start',{method:'POST',headers,body:'{}'});
  assert.equal((await checkout()).status,200);const limited=await checkout();assert.equal(limited.status,429);assert.equal(limited.headers.get('Retry-After'),'60');
  const bytes='{ "event" : "fixture" }';
  const event=await fetch(base+'/api/webhooks/stripe',{method:'POST',headers:{'Content-Type':'application/json'},body:bytes});assert.equal(event.status,200);assert.equal(await event.text(),bytes);
  now+=60001;assert.equal((await checkout()).status,200);
});
test('malformed configuration fails before serving',()=>{
  assert.throws(()=>mountPlatform(express(),{production:true,origins:['http://shop.test']}));
  assert.throws(()=>mountPlatform(express(),{proxy:'0.0.0.0/0'}));
  assert.throws(()=>mountPlatform(express(),{proxy:'true'}));
});
