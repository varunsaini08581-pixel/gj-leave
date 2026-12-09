import asyncio, json, sys
sys.argv=['x','http://localhost:8766/']
import measure
from playwright.async_api import async_playwright
async def main():
    R={'before':[], 'after':[]}
    async with async_playwright() as p:
        for i in range(int(sys_runs)):
            for k,u in (('before','http://localhost:8790/'),('after','http://localhost:8766/')):
                measure.BASE=u; R[k].append(await measure.one(p,4))
    for k in R:
        res=R[k]; med=lambda f: sorted(f(r) for r in res)[len(res)//2]
        out={f:med(lambda r:r[f]) for f in ['login_ms','today_ms','camera_ready_ms','lcp','cls','inp','jsKB','cssKB','cpu_task_ms','script_ms','layout_ms','style_ms']}
        out['tabs']={t:med(lambda r:r['tabs'][t]) for t in res[0]['tabs']}
        print(k, json.dumps(out))
import os
sys_runs=os.environ.get('RUNS','7')
asyncio.run(main())
