// Owner 24 Nov 2026: leave notice rules from 1 Dec 2026 (2 hours; 1 hour with the original proof of illness / family emergency; accident = exception).

// Harness copied from owner-rules-22nov.test.js.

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
const grant = (w, date, time, id) => { const r = w.ok(w.call(date, time, 'decideLeave', 'aakash', { id, approve: true })); assert.equal(r.status, 'Approved'); };
const row = (w, id) => w.sheet('LeaveRequests').find(r => r.id === id);
const sick = (dates) => lv(dates, { reasonCode: 'Sick', reasonText: 'fever since morning' });

test('owner 24 Nov: November keeps the 3-hour rule; from 1 Dec 2 hours before duty is an emergency, not unannounced', () => {
  const w = world('2026-11-20');
  const nov = w.ok(w.call('2026-11-25', '08:00', 'submitLeave', 'raunak', lv(['2026-11-25']))); // 2 h 30 min before 10:30
  assert.equal(row(w, nov.id).type, 'Unannounced');
  const dec = w.ok(w.call('2026-12-02', '08:00', 'submitLeave', 'raunak', lv(['2026-12-02'])));
  assert.equal(row(w, dec.id).type, 'Emergency');
  const p = w.ok(w.call('2026-12-03', '09:00', 'previewLeave', 'raunak', lv(['2026-12-03'])));
  assert.equal(p.type, 'Unannounced'); assert.ok(p.warnings.some(x => /Less than 2 hours notice/.test(x)), p.warnings.join(' | '));
});

test('owner 24 Nov: ill and informed 1 h 30 min before duty: unannounced until Aakash marks the original proof; then an emergency leave and the violation is withdrawn', () => {
  const w = world('2026-11-20');
  const p = w.ok(w.call('2026-12-02', '09:00', 'previewLeave', 'raunak', sick(['2026-12-02'])));
  assert.ok(p.proofWindow && p.warnings.some(x => /ORIGINAL proof/.test(x)), p.warnings.join(' | '));
  const r = w.ok(w.call('2026-12-02', '09:00', 'submitLeave', 'raunak', sick(['2026-12-02'])));
  if (row(w, r.id).status !== 'Approved') grant(w, '2026-12-02', '09:10', r.id);
  assert.equal(w.live('raunak', 'unannounced-leave').length, 1, 'unannounced while no proof');
  const view = w.ok(w.call('2026-12-02', '09:20', 'staffLeaves', 'aakash')).find(x => x.id === r.id);
  assert.equal(view.proofRuleHours, 1); assert.equal(view.noticeException, '');
  assert.equal(w.call('2026-12-02', '12:00', 'markLeaveException', 'raunak', { id: r.id, kind: 'proof', note: 'x' }).ok, false, 'staff cannot');
  assert.equal(w.call('2026-12-02', '12:00', 'markLeaveException', 'aakash', { id: r.id, kind: 'proof', note: '' }).ok, false, 'a note is required');
  const m = w.ok(w.call('2026-12-04', '12:00', 'markLeaveException', 'aakash', { id: r.id, kind: 'proof', note: 'Doctor prescription seen (original)' }));
  assert.equal(m.type, 'Emergency'); assert.equal(row(w, r.id).emergencyNo, 1);
  assert.equal(w.live('raunak', 'unannounced-leave').length, 0, 'violation withdrawn');
  assert.equal(w.call('2026-12-04', '12:05', 'markLeaveException', 'aakash', { id: r.id, kind: '', note: 'mistake' }).ok, false, 'only Varun takes it back');
  w.ok(w.call('2026-12-04', '12:10', 'markLeaveException', 'varun', { id: r.id, kind: '', note: 'proof was a photocopy' }));
  assert.equal(row(w, r.id).type, 'Unannounced'); assert.equal(w.live('raunak', 'unannounced-leave').length, 1, 'back');
});

test('owner 24 Nov: the proof rule needs at least 1 hour notice, illness / family emergency, and a December day; an accident is a full exception (also for an absence)', () => {
  const w = world('2026-11-20');
  const late = w.ok(w.call('2026-12-02', '10:00', 'submitLeave', 'raunak', sick(['2026-12-02']))); // 30 min before
  if (row(w, late.id).status !== 'Approved') grant(w, '2026-12-02', '10:05', late.id);
  const f = w.call('2026-12-02', '12:00', 'markLeaveException', 'aakash', { id: late.id, kind: 'proof', note: 'prescription' });
  assert.equal(f.ok, false); assert.match(f.message, /less than 1 hour/);
  const per = w.ok(w.call('2026-12-03', '09:00', 'submitLeave', 'vikas', lv(['2026-12-03']))); // Personal work, 2 h before 11:00 = emergency already
  assert.equal(row(w, per.id).type, 'Emergency');
  const nov = w.ok(w.call('2026-11-25', '09:00', 'submitLeave', 'neha', sick(['2026-11-25'])));
  if (row(w, nov.id).status !== 'Approved') grant(w, '2026-11-25', '09:05', nov.id);
  assert.match(w.call('2026-11-25', '12:00', 'markLeaveException', 'aakash', { id: nov.id, kind: 'proof', note: 'x' }).message, /start on 1 Dec/);
  // accident: no violation, not one of the 2 emergencies
  w.ok(w.call('2026-12-02', '12:10', 'markLeaveException', 'aakash', { id: late.id, kind: 'accident', note: 'bike accident on the way to the shop' }));
  assert.equal(row(w, late.id).type, 'Exception'); assert.equal(w.live('raunak', 'unannounced-leave').length, 0);
  const e2 = w.ok(w.call('2026-12-07', '08:00', 'submitLeave', 'raunak', lv(['2026-12-08'])));
  if (row(w, e2.id).status !== 'Approved') grant(w, '2026-12-07', '08:10', e2.id);
  assert.equal(row(w, e2.id).emergencyNo, 1, 'the accident is not counted as an emergency');
});

test('owner 24 Nov: absent without any message, then the accident is known: Aakash marks it and the absence earns no violation', () => {
  const w = world('2026-12-09');
  w.present('2026-12-09', ['manish']); w.job('2026-12-09', '23:30', 'endOfDay');
  const ab = w.sheet('LeaveRequests').find(r => r.personId === 'manish' && r.route === 'system' && r.dates[0] === '2026-12-09');
  assert.ok(ab, 'absence recorded'); assert.equal(w.live('manish', 'absent-no-request').length, 1);
  w.ok(w.call('2026-12-10', '10:00', 'markLeaveException', 'aakash', { id: ab.id, kind: 'accident', note: 'admitted to hospital after an accident' }));
  assert.equal(w.live('manish', 'absent-no-request').length, 0, 'no violation for the accident');
});
