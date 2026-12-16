// Owner 12 Dec 2026: Aakash / Varun can change the time of a late / early request (Pooja approved for 17:00 by mistake).
require('./_loc.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const SRC = __dirname + '/../src/';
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



test('an approved early leaving can be moved from 17:00 to 17:30 by Aakash; Pooja is told', () => {
  const w = world('2026-12-01');
  w.call('2026-12-14', '10:00', 'checkIn', 'pooja', PIC);
  const id = w.ok(w.call('2026-12-14', '10:20', 'requestShort', 'pooja', { kind: 'early', date: '2026-12-14', time: '17:00' })).id;
  w.ok(w.call('2026-12-14', '10:30', 'decideShort', 'aakash', { id, approve: true }));
  const ap = w.ok(w.call('2026-12-14', '10:40', 'approvals', 'aakash', {}));
  assert.equal(ap.shortsAhead.length, 1); assert.equal(ap.shorts.length, 0);
  const r = w.ok(w.call('2026-12-14', '12:48', 'changeShort', 'aakash', { id, time: '17:30', reason: 'Approved for the wrong time' }));
  assert.equal(r.time, '17:30'); assert.equal(r.minutes, 90);
  const row = w.sheet('ShortRequests').find(q => q.id === id);
  assert.equal(row.time, '17:30'); assert.equal(row.status, 'Approved'); assert.match(row.note, /17:00 to 17:30 by Aakash/);
  assert.ok(w.sheet('Notifications').some(n => n.to === 'pooja' && /time changed to 17:30/.test(n.title)));
  const t = w.ok(w.call('2026-12-14', '12:50', 'today', 'pooja', {}));
  assert.equal(t.shorts[0].time, '17:30');
  // She leaves at 17:30: no unannounced early leaving.
  w.ok(w.call('2026-12-14', '17:30', 'checkOut', 'pooja', PIC));
  assert.equal(w.live('pooja').length, 0, JSON.stringify(w.live('pooja')));
});

test('a waiting request is approved at the new time; checks still apply', () => {
  const w = world('2026-12-01');
  const id = w.ok(w.call('2026-12-14', '09:00', 'requestShort', 'pooja', { kind: 'early', date: '2026-12-14', time: '17:15' })).id;
  const r = w.ok(w.call('2026-12-14', '09:10', 'changeShort', 'varun', { id, time: '17:30' }));
  assert.equal(r.status, 'Approved');
  assert.equal(w.call('2026-12-14', '09:11', 'changeShort', 'pooja', { id, time: '18:00' }).code, 'FORBIDDEN');
  assert.equal(w.call('2026-12-14', '09:12', 'changeShort', 'aakash', { id, time: '19:30' }).ok, false); // after duty end
  assert.equal(w.call('2026-12-14', '09:12', 'changeShort', 'aakash', { id, time: '16:30' }).ok, false); // more than 2 hours
  assert.equal(w.call('2026-12-14', '09:12', 'changeShort', 'aakash', { id, time: '17:30' }).ok, false); // same time
});

test('once the person has left, the time cannot be changed this way', () => {
  const w = world('2026-12-01');
  w.call('2026-12-14', '10:00', 'checkIn', 'pooja', PIC);
  const id = w.ok(w.call('2026-12-14', '10:20', 'requestShort', 'pooja', { kind: 'early', date: '2026-12-14', time: '17:00' })).id;
  w.ok(w.call('2026-12-14', '10:30', 'decideShort', 'aakash', { id, approve: true }));
  w.ok(w.call('2026-12-14', '17:00', 'checkOut', 'pooja', PIC));
  assert.equal(w.call('2026-12-14', '17:05', 'changeShort', 'aakash', { id, time: '17:30' }).code, 'BLOCKED');
});

test('two people of Calls away together: staff are stopped, Aakash can override (leave and early leaving); Varun is told', () => {
  const w = world('2026-12-01');
  w.ok(w.call('2026-12-15', '09:00', 'overrideLeave', 'varun', { forPersonId: 'bhawna', kind: 'full', dates: ['2026-12-18'], reasonCode: 'Personal work', reasonText: 'x', overrideReason: 'setup' }));
  const staff = w.call('2026-12-15', '10:00', 'submitLeave', 'pooja', lv(['2026-12-18']));
  assert.equal(staff.ok === true && staff.data.status === 'Approved', false, JSON.stringify(staff));
  assert.equal(w.call('2026-12-15', '10:01', 'overrideLeave', 'pooja', { forPersonId: 'pooja', kind: 'full', dates: ['2026-12-18'], reasonCode: 'Personal work', reasonText: 'x', overrideReason: 'me' }).code, 'FORBIDDEN');
  assert.equal(w.call('2026-12-15', '10:01', 'overrideShort', 'pooja', { forPersonId: 'pooja', kind: 'early', date: '2026-12-18', time: '17:30', overrideReason: 'me' }).code, 'FORBIDDEN');
  const early = w.call('2026-12-15', '10:02', 'requestShort', 'pooja', { kind: 'early', date: '2026-12-18', time: '17:30' });
  assert.equal(early.ok, false, 'the clash rule stops the staff member');
  const r = w.ok(w.call('2026-12-15', '10:05', 'overrideShort', 'aakash', { forPersonId: 'pooja', kind: 'early', date: '2026-12-18', time: '17:30', overrideReason: 'Both needed at the bank' }));
  assert.equal(r.status, 'Approved');
  assert.equal(w.call('2026-12-15', '10:05', 'overrideShort', 'aakash', { forPersonId: 'pooja', kind: 'early', date: '2026-12-18', time: '17:30', overrideReason: '' }).code, 'REASON');
  const lr = w.ok(w.call('2026-12-15', '10:06', 'overrideLeave', 'aakash', { forPersonId: 'pooja', kind: 'full', dates: ['2026-12-19'], reasonCode: 'Personal work', reasonText: 'x', overrideReason: 'Wedding' }));
  assert.equal(lr.status, 'Approved');
  const toVarun = w.sheet('Notifications').filter(n => n.to === 'varun' && /Override by Aakash/.test(n.title));
  assert.equal(toVarun.length, 2);
  assert.ok(w.sheet('Notifications').some(n => n.to === 'pooja' && /Early leaving approved/.test(n.title)));
});
