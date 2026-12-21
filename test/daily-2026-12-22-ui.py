# Daily run 22 Dec 2026 (Playwright, 320 / 390 px, demo mode, Monday 21 Dec 2026 11:30 IST).
# Bug: Apply › My requests › "Edit" did not take the request's own "extreme emergency" mark. Editing a marked request
# showed it unmarked (Save would drop the mark), and a mark set on the form before (another request) was silently carried
# into the edit of an unmarked request. Every previewLeave / editLeave the screen sends is recorded.
import asyncio, json, os, socket, subprocess, sys
from playwright.async_api import async_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DOCS = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 and os.path.isabs(sys.argv[1]) else os.path.join(ROOT, sys.argv[1] if len(sys.argv) > 1 else 'docs')
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
async def call(page, action, args):
    s = await page.evaluate("JSON.parse(localStorage.getItem('gjleave.demo')||'{}')")
    return await page.evaluate("([s,a,g])=>GJMock.handle({action:a,clientVersion:GJApp.CLIENT_VERSION||99,personId:s.personId,deviceToken:s.deviceToken,args:g})", [s, action, args])
async def last_preview(page):
    return await page.evaluate("window.__pv.length ? window.__pv[window.__pv.length-1] : null")
async def edit(page, label):
    await page.click(f'li:has-text("{label}") >> button:has-text("Edit")'); await page.clock.run_for(1500); await page.wait_for_timeout(300)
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
    a = await call(page, 'submitLeave', {'kind': 'full', 'dates': ['2026-12-29'], 'reasonCode': 'Family emergency', 'reasonText': 'Father in hospital', 'extremeEmergency': True})
    c = await call(page, 'submitLeave', {'kind': 'full', 'dates': ['2026-12-31'], 'reasonCode': 'Personal work', 'reasonText': 'Bank work'})
    res['submitted'] = [a.get('ok'), c.get('ok')]
    await page.evaluate("()=>{window.__pv=[];window.__log=[];var o=GJMock.handle;GJMock.handle=function(b){window.__log.push(b.action==='batch'?'batch('+b.args.calls.map(c=>c.action).join(',')+')':b.action);if(b.action==='previewLeave'||b.action==='editLeave')window.__pv.push({action:b.action,date:(b.args.dates||[])[0],extreme:!!b.args.extremeEmergency});return o(b)}}")
    await page.click('#tabs >> text=Apply'); await page.clock.run_for(2000); await page.wait_for_selector('text=My requests'); await page.wait_for_timeout(300)
    res['openLog'] = await page.evaluate('window.__log')
    await edit(page, '29 Dec'); res['marked'] = await last_preview(page)
    await edit(page, '31 Dec'); res['unmarked'] = await last_preview(page)
    # Speed: a new request typed and sent. Leaving the text box for "Send request" does not ask for the same result again.
    await page.click('button:has-text("Stop editing")'); await page.clock.run_for(2000); await page.wait_for_timeout(300)
    await page.select_option('.card select', 'Travel'); await page.fill('.card textarea', 'Going to Jaipur'); await page.clock.run_for(1000); await page.wait_for_timeout(300)
    await page.evaluate("window.__log=[]")
    await page.click('button:has-text("Send request")'); await page.clock.run_for(2000); await page.wait_for_timeout(500); await page.clock.run_for(2000); await page.wait_for_timeout(300)
    res['sendLog'] = await page.evaluate('window.__log')
    res['wide'] = await page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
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
