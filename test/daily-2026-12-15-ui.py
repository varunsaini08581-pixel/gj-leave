# Daily run 15 Dec 2026 (demo mode, Playwright, 320 / 390 px).
# Speed: after sign-in, the progress card and the other screens' prefetch go to the server as ONE request (before: two at once).
# Bug: "today" on the phone followed the phone's own clock. A phone whose clock is behind the server opened the wrong month.
import asyncio, json, os, subprocess, sys, time, socket
from playwright.async_api import async_playwright
DOCS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', sys.argv[1] if len(sys.argv) > 1 else 'docs')
# Request log; with shift > 0 the server's clock is ahead of the phone (serverTime in "me" / "today" answers).
HOOK = """(shift)=>{window.__log=[];var o=GJMock.handle;GJMock.handle=function(b){var n=b.action==='batch'?b.args.calls.map(function(c){return c.action}):[b.action];
window.__log.push(n);var r=o(b);var fix=function(d,a){if(d&&(a==='me'||a==='today')&&d.serverTime)d.serverTime+=shift};
if(r&&r.ok){if(b.action==='batch'&&Array.isArray(r.data))r.data.forEach(function(x,i){x&&x.ok&&fix(x.data,n[i])});else fix(r.data,b.action)}
return Promise.resolve(r)}}"""
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
async def signin(page, port, who, shift, clock=None):
    if clock: await page.clock.install(time=clock)
    await page.goto(f'http://127.0.0.1:{port}/?demo=1'); await page.wait_for_selector('#pin')
    await page.evaluate(HOOK, shift)
    await page.select_option('#who', who); await page.fill('#pin', '1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(400)
    await page.evaluate('GJMock.approveDevices()')
    if await page.locator('button:has-text("Sign in")').count(): await page.click('button:has-text("Sign in")')
    await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(3000)
async def one(p, port, width):
    b = await p.chromium.launch(); res = {}; errs = []
    for who in ('pooja', 'aakash'):
        page = await (await b.new_context(viewport={'width': width, 'height': 760})).new_page()
        page.on('pageerror', lambda e: errs.append(str(e))); page.on('console', lambda m: m.type == 'error' and errs.append(m.text))
        await signin(page, port, who, 0)
        log = await page.evaluate('window.__log')
        res[who] = {'calls': log, 'progressAlone': ['progress'] in log, 'progressShown': await page.locator('.prog-mini .xp').count()}
        res[who + 'Width'] = await page.evaluate('document.documentElement.scrollWidth')
    # Phone clock 31 Dec 2026 23:00 IST, server 2 hours ahead (1 Jan 2027 01:00): My month opens January.
    page = await (await b.new_context(viewport={'width': width, 'height': 760})).new_page()
    page.on('pageerror', lambda e: errs.append(str(e)))
    await signin(page, port, 'pooja', 2 * 3600000, '2026-12-31T23:00:00+05:30')
    await page.click('#tabs >> text=My month'); await page.wait_for_timeout(1500)
    res['monthShown'] = await page.inner_text('.month-nav .m')
    res['errors'] = errs
    await b.close(); return res
async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=DOCS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.8)
        async with async_playwright() as p:
            print(json.dumps({'320': await one(p, port, 320), '390': await one(p, port, 390)}))
    finally: srv.terminate()
try: asyncio.run(main())
except ImportError: print(json.dumps({'skip': True}))
