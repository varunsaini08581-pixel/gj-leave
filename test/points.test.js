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
  db0.insert('Settings', { key: 'calldeskPointsFrom', value: '2026-12-01' }); // these tests check the full CallDesk rules (paused by the owner on 30 Dec 2026)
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
  const ctx = (date, hhmm) => ({ db: open(), now: ist(date, hhmm), env: Object.assign({}, env, { withLock: fn => fn() }) });
  return { g, cache, call, job, ok, sheet, month, live, present, sync, ctx };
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

test('CallDesk checks (owner 22 + 24 Dec 2026): follow-ups, hold, idle gap; rang from the 6th call; each low AI score = 1 point; 3 a day at most', () => {
  const w = world('2026-12-01');
  const D = '2026-12-23';
  w.sync(D, '23:05', D, [], [
    // at the limits: nothing (rang_not_picked 0 = within CallDesk's first 5)
    { name: 'Neha', role: 'telecaller', counts: { followup_late: 3, rang_not_picked: 0, hold_expiry_late: 0, hold_not_called: 0, idle_gap: 0 } },
    // over the limits: 4 checks, but at most 3 points
    { name: 'Pooja', role: 'telecaller', counts: { followup_late: 4, hold_not_called: 1, low_score: 6, idle_gap: 2 } },
    // hold: the two keys add up; one low score counted by the owner = 1 point
    { name: 'Harsh', role: 'repair', counts: { hold_expiry_late: 1, low_score: 1 } },
    // rang_not_picked 1 (the 6th call) = 1 point; 2 low scores = 2 points
    { name: 'Vikas', role: 'repair', counts: { rang_not_picked: 1, low_score: 2 } },
    { name: 'Raunak', role: 'repair', counts: { idle_gap: 1, no_next_step: 9 } }]);
  const of = (id) => w.sheet('Points').filter(r => r.personId === id && r.source === 'calldesk' && r.date === D);
  assert.deepEqual(of('neha'), []);
  assert.deepEqual(of('pooja').map(r => r.item), ['calldesk-followups', 'calldesk-hold', 'calldesk-low-score']);
  assert.equal(of('pooja').reduce((a, r) => a + Number(r.points), 0), 3);
  assert.deepEqual(of('harsh').map(r => [r.item, Number(r.points)]), [['calldesk-hold', 1], ['calldesk-low-score', 1]]);
  assert.ok(/1 customer\(s\) on hold not called in time/.test(of('harsh')[0].note));
  assert.deepEqual(of('vikas').map(r => [r.item, Number(r.points)]), [['calldesk-rang', 1], ['calldesk-low-score', 1], ['calldesk-low-score', 1]]);
  assert.ok(/low AI score call 2 of 2, counted by Varun \/ Aakash/.test(of('vikas')[2].note));
  assert.deepEqual(of('raunak').map(r => r.item), ['calldesk-idle']); // no_next_step is not a point
  // hard_fail (confirmed wrong information) keeps 2 points and comes first under the cap
  w.sync('2026-12-24', '23:05', '2026-12-24', [], [{ name: 'Pooja', role: 'telecaller', counts: { hard_fail: 1, followup_late: 9, low_score: 9 } }]);
  const p24 = w.sheet('Points').filter(r => r.personId === 'pooja' && r.source === 'calldesk' && r.date === '2026-12-24');
  assert.deepEqual(p24.map(r => [r.item, Number(r.points)]), [['calldesk-wrong-info', 2], ['calldesk-followups', 1]]);
  // the same night again adds nothing
  const n = w.sheet('Points').length;
  w.sync(D, '23:30', D, [], [{ name: 'Vikas', role: 'repair', counts: { rang_not_picked: 1, low_score: 2 } }]);
  assert.equal(w.sheet('Points').length, n);
});

test('owner 24 Dec 2026: all CallDesk points removed once; CallDesk read again with the new rules gives what CallDesk sends now, once', () => {
  const w = world('2026-12-01');
  const D = '2026-12-22';
  w.sync(D, '23:05', D, [], [
    { name: 'Neha', role: 'telecaller', counts: { daily_report_missing: 1, missed_pct: 1, card_missing: 38 } },
    { name: 'Pooja', role: 'telecaller', counts: { daily_report_missing: 1, missed_pct: 1, card_missing: 62 } }]);
  const live = () => w.sheet('Points').filter(r => r.source === 'calldesk' && r.status !== 'removed');
  assert.equal(live().length, 6);
  // these were written before 24 Dec with the old 'cd:' refs
  const c0 = w.ctx(D, '23:40'); c0.db.rows('Points').forEach(r => c0.db.update('Points', r.id, { proof: String(r.proof).replace(/^cd2:/, 'cd:') })); c0.db.flush && c0.db.flush();
  const learnBefore = w.sheet('Points').filter(r => r.source !== 'calldesk').length;
  const ctx = w.ctx(D, '23:50');
  const owner = ctx.db.rows('People').find(p => p.role === 'owner');
  assert.equal(Points.removeAllCallDesk(ctx, owner, 'CallDesk rules changed on 24 Dec 2026'), 6);
  ctx.db.flush && ctx.db.flush();
  assert.equal(live().length, 0);
  assert.ok(w.sheet('Notifications').some(n => n.to === 'pooja' && n.title === 'GJ Points removed' && /CallDesk rules changed/.test(n.body)));
  // CallDesk again for the same day, new rules (cd2 refs): what CallDesk sends now comes in once
  const ctx2 = w.ctx(D, '23:55');
  Points.fromSync(ctx2, D, [], [
    { name: 'Neha', role: 'telecaller', counts: { daily_report_missing: 1 } }]);
  ctx2.db.flush && ctx2.db.flush();
  assert.deepEqual(live().map(r => [r.personId, r.item, Number(r.points)]), [['neha', 'calldesk-report', 1]]);
  const n = w.sheet('Points').length;
  const ctx3 = w.ctx(D, '23:58');
  Points.fromSync(ctx3, D, [], [{ name: 'Neha', role: 'telecaller', counts: { daily_report_missing: 1 } }]);
  ctx3.db.flush && ctx3.db.flush();
  assert.equal(w.sheet('Points').length, n);
  assert.equal(w.sheet('Points').filter(r => r.source !== 'calldesk').length, learnBefore);
});

test('bug 24 Dec 2026: the 5 / 10 / 15 steps go by number - points down withdraws the TOP step, up again writes it once; a step Varun took back stays back', () => {
  const w = world('2026-12-01');
  const D = '2026-12-22';
  const rec = (who, item, note, hhmm) => w.ok(w.call(D, hhmm || '18:00', 'recordPoint', 'aakash', { personId: who, item, date: D, note }));
  const steps = (who) => w.sheet('Violations').filter(v => v.personId === who && v.source === 'points' && v.disputeState !== 'removed').map(v => v.rule).sort();
  // 15 points: five 3-pointers
  const ids = ['a', 'b', 'c', 'd', 'e'].map((n, i) => rec('vikas', 'false-dead', 'job ' + n, '18:0' + i).id);
  assert.deepEqual(steps('vikas'), ['points:10', 'points:15', 'points:5']);
  // one removed: 12 points -> the 15-point step goes (before the fix: the 5-point step went)
  w.ok(w.call(D, '18:10', 'removePoint', 'aakash', { id: ids[4], note: 'wrong job' }));
  assert.deepEqual(steps('vikas'), ['points:10', 'points:5']);
  const gone = w.sheet('Violations').filter(v => v.personId === 'vikas' && v.disputeState === 'removed');
  assert.deepEqual(gone.map(v => [v.rule, v.disputeDecidedBy]), [['points:15', 'system']]);
  assert.ok(w.sheet('Notifications').some(n => n.to === 'vikas' && n.title === 'Violation withdrawn' && /15 points/.test(n.body)));
  // up again to 15: the 15-point step once (before the fix: "points:10" twice or "points:15" twice)
  rec('vikas', 'part-missing', 'job f', '18:12');
  assert.deepEqual(steps('vikas'), ['points:10', 'points:15', 'points:5']);
  // down to 3 points and up again: never two of a step
  [ids[0], ids[1], ids[2]].forEach((id, i) => w.ok(w.call(D, '18:2' + i, 'removePoint', 'varun', { id, note: 'x' })));
  assert.deepEqual(steps('vikas'), ['points:5']); // 6 points left
  rec('vikas', 'false-dead', 'job g', '18:30'); rec('vikas', 'false-dead', 'job h', '18:31'); rec('vikas', 'false-dead', 'job i', '18:32');
  assert.deepEqual(steps('vikas'), ['points:10', 'points:15', 'points:5']);
  assert.equal(w.ok(w.call(D, '18:40', 'points', 'aakash', {})).people.find(p => p.personId === 'vikas').total, 15);

  // Varun takes the 5-point violation back by hand: the next point does not write it again; the 10-point step still comes at 10.
  rec('neha', 'false-dead', 'n1', '19:00'); rec('neha', 'false-dead', 'n2', '19:01'); // 6 points
  assert.deepEqual(steps('neha'), ['points:5']);
  const v5 = w.sheet('Violations').find(v => v.personId === 'neha' && v.rule === 'points:5');
  w.ok(w.call(D, '19:05', 'removeViolation', 'varun', { id: v5.id, note: 'first month of GJ Points' }));
  rec('neha', 'no-gj-sticker', 'n3', '19:06'); // 7 points
  assert.deepEqual(steps('neha'), []);
  rec('neha', 'false-dead', 'n4', '19:07'); // 10 points
  assert.deepEqual(steps('neha'), ['points:10']);
  // put back by Varun: it counts again
  w.ok(w.call(D, '19:10', 'restoreViolation', 'varun', { id: v5.id, note: 'counts after all' }));
  rec('neha', 'no-gj-sticker', 'n5', '19:11');
  assert.deepEqual(steps('neha'), ['points:10', 'points:5']);
});

test('bug 24 Dec 2026: a CallDesk login of Aakash / Varun is not reported as "a shared login"; the day before read again adds only what is new', () => {
  const w = world('2026-12-01');
  const D = '2026-12-24';
  const out = w.sync(D, '23:05', D, [], [
    { name: 'Aakash', role: 'telecaller', counts: { rang_not_picked: 4 } }, { name: 'varun', role: 'repair', counts: { idle_gap: 1 } },
    { name: 'Desk 2', role: 'telecaller', counts: { idle_gap: 1 } },
    { name: 'Pooja', role: 'telecaller', counts: { daily_report_missing: 1, missed_pct: 1 } }]);
  assert.deepEqual(out.unmatched, ['Desk 2']);
  assert.equal(w.sheet('Points').filter(r => r.personId === 'aakash' || r.personId === 'varun').length, 0);
  const note = w.sheet('Notifications').find(n => n.to === 'varun' && /shared login/.test(n.title));
  assert.ok(note && /"Desk 2"/.test(note.body) && !/Aakash|varun/i.test(note.body.replace('Desk 2', '')));
  // 23:40 the same evening: Varun presses "Count as violation" on two calls. The next night reads 24 Dec once more.
  const live = () => w.sheet('Points').filter(r => r.personId === 'pooja' && r.date === D && r.status !== 'removed').map(r => r.item);
  assert.deepEqual(live(), ['calldesk-report', 'calldesk-missed']);
  w.sync('2026-12-25', '23:05', D, [], [{ name: 'Pooja', role: 'telecaller', counts: { daily_report_missing: 1, missed_pct: 1, low_score: 2 } }]);
  assert.deepEqual(live(), ['calldesk-report', 'calldesk-missed', 'calldesk-low-score']); // 3 CallDesk points a day at most
  const n = w.sheet('Points').length;
  w.sync('2026-12-26', '23:05', D, [], [{ name: 'Pooja', role: 'telecaller', counts: { daily_report_missing: 1, missed_pct: 1, low_score: 2 } }]);
  assert.equal(w.sheet('Points').length, n);
  // the nightly job asks CallDesk for the day before too (from 24 Dec 2026 on)
  const main = require('node:fs').readFileSync(__dirname + '/../src/gas/main.js', 'utf8');
  assert.match(main, /if \(before >= '2026-12-24'\)[\s\S]{0,260}calldesk_day_counts[\s\S]{0,700}GJPoints\.fromSync\(ctx, before, \[\], callsBefore\);\s*GJPoints\.fromSync\(ctx, day, learn, calls\);/);
});

test('bug 24 Dec 2026: a day read a second time (the next night) never goes over 3 CallDesk points; a locked month is left alone', () => {
  const w = world('2026-12-01');
  const D = '2026-12-26';
  const rows = (p, d) => w.sheet('Points').filter(r => r.personId === p && r.date === (d || D) && r.source === 'calldesk');
  const sum = (p, d) => rows(p, d).filter(r => r.status !== 'removed').reduce((a, r) => a + Number(r.points), 0);
  const items = (p, d) => rows(p, d).filter(r => r.status !== 'removed').map(r => r.item);
  // the night itself: three 1-point mistakes = 3 points for Pooja, 1 point for Vikas
  w.sync(D, '23:05', D, [], [{ name: 'Pooja', role: 'telecaller', counts: { daily_report_missing: 1, missed_pct: 1, rang_not_picked: 2 } },
    { name: 'Vikas', role: 'telecaller', counts: { daily_report_missing: 1 } }]);
  assert.deepEqual([sum('pooja'), sum('vikas')], [3, 1]);
  // 23:30: Varun confirms "wrong information" for both (2 points; the first item of the list). The next night reads the day again.
  const again = [{ name: 'Pooja', role: 'telecaller', counts: { hard_fail: 1, daily_report_missing: 1, missed_pct: 1, rang_not_picked: 2 } },
    { name: 'Vikas', role: 'telecaller', counts: { hard_fail: 1, daily_report_missing: 1, idle_gap: 1 } }];
  w.sync('2026-12-27', '23:05', D, [], again);
  assert.equal(sum('pooja'), 3, 'Pooja had 3 already: the late 2-point entry does not fit (before the fix: 5 points)');
  assert.deepEqual(items('pooja'), ['calldesk-report', 'calldesk-missed', 'calldesk-rang']);
  assert.deepEqual(items('vikas'), ['calldesk-report', 'calldesk-wrong-info'], 'Vikas had 1: the 2-point entry fits (3), the next 1-point entry does not');
  assert.equal(sum('vikas'), 3);
  // read a third time: nothing new
  const n = w.sheet('Points').length;
  w.sync('2026-12-28', '23:05', D, [], again);
  assert.equal(w.sheet('Points').length, n);
  // Varun takes one of Pooja's points back: the next read neither writes it again nor fills its place with another mistake of that day (25 Dec 2026)
  const rang = rows('pooja').find(r => r.item === 'calldesk-rang');
  w.ok(w.call('2026-12-28', '11:00', 'removePoint', 'varun', { id: rang.id, note: 'Network was down' }));
  assert.equal(sum('pooja'), 2);
  w.sync('2026-12-28', '23:05', D, [], [{ name: 'Pooja', role: 'telecaller', counts: { hard_fail: 1, daily_report_missing: 1, missed_pct: 1, rang_not_picked: 2, idle_gap: 1 } }]);
  assert.deepEqual(items('pooja'), ['calldesk-report', 'calldesk-missed']);
  assert.equal(sum('pooja'), 2);
  assert.equal(rows('pooja').find(r => r.item === 'calldesk-rang').status, 'removed');

  // the last day of a month, read again on the 1st after Aakash and Varun locked the month: a locked month is never changed
  const L = '2026-12-31';
  w.sync(L, '23:05', L, [], [{ name: 'Neha', role: 'telecaller', counts: { daily_report_missing: 1 } }]);
  assert.equal(sum('neha', L), 1);
  w.ok(w.call('2027-01-01', '10:00', 'lockMonth', 'aakash', { month: '2026-12' }));
  w.ok(w.call('2027-01-01', '10:05', 'lockMonth', 'varun', { month: '2026-12' }));
  const pts = w.sheet('Points').length, vio = w.sheet('Violations').length;
  const out = w.sync('2027-01-01', '23:05', L, [], [{ name: 'Neha', role: 'telecaller', counts: { hard_fail: 1, daily_report_missing: 1 } }]);
  assert.equal(out.locked, true);
  assert.deepEqual([w.sheet('Points').length, w.sheet('Violations').length], [pts, vio]);
  assert.equal(sum('neha', L), 1);
  // January itself is read as usual
  const jan = w.sync('2027-01-01', '23:06', '2027-01-01', [], [{ name: 'Neha', role: 'telecaller', counts: { daily_report_missing: 1 } }]);
  assert.equal(jan.locked, undefined); assert.equal(sum('neha', '2027-01-01'), 1);
});

// The nightly job itself (Apps Script). Its own text is run here with stand-ins for the Google services, a clock and CallDesk.
function night(nowIst, opts) {
  opts = opts || {};
  const src = require('node:fs').readFileSync(__dirname + '/../src/gas/main.js', 'utf8').match(/function gjLearnSync_\(\) \{[\s\S]*?\n\}/)[0];
  const NOW = Date.parse(nowIst + ':00+05:30'), RealDate = Date;
  class FakeDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } }
  const fmt = (d, tz, f) => { const s = new RealDate(d.getTime() + 5.5 * 3600e3).toISOString(); return f === 'HH:mm' ? s.slice(11, 16) : s.slice(0, 10); };
  const props = Object.assign({}, opts.props), log = { rpc: [], sync: [], warn: [], flushed: 0 };
  const people = [{ id: 'pooja', phone: '9812345678' }, { id: 'neha', phone: '9812345679' }, { id: 'old', phone: '12345' }];
  const punches = [{ personId: 'pooja', date: opts.inDay || nowIst.slice(0, 10), kind: 'in' }, { personId: 'old', date: opts.inDay || nowIst.slice(0, 10), kind: 'in' }, { personId: 'neha', date: '2026-12-01', kind: 'in' }];
  const ctx = () => ({ db: { rows: t => t === 'People' ? people : t === 'Punches' ? punches : [], reset() {}, flush() { log.flushed++; } }, env: { withLock: fn => fn() } });
  const call = (name, a) => { log.rpc.push(name + ' ' + a.p_day + (a.p_mobiles ? ' ' + a.p_mobiles.join(',') : '')); if (opts.fail && opts.fail(name, a)) throw new Error('CallDesk is down'); return [{ from: name, day: a.p_day }]; };
  const run = new Function('Date', 'Utilities', 'PropertiesService', 'gjLearnKey_', 'gjCtx_', 'gjLearnCall_', 'GJPoints', 'console', src + '\nreturn gjLearnSync_();');
  let threw = '';
  try {
    run(FakeDate, { formatDate: fmt }, { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) }, () => 'key', ctx, call,
      { fromSync: (c, day, learn, calls) => { log.sync.push(day + ' learn:' + learn.length + ' calls:' + calls.length + ' from:' + (calls[0] ? calls[0].day : '')); } }, { warn: m => log.warn.push(m), error: m => log.warn.push(m), log() {} });
  } catch (e) { threw = e.message; }
  return Object.assign(log, { props, threw });
}
test('the nightly job (24 Dec 2026): reads the day before once more from 25 Dec on; a failed second read does not stop the night; a day is done once', () => {
  // 24 Dec, 23:04: the night of 24 Dec. The day before (23 Dec, the old rules, all taken back) is NOT read again.
  let n = night('2026-12-24T23:04');
  assert.deepEqual(n.rpc, ['learn_duty_post 2026-12-24 9812345678', 'calldesk_day_counts 2026-12-24']); // only phones of people who checked in, 10 digits
  assert.deepEqual(n.sync, ['2026-12-24 learn:1 calls:1 from:2026-12-24']);
  assert.equal(n.props['learn.done'], '2026-12-24'); assert.equal(n.threw, '');
  // 25 Dec, 23:10: 24 Dec is read once more (a "Count as violation" pressed after 23:00), before the day itself
  n = night('2026-12-25T23:10', { props: { 'learn.done': '2026-12-24' } });
  assert.deepEqual(n.rpc, ['learn_duty_post 2026-12-25 9812345678', 'calldesk_day_counts 2026-12-25', 'calldesk_day_counts 2026-12-24']);
  assert.deepEqual(n.sync, ['2026-12-24 learn:0 calls:1 from:2026-12-24', '2026-12-25 learn:1 calls:1 from:2026-12-25']);
  assert.equal(n.props['learn.done'], '2026-12-25');
  // the same night again (the timer fires every hour): nothing is asked, nothing is written
  n = night('2026-12-25T23:40', { props: { 'learn.done': '2026-12-25' } });
  assert.deepEqual([n.rpc, n.sync], [[], []]);
  // before 23:00 nothing happens for today; a night that was missed is sent the next day, with ITS day before
  n = night('2026-12-26T10:15', { props: { 'learn.done': '2026-12-25' } });
  assert.deepEqual([n.rpc, n.sync], [[], []]);
  n = night('2026-12-27T09:15', { props: { 'learn.done': '2026-12-25' }, inDay: '2026-12-26' });
  assert.deepEqual(n.sync, ['2026-12-25 learn:0 calls:1 from:2026-12-25', '2026-12-26 learn:1 calls:1 from:2026-12-26']);
  assert.equal(n.props['learn.done'], '2026-12-26');
  // the second read fails (CallDesk down for a moment): the night itself is still done, with a warning
  n = night('2026-12-28T23:05', { props: { 'learn.done': '2026-12-27' }, fail: (name, a) => name === 'calldesk_day_counts' && a.p_day === '2026-12-27' });
  assert.deepEqual(n.sync, ['2026-12-28 learn:1 calls:1 from:2026-12-28']);
  assert.equal(n.props['learn.done'], '2026-12-28'); assert.equal(n.threw, ''); assert.equal(n.warn.length, 1);
  // the night's own read fails: nothing is marked done (the next hour tries again)
  n = night('2026-12-29T23:05', { props: { 'learn.done': '2026-12-28' }, fail: (name, a) => name === 'calldesk_day_counts' && a.p_day === '2026-12-29' });
  assert.deepEqual(n.sync, []); assert.equal(n.props['learn.done'], '2026-12-28'); assert.match(n.threw, /CallDesk is down/);
  // month and year end: 1 Jan reads 31 Dec once more
  n = night('2027-01-01T23:05', { props: { 'learn.done': '2026-12-31' } });
  assert.deepEqual(n.sync, ['2026-12-31 learn:0 calls:1 from:2026-12-31', '2027-01-01 learn:1 calls:1 from:2027-01-01']);
});

test('Violations screen: "I have checked these" (owner only) marks them; the next one is new again (27 Dec 2026)', () => {
  const w = world('2026-12-01'), D = '2026-12-22';
  for (let i = 0; i < 3; i++) w.ok(rec(w, 'aakash', 'neha', 'delivery-charge', D, 'bill ' + i));
  const list = () => w.ok(w.call(D, '19:00', 'violations', 'varun', { month: '2026-12' })).filter(v => v.name === 'Neha' && !v.removed);
  const one = list(); assert.equal(one.length, 1); assert.equal(one[0].unseen, true);
  assert.equal(w.call(D, '19:01', 'violationsSeen', 'aakash', { upTo: one[0].at }).code, 'FORBIDDEN');
  assert.equal(w.call(D, '19:01', 'violationsSeen', 'varun', { upTo: 'x' }).code, 'BLOCKED');
  w.ok(w.call(D, '19:01', 'violationsSeen', 'varun', { upTo: one[0].at }));
  assert.equal(list()[0].unseen, false);
  for (let i = 0; i < 3; i++) w.ok(w.call('2026-12-23', '18:00', 'recordPoint', 'aakash', { personId: 'neha', item: 'delivery-charge', date: '2026-12-23', note: 'x' + i }));
  assert.deepEqual(list().map(v => v.unseen).sort(), [false, true]);
});

test('29 Dec 2026: on a delivery day a missing daily report is not counted; other mistakes, other days and a buying trip are', () => {
  const w = world('2026-12-01'), D = '2026-12-22', calls = [{ name: 'Harsh', role: 'telecaller', counts: { daily_report_missing: 1, missed_pct: 1 } }];
  const go = (id, date, status, kind) => { const c = w.ctx(date, '09:00'); c.db.insert('DeliveryDays', { id, personId: 'harsh', date, state: 'Haryana', place: 'Hansi', status, kind, startedAt: c.now, updatedAt: c.now }); if (c.db.flush) c.db.flush(); };
  go('a', D, 'On', 'delivery'); go('b', '2026-12-24', 'On', 'stock'); go('c', '2026-12-25', 'Cancelled', 'delivery'); go('d', '2026-12-26', 'On', '');
  [D, '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'].forEach(d => { w.sync(d, '23:05', d, [], calls); w.sync(d, '23:20', d, [], calls); });
  const of = item => w.sheet('Points').filter(r => r.personId === 'harsh' && r.item === item && r.status === 'counted').map(r => r.date);
  assert.deepEqual(of('calldesk-report'), ['2026-12-23', '2026-12-24', '2026-12-25']);
  assert.equal(of('calldesk-missed').length, 5);
});

test('30 Dec 2026: CallDesk points are paused: only the missing daily report counts, until the resume date; none on a day without duty', () => {
  const w = world('2026-12-01'), all = n => [{ name: n, role: 'telecaller', counts: { daily_report_missing: 1, missed_pct: 1, card_missing: 9, idle_gap: 1, hard_fail: 1, low_score: 2 } }];
  const db = w.ctx('2026-12-21', '09:00').db; db.update('Settings', 'calldeskPointsFrom', { value: '' }); if (db.flush) db.flush();
  const got = d => w.sheet('Points').filter(r => r.date === d && r.status !== 'removed').map(r => r.personId + ':' + r.item).sort();
  w.sync('2026-12-22', '23:05', '2026-12-22', [], all('Harsh')); assert.deepEqual(got('2026-12-22'), ['harsh:calldesk-report']);
  // approved full-day leave / weekly off, no check-in: not even the report. Checked in on the day off: the report counts.
  const c = w.ctx('2026-12-22', '09:00');
  c.db.insert('LeaveRequests', { id: 'lv', personId: 'pooja', kind: 'full', dates: ['2026-12-23'], status: 'Approved' }); if (c.db.flush) c.db.flush();
  w.sync('2026-12-23', '23:05', '2026-12-23', [], all('Pooja').concat(all('Harsh'))); assert.deepEqual(got('2026-12-23'), ['harsh:calldesk-report']);
  const off = '2026-12-27'; // 4th Sunday: Neha and Manish are off, Harsh is not
  w.ok(w.call(off, '10:30', 'checkIn', 'manish', PIC));
  w.sync(off, '23:05', off, [], all('Neha').concat(all('Manish'), all('Harsh'))); assert.deepEqual(got(off), ['harsh:calldesk-report', 'manish:calldesk-report']);
  // resume from 29 Dec: the 28th, read once more on the 29th, stays report-only
  const r = w.ctx('2026-12-29', '09:00').db; r.update('Settings', 'calldeskPointsFrom', { value: '2026-12-29' }); if (r.flush) r.flush();
  w.sync('2026-12-29', '23:05', '2026-12-28', [], all('Harsh')); w.sync('2026-12-29', '23:05', '2026-12-29', [], all('Harsh'));
  assert.deepEqual(got('2026-12-28'), ['harsh:calldesk-report']); assert.ok(got('2026-12-29').length > 1);
});
