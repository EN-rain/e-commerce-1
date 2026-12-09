import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import {CONSENT_KEY,CONSENT_LIFETIME,collect,consent,remember} from '../src/privacy/consent.ts';
import {mountMetrics,sqliteCounters,today} from '../studio/analytics.ts';
import type {Settings} from '../studio/routes.ts';

test('consent gates every event and sends only a fixed label',()=>{
  const entries=new Map<string,string>(), requests:unknown[][]=[];
  const host:any={navigator:{},location:{pathname:'/',search:'',hash:''},localStorage:{getItem:(k:string)=>entries.get(k),setItem:(k:string,v:string)=>entries.set(k,v),removeItem:(k:string)=>entries.delete(k)},fetch:async(...args:unknown[])=>{requests.push(args)}};
  collect('showroom_view',true,host);assert.equal(requests.length,0);
  remember('decline',host);collect('item_added',true,host);assert.equal(requests.length,0);
  remember('allow',host);collect('item_added',false,host);assert.equal(requests.length,0);
  collect('item_added',true,host);assert.equal(requests.length,1);
  const [url,opts]=requests[0] as [string,RequestInit];assert.equal(url,'/api/metrics/event');assert.equal(opts.credentials,'omit');assert.equal(opts.referrerPolicy,'no-referrer');assert.deepEqual(JSON.parse(String(opts.body)),{event:'item_added'});
  for(const [key,value] of [['search','?checkout=abc'],['hash','#private'],['pathname','/admin']]){const prev=host.location[key];host.location[key]=value;collect('item_added',true,host);host.location[key]=prev;}
  host.navigator.globalPrivacyControl=true;collect('item_added',true,host);delete host.navigator.globalPrivacyControl;
  host.navigator.doNotTrack='1';collect('item_added',true,host);delete host.navigator.doNotTrack;
  assert.equal(requests.length,1);
  remember('allow',host,1e6);assert.equal(consent(host,1e6+CONSENT_LIFETIME),null);assert.equal(entries.has(CONSENT_KEY),false);
  remember('allow',host);host.localStorage.setItem=()=>{throw Error('blocked')};assert.equal(remember('decline',host),false);collect('item_added',true,host);assert.equal(requests.length,1);
});
test('daily counters are atomic, bounded and independent of shopper identity',async()=>{
  const counters=sqliteCounters(':memory:'),day=today();await Promise.all(Array.from({length:60},()=>counters.increment('item_added',day)));
  await counters.increment('garment_inspection',day);assert.deepEqual((await counters.recent(day))[0],{day,showroom_view:0,garment_inspection:1,item_added:60});
  await counters.increment('showroom_view',day+30);await counters.increment('item_added',day);assert.deepEqual(await counters.recent(day+30),[{day:day+30,showroom_view:1,garment_inspection:0,item_added:0}]);
});
test('same-origin opt-in intake rejects extra payload and observes its request budget',async()=>{
  const app=express(),store=sqliteCounters(':memory:'),server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const origin='http://127.0.0.1:'+((server.address() as any).port);
    let tick=0;mountMetrics(app,{origin} as Settings,()=>store,()=>tick);
    const send=(body:object,headers:Record<string,string>={},url='')=>fetch(origin+'/api/metrics/event'+url,{method:'POST',headers:{origin,'content-type':'application/json','x-soraia-consent':'allow-v1',...headers},body:JSON.stringify(body)});
    assert.equal((await send({event:'showroom_view'})).status,204);
    for(const headers of [{'x-soraia-consent':'no'}, {origin:'https://elsewhere.invalid'}, {'sec-gpc':'1'}, {dnt:'1'}] as Record<string,string>[]) assert.equal((await send({event:'item_added'},headers)).status,403);
    assert.equal((await send({event:'item_added',email:'nobody@example.test'})).status,400);
    assert.equal((await send({event:'invalid'})).status,400);
    assert.equal((await send({event:'item_added'},{},'?anything')).status,403);
    assert.deepEqual(await store.recent(0),[{day:0,showroom_view:1,garment_inspection:0,item_added:0}]);
    // Exercise the route limit with requests that carry no valid event and write no counter.
    for(let i=3;i<600;i++) assert.equal((await send({})).status,400);
    const blocked=await send({event:'item_added'});assert.equal(blocked.status,429);assert.equal(blocked.headers.get('retry-after'),'60');
    tick+=60000;assert.equal((await send({event:'item_added'})).status,204);
  }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
