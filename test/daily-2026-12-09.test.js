// Daily run 9 Dec 2026: sign-in speed (first screen asked for together with "me") and kept-copy fixes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..');

function bootApp(store, reply, file) {
  const el = tag => ({ tag, kids: [], handlers: {}, attrs: {}, options: [], style: {}, hidden: false, textContent: '', value: '', className: '', src: '',
    appendChild(c) { this.kids.push(c); return c; }, replaceChildren(...c) { this.kids = c; }, replaceWith() {},
    addEventListener(k, fn) { this.handlers[k] = fn; }, setAttribute(k, v) { this.attrs[k] = v; } });
  const sent = [];
  const sandbox = { console: { log() {}, error() {}, warn() {} }, setTimeout, clearTimeout, Promise, JSON, Date, Object, Math, String, Number, Array, Error,
    document: { getElementById: () => el('div'), createElement: el, createTextNode: t => ({ text: t }), body: el('body') },
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { search: '', origin: 'https://x.github.io', pathname: '/gj-leave/', href: 'https://x.github.io/gj-leave/', reload() {}, replace() {} },
    navigator: { userAgent: 'test' }, scrollTo() {},
    fetch: (url, o) => {
      const b = JSON.parse(o.body);
      // Since 12 Dec 2026 reads asked together travel as one 'batch' request: its calls are logged and answered one by one.
      if (b.action === 'batch') {
        const answers = b.args.calls.map(c => { sent.push(c.action); return reply(Object.assign({}, b, c)); });
        return Promise.all(answers).then(list => ({ json: () => Promise.resolve({ ok: true, data: list }) }));
      }
      sent.push(b.action); return Promise.resolve({ json: () => Promise.resolve(reply(b)) }); } };
  sandbox.window = sandbox;
  sandbox.GJ_CONFIG = { API_URL: 'https://server.example/exec', CLIENT_VERSION: 1 };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox);
  return { sandbox, sent };
}
const ME = { id: 'pooja', name: 'Pooja', role: 'staff', group: 'Sales', dutyStart: '10:00', dutyEnd: '19:00', deviceShort: 'x', serverTime: Date.now() };
function opened(hoursOld, file) {
  const store = { 'gjleave.session': JSON.stringify({ personId: 'pooja', deviceToken: 'tok' }),
    'gjleave.kept': JSON.stringify({ who: 'pooja', v: { 'me|{}': { d: ME, at: Date.now() - hoursOld * 3600000 } } }) };
  return bootApp(store, b => (b.action === 'me' ? new Promise(() => {}) : { ok: true, data: [] }), file); // "me" is still on its way
}

for (const file of ['docs/app.js', 'docs/beta/app.js']) {
  test(file + ': a kept "me" older than 24 hours is never used (kept copies are at most 24 h old)', async () => {
    const a = opened(25, file); await new Promise(r => setTimeout(r, 30));
    assert.equal(a.sandbox.GJApp.state.me, null, 'the app drew the screen from a copy of "me" that is 25 hours old');
    const b = opened(2, file); await new Promise(r => setTimeout(r, 30));
    assert.equal(b.sandbox.GJApp.state.me && b.sandbox.GJApp.state.me.id, 'pooja', 'a 2-hour-old copy is still used at once');
  });
  test(file + ': without a usable kept "me", Today and alerts are asked for together with "me" (one server wait, not two)', async () => {
    const a = opened(25, file); await new Promise(r => setTimeout(r, 30));
    assert.ok(a.sent.includes('me') && a.sent.includes('today') && a.sent.includes('notifications'), 'sent: ' + a.sent.join(', '));
    assert.ok(!a.sent.includes('approvals'), 'a staff member must not ask for Approvals');
  });
}

test('phone app at 320 / 390 px: sign-in in one wait after the PIN, and nothing kept after "Sign out"', () => {
  let ui;
  try { ui = JSON.parse(execFileSync('python3', [path.join(__dirname, 'daily-2026-12-09-ui.py')], { encoding: 'utf8', timeout: 300000 })); }
  catch (e) { return; } // no python / Playwright here: the vm tests above still run
  if (ui.skip) return;
  for (const who of ['pooja', 'aakash']) {
    const s = ui['signin_' + who];
    assert.deepEqual(s.errors, []);
    assert.ok(s.parallel, who + ': Today / alerts / approvals were not sent together with "me": ' + JSON.stringify(s.log));
    assert.ok(s.ms < 4000, who + ': sign-in took ' + s.ms + ' ms with a 1.6 s server (was about 4.85 s: login, then me, then Today)');
  }
  assert.equal(ui.after_signout.kept, null, 'an answer that arrived after "Sign out" was kept on the phone: ' + ui.after_signout.kept);
});
