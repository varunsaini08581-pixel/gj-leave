/**
 * Read models for the Aakash / Varun screens (handoff 3.11): Today board, "Today at GJ",
 * calendar, month report and the month lock.
 */
(function (root) {
  'use strict';
  var req = (typeof require !== 'undefined') ? require : null;
  var Cal = req ? req('../rules/calendar.js') : root.GJCalendar;
  var Clash = req ? req('../rules/clash.js') : root.GJClash;
  var Core = req ? req('./core.js') : root.GJCore;
  var Att = req ? req('./attendance.js') : root.GJAttendance;
  var Delivery = req ? req('./delivery.js') : root.GJDelivery;
  var H = Core._;

  function boss(actor) { if (actor.role === 'staff') H.fail('FORBIDDEN', 'Only Aakash or Varun.'); }
  function staff(ctx) { return ctx.db.rows('People').filter(function (p) { return p.active !== false && p.role === 'staff'; }); }
  function hhmmToMin(t) { var a = t.split(':'); return +a[0] * 60 + +a[1]; }
  function istMin(ms) { var d = new Date(ms + H.IST_OFFSET_MS); return d.getUTCHours() * 60 + d.getUTCMinutes(); }

  /** Who is in, late, not in yet, on leave, out right now. */
  function board(ctx, actor) {
    boss(actor);
    var date = H.today(ctx), now = istMin(ctx.now);
    return { date: date, closed: !!H.closedSet(ctx)[date], people: staff(ctx).map(function (p) {
      var punches = ctx.db.rows('Punches').filter(function (x) { return x.personId === p.id && x.date === date; });
      var pin = punches.filter(function (x) { return x.kind === 'in'; })[0], pout = punches.filter(function (x) { return x.kind === 'out'; })[0];
      var leave = ctx.db.rows('LeaveRequests').filter(function (r) { return r.personId === p.id && (r.status === 'Approved' || r.status === 'Recorded') && r.dates.indexOf(date) !== -1; })[0];
      var outing = ctx.db.rows('Outings').filter(function (o) { return o.personId === p.id && o.date === date && o.status === 'Approved'; })[0];
      var day = Att.expectedDay(ctx, p, date), start = day.start;
      // Bug fix (24 Dec 2026): a day outside the shop (delivery, buying laptops) has no "late". The board and the daily summary
      // called such a person late (daily summary of 20 Dec 2026, Harsh's delivery day: "Late: Harsh 116 min (in 13:56)"); the
      // board now says where the person is instead.
      var trip = Delivery.info(ctx, p.id, date);
      var state = Cal.isRosterOff(p, date) ? 'Roster off' : leave && leave.kind === 'full' ? (leave.route === 'system' ? 'Absent' : 'On leave') : pout ? 'Checked out' : outing ? 'Out right now'
        : pin ? 'In' : now > start + 10 && !trip ? 'Not in yet – late' : 'Not in yet';
      return { id: p.id, name: p.name, group: p.group, state: state, dutyStart: H.dutyOn(ctx, p, date).start, dueAt: start, checkInAt: pin ? pin.at : '', checkOutAt: pout ? pout.at : '',
        outside: trip || '', lateMinutes: trip || Cal.isRosterOff(p, date) || H.closedSet(ctx)[date] || (leave && leave.kind === 'full') ? 0 : pin ? Att.uncovered(start, istMin(pin.at), day.win) : (state.indexOf('late') !== -1 ? now - start : 0), photoId: pin ? pin.photoId : '', flag: pin ? pin.flag : '',
        halfDay: leave && leave.kind === 'half' ? leave.halfStart : '', outSince: outing ? outing.approvedAt : '' };
    }) };
  }

  /** Today's check-in photos: visible to all staff, the owner and the manager. Aakash and Varun can look at an earlier day. */
  function todayAtGJ(ctx, actor, day) {
    var date = H.today(ctx), names = {};
    if (day !== undefined && day !== null && day !== '') {
      boss(actor || { role: 'staff' });
      if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day > date) H.fail('BLOCKED', 'Choose a day up to today.');
      date = day;
    }
    ctx.db.rows('People').forEach(function (p) { names[p.id] = p.name; });
    var punches = ctx.db.rows('Punches').filter(function (x) { return x.date === date; });
    // fullId / outPhotoId: the full photos, only for those who may already open them (Varun, Aakash, the person himself).
    var sees = function (x) { return !!actor && (actor.role !== 'staff' || actor.id === x.personId); };
    return punches.filter(function (x) { return x.kind === 'in'; }).map(function (x) {
      var out = punches.filter(function (o) { return o.kind === 'out' && o.personId === x.personId; })[0], mine = sees(x);
      return { name: names[x.personId], at: x.at, photoId: x.thumbId || (mine ? x.photoId : ''), fullId: x.photoId && mine ? x.photoId : '',
        outAt: out ? out.at : '', outPhotoId: out && out.photoId && mine ? out.photoId : '', outFlag: out && mine ? out.flag || '' : '', outDistance: out && mine ? out.distance : '',
        outBy: out && mine ? out.enteredBy || '' : '' };
    });
  }

  /** Month grid by group, with roster Sundays, restrictions and clash-risk days. */
  function calendar(ctx, actor, monthKey) {
    boss(actor);
    validMonth(monthKey);
    var people = staff(ctx), names = {}, map = H.peopleMap(ctx), rules = H.rules(ctx);
    ctx.db.rows('People').forEach(function (p) { names[p.id] = p.name; });
    var leaves = ctx.db.rows('LeaveRequests').filter(function (r) { return r.status === 'Approved' || r.status === 'Recorded' || H.OPEN[r.status] || r.status === 'Absent – unannounced'; });
    var away = H.approvedAway(ctx);
    var days = [];
    for (var i = 1; i <= Cal.daysInMonth(monthKey); i++) {
      var d = monthKey + '-' + (i < 10 ? '0' + i : i), entries = [];
      people.forEach(function (p) { if (Cal.isRosterOff(p, d)) entries.push({ name: p.name, group: p.group, kind: 'roster' }); });
      leaves.forEach(function (r) { if (r.dates.indexOf(d) !== -1) entries.push({ name: names[r.personId], kind: r.kind === 'half' ? 'half' : 'leave', status: r.status }); });
      // Clash risk: a rule is at its minimum, so the next request from that group will be refused.
      var awayMap = Clash.awayOn(d, map, away), risk = [];
      rules.forEach(function (rule) {
        if (rule.on === false) return;
        var present = rule.members.filter(function (m) { return !awayMap[m]; }).length;
        if (present <= rule.minPresent) risk.push(rule.label);
      });
      var restr = H.restrictions(ctx).filter(function (r) { return r.on !== false && d >= r.from && d <= r.to; }).map(function (r) { return { note: r.note, rule: r.rule }; });
      days.push({ date: d, sunday: Cal.nthSunday(d), entries: entries, risk: risk, restrictions: restr });
    }
    return { month: monthKey, days: days };
  }

  /** Restrictions that apply to the caller, shown on the apply form before dates are picked. */
  function myRestrictions(ctx, actor) {
    var me = H.find(ctx, 'People', actor.id), today = H.today(ctx);
    return H.restrictions(ctx).filter(function (r) {
      if (r.on === false || r.to < today) return false;
      return r.appliesTo ? r.appliesTo.indexOf(me.name) !== -1 : !me.noClash;
    }).map(function (r) { return { from: r.from, to: r.to, note: r.note, rule: r.rule, fromTime: r.fromTime || '', toTime: r.toTime || '' }; });
  }

  /** What the approver needs on a pending card: the rule result, who else is away, the person's month so far. */
  function pendingContext(ctx, r) {
    var p = H.find(ctx, 'People', r.personId), out = { ruleResult: [], awayToo: [], month: null };
    if (!p) return out;
    try {
      var ev = H.evaluate(ctx, p, { kind: r.kind, dates: r.dates, halfStart: r.halfStart, reasonCode: r.reasonCode, reasonText: r.reasonText || '-', extremeEmergency: r.extremeEmergency }, r.id, { at: r.submittedAt, exception: r.noticeException || '' });
      out.ruleResult = (ev.reasons || []).concat(ev.warnings || []);
    } catch (e) { out.ruleResult = []; }
    var map = H.peopleMap(ctx), away = H.approvedAway(ctx, r.id), seen = {};
    r.dates.forEach(function (d) {
      var m = Clash.awayOn(d, map, away);
      Object.keys(m).forEach(function (name) { if (name !== p.name && !seen[name + d]) { seen[name + d] = 1; out.awayToo.push({ name: name, date: d, why: m[name] === 'roster' ? 'roster Sunday' : 'away' }); } });
    });
    // Owner: from the 4th request of one day, everyone sees it in red.
    var h0 = (r.history || [])[0];
    if (h0 && h0.action === 'submitted' && h0.by === r.personId) { var nth = H.sentOnDay(ctx, r.personId, h0.at, r.id, true) + 1; if (nth > 3) out.tooMany = nth; }
    var mm = Att.myMonth(ctx, p.id, Cal.monthKey(r.dates[0]));
    out.month = { leaves: mm.leaves.total, free: mm.leaves.free, emergencies: mm.leaves.emergencies, bankLeft: mm.bank.left, violations: mm.ladder.violations, days: mm.leaves.days || [] };
    return out;
  }

  function validMonth(monthKey) { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(monthKey))) H.fail('BLOCKED', 'Pick a month.'); }
  /** Everyone who belongs in a month's report: today's staff, and anyone who has left but has entries in that month. */
  function staffForMonth(ctx, monthKey) {
    var seen = {};
    ['LeaveRequests', 'Punches', 'DayMinutes', 'Violations'].forEach(function (tab) {
      ctx.db.rows(tab).forEach(function (r) {
        var dates = tab === 'LeaveRequests' ? r.dates : [r.date];
        if (dates.some(function (d) { return Cal.monthKey(String(d)) === monthKey; })) seen[r.personId] = true;
      });
    });
    return ctx.db.rows('People').filter(function (p) { return p.role === 'staff' && (p.active !== false || seen[p.id]); });
  }
  function lockedMonths(ctx) {
    var m = {}; ctx.db.rows('MonthSheet').forEach(function (r) { if (r.personId !== 'correction' && r.personId !== 'lock-ack') m[r.month] = true; });
    return m;
  }

  /** All staff for one month. If the month is locked, the locked result is returned, plus later corrections. */
  function monthReport(ctx, actor, monthKey) {
    boss(actor);
    validMonth(monthKey);
    var locked = ctx.db.rows('MonthSheet').filter(function (r) { return r.month === monthKey; });
    var acks = locked.filter(function (r) { return r.personId === 'lock-ack'; }).map(function (r) { return r.result && r.result.by ? r.result.by : 'confirmed'; });
    var rows = locked.filter(function (r) { return r.personId !== 'correction' && r.personId !== 'lock-ack'; });
    // A locked result damaged by hand is left out and named, instead of breaking the whole report.
    var bad = rows.filter(function (r) { return !(r.result && typeof r.result === 'object' && typeof r.result.name === 'string'); }).map(function (r) { return r.personId; });
    var good = rows.filter(function (r) { return bad.indexOf(r.personId) === -1; });
    var overrides = ctx.db.rows('LeaveRequests').filter(function (r) { return r.override && Cal.monthKey(r.dates[0]) === monthKey; })
      .map(function (r) { var p = H.find(ctx, 'People', r.personId); return { personId: r.personId, name: p ? p.name : '', dates: r.dates, reason: r.override }; });
    if (rows.length) return { month: monthKey, locked: true, lockedBy: rows[0].lockedBy, lockedAt: rows[0].lockedAt, people: good.map(function (r) { return r.result; }), damaged: bad,
      corrections: locked.filter(function (r) { return r.personId === 'correction' && r.result && typeof r.result.name === 'string'; }).map(function (r) { return r.result; }), overrides: overrides };
    return { month: monthKey, locked: false, lockConfirmedBy: acks, people: staffForMonth(ctx, monthKey).map(function (p) { return Att.myMonth(ctx, p.id, monthKey); }), corrections: [], overrides: overrides };
  }

  /** Lock a finished month. After the lock nothing in it is recalculated; corrections are new logged entries. */
  function lockMonth(ctx, actor, monthKey) {
    return ctx.env.withLock(function () {
      boss(actor);
      validMonth(monthKey);
      if (monthKey >= Cal.monthKey(H.today(ctx))) H.fail('BLOCKED', 'A month can be locked only after it has ended.');
      if (lockedMonths(ctx)[monthKey]) H.fail('BLOCKED', 'This month is already locked.');
      // Handoff 3.11: Aakash AND Varun lock the month. The first one confirms; the lock happens when the other one confirms too.
      var acks = ctx.db.rows('MonthSheet').filter(function (r) { return r.month === monthKey && r.personId === 'lock-ack'; });
      var otherRole = actor.role === 'owner' ? 'manager' : 'owner', others = H.byRole(ctx, otherRole);
      if (others.length && acks.some(function (a) { return a.lockedBy === actor.id; })) H.fail('BLOCKED', 'You have already confirmed. Waiting for ' + others.map(function (o) { return o.name; }).join(' / ') + '.');
      if (others.length && !acks.length) {
        ctx.db.insert('MonthSheet', { id: ctx.env.randomId(), month: monthKey, personId: 'lock-ack', result: { by: actor.name, at: ctx.now }, lockedBy: actor.id, lockedAt: ctx.now });
        H.audit(ctx, actor.id, 'month.lock-confirm', monthKey);
        others.forEach(function (o) { H.notify(ctx, o.id, 'month', 'Month report ready to lock: ' + monthKey, actor.name + ' has confirmed it. Check the report and lock it.', monthKey); });
        return { month: monthKey, locked: false, waitingFor: others.map(function (o) { return o.name; }) };
      }
      // The absent check of the last days of the month may not have run yet (a missed night job): it runs now, before anything is locked.
      var first = H.settingValue(ctx, 'startDate'), lastDay = monthKey + '-' + Cal.daysInMonth(monthKey);
      for (var back = 6; back >= 0; back--) { var dd = Cal.addDays(lastDay, -back); if (Cal.monthKey(dd) === monthKey && dd < H.today(ctx) && (!first || dd >= first)) Att.endOfDay(ctx, dd); }
      // Everything else of this month that is still waiting is closed with it: nothing of a locked month can wait, or remind, for ever.
      var inMonth = function (d) { return Cal.monthKey(d) === monthKey; };
      ctx.db.rows('ShortRequests').forEach(function (q) { if (q.status === 'Pending' && inMonth(q.date)) { ctx.db.update('ShortRequests', q.id, { status: 'Closed', decisionReason: 'Not decided before the month was locked', decidedBy: actor.id, decidedAt: ctx.now }); if (H.hooks.recountDay) H.hooks.recountDay(ctx, q.personId, q.date); } });
      ctx.db.rows('Outings').forEach(function (o) {
        if (!inMonth(o.date)) return;
        if (o.status === 'Back') ctx.db.update('Outings', o.id, { status: 'Confirmed', confirmedAt: ctx.now, confirmedBy: actor.id });
        else if (o.status === 'Pending' || o.status === 'Approved') ctx.db.update('Outings', o.id, { status: 'Closed', decisionReason: 'Closed with the month lock' });
      });
      ctx.db.rows('Punches').forEach(function (x) { if (inMonth(x.date) && x.dress && !x.dressDecision && Att.dressIssues(x.dress).length) ctx.db.update('Punches', x.id, { dressDecision: 'dismissed' }); });
      var people = staffForMonth(ctx, monthKey), results = people.map(function (p) { return Att.myMonth(ctx, p.id, monthKey); });
      // A request of this month that nobody decided is closed with the month (its days are in the locked
      // result as "counted, not decided"); it must not wait, and remind Aakash, for ever.
      ctx.db.rows('LeaveRequests').forEach(function (r) {
        var shut = lockedMonths(ctx);
        if (!H.OPEN[r.status] || !r.dates.every(function (d) { return Cal.monthKey(d) === monthKey || shut[Cal.monthKey(d)]; })) return;
        ctx.db.update('LeaveRequests', r.id, { status: 'Cancelled', decisionReason: 'Not decided before ' + monthKey + ' was locked', decidedBy: actor.id, decidedAt: ctx.now,
          history: H.hist(r.history, [{ at: ctx.now, by: actor.id, action: 'closed with the month lock' }]) });
        H.notify(ctx, r.personId, 'decision', 'Leave request closed', H.niceDates(r.dates) + ' was not decided before the month was locked. Ask Aakash if a correction is needed.', r.id);
      });
      people.forEach(function (p, i) {
        ctx.db.insert('MonthSheet', { id: ctx.env.randomId(), month: monthKey, personId: p.id, result: results[i], lockedBy: actor.id, lockedAt: ctx.now });
      });
      H.audit(ctx, actor.id, 'month.lock', monthKey);
      H.byRole(ctx, 'owner').concat(H.byRole(ctx, 'manager')).forEach(function (m) { if (m.id !== actor.id) H.notify(ctx, m.id, 'month', 'Month locked: ' + monthKey, 'Locked by ' + actor.name, monthKey); });
      return { month: monthKey, locked: true };
    });
  }

  function addCorrection(ctx, actor, monthKey, personId, note) {
    return ctx.env.withLock(function () {
      boss(actor);
      validMonth(monthKey);
      if (!lockedMonths(ctx)[monthKey]) H.fail('BLOCKED', 'This month is not locked. Change the entry itself.');
      if (!String(note || '').trim()) H.fail('REASON', 'Write the correction.');
      var names = {}; ctx.db.rows('People').forEach(function (p) { names[p.id] = p.name; });
      var twice = ctx.db.rows('MonthSheet').some(function (m) { return m.month === monthKey && m.personId === 'correction' && m.result && m.result.personId === personId && m.result.note === String(note).trim() && m.lockedBy === actor.id; });
      if (twice) return { ok: true, repeated: true }; // the same correction sent again (a retry) is one correction
      ctx.db.insert('MonthSheet', { id: ctx.env.randomId(), month: monthKey, personId: 'correction',
        result: { personId: personId, name: names[personId] || '', note: String(note).trim(), by: actor.name, at: ctx.now }, lockedBy: actor.id, lockedAt: ctx.now });
      H.audit(ctx, actor.id, 'month.correction', monthKey, { personId: personId, note: note });
      return { ok: true };
    });
  }

  var api = { board: board, todayAtGJ: todayAtGJ, calendar: calendar, myRestrictions: myRestrictions, monthReport: monthReport, lockMonth: lockMonth,
    addCorrection: addCorrection, lockedMonths: lockedMonths, pendingContext: pendingContext };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJViews = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
