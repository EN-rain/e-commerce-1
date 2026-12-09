// Build first. All HTTP requests go only to a short-lived local process, not
// a provider; the child receives no developer credentials or checkout settings.
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const portProbe=createServer().listen(0,'127.0.0.1');await once(portProbe,'listening');
const port=portProbe.address().port;await new Promise(r=>portProbe.close(r));
const base='http://127.0.0.1:'+port,origin=base.replace('http:','https:');
const env={PORT:String(port),SORAIA_PUBLIC_ORIGIN:origin,SORAIA_TRUSTED_PROXIES:'127.0.0.1',DOTENV_CONFIG_PATH:process.platform==='win32'?'NUL':'/dev/null'};
for(const k of ['PATH','SystemRoot','TEMP','TMP','HOME','USERPROFILE'])if(process.env[k])env[k]=process.env[k];
const start=JSON.parse(readFileSync('package.json','utf8')).scripts.start;
assert.equal(start,'node scripts/start-production.mjs');
const child=spawn(process.execPath,start.split(' ').slice(1),{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
const stopped=once(child,'exit');let logs='';child.stdout.on('data',b=>logs+=b);child.stderr.on('data',b=>logs+=b);
const h={'X-Forwarded-Proto':'https',Origin:origin};
try{
 for(let i=0;i<450&&!logs.includes('server_ready')&&child.exitCode===null;i++)await delay(100);
 assert.ok(logs.includes('server_ready'),'Production launcher did not start: '+logs.slice(-2800));
 assert.equal((await fetch(base+'/api/health')).status,400);
 const health=await fetch(base+'/api/health',{headers:h});assert.equal(health.status,200);assert.equal((await health.json()).ok,true);
 const home=await fetch(base,{headers:h});assert.equal(home.status,200);assert.match(await home.text(),/<div id="root"/);assert.ok(home.headers.get('Content-Security-Policy'));
 const missing=await fetch(base+'/api/missing?value=do-not-log',{headers:h});assert.equal(missing.status,404);assert.doesNotMatch(await missing.text(),/do-not-log/);
 assert.doesNotMatch(logs,/do-not-log/);
 console.log('PASS: production launcher, TLS boundary, static app, JSON health and private JSON 404 on '+process.version);
}finally{if(child.exitCode===null)child.kill();await stopped;}
