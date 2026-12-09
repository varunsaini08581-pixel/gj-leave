import asyncio, sys, json, time, datetime
from playwright.async_api import async_playwright
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
BASE = sys.argv[1]  # e.g. http://localhost:8766/ or http://localhost:8766/beta/
RUNS = int(sys.argv[2]) if len(sys.argv) > 2 else 5
OBS = """window.__lcp=0;window.__cls=0;window.__inp=0;
new PerformanceObserver(l=>{for(const e of l.getEntries()) window.__lcp=Math.max(window.__lcp,e.startTime)}).observe({type:'largest-contentful-paint',buffered:true});
new PerformanceObserver(l=>{for(const e of l.getEntries()) if(!e.hadRecentInput) window.__cls+=e.value}).observe({type:'layout-shift',buffered:true});
new PerformanceObserver(l=>{for(const e of l.getEntries()) window.__inp=Math.max(window.__inp,e.duration)}).observe({type:'event',buffered:true,durationThreshold:16});"""
async def one(p, cpu):
    b = await p.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-video-capture=/tmp/gj-fake-cam.y4m'])
    ctx = await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, permissions=['camera','geolocation'], geolocation={'latitude':29.1492,'longitude':75.7217})
    page = await ctx.new_page(); cdp = await ctx.new_cdp_session(page)
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': cpu})
    await page.add_init_script(OBS); await cdp.send('Performance.enable')
    bytes_ = {'n': 0, 'js': 0, 'css': 0}
    async def onresp(r):
        try:
            body = await r.body(); bytes_['n'] += len(body)
            u = r.url.split('?')[0]
            if u.endswith('.js') and 'mock-server' not in u: bytes_['js'] += len(body)
            if u.endswith('.css'): bytes_['css'] += len(body)
        except Exception: pass
    page.on('response', onresp)
    t0 = time.time(); await page.goto(BASE + '?demo=1&noseed=1'); await page.wait_for_selector('#pin'); t_login = time.time() - t0
    await page.select_option('#who', 'pooja'); await page.fill('#pin', '1234')
    await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(500)
    await page.evaluate('GJMock.approveDevices()')
    t1 = time.time(); await page.click('button:has-text("Sign in")')
    await page.wait_for_selector('text=Check in', timeout=15000); t_today = time.time() - t1
    tabs = {}
    for t in ['Apply', 'My month', 'More', 'Today']:
        await page.wait_for_timeout(1200)  # a person reads the screen before tapping: background work has finished
        t2 = time.time(); await page.click(f'#tabs >> text={t}')
        await page.wait_for_function("!document.querySelector('#app') || (!/Loading/.test(document.querySelector('#app').innerText.slice(0,40)) && !document.querySelector('#app .loading-page'))", timeout=15000); tabs[t] = round((time.time() - t2) * 1000)
    t3 = time.time(); await page.click('button:has-text("Check in")'); await page.wait_for_selector('button:has-text("Take photo"):not([disabled])', timeout=20000); t_cam = time.time() - t3
    pm = {x['name']: x['value'] for x in (await cdp.send('Performance.getMetrics'))['metrics']}
    m = await page.evaluate('({lcp:window.__lcp, cls:window.__cls, inp:window.__inp, heap: (performance.memory||{}).usedJSHeapSize||0})')
    await b.close()
    return dict(login_ms=round(t_login*1000), today_ms=round(t_today*1000), tabs=tabs, camera_ready_ms=round(t_cam*1000), lcp=round(m['lcp']), cls=round(m['cls'],3), inp=round(m['inp']), heapMB=round(m['heap']/1e6,1), jsKB=round(bytes_['js']/1024,1), cssKB=round(bytes_['css']/1024,1), totalKB_incl_mock=round(bytes_['n']/1024,1), cpu_task_ms=round(pm['TaskDuration']*1000), script_ms=round(pm['ScriptDuration']*1000), layout_ms=round(pm['LayoutDuration']*1000), style_ms=round(pm['RecalcStyleDuration']*1000))
async def main():
    async with async_playwright() as p:
        res = [await one(p, 4) for _ in range(RUNS)]
    med = lambda k: sorted(r[k] for r in res)[len(res)//2]
    out = {k: med(k) for k in ['login_ms','today_ms','camera_ready_ms','lcp','cls','inp','heapMB','jsKB','cssKB','totalKB_incl_mock']}
    out['tabs'] = {t: sorted(r['tabs'][t] for r in res)[len(res)//2] for t in res[0]['tabs']}
    print(json.dumps(out))
if __name__ == "__main__": asyncio.run(main())
