# Real-world speed: the demo server is slowed to the real Apps Script round trip (1.6 s per call, parallel calls overlap).
import asyncio, time, json, sys
from playwright.async_api import async_playwright
DELAY = 1600
SLOW = "()=>{var o=GJMock.handle;GJMock.handle=function(b){var r=o(b);return new Promise(function(ok){setTimeout(function(){ok(r)},%d)})}}" % DELAY
async def wait_ready(page, text):
    t=time.time()
    await page.wait_for_function("t=>{var a=document.querySelector('#app');return a&&a.innerText.indexOf(t)!==-1&&!a.querySelector('.loading-page')}", arg=text, timeout=30000)
    return round((time.time()-t)*1000)
async def run(p, base, who):
    b=await p.chromium.launch(); ctx=await b.new_context(viewport={'width':390,'height':844}); page=await ctx.new_page()
    await page.goto(base+'?demo=1'); await page.wait_for_selector('#pin')
    await page.select_option('#who', who); await page.fill('#pin','1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(400)
    await page.evaluate('GJMock.approveDevices()')
    if await page.locator('button:has-text("Sign in")').count(): await page.click('button:has-text("Sign in")')
    await page.wait_for_selector('text=Hello,'); await page.wait_for_timeout(2500)
    await page.evaluate(SLOW)
    res={}
    tabs=['Apply','My month','More','Today'] + (['Approvals'] if who!='pooja' else [])
    for rnd in (1,2):
        for t in tabs:
            await page.wait_for_timeout(2500)
            t0=time.time(); await page.click(f'#tabs >> text={t}')
            key={'Apply':'Apply for leave','My month':'My month','More':'More','Today':'Hello','Approvals':'Approvals'}[t]
            await page.wait_for_function("t=>{var a=document.querySelector('#app');return a&&a.innerText.indexOf(t)!==-1&&!a.querySelector('.loading-page')}", arg=key, timeout=30000)
            res[f'{t} ({"first" if rnd==1 else "again"})']=round((time.time()-t0)*1000)
    # app opened again (already signed in): reload page (mock memory resets, so sign in again is needed in demo -> measure only from page load to Today drawn with cached me)
    await b.close(); return res
async def main():
    async with async_playwright() as p:
        for who in ['pooja','aakash']:
            for name,base in (('before','http://localhost:8790/'),('after','http://localhost:8766/')):
                r=await run(p,base,who); print(who, name, json.dumps(r))
asyncio.run(main())
