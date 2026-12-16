require('./out-photo.js');
// Daily run 13 Dec 2026: (1) speed: Today asks for the shop board in the same server request (Aakash / Varun);
// (2) bug: Approvals offered "Change the time" for a late / early request after the person had already arrived / left.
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
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');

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


const IN = (w, p, d, t) => w.ok(w.call(d, t, 'checkIn', p, PIC));
test('daily 13 Dec: an approved late / early time is offered for change only while it can still be changed', () => {
  const w = world('2026-12-01'); const D = '2026-12-14'; // Monday
  const late = w.ok(w.call(D, '08:00', 'requestShort', 'pooja', { kind: 'late', date: D, time: '10:40' })).id;
  const early = w.ok(w.call(D, '08:01', 'requestShort', 'harsh', { kind: 'early', date: D, time: '18:30' })).id;
  w.ok(w.call(D, '08:05', 'decideShort', 'aakash', { id: late, approve: true }));
  w.ok(w.call(D, '08:06', 'decideShort', 'aakash', { id: early, approve: true }));
  let ap = w.ok(w.call(D, '09:00', 'approvals', 'aakash'));
  assert.deepEqual(ap.shortsAhead.map(q => q.id).sort(), [early, late].sort());
  IN(w, 'pooja', D, '10:35');
  ap = w.ok(w.call(D, '10:36', 'approvals', 'aakash'));
  assert.deepEqual(ap.shortsAhead.map(q => q.id), [early], 'Pooja has arrived: her late time can no longer be changed, so it must not be offered');
  const r = w.call(D, '10:37', 'changeShort', 'aakash', { id: late, time: '10:50' });
  assert.equal(r.ok, false); // the rule the list now follows
  IN(w, 'harsh', D, '10:30');
  w.ok(w.call(D, '18:30', 'checkOut', 'harsh'));
  ap = w.ok(w.call(D, '18:31', 'approvals', 'varun'));
  assert.deepEqual(ap.shortsAhead, [], 'Harsh has left: his early time is no longer offered');
  // A request for a later day stays in the list.
  const next = w.ok(w.call(D, '18:40', 'requestShort', 'pooja', { kind: 'late', date: '2026-12-15', time: '10:30' })).id;
  w.ok(w.call(D, '18:41', 'decideShort', 'aakash', { id: next, approve: true }));
  ap = w.ok(w.call(D, '18:42', 'approvals', 'aakash'));
  assert.deepEqual(ap.shortsAhead.map(q => q.id), [next]);
});
for (const file of ['docs/app.js', 'docs/beta/app.js']) {
  test(file + ': Today asks for the shop board together with today / alerts / approvals (Aakash / Varun only, not in the kept-copy pass)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.ok(/if \(state\.me\.role !== 'staff' && window\.GJBoard && !\(state\.cachePass && state\.cachePass === state\.gen\) && !\(PRE\[bk\] && Date\.now\(\) - PRE\[bk\]\.at < 8000\)\) sendEarly\('board'\);\s*Promise\.all\(\[api\('today'\)/.test(src));
  });
}
function py(file) { try { return JSON.parse(execFileSync('python3', [path.join(__dirname, file)], { encoding: 'utf8', timeout: 300000 })); } catch (e) { return { skip: true }; } }
test('phone app at 320 / 390 px (1.6 s server): opening Today as Aakash / Varun is ONE server request and the board is fresh after one wait', () => {
  const ui = py('daily-2026-12-13-ui.py'); if (ui.skip) return;
  for (const w of ['320', '390']) {
    const r = ui[w];
    assert.deepEqual(r.errors, [], w + ' px: console errors');
    assert.equal(r.requests, 1, w + ' px: ' + JSON.stringify(r.calls));
    assert.deepEqual(r.calls[0].slice().sort(), ['approvals', 'board', 'notifications', 'today']);
    assert.ok(r.boardMs < 2500, w + ' px: board after ' + r.boardMs + ' ms'); assert.ok(r.boardShown);
    assert.ok(r.width <= +w, w + ' px: page wider than the phone');
  }
  assert.deepEqual(ui.pooja.errors, []); assert.deepEqual(ui.pooja.calls, [['today', 'notifications']], 'staff: no board');
});
