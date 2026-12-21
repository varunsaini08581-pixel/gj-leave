// Owner 21 Dec 2026: GJ Points - 5 / 10 / 15 points in a month = one violation each; grace; removal; nightly GJ Learn / CallDesk sync.
require('./_loc.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const SRC = __dirname + '/../src/';
const Store = require(SRC + 'server/store.js');
const Api = require(SRC + 'server/api.js');
const Jobs = require(SRC + 'server/jobs.js');
const Points = require(SRC + 'server/points.js');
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
    db0.insert('People', { id, name, phone: 'M-' + name.toLowerCase(), group, role, dutyStart, dutyEnd, sundayOff, noApproval: name === 'Muskan', noClash: name === 'Muskan' || name === 'Anita', noQuota: name === 'Muskan', dressExempt: name === 'Anita', active: true, pinTries: 0 });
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
  function sync(date, hhmm, day, learn, calls) { const db = open(); const e = Object.assign({}, env, { withLock: fn => fn() }); const out = Points.fromSync({ db, now: ist(date, hhmm), env: e }, day, learn, calls); db.flush(); return out; }
  return { g, cache, call, job, ok, sheet, month, live, present, sync };
}





const rec = (w, by, who, item, date, note) => w.call(date, '18:00', 'recordPoint', by, { personId: who, item, date, note: note || 'checked' });

test('points: grace first, then points; 5 points = a violation; removing a point takes it back', () => {
  const w = world('2026-12-01');
  // sale-late: grace 2 a month
  let r = w.ok(rec(w, 'aakash', 'neha', 'sale-late', '2026-12-22', 'SL-0060 entered next day'));
  assert.equal(r.status, 'grace'); assert.equal(r.points, 0);
  w.ok(rec(w, 'aakash', 'neha', 'sale-late', '2026-12-22', 'SL-0061'));
  r = w.ok(rec(w, 'aakash', 'neha', 'sale-late', '2026-12-22', 'SL-0062'));
  assert.equal(r.status, 'counted'); assert.equal(r.points, 1); assert.equal(r.total, 1);
  w.ok(rec(w, 'aakash', 'neha', 'delivery-charge', '2026-12-22', 'bill 25001'));        // +2 = 3
  assert.equal(w.live('neha').filter(v => v.source === 'points').length, 0);
  const last = w.ok(rec(w, 'varun', 'neha', 'warranty-sticker', '2026-12-22', 'GJ-0200 customer call')); // +2 = 5
  assert.equal(last.total, 5);
  const v = w.live('neha').filter(x => x.source === 'points');
  assert.equal(v.length, 1); assert.equal(v[0].rule, 'points:5');
  assert.ok(w.sheet('Notifications').some(n => n.to === 'neha' && n.kind === 'violation'));
  // a wrong point is removed: back to 3 points, the violation goes too
  const out = w.ok(w.call('2026-12-22', '19:00', 'removePoint', 'aakash', { id: last.id, note: 'Sticker was there, customer mistake' }));
  assert.equal(out.total, 3);
  assert.equal(w.live('neha').filter(x => x.source === 'points').length, 0);
  // the same note twice within 5 minutes is one entry
  const a = w.ok(rec(w, 'aakash', 'vikas', 'kit-not-issued', '2026-12-22', 'SL-0063')), b = w.ok(rec(w, 'aakash', 'vikas', 'kit-not-issued', '2026-12-22', 'SL-0063'));
  assert.equal(a.id, b.id); assert.equal(b.repeated, true);
});

test('points: who may record and who sees what', () => {
  const w = world('2026-12-01');
  assert.equal(rec(w, 'neha', 'vikas', 'kit-not-issued', '2026-12-22').code, 'FORBIDDEN');
  assert.equal(rec(w, 'aakash', 'neha', 'learn-short', '2026-12-22').code, 'BLOCKED');     // nightly-only item
  assert.equal(w.call('2026-12-22', '18:00', 'recordPoint', 'aakash', { personId: 'neha', item: 'kit-not-issued', date: '2026-12-25', note: 'x' }).code, 'BLOCKED'); // future
  assert.equal(w.call('2026-12-22', '18:00', 'recordPoint', 'aakash', { personId: 'neha', item: 'kit-not-issued', date: '2026-12-10', note: 'x' }).code, 'BLOCKED'); // older than 7 days
  assert.equal(w.call('2026-12-22', '18:00', 'recordPoint', 'aakash', { personId: 'neha', item: 'kit-not-issued', date: '2026-12-22', note: ' ' }).code, 'REASON');
  w.ok(rec(w, 'aakash', 'neha', 'kit-not-issued', '2026-12-22'));
  w.ok(rec(w, 'aakash', 'vikas', 'kit-not-issued', '2026-12-22'));
  // manager's own learning point: only the owner sees it, and it never becomes a violation
  w.sync('2026-12-22', '23:05', '2026-12-22', [{ mobile: 'M-aakash', name: 'Aakash', role: 'manager', duty: true, met: false, done: 0, required: 4, remaining: 109 }], []);
  const mine = w.ok(w.call('2026-12-22', '23:10', 'points', 'neha', {}));
  assert.deepEqual(mine.rows.map(r => r.personId), ['neha']);
  const boss = w.ok(w.call('2026-12-22', '23:10', 'points', 'aakash', {}));
  assert.equal(boss.rows.some(r => r.personId === 'aakash'), false);
  assert.equal(boss.rows.length, 2);
  const own = w.ok(w.call('2026-12-22', '23:10', 'points', 'varun', {}));
  assert.equal(own.rows.length, 3);
  assert.equal(w.sheet('Violations').filter(v => v.personId === 'aakash').length, 0);
  assert.ok(w.sheet('Notifications').some(n => n.to === 'varun' && /only you see this/.test(n.title)));
  assert.equal(w.call('2026-12-22', '23:10', 'removePoint', 'aakash', { id: own.rows.find(r => r.personId === 'aakash').id, note: 'x' }).code, 'FORBIDDEN');
  assert.equal(w.ok(w.call('2026-12-22', '18:00', 'pointItems', 'aakash', {})).items.every(i => i.points >= 1), true);
  assert.equal(w.call('2026-12-22', '18:00', 'pointItems', 'neha', {}).code, 'FORBIDDEN');
});

test('nightly sync: learning grace 2 days, backlog deadline, CallDesk day cap, shared login, repeat adds nothing', () => {
  const w = world('2026-12-01');
  const short = (day) => w.sync(day, '23:05', day, [{ mobile: 'M-pooja', duty: true, met: false, done: 1, required: 4, remaining: 100 },
    { mobile: 'M-vikas', duty: true, met: true, done: 5, required: 4, remaining: 20 }, { mobile: 'M-neha', duty: false, met: true, done: 0, required: 0, remaining: 50 }], []);
  short('2026-12-22');
  assert.equal(short('2026-12-23').learn, 1); // the backlog deadline is 24 Dec (owner 21 Dec 2026: 3 days)
  const day24 = short('2026-12-24');
  assert.equal(day24.learn, 4); // pooja short + backlog for pooja, vikas and neha
  const rows = w.sheet('Points').filter(r => r.personId === 'pooja' && r.item === 'learn-short');
  assert.deepEqual(rows.map(r => r.status), ['grace', 'grace', 'counted']);
  assert.equal(rows[2].points, 2);
  const backlog = w.sheet('Points').filter(r => r.item === 'learn-backlog').map(r => r.personId).sort();
  assert.deepEqual(backlog, ['neha', 'pooja', 'vikas']);
  // run the same night again: nothing new
  const before = w.sheet('Points').length; short('2026-12-24'); assert.equal(w.sheet('Points').length, before);
  // CallDesk: at most 3 points a day, shared login not counted
  const out = w.sync('2026-12-22', '23:06', '2026-12-22', [], [
    { name: 'Pooja', role: 'telecaller', counts: { card_missing: 55, callback_late: 41, rang_not_picked: 29, daily_report_missing: 1, missed_pct: 1 } },
    { name: 'Harsh / Vikas', role: 'repair', counts: { rang_not_picked: 8 } },
    { name: 'Aakash', role: 'manager', counts: { card_missing: 9 } }]);
  const cd = w.sheet('Points').filter(r => r.personId === 'pooja' && r.source === 'calldesk' && r.date === '2026-12-22');
  assert.equal(cd.reduce((a, r) => a + Number(r.points), 0), 3);
  assert.deepEqual(out.unmatched, ['Harsh / Vikas']);
  assert.ok(w.sheet('Notifications').some(n => n.to === 'aakash' && /shared login/.test(n.title)));
  // pooja: 2 (learning) + 3 (backlog) + 3 (calldesk) = 8 points -> one violation
  assert.equal(w.live('pooja').filter(v => v.source === 'points').length, 1);
});
