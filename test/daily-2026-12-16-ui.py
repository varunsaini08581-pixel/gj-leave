# Daily run 16 Dec 2026 (Playwright, 320 / 390 px): the board on a closed day and on a roster Sunday off, month changes that
# answer at once (demo server slowed to 1.2 s), and opening the app again with the files kept on the phone (tools/perf/serve.js).
import asyncio, hashlib, json, os, re, shutil, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.async_api import async_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DOCS = os.path.join(ROOT, sys.argv[1] if len(sys.argv) > 1 else 'docs')
SLOW = "()=>{var o=GJMock.handle;GJMock.handle=function(b){var r=o(b);return new Promise(function(ok){setTimeout(function(){ok(r)},1200)})}}"
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
async def signin(b, port, who, width, clock, errs, setup=None):
    page = await (await b.new_context(viewport={'width': width, 'height': 760})).new_page()
    page.on('pageerror', lambda e: errs.append(str(e))); page.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    await page.clock.install(time=clock)
    await page.goto(f'http://127.0.0.1:{port}/?demo=1'); await page.wait_for_selector('#pin')
    if setup: await page.evaluate(setup)
    await page.select_option('#who', who); await page.fill('#pin', '1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(400)
    await page.evaluate('GJMock.approveDevices()')
    if await page.locator('button:has-text("Sign in")').count(): await page.click('button:has-text("Sign in")')
    await page.wait_for_selector('text=Hello,'); await page.wait_for_selector('.board-sum'); await page.wait_for_timeout(800)
    return page
async def one(p, port, width):
    b = await p.chromium.launch(); errs = []; res = {'turn': {}}
    page = await signin(b, port, 'aakash', width, '2026-12-16T12:00:00+05:30', errs, "GJMock.data.Settings.push({key:'closedDays',value:JSON.stringify(['2026-12-16'])})")
    res['closed'] = {'chips': await page.evaluate("[...new Set([...document.querySelectorAll('#app .item .chip')].map(x=>x.textContent))]"), 'late': await page.inner_text('.board-sum .bad b')}
    page = await signin(b, port, 'aakash', width, '2026-12-20T13:00:00+05:30', errs,
        "GJMock.data.Punches.push({id:'t1',personId:'manish',date:'2026-12-20',kind:'in',at:Date.parse('2026-12-20T12:00:00+05:30'),flag:'off-day'})")
    row = page.locator('#app li', has_text='Manish').first
    res['roster'] = {'chip': await row.locator('.chip').inner_text(), 'text': await row.inner_text()}
    page = await signin(b, port, 'varun', width, '2026-12-16T12:00:00+05:30', errs)
    await page.evaluate(SLOW)
    for name in ['Calendar', 'Month report', 'Violations: remove or put back']:
        await page.click('#tabs >> text=More'); await page.click(f'.menu-item:has-text("{name}")')
        ready = "()=>{var a=document.querySelector('#app');return !a.querySelector('.loading-page')&&!a.classList.contains('stale')&&!!a.querySelector('h1')}"
        shown = "m=>{var a=document.querySelector('#app');return a.querySelector('h1')&&a.innerText.indexOf(m)!==-1&&!!a.querySelector('.card')}"
        answered = "()=>!!document.querySelector('#app .loading-page')"
        old = name.startswith('Viol')
        prev, nxt, cur, was = ('Previous month', 'Next month', 'Dec 2026:', 'Nov 2026:') if old else ('‹ Nov 2026', 'Dec 2026 ›', 'Dec 2026 ·', 'Nov 2026 ·')
        await page.wait_for_function(ready); await page.wait_for_function(shown, arg=cur)
        t = time.time(); await page.click(f'button:has-text("{prev}")'); await page.wait_for_function(answered); first = round((time.time() - t) * 1000)
        await page.wait_for_function(shown, arg=was); await page.wait_for_function(ready)
        await page.click(f'button:has-text("{nxt}")'); await page.wait_for_function(shown, arg=cur); await page.wait_for_function(ready)
        t = time.time(); await page.click(f'button:has-text("{prev}")'); await page.wait_for_function(shown, arg=was); again = round((time.time() - t) * 1000)
        await page.wait_for_timeout(1700)
        res['turn'][name] = {'first': first, 'again': again, 'fresh': await page.evaluate(ready) and await page.evaluate(shown, was)}
    res['width'] = await page.evaluate('document.documentElement.scrollWidth'); res['errors'] = errs
    await b.close(); return res
async def files(p):
    tmp = tempfile.mkdtemp(); d = os.path.join(tmp, 'docs'); shutil.copytree(DOCS, d, ignore=shutil.ignore_patterns('beta'))
    if not os.path.exists(os.path.join(d, 'mock-server.js')): shutil.copy(os.path.join(ROOT, 'docs', 'mock-server.js'), d)
    port = free_port(); base = f'http://localhost:{port}/'
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'tools', 'perf', 'serve.js'), d, str(port), '0', '0'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    count = lambda: json.loads(urllib.request.urlopen(base + '_count').read())
    try:
        time.sleep(1); b = await p.chromium.launch(); ctx = await b.new_context()
        async def visit():
            page = await ctx.new_page(); await page.goto(base); await page.wait_for_function("document.querySelectorAll('#who option').length>1&&!!window.GJMenu")
            await page.wait_for_timeout(700); v = await page.evaluate('window.__v||"old"'); await page.close(); return v
        await visit(); await visit(); count(); await visit(); asked = sorted(k for k in count() if k != 'sw.js')
        app = os.path.join(d, 'app.js'); body = open(app, encoding='utf8').read() + '\nwindow.__v="new";\n'; open(app, 'w', encoding='utf8').write(body)
        idx = os.path.join(d, 'index.html'); html = open(idx, encoding='utf8').read()
        open(idx, 'w', encoding='utf8').write(re.sub(r'"app\.js\?v=[0-9a-f]+', '"app.js?v=' + hashlib.sha256(body.encode()).hexdigest()[:10], html))
        v = await visit(); await b.close(); return asked, v
    finally: srv.terminate(); shutil.rmtree(tmp, ignore_errors=True)
async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=DOCS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.8)
        async with async_playwright() as p:
            asked, v = await files(p)
            print(json.dumps({'320': await one(p, port, 320), '390': await one(p, port, 390), 'files': asked, 'release': v}))
    finally: srv.terminate()
try: asyncio.run(main())
except ImportError: print(json.dumps({'skip': True}))
