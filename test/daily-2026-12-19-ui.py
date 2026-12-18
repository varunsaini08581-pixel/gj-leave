# Daily run 19 Dec 2026 (Playwright, 320 / 390 px, demo server slowed to 1.2 s a call).
# Bug: cancelling one of "My requests" on Apply lost the dates / reason being typed. Speed: on the manager lists under More
# (here Phones) the line of an accepted action is greyed at once, not after the second server wait.
import asyncio, json, os, socket, subprocess, sys, time
from playwright.async_api import async_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DOCS = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 and os.path.isabs(sys.argv[1]) else os.path.join(ROOT, sys.argv[1] if len(sys.argv) > 1 else 'docs')
WAIT = 1200
SLOW = "()=>{var o=GJMock.handle;GJMock.handle=function(b){var r=o(b);return new Promise(function(ok){setTimeout(function(){ok(r)},%d)})}}" % WAIT
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
async def signin(b, port, who, width, errs, setup=None):
    page = await (await b.new_context(viewport={'width': width, 'height': 760})).new_page()
    page.on('pageerror', lambda e: errs.append(str(e))); page.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    await page.clock.install(time='2026-12-16T09:40:00+05:30')
    await page.goto(f'http://127.0.0.1:{port}/?demo=1'); await page.wait_for_selector('#pin')
    if setup: await page.evaluate(setup)
    await page.select_option('#who', who); await page.fill('#pin', '1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(400)
    await page.evaluate('GJMock.approveDevices()')
    if await page.locator('button:has-text("Sign in")').count(): await page.click('button:has-text("Sign in")')
    await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(1500)
    await page.evaluate(SLOW); return page
async def wide(page): return await page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
async def one(p, port, width):
    b = await p.chromium.launch(); errs = []; res = {'wide': 0}
    # 1. Apply: send one request, start typing another, cancel the first: what is typed stays
    page = await signin(b, port, 'pooja', width, errs)
    await page.click('#tabs >> text=Apply'); await page.wait_for_timeout(WAIT + 600)
    card = page.locator('.card').filter(has=page.locator('select')).first
    await card.locator('select').select_option(index=1); await card.locator('textarea').fill('First one')
    await page.wait_for_timeout(WAIT + 900)
    await page.click('button:has-text("Send request")'); await page.wait_for_timeout(2 * WAIT + 900)
    res['listed'] = await page.locator('li:has-text("Cancel this request")').count()
    await page.fill('input[type=date] >> nth=0', '2026-12-28'); await page.dispatch_event('input[type=date] >> nth=0', 'change')
    await card.locator('select').select_option(index=2); await card.locator('textarea').fill('Second, typed')
    await page.wait_for_timeout(WAIT + 600)
    btn = page.locator('li:has-text("19 Dec") button.danger').first
    await btn.click(); await btn.click()
    try: await page.wait_for_selector('li.settled', timeout=WAIT + 800); res['settled'] = True
    except Exception: res['settled'] = False; print(await page.inner_text('#app'), file=sys.stderr)
    await page.wait_for_timeout(WAIT + 900)
    res['kept'] = [await card.locator('textarea').input_value(), await page.input_value('input[type=date] >> nth=0'), await card.locator('select').evaluate('s=>s.selectedIndex')]
    res['after'] = [await page.locator('li:has-text("Cancel this request")').count(), await page.locator('li.settled').count(), 'Cancelled' in await page.inner_text('#app')]
    res['send'] = await page.locator('button:has-text("Send request")').is_enabled()
    res['wide'] = max(res['wide'], await wide(page))
    # 2. Varun › Phones: the removed phone's line greys after one server wait; the other lines stay usable
    page = await signin(b, port, 'varun', width, errs, "['pooja','vikas'].forEach((id,i)=>GJMock.data.Devices.push({id:'dv'+i,personId:id,tokenHash:'x'+i,label:'Phone',status:'approved',requestedAt:Date.now(),decidedAt:'',decidedBy:'',pinTries:0,pinLockedUntil:'',pinLockLevel:0,signedOut:''}))")
    await page.click('#tabs >> text=More'); await page.wait_for_timeout(WAIT + 400)
    await page.click('.menu-item:has-text("Phones")'); await page.wait_for_timeout(WAIT + 600)
    line = page.locator('li', has_text='Pooja').first; rm = line.locator('button.danger')
    await rm.click(); t = time.time(); await rm.click()
    try: await page.wait_for_selector('li.settled', timeout=WAIT + 600); res['phone'] = round((time.time() - t) * 1000)
    except Exception: res['phone'] = None
    res['phoneOthers'] = await page.locator('li.settled').count()
    await page.wait_for_function("()=>!document.querySelector('.settled')", timeout=8000)
    res['phoneGone'] = await page.locator('li', has_text='Pooja').count()
    res['wide'] = max(res['wide'], await wide(page)); await b.close(); res['errors'] = errs
    return res
async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=DOCS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        await asyncio.sleep(1)
        async with async_playwright() as p: out = {str(w): await one(p, port, w) for w in (320, 390)}
        print(json.dumps(out))
    finally: srv.terminate()
asyncio.run(main())
