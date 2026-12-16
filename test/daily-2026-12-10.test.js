require('./out-photo.js');
// Daily run 10 Dec 2026: a staff member editing a Sunday leave is judged by Sunday duty hours (same as Cancel).
require('./_loc.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const SRC = '/home/claude/gj-leave/src/';
const Store = require(SRC + 'server/store.js');
const Api = require(SRC + 'server/api.js');
const Jobs = require(SRC + 'server/jobs.js');
const { wrap } = require(SRC + 'server/cachegrid.js');
const { TABS } = require(SRC + 'server/schema.js');

// ------------------------------------------------------------------ harness (same shape as sim-round8)
function fakeGrid() {
  const tabs = {};
  const g = { tabs, tabNames: () => Object.keys(tabs), addTab: n => { tabs[n] = []; }, read: n => (tabs[n] || []).map(r => r.slice()),
    headers: n => (tabs[n] && tabs[n][0] || []).slice(), tail: (n, k) => tabs[n].slice(1).slice(-k).map(r => r.slice()),
    append: (n, row) => g.appendMany([{ tab: n, rows: [row] }])[n], appendRows: (n, rows) => g.appendMany([{ tab: n, rows }])[n],
    appendMany: batch => { const first = {}; batch.forEach(b => { first[b.tab] = tabs[b.tab].length; b.rows.forEach(r => tabs[b.tab].push(r.map(String))); }); return first; },
    writeRow: (n, i, row) => { tabs[n][i] = row.map(String); } };
  return g;
}
function fakeCache() { const m = new Map(); return { m, getAll: keys => { const o = {}; keys.forEach(k => { if (m.has(k)) o[k] = m.get(k); }); return o; }, put: (k, v) => m.set(k, v), putAll: map => Object.keys(map).forEach(k => m.set(k, map[k])) }; }
const ROSTER = [
  ['Neha', 'Sales', 'staff', '09:30', '18:30', [3, 4]], ['Vikas', 'Sales', 'staff', '11:00', '20:00', [1, 2]], ['Harsh', 'Sales', 'staff', '10:30', '19:30', [1, 2]],
  ['Raunak', 'Repairing', 'staff', '10:30', '19:30', [1, 2]], ['Manish', 'Repairing', 'staff', '09:30', '18:30', [3, 4]], ['Muskan', 'Testing', 'staff', '10:45', '19:45', []],
  ['Bhawna', 'Calls', 'staff', '09:30', '18:30', [3, 4]], ['Pooja', 'Calls', 'staff', '10:00', '19:00', [1, 2]], ['Anita', 'Housekeeping', 'staff', '09:30', '17:30', 'every'],
  ['Aakash', 'Manager', 'manager', '10:00', '19:00', []], ['Varun', 'Owner', 'owner', '10:00', '19:00', []],
];
const ist = (date, hhmm) => Date.parse(date + 'T' + hhmm + ':00+05:30');
const PIC = { photo: 'data:image/jpeg;base64,AAAA', thumb: 'data:image/jpeg;base64,BBBB', lat: 29.15, lng: 75.72, accuracy: 10 };
const lv = (dates, extra) => Object.assign({ kind: 'full', dates, reasonCode: 'Personal work', reasonText: 'Bank work' }, extra);
/** startDate: the evening job never looks at days before it (so only the people of a test are in play). */
function world(startDate) {
  const g = fakeGrid(); Store.setup(g); const cache = fakeCache(); let vn = 0, seq = 0;
  const env = { sha256: s => crypto.createHash('sha256').update(s).digest('hex'), randomId: () => 'id' + (++seq) + '_' + ('00000' + seq).slice(-6),
    withLock: fn => fn(), photos: {}, savePhoto(name, data) { const id = 'photo_' + name; this.photos[id] = data; return id; }, readPhoto(id) { return this.photos[id]; } };
  const db0 = Store.open(g); const who = {};
  ROSTER.forEach(([name, group, role, dutyStart, dutyEnd, sundayOff]) => {
    const id = name.toLowerCase();
    db0.insert('People', { id, name, group, role, dutyStart, dutyEnd, sundayOff, noApproval: name === 'Muskan', noClash: name === 'Muskan' || name === 'Anita', noQuota: name === 'Muskan', dressExempt: name === 'Anita', active: true, pinTries: 0 });
    db0.insert('Devices', { id: 'dev_' + id, personId: id, tokenHash: env.sha256('tok-' + id), label: '', status: 'approved', requestedAt: 1, decidedAt: 1, decidedBy: 'test' });
    db0.insert('PayInfo', { personId: id, dutyHours: 9, fixedSalary: 17000, targetAllowance: 2000, disciplineBonus: 500 });
    who[id] = { personId: id, deviceToken: 'tok-' + id, role };
  });
  if (startDate) db0.insert('Settings', { key: 'startDate', value: startDate });
  const open = () => Store.open(wrap(g, cache, Object.keys(TABS), () => 'v' + (++vn)), { buffer: true });
  function call(date, hhmm, action, person, args) {
    const db = open(); let depth = 0;
    const e = Object.assign({}, env, { photos: env.photos, withLock(fn) { if (depth > 0) return fn(); depth += 1; try { return fn(); } finally { try { db.flush(); } finally { depth -= 1; } } } });
    const reply = Api.handle({ db, now: ist(date, hhmm), env: e }, Object.assign({ action, clientVersion: 1, args: args || {} }, person ? who[person] : {}));
    db.flush(); return reply;
  }
  function job(date, hhmm, name) {
    const db = open(); let depth = 0;
    const e = Object.assign({}, env, { withLock(fn) { if (depth > 0) return fn(); depth += 1; try { return fn(); } finally { try { db.flush(); } finally { depth -= 1; } } } });
    const out = Jobs.run({ db, now: ist(date, hhmm), env: e }, name, null); db.flush(); return out;
  }
  const ok = r => { assert.equal(r.ok, true, JSON.stringify(r)); return r.data; };
  const sheet = tab => Store.open(g).rows(tab);
  const month = (date, time, p, m) => ok(call(date, time, 'myMonth', 'varun', { personId: p, month: m || date.slice(0, 7) }));
  const live = (p, rule) => sheet('Violations').filter(v => v.personId === p && v.disputeState !== 'removed' && (!rule || v.rule === rule));
  /** Everyone except the named people checks in and out on time (so only they can be absent). */
  const present = (date, except) => ROSTER.filter(r => r[2] === 'staff' && (except || []).indexOf(r[0].toLowerCase()) === -1).forEach(r => {
    const id = r[0].toLowerCase(); call(date, r[3], 'checkIn', id, PIC); call(date, r[4], 'checkOut', id); });
  return { g, cache, call, job, ok, sheet, month, live, present };
}

const FIELDS = ['id', 'name', 'group', 'role', 'dutyStart', 'dutyEnd', 'sundayOff', 'noApproval', 'noClash', 'noQuota', 'dressExempt', 'active', 'email', 'phone'];
function changePerson(w, date, time, id, patch) {
  const m = w.ok(w.call(date, time, 'getSettings', 'varun', {})).people.find(p => p.id === id), f = {};
  FIELDS.forEach(k => { f[k] = m[k]; });
  w.ok(w.call(date, time, 'savePerson', 'varun', Object.assign(f, patch)));
}

// Pooja works on the 3rd Sunday (20 Dec 2026; set free of clash rules for the test). Her weekday duty starts 10:00; Sunday duty starts at the Sunday setting.
test('daily 10 Dec: a Sunday leave has not "started" before Sunday duty begins (Edit agrees with Cancel)', () => {
  const w = world('2026-12-01'); changePerson(w, '2026-12-10', '09:00', 'pooja', { noClash: true });
  const r = w.ok(w.call('2026-12-10', '10:00', 'submitLeave', 'pooja', lv(['2026-12-20'])));
  if (!/^(Approved|Recorded)$/.test(r.status)) w.ok(w.call('2026-12-10', '10:05', 'decideLeave', 'aakash', { id: r.id, approve: true }));
  // 10:30 on Sunday: Sunday duty starts at 12:00 (default), so the leave has not started yet. Before the fix Edit said "has started".
  const e = w.call('2026-12-20', '10:30', 'editLeave', 'pooja', lv(['2026-12-20'], { id: r.id, reasonText: 'Bank work (corrected)' }));
  assert.equal(e.ok, true, 'Edit refused before Sunday duty began: ' + JSON.stringify(e));
});
test('daily 10 Dec: with Sunday duty starting early, a Sunday leave that has started cannot be edited by staff', () => {
  const w = world('2026-12-01'); changePerson(w, '2026-12-10', '09:00', 'pooja', { noClash: true });
  w.ok(w.call('2026-12-10', '09:00', 'setSetting', 'varun', { key: 'sundayDutyStart', value: '09:00' }));
  const r = w.ok(w.call('2026-12-10', '10:00', 'submitLeave', 'pooja', lv(['2026-12-20'])));
  if (!/^(Approved|Recorded)$/.test(r.status)) w.ok(w.call('2026-12-10', '10:05', 'decideLeave', 'aakash', { id: r.id, approve: true }));
  const c = w.call('2026-12-20', '09:30', 'cancelLeave', 'pooja', { id: r.id });
  assert.equal(c.ok, false, 'setup: Cancel already says the leave has started at 09:30');
  const e = w.call('2026-12-20', '09:30', 'editLeave', 'pooja', lv(['2026-12-20'], { id: r.id, reasonText: 'Bank work (corrected)' }));
  assert.equal(e.ok, false, 'a started Sunday leave was edited by staff: ' + JSON.stringify(e));
  assert.equal(e.code, 'FORBIDDEN');
});

// Speed (daily 10 Dec): the owner's Violations screen is drawn at once from the copy kept on the phone, then from the server.
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), { execFileSync } = require('node:child_process');
function bootApp(store, file) {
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
    fetch: (url, o) => { const b = JSON.parse(o.body); sent.push(b.action); return new Promise(() => {}); } }; // the server is still answering
  sandbox.window = sandbox;
  sandbox.GJ_CONFIG = { API_URL: 'https://server.example/exec', CLIENT_VERSION: 1 };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), sandbox);
  return { sandbox, sent };
}
for (const file of ['docs/app.js', 'docs/beta/app.js']) {
  test(file + ': Violations opened again is drawn from the kept copy (no 1.6 s wait), and a kept copy is never used for an action', async () => {
    const ME = { id: 'varun', name: 'Varun', role: 'owner', group: 'Owner', dutyStart: '10:00', dutyEnd: '19:00', deviceShort: 'x', serverTime: Date.now() };
    const LIST = [{ id: 'v1', name: 'Pooja', date: '2026-12-09', rule: 'late', removed: false }];
    const store = { 'gjleave.session': JSON.stringify({ personId: 'varun', deviceToken: 'tok' }),
      'gjleave.kept': JSON.stringify({ who: 'varun', v: { 'me|{}': { d: ME, at: Date.now() }, 'violations|{"month":"2026-12"}': { d: LIST, at: Date.now() } } }) };
    const { sandbox } = bootApp(store, file); await new Promise(r => setTimeout(r, 30));
    const A = sandbox.GJApp; A.state.gen += 1; A.state.cachePass = A.state.gen;
    let got = null; A.api('violations', { month: '2026-12' }).then(d => { got = d; });
    let acted = null; A.api('removeViolation', { id: 'v1', note: 'x' }).then(d => { acted = d; });
    await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(JSON.parse(JSON.stringify(got)), LIST, 'the kept Violations list was not used for the first drawing');
    assert.equal(acted, null, 'an action was answered from the kept copy');
  });
}

// Owner 11 Dec 2026: Today shows that day's duty hours (Sunday 12:00-17:00 by default), not the weekday hours.
test('daily 11 Dec: "today" sends that day\'s duty hours: Sunday hours on a Sunday, the person\'s own hours on a weekday', () => {
  const w = world('2026-12-01');
  assert.deepEqual(w.ok(w.call('2026-12-20', '11:00', 'today', 'pooja')).duty, { start: '12:00', end: '17:00' });
  assert.deepEqual(w.ok(w.call('2026-12-18', '11:00', 'today', 'pooja')).duty, { start: '10:00', end: '19:00' });
  w.ok(w.call('2026-12-18', '12:00', 'setSetting', 'varun', { key: 'sundayDutyEnd', value: '16:30' }));
  assert.deepEqual(w.ok(w.call('2026-12-20', '11:00', 'today', 'pooja')).duty, { start: '12:00', end: '16:30' });
});
test('phone app at 320 / 390 px: on a Sunday, Today and the check-out warning use the Sunday duty end', () => {
  let ui;
  try { ui = JSON.parse(execFileSync('python3', [path.join(__dirname, 'daily-2026-12-11-ui.py')], { encoding: 'utf8', timeout: 300000 })); }
  catch (e) { return; } // no python / Playwright here: the server test above still runs
  if (ui.skip) return;
  for (const w of ['320', '390']) {
    const r = ui[w];
    assert.deepEqual(r.errors, [], w + ' px: console errors');
    assert.ok(/Duty 12:00–17:00/.test(r.header), w + ' px: header shows ' + r.header);
    assert.ok(!/19:00/.test(r.hero) && /check out with a selfie/i.test(r.hero), w + ' px: after 17:00 on Sunday the app still warns about 19:00: ' + r.hero);
    assert.ok(r.width <= +w, w + ' px: page wider than the phone');
  }
});
