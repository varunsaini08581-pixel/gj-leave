# Speed 14 Dec 2026, demo mode with the real 1.6 s server wait: opening Apply sends ONE leave preview to the server
# (before: two, because the kept-copy draw of the screen also sent its own preview 350 ms later, for a screen already gone).
import asyncio, json, os, subprocess, sys, time, socket
from playwright.async_api import async_playwright
DOCS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', sys.argv[1] if len(sys.argv) > 1 else 'docs')
HOOK = """()=>{window.__log=[];var o=GJMock.handle;GJMock.handle=function(b){var t0=performance.now();var n=b.action==='batch'?b.args.calls.map(function(c){return c.action}):[b.action];
var e={at:t0,calls:n};window.__log.push(e);var r=o(b);return new Promise(function(ok){setTimeout(function(){e.done=performance.now();ok(r)},1600)})}}"""
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
async def one(p, port, width, who):
    b = await p.chromium.launch(); page = await (await b.new_context(viewport={'width': width, 'height': 760})).new_page(); errs = []
    page.on('pageerror', lambda e: errs.append(str(e))); page.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    await page.goto(f'http://127.0.0.1:{port}/?demo=1'); await page.wait_for_selector('#pin')
    await page.select_option('#who', who); await page.fill('#pin', '1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(400)
    await page.evaluate('GJMock.approveDevices()')
    if await page.locator('button:has-text("Sign in")').count(): await page.click('button:has-text("Sign in")')
    await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(3000)
    res = {}
    for rnd in ('first', 'again'):
        await page.click('#tabs >> text=More'); await page.wait_for_timeout(2500)
        await page.evaluate(HOOK if rnd == 'first' else 'window.__log=[]'); t0 = await page.evaluate('performance.now()')
        await page.click('#tabs >> text=Apply')
        await page.wait_for_function("()=>/Choose a reason and write|Will be|Goes to|Needs/.test(document.querySelector('#app').innerText)", timeout=15000)
        shown = round(await page.evaluate('performance.now()') - t0)
        await page.wait_for_timeout(4000)
        log = await page.evaluate('window.__log')
        res[rnd] = {'calls': [x['calls'] for x in log], 'previews': sum(1 for x in log if x['calls'] == ['previewLeave']), 'resultMs': shown}
    # Typing a reason still previews (once per change), and the result follows.
    await page.evaluate('window.__log=[]')
    await page.select_option('#app select', index=1); await page.fill('#app textarea', 'Family function'); await page.locator('#app textarea').blur()
    await page.wait_for_function("()=>/Will be|Goes to|Needs/.test(document.querySelector('#app').innerText)", timeout=15000)
    await page.wait_for_timeout(2500)
    res['typedPreviews'] = sum(1 for x in await page.evaluate('window.__log') if x['calls'] == ['previewLeave'])
    res['sendEnabled'] = await page.evaluate("!Array.from(document.querySelectorAll('#app button')).find(b=>/Send request/.test(b.textContent)).disabled")
    # Bug 14 Dec: the Apply screen stayed on the kept copy (an untouched reason list counted as "typing", so the fresh
    # copy was dropped). A request entered elsewhere (here straight on the server) must show after one wait.
    # (15 Dec: never a Sunday, where a colleague's roster Sunday blocks the leave by the clash rule.)
    await page.click('#tabs >> text=More'); await page.wait_for_timeout(1000); await page.click('#tabs >> text=Apply'); await page.wait_for_timeout(2500)
    before = 'MY REQUESTS' in (await page.evaluate("document.querySelector('#app').innerText")).upper()
    await page.evaluate("""()=>{var s=JSON.parse(localStorage.getItem('gjleave.demo'));var t=new Date(Date.now()+19800000+12*86400000);if(t.getUTCDay()===0)t=new Date(+t+86400000);var d=t.toISOString().slice(0,10);
      return GJMock.handle({action:'submitLeave',clientVersion:999,personId:s.personId,deviceToken:s.deviceToken,args:{kind:'full',dates:[d],reasonCode:'Family function',reasonText:'Wedding'}})}""")
    await page.click('#tabs >> text=More'); await page.wait_for_timeout(1000); await page.click('#tabs >> text=Apply'); await page.wait_for_timeout(2500)
    res['freshList'] = {'before': before, 'after': 'MY REQUESTS' in (await page.evaluate("document.querySelector('#app').innerText")).upper()}
    res['errors'] = errs; res['width'] = await page.evaluate('document.documentElement.scrollWidth')
    await b.close(); return res
async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=DOCS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.8)
        async with async_playwright() as p:
            print(json.dumps({'320': await one(p, port, 320, 'pooja'), '390': await one(p, port, 390, 'aakash')}))
    finally: srv.terminate()
try: asyncio.run(main())
except ImportError: print(json.dumps({'skip': True}))
