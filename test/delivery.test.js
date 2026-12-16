// Owner 17 Dec 2026: delivery days (Harsh) and fewer alerts.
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




const SHOP = { key: 'shopPoint', value: JSON.stringify({ lat: 29.15, lng: 75.72 }) };
const SIRSA = { lat: 29.5332, lng: 75.0177, accuracy: 15 };
const at = (lat, lng, extra) => Object.assign({ lat, lng, accuracy: 20 }, extra);
const D = '2026-12-17'; // Thursday
function delWorld() {
  const w = world('2026-12-01');
  w.ok(w.call(D, '08:00', 'deliverySet', 'varun', { personId: 'harsh', on: true }));
  return w;
}

test('only allowed staff see and start delivery; location is required to start', () => {
  const w = delWorld();
  assert.equal(w.call(D, '09:00', 'deliveryStart', 'neha', { state: 'Haryana', place: 'Sirsa', lat: 29.5, lng: 75 }).code, 'FORBIDDEN');
  assert.equal(w.call(D, '09:00', 'deliverySet', 'neha', { personId: 'neha', on: true }).code, 'FORBIDDEN');
  const t = w.ok(w.call(D, '09:00', 'today', 'harsh'));
  assert.deepEqual([t.delivery.allowed, t.delivery.on], [true, false]);
  assert.equal(w.ok(w.call(D, '09:00', 'today', 'neha')).delivery, null);
  const noLoc = w.call(D, '09:01', 'deliveryStart', 'harsh', { state: 'Haryana', place: 'Sirsa' });
  assert.equal(noLoc.code, 'LOCATION'); assert.match(noLoc.message, /absent/);
  assert.equal(w.call(D, '09:02', 'deliveryStart', 'harsh', { state: 'Haryana', place: '', lat: 29.5, lng: 75 }).code, 'BLOCKED');
  assert.equal(w.call(D, '09:02', 'deliveryStart', 'harsh', { state: 'Haryana', place: 'Other', lat: 29.5, lng: 75 }).code, 'BLOCKED');
  const r = w.ok(w.call(D, '09:03', 'deliveryStart', 'harsh', Object.assign({ state: 'Haryana', place: 'Other', placeOther: 'Village Kheri, near Sirsa', googleShare: true }, SIRSA)));
  assert.equal(r.placeOther, 'Village Kheri, near Sirsa');
  assert.equal(w.ok(w.call(D, '09:04', 'today', 'harsh')).delivery.on, true);
  const staffList = w.ok(w.call(D, '09:05', 'deliveryStaff', 'aakash'));
  assert.deepEqual(staffList.people.filter(p => p.on).map(p => p.id), ['harsh']);
});

test('delivery day: check-in anywhere at any time, never without location, no late / early / away alerts; short time cut, no overtime', () => {
  const w = delWorld(); w.ok(w.call(D, '07:00', 'setShopPoint', 'varun', { samples: [{ lat: 29.15, lng: 75.72 }, { lat: 29.15, lng: 75.72 }, { lat: 29.15, lng: 75.72 }] })) ;
  w.ok(w.call(D, '09:00', 'deliveryStart', 'harsh', Object.assign({ state: 'Haryana', place: 'Sirsa' }, SIRSA)));
  assert.equal(w.call(D, '12:30', 'checkIn', 'harsh', { photo: PIC.photo, thumb: PIC.thumb }).code, 'LOCATION');
  const ci = w.ok(w.call(D, '12:30', 'checkIn', 'harsh', Object.assign({ photo: PIC.photo, thumb: PIC.thumb }, SIRSA)));   // 2 h after duty start, 80 km away
  assert.equal(ci.flag, 'delivery'); assert.equal(ci.lateMinutes, 0);
  assert.equal(w.call(D, '12:40', 'deliveryStart', 'harsh', Object.assign({ state: 'Haryana', place: 'Hisar' }, SIRSA)).code, 'BLOCKED');
  w.ok(w.call(D, '16:00', 'checkOut', 'harsh', Object.assign({ photo: PIC.photo }, SIRSA)));                                 // 3 h 30 worked of 9 h
  const rows = w.sheet('DayMinutes').filter(m => m.personId === 'harsh' && m.minutes > 0);
  assert.deepEqual(rows.map(m => [m.kind, m.minutes]), [['delivery', 330]]);
  assert.equal(w.live('harsh').length, 0, 'no violation for a short delivery day');
  assert.equal(w.sheet('Notifications').filter(n => n.kind === 'checkout' || /delivery|Harsh/i.test(n.title)).length, 0);
  const m = w.month(D, '20:00', 'harsh');
  assert.equal(m.delivery.minutes, 330); assert.equal(m.bank.used, 0);
  assert.ok(m.wouldBeDeducted.lines.some(l => /330 min short on delivery days/.test(l)));
});

test('a long delivery day is not overtime; a normal day elsewhere still counts late', () => {
  const w = delWorld();
  w.ok(w.call(D, '08:00', 'deliveryStart', 'harsh', Object.assign({ state: 'Haryana', place: 'Sirsa' }, SIRSA)));
  w.ok(w.call(D, '08:30', 'checkIn', 'harsh', Object.assign({ photo: PIC.photo, thumb: PIC.thumb }, SIRSA)));
  w.ok(w.call(D, '21:30', 'checkOut', 'harsh', Object.assign({ photo: PIC.photo }, SIRSA)));
  assert.deepEqual(w.sheet('DayMinutes').filter(m => m.personId === 'harsh' && m.minutes > 0), []);
  w.ok(w.call(D, '11:00', 'checkIn', 'raunak', PIC));
  assert.ok(w.sheet('DayMinutes').some(m => m.personId === 'raunak' && m.kind === 'late' && m.minutes === 30));
});

test('track, timeline (stays, moves, gaps, stops with photo) and the in-app gap alert (no e-mail, once)', () => {
  const w = delWorld();
  w.ok(w.call(D, '09:00', 'deliveryStart', 'harsh', Object.assign({ state: 'Haryana', place: 'Sirsa' }, at(29.15, 75.72))));
  assert.equal(w.call(D, '09:05', 'deliveryTrack', 'harsh', { points: [at(29.15, 75.72, { clientAt: ist(D, '09:05') })] }).code, 'BLOCKED'); // before the check-in
  w.ok(w.call(D, '10:00', 'checkIn', 'harsh', Object.assign({ photo: PIC.photo, thumb: PIC.thumb }, at(29.15, 75.72))));
  // stays at the shop till 10:20, drives to Sirsa (~80 km) by 11:40, stays there
  const pts = [];
  for (let k = 0; k <= 20; k += 5) pts.push(at(29.1501, 75.7201, { clientAt: ist(D, '10:' + String(k).padStart(2, '0')) }));
  [['10:40', 29.25, 75.5], ['11:00', 29.35, 75.3], ['11:20', 29.45, 75.15], ['11:40', 29.5332, 75.0177], ['11:50', 29.5333, 75.0178]].forEach(([t, la, ln]) => pts.push(at(la, ln, { clientAt: ist(D, t) })));
  assert.equal(w.ok(w.call(D, '11:51', 'deliveryTrack', 'harsh', { points: pts })).kept, pts.length);
  w.ok(w.call(D, '11:55', 'deliveryTrack', 'harsh', { stop: Object.assign(at(29.5334, 75.0179), { note: 'Delivered to Sharma Computers' }), photo: PIC.photo }));
  // a faked jump: Delhi one minute later
  w.ok(w.call(D, '11:56', 'deliveryTrack', 'harsh', { points: [at(28.61, 77.21, { clientAt: ist(D, '11:56') })] }));
  w.ok(w.call(D, '11:57', 'deliveryTrack', 'harsh', { points: [at(29.5334, 75.0179, { clientAt: ist(D, '11:57') })] }));
  // silence from 11:57: the watch at 12:05 says nothing, at 12:15 alerts Aakash and Varun once, in the app only
  assert.equal(w.job(D, '12:05', 'deliveryWatch'), 0);
  assert.equal(w.job(D, '12:15', 'deliveryWatch'), 1);
  assert.equal(w.job(D, '12:20', 'deliveryWatch'), 0);
  const gapAlerts = w.sheet('Notifications').filter(n => n.kind === 'delivery-gap');
  assert.deepEqual(gapAlerts.map(n => n.to).sort(), ['aakash', 'varun']);
  assert.match(gapAlerts[0].title, /Harsh: no location since 11:57/); assert.equal(+gapAlerts[0].emailedAt, -3);
  // back at 12:40
  w.ok(w.call(D, '12:40', 'deliveryTrack', 'harsh', { points: [at(29.5334, 75.0179, { clientAt: ist(D, '12:40') })] }));
  const tl = w.ok(w.call(D, '12:45', 'deliveryTimeline', 'varun', { personId: 'harsh', date: D }));
  const types = tl.segments.map(s => s.type);
  assert.equal(types[0], 'stay'); assert.ok(types.includes('move')); assert.ok(types.includes('gap'));
  assert.ok(tl.gapMinutes >= 40, 'gap ' + tl.gapMinutes);
  assert.ok(tl.km > 50 && tl.km < 400, 'km ' + tl.km);
  assert.ok(tl.points.some(p => p.flag && /jump/.test(p.flag)));
  const stop = tl.points.find(p => p.kind === 'stop');
  assert.equal(stop.note, 'Delivered to Sharma Computers');
  assert.equal(w.ok(w.call(D, '12:46', 'photo', 'varun', { id: stop.photoId })).data, PIC.photo);
  assert.equal(w.call(D, '12:46', 'photo', 'neha', { id: stop.photoId }).code, 'FORBIDDEN');
  // staff: own timeline only
  assert.equal(w.ok(w.call(D, '12:47', 'deliveryTimeline', 'neha', { personId: 'harsh', date: D })).person.id, 'neha');
  // no e-mail is ever sent for it
  const sent = []; w.job(D, '12:50', 'emails');
  assert.equal(w.sheet('Notifications').filter(n => n.kind === 'delivery-gap' && +n.emailedAt > 0).length, 0);
});

test('no check-in on a delivery day = absent, as on any day; the daily summary lists the delivery', () => {
  const w = delWorld();
  w.ok(w.call(D, '09:00', 'deliveryStart', 'harsh', Object.assign({ state: 'Haryana', place: 'Sirsa' }, SIRSA)));
  const out = w.job(D, '21:15', 'endOfDay');
  assert.ok(out.absent.some(n => /Harsh/.test(n)), JSON.stringify(out.absent));
  assert.match(out.summary.join(' | '), /On delivery: Harsh \(Sirsa, Haryana\): no check-in/);
  assert.ok(w.sheet('Notifications').some(n => n.to === 'aakash' && n.kind === 'daily-summary'));
});

test('shop area: the phone\'s own error is allowed up to 30 m more; location-off check-outs are in the summary, not alerts', () => {
  const w = delWorld(); w.ok(w.call(D, '07:00', 'setShopPoint', 'varun', { samples: [{ lat: 29.15, lng: 75.72 }, { lat: 29.15, lng: 75.72 }, { lat: 29.15, lng: 75.72 }] }));
  // ~60 m north of the shop, phone says +-25 m: inside (50 + 25)
  const near = w.ok(w.call(D, '09:30', 'checkIn', 'neha', { photo: PIC.photo, thumb: PIC.thumb, lat: 29.15054, lng: 75.72, accuracy: 25 }));
  assert.equal(near.flag, '');
  // ~60 m with +-5 m: outside
  const far = w.ok(w.call(D, '09:30', 'checkIn', 'manish', { photo: PIC.photo, thumb: PIC.thumb, lat: 29.15054, lng: 75.72, accuracy: 5 }));
  assert.equal(far.flag, 'outside-shop-area');
  w.ok(w.call(D, '18:30', 'checkOut', 'neha', { photo: PIC.photo }));
  assert.equal(w.sheet('Notifications').filter(n => n.kind === 'checkout').length, 0);
  const out = w.job(D, '21:15', 'endOfDay');
  assert.match(out.summary.join(' | '), /Away from the shop \/ location off: [^|]*Manish check-in 60 m away[^|]*Neha check-out location off/);
});
