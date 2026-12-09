import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import {defineConfig,loadEnv} from 'vite';
import {INITIAL_CATALOG} from './src/data/catalog.ts';

const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export default defineConfig(({command,mode}) => {
  const env = loadEnv(mode,process.cwd(),'VITE_PUBLIC_SITE_URL');
  const base = (process.env.VITE_PUBLIC_SITE_URL || env.VITE_PUBLIC_SITE_URL || '').trim();
  let origin = '';
  if(base) {
    const parsed=new URL(base);
    if(parsed.protocol!=='https:' || parsed.username || parsed.password || parsed.pathname!=='/' || parsed.search || parsed.hash)
      throw Error('VITE_PUBLIC_SITE_URL must be a public HTTPS origin.');
    origin=parsed.origin;
  }
  return {
    // Development static previews still live in public/. Production ships only the public allowlist below.
    publicDir: command==='build' ? false : 'public',
    plugins:[
      react(),tailwindcss(),
      {
        name:'storefront-public-assets-and-product-previews', apply:'build',
        generateBundle(){
          for(const name of ['favicon.svg','soraia-collection.jpg'])
            this.emitFile({type:'asset',fileName:name,source:fs.readFileSync(path.join('public',name))});
          // Catalog data contains fixed root-relative image paths; the dye renderer derives a sibling mask.
          for(const product of INITIAL_CATALOG) {
            const name=product.imageUrl.slice(1);
            if(!/^src\/assets\/images\/cutouts\/[a-z0-9_]+\.webp$/.test(name))throw Error('Unexpected catalog image path.');
            for(const file of [name,name.replace(/\.webp$/,'_mask.png')])
              this.emitFile({type:'asset',fileName:file,source:fs.readFileSync(file)});
          }
        },
        writeBundle(output) {
          const dist=path.resolve(output.dir || 'dist'), index=path.join(dist,'index.html');
          let html=fs.readFileSync(index,'utf8');
          const pathFor=(id:string)=>'/products/'+encodeURIComponent(id);
          const links=INITIAL_CATALOG.map(p=>'<li><a href="'+pathFor(p.id)+'">'+esc(p.name)+'</a></li>').join('');
          function preview(page:string,title:string,desc:string,description:string,pathname:string) {
            let content=page.replace(/<title>[^<]*<\/title>/,'<title>'+esc(title)+'</title>')
              .replace(/(<meta\s+name="description"\s+content=")[^"]*/,'$1'+esc(desc))
              .replace(/(<meta\s+property="og:title"\s+content=")[^"]*/,'$1'+esc(title))
              .replace(/(<meta\s+property="og:description"\s+content=")[^"]*/,'$1'+esc(desc))
              .replace('<div id="root"></div>','<div id="root">'+description+'</div>');
            if(origin)content=content.replace('content="/soraia-collection.jpg"','content="'+esc(origin)+'/soraia-collection.jpg"')
              .replace('</head>','<link rel="canonical" href="'+esc(origin+pathname)+'" /><meta property="og:url" content="'+esc(origin+pathname)+'" /></head>');
            return content;
          }
          for(const p of INITIAL_CATALOG){
            const dir=path.join(dist,'products',p.id);
            fs.mkdirSync(dir,{recursive:true});
            const description='<main><h1>'+esc(p.name)+'</h1><p>'+esc(p.fabric)+'</p><a href="/">Soraia showroom</a></main>';
            // Deliberately omit prices/availability from static metadata. Live catalog owns checkout truth.
            fs.writeFileSync(path.join(dir,'index.html'),preview(html,p.name+' | Soraia',p.fabric+'. '+p.fitNotes,description,pathFor(p.id)));
          }
          const collection='<main><h1>Soraia knitwear</h1><ul>'+links+'</ul></main>';
          fs.writeFileSync(index,preview(html,'Soraia | Knitwear and permanent basics','Explore Soraia’s knitwear and everyday basics. Find fabrics, measurements, and colorways in the digital showroom.',collection,'/'));
        },
      },
    ],
    resolve:{alias:{'@':path.resolve('.')}},
    server:{hmr:process.env.DISABLE_HMR!=='true',watch:process.env.DISABLE_HMR==='true'?null:{}},
  };
});
