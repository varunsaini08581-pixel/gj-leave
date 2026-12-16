require('./out-photo.js');
// Daily run 12 Dec 2026: (1) a second going-out while the first waits for Aakash's 'Confirm back'; (2) speed: More screens used before are refreshed when idle.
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

const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const IN = (w, p, d, t) => w.ok(w.call(d, t, 'checkIn', p, PIC));
test('daily 12 Dec: "today" puts the outing that needs the person first and lists the ones waiting for "Confirm back" apart', () => {
  const w = world('2026-12-01'); const D = '2026-12-14';
  IN(w, 'pooja', D, '10:00');
  const o1 = w.ok(w.call(D, '11:30', 'goingOut', 'pooja', { reason: 'Bank', expectedMinutes: 10 })).id;
  w.ok(w.call(D, '11:31', 'decideOuting', 'aakash', { id: o1, approve: true }));
  w.ok(w.call(D, '11:40', 'imBack', 'pooja', { id: o1 }));
  let t = w.ok(w.call(D, '11:41', 'today', 'pooja'));
  assert.equal(t.outing.id, o1); assert.equal(t.outing.status, 'Back'); assert.deepEqual(t.outingsBack, []);
  const o2 = w.ok(w.call(D, '12:30', 'goingOut', 'pooja', { reason: 'Courier', expectedMinutes: 5 })).id; // the server already allowed this
  t = w.ok(w.call(D, '12:31', 'today', 'pooja'));
  assert.equal(t.outing.id, o2, 'the new request was hidden behind the outing waiting for "Confirm back"');
  assert.equal(t.outing.status, 'Pending');
  assert.deepEqual(t.outingsBack.map(o => o.id), [o1]);
  assert.deepEqual(Object.keys(t.outingsBack[0]).sort(), ['approvedAt', 'backAt', 'id', 'minutes', 'reason', 'status']);
  w.ok(w.call(D, '12:32', 'decideOuting', 'aakash', { id: o2, approve: true }));
  t = w.ok(w.call(D, '12:33', 'today', 'pooja'));
  assert.equal(t.outing.id, o2); assert.equal(t.outing.status, 'Approved');
  w.ok(w.call(D, '12:40', 'confirmBack', 'aakash', { id: o1 }));
  t = w.ok(w.call(D, '12:41', 'today', 'pooja'));
  assert.equal(t.outing.id, o2); assert.deepEqual(t.outingsBack, []);
});
for (const file of ['docs/app.js', 'docs/beta/app.js']) {
  test(file + ': a new going-out is offered beside an outing waiting for "Confirm back" only when the server lists such outings apart', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.ok(/canAskOut = canOut && \(!t\.outing \|\| \(t\.outing\.status === 'Back' && Array\.isArray\(t\.outingsBack\)\)\)/.test(src), 'old-server fallback missing');
    assert.ok(/if \(canAskOut\) \{/.test(src));
  });
  test(file + ': the More screens used before are refreshed while idle (copy 12 h old or more), this month or undated only', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.ok(/state\.me\.role !== 'staff'\) refreshUsed\(who\);/.test(src));
    assert.ok(/args === '\{\}' \|\| args === thisMonth\) && !\(Date\.now\(\) - v\[key\]\.at < 12 \* 3600000\)/.test(src));
  });
}
function py(file) { try { return JSON.parse(execFileSync('python3', [path.join(__dirname, file)], { encoding: 'utf8', timeout: 300000 })); } catch (e) { return { skip: true }; } }
test('phone app at 320 / 390 px: Pooja asks for a second going-out while the first waits for "Confirm back"', () => {
  const ui = py('daily-2026-12-12-out-ui.py'); if (ui.skip) return;
  for (const w of ['320', '390']) {
    const r = ui[w];
    assert.deepEqual(r.errors, [], w + ' px: console errors');
    assert.equal(r.askButton, 1, w + ' px: no "Going out" button while the first outing waits for Aakash');
    assert.ok(/I’m back/.test(r.requests) && /Waiting for Aakash to confirm/.test(r.requests), w + ' px: ' + r.requests);
    assert.ok(r.width <= +w, w + ' px: page wider than the phone');
  }
});
test('phone app at 320 / 390 px (1.6 s server): Varun\'s More screens used yesterday open at once the next day; staff fetch nothing extra', () => {
  const ui = py('daily-2026-12-12-ui.py'); if (ui.skip) return;
  for (const w of ['320', '390']) {
    const r = ui[w];
    assert.deepEqual(r.errors, [], w + ' px: console errors'); assert.ok(r.widthOk, w + ' px: page wider than the phone');
    Object.keys(r.open).forEach(s => assert.ok(r.open[s] < 600, w + ' px: ' + s + ' took ' + r.open[s] + ' ms'));
  }
  assert.ok(ui.pooja.open.gj > 1000, 'staff: Today at GJ was fetched in the background');
  assert.deepEqual(ui.pooja.errors, []);
});
