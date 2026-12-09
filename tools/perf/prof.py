import asyncio, collections, sys
from playwright.async_api import async_playwright
async def run(p, base):
    b=await p.chromium.launch(); ctx=await b.new_context(viewport={'width':390,'height':844}); page=await ctx.new_page()
    cdp=await ctx.new_cdp_session(page); await cdp.send('Emulation.setCPUThrottlingRate',{'rate':4})
    await page.goto(base+'?demo=1&noseed=1'); await page.wait_for_selector('#pin')
    await page.select_option('#who','pooja'); await page.fill('#pin','1234'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(500)
    await page.evaluate('GJMock.approveDevices()'); await page.click('button:has-text("Sign in")'); await page.wait_for_timeout(2500)
    await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval',{'interval':100}); await cdp.send('Profiler.start')
    await page.click('#tabs >> text=Apply'); await page.wait_for_timeout(600)
    prof=(await cdp.send('Profiler.stop'))['profile']
    nodes={n['id']:n for n in prof['nodes']}; cnt=collections.Counter(prof['samples'])
    dt=sum(prof['timeDeltas'])/max(1,len(prof['samples']))/1000
    agg=collections.Counter()
    for nid,c in cnt.items():
        f=nodes[nid]['callFrame']; agg[(f['functionName'] or '(anon)')+' '+f['url'].split('/')[-1].split('?')[0]+':'+str(f['lineNumber'])]+=c*dt
    await b.close()
    return agg
async def main():
    async with async_playwright() as p:
        for base in ['http://localhost:8766/','http://localhost:8766/beta/']:
            a=await run(p,base); print(base, 'total', round(sum(v for k,v in a.items() if '(idle)' not in k),1))
            for k,v in a.most_common(14):
                if '(idle)' in k: continue
                print('  %6.1f %s'%(v,k))
asyncio.run(main())
