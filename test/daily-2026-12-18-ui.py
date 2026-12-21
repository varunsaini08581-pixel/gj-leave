# Daily run 18 Dec 2026 (Playwright, 320 / 390 px). The REAL (not demo) app against the sample server, which answers after 1.2 s;
# the phone's GPS is simulated (4 s for a fix), so that the location step, the delivery tracker and the timeline can be tested.
import asyncio, json, os, socket, subprocess, sys, time, traceback
from playwright.async_api import async_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DOCS = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, 'docs')
WAIT, GPS = 1200, 4000
API = 'https://api.test/exec'
GEO = """(()=>{window.G={ask:0,watch:0,cleared:0,fail:0,ms:%d,lat:29.15,lng:75.72,last:null};
const pos=()=>({coords:{latitude:G.lat,longitude:G.lng,accuracy:12},timestamp:Date.now()});
const g={getCurrentPosition(ok,no,o){G.ask++;if(!G.fail&&G.last&&Date.now()-G.last.timestamp<((o&&o.maximumAge)||0)){const l=G.last;setTimeout(()=>ok(l),5);return;}
 const bad=G.fail;setTimeout(()=>{if(bad)return no({code:bad});G.last=pos();ok(G.last)},G.ms)},
 watchPosition(ok){G.watch++;setTimeout(()=>ok(pos()),50);return 7},clearWatch(){G.cleared++}};
Object.defineProperty(navigator,'geolocation',{value:g,configurable:true});
const q=navigator.permissions.query.bind(navigator.permissions);navigator.permissions.query=d=>d.name==='geolocation'?Promise.resolve({state:sessionStorage.getItem('PERM')||'granted'}):q(d);})()""" % GPS
PIC = "data:image/jpeg;base64,/9j/4AAQ"
CAM = "GJCamera.capture=function(o){window.CAMOPT=o;window.CAMAT=performance.now();return Promise.resolve({photo:'%s',thumb:'%s',lat:29.15,lng:75.72,accuracy:5})};0" % (PIC, PIC)
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
class World:
    """The sample server in its own page; the app's calls are answered from it."""
    def __init__(self): self.log = []; self.down = False
    async def open(self, b, port, width, when):
        self.srv = await (await b.new_context()).new_page(); await self.srv.clock.install(time=when)
        await self.srv.goto(f'http://127.0.0.1:{port}/?demo=1'); await self.srv.wait_for_selector('#pin')
        self.ctx = await b.new_context(viewport={'width': width, 'height': 760}, service_workers='block'); self.port = port
        await self.ctx.add_init_script(GEO)
        async def cfg(r): await r.fulfill(content_type='text/javascript', body="window.GJ_CONFIG={API_URL:'%s'};" % API)
        await self.ctx.route('**/config.js*', cfg); await self.ctx.route(API, self.answer)
        await self.srv.evaluate("GJMock.data.Settings.push({key:'deliveryPeople',value:'[\"harsh\"]'})")
    async def answer(self, route):
        body = json.loads(route.request.post_data); names = [c['action'] for c in body['args']['calls']] if body['action'] == 'batch' else [body['action']]
        self.log.append(names)
        if self.down: await route.abort(); return
        res = await self.srv.evaluate('b=>GJMock.handle(b)', body); await asyncio.sleep(WAIT / 1000)
        try: await route.fulfill(content_type='application/json', body=json.dumps(res), headers={'Access-Control-Allow-Origin': '*'})
        except Exception: pass
    async def signin(self, who, errs, when):
        page = await self.ctx.new_page(); page.on('pageerror', lambda e: errs.append(str(e))); await page.clock.install(time=when)
        await page.goto(f'http://127.0.0.1:{self.port}/'); await page.wait_for_function("document.querySelectorAll('#who option').length>3")
        await page.select_option('#who', who); await page.fill('#pin', '1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_selector('text=waiting for the owner'); self.null = 'null' in (await text(page)).split('\n')
        await self.srv.evaluate('GJMock.approveDevices()'); await page.click('button:has-text("Sign in")'); await page.wait_for_selector('text=Hello,', timeout=15000)
        return page
    def count(self, a): return sum(x.count(a) for x in self.log)
async def text(page): return await page.inner_text('#app')
async def wide(page): return await page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
TAP = "()=>{window.TAPAT=performance.now();[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Check in').click()}"
async def one(p, port, width):
    b = await p.chromium.launch(); errs = []; res = {'wide': 0}; W = '2026-12-16T10:20:00+05:30'
    # 1. location: ready before the tap when it is allowed already; not asked for in advance when it is not
    w = World(); await w.open(b, port, width, W); page = await w.signin('harsh', errs, W); res['null-word'] = w.null; await page.evaluate(CAM)
    await page.wait_for_timeout(GPS + 1500); res['asked-before-tap'] = await page.evaluate('G.ask')
    await page.evaluate("G.fail=0"); await page.evaluate("GJCamera.capture=function(o){window.CAMOPT=o;window.CAMAT=performance.now();return new Promise(function(){})};0")
    await page.evaluate(TAP); await page.wait_for_function('window.CAMAT', timeout=15000); res['tap-to-camera'] = await page.evaluate('Math.round(CAMAT-TAPAT)')
    res['position-passed'] = await page.evaluate('!!(CAMOPT.position&&CAMOPT.position.lat)')
    # 1b. location off: the red box says why and stays through the automatic refresh; nothing is refreshed while the phone looks for it
    await page.evaluate("sessionStorage.setItem('PERM','prompt')"); await page.reload(); await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(2 * WAIT + 600); res['asked-without-permission'] = await page.evaluate('G.ask'); await page.evaluate('G.fail=1'); await page.evaluate(CAM)
    n = w.count('today'); await page.evaluate(TAP); await page.wait_for_timeout(400); res['finding'] = 'Finding your location' in await text(page)
    await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); await page.wait_for_timeout(400); res['refresh-while-finding'] = w.count('today') - n
    await page.wait_for_selector('text=Location is off', timeout=GPS + 3000); await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); await page.wait_for_timeout(WAIT + 700)
    res['red-box-stays'] = 'Location is off. Check-in is not allowed' in await text(page); res['wide'] = max(res['wide'], await wide(page))
    # 2. delivery day: chosen, checked in; points waiting on the phone are sent although the first draw is the kept copy
    await page.evaluate("G.fail=0;G.ms=30"); await page.click('button:has-text("I am working outside the shop today")'); await page.wait_for_function("document.querySelectorAll('select')[1].options.length>5")
    await page.evaluate("()=>{const s=document.querySelectorAll('select')[1];s.selectedIndex=1;s.dispatchEvent(new Event('change'))}"); res['wide'] = max(res['wide'], await wide(page))
    await page.click('button:has-text("Allow location and start the day")'); await page.wait_for_selector('button:has-text("Not going out")', timeout=9000); await page.wait_for_timeout(WAIT + 900)
    await page.evaluate(CAM); await page.evaluate(TAP); await page.wait_for_selector('text=Location is on', timeout=12000); await page.wait_for_timeout(2 * WAIT + 600)
    res['wide'] = max(res['wide'], await wide(page))
    points = "()=>GJMock.data.DeliveryPoints.filter(x=>x.kind==='track').length"
    put = "()=>{localStorage.setItem('gjleave.dq',JSON.stringify([{lat:29.2,lng:75.8,accuracy:10,clientAt:Date.now()}]))}"
    await page.evaluate(put); before = await w.srv.evaluate(points)
    await page.click('#tabs >> text=More'); await page.wait_for_timeout(300); await page.click('#tabs >> text=Today'); await page.wait_for_timeout(3 * WAIT); res['sent-after-kept-draw'] = await w.srv.evaluate(points) - before
    # 2b. Check out: what still waits on the phone goes out too
    await page.reload(); await page.wait_for_selector('text=Location is on'); await page.wait_for_timeout(3 * WAIT); await page.evaluate(CAM)
    before = await w.srv.evaluate(points)
    await page.evaluate(put)
    await page.click('button:has-text("Check out")'); await page.click('button:has-text("Tap again")'); await page.wait_for_selector('text=Your day is complete', timeout=12000); await page.wait_for_timeout(3 * WAIT)
    res['sent-at-checkout'] = await w.srv.evaluate(points) - before; res['queue-left'] = await page.evaluate("(JSON.parse(localStorage.getItem('gjleave.dq')||'[]').q||JSON.parse(localStorage.getItem('gjleave.dq')||'[]')).length")
    # 3. Aakash: the timeline (first, again, another tab while it loads, no connection)
    ctx2 = await b.new_context(viewport={'width': width, 'height': 760}, service_workers='block'); await ctx2.add_init_script(GEO)
    async def cfg(r): await r.fulfill(content_type='text/javascript', body="window.GJ_CONFIG={API_URL:'%s'};" % API)
    async def nomap(r): await r.abort()
    await ctx2.route('**/config.js*', cfg); await ctx2.route(API, w.answer); await ctx2.route('https://cdn.jsdelivr.net/**', nomap); w.ctx = ctx2
    page = await w.signin('aakash', errs, W); await page.wait_for_timeout(2 * WAIT)
    async def tl():
        await page.click('#tabs >> text=More'); await page.wait_for_timeout(WAIT + 300); t = time.time(); await page.click('.menu-item:has-text("Timeline: delivery and laptop buying")'); await page.wait_for_selector('text=The day, step by step', timeout=15000); return round((time.time() - t) * 1000)
    f0 = w.count('pushFlush'); res['timeline-first'] = await tl(); await page.wait_for_timeout(2 * WAIT + 500); res['timeline-again'] = await tl(); await page.wait_for_timeout(2 * WAIT + 900)
    res['timeline-flushes'] = w.count('pushFlush') - f0; res['timeline-fresh'] = not await page.evaluate("document.querySelector('#app').classList.contains('stale')"); res['wide'] = max(res['wide'], await wide(page))
    # a fresh answer is drawn over the kept copy (the list of people does not count as "typing")
    await w.srv.evaluate("GJMock.data.DeliveryDays.forEach(d=>{d.place='Zirakpur'})"); await tl(); await page.wait_for_timeout(2 * WAIT + 600); res['timeline-updated'] = 'Zirakpur' in await text(page)
    t = time.time(); await page.evaluate("()=>{const d=document.querySelector('#app input[type=date]');d.value='2026-12-14';d.dispatchEvent(new Event('change'))}"); await page.wait_for_selector('text=was not outside the shop', timeout=9000); res['timeline-other-day'] = round((time.time() - t) * 1000)
    await page.evaluate("localStorage.removeItem('gjleave.kept')"); await page.reload(); await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(2 * WAIT)
    await page.click('#tabs >> text=More'); await page.wait_for_timeout(WAIT); await page.click('.menu-item:has-text("Timeline: delivery and laptop buying")'); await page.wait_for_timeout(150); await page.click('#tabs >> text=Approvals'); await page.wait_for_timeout(3 * WAIT)
    res['stays-off-other-tab'] = (await text(page)).startswith('Approvals')
    await page.evaluate("localStorage.removeItem('gjleave.kept')"); await page.reload(); await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(2 * WAIT)
    await page.click('#tabs >> text=More'); await page.wait_for_timeout(WAIT); w.down = True; await page.click('.menu-item:has-text("Who can work outside the shop")'); await page.wait_for_timeout(1200); res['error-shown'] = 'Could not load' in await text(page); w.down = False
    if res['error-shown']:
        await page.click('button:has-text("Try again")'); await page.wait_for_selector('text=switch off', timeout=9000); await page.click('button:has-text("switch off")'); await page.wait_for_timeout(2 * WAIT + 900)
        res['switched'] = await page.locator('button:has-text("switch off")').count(); res['wide'] = max(res['wide'], await wide(page))
    await b.close(); res['errors'] = errs; return res
async def video(p, port):
    """The real camera screen: the picture plays inside the page (iPhone), and the location found before is used when the phone gives none now."""
    b = await p.chromium.launch(args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']); page = await (await b.new_context(viewport={'width': 390, 'height': 760})).new_page(); await page.add_init_script(GEO)
    await page.goto(f'http://127.0.0.1:{port}/?demo=1'); await page.wait_for_selector('#pin'); await page.evaluate("new Promise(ok=>{const s=document.createElement('script');s.src='camera.js';s.onload=ok;document.body.appendChild(s)})")
    await page.evaluate("()=>{G.fail=3;G.ms=50;window.OUT=null;GJCamera.capture({name:'X',demo:true,position:{lat:29.15,lng:75.72,accuracy:9,at:Date.now()-60000}}).then(o=>{OUT=o})}")
    await page.wait_for_selector('video'); r = {'inline': await page.evaluate("(v=>v.hasAttribute('playsinline')&&v.muted)(document.querySelector('video'))")}
    await page.wait_for_function("[...document.querySelectorAll('button')].some(x=>x.textContent==='Take photo'&&!x.disabled)", timeout=15000); await page.click('button:text-is("Take photo")'); await page.click('button:text-is("Use this photo")'); await page.wait_for_function('OUT')
    r['lat'] = await page.evaluate('OUT.lat||null'); await b.close(); return r
async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=DOCS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        await asyncio.sleep(1)
        p = await async_playwright().start()
        out = {str(x): await one(p, port, x) for x in (320, 390)}; out['camera'] = await video(p, port); await p.stop()
        print(json.dumps(out))
    except BaseException: # said at once: closing a browser with calls under way can hang
        traceback.print_exc(); sys.stderr.flush(); srv.kill(); os._exit(1)
    finally: srv.kill()
asyncio.run(main())
