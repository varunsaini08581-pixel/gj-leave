// Owner 21 Dec 2026: Raunak goes out to buy laptops (Suman Computers, Nehru Place, anywhere in Delhi) and checks in / out there.
const fs = require('node:fs');
const src = fs.readFileSync(__dirname + '/delivery.test.js', 'utf8');
// Reuse the delivery test's harness (everything before its first test).
const harness = src.slice(0, src.indexOf("test('only allowed staff"));
const m = { exports: {} };
new Function('require', '__dirname', 'module', harness + '\nmodule.exports = { world, ist, PIC, D };')(require, __dirname, m);
const { world, ist, PIC } = m.exports;
const test = require('node:test');
const assert = require('node:assert/strict');

const DAY = '2026-12-22'; // Tuesday
const NEHRU = { lat: 28.5494, lng: 77.2517, accuracy: 25 };

test('laptop-buying trip: Raunak picks the place, checks in and out in Delhi, no late / away alerts; Harsh still on delivery', () => {
  const w = world('2026-12-01');
  w.ok(w.call(DAY, '07:00', 'setShopPoint', 'varun', { samples: [{ lat: 29.15, lng: 75.72 }, { lat: 29.15, lng: 75.72 }, { lat: 29.15, lng: 75.72 }] }));
  // not switched on yet
  assert.equal(w.call(DAY, '06:00', 'deliveryStart', 'raunak', Object.assign({ kind: 'stock', place: 'Nehru Place, Delhi' }, NEHRU)).code, 'FORBIDDEN');
  w.ok(w.call(DAY, '07:05', 'deliverySet', 'aakash', { personId: 'raunak', on: true }));
  // no place / Other without text / no location
  assert.equal(w.call(DAY, '06:10', 'deliveryStart', 'raunak', Object.assign({ kind: 'stock', place: '' }, NEHRU)).code, 'BLOCKED');
  assert.equal(w.call(DAY, '06:10', 'deliveryStart', 'raunak', Object.assign({ kind: 'stock', place: 'Other' }, NEHRU)).code, 'BLOCKED');
  assert.equal(w.call(DAY, '06:11', 'deliveryStart', 'raunak', { kind: 'stock', place: 'Nehru Place, Delhi' }).code, 'LOCATION');
  // starts at home in Hisar early morning (no state needed)
  const r = w.ok(w.call(DAY, '06:15', 'deliveryStart', 'raunak', { kind: 'stock', place: 'Suman Computers', lat: 29.16, lng: 75.73, accuracy: 20 }));
  assert.equal(r.kind, 'stock', JSON.stringify(r));
  // changes his mind before check-in: Nehru Place
  w.ok(w.call(DAY, '06:20', 'deliveryStart', 'raunak', Object.assign({ kind: 'stock', place: 'Nehru Place, Delhi' }, NEHRU)));
  const t = w.ok(w.call(DAY, '06:21', 'today', 'raunak'));
  assert.deepEqual([t.delivery.on, t.delivery.kind, t.delivery.place], [true, 'stock', 'Nehru Place, Delhi']);
  // check-in in Delhi (200 km from the shop) and check-out there late at night
  const ci = w.ok(w.call(DAY, '06:30', 'checkIn', 'raunak', Object.assign({ photo: PIC.photo, thumb: PIC.thumb }, NEHRU)));
  assert.equal(ci.flag, 'delivery'); assert.equal(ci.lateMinutes, 0);
  w.ok(w.call(DAY, '21:30', 'checkOut', 'raunak', Object.assign({ photo: PIC.photo }, NEHRU)));
  assert.equal(w.live('raunak').length, 0);
  assert.deepEqual(w.sheet('DayMinutes').filter(x => x.personId === 'raunak' && x.minutes > 0), []); // long day: no overtime, nothing cut
  const tl = w.ok(w.call(DAY, '21:40', 'deliveryTimeline', 'varun', { personId: 'raunak', date: DAY }));
  assert.equal(tl.place.kind, 'stock'); assert.equal(tl.place.place, 'Nehru Place, Delhi');
  // an old delivery start (no kind) is still a delivery day, and still needs the state
  w.ok(w.call(DAY, '07:06', 'deliverySet', 'varun', { personId: 'harsh', on: true }));
  assert.equal(w.call(DAY, '08:00', 'deliveryStart', 'harsh', { place: 'Sirsa', lat: 29.5, lng: 75 }).code, 'BLOCKED');
  w.ok(w.call(DAY, '08:01', 'deliveryStart', 'harsh', { state: 'Haryana', place: 'Sirsa', lat: 29.5, lng: 75 }));
  assert.equal(w.ok(w.call(DAY, '08:02', 'today', 'harsh')).delivery.kind, 'delivery');
});
