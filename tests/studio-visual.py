"""Optional isolated visual QA. Requires Python Playwright, Chromium or Google Chrome, Node + tsx."""
import os
import secrets
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
fixture = """import express from 'express'; import {mountStudio} from './studio/routes.ts'; import {localStore} from './studio/store.ts';
const app=express(); const s=app.listen(0,'127.0.0.1',()=>{const origin='http://127.0.0.1:'+s.address().port;
mountStudio(app,{origin,local:true,store:localStore(':memory:')});
app.use(express.static('dist'));app.get('/_/staff/google',(_req,res)=>res.sendFile('index.html',{root:'dist'}));
console.log(origin)});"""
server = subprocess.Popen(['node','--import','tsx','--input-type=module','-e',fixture], cwd=root,
                          stdout=subprocess.PIPE,text=True)
try:
    base = server.stdout.readline().strip()
    assert base.startswith('http://127.0.0.1:')
    with sync_playwright() as pw:
        chrome = Path(os.environ.get('PROGRAMFILES',''))/'Google/Chrome/Application/chrome.exe'
        browser = pw.chromium.launch(headless=True, executable_path=str(chrome) if chrome.is_file() else None)
        p=browser.new_page(viewport={'width':1280,'height':860})
        p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base+'/') else r.abort())
        p.goto(base+'/_/staff/sign-in')
        def login(user,password):
            p.get_by_label('Username').fill(user)
            p.get_by_label('Password',exact=True).fill(password)
            p.get_by_role('button',name='Sign in').click()
        login('admin','admin')
        p.get_by_text('Choose your credentials').wait_for()
        password=secrets.token_urlsafe(24)
        p.get_by_label('Username').fill('visualqa')
        p.get_by_label('Current password').fill('admin')
        p.get_by_label('New password').fill(password)
        p.get_by_role('button',name='Save credentials and sign out').click()
        login('visualqa',password)
        p.get_by_role('heading',name='Product prices').wait_for()
        p.get_by_role('link',name='Settings',exact=True).click()
        p.get_by_label('Admin email').fill('Desk.QA@example.test')
        p.get_by_role('button',name='Add admin',exact=True).click()
        p.get_by_role('status').get_by_text('Admin added.',exact=False).wait_for()
        assert p.get_by_text('desk.qa@example.test',exact=True).is_visible()
        p.get_by_text('Remove access',exact=True).click()
        p.get_by_role('button',name='Remove desk.qa@example.test').click()
        p.get_by_text('No email-based admins yet.').wait_for()
        p.get_by_role('link',name='Back to catalog desk').click()
        folder=Path(tempfile.mkdtemp(prefix='soraia-visual-'))
        p.screenshot(path=folder/'desktop.png')
        p.get_by_label('Product name').fill('Studio sample')
        p.get_by_label('Unique SKU').fill('QA-SAMPLE')
        p.get_by_label('Price (USD)',exact=True).last.fill('29.95')
        p.get_by_role('button',name='Add product').click()
        p.get_by_text('Saved to the collection.').wait_for()
        assert p.get_by_text('Studio sample',exact=True).is_visible()
        p.set_viewport_size({'width':390,'height':844})
        assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
        p.screenshot(path=folder/'mobile.png')
        if (root/'dist'/'index.html').is_file():
            p.goto(base+'/_/staff/sign-in')
            p.get_by_role('link',name='Sign in with Google').click()
            p.get_by_role('button',name='Continue with Google').wait_for()
        print('Browser QA passed; screenshots:',folder)
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=15)
