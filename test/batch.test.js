// Speed 12 Dec 2026: several reads in one request ('batch') answer exactly what the single calls answer; nothing else goes through it.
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


test('batch answers exactly what the single reads answer, in order', () => {
  const w = world('2026-12-01');
  w.call('2026-12-14', '09:58', 'checkIn', 'neha', PIC);
  w.call('2026-12-14', '10:20', 'requestShort', 'pooja', { kind: 'early', date: '2026-12-14', time: '17:00' });
  for (const who of ['neha', 'aakash', 'varun']) {
    const list = who === 'neha' ? ['me', 'today', 'notifications', 'myLeaves'] : ['me', 'today', 'notifications', 'approvals', 'board'];
    const one = list.map(a => JSON.stringify(w.call('2026-12-14', '10:30', a, who, {})));
    const b = w.ok(w.call('2026-12-14', '10:30', 'batch', who, { calls: list.map(a => ({ action: a, args: {} })) }));
    assert.deepEqual(b.map(x => JSON.stringify(x)), one, who);
  }
  const m = w.ok(w.call('2026-12-14', '10:30', 'batch', 'varun', { calls: [{ action: 'myMonth', args: { personId: 'neha', month: '2026-12' } }] }));
  assert.deepEqual(m[0], w.call('2026-12-14', '10:30', 'myMonth', 'varun', { personId: 'neha', month: '2026-12' }));
});

test('batch refuses anything that is not a plain read; an error stays with its own call', () => {
  const w = world('2026-12-01');
  const r = w.ok(w.call('2026-12-14', '10:30', 'batch', 'neha', { calls: [
    { action: 'requestShort', args: { kind: 'late', date: '2026-12-15', time: '11:00' } },
    { action: 'setPin', args: { personId: 'neha', pin: '1111' } }, { action: 'batch', args: { calls: [] } }, { action: 'pushFlush' }, { action: 'photo', args: { id: 'x' } },
    { action: 'myMonth', args: { personId: 'varun', month: '2026-12' } }, { action: 'today' }] }));
  assert.deepEqual(r.slice(0, 5).map(x => x.code), ['UNKNOWN', 'UNKNOWN', 'UNKNOWN', 'UNKNOWN', 'UNKNOWN']);
  assert.equal(r[5].ok, false, 'a staff member still cannot read somebody else\'s month');
  assert.equal(r[6].ok, true);
  assert.equal(w.sheet('ShortRequests').length, 0, 'nothing was written');
  assert.equal(w.call('2026-12-14', '10:30', 'batch', null, { calls: [{ action: 'today' }] }).code, 'AUTH');
});

test('22 Dec 2026: previewLeave in a batch answers exactly what the single call answers (server 17)', () => {
  const w = world('2026-12-01');
  const args = { kind: 'full', dates: ['2026-12-29'], reasonCode: 'Travel', reasonText: 'Jaipur', extremeEmergency: false };
  const one = w.call('2026-12-21', '11:30', 'previewLeave', 'pooja', args);
  const b = w.ok(w.call('2026-12-21', '11:30', 'batch', 'pooja', { calls: [{ action: 'myLeaves', args: {} }, { action: 'previewLeave', args }] }));
  assert.equal(JSON.stringify(b[1]), JSON.stringify(one));
  assert.equal(b[1].ok, true);
  const bad = w.ok(w.call('2026-12-21', '11:30', 'batch', 'pooja', { calls: [{ action: 'previewLeave', args: { kind: 'full', dates: ['2026-12-29'], reasonCode: ['x'], reasonText: 'a' } }] }));
  assert.equal(bad[0].code, 'BLOCKED');
  const lv = w.ok(w.call('2026-12-21', '11:31', 'submitLeave', 'pooja', Object.assign({}, args, { extremeEmergency: true })));
  const mine = w.ok(w.call('2026-12-21', '11:32', 'myLeaves', 'pooja', {})).find(x => x.id === lv.id);
  assert.equal(mine.extremeEmergency, true, 'the applicant sees the mark (read-only field)');
});
