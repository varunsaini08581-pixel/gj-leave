// Phone notifications (owner, 12 Dec 2026): only the person's own alerts, a daily limit, nothing at night,
// no text through the push services, VAPID signed correctly.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { seed, env } = require('./helpers.js');
const Push = require('../src/server/push.js');
const WP = require('../src/server/webpush.js');
const H = require('../src/server/core.js')._;

function pushEnv() {
  const props = {}, sent = [];
  return Object.assign({}, env, {
    props: { get: k => props[k] || null, set: (k, v) => { props[k] = v; }, del: k => { delete props[k]; }, all: () => Object.assign({}, props) },
    fetchAll: list => { list.forEach(r => sent.push(r)); return list.map(r => (/gone/.test(r.url) ? 410 : 201)); },
    sha256Bytes: b => [...crypto.createHash('sha256').update(Buffer.from(b)).digest()],
    randomBytes: () => [...crypto.randomBytes(40)],
    _props: props, _sent: sent,
  });
}
function world(date = '2026-12-14', time = '11:00') {
  const w = seed(), e = pushEnv();
  const ctx = (d = date, t = time) => Object.assign(w.ctx(d, t), { env: e });
  return { w, e, ctx };
}
const EP = n => 'https://fcm.googleapis.com/fcm/send/' + n;

test('the VAPID header verifies with the public key the phone was given', () => {
  const { ctx, w } = world();
  const key = Push.pushKey(ctx()).publicKey;
  Push.subscribe(ctx(), w.actor('Pooja'), { endpoint: EP('a') });
  H.notify(ctx('2026-12-14', '11:01'), 'pooja', 'decision', 'Leave: Approved', '15 Dec', 'x');
  const c = ctx('2026-12-14', '11:02'), r = Push.flush(c);
  assert.equal(r.sent, 1);
  const auth = c.env._sent[0].headers.Authorization, m = /^vapid t=([^,]+), k=(.+)$/.exec(auth);
  assert.equal(m[2], key);
  const [h, b, s] = m[1].split('.'), pub = Buffer.from(WP.fromB64url(key));
  const pk = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.slice(1, 33).toString('base64url'), y: pub.slice(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(h + '.' + b), { key: pk, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(b, 'base64url')).aud, 'https://fcm.googleapis.com');
  assert.equal(c.env._sent[0].payload, undefined, 'no alert text travels through the push service');
});

test('a person gets pushes only for their own alerts; the boss info-only alerts are not pushed', () => {
  const { ctx, w } = world();
  Push.subscribe(ctx(), w.actor('Pooja'), { endpoint: EP('p') });
  Push.subscribe(ctx(), w.actor('Varun'), { endpoint: EP('v') });
  H.notify(ctx(), 'neha', 'decision', 'Leave: Approved', '', '');          // somebody else
  H.notify(ctx(), 'varun', 'violation', 'Violation: Neha', '', '');        // info only for the owner
  H.notify(ctx(), 'varun', 'absent', 'Absent: Neha', '', '');
  let c = ctx('2026-12-14', '11:01'); assert.equal(Push.flush(c).sent, 0);
  H.notify(ctx('2026-12-14', '11:02'), 'varun', 'device', 'New phone request', '', '');         // he must act
  c = ctx('2026-12-14', '11:03'); assert.equal(Push.flush(c).sent, 1);
  assert.equal(c.env._sent[0].url, EP('v'));
});

test('one push per batch, never twice for the same alert, nothing from before the switch-on', () => {
  const { ctx, w } = world();
  H.notify(ctx('2026-12-14', '10:00'), 'pooja', 'decision', 'Old alert', '', '');
  Push.subscribe(ctx(), w.actor('Pooja'), { endpoint: EP('p') });
  assert.equal(Push.flush(ctx('2026-12-14', '11:00')).sent, 0, 'the alert from before the switch-on is not pushed');
  H.notify(ctx('2026-12-14', '11:05'), 'pooja', 'decision', 'A', '', '');
  H.notify(ctx('2026-12-14', '11:05'), 'pooja', 'violation', 'B', '', '');
  assert.equal(Push.flush(ctx('2026-12-14', '11:06')).sent, 1, 'two alerts, one push');
  assert.equal(Push.flush(ctx('2026-12-14', '11:07')).sent, 0, 'not again');
});

test('the daily limit holds (staff 6) and starts again the next day', () => {
  const { ctx, w } = world();
  Push.subscribe(ctx('2026-12-14', '09:00'), w.actor('Pooja'), { endpoint: EP('p') });
  let sent = 0;
  for (let i = 0; i < 9; i++) {
    const t = '1' + (0 + i) + ':10';
    H.notify(ctx('2026-12-14', t), 'pooja', 'decision', 'N' + i, '', '');
    sent += Push.flush(ctx('2026-12-14', '1' + i + ':11')).sent;
  }
  assert.equal(sent, Push.CAP.staff);
  H.notify(ctx('2026-12-15', '10:00'), 'pooja', 'decision', 'Next day', '', '');
  assert.equal(Push.flush(ctx('2026-12-15', '10:01')).sent, 1);
});

test('nothing at night: the alert is pushed in the morning (if still fresh)', () => {
  const { ctx, w } = world();
  Push.subscribe(ctx('2026-12-14', '20:00'), w.actor('Aakash'), { endpoint: EP('a') });
  H.notify(ctx('2026-12-14', '23:30'), 'aakash', 'approval', 'Pooja asks to come late', '', '');
  assert.equal(Push.flush(ctx('2026-12-14', '23:31')).sent, 0);
  assert.equal(Push.flush(ctx('2026-12-15', '07:59')).sent, 0);
  assert.equal(Push.flush(ctx('2026-12-15', '08:05')).sent, 1);
});

test('a phone that is gone is removed; a phone handed to someone else belongs to the new person only', () => {
  const { ctx, w, e } = world();
  Push.subscribe(ctx(), w.actor('Pooja'), { endpoint: EP('gone1') });
  H.notify(ctx('2026-12-14', '11:05'), 'pooja', 'decision', 'A', '', '');
  Push.flush(ctx('2026-12-14', '11:06'));
  assert.equal(e._props['push.p.pooja'], undefined, 'registration removed after 410');
  Push.subscribe(ctx(), w.actor('Neha'), { endpoint: EP('shared') });
  Push.subscribe(ctx(), w.actor('Harsh'), { endpoint: EP('shared') });
  assert.equal(Push.status(ctx(), w.actor('Neha'), { endpoint: EP('shared') }).on, false);
  assert.equal(Push.status(ctx(), w.actor('Harsh'), { endpoint: EP('shared') }).on, true);
});

test('only the browser push services can be registered (no other address is ever called)', () => {
  const { ctx, w } = world();
  assert.throws(() => Push.subscribe(ctx(), w.actor('Pooja'), { endpoint: 'https://evil.example.com/x' }), /cannot receive/);
  assert.throws(() => Push.subscribe(ctx(), w.actor('Pooja'), { endpoint: 'http://fcm.googleapis.com/fcm/send/x' }), /cannot receive/);
  ['https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']
    .forEach(ep => assert.equal(Push.subscribe(ctx(), w.actor('Pooja'), { endpoint: ep }).on, true));
});

test('without the new server glue everything is a quiet no-op', () => {
  const w = seed(), c = w.ctx('2026-12-14', '11:00');
  assert.deepEqual(Push.flush(c), { sent: 0, people: 0 });
  assert.equal(Push.status(c, w.actor('Pooja'), { endpoint: EP('x') }).available, false);
});

test('when the push services cannot be reached at all (not allowed yet), nothing is lost: the next try sends it', () => {
  const { ctx, w, e } = world();
  Push.subscribe(ctx(), w.actor('Pooja'), { endpoint: EP('p') });
  H.notify(ctx('2026-12-14', '11:05'), 'pooja', 'decision', 'A', '', '');
  const real = e.fetchAll; e.fetchAll = () => { throw new Error('You do not have permission to call UrlFetchApp.fetchAll'); };
  assert.equal(Push.flush(ctx('2026-12-14', '11:06')).sent, 0);
  e.fetchAll = real;
  assert.equal(Push.flush(ctx('2026-12-14', '11:10')).sent, 1);
});
