// Progress (levels, XP, streaks, badges): read-only, fair, and private (owner, 9 Dec 2026).
require('./_loc.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const { seed } = require('./helpers.js');
const P = require('../src/server/progress.js');

function addDays(d, n) { return new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10); }
let n = 0;
function day(w, pid, date, o) {
  o = o || {};
  if (o.absent) return;
  w.db.insert('Punches', { id: 'pi' + (++n), personId: pid, date, kind: 'in', at: w.ist(date, '09:55') });
  if (!o.noOut) w.db.insert('Punches', { id: 'po' + (++n), personId: pid, date, kind: 'out', at: w.ist(date, '19:05') });
  if (o.late) w.db.insert('DayMinutes', { id: 'm' + (++n), personId: pid, date, kind: 'late', minutes: o.late, informed: !!o.informed });
  if (o.early) w.db.insert('DayMinutes', { id: 'm' + (++n), personId: pid, date, kind: 'early', minutes: o.early, informed: !!o.informed });
  if (o.viol) w.db.insert('Violations', { id: 'v' + (++n), personId: pid, date, rule: 'late-not-informed', disputeState: o.viol === 'removed' ? 'removed' : '' });
}
// Pooja: Sundays 1 and 2 off. Dec 2026: Sun 6 (1st) and Sun 13 (2nd) are off; Mon 7 .. Sat 12 is a full week.
const START = '2026-12-07';

test('a good working day earns present + on time + full day; a streak builds', () => {
  const w = seed();
  for (let i = 0; i < 6; i++) day(w, 'pooja', addDays(START, i));
  const r = P.progress(w.ctx('2026-12-13', '12:00'), w.actor('Pooja'));
  assert.equal(r.me.streak, 6);
  // 6 days x 20 XP + one perfect week (Mon 7 – Sun 13 is the current week on the 13th, so not yet) = 120
  assert.equal(r.me.xp, 120);
  assert.equal(r.me.level, 2);
  assert.equal(r.me.levelName, 'Steady');
});

test('a roster Sunday off, a closed day and an approved leave neither break nor build a streak', () => {
  const w = seed();
  day(w, 'pooja', '2026-12-04'); day(w, 'pooja', '2026-12-05'); // Fri, Sat
  // Sun 6: roster off. Mon 7: approved leave. Tue 8: shop closed.
  w.db.insert('LeaveRequests', { id: 'L1', personId: 'pooja', kind: 'full', dates: ['2026-12-07'], status: 'Approved' });
  w.db.insert('Settings', { key: 'closedDays', value: JSON.stringify(['2026-12-08']) });
  day(w, 'pooja', '2026-12-09');
  const r = P.progress(w.ctx('2026-12-10', '08:00'), w.actor('Pooja'));
  assert.equal(r.me.streak, 3);
  assert.deepEqual(r.me.last14.slice(-7), ['good', 'good', 'off', 'off', 'off', 'good', 'today']);
});

test('an absence, an uninformed late arrival or a violation breaks the streak; an approved late does not', () => {
  const w = seed();
  day(w, 'pooja', '2026-12-01'); day(w, 'pooja', '2026-12-02', { late: 20, informed: true }); // informed: ok
  day(w, 'pooja', '2026-12-03');
  let r = P.progress(w.ctx('2026-12-04', '08:00'), w.actor('Pooja'));
  assert.equal(r.me.streak, 3);
  day(w, 'pooja', '2026-12-04', { absent: true });
  r = P.progress(w.ctx('2026-12-05', '08:00'), w.actor('Pooja'));
  assert.equal(r.me.streak, 0);
  assert.equal(r.me.bestStreak, 3);
  day(w, 'pooja', '2026-12-05'); day(w, 'pooja', '2026-12-07', { late: 40 });
  r = P.progress(w.ctx('2026-12-08', '08:00'), w.actor('Pooja'));
  assert.equal(r.me.streak, 0, 'late, not informed');
});

test('a removed violation no longer breaks the day', () => {
  const w = seed();
  day(w, 'pooja', '2026-12-01'); day(w, 'pooja', '2026-12-02', { viol: 'removed' });
  const r = P.progress(w.ctx('2026-12-03', '08:00'), w.actor('Pooja'));
  assert.equal(r.me.streak, 2);
});

test('today counts only once it is complete', () => {
  const w = seed();
  day(w, 'pooja', '2026-12-01'); day(w, 'pooja', '2026-12-02', { noOut: true });
  let r = P.progress(w.ctx('2026-12-02', '12:00'), w.actor('Pooja'));
  assert.equal(r.me.streak, 1);
  assert.equal(r.me.last14[r.me.last14.length - 1], 'today');
  // not checked in yet today: no break either
  r = P.progress(w.ctx('2026-12-03', '09:00'), w.actor('Pooja'));
  assert.equal(r.me.streak, 2);
});

test('a perfect week adds a bonus and the Perfect Week badge', () => {
  const w = seed();
  for (let i = 0; i < 6; i++) day(w, 'pooja', addDays(START, i));
  const r = P.progress(w.ctx('2026-12-15', '08:00'), w.actor('Pooja'));
  const b = r.me.badges.find(x => x.key === 'perfectWeek');
  assert.equal(b.earned, true);
  assert.equal(r.me.xp, 6 * 20 + 25);
});

test('team view shows only name, level, XP, streak and earned badge names - nothing about leave, violations or pay', () => {
  const w = seed();
  day(w, 'pooja', '2026-12-01', { late: 45, viol: true });
  w.db.insert('LeaveRequests', { id: 'L1', personId: 'neha', kind: 'full', dates: ['2026-12-01'], status: 'Approved', reasonText: 'secret' });
  const r = P.progress(w.ctx('2026-12-02', '08:00'), w.actor('Neha'));
  r.team.forEach(t => assert.deepEqual(Object.keys(t).sort(), ['badges', 'id', 'level', 'levelName', 'name', 'streak', 'xp']));
  assert.ok(!r.team.some(t => t.name === 'Aakash' || t.name === 'Varun'), 'only tracked staff');
  assert.ok(!JSON.stringify(r).includes('secret'));
  assert.ok(!/salary|violation|leave/i.test(JSON.stringify(r.team)));
  // A boss gets the team view, no personal card
  assert.equal(P.progress(w.ctx('2026-12-02', '08:00'), w.actor('Aakash')).me, null);
});

test('progress changes nothing in the data', () => {
  const w = seed();
  for (let i = 0; i < 10; i++) day(w, 'pooja', addDays('2026-11-20', i));
  const before = JSON.stringify(w.db.data);
  P.progress(w.ctx('2026-12-02', '08:00'), w.actor('Pooja'));
  assert.equal(JSON.stringify(w.db.data), before);
});

test('levels: thresholds and next level', () => {
  assert.deepEqual([P.levelOf(0).level, P.levelOf(99).level, P.levelOf(100).level, P.levelOf(3200).level, P.levelOf(99999).level], [1, 1, 2, 10, 10]);
  assert.equal(P.levelOf(120).to, 250);
  assert.equal(P.levelOf(5000).to, null);
});

test('the API serves progress as a read-only action', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/server/api.js'), 'utf8');
  assert.match(src, /progress: function \(ctx, actor\) \{ return Progress\.progress\(ctx, actor\); \}/);
  assert.match(src, /notifications: 1, progress: 1[,}]/);
});
