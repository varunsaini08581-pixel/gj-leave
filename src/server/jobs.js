/**
 * Timed jobs (handoff 3.12): email delivery, reminders, proactive warnings,
 * evening-before reminder, end-of-day absent check and the owner's daily summary.
 * Pure logic; Apps Script triggers call run(ctx, jobName, mailer).
 * mailer = { quota() -> number of emails left today, send(to, subject, body) }
 */
(function (root) {
  'use strict';
  var req = (typeof require !== 'undefined') ? require : null;
  var Cal = req ? req('../rules/calendar.js') : root.GJCalendar;
  var Core = req ? req('./core.js') : root.GJCore;
  var Att = req ? req('./attendance.js') : root.GJAttendance;
  var Views = req ? req('./views.js') : root.GJViews;
  var Delivery = req ? req('./delivery.js') : root.GJDelivery;
  var H = Core._;

  var DEFAULT_REMINDER_HOURS = 2; // owner, 20 Nov 2026
  var BANK_WARN_AT = 0.8;

  function setting(ctx, key) { var s = ctx.db.rows('Settings').filter(function (x) { return x.key === key; })[0]; return s ? s.value : ''; }
  function staff(ctx) { return ctx.db.rows('People').filter(function (p) { return p.active !== false && p.role === 'staff'; }); }
  function once(ctx, to, kind, ref, title, body) {
    var had = ctx.db.rows('Notifications').some(function (n) { return n.to === to && n.kind === kind && n.ref === ref; });
    if (!had) H.notify(ctx, to, kind, title, body, ref);
    return !had;
  }
  function sameDay(a, b) { return new Date(a + H.IST_OFFSET_MS).toISOString().slice(0, 10) === new Date(b + H.IST_OFFSET_MS).toISOString().slice(0, 10); }
  function timeOf(ms) { var d = new Date(ms + H.IST_OFFSET_MS); return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2); }

  /** One digest email per person for everything not yet emailed. In-app alerts work even with no email. */
  function sendEmails(ctx, mailer) {
    if (ctx.db.reset) ctx.db.reset(); // start from what the Sheet holds now
    var people = {}; ctx.db.rows('People').forEach(function (p) { people[p.id] = p; });
    var groups = {};
    var triesOf = function (n) { return n.emailedAt <= -11 ? -10 - n.emailedAt : 0; };
    // Owner, 30 Nov 2026: Varun gets e-mails only for things he must act on, plus the daily summary.
    // These info-only alerts stay in the app for him (-3 = in-app only by choice); the daily summary already lists them.
    var OWNER_APP_ONLY = { violation: 1, absent: 1, withdrawn: 1, learnmin: 1, points: 1 }; // points: GJ Points; learnmin: GJ Learn daily minimum (21 Dec 2026)
    var appOnly = [];
    ctx.db.rows('Notifications').forEach(function (n) {
      if (!(!n.emailedAt || n.emailedAt <= -11)) return;
      var who = people[n.to];
      if (who && who.role === 'owner' && OWNER_APP_ONLY[n.kind]) { appOnly.push([n.id, -3]); return; }
      (groups[n.to] = groups[n.to] || []).push(n);
    });
    // Each alert is e-mailed at most once. The alerts of this run are first marked as taken, under the
    // server lock and on fresh rows; only then are the e-mails sent. A second run that overlaps this one,
    // or the next run after a failure, finds them taken and does not send them again.
    var sent = 0, jobs = [], marks = appOnly;
    function mark(list) {
      var write = function () { if (ctx.db.reset) ctx.db.reset(); list.forEach(function (m) { ctx.db.update('Notifications', m[0], { emailedAt: m[1] }); }); };
      try { ctx.env.withLock(write); }
      catch (e) { list.forEach(function (m) { ctx.db.update('Notifications', m[0], { emailedAt: m[1] }); }); if (ctx.db.flush) ctx.db.flush(); } // the lock is busy: these rows belong to this job alone
    }
    var left = 0; try { left = mailer.quota(); } catch (e) { left = 0; }
    Object.keys(groups).forEach(function (to) {
      var p = people[to], list = groups[to];
      var email = p && p.active !== false && (p.email || (p.role === 'owner' ? ctx.env.ownerEmail : ''));
      if (!email) { list.forEach(function (n) { marks.push([n.id, -1]); }); return; } // -1 = no address (or the person has left): in-app only
      if (left < 1) return; // out of quota today: try again on the next run
      left -= 1;
      var subject = list.length === 1 ? 'GJ Leave: ' + list[0].title : 'GJ Leave: ' + list.length + ' updates';
      var body = list.map(function (n) { return '\u2022 ' + n.title + (n.body ? '\n  ' + String(n.body).slice(0, 500) : ''); }).join('\n\n') + '\n\nOpen the app to act on these.';
      jobs.push({ email: email, subject: subject, body: body.slice(0, 20000), ids: list.map(function (n) { return n.id; }), tries: list.map(triesOf) });
      list.forEach(function (n) { marks.push([n.id, ctx.now]); });
    });
    if (marks.length) mark(marks);
    var failed = [], lost = [];
    jobs.forEach(function (j) {
      try { mailer.send(j.email, j.subject, j.body); sent += 1; }
      catch (e) {
        // Only an address that was refused is given up (-2 = in-app only). Anything else (Gmail busy, a passing fault) is tried again on the next run.
        var refused = /invalid email|invalid recipient|address/i.test(String(e && e.message || e)) && !/too many times|timed out|try again/i.test(String(e && e.message || e));
        var gaveUp = false;
        j.ids.forEach(function (id, i) { var n = j.tries[i] + 1; if (refused || n >= 5) gaveUp = true; failed.push([id, refused || n >= 5 ? -2 : -10 - n]); });
        if (gaveUp) lost.push(j.email + ': ' + String(e && e.message || e).slice(0, 120));
      }
    });
    if (failed.length) mark(failed);
    // An e-mail that was given up is never silent: Audit has a row and the owner gets an in-app alert (the alerts themselves stay in the app).
    if (lost.length) {
      var say = function () {
        H.audit(ctx, 'system', 'email.given-up', '', { to: lost });
        H.byRole(ctx, 'owner').forEach(function (o) { H.notify(ctx, o.id, 'system', 'E-mail could not be sent', lost.length + ' e-mail(s) were given up after repeated failures. The alerts are in the app. ' + lost[0], ''); });
        ctx.db.rows('Notifications').forEach(function (n) { if (n.kind === 'system' && n.title === 'E-mail could not be sent' && !n.emailedAt) ctx.db.update('Notifications', n.id, { emailedAt: -1 }); });
      };
      try { ctx.env.withLock(function () { if (ctx.db.reset) ctx.db.reset(); say(); }); } catch (x) { say(); if (ctx.db.flush) ctx.db.flush(); }
    }
    return sent;
  }

  /** A pending request reminds Aakash again every X hours (owner: 2). Varun too when he must decide. */
  function reminders(ctx) {
    // Owner, 20 Nov 2026: no reminders between midnight and 6 in the morning.
    if (new Date(ctx.now + H.IST_OFFSET_MS).getUTCHours() < 6) return 0;
    var hours = Number(setting(ctx, 'reminderHours')) || DEFAULT_REMINDER_HOURS, gap = hours * 3600000, n = 0;
    var names = {}; ctx.db.rows('People').forEach(function (p) { names[p.id] = p.name; });
    ctx.db.rows('LeaveRequests').forEach(function (r) {
      if (!H.OPEN[r.status]) return;
      var asker = H.find(ctx, 'People', r.personId);
      if (!asker || asker.active === false) return; // the person has left: nothing to remind about
      var last = r.remindedAt || r.submittedAt;
      if (ctx.now - last < gap) return;
      if (r.remindedAt && sameDay(r.remindedAt, ctx.now)) return; // owner 17 Dec 2026: one reminder a day per request, not every 2 hours
      var who = [];
      if (r.route === 'aakash') who = who.concat(H.deciders(ctx)); // Varun too while Aakash is on leave
      if (r.route === 'special' && r.approvals.aakash !== 'yes') who = who.concat(H.byRole(ctx, 'manager'));
      if (r.route === 'varun' || (r.route === 'special' && r.approvals.varun !== 'yes')) who = who.concat(H.byRole(ctx, 'owner'));
      who.forEach(function (m) { H.notify(ctx, m.id, 'reminder', 'Reminder: leave request waiting', names[r.personId] + ': ' + H.niceDates(r.dates), r.id); });
      ctx.db.update('LeaveRequests', r.id, { remindedAt: ctx.now });
      n += 1;
    });
    var gonePeople = {}; ctx.db.rows('People').forEach(function (p) { if (p.active === false) gonePeople[p.id] = 1; });
    ctx.db.rows('ShortRequests').forEach(function (q) {
      if (q.status !== 'Pending' || gonePeople[q.personId] || H.lockedMonths(ctx)[Cal.monthKey(q.date)]) return;
      var last = q.remindedAt || q.submittedAt;
      if (ctx.now - last < gap) return;
      if (q.remindedAt && sameDay(q.remindedAt, ctx.now)) return;
      H.deciders(ctx).forEach(function (m) { H.notify(ctx, m.id, 'reminder', 'Reminder: late / early request waiting', names[q.personId] + ': ' + q.date + ' ' + q.time, q.id); });
      ctx.db.update('ShortRequests', q.id, { remindedAt: ctx.now });
      n += 1;
    });
    return n;
  }

  /** "Bank 80% used", "1 more = violation ...", and the notice stage to Varun. Each is sent once per month. */
  function warnings(ctx) {
    var month = Cal.monthKey(H.today(ctx)), n = 0;
    staff(ctx).forEach(function (p) {
      if (p.noApproval) return;
      var m = Att.myMonth(ctx, p.id, month);
      if (m.bank.used >= m.bank.minutes * BANK_WARN_AT && m.bank.left > 0)
        n += once(ctx, p.id, 'warn-bank80', month, '2-hour bank: 80% used', m.bank.left + ' min left this month. After the bank, extra minutes would be deducted.') ? 1 : 0;
      if (m.bank.left === 0)
        n += once(ctx, p.id, 'warn-bank0', month, '2-hour bank is used up', 'Every extra 2 hours beyond the bank = 1 violation.') ? 1 : 0;
      if (m.bank.passesUsed >= m.bank.passes)
        n += once(ctx, p.id, 'warn-passes', month, 'All 3 not-informed passes are used', 'After the passes, every 2nd not-informed time is a violation.') ? 1 : 0;
      // After the passes, every 2nd not-informed time is a violation: say so the time before.
      var ni = m.bank.notInformed || 0;
      if (ni >= m.bank.passes && (ni + 1 - m.bank.passes) % 2 === 0)
        n += once(ctx, p.id, 'warn-next', month + ':' + ni, 'The next not-informed time is a violation', 'You have ' + ni + ' not-informed times this month. Inform in the app before duty start (late) or before you leave (early).') ? 1 : 0;
      if (m.ladder.violations === 1)
        n += once(ctx, p.id, 'warn-v1', month, '1 violation this month', '1 more violation = discipline bonus and target allowance would be lost.') ? 1 : 0;
      if (m.ladder.violations === 2)
        n += once(ctx, p.id, 'warn-v2', month, '2 violations this month', '1 more violation = notice.') ? 1 : 0;
      if (m.ladder.notice) H.byRole(ctx, 'owner').forEach(function (o) {
        n += once(ctx, o.id, 'notice-stage', month + ':' + p.id, 'Notice stage: ' + p.name, m.ladder.violations + ' violations in ' + month + '. Your decision is needed.') ? 1 : 0;
      });
      if (m.leaves.emergencies >= m.leaves.emergenciesAllowed)
        n += once(ctx, p.id, 'warn-emergency', month, 'Both emergency leaves are used', 'The next emergency leave this month is a violation and is not a free leave.') ? 1 : 0;
    });
    return n;
  }

  /** The evening before: remind people whose leave starts tomorrow. */
  function eveningBefore(ctx) {
    var tomorrow = Cal.addDays(H.today(ctx), 1), n = 0;
    ctx.db.rows('LeaveRequests').forEach(function (r) {
      if ((r.status === 'Approved' || r.status === 'Recorded') && r.route !== 'system' && r.dates[0] === tomorrow) n += once(ctx, r.personId, 'leave-tomorrow', r.id + ':' + tomorrow, 'Your leave starts tomorrow', H.niceDates(r.dates) + (r.kind === 'half' ? ' (half day from ' + r.halfStart + ')' : '')) ? 1 : 0;
    });
    return n;
  }

  /** After closing: absent check, then the owner's daily summary of who was away or late. */
  function endOfDay(ctx) {
    var date = H.today(ctx);
    // If the job did not run on an earlier night (a failed timer, quota), those days are checked now.
    // Never before the day the Sheet was started, and never twice: a day already dealt with is left alone.
    var start = setting(ctx, 'startDate'), absent = [];
    [3, 2, 1].forEach(function (back) {
      var d = Cal.addDays(date, -back);
      if (start && d < start) return;
      Att.endOfDay(ctx, d).forEach(function (name) { absent.push(name + ' (' + d.slice(8) + '-' + d.slice(5, 7) + ')'); });
    });
    absent = Att.endOfDay(ctx, date).concat(absent);
    var hurt = ctx.db.damaged ? ctx.db.damaged() : [];
    var b = Views.board(ctx, { role: 'owner' });
    var late = b.people.filter(function (p) { return p.checkInAt && p.lateMinutes > 10; }).map(function (p) { return p.name + ' ' + p.lateMinutes + ' min (in ' + timeOf(p.checkInAt) + ')'; });
    var leave = b.people.filter(function (p) { return p.state === 'On leave' || p.halfDay; }).map(function (p) { return p.name + (p.halfDay ? ' (half day)' : ''); });
    var noOut = b.people.filter(function (p) { return p.checkInAt && !p.checkOutAt; }).map(function (p) { return p.name; });
    var lines = ['On leave: ' + (leave.join(', ') || 'none'), 'Late: ' + (late.join(', ') || 'none'), 'Absent with no request: ' + (absent.join(', ') || 'none'),
      'No check-out yet: ' + (noOut.join(', ') || 'none')];
    // Owner 17 Dec 2026: what used to be one alert each now comes here, once a day.
    var names = {}; ctx.db.rows('People').forEach(function (p) { names[p.id] = p.name; });
    var dayStart = Core.toMs(date, '00:00');
    var vio = ctx.db.rows('Violations').filter(function (v) { return v.createdAt >= dayStart && v.disputeState !== 'removed'; })
      .map(function (v) { return names[v.personId] + ' (' + H.ruleLabel(v.rule) + ', ' + v.date.slice(8) + '-' + v.date.slice(5, 7) + ')'; });
    var back = ctx.db.rows('Notifications').filter(function (n) { return n.kind === 'withdrawn' && n.createdAt >= dayStart && names[n.to]; })
      .map(function (n) { return names[n.to] + ' (' + String(n.body || '').split(' (')[0] + ')'; });
    var away = ctx.db.rows('Punches').filter(function (p) { return p.date === date && /outside-shop-area|no-location/.test(String(p.flag || '')); })
      .map(function (p) { return names[p.personId] + ' ' + (p.kind === 'in' ? 'check-in' : 'check-out') + ' ' + (p.distance !== '' ? p.distance + ' m away' : 'location off'); });
    lines.push('Violations recorded today: ' + (vio.join(', ') || 'none'));
    if (back.length) lines.push('Violations withdrawn today: ' + back.join(', '));
    lines.push('Away from the shop / location off: ' + (away.join(', ') || 'none'));
    var del = Delivery.summaryLines(ctx, date);
    if (del.length) lines.push('On delivery: ' + del.join('; '));
    if (hurt.length) lines.push('DAMAGED ROWS in the Sheet (edited by hand, ignored by the app until repaired): ' + hurt.join(', '));
    H.byRole(ctx, 'owner').concat(H.byRole(ctx, 'manager')).forEach(function (o) { once(ctx, o.id, 'daily-summary', date, 'Daily summary ' + date, lines.join('\n  ')); });
    // A missing check-out is flagged for Aakash the next morning.
    if (noOut.length) H.byRole(ctx, 'manager').forEach(function (m) { once(ctx, m.id, 'missing-checkout', date, 'Missing check-out', noOut.join(', ') + ' on ' + date + '. Please fix.'); });
    return { absent: absent, summary: lines };
  }

  /**
   * Owner 27 Dec 2026: "I did not know these violations were there; mail me again and again." Every violation of this and the last month
   * that Varun has not marked as checked (Violations screen, Settings 'violationsSeenAt') goes to him by e-mail and phone at 10:00 and at 20:00,
   * every day, until he marks it or removes it. One mail with all of them, and the GJ Points of the month below.
   */
  function violationMail(ctx) {
    var hour = new Date(ctx.now + H.IST_OFFSET_MS).getUTCHours(), slot = hour >= 20 ? '20' : hour >= 10 ? '10' : '';
    if (!slot) return 0;
    var today = H.today(ctx), month = Cal.monthKey(today), last = Cal.monthKey(Cal.addDays(month + '-01', -1)), seen = Number(setting(ctx, 'violationsSeenAt')) || 0;
    var names = {}, n = 0; ctx.db.rows('People').forEach(function (p) { names[p.id] = p.name; });
    var open = ctx.db.rows('Violations').filter(function (v) {
      var m = String(v.date).slice(0, 7);
      return v.disputeState !== 'removed' && (m === month || m === last) && Number(v.createdAt) > seen;
    }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    if (!open.length) return 0;
    var pts = {}; ctx.db.rows('Points').forEach(function (r) { if (String(r.date).slice(0, 7) === month && r.status === 'counted') pts[r.personId] = (pts[r.personId] || 0) + (Number(r.points) || 0); });
    var lines = open.map(function (v) { return H.niceDates([v.date]) + ' \u00b7 ' + (names[v.personId] || v.personId) + ' \u00b7 ' + H.ruleLabel(v.rule) + (v.note ? ' (' + String(v.note).slice(0, 80) + ')' : ''); });
    var board = Object.keys(pts).sort(function (a, b) { return pts[b] - pts[a]; }).map(function (id) { return (names[id] || id) + ' ' + pts[id]; });
    // The mail cuts a text at 500 letters: the list comes first, and says how many more there are.
    var body = lines.slice(0, 5).join('\n  ') + (lines.length > 5 ? '\n  and ' + (lines.length - 5) + ' more' : '') + (board.length ? '\n  GJ Points this month: ' + board.join(', ') : '') + '\n  Open More > Violations: remove it, or tap "I have checked these".';
    H.byRole(ctx, 'owner').forEach(function (o) { n += once(ctx, o.id, 'violation-mail', today + ':' + slot, open.length + (open.length === 1 ? ' violation' : ' violations') + ' to check', body) ? 1 : 0; });
    return n;
  }

  function run(ctx, job, mailer) {
    if (job === 'emails') return sendEmails(ctx, mailer);
    if (job === 'hourly') return ctx.env.withLock(function () { if (ctx.db.reset) ctx.db.reset(); return { reminders: reminders(ctx), warnings: warnings(ctx), violations: violationMail(ctx) }; });
    if (job === 'evening') return ctx.env.withLock(function () { if (ctx.db.reset) ctx.db.reset(); return eveningBefore(ctx); });
    if (job === 'endOfDay') return ctx.env.withLock(function () { if (ctx.db.reset) ctx.db.reset(); return endOfDay(ctx); });
    throw new Error('Unknown job ' + job);
  }

  var api = { violationMail: violationMail, run: run, sendEmails: sendEmails, reminders: reminders, warnings: warnings, eveningBefore: eveningBefore, endOfDay: endOfDay };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJJobs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
