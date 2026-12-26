'use strict';
// Owner 27 Dec 2026: violations he has not checked are mailed to him at 10:00 and 20:00 every day until he marks them or removes them.
const test = require('node:test'), assert = require('node:assert/strict');
const Jobs = require('../src/server/jobs.js'), Api = require('../src/server/api.js');
const { seed, env } = require('./helpers.js');
const mailer = () => { const m = { sent: [], quota: () => 90, send: (to, subject, body) => m.sent.push({ to, subject, body }) }; return m; };
test('mail at 10:00 and 20:00 until checked; removed, seen and old ones are left out', () => {
  const s = seed(), at = (d, t) => { const c = s.ctx(d, t); c.env = { ...env, ownerEmail: 'owner@example.test' }; return c; };
  const add = (id, person, date, t, x) => s.db.insert('Violations', { id, personId: person, date, rule: 'absent-no-request', source: 'auto', proof: id, note: '', createdBy: 'system', createdAt: s.ctx(date, t).now, disputeState: '', ...x });
  assert.equal(Jobs.violationMail(at('2026-12-10', '10:05')), 0, 'nothing open, no mail');
  add('v1', 'neha', '2026-12-10', '21:40'); add('v2', 'vikas', '2026-12-10', '21:40', { disputeState: 'removed' }); add('v0', 'harsh', '2026-10-10', '21:40');
  assert.equal(Jobs.violationMail(at('2026-12-11', '09:30')), 0);
  assert.equal(Jobs.violationMail(at('2026-12-11', '10:20')), 1); assert.equal(Jobs.violationMail(at('2026-12-11', '11:20')), 0);
  assert.equal(Jobs.violationMail(at('2026-12-11', '20:20')), 1); assert.equal(Jobs.violationMail(at('2026-12-12', '10:20')), 1);
  const m = mailer(); Jobs.sendEmails(at('2026-12-11', '10:25'), m);
  const mine = m.sent.filter(e => e.to === 'owner@example.test');
  assert.equal(mine.length, 1); assert.match(mine[0].body, /1 violation to check/); assert.match(mine[0].body, /10 Dec · Neha · Absent with no request/); assert.doesNotMatch(mine[0].body, /Vikas|Harsh/);
  s.db.insert('Settings', { key: 'violationsSeenAt', value: String(s.ctx('2026-12-10', '21:40').now) });
  assert.equal(Jobs.violationMail(at('2026-12-12', '20:20')), 0, 'checked: the mails stop');
  add('v3', 'harsh', '2026-12-12', '21:40');
  assert.equal(Jobs.violationMail(at('2026-12-13', '10:20')), 1, 'a new one starts them again');
  assert.match(s.db.rows('Notifications').filter(n => n.kind === 'violation-mail').pop().body, /^12 Dec · Harsh/);
});
test('27 Dec 2026: the dress is out of the app: not in the list, cannot be recorded, not even from a saved table; the others work', () => {
  const Admin = require('../src/server/admin.js'), s = seed(), c = s.ctx('2026-12-28', '12:00'), aakash = s.actor('Aakash');
  s.db.insert('Settings', { key: 'graceTable', value: JSON.stringify([{ item: 'Dress (Mon–Sat)', key: 'dress', grace: 1, per: 'month' }, { item: 'Chai cup', key: 'chai-cup', grace: 2, per: 'month' }]) });
  assert.deepEqual(Admin.graceTable(c).map(g => g.key), ['chai-cup']);
  assert.throws(() => Admin.recordIncident(c, aakash, { personId: 'harsh', item: 'dress', note: 'Blue shirt' }), /Choose an item from the list/);
  assert.equal(Admin.recordIncident(c, aakash, { personId: 'harsh', item: 'chai-cup', note: 'x' }).result, 'grace');
});
