// Local development / self-hosted launcher. Vercel uses api/index.ts.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {createApp} from './src/server-app.ts';
import {apiNotFound,platformErrors} from './src/server/platform.ts';

const port=Number(process.env.PORT)||3000;
const production=process.env.NODE_ENV==='production';
async function main(){
  const app=createApp();
  // API typos must never serve index.html (or echo URL arguments).
  app.use('/api',apiNotFound);
  if(production){
    const dist=path.resolve('dist');
    if(!fs.existsSync(path.join(dist,'index.html')))throw Error('Missing dist/index.html. Run npm run build before starting.');
    app.use(express.static(dist,{dotfiles:'deny',index:'index.html'}));
    app.get('*',(_req,res)=>res.sendFile(path.join(dist,'index.html')));
  }else{
    const {createServer}=await import('vite');
    const vite=await createServer({server:{middlewareMode:true},appType:'spa'});
    app.use(vite.middlewares);
  }
  app.use(platformErrors);
  const host=production?(process.env.SORAIA_BIND_HOST||'127.0.0.1'):process.env.STUDIO_LOCAL==='1'?'127.0.0.1':'0.0.0.0';
  const server=app.listen(port,host,()=>console.info(JSON.stringify({event:'server_ready',port,mode:production?'production':'development'})));
  server.headersTimeout=15000;server.requestTimeout=60000;
}
main().catch(()=>{console.error(JSON.stringify({event:'server_start_failed',message:'Check runtime configuration and build output.'}));process.exitCode=1;});
