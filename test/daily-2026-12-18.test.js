// Daily run 18 Dec 2026. Speed: the phone looks for its location while Today is open (camera opens at once), the delivery timeline takes one
// server wait, not two, and opens at once from the kept copy. Bugs: delivery points that were never sent, the last points before the
// check-out, the red "Location is off" box that vanished, iPhone camera picture, "null" on the sign-in screen, the timeline over other tabs,
// and (server) a delivery day with no check-out whose "no location" time grew on the following days.
require('./_loc.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const Delivery = require('../src/server/delivery.js');

test('docs/beta has the same delivery, inbox and camera files as docs', () => {
  for (const f of ['app.js', 'camera.js', 'delivery.js', 'inbox.js']) assert.equal(read('docs/beta/' + f), read('docs/' + f), f);
});
test('a delivery day with no check-out: the time with no location ends at midnight of that day', () => {
  const ist = (d, t) => Date.parse(d + 'T' + t + ':00+05:30'), D = '2026-12-17';
  const tabs = { People: [{ id: 'harsh', name: 'Harsh', role: 'staff' }], DeliveryDays: [{ id: 'd1', personId: 'harsh', date: D, status: 'On', state: 'Haryana', place: 'Sirsa', placeOther: '' }],
    DeliveryPoints: [{ id: 'p1', dayId: 'd1', personId: 'harsh', date: D, kind: 'track', at: ist(D, '20:00'), takenAt: ist(D, '20:00'), lat: 29.5, lng: 75, accuracy: 10, flag: '' }],
    Punches: [{ id: 'x', personId: 'harsh', date: D, kind: 'in', at: ist(D, '19:55'), lat: 29.5, lng: 75, accuracy: 10 }] };
  const tl = now => Delivery.timeline({ now, env: {}, db: { rows: t => tabs[t] || [] } }, { id: 'varun', role: 'owner' }, { personId: 'harsh', date: D });
  const same = tl(ist(D, '21:00')), gap = r => r.segments[r.segments.length - 1];
  assert.equal(same.gapMinutes, 60); assert.equal(gap(same).open, true, 'still open on the day itself');
  for (const later of ['2026-12-18', '2026-12-25']) { const r = tl(ist(later, '10:00')); assert.equal(r.gapMinutes, 239, later); assert.equal(gap(r).open, false); assert.equal(gap(r).to, ist(D, '23:59')); }
  tabs.DeliveryPoints[0].takenAt = ist(D, '23:50'); assert.equal(tl(ist('2026-12-18', '10:00')).gapMinutes, 235, 'only 19:55-23:50; the 9 minutes to midnight are no gap');
});
test('phone app at 320 / 390 px: location step, delivery tracker, timeline, sign-in', () => {
  let ui; try { ui = JSON.parse(execFileSync('python3', [path.join(__dirname, 'daily-2026-12-18-ui.py')], { encoding: 'utf8', timeout: 400000, stdio: 'pipe' })); } catch (e) { if (!/No module named .playwright/.test(String(e.stderr))) throw e; return; }
  for (const w of ['320', '390']) {
    const r = ui[w], say = w + ' px: ' + JSON.stringify(r);
    assert.deepEqual(r.errors, [], say); assert.ok(r.wide <= 0, say); assert.equal(r['null-word'], false, say);
    assert.equal(r['asked-before-tap'], 1, 'looked for once while Today is open, ' + say); assert.equal(r['asked-without-permission'], 0, 'never in advance without the permission, ' + say);
    assert.ok(r['tap-to-camera'] < 1000, say); assert.equal(r['position-passed'], true, say);
    assert.equal(r.finding, true, say); assert.equal(r['refresh-while-finding'], 0, say); assert.equal(r['red-box-stays'], true, say);
    assert.equal(r['sent-after-kept-draw'], 1, 'waiting points are sent, ' + say); assert.equal(r['sent-at-checkout'] >= 1, true, say); assert.equal(r['queue-left'], 0, say);
    assert.ok(r['timeline-other-day'] < 2000, 'another day: one server wait (1.2 s), not two, ' + say);
    assert.ok(r['timeline-again'] < 800, say); assert.equal(r['timeline-flushes'], 0, say); assert.equal(r['timeline-fresh'], true, say); assert.equal(r['timeline-updated'], true, say);
    assert.equal(r['stays-off-other-tab'], true, say); assert.equal(r['error-shown'], true, say); assert.equal(r.switched, 1, 'Harsh switched off; Raunak (demo, 21 Dec 2026) stays on, ' + say);
  }
  assert.deepEqual(ui.camera, { inline: true, lat: 29.15 });
});
