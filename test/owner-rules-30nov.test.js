// Owner 30 Nov 2026: restrictions only Varun can lift, and "nobody away" time windows. Harness copied from owner-rules-22nov.test.js.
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

// ------------------------------------------------------------------ owner 30 Nov 2026
const half = (date, start) => ({ kind: 'half', dates: [date], halfStart: start, reasonCode: 'Personal work', reasonText: 'Bank work' });
const full = (dates) => ({ kind: 'full', dates, reasonCode: 'Personal work', reasonText: 'Bank work' });

test('30 Nov: a "No leave" day: staff cannot send it, Aakash cannot enter it, only Varun can override', () => {
  const w = world('2026-11-20');
  w.ok(w.call('2026-12-01', '12:00', 'saveRestriction', 'varun', { from: '2026-12-10', to: '2026-12-10', note: 'Audit day', rule: 'no-leave' }));
  assert.equal(w.call('2026-12-01', '12:05', 'submitLeave', 'neha', full(['2026-12-10'])).code, 'BLOCKED');
  assert.equal(w.call('2026-12-01', '12:06', 'submitLeave', 'aakash', Object.assign(full(['2026-12-10']), { forPersonId: 'neha' })).code, 'BLOCKED');
  assert.equal(w.call('2026-12-01', '12:07', 'overrideLeave', 'aakash', { forPersonId: 'neha', kind: 'full', dates: ['2026-12-10'], overrideReason: 'x' }).code, 'BLOCKED'); // 12 Dec: Aakash may override a clash, never Varun's restriction
  w.ok(w.call('2026-12-01', '12:08', 'overrideLeave', 'varun', { forPersonId: 'neha', kind: 'full', dates: ['2026-12-10'], overrideReason: 'Wedding in the family' }));
});

test('30 Nov: a 15:00-16:00 meeting window blocks full days, half days that touch it, late / early / going out that touch it', () => {
  const w = world('2026-11-20');
  assert.equal(w.call('2026-12-01', '12:00', 'saveRestriction', 'aakash', { from: '2026-12-10', to: '2026-12-10', note: 'Meeting', rule: 'violation', fromTime: '16:00', toTime: '15:00' }).code, 'BLOCKED');
  w.ok(w.call('2026-12-01', '12:00', 'saveRestriction', 'aakash', { from: '2026-12-10', to: '2026-12-10', note: 'Meeting', rule: 'violation', fromTime: '15:00', toTime: '16:00' }));
  const saved = w.sheet('Restrictions')[0];
  assert.equal(saved.rule, 'no-leave'); assert.equal(saved.fromTime, '15:00'); assert.equal(saved.toTime, '16:00');
  // leave
  assert.equal(w.call('2026-12-01', '12:05', 'submitLeave', 'neha', full(['2026-12-10'])).code, 'BLOCKED');
  assert.equal(w.call('2026-12-01', '12:05', 'submitLeave', 'neha', half('2026-12-10', '14:00')).code, 'BLOCKED');   // 14:00-18:30
  w.ok(w.call('2026-12-01', '12:06', 'submitLeave', 'bhawna', half('2026-12-10', '09:30')));                          // 09:30-14:00, before the meeting
  // late / early: Raunak 10:30-19:30 leaving 17:30 is after the meeting; a window 11:30-12:30 on 12 Dec stops a late arrival up to 11:45
  w.ok(w.call('2026-12-09', '20:00', 'requestShort', 'raunak', { kind: 'early', date: '2026-12-10', time: '17:30' }));
  w.ok(w.call('2026-12-01', '12:00', 'saveRestriction', 'varun', { from: '2026-12-12', to: '2026-12-12', note: 'Training', rule: 'no-leave', fromTime: '11:30', toTime: '12:30' }));
  assert.equal(w.call('2026-12-11', '20:00', 'requestShort', 'vikas', { kind: 'late', date: '2026-12-12', time: '11:45' }).code, 'BLOCKED');
  w.ok(w.call('2026-12-11', '20:01', 'requestShort', 'vikas', { kind: 'late', date: '2026-12-12', time: '11:20' }));
  // going out at 14:45 for 30 minutes touches 15:00
  w.ok(w.call('2026-12-10', '10:30', 'checkIn', 'harsh', PIC));
  assert.equal(w.call('2026-12-10', '14:45', 'goingOut', 'harsh', { reason: 'Bank', expectedMinutes: 30 }).code, 'BLOCKED');
  w.ok(w.call('2026-12-10', '16:00', 'goingOut', 'harsh', { reason: 'Bank', expectedMinutes: 20 }));
  // shown to staff with the times
  const mine = w.ok(w.call('2026-12-01', '12:10', 'myRestrictions', 'neha', {}));
  assert.equal(mine[0].fromTime, '15:00');
  // another day is not touched
  w.ok(w.call('2026-12-01', '12:11', 'submitLeave', 'pooja', full(['2026-12-11'])));
});

test('30 Nov: a request sent before the window was added: Aakash cannot approve it into the meeting, Varun can', () => {
  const w = world('2026-11-20');
  const q = w.ok(w.call('2026-12-11', '20:00', 'requestShort', 'vikas', { kind: 'late', date: '2026-12-12', time: '11:45' }));
  w.ok(w.call('2026-12-11', '20:05', 'saveRestriction', 'varun', { from: '2026-12-12', to: '2026-12-12', note: 'Training', rule: 'no-leave', fromTime: '11:30', toTime: '12:30' }));
  assert.equal(w.call('2026-12-11', '20:10', 'decideShort', 'aakash', { id: q.id, approve: true }).code, 'BLOCKED');
  w.ok(w.call('2026-12-11', '20:11', 'decideShort', 'varun', { id: q.id, approve: true }));
});

test('30 Nov: the automatic dress check is off: a dress result sent by an old app is ignored, nobody is alerted, nothing waits in Approvals', () => {
  const w = world('2026-11-20');
  const shot = Object.assign({}, PIC, { dress: { top: 'issue', trousers: 'issue', shoes: 'ok', belt: 'issue', confidence: 0.9 } });
  w.ok(w.call('2026-12-01', '10:30', 'checkIn', 'harsh', shot));
  const p = w.sheet('Punches').filter(x => x.kind === 'in')[0];
  assert.ok(!p.dress || p.dress === 'null');
  assert.equal(w.sheet('Notifications').filter(n => n.kind === 'dress').length, 0);
  assert.deepEqual(w.ok(w.call('2026-12-01', '10:40', 'approvals', 'aakash', {})).dress, []);
});
