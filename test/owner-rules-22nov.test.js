require('./out-photo.js');
// Round 15: rules and counting, the whole life of a record (recountDay, hadLeave, per-day "records only", lock). Commit 4169780, server version 9, schema 4.
// Every test states what must hold and FAILS on the code as reviewed, for the reason in its name.
// Harness copied from /home/claude/gj-leave/test/round13.test.js (Api.handle on the Sheet store with the read cache, Jobs.run).
// Run: node --test /home/claude/findings/repro-round15.test.js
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
/** Three granted emergency leaves of Raunak in November (4, 10 and 17 Nov), each asked the evening before. Returns their ids. */
function threeEmergencies(w) {
  return [['2026-11-03', '2026-11-04'], ['2026-11-09', '2026-11-10'], ['2026-11-16', '2026-11-17']].map(([ask, day]) => {
    const r = w.ok(w.call(ask, '18:00', 'submitLeave', 'raunak', lv([day])));
    assert.equal(w.ok(w.call(ask, '18:05', 'decideLeave', 'aakash', { id: r.id, approve: true })).status, 'Approved');
    return r.id;
  });
}
/** A leave asked well ahead and approved (by the system or by Aakash). Returns its id. */
function approvedLeave(w, person, dates, askDate) {
  const r = w.ok(w.call(askDate, '10:00', 'submitLeave', person, lv(dates)));
  // Changed after the review: a 4-day leave needs both approvers (the reviewer's helper stopped at Aakash and the test failed in its set-up).
  if (r.status !== 'Approved') { const a = w.ok(w.call(askDate, '10:05', 'decideLeave', 'aakash', { id: r.id, approve: true })); if (a.status !== 'Approved') assert.equal(w.ok(w.call(askDate, '10:06', 'decideLeave', 'varun', { id: r.id, approve: true })).status, 'Approved'); }
  return r.id;
}
/** Aakash confirms November, Varun locks it. */
function lockNovember(w, date) {
  w.ok(w.call(date, '10:00', 'lockMonth', 'aakash', { month: '2026-11' }));
  assert.equal(w.ok(w.call(date, '10:05', 'lockMonth', 'varun', { month: '2026-11' })).locked, true, 'setup: November is locked');
}
const absences = (w, p) => w.sheet('LeaveRequests').filter(r => r.personId === p && r.route === 'system' && r.status !== 'Cancelled').map(r => r.dates[0]);
const minutesOn = (w, p, date, kind) => w.sheet('DayMinutes').filter(m => m.personId === p && m.date === date && m.minutes > 0 && (!kind || m.kind === kind)).reduce((s, m) => s + m.minutes, 0);
const rowsOn = (w, p, d, kind) => w.sheet('DayMinutes').filter(m => m.personId === p && m.date === d && (!kind || m.kind === kind));
const FIELDS = ['id', 'name', 'group', 'role', 'dutyStart', 'dutyEnd', 'sundayOff', 'noApproval', 'noClash', 'noQuota', 'dressExempt', 'active', 'email', 'phone'];
/** Varun changes one person in Settings (all other fields as they are). */
function changePerson(w, date, time, id, patch) {
  const m = w.ok(w.call(date, time, 'getSettings', 'varun', {})).people.find(p => p.id === id), f = {};
  FIELDS.forEach(k => { f[k] = m[k]; });
  w.ok(w.call(date, time, 'savePerson', 'varun', Object.assign(f, patch)));
}

// ====================================================================================================================
// R15-1 (High) hadLeave is true only when the leave was taken back ON the day itself. A leave that covered the day for
// the WHOLE day and is taken back on a LATER day (Aakash ends the leave the next morning / corrects it afterwards)
// leaves the day's lateness "not informed": a violation for coming to work on a day of approved leave.
// ====================================================================================================================

// ===== Owner decisions of 20 Nov 2026, 23:46 IST =====
const send = (w, t, who, day) => w.call('2026-11-20', t, 'submitLeave', who, lv([day]));


// ===== Owner decisions of 22 Nov 2026 =====
const viol = (w, who) => w.sheet('Violations').filter(v => v.personId === who);
const live = (w, who) => viol(w, who).filter(v => v.disputeState !== 'removed');

test('owner 22 Nov: on Sunday everybody works 12:00-17:00; arriving at 12:05 is on time, at 12:45 is 45 min late', () => {
  const w = world('2026-11-22'); // Sunday, the 4th: Vikas works (his roster Sundays off are the 1st and 2nd)
  w.ok(w.call('2026-11-22', '12:05', 'checkIn', 'vikas', PIC));
  assert.equal(w.month('2026-11-22', '12:10', 'vikas').bank.used, 0, 'inside the 10-minute grace from 12:00');
  w.ok(w.call('2026-11-22', '12:45', 'checkIn', 'pooja', PIC));
  assert.equal(w.sheet('DayMinutes').filter(m => m.personId === 'pooja' && m.kind === 'late' && m.minutes > 0)[0].minutes, 45, 'late counted from 12:00, not from her weekday 10:00');
  w.ok(w.call('2026-11-22', '16:30', 'checkOut', 'vikas'));
  assert.equal(w.sheet('DayMinutes').filter(m => m.personId === 'vikas' && m.kind === 'early' && m.minutes > 0)[0].minutes, 30, 'early counted to 17:00');
});

test('owner 22 Nov: the Sunday hours can be changed by Varun only, and are checked', () => {
  const w = world('2026-11-22');
  assert.equal(w.call('2026-11-22', '09:00', 'setSetting', 'aakash', { key: 'sundayDutyStart', value: '11:00' }).code, 'FORBIDDEN');
  assert.equal(w.call('2026-11-22', '09:00', 'setSetting', 'varun', { key: 'sundayDutyEnd', value: '10:00' }).code, 'BLOCKED', 'end before start');
  w.ok(w.call('2026-11-22', '09:00', 'setSetting', 'varun', { key: 'sundayDutyStart', value: '11:00' }));
  w.ok(w.call('2026-11-22', '11:30', 'checkIn', 'vikas', PIC));
  assert.equal(w.sheet('DayMinutes').filter(m => m.personId === 'vikas' && m.kind === 'late' && m.minutes > 0)[0].minutes, 30);
});

test('owner 22 Nov: Varun removes any violation directly; it never comes back when the day is counted again; he can put it back', () => {
  const w = world('2026-11-20');
  w.ok(w.call('2026-11-20', '11:00', 'checkIn', 'neha', PIC)); // 90 min late, not informed: violation
  const v = live(w, 'neha')[0];
  assert.ok(v, 'set-up: a violation exists');
  assert.equal(w.call('2026-11-20', '12:00', 'removeViolation', 'aakash', { id: v.id, note: 'x' }).code, 'FORBIDDEN', 'owner only');
  assert.equal(w.call('2026-11-20', '12:00', 'removeViolation', 'varun', { id: v.id, note: '' }).code, 'REASON');
  w.ok(w.call('2026-11-20', '12:00', 'removeViolation', 'varun', { id: v.id, note: 'Trial period' }));
  assert.equal(live(w, 'neha').length, 0);
  w.ok(w.call('2026-11-20', '18:00', 'checkOut', 'neha')); // the day is counted again
  assert.equal(live(w, 'neha').length, 0, 'not recorded again');
  const list = w.ok(w.call('2026-11-20', '18:05', 'violations', 'varun', { month: '2026-11' }));
  assert.equal(list.length, 1); assert.equal(list[0].removed, true);
  assert.equal(w.call('2026-11-20', '18:05', 'violations', 'aakash', {}).code, 'FORBIDDEN');
  w.ok(w.call('2026-11-20', '18:10', 'restoreViolation', 'varun', { id: v.id, note: 'Was right after all' }));
  assert.equal(live(w, 'neha').length, 1, 'put back');
});

test('owner 22 Nov: Aakash takes back a check-in tapped by mistake; the check-out goes with it and the minutes are gone', () => {
  const w = world('2026-11-20');
  w.ok(w.call('2026-11-20', '10:30', 'checkIn', 'manish', PIC)); // 60 min late
  w.ok(w.call('2026-11-20', '10:31', 'checkOut', 'manish'));      // wrong tap
  assert.equal(w.call('2026-11-20', '10:35', 'undoCheckIn', 'neha', { personId: 'manish', date: '2026-11-20', reason: 'x' }).code, 'FORBIDDEN', 'staff cannot');
  assert.equal(w.call('2026-11-20', '10:35', 'undoCheckIn', 'aakash', { personId: 'manish', date: '2026-11-20', reason: '' }).code, 'REASON');
  w.ok(w.call('2026-11-20', '10:35', 'undoCheckIn', 'aakash', { personId: 'manish', date: '2026-11-20', reason: 'Test tap' }));
  const p = w.sheet('Punches').filter(x => x.personId === 'manish');
  assert.deepEqual(p.map(x => x.kind).sort(), ['in-void', 'out-void']);
  assert.equal(w.sheet('DayMinutes').filter(m => m.personId === 'manish' && m.minutes > 0).length, 0, 'no minutes left');
  assert.equal(live(w, 'manish').length, 0, 'its violation is withdrawn');
  w.ok(w.call('2026-11-20', '10:40', 'checkIn', 'manish', PIC)); // he can check in again
});
