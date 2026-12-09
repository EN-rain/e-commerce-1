"""Offline consent and notice UI smoke. Start a temporary local Vite server; never call vendors."""
import json, os, socket, subprocess, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    port=sock.getsockname()[1]
base=f'http://127.0.0.1:{port}'
env={**os.environ,'VITE_SORAIA_ANALYTICS':'1','DISABLE_HMR':'true'}
server=subprocess.Popen(['node','node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',str(port),'--strictPort'],cwd=root,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for _ in range(120):
        try:
            with urllib.request.urlopen(base,timeout=.4):break
        except OSError:time.sleep(.25)
    else:raise RuntimeError('Test server did not start')
    with sync_playwright() as pw:
        chrome=Path(os.environ.get('PROGRAMFILES',''))/'Google/Chrome/Application/chrome.exe'
        browser=pw.chromium.launch(headless=True,executable_path=str(chrome) if chrome.is_file() else None)
        ctx=browser.new_context(viewport={'width':390,'height':844},service_workers='block')
        events=[]
        def route(r):
            u=r.request.url
            if not u.startswith(base+'/'):return r.abort()
            if u.endswith('/api/metrics/event'):
                assert r.request.method=='POST'
                assert 'cookie' not in r.request.headers and 'referer' not in r.request.headers
                events.append(json.loads(r.request.post_data))
                return r.fulfill(status=204)
            if '/api/' in u:
                data={'source':'local'} if '/catalog/mode' in u else {}
                return r.fulfill(status=200,content_type='application/json',body=json.dumps(data))
            return r.continue_()
        ctx.route('**/*',route)
        p=ctx.new_page()
        p.goto(base+'/privacy-policy')
        expect(p.get_by_role('heading',name='Privacy policy',exact=True)).to_be_visible()
        p.get_by_role('button',name='Decline analytics').click()
        p.get_by_role('link',name='Cookie policy',exact=True).click()
        expect(p.get_by_role('heading',name='Cookie policy',exact=True)).to_be_visible()
        p.get_by_role('button',name='Cookie settings').first.click()
        p.get_by_role('button',name='Allow analytics').click()
        assert events==[]
        p.goto(base+'/')
        p.wait_for_function("document.querySelector('footer a[href=\"/privacy-policy\"]')")
        p.wait_for_timeout(200)
        assert events==[{'event':'showroom_view'}],events
        p.goto(base+'/cookie-policy')
        p.get_by_role('button',name='Cookie settings').first.click()
        p.get_by_role('button',name='Decline analytics').click()
        p.goto(base+'/')
        p.wait_for_function("document.querySelector('footer a[href=\"/cookie-policy\"]')")
        p.wait_for_timeout(100)
        assert len(events)==1,events
        p.goto(base+'/cookie-policy')
        assert p.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
        ctx.close()
        browser.close()
        print('PASS mobile notices, footer links, no events before opt-in, no policy events, opt-in showroom count, withdrawal and no referrer/cookies.')
finally:
    server.terminate()
    server.wait(timeout=20)
