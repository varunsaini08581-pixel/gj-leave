// Owner 25 Nov 2026: photo at check-out. Harness copied from owner-rules-22nov.test.js.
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

// ------------------------------------------------------------------ owner 25 Nov 2026: check-out photo
const OUT = { photo: 'data:image/jpeg;base64,OUTP', lat: 29.15, lng: 75.72, accuracy: 10 };
const FAR = { photo: 'data:image/jpeg;base64,OUTF', lat: 29.20, lng: 75.72, accuracy: 12 }; // about 5.5 km away
function withShop(w) { w.g.tabs.Settings.push(['shopPoint', JSON.stringify({ lat: 29.15, lng: 75.72 })]); return w; }

test('25 Nov: a check-out without a photo is refused (old app must update)', () => {
  const w = world('2026-11-20');
  w.ok(w.call('2026-11-25', '10:30', 'checkIn', 'harsh', PIC));
  const r = w.call('2026-11-25', '19:30', 'checkOut', 'harsh', {});
  assert.equal(r.ok, false); assert.equal(r.code, 'UPDATE');
  assert.equal(w.sheet('Punches').filter(p => p.kind === 'out').length, 0);
});

test('25 Nov: check-out photo, place and time are saved; at the shop nobody is alerted', () => {
  const w = withShop(world('2026-11-20'));
  w.ok(w.call('2026-11-25', '10:30', 'checkIn', 'harsh', PIC));
  const r = w.ok(w.call('2026-11-25', '19:31', 'checkOut', 'harsh', OUT));
  assert.equal(r.flag, '');
  const out = w.sheet('Punches').filter(p => p.kind === 'out')[0];
  assert.match(out.photoId, /_out\.jpg$/); assert.equal(+out.lat, 29.15); assert.equal(+out.distance, 0);
  assert.equal(w.sheet('Notifications').filter(n => n.kind === 'checkout').length, 0);
});

test('25 Nov: a check-out far from the shop is flagged; since 17 Dec 2026 it is listed in the daily summary, not an alert of its own', () => {
  const w = withShop(world('2026-11-20'));
  w.ok(w.call('2026-11-25', '10:30', 'checkIn', 'harsh', PIC));
  const r = w.ok(w.call('2026-11-25', '19:55', 'checkOut', 'harsh', FAR));
  assert.equal(r.flag, 'outside-shop-area'); assert.ok(r.distance > 5000);
  assert.deepEqual(w.sheet('Notifications').filter(n => n.kind === 'checkout').map(n => n.to), []);
});

test('25 Nov: Today at GJ gives the check-out photo to Varun and the person, never to other staff; an earlier day only for Aakash or Varun', () => {
  const w = withShop(world('2026-11-20'));
  w.ok(w.call('2026-11-25', '10:30', 'checkIn', 'harsh', PIC));
  w.ok(w.call('2026-11-25', '19:31', 'checkOut', 'harsh', OUT));
  const owner = w.ok(w.call('2026-11-25', '20:00', 'todayAtGJ', 'varun', {}));
  assert.match(owner[0].outPhotoId, /_out\.jpg$/); assert.ok(owner[0].fullId);
  const self = w.ok(w.call('2026-11-25', '20:00', 'todayAtGJ', 'harsh', {}));
  assert.ok(self[0].outPhotoId);
  const other = w.ok(w.call('2026-11-25', '20:00', 'todayAtGJ', 'neha', {}));
  assert.equal(other[0].outPhotoId, ''); assert.equal(other[0].fullId, '');
  // next day: Varun can look back, staff cannot, a future day is refused
  assert.equal(w.ok(w.call('2026-11-26', '09:00', 'todayAtGJ', 'varun', { date: '2026-11-25' })).length, 1);
  assert.equal(w.call('2026-11-26', '09:00', 'todayAtGJ', 'neha', { date: '2026-11-25' }).code, 'FORBIDDEN');
  assert.equal(w.call('2026-11-26', '09:00', 'todayAtGJ', 'varun', { date: '2026-11-27' }).code, 'BLOCKED');
  // the photo itself opens for Varun, not for other staff
  assert.equal(w.call('2026-11-26', '09:00', 'photo', 'neha', { id: owner[0].outPhotoId }).code, 'FORBIDDEN');
  assert.equal(w.ok(w.call('2026-11-26', '09:00', 'photo', 'varun', { id: owner[0].outPhotoId })).data, OUT.photo);
});
