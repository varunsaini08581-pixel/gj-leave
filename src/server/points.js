/**
 * GJ Points (owner 21 Dec 2026). Every proven mistake carries 1, 2 or 3 points. Points add up per calendar
 * month; 5, 10 and 15 points each become one violation in the same monthly ladder as the attendance
 * violations (1st = record, 2nd = target allowance lost, 3rd = notice). Some items have a monthly grace
 * (inside it a mistake is recorded with 0 points). Points come from GJ Learn and GJ CallDesk (nightly sync)
 * and from Aakash / Varun (recorded by hand, with a note or photo). Aakash or Varun can remove a wrong point
 * with a reason; the person asks within 24 hours. The manager's own points are seen by the owner only.
 */
(function (root) {
  'use strict';
  var req = (typeof require !== 'undefined') ? require : null;
  var Cal = req ? req('../rules/calendar.js') : root.GJCalendar;
  var Core = req ? req('./core.js') : root.GJCore;
  var H = Core._;

  var STEP = 5, MAX_STEPS = 3;
  // source: 'learn' / 'calldesk' = written by the nightly sync only; 'manual' = recorded by Aakash or Varun.
  var ITEMS = [
    { key: 'learn-short', item: 'GJ Learn: daily minimum not met (4 videos)', points: 2, grace: 2, source: 'learn' },
    { key: 'learn-backlog', item: 'GJ Learn: pending courses not finished by the deadline', points: 3, grace: 0, source: 'learn' },
    { key: 'calldesk-cards', item: 'CallDesk: more than 3 call cards late in a day', points: 1, grace: 0, source: 'calldesk' },
    { key: 'calldesk-missed', item: 'CallDesk: more than 10% of calls missed in a day', points: 1, grace: 0, source: 'calldesk' },
    { key: 'calldesk-callbacks', item: 'CallDesk: more than 3 callbacks late in a day', points: 1, grace: 0, source: 'calldesk' },
    { key: 'calldesk-rang', item: 'CallDesk: calls rang and not picked (after the first 5 of the day)', points: 1, grace: 0, source: 'calldesk' },
    { key: 'calldesk-report', item: 'CallDesk: daily report not sent', points: 1, grace: 0, source: 'calldesk' },
    { key: 'calldesk-wrong-info', item: 'CallDesk: wrong information given to a customer', points: 2, grace: 0, source: 'calldesk' },
    // Owner 22 Dec 2026: four more CallDesk checks, 1 point each (still at most 3 CallDesk points in a day).
    { key: 'calldesk-followups', item: 'CallDesk: more than 3 follow-ups late in a day', points: 1, grace: 0, source: 'calldesk' },
    { key: 'calldesk-hold', item: 'CallDesk: customer on hold not called before the hold ended', points: 1, grace: 0, source: 'calldesk' },
    { key: 'calldesk-low-score', item: 'CallDesk: low AI score call counted as a violation by Varun / Aakash', points: 1, grace: 0, source: 'calldesk' },
    { key: 'calldesk-idle', item: 'CallDesk: long gap in the shift with no work', points: 1, grace: 0, source: 'calldesk' },
    { key: 'repair-delivery-app', item: 'Repair job delivered without the app entry', points: 1, grace: 0, source: 'manual' },
    { key: 'sale-late', item: 'Sale not entered the same day / entered by Aakash', points: 1, grace: 2, source: 'manual' },
    { key: 'entry-by-aakash', item: 'Other app entry Aakash had to make (handover, scan, return)', points: 1, grace: 2, source: 'manual' },
    { key: 'random-check', item: 'Random check not done the same day', points: 1, grace: 1, source: 'manual' },
    { key: 'daily-count', item: 'Daily count not started or closed on time', points: 1, grace: 1, source: 'manual' },
    { key: 'handover-late', item: 'Handover not accepted within 2 working hours', points: 1, grace: 0, source: 'manual' },
    { key: 'slip-not-sent', item: 'Repair slip not marked as sent the same day', points: 1, grace: 0, source: 'manual' },
    { key: 'kit-not-issued', item: 'Kit / accessories not issued with the sale', points: 1, grace: 0, source: 'manual' },
    { key: 'no-gj-sticker', item: 'Laptop or part without a GJ sticker', points: 1, grace: 0, source: 'manual' },
    { key: 'delivery-no-checkin', item: 'Delivery / outside work without a check-in', points: 1, grace: 0, source: 'manual' },
    { key: 'arrived-back-fixed', item: '"Arrived back" not marked: Aakash corrected the time', points: 1, grace: 0, source: 'manual' },
    { key: 'checkin-by-varun', item: 'Forgotten check-in / check-out beyond Aakash\'s monthly limit', points: 1, grace: 0, source: 'manual' },
    { key: 'delivery-charge', item: 'Delivery money not handed in the same day (or at opening next day)', points: 2, grace: 0, source: 'manual' },
    { key: 'warranty-sticker', item: 'Warranty sticker not put on a sold laptop', points: 2, grace: 0, source: 'manual' },
    { key: 'return-late', item: 'Laptop back from dealer / outside: return not entered in 24 hours', points: 2, grace: 0, source: 'manual' },
    { key: 'scan-cycle', item: 'Scan cycle missed (own rota)', points: 2, grace: 0, source: 'manual' },
    { key: 'calldesk-manual', item: 'CallDesk: other call work not done (checked by Aakash)', points: 1, grace: 0, source: 'manual' },
    { key: 'false-dead', item: '"Does not power on / cannot scan" marked wrongly', points: 3, grace: 0, source: 'manual' },
    { key: 'part-missing', item: 'Part missing from a laptop with no entry', points: 3, grace: 0, source: 'manual' },
    { key: 'learn-cheating', item: 'GJ Learn: recording / cheating', points: 3, grace: 0, source: 'manual' }
  ];
  function items() { return ITEMS; }
  function item(key) { return ITEMS.filter(function (i) { return i.key === key; })[0]; }
  function live(r) { return r.status !== 'removed'; }

  function monthRows(ctx, personId, month) {
    return ctx.db.rows('Points').filter(function (r) { return r.personId === personId && String(r.date).slice(0, 7) === month; });
  }
  function monthTotal(ctx, personId, month) {
    return monthRows(ctx, personId, month).filter(function (r) { return live(r) && r.status === 'counted'; })
      .reduce(function (a, r) { return a + (Number(r.points) || 0); }, 0);
  }

  /**
   * Keeps the points violations of a month in step with the total: one per 5 points (at most 3).
   * The manager's are never written as violations (the owner sees his points only).
   */
  function ladder(ctx, personId, month, date) {
    var who = H.find(ctx, 'People', personId);
    if (!who || who.role !== 'staff') return { total: monthTotal(ctx, personId, month), added: 0 };
    var total = monthTotal(ctx, personId, month), want = Math.min(MAX_STEPS, Math.floor(total / STEP));
    // Bug fix (24 Dec 2026): the steps were put in order as TEXT ("points:10" before "points:5"). When points went down, the
    // wrong violation was withdrawn (the 5-point one, not the top one), and when they went up again the same step was written
    // twice. Each step (5, 10, 15) is now looked at by its number: it exists once while the total reaches it, and not above it.
    // A step that Varun took back by hand (or after a dispute) stays taken back: it is not written again by the next point.
    var stepOf = function (v) { return Number(String(v.rule).split(':')[1]) || 0; };
    var mine = ctx.db.rows('Violations').filter(function (v) { return v.personId === personId && v.source === 'points' && String(v.date).slice(0, 7) === month; });
    var have = mine.filter(function (v) { return v.disputeState !== 'removed'; }).sort(function (a, b) { return stepOf(a) - stepOf(b); });
    var forgiven = {}; mine.forEach(function (v) { if (v.disputeState === 'removed' && v.disputeDecidedBy && v.disputeDecidedBy !== 'system') forgiven[stepOf(v)] = 1; });
    var added = 0, kept = {};
    // A point was removed: the violations above the new total go (and a second copy of a step, if an older version wrote one).
    have.forEach(function (v) {
      var st = stepOf(v);
      if (st > 0 && st % STEP === 0 && st <= want * STEP && !kept[st]) { kept[st] = 1; return; }
      ctx.db.update('Violations', v.id, { disputeState: 'removed', disputeText: 'Points went down to ' + total, disputeDecidedBy: 'system', disputeDecidedAt: ctx.now });
      H.notify(ctx, personId, 'withdrawn', 'Violation withdrawn', H.ruleLabel(v.rule) + ' (the points went down to ' + total + ').', v.id);
    });
    for (var k = 1; k <= want; k++) {
      if (kept[k * STEP] || forgiven[k * STEP]) continue;
      var rule = 'points:' + (k * STEP), id = ctx.env.randomId();
      ctx.db.insert('Violations', { id: id, personId: personId, date: date, rule: rule, source: 'points', proof: month, note: total + ' points in ' + month,
        createdBy: 'system', createdAt: H.stamp(ctx), disputeState: '', disputeAt: '', disputeText: '', disputeDecidedBy: '', disputeDecidedAt: '' });
      H.notify(ctx, personId, 'violation', 'Violation recorded', H.ruleLabel(rule) + '. Each 5 points in a month make one violation.', id);
      H.byRole(ctx, 'owner').forEach(function (o) { H.notify(ctx, o.id, 'violation', 'Violation: ' + who.name, H.ruleLabel(rule), id); });
      added++;
    }
    return { total: total, added: added };
  }

  /**
   * Adds one point entry (callers hold the lock). Inside the item's monthly grace it is recorded with status
   * 'grace' (0 points). ref makes an automatic entry happen once only (same person + item + ref).
   */
  function add(ctx, o) {
    var it = item(o.key); if (!it) H.fail('BLOCKED', 'Unknown item.');
    var month = String(o.date).slice(0, 7);
    if (o.ref) {
      var twin = ctx.db.rows('Points').filter(function (r) { return r.personId === o.personId && r.item === o.key && r.proof === o.ref; })[0];
      if (twin) return { id: twin.id, status: twin.status, points: twin.points, total: monthTotal(ctx, o.personId, month), repeated: true };
    }
    var before = monthRows(ctx, o.personId, month).filter(function (r) { return live(r) && r.item === o.key; }).length;
    var status = before < it.grace ? 'grace' : 'counted';
    var row = { id: ctx.env.randomId(), personId: o.personId, date: o.date, source: it.source, item: it.key, points: status === 'counted' ? it.points : 0,
      note: String(o.note || '').trim().slice(0, 300), proof: o.ref || o.photoId || '', createdBy: o.by || 'system', createdAt: H.stamp(ctx), status: status,
      removedBy: '', removedAt: '', removeNote: '' };
    ctx.db.insert('Points', row);
    var lad = ladder(ctx, o.personId, month, o.date);
    var who = H.find(ctx, 'People', o.personId);
    var line = it.item + (row.note ? ' — ' + row.note : '') + '. ' + (status === 'grace' ? 'Inside the monthly grace (' + (before + 1) + ' of ' + it.grace + '): 0 points.' : it.points + (it.points === 1 ? ' point' : ' points') + '.') +
      ' This month: ' + lad.total + ' points.';
    if (who && who.role === 'staff') H.notify(ctx, o.personId, 'points', status === 'grace' ? 'Noted (inside grace)' : 'GJ Points: +' + it.points, line + ' Wrong? Tell Aakash within 24 hours.', row.id);
    else H.byRole(ctx, 'owner').forEach(function (p) { H.notify(ctx, p.id, 'points', 'GJ Points (' + (who ? who.name : o.personId) + ', only you see this)', line, row.id); });
    return { id: row.id, status: status, points: row.points, total: lad.total };
  }

  function boss(actor) { if (actor.role === 'staff') H.fail('FORBIDDEN', 'Only Aakash or Varun.'); }

  /** Aakash / Varun record a point by hand (with a note or photo). */
  function record(ctx, actor, a) {
    boss(actor);
    var person = H.find(ctx, 'People', a.personId);
    if (!person || person.active === false || person.role !== 'staff') H.fail('NOT_FOUND', 'Choose a staff member.');
    var it = item(a.item);
    if (!it || it.source !== 'manual') H.fail('BLOCKED', 'Choose an item from the list.');
    var date = a.date || H.today(ctx);
    if (!Cal.isDate(date)) H.fail('BLOCKED', 'Pick the date.');
    if (date > H.today(ctx)) H.fail('BLOCKED', 'The date cannot be in the future.');
    if (date < Cal.addDays(H.today(ctx), -7)) H.fail('BLOCKED', 'Only the last 7 days can be recorded.');
    H.assertOpen(ctx, date);
    if (!String(a.note || '').trim() && !a.photoId) H.fail('REASON', 'Add a note (what happened, which laptop / job / bill).');
    var twin = ctx.db.rows('Points').filter(function (r) {
      return r.personId === a.personId && r.item === a.item && r.date === date && r.createdBy === actor.id && r.note === String(a.note || '').trim() && Math.abs(ctx.now - r.createdAt) < 5 * 60000;
    })[0];
    if (twin) return { id: twin.id, status: twin.status, points: twin.points, total: monthTotal(ctx, a.personId, date.slice(0, 7)), repeated: true };
    var out = add(ctx, { personId: a.personId, key: a.item, date: date, note: a.note, photoId: a.photoId, by: actor.id });
    H.audit(ctx, actor.id, 'points.record', out.id, { item: a.item, status: out.status });
    return out;
  }

  /** Aakash / Varun remove a wrong point with a reason. Aakash never removes his own (he has none shown) nor the owner's. */
  function remove(ctx, actor, id, note) {
    boss(actor);
    var r = H.find(ctx, 'Points', id);
    if (!r) H.fail('NOT_FOUND', 'No such point.');
    var who = H.find(ctx, 'People', r.personId);
    if (actor.role !== 'owner' && (!who || who.role !== 'staff')) H.fail('FORBIDDEN', 'Only Varun.');
    if (r.status === 'removed') H.fail('BLOCKED', 'Already removed.');
    if (!String(note || '').trim()) H.fail('REASON', 'Write why the point is removed.');
    H.assertOpen(ctx, r.date);
    ctx.db.update('Points', r.id, { status: 'removed', removedBy: actor.id, removedAt: ctx.now, removeNote: String(note).trim().slice(0, 300) });
    var lad = ladder(ctx, r.personId, String(r.date).slice(0, 7), r.date);
    var it = item(r.item);
    if (who && who.role === 'staff') H.notify(ctx, r.personId, 'points', 'GJ Points removed', (it ? it.item : r.item) + ' (' + r.date + ') was removed: ' + String(note).trim() + '. This month: ' + lad.total + ' points.', r.id);
    H.audit(ctx, actor.id, 'points.remove', r.id, { note: String(note).trim() });
    return { total: lad.total };
  }

  /** A month's points: staff see their own; Aakash sees the staff; Varun sees everyone. */
  function list(ctx, actor, month) {
    month = /^\d{4}-\d{2}$/.test(String(month || '')) ? month : H.today(ctx).slice(0, 7);
    var people = {}; ctx.db.rows('People').forEach(function (p) { people[p.id] = p; });
    var rows = ctx.db.rows('Points').filter(function (r) {
      if (String(r.date).slice(0, 7) !== month) return false;
      if (actor.role === 'owner') return true;
      if (actor.role === 'manager') return people[r.personId] && people[r.personId].role === 'staff';
      return r.personId === actor.id;
    });
    var totals = {};
    rows.forEach(function (r) { var t = totals[r.personId] = totals[r.personId] || { personId: r.personId, name: people[r.personId] ? people[r.personId].name : r.personId, total: 0, entries: 0 };
      if (live(r)) { t.entries++; if (r.status === 'counted') t.total += Number(r.points) || 0; } });
    return {
      month: month, step: STEP,
      people: Object.keys(totals).map(function (k) { var t = totals[k]; t.violations = Math.min(MAX_STEPS, Math.floor(t.total / STEP)); return t; }).sort(function (a, b) { return b.total - a.total; }),
      rows: rows.sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; }).map(function (r) {
        var it = item(r.item);
        return { id: r.id, personId: r.personId, name: people[r.personId] ? people[r.personId].name : r.personId, date: r.date, item: it ? it.item : r.item, key: r.item, points: Number(r.points) || 0,
          status: r.status, note: r.note, source: r.source, createdAt: r.createdAt, removeNote: r.removeNote || '', canDispute: r.status !== 'removed' && ctx.now - r.createdAt < 24 * 3600000 };
      })
    };
  }

  /**
   * Nightly sync (GJ Leave timed job, from 23:00 IST): turns GJ Learn's day result and GJ CallDesk's day counts
   * into points. learn = rows from learn_duty_post; calls = rows from calldesk_day_counts. Each entry has a ref,
   * so running the same day again adds nothing.
   */
  var BACKLOG_DAY = '2026-12-24', CALLDESK_CAP = 3;
  /** No duty that day: weekly off, a closed shop day or an approved full-day leave, and the person did not check in (30 Dec 2026). */
  function dayOff(ctx, person, day) {
    if (ctx.db.rows('Punches').some(function (x) { return x.personId === person.id && x.date === day && x.kind === 'in'; })) return false;
    return Cal.isRosterOff(person, day) || !!H.closedSet(ctx)[day] || ctx.db.rows('LeaveRequests').some(function (r) {
      return r.personId === person.id && r.kind === 'full' && (r.status === 'Approved' || r.status === 'Recorded') && (r.dates || []).indexOf(day) !== -1;
    });
  }
  function fromSync(ctx, day, learn, calls) {
    var people = ctx.db.rows('People').filter(function (p) { return p.active !== false; }), byPhone = {}, byName = {}, out = { learn: 0, calldesk: 0, unmatched: [] };
    // A locked month is never changed (24 Dec 2026). It can come up when the last day of a month is read again on the 1st, or a
    // missed night is sent the next day, after Aakash and Varun have locked the month: nothing is added, the caller is told.
    if (H.lockedMonths(ctx)[Cal.monthKey(day)]) { out.locked = true; return out; }
    people.forEach(function (p) { if (p.phone) byPhone[String(p.phone)] = p; byName[String(p.name).trim().toLowerCase()] = p; });
    (learn || []).forEach(function (r) {
      var p = byPhone[String(r.mobile)];
      if (!p || (p.role !== 'staff' && p.role !== 'manager')) return;
      if (r.duty && !r.met && day >= '2026-12-22') {
        add(ctx, { personId: p.id, key: 'learn-short', date: day, ref: 'learn:' + day, note: r.done + ' of ' + r.required + ' videos done on ' + day + ', ' + r.remaining + ' still to do' });
        out.learn++;
      }
      if (day === BACKLOG_DAY && Number(r.remaining) > 0) {
        add(ctx, { personId: p.id, key: 'learn-backlog', date: day, ref: 'learn-backlog:' + BACKLOG_DAY, note: r.remaining + ' videos still to do at the deadline (24 Dec, 11 PM)' });
        out.learn++;
      }
    });
    // Owner 30 Dec 2026: CallDesk points are PAUSED until he says "resume". Only the missing daily report is counted.
    // To resume: Settings row 'calldeskPointsFrom' = the first day that counts again (YYYY-MM-DD); days before it stay report-only.
    var from = String(H.settingValue(ctx, 'calldeskPointsFrom') || ''), allRules = Cal.isDate(from) && day >= from;
    (calls || []).forEach(function (c) {
      var p = byName[String(c.name || '').trim().toLowerCase()];
      // (24 Dec 2026: a CallDesk login of Aakash or Varun is their own, never "a shared login" - whatever role CallDesk gives it.)
      if (p && p.role !== 'staff') return;
      if (!p) { if (c.role !== 'owner' && c.role !== 'manager') out.unmatched.push(c.name); return; }
      var n = c.counts || {}, get = function (k) { return Number(n[k]) || 0; };
      var list = [];
      if (get('hard_fail') > 0) list.push(['calldesk-wrong-info', get('hard_fail') + ' time(s)']); // CallDesk sends it only once the owner / manager confirmed it, on the confirm date
      // Owner 29 Dec 2026: on a delivery day the daily report cannot be sent in time, so a missing one is not counted. Only the
      // report, only a delivery (not a laptop-buying trip); every other CallDesk mistake of that day stays as it is.
      var onDelivery = ctx.db.rows('DeliveryDays').some(function (d) { return d.personId === p.id && d.date === day && d.status !== 'Cancelled' && d.kind !== 'stock'; });
      if (get('daily_report_missing') > 0 && !onDelivery && !dayOff(ctx, p, day)) list.push(['calldesk-report', 'no daily report']);
      if (get('missed_pct') > 0) list.push(['calldesk-missed', 'missed calls above 10%']);
      if (get('card_missing') > 3) list.push(['calldesk-cards', get('card_missing') + ' call cards late']);
      if (get('callback_late') + get('promised_callback_late') > 3) list.push(['calldesk-callbacks', (get('callback_late') + get('promised_callback_late')) + ' callbacks late']);
      // Owner 24 Dec 2026: CallDesk itself forgives the first 5 calls of the day; every count it sends is from the 6th call.
      if (get('rang_not_picked') > 0) list.push(['calldesk-rang', get('rang_not_picked') + ' calls rang, not picked (after the first 5)']);
      if (get('followup_late') > 3) list.push(['calldesk-followups', get('followup_late') + ' follow-ups late']);
      if (get('hold_expiry_late') + get('hold_not_called') > 0) list.push(['calldesk-hold', (get('hold_expiry_late') + get('hold_not_called')) + ' customer(s) on hold not called in time']);
      // Owner 24 Dec 2026: low_score comes only when Varun / Aakash pressed "Count as violation" in CallDesk: each one is 1 point.
      for (var ls = 1; ls <= get('low_score'); ls++) list.push(['calldesk-low-score', 'low AI score call ' + ls + ' of ' + get('low_score') + ', counted by Varun / Aakash', ':' + ls]);
      if (get('idle_gap') > 0) list.push(['calldesk-idle', get('idle_gap') + ' long gap(s) with no work']);
      if (!allRules) list = list.filter(function (x) { return x[0] === 'calldesk-report'; });
      // Bug fix (24 Dec 2026): a day can be read more than once (the night itself, and once more the next night). The limit of 3
      // is for the day as a whole, so what the day already has is counted FIRST. Before, the points were added up in list order:
      // a late "wrong information" (2 points, first in the list) came on top of 3 points already there = 5 in a day.
      // A point that was taken back is not written again (its ref is kept) and still uses its place in the day (25 Dec 2026):
      // otherwise the second read would fill the place Varun has just cleared with another mistake of the same day.
      var refOf = function (x) { return 'cd2:' + day + ':' + x[0] + (x[2] || ''); }; // cd2: CallDesk rules of 24 Dec 2026 (the cd: points before were all removed)
      var known = {}, used = 0;
      ctx.db.rows('Points').forEach(function (r) {
        if (r.personId !== p.id || r.source !== 'calldesk' || String(r.date) !== day) return;
        known[r.item + '|' + r.proof] = 1;
        if (live(r) || (r.status === 'removed' && /^cd2:/.test(String(r.proof)))) used += Number(r.points) || 0;
      });
      list.forEach(function (x) {
        var pts = item(x[0]).points;
        if (!known[x[0] + '|' + refOf(x)] && used + pts > CALLDESK_CAP) return; // at most 3 CallDesk points in a day
        var r = add(ctx, { personId: p.id, key: x[0], date: day, ref: refOf(x), note: x[1] + ' on ' + day });
        if (!r.repeated) used += r.points;
        out.calldesk++;
      });
    });
    if (out.unmatched.length) {
      var once = 'cd-unmatched:' + day;
      H.byRole(ctx, 'owner').concat(H.byRole(ctx, 'manager')).forEach(function (m) {
        if (!ctx.db.rows('Notifications').some(function (x) { return x.to === m.id && x.ref === once; }))
          H.notify(ctx, m.id, 'points', 'CallDesk: no points for a shared login', 'CallDesk mistakes of "' + out.unmatched.join('", "') + '" on ' + day + ' were not counted: the login is shared or the name does not match a person. Give each person their own CallDesk login.', once);
      });
    }
    return out;
  }

  /**
   * Owner 24 Dec 2026: CallDesk changed its rules, so every CallDesk point recorded so far is taken back (with the note,
   * the staff member is told, and the month's points violations follow the new total). Run once from the editor.
   */
  function removeAllCallDesk(ctx, actor, note) {
    var ids = ctx.db.rows('Points').filter(function (r) { return r.source === 'calldesk' && live(r); }).map(function (r) { return r.id; });
    ids.forEach(function (id) { remove(ctx, actor, id, note); });
    return ids.length;
  }

  var api = { removeAllCallDesk: removeAllCallDesk, fromSync: fromSync, BACKLOG_DAY: BACKLOG_DAY, items: items, item: item, add: add, record: record, remove: remove, list: list, ladder: ladder, monthTotal: monthTotal, STEP: STEP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJPoints = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
