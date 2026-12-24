// Bug hunt 24 Dec 2026 (owner: "strong bug testing"). Live case the same day: Raunak started a laptop-buying trip at 10:47 and had
// no check-in; a check-in entered by hand for him was refused with "Location is off".
const fs = require('node:fs');
const src = fs.readFileSync(__dirname + '/delivery.test.js', 'utf8');
const harness = src.slice(0, src.indexOf("test('only allowed staff")); // the delivery test's harness
const m = { exports: {} };
new Function('require', '__dirname', 'module', harness + '\nmodule.exports = { world, ist, PIC };')(require, __dirname, m);
const { world, ist, PIC } = m.exports;
const test = require('node:test');
const assert = require('node:assert/strict');

const D = '2026-12-22', NEXT = '2026-12-23'; // Tuesday, Wednesday
const SHOP = { lat: 29.15, lng: 75.72, accuracy: 10 }, JASPUR = { lat: 29.2804, lng: 78.8273, accuracy: 30 };
function start() {
  const w = world('2026-12-22');
  w.ok(w.call(D, '07:00', 'setShopPoint', 'varun', { samples: [SHOP, SHOP, SHOP] }));
  w.ok(w.call(D, '07:05', 'deliverySet', 'aakash', { personId: 'raunak', on: true }));
  w.ok(w.call(D, '07:05', 'deliverySet', 'aakash', { personId: 'harsh', on: true }));
  return w;
}

test('a day outside the shop: Aakash / Varun can enter the check-in by hand (phone or camera failed); the person himself still needs the location', () => {
  const w = start();
  w.ok(w.call(D, '10:47', 'deliveryStart', 'raunak', Object.assign({ kind: 'stock', place: 'Other', placeOther: 'Jaspur' }, JASPUR)));
  // the person's own check-in without a location is still refused
  assert.equal(w.call(D, '10:50', 'checkIn', 'raunak', { photo: PIC.photo, thumb: PIC.thumb, lat: undefined }).code, 'LOCATION');
  // a phone cannot claim "by hand" for itself
  assert.equal(w.call(D, '10:51', 'checkIn', 'raunak', { photo: PIC.photo, thumb: PIC.thumb, lat: undefined, byHand: true }).code, 'LOCATION');
  // Varun enters it (before the fix: LOCATION "Location is off or not allowed. On a delivery day you cannot check in ...")
  const r = w.call(D, '17:20', 'manualCheckIn', 'varun', { personId: 'raunak', time: '10:50', reason: 'Camera did not open on his phone' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.lateMinutes, 0); // no late on a day outside the shop
  const pin = w.sheet('Punches').find(p => p.personId === 'raunak' && p.kind === 'in');
  assert.equal(pin.flag, 'entered-by-manager'); assert.equal(pin.enteredBy, 'varun'); assert.equal(pin.at, ist(D, '10:50'));
  // the day goes on as a day outside: check-out from anywhere, the short time is cut, nothing is late or early
  w.ok(w.call(D, '18:50', 'checkOut', 'raunak', Object.assign({ photo: PIC.photo }, JASPUR)));
  const mins = w.sheet('DayMinutes').filter(x => x.personId === 'raunak' && x.minutes > 0).map(x => [x.kind, x.minutes]);
  assert.deepEqual(mins, [['delivery', 60]]); // duty 10:30-19:30 = 540 min, worked 10:50-18:50 = 480 min
  assert.deepEqual(w.live('raunak'), []);
  w.job(D, '23:50', 'endOfDay');
  assert.deepEqual(w.sheet('LeaveRequests').filter(l => l.personId === 'raunak'), []); // not absent
});

test('a day outside the shop with no check-in at all: absent that night; the next day the hand entry takes the absence and its violation back', () => {
  const w = start();
  w.present(D, ['raunak']);
  w.ok(w.call(D, '10:47', 'deliveryStart', 'raunak', Object.assign({ kind: 'stock', place: 'Suman Computers' }, JASPUR)));
  w.job(D, '21:30', 'evening'); w.job(D, '23:50', 'endOfDay');
  const absent = () => w.sheet('LeaveRequests').filter(l => l.personId === 'raunak' && l.route === 'system' && l.status !== 'Cancelled');
  assert.equal(absent().length, 1);
  assert.equal(w.live('raunak').length, 1);
  // Aakash, the next morning, for yesterday (his one hand-entered check-in of the month for Raunak)
  const r = w.call(NEXT, '10:15', 'manualCheckIn', 'aakash', { personId: 'raunak', date: D, time: '10:45', reason: 'Was buying laptops, phone was dead' });
  assert.equal(r.ok, true, JSON.stringify(r));
  w.ok(w.call(NEXT, '10:16', 'manualCheckOut', 'aakash', { personId: 'raunak', date: D, time: '19:45', reason: 'Was buying laptops, phone was dead' }));
  assert.equal(absent().length, 0);
  assert.deepEqual(w.live('raunak'), []);
  assert.deepEqual(w.sheet('DayMinutes').filter(x => x.personId === 'raunak' && x.minutes > 0), []); // worked the full duty time
  // Aakash's monthly limit still holds on such a day
  w.ok(w.call(NEXT, '09:00', 'deliveryStart', 'harsh', Object.assign({ state: 'Haryana', place: 'Sirsa' }, JASPUR)));
  assert.equal(w.call(NEXT, '11:00', 'manualCheckIn', 'aakash', { personId: 'raunak', time: '10:40', reason: 'again' }).code, 'BLOCKED');
  assert.equal(w.call(NEXT, '11:01', 'manualCheckIn', 'aakash', { personId: 'harsh', time: '09:10', reason: 'Phone dead on delivery' }).ok, true);
  const t = w.ok(w.call(NEXT, '11:05', 'deliveryTimeline', 'varun', { personId: 'harsh', date: NEXT }));
  assert.equal(t.onDelivery, true); assert.equal(t.checkInAt, ist(NEXT, '09:10'));
});

test('"Shop today" and the daily summary on a day outside the shop: nobody is "late"; the board says where the person is', () => {
  const w = start();
  w.ok(w.call(D, '09:00', 'deliveryStart', 'harsh', Object.assign({ state: 'Haryana', place: 'Sirsa' }, JASPUR)));
  w.ok(w.call(D, '10:47', 'deliveryStart', 'raunak', Object.assign({ kind: 'stock', place: 'Other', placeOther: 'Jaspur' }, JASPUR)));
  w.ok(w.call(D, '10:15', 'checkIn', 'neha', PIC));                                            // duty 09:30: 45 min late
  w.ok(w.call(D, '13:56', 'checkIn', 'harsh', Object.assign({ photo: PIC.photo, thumb: PIC.thumb }, JASPUR))); // duty 10:30, on delivery
  const b = w.ok(w.call(D, '14:00', 'board', 'aakash'));
  const of = (id) => b.people.find(p => p.id === id);
  assert.deepEqual([of('harsh').state, of('harsh').lateMinutes, of('harsh').outside], ['In', 0, { kind: 'delivery', place: 'Sirsa' }]);
  assert.deepEqual([of('raunak').state, of('raunak').lateMinutes, of('raunak').outside], ['Not in yet', 0, { kind: 'stock', place: 'Jaspur' }]);
  assert.deepEqual([of('neha').state, of('neha').lateMinutes, of('neha').outside], ['In', 45, '']);
  assert.deepEqual([of('vikas').state, of('vikas').outside], ['Not in yet – late', '']);        // duty 11:00, an ordinary day
  // a trip taken back before the check-in is an ordinary day again
  w.ok(w.call(D, '14:05', 'deliveryCancel', 'raunak'));
  const r2 = w.ok(w.call(D, '14:06', 'board', 'varun')).people.find(p => p.id === 'raunak');
  assert.deepEqual([r2.state, r2.outside], ['Not in yet – late', '']);
  w.ok(w.call(D, '14:07', 'deliveryStart', 'raunak', Object.assign({ kind: 'stock', place: 'Suman Computers' }, JASPUR)));
  // the daily summary: Neha is late, Harsh is not (before the fix: "Harsh 206 min (in 13:56)")
  w.ok(w.call(D, '19:40', 'checkOut', 'harsh', Object.assign({ photo: PIC.photo }, JASPUR)));
  const out = w.job(D, '23:50', 'endOfDay');
  const late = out.summary.find(l => /^Late: /.test(l)), del = out.summary.find(l => /^On delivery: /.test(l));
  assert.equal(late, 'Late: Neha 45 min (in 10:15)');
  assert.match(del, /Harsh \(Sirsa, Haryana\): 13:56–19:40/);
  assert.match(del, /Raunak buying laptops \(Suman Computers\): no check-in/);
  // staff are not given the board
  assert.equal(w.call(D, '14:00', 'board', 'neha').code, 'FORBIDDEN');
});

for (const f of ['docs/app-admin.js', 'docs/beta/app-admin.js']) {
  test(f + ': the board line names a day outside the shop and does not repeat it as "flag: delivery"', () => {
    const s = fs.readFileSync(__dirname + '/../' + f, 'utf8');
    const m = s.match(/if \(p\.outside\) detail \+= [^\n]+\n\s*if \(p\.flag && [^\n]+/);
    assert.ok(m, 'board line found');
    const line = (p) => new Function('p', 'var detail = "In 10:50"; ' + m[0] + ' return detail;')(p);
    assert.equal(line({ outside: { kind: 'stock', place: 'Jaspur' }, checkInAt: 1, flag: 'entered-by-manager' }), 'In 10:50 · Buying laptops: Jaspur · flag: entered by manager');
    assert.equal(line({ outside: { kind: 'delivery', place: 'Sirsa' }, checkInAt: 1, flag: 'delivery' }), 'In 10:50 · On delivery: Sirsa');
    assert.equal(line({ outside: { kind: 'delivery', place: 'Sirsa' }, checkInAt: '', flag: '' }), 'In 10:50 · On delivery: Sirsa · no check-in yet');
    assert.equal(line({ outside: '', checkInAt: 1, flag: 'outside-shop-area' }), 'In 10:50 · flag: outside shop area');
    assert.equal(line({ checkInAt: 1, flag: 'delivery' }), 'In 10:50 · flag: delivery'); // an older server sends no "outside"
  });
}
