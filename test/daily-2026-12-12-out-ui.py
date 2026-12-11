# Monday 14 Dec 2026, demo mode: Pooja's first outing waits for Aakash's "Confirm back"; she can ask for a second one,
# and after Aakash approves it she sees "I'm back" for the second and "Waiting for Aakash to confirm" for the first.
import asyncio, json, os, subprocess, sys, time, socket
from playwright.async_api import async_playwright
DOCS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs')
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
async def signin(page, who):
    await page.wait_for_selector('#pin'); await page.select_option('#who', who); await page.fill('#pin', '1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(400)
    await page.evaluate('GJMock.approveDevices()')
    if await page.locator('button:has-text("Sign in")').count(): await page.click('button:has-text("Sign in")')
    await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(400)
async def call(page, action, args):
    s = await page.evaluate("JSON.parse(localStorage.getItem('gjleave.demo')||'{}')")
    return await page.evaluate("([s,a,g])=>GJMock.handle({action:a,clientVersion:GJApp.CLIENT_VERSION||99,personId:s.personId,deviceToken:s.deviceToken,args:g})", [s, action, args])
async def signout(page):
    await page.click('#tabs >> text=More'); await page.wait_for_timeout(400); await page.click('button:has-text("Sign out")'); await page.wait_for_timeout(400)
async def today(page):
    await page.click('#tabs >> text=Apply'); await page.wait_for_timeout(300); await page.click('#tabs >> text=Today'); await page.wait_for_selector('.hero', timeout=10000); await page.wait_for_timeout(400)
async def one(p, port, width):
    b = await p.chromium.launch(); page = await (await b.new_context(viewport={'width': width, 'height': 760})).new_page(); errs = []
    page.on('pageerror', lambda e: errs.append(str(e))); page.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    await page.clock.install(time='2026-12-14T11:30:00+05:30')
    await page.goto(f'http://127.0.0.1:{port}/?demo=1'); await signin(page, 'pooja')
    await call(page, 'checkIn', {'photo': 'data:image/jpeg;base64,AAAA', 'thumb': 'data:image/jpeg;base64,BBBB', 'lat': 29.15, 'lng': 75.72, 'accuracy': 10})
    o1 = (await call(page, 'goingOut', {'reason': 'Bank', 'expectedMinutes': 10}))['data']['id']
    await signout(page); await signin(page, 'aakash'); await call(page, 'decideOuting', {'id': o1, 'approve': True})
    await page.clock.fast_forward('00:10:00'); await signout(page); await signin(page, 'pooja')
    await call(page, 'imBack', {'id': o1}); await today(page)
    out = {'errors': errs, 'askButton': await page.locator('.actions >> text=Going out').count()}
    await page.click('.actions >> text=Going out'); await page.wait_for_timeout(300)
    await page.fill('input[placeholder=Reason]', 'Courier'); await page.fill('input[placeholder="Expected minutes"]', '5')
    await page.click('.card >> button:has-text("Ask Aakash")'); await page.wait_for_timeout(800)
    o2 = [o for o in (await call(page, 'today', {}))['data'].get('outingsBack', [])]
    await signout(page); await signin(page, 'aakash')
    ap = (await call(page, 'approvals', {}))['data']['outings']
    pend = [o for o in ap if o.get('status') == 'Pending']
    if pend: await call(page, 'decideOuting', {'id': pend[0]['id'], 'approve': True})
    await signout(page); await signin(page, 'pooja'); await today(page)
    out['requests'] = await page.inner_text('.card:has-text("Your requests")')
    out['hero'] = await page.inner_text('.hero'); out['width'] = await page.evaluate('document.documentElement.scrollWidth'); out['backListed'] = len(o2)
    await b.close(); return out
async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=DOCS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.8)
        async with async_playwright() as p:
            print(json.dumps({str(w): await one(p, port, w) for w in (320, 390)}))
    finally: srv.terminate()
try: asyncio.run(main())
except ImportError: print(json.dumps({'skip': True}))
