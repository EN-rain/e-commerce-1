"""Exercise public routes and reload-safe bag; loopback Vite plus an offline sample catalog."""
import os, re, socket, subprocess, time, json, urllib.request, tempfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
ROOT=Path(__file__).resolve().parents[1]
products=json.loads(subprocess.check_output(['node','--import','tsx','--input-type=module','-e',"import {INITIAL_CATALOG} from './src/data/catalog.ts'; console.log(JSON.stringify(INITIAL_CATALOG));"],cwd=ROOT,encoding='utf-8'))
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
base=f'http://127.0.0.1:{port}'
fixture="""import {createServer} from 'vite';const server=await createServer({cacheDir:process.env.FIXTURE_CACHE,server:{port:Number(process.env.FIXTURE_PORT),host:'127.0.0.1',strictPort:true,hmr:false}});await server.listen()"""
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as cache:
    env={**os.environ,'FIXTURE_CACHE':cache,'FIXTURE_PORT':str(port),'DISABLE_HMR':'true'}
    server=subprocess.Popen(['node','--input-type=module','-e',fixture],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for _ in range(120):
            try:
                with urllib.request.urlopen(base,timeout=.4):break
            except OSError:time.sleep(.25)
        else:raise RuntimeError('test server failed to start')
        with sync_playwright() as pw:
            chrome=Path(os.environ.get('PROGRAMFILES',''))/'Google/Chrome/Application/chrome.exe'
            browser=pw.chromium.launch(headless=True,executable_path=str(chrome) if chrome.is_file() else None)
            ctx=browser.new_context(viewport={'width':1100,'height':850},service_workers='block')
            def offline(r):
                u=r.request.url
                if not u.startswith(base+'/'):return r.abort()
                if '/api/' in u:
                    data={'products':products} if '/catalog/products' in u else {'source':'local'} if '/catalog/mode' in u else {}
                    return r.fulfill(status=200,content_type='application/json',body=json.dumps(data))
                return r.continue_()
            ctx.route('**/*',offline);page=ctx.new_page()
            for route,title in [('/terms','Terms of sale'),('/shipping-and-returns','Shipping and returns'),('/contact','Contact Soraia')]:
                page.goto(base+route);expect(page.get_by_role('heading',name=title,exact=True)).to_be_visible()
                expect(page.get_by_role('note')).to_contain_text('preview')
            p=products[0];url=base+'/products/'+p['id']
            page.goto(url);expect(page).to_have_title(p['name']+' | Soraia')
            add=page.get_by_role('button',name=re.compile('^Add to bag'))
            expect(add).to_be_visible(timeout=20000)
            # Product prices and inventory must come from the current catalog.
            add.click()
            page.wait_for_function("JSON.parse(localStorage.getItem('soraia.bag.v1')||'{}').items?.length===1")
            raw=page.evaluate("JSON.parse(localStorage.getItem('soraia.bag.v1'))")
            assert set(raw['items'][0])=={'productId','size','colorwayId','quantity'}
            page.reload();expect(page).to_have_title(p['name']+' | Soraia');expect(page.locator('#navbar-bag-button')).to_contain_text('1')
            link=page.locator('#collection-grid a').nth(1);next_url=base+link.get_attribute('href');link.click()
            expect(page).to_have_url(next_url);page.go_back();expect(page).to_have_url(url);expect(page).to_have_title(p['name']+' | Soraia')
            page.goto(base+'/products/nonexistent-fixture');expect(page.get_by_role('heading',name='Garment unavailable')).to_be_visible()
            ctx.close();browser.close()
            print('PASS legal/contact routes, dynamic garment URLs, browser back, unknown garment, compact bag persistence and reload.')
    finally:
        server.terminate();server.wait(timeout=20)
