/**
 * Progress: levels, XP, streaks and badges (owner, 9 Dec 2026: "Sabko sabka").
 * READ-ONLY. Everything is worked out from attendance that already exists (check-ins, late / early minutes,
 * violations, leaves, roster Sundays, closed days). Nothing is stored and nothing else changes.
 *
 * Fair by design:
 *  - Only working days count. An approved leave, a roster Sunday off and a shop-closed day neither build nor break
 *    a streak, and earn nothing.
 *  - XP is earned only by attendance (being there, on time, for the full day). Opening the app earns nothing.
 *  - Another person sees only name, level, XP, streak and badges: never a leave, a violation, minutes or pay.
 */
(function (root) {
  'use strict';
  var req = (typeof require !== 'undefined') ? require : null;
  var Cal = req ? req('../rules/calendar.js') : root.GJCalendar;
  var Core = req ? req('./core.js') : root.GJCore;
  var H = Core._;

  var XP = { present: 10, onTime: 5, fullDay: 5, perfectWeek: 25, cleanMonth: 100 };
  var LEVELS = [[0, 'Starter'], [100, 'Steady'], [250, 'Reliable'], [450, 'Dependable'], [700, 'Professional'], [1000, 'Expert'],
    [1400, 'Senior'], [1900, 'Elite'], [2500, 'Master'], [3200, 'Legend']];
  var MAX_DAYS = 400; // the oldest day ever looked at: keeps the work small on the Sheet
  var BADGES = [
    ['onTime', 'On-Time Star', 'On time on 10 working days this month'],
    ['perfectWeek', 'Perfect Week', 'Every working day of a week present, on time, full day, no violation'],
    ['streak10', 'Reliability Streak', '10 good working days in a row'],
    ['streak20', 'Consistency Champion', '20 good working days in a row'],
    ['excellence', 'Attendance Excellence', 'Present on every working day of a full month'],
    ['milestone', 'Monthly Milestone', 'A full month with no violation'],
    ['improved', 'Improvement Champion', 'Fewer late days than the month before (that month had 3 or more)']
  ];

  function addDays(d, n) { return new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10); }
  function weekKey(d) { // Monday of the week
    var t = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))), wd = (t.getUTCDay() + 6) % 7;
    return addDays(d, -wd);
  }
  function levelOf(xp) {
    var i = 0; while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1][0]) i++;
    var next = LEVELS[i + 1];
    return { level: i + 1, name: LEVELS[i][1], from: LEVELS[i][0], to: next ? next[0] : null, nextName: next ? next[1] : null };
  }

  /** One index of everything, made once per call (the Sheet is read once, not per day). */
  function index(ctx) {
    var by = function (tab, filter) {
      var m = {};
      ctx.db.rows(tab).forEach(function (r) { if (filter && !filter(r)) return; var k = r.personId + '|' + r.date; (m[k] = m[k] || []).push(r); });
      return m;
    };
    var fullLeave = {};
    ctx.db.rows('LeaveRequests').forEach(function (r) {
      if (!(r.status === 'Approved' || r.status === 'Recorded') || r.kind !== 'full') return;
      (r.dates || []).forEach(function (d) { fullLeave[r.personId + '|' + d] = true; });
    });
    var first = null;
    ctx.db.rows('Punches').forEach(function (p) { if (p.kind === 'in' && (!first || p.date < first)) first = p.date; });
    return { punches: by('Punches'), minutes: by('DayMinutes', function (m) { return m.minutes > 0; }), violations: by('Violations', function (v) { return v.disputeState !== 'removed'; }), fullLeave: fullLeave, closed: H.closedSet(ctx), first: first };
  }

  /** The days of one person, oldest first: { date, kind: 'skip' | 'good' | 'ok' | 'bad', onTime, fullDay, present }. */
  function days(ctx, ix, person, upTo) {
    var today = H.today(ctx), start = ix.first;
    if (!start) return [];
    if (person.joinedOn && person.joinedOn > start) start = person.joinedOn;
    if (start < addDays(upTo, -MAX_DAYS)) start = addDays(upTo, -MAX_DAYS);
    var out = [];
    for (var d = start; d <= upTo; d = addDays(d, 1)) {
      var k = person.id + '|' + d, ps = ix.punches[k] || [];
      var pin = ps.filter(function (p) { return p.kind === 'in'; })[0], pout = ps.filter(function (p) { return p.kind === 'out'; })[0];
      var asOn = Cal.asOn(person, d);
      if (asOn.active === false) { out.push({ date: d, kind: 'skip' }); continue; }
      var working = !ix.fullLeave[k] && !Cal.isRosterOff(person, d) && !ix.closed[d];
      if (!working) { out.push({ date: d, kind: 'skip' }); continue; }
      // Today is judged only when it is complete (checked out); a day still going on neither counts nor breaks.
      if (d === today && !pout) { out.push({ date: d, kind: 'skip', pending: true }); continue; }
      var mins = ix.minutes[k] || [], viol = (ix.violations[k] || []).length > 0;
      if (!pin) { out.push({ date: d, kind: 'bad', present: false }); continue; }
      var late = mins.some(function (m) { return m.kind === 'late'; }), lateUninformed = mins.some(function (m) { return m.kind === 'late' && !m.informed; });
      var early = mins.some(function (m) { return m.kind === 'early'; }), earlyUninformed = mins.some(function (m) { return m.kind === 'early' && !m.informed; });
      var onTime = !late, fullDay = !!pout && !early;
      // Good: present, on time (or late with approval), stayed (or left early with approval), no violation that day.
      var kind = viol || lateUninformed || earlyUninformed ? 'bad' : (onTime && fullDay ? 'good' : 'ok');
      out.push({ date: d, kind: kind, present: true, onTime: onTime, fullDay: fullDay, viol: viol });
    }
    return out;
  }

  function summarise(ctx, ix, person) {
    var today = H.today(ctx), list = days(ctx, ix, person, today), month = today.slice(0, 7);
    var xp = 0, streak = 0, best = 0, weeks = {}, months = {};
    list.forEach(function (x) {
      if (x.kind === 'skip') return;
      var wk = weekKey(x.date), mo = x.date.slice(0, 7);
      var w = weeks[wk] = weeks[wk] || { n: 0, good: 0 }, m = months[mo] = months[mo] || { n: 0, present: 0, late: 0, viol: 0, onTime: 0, good: 0 };
      w.n++; m.n++;
      if (x.present) { m.present++; xp += XP.present; if (x.onTime) { xp += XP.onTime; m.onTime++; } else m.late++; if (x.fullDay) xp += XP.fullDay; }
      if (x.viol) m.viol++;
      if (x.kind === 'good') { w.good++; m.good++; }
      if (x.kind === 'bad') streak = 0; else { streak++; if (streak > best) best = streak; }
    });
    var thisWeek = weekKey(today), perfectWeeks = 0, perfectThisMonth = 0;
    Object.keys(weeks).forEach(function (k) {
      var w = weeks[k];
      if (k !== thisWeek && w.n >= 4 && w.good === w.n) { perfectWeeks++; xp += XP.perfectWeek; if (addDays(k, 6).slice(0, 7) === month) perfectThisMonth++; }
    });
    var cleanMonths = 0, fullMonths = 0;
    Object.keys(months).forEach(function (k) {
      var m = months[k];
      if (k === month || m.n < 15) return; // only a complete month with enough working days
      if (m.viol === 0) { cleanMonths++; xp += XP.cleanMonth; }
      if (m.present === m.n) fullMonths++;
    });
    var cur = months[month] || { n: 0, present: 0, late: 0, viol: 0, onTime: 0, good: 0 };
    var prevKey = addDays(month + '-01', -1).slice(0, 7), prev = months[prevKey];
    var earned = {
      onTime: cur.onTime >= 10, perfectWeek: perfectWeeks > 0, streak10: best >= 10, streak20: best >= 20,
      excellence: fullMonths > 0, milestone: cleanMonths > 0, improved: !!prev && prev.late >= 3 && cur.n >= 10 && cur.late < prev.late
    };
    var progress = {
      onTime: Math.min(cur.onTime, 10) + ' of 10', perfectWeek: perfectWeeks ? perfectWeeks + ' so far' : 'Not yet', streak10: Math.min(best, 10) + ' of 10',
      streak20: Math.min(best, 20) + ' of 20', excellence: fullMonths ? fullMonths + ' month' + (fullMonths > 1 ? 's' : '') : 'Counted at month end',
      milestone: cleanMonths ? cleanMonths + ' month' + (cleanMonths > 1 ? 's' : '') : 'Counted at month end', improved: prev && prev.late >= 3 ? 'Last month: ' + prev.late + ' late days' : 'Not open this month'
    };
    var last14 = list.slice(-14).map(function (x) { return x.kind === 'skip' ? (x.pending ? 'today' : 'off') : x.kind; });
    return { xp: xp, lv: levelOf(xp), streak: streak, best: best, earned: earned, progress: progress, month: { workingDays: cur.n, good: cur.good, onTime: cur.onTime, perfectWeeks: perfectThisMonth }, last14: last14 };
  }

  function badgeList(s, full) {
    return BADGES.filter(function (b) { return full || s.earned[b[0]]; }).map(function (b) {
      var o = { key: b[0], name: b[1], earned: !!s.earned[b[0]] };
      if (full) { o.how = b[2]; o.progress = s.progress[b[0]]; }
      return o;
    });
  }

  /**
   * progress(ctx, actor): { me, team }.
   *  me: the asking person's full picture (their own month numbers, badge progress, last 14 days).
   *  team: every active person who is tracked (staff): name, level, XP, streak, earned badges. Nothing else.
   */
  function progress(ctx, actor) {
    var ix = index(ctx);
    var people = ctx.db.rows('People').filter(function (p) { return p.active !== false && p.role === 'staff'; });
    var team = people.map(function (p) {
      var s = summarise(ctx, ix, p);
      return { id: p.id, name: p.name, level: s.lv.level, levelName: s.lv.name, xp: s.xp, streak: s.streak, badges: badgeList(s, false).map(function (b) { return b.name; }) };
    }).sort(function (a, b) { return b.xp - a.xp || a.name.localeCompare(b.name); });
    var me = null;
    var self = H.find(ctx, 'People', actor.id);
    if (self && self.role === 'staff') {
      var s = summarise(ctx, ix, self);
      me = { name: self.name, xp: s.xp, level: s.lv.level, levelName: s.lv.name, levelFrom: s.lv.from, levelTo: s.lv.to, nextName: s.lv.nextName,
        streak: s.streak, bestStreak: s.best, month: s.month, last14: s.last14, badges: badgeList(s, true) };
    }
    return { me: me, team: team, rules: XP };
  }

  var api = { progress: progress, levelOf: levelOf, XP: XP, BADGES: BADGES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJProgressSrv = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
