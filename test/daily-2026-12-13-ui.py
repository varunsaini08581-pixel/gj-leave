# Speed 13 Dec 2026, demo mode with the real 1.6 s server wait: opening Today as Aakash / Varun asks the server ONCE
# (today, alerts, approvals and the shop board together); before, the board came one round trip later.
import asyncio, json, os, subprocess, sys, time, socket
from playwright.async_api import async_playwright
DOCS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs')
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
    await page.evaluate('GJApp.go("more")'); await page.wait_for_timeout(800)
    await page.evaluate(HOOK); t0 = await page.evaluate('performance.now()')
    await page.click('#tabs >> text=Today'); await page.wait_for_timeout(5000)
    log = await page.evaluate('window.__log')
    reqs = [x for x in log if 'names' not in x['calls']]
    board = [x for x in reqs if 'board' in x['calls']]
    text = await page.evaluate("document.querySelector('#app').innerText")
    out = {'errors': errs, 'requests': len(reqs), 'calls': [x['calls'] for x in reqs], 'boardMs': round(board[0]['done'] - t0) if board and 'done' in board[0] else None,
           'boardShown': 'Shop today' in text, 'width': await page.evaluate('document.documentElement.scrollWidth')}
    await b.close(); return out
async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=DOCS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.8)
        async with async_playwright() as p:
            print(json.dumps({'320': await one(p, port, 320, 'aakash'), '390': await one(p, port, 390, 'varun'), 'pooja': await one(p, port, 390, 'pooja')}))
    finally: srv.terminate()
try: asyncio.run(main())
except ImportError: print(json.dumps({'skip': True}))
