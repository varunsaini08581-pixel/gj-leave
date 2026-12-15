// Daily run 16 Dec 2026: (1) speed: the app's own files (address = hash of the content) are kept on the phone by the
// service worker, so opening the app asks the network for index.html only; (2) speed: another month / day of Calendar,
// Month report, Violations and Today at GJ answers the tap at once; (3) bug: the shop board showed the whole staff as
// "Not in yet – late" on a shop-closed day, and a person working on a roster Sunday off as "Roster off" (away).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), { execFileSync } = require('node:child_process');
const { webcrypto, createHash } = require('node:crypto');
const { seed } = require('./helpers.js');
const Admin = require('../src/server/admin.js'), Views = require('../src/server/views.js');
const sha = b => createHash('sha256').update(b).digest('hex').slice(0, 10);

// The real sw.js with a small stand-in for the browser's cache and network.
function worker(dir) {
  const on = {}, store = new Map(), net = {}, asked = [];
  const cache = { match: async u => { const r = store.get(String(u.url || u)); return r && r.clone(); }, put: async (u, r) => { store.set(String(u.url || u), r); },
    keys: async () => [...store.keys()].map(url => ({ url })), delete: async r => store.delete(r.url || r) };
  const self = { location: { origin: 'https://x.test' }, addEventListener: (n, f) => { on[n] = f; }, skipWaiting() {}, clients: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', dir, 'sw.js'), 'utf8'), { self, URL, Response, Uint8Array, Array, Promise, crypto: webcrypto, caches: { open: async () => cache },
    fetch: async r => { asked.push(r.url); const body = net[r.url]; if (body === undefined) throw new TypeError('offline'); const res = new Response(body.text || body, { status: body.status || 200 }); Object.defineProperty(res, 'type', { value: 'basic' }); const c = res.clone.bind(res); res.clone = () => { const y = c(); Object.defineProperty(y, 'type', { value: 'basic' }); return y; }; return res; } });
  const get = async (url, o) => {
    let answer = null; const waits = [];
    on.fetch(Object.assign({ request: Object.assign({ url, method: 'GET', mode: 'no-cors' }, o), respondWith: p => { answer = p; }, waitUntil: p => waits.push(p) }));
    const res = answer && await answer; await Promise.all(waits); return res && res.text();
  };
  return { get, net, asked, store };
}
for (const dir of ['docs', 'docs/beta']) {
  test(dir + '/sw.js: a file is kept only when its content matches its address; a new release replaces it; nothing else is kept', async () => {
    const w = worker(dir), one = 'https://x.test/a/app.js?v=' + sha('one'), two = 'https://x.test/a/app.js?v=' + sha('two'), css = 'https://x.test/a/styles.css?v=' + sha('css');
    w.net[one] = 'one'; w.net[css] = 'css';
    assert.equal(await w.get(one), 'one'); assert.equal(await w.get(one), 'one'); assert.equal(await w.get(css), 'css');
    assert.deepEqual(w.asked, [one, css], 'the second time it comes from the phone');
    w.net[two] = 'one';                                     // half-published release: the new address still gives the old file
    assert.equal(await w.get(two), 'one'); assert.equal(w.store.has(two), false, 'a wrong copy is never kept');
    w.net[two] = 'two';
    assert.equal(await w.get(two), 'two'); assert.equal(w.store.has(two), true); assert.equal(w.store.has(one), false, 'the earlier version goes'); assert.equal(w.store.has(css), true);
    const bad = 'https://x.test/a/push.js?v=' + sha('404'); w.net[bad] = { text: '404', status: 404 }; await w.get(bad); assert.equal(w.store.has(bad), false, 'an error page is never kept');
    const before = w.store.size;
    for (const url of ['https://x.test/a/config.js', 'https://x.test/a/mock-server.js', 'https://other.test/app.js?v=0123456789', 'https://x.test/a/?u=1', 'https://x.test/a/app.js?v=x'])
      assert.equal(await w.get(url), null, url + ' is left to the browser');
    assert.equal(await w.get(one, { method: 'POST' }), null);
    assert.equal(w.store.size, before);
    const gone = 'https://x.test/a/icons.js?v=0123456789'; await assert.rejects(w.get(gone), /offline/, 'no network and not kept: an ordinary load error, as before');
  });
  test(dir + ': every script and style of the app has an address the worker can check', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', dir, 'index.html'), 'utf8'), all = html.match(/[a-z-]+\.(?:js|css)\?v=[0-9a-f]+/g);
    assert.ok(all.length >= 9);
    all.forEach(x => { const [name, v] = x.split('?v='); assert.equal(v, sha(fs.readFileSync(path.join(__dirname, '..', dir, name))), name); });
  });
  test(dir + ': what the board says on a closed day and on a roster Sunday off, also with an older server', () => {
    const m = fs.readFileSync(path.join(__dirname, '..', dir, 'app-admin.js'), 'utf8').match(/  function boardState\(p, closed\) \{[\s\S]*?\n  \}\n/); assert.ok(m);
    const f = new Function(m[0] + '; return boardState;')(), late = 'Not in yet – late';
    assert.equal(f({ state: late, lateMinutes: 25 }, false), late); assert.equal(f({ state: 'Not in yet', lateMinutes: 0 }, false), 'Not in yet');
    assert.equal(f({ state: late, lateMinutes: 0 }, true), 'Shop closed'); assert.equal(f({ state: 'Not in yet', lateMinutes: 0 }, true), 'Shop closed');
    assert.equal(f({ state: late, lateMinutes: 0 }, undefined), 'Shop closed', 'older server: no "closed" field');
    assert.equal(f({ state: 'In', checkInAt: 1, lateMinutes: 0 }, true), 'In'); assert.equal(f({ state: 'On leave', lateMinutes: 0 }, true), 'On leave');
    assert.equal(f({ state: 'Roster off' }), 'Roster off'); assert.equal(f({ state: 'Roster off', checkInAt: 1 }), 'In');
    assert.equal(f({ state: 'Roster off', checkInAt: 1, outSince: 2 }), 'Out right now'); assert.equal(f({ state: 'Roster off', checkInAt: 1, checkOutAt: 2 }), 'Checked out');
  });
}
test('server: the board says when the shop is closed that day (added field; the rest of the answer is unchanged)', () => {
  const s = seed(), D = '2026-11-25', varun = s.actor('Varun');
  Admin.setSetting(s.ctx('2026-11-21', '10:00'), varun, 'closedDays', [D]);
  const b = Views.board(s.ctx(D, '12:00'), varun);
  assert.equal(b.closed, true); assert.ok(b.people.every(p => p.lateMinutes === 0));
  const open = Views.board(s.ctx('2026-11-26', '12:00'), varun);
  assert.equal(open.closed, false); assert.ok(open.people.some(p => p.lateMinutes > 10));
});
test('phone app at 320 / 390 px: the board, month changes and opening the app again', () => {
  let ui; try { ui = JSON.parse(execFileSync('python3', [path.join(__dirname, 'daily-2026-12-16-ui.py')], { encoding: 'utf8', timeout: 300000, stdio: 'pipe' })); } catch (e) { if (!/No module named .playwright/.test(String(e.stderr))) throw e; return; }
  for (const w of ['320', '390']) {
    const r = ui[w];
    assert.deepEqual(r.errors, [], w + ' px: console errors');
    assert.deepEqual(r.closed.chips, ['Shop closed'], w); assert.equal(r.closed.late, '0', w + ': nobody is late on a closed day');
    assert.ok(/·\s*roster Sunday off/.test(r.roster.text) && r.roster.chip === 'In', w + ': ' + JSON.stringify(r.roster));
    for (const k of ['Calendar', 'Month report', 'Violations: remove or put back']) {
      assert.ok(r.turn[k].first < 600 && r.turn[k].again < 600, w + ' ' + k + ': the tap answers at once, not after the server (1.2 s): ' + JSON.stringify(r.turn[k]));
      assert.equal(r.turn[k].fresh, true, w + ' ' + k);
    }
    assert.ok(r.width <= +w, w + ' px: page wider than the phone');
  }
  assert.deepEqual(ui.files, ['index.html'], 'opening the app again asks the network for index.html only');
  assert.equal(ui.release, 'new', 'a new release is used at the very next opening');
});
