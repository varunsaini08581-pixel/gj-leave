// Owner 26 Nov 2026: Varun or Aakash send staff home early. Harness copied from owner-rules-22nov.test.js.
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
function fakeCache() { const m = new Map(); return { getAll: keys => { const o = {}; keys.forEach(k => { if (m.has(k)) o[k] = m.get(k); }); return o; }, put: (k, v) => m.set(k, v), putAll: map => Object.keys(map).forEach(k => m.set(k, map[k])) }; }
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
  return { g, call, job, ok, sheet, month, live, present };
}

// ------------------------------------------------------------------ owner 26 Nov 2026: send home early
const OUTP = { photo: 'data:image/jpeg;base64,OUTP', lat: 29.15, lng: 75.72, accuracy: 10 };
const live = (w, who) => w.sheet('DayMinutes').filter(r => r.personId === who && +r.minutes > 0);

test('26 Nov: Aakash sends Harsh and Neha home at 17:00; their early minutes are not counted and they are told', () => {
  const w = world('2026-11-20');
  w.ok(w.call('2026-11-26', '10:30', 'checkIn', 'harsh', PIC));
  w.ok(w.call('2026-11-26', '09:30', 'checkIn', 'neha', PIC));
  w.ok(w.call('2026-11-26', '11:00', 'checkIn', 'vikas', PIC));
  const list = w.ok(w.call('2026-11-26', '16:59', 'inShopNow', 'aakash', {}));
  assert.deepEqual(list.map(x => x.personId).sort(), ['harsh', 'neha', 'vikas']);
  const r = w.ok(w.call('2026-11-26', '17:00', 'sendHomeEarly', 'aakash', { personIds: ['harsh', 'neha'], reason: 'Shop closing early' }));
  assert.deepEqual(r.done.sort(), ['Harsh', 'Neha']); assert.deepEqual(r.skipped, []);
  const outs = w.sheet('Punches').filter(p => p.kind === 'out');
  assert.equal(outs.length, 2); assert.ok(outs.every(p => p.flag === 'sent-home-early' && p.enteredBy === 'aakash'));
  assert.equal(live(w, 'harsh').length, 0); assert.equal(live(w, 'neha').length, 0);
  assert.equal(w.sheet('Notifications').filter(n => n.kind === 'checkout' && (n.to === 'harsh' || n.to === 'neha')).length, 2);
  assert.equal(w.sheet('Notifications').filter(n => n.kind === 'checkout' && (n.to === 'aakash' || n.to === 'varun')).length, 0); // no "away from shop" alert
  assert.deepEqual(w.ok(w.call('2026-11-26', '17:01', 'inShopNow', 'varun', {})).map(x => x.personId), ['vikas']);
  // Vikas leaving at 17:00 on his own is still counted as early
  w.ok(w.call('2026-11-26', '17:05', 'checkOut', 'vikas', OUTP));
  assert.ok(live(w, 'vikas').some(r => r.kind === 'early'));
});

test('26 Nov: staff cannot send anyone home; a reason and a person are needed; already out or not in are skipped', () => {
  const w = world('2026-11-20');
  w.ok(w.call('2026-11-26', '10:30', 'checkIn', 'harsh', PIC));
  assert.equal(w.call('2026-11-26', '17:00', 'sendHomeEarly', 'neha', { personIds: ['harsh'], reason: 'x' }).code, 'FORBIDDEN');
  assert.equal(w.call('2026-11-26', '17:00', 'inShopNow', 'neha', {}).code, 'FORBIDDEN');
  assert.equal(w.call('2026-11-26', '17:00', 'sendHomeEarly', 'varun', { personIds: ['harsh'], reason: ' ' }).code, 'REASON');
  assert.equal(w.call('2026-11-26', '17:00', 'sendHomeEarly', 'varun', { personIds: [], reason: 'x' }).code, 'BLOCKED');
  const r = w.ok(w.call('2026-11-26', '17:00', 'sendHomeEarly', 'varun', { personIds: ['harsh', 'neha'], reason: 'Festival' }));
  assert.deepEqual(r.done, ['Harsh']); assert.deepEqual(r.skipped, ['Neha']);
  const again = w.ok(w.call('2026-11-26', '17:10', 'sendHomeEarly', 'varun', { personIds: ['harsh'], reason: 'Festival' }));
  assert.deepEqual(again.done, []); assert.deepEqual(again.skipped, ['Harsh']);
});

test('26 Nov: a send-home check-out taken back by mistake counts normally when the person then leaves on his own', () => {
  const w = world('2026-11-20');
  w.ok(w.call('2026-11-26', '10:30', 'checkIn', 'harsh', PIC));
  w.ok(w.call('2026-11-26', '17:00', 'sendHomeEarly', 'aakash', { personIds: ['harsh'], reason: 'Shop closing early' }));
  w.ok(w.call('2026-11-26', '17:02', 'undoCheckOut', 'aakash', { personId: 'harsh', date: '2026-11-26', reason: 'Wrong person' }));
  w.ok(w.call('2026-11-26', '18:00', 'checkOut', 'harsh', OUTP));
  assert.ok(live(w, 'harsh').some(r => r.kind === 'early'));
});
