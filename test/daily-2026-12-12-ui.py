# Next day, demo mode with the real 1.6 s server wait: Varun opened some More screens yesterday (copies now 25 h old).
# After the app shows Today and the phone is idle, those screens must open at once (refreshed in the background).
import asyncio, json, os, subprocess, sys, time, socket
from playwright.async_api import async_playwright
DOCS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs')
SUBS = ['gj', 'violations', 'leaves', 'calendar', 'report', 'phones', 'restrictions']
WAIT = "()=>{var a=document.querySelector('#app');return a&&!a.querySelector('.loading-page')&&!a.querySelector('.skel')}"
SLOW = "()=>{var o=GJMock.handle;window.__calls=[];GJMock.handle=function(b){window.__calls.push(b.action);var r=o(b);return new Promise(function(ok){setTimeout(function(){ok(r)},1600)})}}"
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
async def one(p, port, width, who):
    b = await p.chromium.launch(); page = await (await b.new_context(viewport={'width': width, 'height': 760})).new_page(); errs = []
    page.on('pageerror', lambda e: errs.append(str(e))); page.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    await page.goto(f'http://127.0.0.1:{port}/?demo=1'); await page.wait_for_selector('#pin')
    await page.select_option('#who', who); await page.fill('#pin', '1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(400)
    await page.evaluate('GJMock.approveDevices()')
    if await page.locator('button:has-text("Sign in")').count(): await page.click('button:has-text("Sign in")')
    await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(1500)
    subs = SUBS if who != 'pooja' else ['gj']
    for s in subs:
        await page.evaluate(f"GJOpen('{s}')"); await page.wait_for_function(WAIT, timeout=15000); await page.wait_for_timeout(150)
    await page.wait_for_timeout(600); await page.evaluate(SLOW)
    await page.evaluate("(()=>{var n=Date.now;Date.now=function(){return n()+25*3600000}})()")
    await page.evaluate("GJApp.go('home')"); await page.wait_for_timeout(8000)
    calls = await page.evaluate('window.__calls'); res = {}; width_ok = True
    for s in subs:
        await page.evaluate("GJApp.go('more')"); await page.wait_for_timeout(200)
        t0 = time.time(); await page.evaluate(f"GJOpen('{s}')"); await page.wait_for_function(WAIT, timeout=15000)
        res[s] = round((time.time() - t0) * 1000)
        width_ok = width_ok and await page.evaluate('document.documentElement.scrollWidth') <= width
    await b.close(); return {'errors': errs, 'open': res, 'calls': calls, 'widthOk': width_ok}
async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=DOCS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.8)
        async with async_playwright() as p:
            print(json.dumps({'320': await one(p, port, 320, 'varun'), '390': await one(p, port, 390, 'varun'), 'pooja': await one(p, port, 390, 'pooja')}))
    finally: srv.terminate()
try: asyncio.run(main())
except ImportError: print(json.dumps({'skip': True}))
