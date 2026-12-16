# Daily run 17 Dec 2026 (Playwright, 320 / 390 px, demo server slowed to 1.2 s a call): Team progress opens for Aakash / Varun;
# a late progress answer never paints over another tab; an accepted action shows at once (check-in, approvals); kept copies go
# when the server closes the sign-in; Apply says when a request could not be checked; More asks for no names until needed.
import asyncio, json, os, socket, subprocess, sys, time
from playwright.async_api import async_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DOCS = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 and os.path.isabs(sys.argv[1]) else os.path.join(ROOT, sys.argv[1] if len(sys.argv) > 1 else 'docs')
WAIT = 1200
SLOW = "()=>{var o=GJMock.handle;window.LOG=[];window.DOWN='';GJMock.handle=function(b){var l=b.action==='batch'?b.args.calls.map(c=>c.action):[b.action];LOG.push(l);var bad=window.DOWN&&l.indexOf(DOWN)!==-1;var r=bad?null:o(b);return new Promise(function(ok,no){setTimeout(function(){bad?no(new Error('net')):ok(r)},%d)})}}" % WAIT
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
async def text(page): return await page.inner_text('#app')
async def wide(page): return await page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
async def one(p, port, width):
    b = await p.chromium.launch(); errs = []; res = {'wide': 0}
    # 1. Team / My progress for the bosses
    for who in ['aakash', 'varun']:
        page = await signin(b, port, who, width, errs)
        await page.click('#tabs >> text=More'); await page.wait_for_timeout(WAIT + 400)
        res['names-' + who] = sum(x.count('names') for x in await page.evaluate('LOG'))
        await page.click('.menu-item:has-text("Team progress")'); await page.wait_for_timeout(WAIT + 600)
        res['team-' + who] = 'Levels and badges' in await text(page); res['wide'] = max(res['wide'], await wide(page))
    # (Varun) the names come when "Set a PIN" is opened, once
    await page.click('#tabs >> text=More'); await page.click('summary:has-text("Set a PIN")'); await page.wait_for_timeout(WAIT + 400)
    await page.click('summary:has-text("Set a PIN")'); await page.click('summary:has-text("Set a PIN")'); await page.wait_for_timeout(WAIT + 400)
    res['pin-names'] = [await page.locator('details select option').count() > 8, sum(x.count('names') for x in await page.evaluate('LOG'))]
    # 2. a late progress answer does not paint over More; the real screen still opens
    page = await signin(b, port, 'pooja', width, errs)
    await page.click('#tabs >> text=More'); await page.click('.menu-item:has-text("My progress")'); await page.wait_for_timeout(200)
    await page.click('#tabs >> text=More'); await page.wait_for_timeout(WAIT + 600)
    res['late'] = (await text(page)).startswith('More')
    await page.click('#tabs >> text=More')
    await page.click('.menu-item:has-text("My progress")'); await page.wait_for_timeout(WAIT + 600); res['mine'] = 'Last 14 days' in await text(page)
    # 3. check-in: the card says so after one server wait, then the fresh screen comes
    await page.click('#tabs >> text=Today'); await page.wait_for_timeout(WAIT + 600)
    await page.evaluate("GJCamera.capture=function(){return Promise.resolve({photo:'data:image/jpeg;base64,/9j/4AAQ',thumb:'data:image/jpeg;base64,/9j/4AAQ',lat:29.15,lng:75.72,accuracy:5})}")
    t = time.time(); await page.click('button:has-text("Check in")'); await page.wait_for_selector('.hero .split', timeout=8000); res['checkin'] = round((time.time() - t) * 1000)
    res['again'] = await page.locator('button:text-is("Check in")').count()
    await page.wait_for_timeout(WAIT + 600); res['fresh'] = await page.locator('.action:has-text("Going out")').count()
    # 4. Apply without a connection says so, and can try again
    await page.evaluate("DOWN='previewLeave'"); await page.click('#tabs >> text=Apply'); await page.wait_for_timeout(WAIT * 2 + 600)
    res['check'] = 'could not be checked' in await text(page); res['wide'] = max(res['wide'], await wide(page))
    if res['check']:
        await page.evaluate("DOWN=''"); await page.click('button:has-text("Check again")'); await page.wait_for_timeout(WAIT + 900); res['check2'] = 'could not be checked' not in await text(page)
    # 5. the server closes the sign-in (phone taken back): nothing of the kept copies stays on the phone
    before = await page.evaluate("(localStorage.getItem('gjleave.demo.kept')||'').length")
    await page.evaluate("GJMock.data.Devices.forEach(d=>{d.status='revoked'})"); await page.click('#tabs >> text=Today'); await page.wait_for_selector('#pin'); await page.wait_for_timeout(800)
    res['kept'] = [before > 100, await page.evaluate("(localStorage.getItem('gjleave.demo.kept')||'').indexOf('today|')")]
    # 6. Approvals: the decided card is marked at once and cannot be tapped again; the other card stays usable; then it goes
    page = await signin(b, port, 'aakash', width, errs, "['pooja','vikas'].forEach((id,i)=>GJMock.data.ShortRequests.push({id:'q'+i,personId:id,date:'2026-12-17',kind:'late',time:i?'11:30':'10:30',submittedAt:Date.now(),status:'Pending',note:'',decidedAt:'',decidedBy:'',decisionReason:''}))")
    await page.click('#tabs >> text=Approvals'); await page.wait_for_timeout(WAIT + 600)
    card = page.locator('.card', has_text='Pooja').first; await card.locator('input').first.fill('ok')
    t = time.time(); await card.locator('button:text-is("Approve")').click()
    try: await page.wait_for_selector('.card.settled', timeout=WAIT + 500); res['settled'] = round((time.time() - t) * 1000)
    except Exception: res['settled'] = None
    res['others'] = await page.locator('.card.settled').count()
    await page.wait_for_function("()=>!document.querySelector('.settled')&&document.querySelector('#app').innerText.indexOf('1 waiting')!==-1", timeout=8000)
    res['status'] = await page.evaluate("GJMock.data.ShortRequests.map(q=>q.status)")
    # a refused action leaves the card as it was
    card = page.locator('.card', has_text='Vikas').first; await card.locator('button:text-is("Reject")').click(); await page.wait_for_timeout(WAIT + 300)
    res['refused'] = [await page.locator('.settled').count(), await card.locator('button:text-is("Reject")').is_enabled()]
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
