# Opening the app again while signed in (the usual case: tap on the icon), on a phone network.
# Needs two copies served by serve.js:  node tools/perf/serve.js /tmp/old/docs 8790 ; node tools/perf/serve.js docs 8766
# Prints: first paint of Today from the copy on the phone, fresh Today, and how many files were asked from the network.
import asyncio, json, os, statistics, urllib.request
from playwright.async_api import async_playwright
RUNS = int(os.environ.get('RUNS', '5'))
READY = "t=>{var a=document.querySelector('#app');return a&&a.innerText.indexOf('Hello,')!==-1&&!a.querySelector('.loading-page')&&(!t||!a.classList.contains('stale'))}"
def get(u): return urllib.request.urlopen(u).read().decode()
async def run(p, base, who):
    b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width': 390, 'height': 844}); page = await ctx.new_page()
    await page.goto(base); await page.wait_for_function("document.querySelectorAll('#who option').length>1")
    for i in range(2):
        await page.select_option('#who', who); await page.fill('#pin', '1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(2600)
        get(base + '_approve')
        if not await page.locator('#pin').count(): break
    await page.wait_for_function(READY, arg=True); await page.wait_for_timeout(5000)
    drawn, fresh, files = [], [], []
    for i in range(RUNS + 1):
        await page.close(); page = await ctx.new_page(); get(base + '_count')
        await page.goto(base, wait_until='commit')
        await page.wait_for_function(READY, arg=False); a = await page.evaluate('performance.now()')
        await page.wait_for_function(READY, arg=True); f = await page.evaluate('performance.now()')
        n = json.loads(get(base + '_count')); await page.wait_for_timeout(2500)
        if i: drawn.append(a); fresh.append(f); files.append(sum(n.values()))
    await b.close()
    return {'today_drawn_ms': round(statistics.median(drawn)), 'today_fresh_ms': round(statistics.median(fresh)), 'files_from_network': statistics.median(files)}
async def main():
    async with async_playwright() as p:
        for who in ['pooja', 'aakash']:
            for name, base in (('before', 'http://localhost:8790/'), ('after', 'http://localhost:8766/')):
                try: print(who, name, json.dumps(await run(p, base, who)))
                except OSError as e: print(who, name, 'not served:', e)
asyncio.run(main())
