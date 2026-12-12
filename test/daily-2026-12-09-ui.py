# Daily run 9 Dec 2026: sign-in speed and the kept copy at sign-out (python3 + Playwright, demo mode on 127.0.0.1 only).
# Prints one JSON object. Used by daily-2026-12-09.test.js; can be run alone.
import subprocess, time, sys, json, os
try:
    from playwright.sync_api import sync_playwright
except Exception:
    print(json.dumps({'skip': 'playwright is not installed'})); sys.exit(0)
DOCS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs')
PORT = 8877
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '--directory', DOCS], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
# Every server call answers after `ms` (per action, default 1600), like the real Apps Script round trip. The log has [action, sent, answered].
SLOW = """(cfg)=>{window.__log=[];var o=GJMock.handle;GJMock.handle=function(b){var t0=performance.now(),r;try{r=o(b)}catch(e){r=Promise.reject(e)}
  var ms=(cfg[b.action]!=null?cfg[b.action]:cfg['*']);return new Promise(function(ok,no){setTimeout(function(){(b.action==='batch'?b.args.calls.map(function(c){return c.action}):[b.action]).forEach(function(a){window.__log.push([a,Math.round(t0),Math.round(performance.now())])});Promise.resolve(r).then(ok,no)},ms)})}}"""
out = {}
def page(p, w=390):
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': w, 'height': 740})
    ctx.route('**/*', lambda r: r.continue_() if '127.0.0.1' in r.request.url else r.abort())
    pg = ctx.new_page(); pg.set_default_timeout(15000)
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://127.0.0.1:%d/?demo=1' % PORT); pg.wait_for_selector('#pin')
    return b, pg, errs
def first_signin(pg, who):
    pg.select_option('#who', who); pg.fill('#pin', '1234'); pg.click('button:has-text("Sign in")'); pg.wait_for_timeout(300)
    pg.evaluate('GJMock.approveDevices()'); pg.click('button:has-text("Sign in")'); pg.wait_for_selector('text=Hello,'); pg.wait_for_timeout(800)
def sign_out(pg):
    pg.click('#tabs >> text=More'); pg.wait_for_selector('button:has-text("Sign out")'); pg.click('button:has-text("Sign out")'); pg.wait_for_selector('#pin')
def timed_signin(pg):
    pg.fill('#pin', '1234'); pg.evaluate(SLOW, {'*': 1600})
    t0 = time.time(); pg.click('button:has-text("Sign in")')
    pg.wait_for_function("()=>{var a=document.querySelector('#app');return a&&a.innerText.indexOf('Hello,')!==-1&&!a.classList.contains('stale')}")
    return round((time.time() - t0) * 1000), pg.evaluate('window.__log')
try:
    with sync_playwright() as p:
        # 1. Sign-in: Today and alerts are asked for together with "me" (one 1.6 s wait after the PIN, not two).
        for who in ('pooja', 'aakash'):
            b, pg, errs = page(p, 320 if who == 'pooja' else 390)
            first_signin(pg, who); sign_out(pg)
            ms, log = timed_signin(pg)
            t = {a: s for a, s, e in log}
            out['signin_' + who] = {'ms': ms, 'log': log, 'errors': errs,
                'parallel': all(k in t and t[k] < t['me'] + 200 for k in (['today', 'notifications'] + (['approvals'] if who == 'aakash' else [])))}
            b.close()
        # 2. An answer that arrives after "Sign out" must not be kept on the phone (kept copies are cleared at sign-out).
        b, pg, errs = page(p)
        first_signin(pg, 'pooja')
        pg.click('#tabs >> text=More'); pg.wait_for_selector('button:has-text("Sign out")')
        pg.evaluate(SLOW, {'*': 0, 'myRestrictions': 2500})
        pg.evaluate("()=>{GJApp.api('myRestrictions').catch(function(){})}")  # e.g. the idle prefetch or an auto refresh still on its way
        pg.click('button:has-text("Sign out")'); pg.wait_for_selector('#pin'); pg.wait_for_timeout(3500)
        kept = pg.evaluate("localStorage.getItem('gjleave.demo.kept')")
        out['after_signout'] = {'kept': kept, 'errors': errs}
        b.close()
finally:
    srv.terminate()
print(json.dumps(out))
