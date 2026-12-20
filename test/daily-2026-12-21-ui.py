# Daily run 21 Dec 2026 (Playwright, 320 / 390 px, demo mode, owner varun).
# Bug 1: More › Sunday duty hours: moving the hours past the old end (12:00–17:00 -> 18:00–20:00) was refused.
# Bug 2: People: a person whose Sunday roster is not one of the four choices (e.g. only the 2nd Sunday) could not be saved.
# Speed: Sunday duty hours sends only a changed time (one server wait instead of two).
import asyncio, json, os, socket, subprocess, sys
from playwright.async_api import async_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DOCS = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 and os.path.isabs(sys.argv[1]) else os.path.join(ROOT, sys.argv[1] if len(sys.argv) > 1 else 'docs')
SLOW = "()=>{var o=GJMock.handle;window.__w=[];GJMock.handle=function(b){if(b.action==='setSetting')window.__w.push(b.args.key);var r=o(b);return new Promise(function(ok){setTimeout(function(){ok(r)},1200)})}}"
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
async def call(page, action, args):
    s = await page.evaluate("JSON.parse(localStorage.getItem('gjleave.demo')||'{}')")
    return await page.evaluate("([s,a,g])=>GJMock.handle({action:a,clientVersion:GJApp.CLIENT_VERSION||99,personId:s.personId,deviceToken:s.deviceToken,args:g})", [s, action, args])
async def sunday(page, start, end):
    await page.click('#tabs >> text=More'); await page.wait_for_timeout(300)
    await page.click('text=Sunday duty hours'); await page.wait_for_selector('h1:has-text("Sunday duty hours")'); await page.wait_for_timeout(1600)
    ins = page.locator('.card input[type=time]')
    await ins.nth(0).fill(start); await ins.nth(1).fill(end)
    await page.evaluate('window.__w=[];window.__t0=performance.now();window.__saved=0;new MutationObserver(function(){if(!window.__saved&&/Saved\\./.test(document.body.innerText))window.__saved=performance.now()}).observe(document.body,{childList:true,subtree:true,characterData:true})')
    await page.click('.card button:has-text("Save")'); await page.wait_for_timeout(4500)
    r = await call(page, 'getSettings', {})
    st = r['data']['settings']
    return {'stored': [st.get('sundayDutyStart'), st.get('sundayDutyEnd')], 'writes': await page.evaluate('window.__w'),
            'savedMs': round(await page.evaluate('window.__saved?window.__saved-window.__t0:-1')),
            'toast': await page.evaluate("[...document.querySelectorAll('.toast')].map(t=>t.innerText).join(' | ')")}
async def one(p, port, width):
    b = await p.chromium.launch(); errs = []; res = {}
    page = await (await b.new_context(viewport={'width': width, 'height': 760})).new_page()
    page.on('pageerror', lambda e: errs.append(str(e))); page.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    await page.goto(f'http://127.0.0.1:{port}/?demo=1'); await page.wait_for_selector('#pin')
    # a person with a roster the four choices do not have
    await page.evaluate("GJMock.data.People.find(p=>p.name==='Pooja').sundayOff=[2]")
    await page.select_option('#who', 'varun'); await page.fill('#pin', '1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(400)
    await page.evaluate('GJMock.approveDevices()')
    if await page.locator('button:has-text("Sign in")').count(): await page.click('button:has-text("Sign in")')
    await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(1500)
    await page.evaluate(SLOW)
    res['later'] = await sunday(page, '18:00', '20:00')      # both after the old end
    res['earlier'] = await sunday(page, '10:00', '12:00')    # both before the old start
    res['endOnly'] = await sunday(page, '10:00', '13:00')    # one time changed: one write
    res['wide'] = await page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
    # People: edit Pooja (roster [2]) and save a new phone number
    await page.click('#tabs >> text=More'); await page.wait_for_timeout(300)
    await page.click('text=People, duty times and pay'); await page.wait_for_selector('text=Add a new person'); await page.wait_for_timeout(1600)
    await page.locator('.card').filter(has_text='Pooja').locator('button:has-text("Edit")').first.click(); await page.wait_for_timeout(300)
    res['rosterChoice'] = await page.evaluate("(()=>{var s=[...document.querySelectorAll('select')].find(x=>[...x.options].some(o=>/Sunday/.test(o.text)));return s.options[s.selectedIndex]?s.options[s.selectedIndex].text:''})()")
    await page.locator('input[inputmode=numeric]').first.fill('9876500000')
    await page.click('.card button:has-text("Save")'); await page.wait_for_timeout(3500)
    pooja = [x for x in (await call(page, 'getSettings', {}))['data']['people'] if x['name'] == 'Pooja'][0]
    res['pooja'] = {'phone': pooja.get('phone'), 'sundayOff': pooja.get('sundayOff')}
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
