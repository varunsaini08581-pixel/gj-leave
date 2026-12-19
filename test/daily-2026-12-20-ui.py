# Daily run 20 Dec 2026 (Playwright, 320 / 390 px, demo mode, Monday 21 Dec 2026 11:30 IST).
# Bug: on Today › Going out, an older (slower) answer of the live effect painted over the newer one: 40 minutes typed,
# the screen said "Up to 15 min is free". Speed: a picked reason on Apply / a picked time on "Late or leaving early"
# asks for the result at once (no 350 ms wait meant for typing).
import asyncio, json, os, socket, subprocess, sys
from playwright.async_api import async_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DOCS = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 and os.path.isabs(sys.argv[1]) else os.path.join(ROOT, sys.argv[1] if len(sys.argv) > 1 else 'docs')
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
async def call(page, action, args):
    s = await page.evaluate("JSON.parse(localStorage.getItem('gjleave.demo')||'{}')")
    return await page.evaluate("([s,a,g])=>GJMock.handle({action:a,clientVersion:GJApp.CLIENT_VERSION||99,personId:s.personId,deviceToken:s.deviceToken,args:g})", [s, action, args])
async def one(p, port, width):
    b = await p.chromium.launch(); errs = []; res = {}
    page = await (await b.new_context(viewport={'width': width, 'height': 760})).new_page()
    page.on('pageerror', lambda e: errs.append(str(e))); page.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    await page.clock.install(time='2026-12-21T11:30:00+05:30')
    await page.goto(f'http://127.0.0.1:{port}/?demo=1'); await page.wait_for_selector('#pin')
    await page.select_option('#who', 'pooja'); await page.fill('#pin', '1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(400)
    await page.evaluate('GJMock.approveDevices()')
    if await page.locator('button:has-text("Sign in")').count(): await page.click('button:has-text("Sign in")')
    await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(800)
    await call(page, 'checkIn', {'photo': 'data:image/jpeg;base64,AAAA', 'thumb': 'data:image/jpeg;base64,BBBB', 'lat': 29.15, 'lng': 75.72, 'accuracy': 10})
    await page.click('#tabs >> text=Apply'); await page.wait_for_timeout(300); await page.click('#tabs >> text=Today'); await page.wait_for_selector('.hero'); await page.wait_for_timeout(500)
    # 1) effect answers out of order: the first one takes 2 s, later ones 0.2 s
    await page.evaluate("()=>{var o=GJMock.handle,n=0;GJMock.handle=function(b){var r=o(b);if(b.action!=='effect')return r;var d=(++n===1)?2000:200;return new Promise(function(ok){setTimeout(function(){ok(r)},d)})}}")
    await page.click('.actions >> text=Going out'); await page.wait_for_timeout(300)
    mins = 'input[placeholder="Expected minutes"]'
    await page.fill(mins, '10'); await page.wait_for_timeout(500)
    await page.fill(mins, '40'); await page.clock.run_for(3000); await page.wait_for_timeout(2500)
    res['out40'] = await page.inner_text('.card:has-text("Minutes you need")')
    res['wide'] = await page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
    # 2) speed: every server answer 1.2 s; time from a picked time / reason to the result on screen
    await page.evaluate("()=>{var o=GJMock.handle;GJMock.handle=function(b){var r=o(b);return new Promise(function(ok){setTimeout(function(){ok(r)},1200)})}}")
    await page.click('.actions >> text=Late or leaving early'); await page.wait_for_timeout(300)
    await page.evaluate("()=>{window.__m=0;var c=[...document.querySelectorAll('.card')].find(x=>/Exact time/.test(x.innerText));new MutationObserver(function(){window.__m=performance.now()}).observe(c,{childList:true,subtree:true})}")
    t0 = await page.evaluate('performance.now()')
    await page.fill('.card input[type=time]', '11:50'); await page.dispatch_event('.card input[type=time]', 'change'); await page.clock.run_for(2500); await page.wait_for_timeout(300)
    res['lateMs'] = round(await page.evaluate('window.__m') - t0)
    res['lateText'] = await page.inner_text('.card:has-text("Exact time")')
    await page.click('#tabs >> text=Apply'); await page.clock.run_for(3000); await page.wait_for_selector('.result'); await page.clock.run_for(3000); await page.wait_for_timeout(300)
    await page.evaluate("()=>{window.__m=0;new MutationObserver(function(){window.__m=performance.now()}).observe(document.querySelector('.result').parentNode,{childList:true,subtree:true,characterData:true})}")
    opts = await page.eval_on_selector_all('select option', 'e=>e.map(o=>o.value)')
    t0 = await page.evaluate('performance.now()')
    await page.select_option('select', opts[1]); await page.clock.run_for(2500); await page.wait_for_timeout(300)
    res['applyMs'] = round(await page.evaluate('window.__m') - t0)
    res['errors'] = errs
    await b.close(); return res
async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=DOCS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        await asyncio.sleep(1)
        async with async_playwright() as p: out = {str(w): await one(p, port, w) for w in (320, 390)}
        print(json.dumps(out))
    finally: srv.terminate()
asyncio.run(main())
