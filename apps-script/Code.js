// GJ Leave & Attendance - server bundle v0.1.0
// GENERATED FILE. Do not edit here. Edit src/ and run: node tools/build.js

// ===== src/rules/calendar.js =====
/**
 * Date helpers. Dates are 'YYYY-MM-DD' strings in shop time (Asia/Kolkata).
 * All maths is done in UTC on the date parts, so no timezone or DST drift.
 */
(function (root) {
  'use strict';

  function parts(d) { var a = d.split('-'); return { y: +a[0], m: +a[1], d: +a[2] }; }
  function toUTC(d) { var p = parts(d); return Date.UTC(p.y, p.m - 1, p.d); }
  function fmt(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function addDays(d, n) { return fmt(toUTC(d) + n * 86400000); }
  function weekday(d) { return new Date(toUTC(d)).getUTCDay(); } // 0 = Sunday
  function monthKey(d) { return d.slice(0, 7); }
  function daysInMonth(key) { var a = key.split('-'); return new Date(Date.UTC(+a[0], +a[1], 0)).getUTCDate(); }

  /** 1..5 when the date is the nth Sunday of its month, else 0. */
  function nthSunday(d) {
    if (weekday(d) !== 0) return 0;
    return Math.floor((parts(d).d - 1) / 7) + 1;
  }

  /** person.sundayOff: 'every' | [1,2] | [3,4] | [] . A 5th Sunday is working for all except 'every'. */
  function isRosterOff(person, d) {
    var n = nthSunday(d);
    if (!n) return false;
    var off = asOn(person, d).sundayOff;
    if (off === 'every') return true;
    return Array.isArray(off) && off.indexOf(n) !== -1;
  }
  /**
   * A person's Sunday roster and active state as they were on a day. person.history holds what was
   * true "until" a date whenever Settings changed it: [{ until, sundayOff, active }], oldest first.
   * A change in Settings therefore never re-judges days that are already gone.
   */
  function asOn(person, d) {
    var h = person && person.history;
    if (Array.isArray(h)) for (var i = 0; i < h.length; i++) if (h[i] && d <= h[i].until) return h[i];
    return person || {};
  }
  function wasActive(person, d) { return asOn(person, d).active !== false; }

  function rosterSundaysInMonth(person, key) {
    var out = [];
    for (var i = 1; i <= daysInMonth(key); i++) {
      var d = key + '-' + (i < 10 ? '0' + i : i);
      if (isRosterOff(person, d)) out.push(d);
    }
    return out;
  }

  /** A real calendar date in YYYY-MM-DD form ('2026-11-31' and free text are refused). */
  function isDate(d) {
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    var p = parts(d);
    if (p.y < 2020 || p.y > 2100 || p.m < 1 || p.m > 12 || p.d < 1) return false;
    return fmt(Date.UTC(p.y, p.m - 1, p.d)) === d;
  }
  function isTime(t) { return typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t); }

  function dateRange(from, to) {
    var out = [];
    for (var d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
  }

  var api = { asOn: asOn, wasActive: wasActive, isDate: isDate, isTime: isTime, addDays: addDays, weekday: weekday, monthKey: monthKey, daysInMonth: daysInMonth,
    nthSunday: nthSunday, isRosterOff: isRosterOff, rosterSundaysInMonth: rosterSundaysInMonth, dateRange: dateRange };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJCalendar = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/rules/clash.js =====
/**
 * Clash rules (handoff Part 3.3). Hard rules: a clashing request cannot be sent.
 *
 * Owner decision, 20 Nov 2026: clashes are counted PER DAY. If one person is away for
 * any part of a day (full day, half day, late, early, going out, roster Sunday), the
 * other person in the rule cannot be away on that day at all, even at a different time.
 *
 * Rules are data (the Rules sheet). The owner can edit or switch them in Settings.
 */
(function (root) {
  'use strict';
  var Cal = (typeof require !== 'undefined') ? require('./calendar.js') : root.GJCalendar;

  var DEFAULT_RULES = [
    { id: 'C1', on: true, label: 'Sales', members: ['Neha', 'Vikas', 'Harsh'], minPresent: 2,
      rosterSundayException: [1, 2],               // C1-Sun: roster alone may leave only Neha
      emergencyIfAllPresent: ['Bhawna', 'Pooja'] }, // C1-E: 2 of Sales away only if both are present
    { id: 'C2', on: true, label: 'Calls', members: ['Bhawna', 'Pooja'], minPresent: 1 },
    { id: 'C3', on: true, label: 'Repairing', members: ['Raunak', 'Manish'], minPresent: 1 },
    { id: 'C4', on: true, label: 'Repair pool', members: ['Raunak', 'Manish', 'Muskan'], minPresent: 2 }
  ];

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function niceDate(d) { return (+d.slice(8)) + ' ' + MONTHS[+d.slice(5, 7) - 1]; }

  /**
   * Who is away on a date.
   * people: { name: { sundayOff, noClash } }
   * away:   [{ person, date }]  - APPROVED away entries only (pending requests block no one).
   * Returns { name: 'roster' | 'request' }
   */
  function awayOn(date, people, away) {
    var out = {};
    Object.keys(people).forEach(function (name) {
      if (Cal.isRosterOff(people[name], date)) out[name] = 'roster';
    });
    (away || []).forEach(function (a) {
      if (a.date === date && !out[a.person]) out[a.person] = 'request';
    });
    return out;
  }

  /** Is a rule broken on a date, given who is away? Used for requests and for later re-checks. */
  function ruleBroken(rule, date, awayMap) {
    var awayMembers = rule.members.filter(function (m) { return awayMap[m]; });
    var present = rule.members.length - awayMembers.length;
    if (present >= rule.minPresent) return null;
    var n = Cal.nthSunday(date);
    var rosterOnly = awayMembers.every(function (m) { return awayMap[m] === 'roster'; });
    if (rosterOnly && rule.rosterSundayException && rule.rosterSundayException.indexOf(n) !== -1) return null;
    return { awayMembers: awayMembers, present: present };
  }

  /** A rule member who is not an active person (left, or renamed) can never count as present. */
  function withGone(rule, map, people) {
    var out = {}; Object.keys(map).forEach(function (k) { out[k] = map[k]; });
    rule.members.forEach(function (m) { if (!people[m] && !out[m]) out[m] = 'gone'; });
    return out;
  }

  /**
   * Check a new or edited request.
   * request: { person, dates: ['YYYY-MM-DD', ...], extremeEmergency?: boolean }
   * Returns { ok, blocks: [{ rule, date, message }], needsAakash, extremeEmergencyPossible }
   */
  function checkRequest(request, people, away, rules) {
    rules = rules || DEFAULT_RULES;
    var me = people[request.person];
    var result = { ok: true, blocks: [], needsAakash: false, extremeEmergencyPossible: false };
    if (me && me.noClash) return result; // Muskan and Anita are never blocked by these rules
    var others = (away || []).filter(function (a) { return a.person !== request.person; });

    request.dates.forEach(function (date) {
      if (Cal.isRosterOff(me || {}, date)) return; // already off by roster; the request adds nothing
      var map = awayOn(date, people, others);
      // While a group runs on an extreme emergency (C1-E), the people it depends on must stay in.
      rules.forEach(function (rule) {
        if (!rule.on || !rule.emergencyIfAllPresent || rule.emergencyIfAllPresent.indexOf(request.person) === -1) return;
        var m0 = withGone(rule, map, people);
        if (!ruleBroken(rule, date, m0)) return;
        // Only when an extreme emergency was really granted for that day (never because someone was a little late).
        if (!others.some(function (a) { return a.date === date && a.extreme && rule.members.indexOf(a.person) !== -1; })) return;
        result.blocks.push({ rule: rule.id + '-E', date: date, who: rule.members.filter(function (m) { return m0[m] === 'request'; }),
          message: 'Not allowed: ' + rule.label + ' is running on an extreme emergency on ' + niceDate(date) + ' — ' + rule.emergencyIfAllPresent.join(' and ') + ' must both be present.' });
        result.ok = false;
      });
      map[request.person] = 'request';
      rules.forEach(function (rule) {
        if (!rule.on || rule.members.indexOf(request.person) === -1) return;
        var ruleMap = withGone(rule, map, people);
        var broken = ruleBroken(rule, date, ruleMap);
        if (!broken) return;

        var canBeEmergency = !!rule.emergencyIfAllPresent &&
          broken.present === rule.minPresent - 1 && broken.present >= 1 &&
          rule.emergencyIfAllPresent.every(function (m) { return !map[m] && people[m]; });
        if (canBeEmergency && request.extremeEmergency) { result.needsAakash = true; return; }
        if (canBeEmergency) result.extremeEmergencyPossible = true;

        var who = broken.awayMembers.filter(function (m) { return m !== request.person; });
        // The applicant sees only the clash, never the other person's reason.
        var message = 'Not allowed: ' + who.join(' and ') + (who.length > 1 ? ' are' : ' is') +
          ' off on ' + niceDate(date) + ' — ' + rule.label + ' needs ' + rule.minPresent +
          ' of ' + rule.members.join(', ') + ' present.';
        result.blocks.push({ rule: rule.id, date: date, message: message, who: who.filter(function (m) { return ruleMap[m] === 'request'; }) });
        result.ok = false;
      });
    });
    return result;
  }

  var api = { DEFAULT_RULES: DEFAULT_RULES, awayOn: awayOn, ruleBroken: ruleBroken, checkRequest: checkRequest };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJClash = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/rules/leave.js =====
/**
 * Leave rules (handoff Part 3.4): notice type, monthly quota, "would be deducted"
 * estimate and who decides. Pure functions. The system never pays or deducts.
 */
(function (root) {
  'use strict';
  var Cal = (typeof require !== 'undefined') ? require('./calendar.js') : root.GJCalendar;

  var CFG = {
    freeLeaves: 5,            // per calendar month, includes roster Sundays and emergencies
    maxEmergencies: 2,        // inside the 5
    // Owner, 20 Nov 2026: the 3rd, 4th, 5th... emergency in a month is a violation. It is NOT
    // counted as a free leave: each such day is 1 day's salary "would be deducted", plus +1 violation.
    regularNoticeHours: 36,
    emergencyNoticeHours: 3,
    autoNoticeHours: 48,
    autoMaxDays: 2,
    specialAboveDays: 3,      // more than 3 days in a row = Aakash AND Varun
    // Owner, 24 Nov 2026, from 1 Dec 2026 (a new rule starts only with a new month): the emergency notice is 2 hours
    // before duty (was 3). Ill / family emergency informed 1 to 2 hours before duty: still unannounced, until Aakash or
    // Varun sees the ORIGINAL proof (doctor's report / prescription) and marks it - then it counts as an emergency.
    // An accident or a real emergency is a full exception (marked by Aakash or Varun): no notice rule, no violation.
    noticeFrom: [{ from: '2026-12-01', emergencyNoticeHours: 2, proofNoticeHours: 1 }]
  };

  /** The notice hours in force on a leave day (YYYY-MM-DD; none = the base rule). */
  function noticeRule(day, cfg) {
    cfg = cfg || CFG;
    var r = { emergencyNoticeHours: cfg.emergencyNoticeHours, proofNoticeHours: 0 };
    (cfg.noticeFrom || []).forEach(function (x) { if (day && day >= x.from) r = { emergencyNoticeHours: x.emergencyNoticeHours, proofNoticeHours: x.proofNoticeHours || 0 }; });
    return r;
  }

  /** submittedAt and dutyStartAt are server-time epoch milliseconds. */
  function noticeType(submittedAt, dutyStartAt, cfg, day) {
    cfg = cfg || CFG;
    var hours = (dutyStartAt - submittedAt) / 3600000;
    if (hours >= cfg.regularNoticeHours) return 'Regular';
    if (hours >= noticeRule(day, cfg).emergencyNoticeHours) return 'Emergency';
    return 'Unannounced'; // less than 3 hours, or after duty start = violation
  }

  /**
   * Month quota for one person.
   * leaveDays: [{ date, amount: 1 | 0.5, penaltyEmergency?: true }] approved leave in that month
   *   (roster Sundays NOT included here; they are added automatically and never counted twice).
   * penaltyEmergency = a day of the 3rd/4th/5th... emergency: never free, always 1 day cut.
   */
  function monthQuota(person, monthKey, leaveDays, cfg) {
    cfg = cfg || CFG;
    var sundays = Cal.rosterSundaysInMonth(person, monthKey);
    var taken = 0, penaltyDays = 0, perDay = {}, list = sundays.map(function (d) { return { date: d, amount: 1, what: 'Roster Sunday', group: 'roster:' + d }; });
    (leaveDays || []).forEach(function (l) {
      if (Cal.monthKey(l.date) !== monthKey) return;
      if (sundays.indexOf(l.date) !== -1) return;
      // One calendar day is never more than 1 leave, whatever came together on it
      // (a half day plus an automatic half day plus an absence for the rest).
      var room = Math.max(0, 1 - (perDay[l.date] || 0)), amount = Math.min(l.amount, room);
      perDay[l.date] = (perDay[l.date] || 0) + amount;
      if (l.penaltyEmergency) penaltyDays += amount; else taken += amount;
      // Owner 26 Dec 2026: not only how many leaves, also WHICH days. The list is made here, where the count is made, so both always agree.
      if (amount > 0) list.push({ date: l.date, amount: amount, what: l.what || 'Leave', reason: l.reason || '', group: l.group || '', outside: !!l.penaltyEmergency });
    });
    var total = sundays.length + taken;
    var above = Math.max(0, total - cfg.freeLeaves);
    var dayRate = person.salary ? person.salary / 30 : 0;
    return {
      rosterSundays: sundays.length,
      leavesTaken: taken,
      total: total,                       // counted inside the 5
      days: list.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }),
      left: Math.max(0, cfg.freeLeaves - total),
      daysAboveQuota: above,
      penaltyEmergencyDays: penaltyDays,  // outside the 5, always cut
      daysCut: above + penaltyDays,
      dayRate: dayRate,
      wouldBeDeducted: Math.round((above + penaltyDays) * dayRate) // estimate only
    };
  }

  /**
   * Emergencies in a month. emergencyCount = Emergency requests that month, in order.
   * Each one beyond the limit gives +1 violation; its days are flagged penaltyEmergency for monthQuota.
   */
  function emergencyStatus(emergencyCount, cfg) {
    cfg = cfg || CFG;
    var beyond = Math.max(0, emergencyCount - cfg.maxEmergencies);
    return { emergencies: emergencyCount, left: Math.max(0, cfg.maxEmergencies - emergencyCount), violations: beyond };
  }
  /** Is the nth emergency of the month (1-based) a penalty emergency? */
  function isPenaltyEmergency(n, cfg) { return n > (cfg || CFG).maxEmergencies; }

  /**
   * Restrictions (blackout periods, handoff Part 3.6).
   * restrictions: [{ id, from, to, note, rule: 'no-leave' | 'violation', appliesTo: [names] | null, on }]
   * appliesTo null = default = all staff except Anita and Muskan (people with noClash).
   * 'violation' rule (owner, 20 Nov 2026): leave is allowed but counts as +1 violation. No money penalty.
   * Returns { blocked, violations, hits: [...] }. Only Varun can override a block.
   */
  /** "HH:MM" to minutes; '' when not a time. */
  function tmin(t) { return typeof t === 'string' && /^\d{2}:\d{2}$/.test(t) ? (+t.slice(0, 2)) * 60 + (+t.slice(3)) : ''; }
  /**
   * Owner 30 Nov 2026: a restriction can cover only part of the day (fromTime-toTime, e.g. a meeting).
   * Such a window is always "no leave": a full day, and a half day whose 4 h 30 min touch the window, are not allowed.
   * leave (optional): { kind, halfStart } of the request; without it the leave is taken as full days.
   */
  function checkRestrictions(personName, person, dates, restrictions, leave) {
    var out = { blocked: false, violations: 0, hits: [] };
    (restrictions || []).forEach(function (r) {
      if (r.on === false) return;
      var applies = r.appliesTo ? r.appliesTo.indexOf(personName) !== -1 : !person.noClash;
      if (!applies) return;
      var inside = dates.filter(function (d) { return d >= r.from && d <= r.to; });
      if (!inside.length) return;
      var wFrom = tmin(r.fromTime), wTo = tmin(r.toTime);
      if (wFrom !== '' && wTo !== '') {
        if (leave && leave.kind === 'half' && tmin(leave.halfStart) !== '') {
          var hs = tmin(leave.halfStart);
          if (!(hs < wTo && hs + 270 > wFrom)) return; // this half day is outside the window
        }
        out.blocked = true;
        out.hits.push({ id: r.id, dates: inside, rule: 'no-leave', message: 'Not allowed: nobody may be away ' + r.fromTime + '\u2013' + r.toTime + ' on these dates (' + r.note + ').' });
        return;
      }
      if (r.rule === 'violation') {
        out.violations += 1; // one violation per request per restriction
        out.hits.push({ id: r.id, dates: inside, rule: 'violation', message: 'Restricted period (' + r.note + '): leave here counts as 1 violation.' });
      } else {
        out.blocked = true;
        out.hits.push({ id: r.id, dates: inside, rule: 'no-leave', message: 'Not allowed: no leave during this period (' + r.note + ').' });
      }
    });
    return out;
  }

  /**
   * Length of the consecutive run a request belongs to.
   * Consecutive days are one run even if split into several requests.
   * Roster Sundays inside a run do not add to its length (and do not break it).
   */
  function runLength(person, requestDates, existingLeaveDates) {
    var set = {};
    requestDates.concat(existingLeaveDates || []).forEach(function (d) { set[d] = true; });
    var sorted = requestDates.slice().sort();
    var count = 0, seen = {};
    function walk(start, step) {
      for (var d = start; ; d = Cal.addDays(d, step)) {
        if (Cal.isRosterOff(person, d)) continue;
        if (!set[d]) return;
        if (!seen[d]) { seen[d] = true; count += 1; }
      }
    }
    walk(sorted[0], -1);
    walk(sorted[0], 1);
    return count;
  }

  /**
   * Who decides. Returns { decision, reasons[] }.
   * decision: 'blocked' | 'recorded' | 'auto' | 'aakash' | 'special' | 'varun'
   * input: { person, days, run, noticeHours, type, clash, restricted, quotaAfter, violationsThisMonth }
   */
  function route(input, cfg) {
    cfg = cfg || CFG;
    var p = input.person, reasons = [];
    if (input.clash && !input.clash.ok) return { decision: 'blocked', reasons: input.clash.blocks.map(function (b) { return b.message; }) };
    if (input.restricted) return { decision: 'blocked', reasons: ['Not allowed: leave is restricted on these dates.'] };
    if (p.noApproval) return { decision: 'recorded', reasons: ['No approval needed. Recorded only.'] };
    if (p.isManager) return { decision: 'varun', reasons: ['Approved by Varun.'] };
    if (input.run > cfg.specialAboveDays) return { decision: 'special', reasons: ['More than 3 days in a row: needs Aakash and Varun.'] };
    if (input.run === 3) reasons.push('3 days in a row.');
    if (input.days > cfg.autoMaxDays && input.run < 3) reasons.push('More than 2 days.');
    if (input.type !== 'Regular') reasons.push(input.type + ' leave.');
    else if (input.noticeHours < cfg.autoNoticeHours) reasons.push('Notice is less than 48 hours.');
    if (input.restrictionViolation) reasons.push('Restricted period.');
    if (input.quotaAfter > cfg.freeLeaves) reasons.push('Above the 5 free leaves this month.');
    if (input.violationsThisMonth > 0) reasons.push('A violation is recorded this month.');
    if (input.clash && input.clash.needsAakash) reasons.push('Extreme emergency: 2 of Sales away.');
    if (p.alwaysAakash) reasons.push('Approved by Aakash.');
    if (reasons.length) return { decision: 'aakash', reasons: reasons };
    return { decision: 'auto', reasons: ['Will be auto-approved.'] };
  }

  var api = { CFG: CFG, noticeType: noticeType, noticeRule: noticeRule, monthQuota: monthQuota, runLength: runLength, route: route,
    emergencyStatus: emergencyStatus, isPenaltyEmergency: isPenaltyEmergency, checkRestrictions: checkRestrictions, timeMin: tmin };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJLeave = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/rules/minutes.js =====
/**
 * GJ Leave & Attendance - short leave / late / early / going-out engine.
 * Handoff Part 3.5 ("2-hour bank") and Part 3.7 (violation ladder, version A,
 * confirmed by the owner on 20 Nov 2026).
 *
 * Pure functions, no I/O. The same file runs in Node (tests), in Apps Script
 * (server = source of truth) and in the browser (live preview only).
 *
 * The system only ESTIMATES. It never pays or deducts anything.
 */
(function (root) {
  'use strict';

  var DEFAULTS = {
    bankMinutes: 120,            // per person per calendar month
    lateGraceMinutes: 10,        // daily grace; only minutes after it are counted
    outFreeMinutes: 15,          // going out up to this is free; above it the WHOLE outing counts
    halfDayAfterMinutes: 120,    // more than this away in one day = half day (leave rules, not bank)
    notInformedMaxMinutes: 30,   // not informed and more than this = violation immediately
    freePasses: 3,               // not-informed passes per month
    passViolationEvery: 2,       // after the passes, every 2nd time = violation (5th, 7th, 9th...)
    extraViolationMinutes: 120,  // every extra 2 hours beyond the bank = 1 violation
    disciplineBonus: 500,
    // Confirmed by the owner, 20 Nov 2026:
    over30CountsAsOccasion: false,        // a ">30 min not informed" is its own violation, outside the pass counter
    notInformedExcessCountsForExtra: false // "extra 2 hours beyond the bank" counts informed minutes only
  };

  function ratePerMinute(person) {
    // Hourly rate = monthly salary / 30 / that person's duty hours.
    return person.salary / 30 / person.dutyHours / 60;
  }

  /**
   * Counted minutes of a single event (before bank logic).
   * event: { kind: 'late'|'early'|'out', minutes, informed, statedMinutes? }
   * Returns parts: [{ minutes, informed, raw }]
   */
  function countedParts(event, cfg) {
    var m = event.minutes;
    if (!(m > 0)) return [];
    if (event.kind === 'out') {
      // Going out is always told to the in-charge (approved in the app) = informed.
      // Owner, 20 Nov 2026: up to 15 minutes is free for ONE outing a day only (noFree marks the other short ones).
      if (m <= cfg.outFreeMinutes && !event.noFree) return [];
      return [{ minutes: m, informed: true, raw: m }];
    }
    if (event.kind === 'early') {
      return [{ minutes: m, informed: !!event.informed, raw: m }];
    }
    if (event.kind === 'late') {
      if (m <= cfg.lateGraceMinutes) return [];
      if (event.informed && event.statedMinutes != null && m > event.statedMinutes) {
        // Arrived after the stated time: the extra minutes are "not informed".
        var stated = Math.max(event.statedMinutes, cfg.lateGraceMinutes);
        var parts = [];
        if (stated > cfg.lateGraceMinutes) {
          parts.push({ minutes: stated - cfg.lateGraceMinutes, informed: true, raw: stated });
        }
        var extra = m - stated;
        if (extra > 0) parts.push({ minutes: extra, informed: false, raw: extra });
        return parts;
      }
      return [{ minutes: m - cfg.lateGraceMinutes, informed: !!event.informed, raw: m }];
    }
    throw new Error('Unknown event kind: ' + event.kind);
  }

  /**
   * Run one person's month.
   * person: { salary, dutyHours }
   * events: chronological list. Besides late/early/out, an event may be
   *   { kind: 'violation', rule: '...' }  - e.g. unannounced leave, 3rd emergency, manual by Aakash.
   * Returns a full working so the "My month" page can show it line by line.
   */
  function runMonth(person, events, options) {
    var cfg = Object.assign({}, DEFAULTS, options || {});
    var bankUsed = 0;
    var excessInformed = 0;
    var excessNotInformed = 0;
    var notInformedCount = 0;
    var extraViolationsGiven = 0;
    var violations = [];
    var lines = [];

    function addViolation(rule, index) {
      violations.push({ n: violations.length + 1, rule: rule, eventIndex: index });
    }

    events.forEach(function (ev, index) {
      if (ev.kind === 'violation') {
        addViolation(ev.rule || 'manual', index);
        lines.push({ eventIndex: index, kind: 'violation', rule: ev.rule || 'manual' });
        return;
      }
      if (ev.minutes > cfg.halfDayAfterMinutes) {
        // Handled by leave rules (half day), never by the bank.
        lines.push({ eventIndex: index, kind: ev.kind, halfDay: true, counted: 0, fromBank: 0, beyondBank: 0 });
        return;
      }
      var parts = countedParts(ev, cfg);
      var line = { eventIndex: index, kind: ev.kind, counted: 0, fromBank: 0, beyondBank: 0, notes: [] };
      parts.forEach(function (p) {
        var fromBank = Math.min(p.minutes, Math.max(0, cfg.bankMinutes - bankUsed));
        var beyond = p.minutes - fromBank;
        bankUsed += fromBank;
        line.counted += p.minutes;
        line.fromBank += fromBank;
        line.beyondBank += beyond;
        if (p.informed) {
          excessInformed += beyond;
        } else {
          excessNotInformed += beyond;
          if (p.raw > cfg.notInformedMaxMinutes) {
            addViolation('not-informed-over-30', index);
            line.notes.push('Not informed, more than ' + cfg.notInformedMaxMinutes + ' min: violation');
            if (!cfg.over30CountsAsOccasion) return;
          }
          notInformedCount += 1;
          if (notInformedCount <= cfg.freePasses) {
            line.notes.push('Not-informed pass ' + notInformedCount + ' of ' + cfg.freePasses);
          } else if ((notInformedCount - cfg.freePasses) % cfg.passViolationEvery === 0) {
            addViolation('not-informed-beyond-passes', index);
            line.notes.push('Not-informed time no. ' + notInformedCount + ': violation');
          } else {
            line.notes.push('Not-informed time no. ' + notInformedCount + ': next one is a violation');
          }
        }
      });
      var extraBase = excessInformed + (cfg.notInformedExcessCountsForExtra ? excessNotInformed : 0);
      var due = Math.floor(extraBase / cfg.extraViolationMinutes);
      while (extraViolationsGiven < due) {
        extraViolationsGiven += 1;
        addViolation('extra-2-hours-beyond-bank', index);
        line.notes.push('Extra ' + (extraViolationsGiven * cfg.extraViolationMinutes) + ' min beyond the bank: violation');
      }
      lines.push(line);
    });

    var beyondBank = excessInformed + excessNotInformed;
    var rate = ratePerMinute(person);
    return {
      bankMinutes: cfg.bankMinutes,
      bankUsed: bankUsed,
      bankLeft: cfg.bankMinutes - bankUsed,
      notInformedCount: notInformedCount,
      passesUsed: Math.min(notInformedCount, cfg.freePasses),
      beyondBankMinutes: beyondBank,
      ratePerMinute: rate,
      wouldBeDeducted: Math.round(beyondBank * rate), // estimate only
      violations: violations,
      ladder: ladder(violations.length, cfg),
      lines: lines
    };
  }

  /**
   * Violation ladder, version A (owner, 20 Nov 2026):
   *   1st = record only, 2nd = discipline bonus + target allowance would be lost, 3rd = notice.
   * Shown only. Never applied by the system.
   */
  function ladder(count, cfg) {
    cfg = cfg || DEFAULTS;
    return {
      violations: count,
      recordOnly: count === 1,
      bonusLost: count >= 2,
      bonusAmount: count >= 2 ? cfg.disciplineBonus : 0,
      targetAllowanceLost: count >= 2,
      notice: count >= 3 // Varun decides
    };
  }

  var api = { DEFAULTS: DEFAULTS, ratePerMinute: ratePerMinute, countedParts: countedParts, runMonth: runMonth, ladder: ladder };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJMinutes = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/server/schema.js =====
/**
 * Sheet schema (handoff Part 5). One tab per table. Row 1 = headers.
 * Columns listed in JSON_COLS hold JSON text in the Sheet and objects in code.
 * Rows are never deleted. Cancel is a status.
 */
(function (root) {
  'use strict';

  var TABS = {
    People: ['id', 'name', 'group', 'role', 'dutyStart', 'dutyEnd', 'sundayOff', 'noApproval', 'noClash', 'noQuota',
      'dressExempt', 'active', 'email', 'phone', 'pinSalt', 'pinHash', 'pinTries', 'pinLockedUntil', 'pinLockLevel', 'joinedOn', 'history'],
    Devices: ['id', 'personId', 'tokenHash', 'label', 'status', 'requestedAt', 'decidedAt', 'decidedBy', 'pinTries', 'pinLockedUntil', 'pinLockLevel', 'signedOut'],
    PayInfo: ['personId', 'fixedSalary', 'targetAllowance', 'disciplineBonus', 'dutyHours', 'updatedAt', 'updatedBy'],
    Rules: ['id', 'on', 'label', 'members', 'minPresent', 'rosterSundayException', 'emergencyIfAllPresent'],
    Restrictions: ['id', 'from', 'to', 'note', 'rule', 'appliesTo', 'on', 'createdBy', 'createdAt', 'fromTime', 'toTime'],
    LeaveRequests: ['id', 'personId', 'kind', 'dates', 'halfStart', 'reasonCode', 'reasonText', 'submittedAt', 'type',
      'noticeHours', 'run', 'route', 'status', 'approvals', 'extremeEmergency', 'emergencyNo', 'penaltyEmergency',
      'restrictionViolation', 'enteredBy', 'decidedAt', 'decidedBy', 'decisionReason', 'history', 'override', 'remindedAt', 'noticeAt',
      'noticeException', 'exceptionBy', 'exceptionAt', 'exceptionNote'],
    ShortRequests: ['id', 'personId', 'date', 'kind', 'time', 'submittedAt', 'status', 'note', 'decidedAt', 'decidedBy', 'decisionReason', 'remindedAt'],
    Outings: ['id', 'personId', 'date', 'reason', 'expectedMinutes', 'requestedAt', 'status', 'approvedAt', 'approvedBy',
      'decisionReason', 'backAt', 'confirmedAt', 'confirmedBy', 'correctedBackAt', 'minutes', 'remindedAt'],
    Thumbs: ['id', 'personId', 'date', 'data'],
    Punches: ['id', 'personId', 'date', 'kind', 'at', 'photoId', 'lat', 'lng', 'accuracy', 'distance', 'deviceId', 'flag', 'note', 'thumbId', 'dress', 'dressDecision', 'enteredBy'],
    DayMinutes: ['id', 'personId', 'date', 'kind', 'minutes', 'informed', 'statedMinutes', 'source', 'note', 'shortId'],
    Incidents: ['id', 'personId', 'date', 'item', 'note', 'photoId', 'createdBy', 'createdAt', 'result', 'countInPeriod', 'grace'],
    Violations: ['id', 'personId', 'date', 'rule', 'source', 'proof', 'note', 'createdBy', 'createdAt', 'disputeState',
      'disputeAt', 'disputeText', 'disputeDecidedBy', 'disputeDecidedAt'],
    MonthSheet: ['id', 'month', 'personId', 'result', 'lockedBy', 'lockedAt'],
    Notifications: ['id', 'to', 'kind', 'title', 'body', 'ref', 'createdAt', 'readAt', 'emailedAt'],
    Audit: ['id', 'at', 'actor', 'action', 'ref', 'detail'],
    Settings: ['key', 'value', 'updatedAt', 'updatedBy'],
    // Owner 17 Dec 2026: delivery days and their location points (never changed or deleted).
    DeliveryDays: ['id', 'personId', 'date', 'state', 'place', 'placeOther', 'googleShare', 'startedAt', 'updatedAt', 'status', 'kind'],
    DeliveryPoints: ['id', 'personId', 'date', 'dayId', 'kind', 'at', 'takenAt', 'clientAt', 'lat', 'lng', 'accuracy', 'photoId', 'note', 'flag'],
    // Owner 21 Dec 2026: GJ Points (5 / 10 / 15 points in a month = one violation each). Never deleted; removed = status.
    Points: ['id', 'personId', 'date', 'source', 'item', 'points', 'note', 'proof', 'createdBy', 'createdAt', 'status', 'removedBy', 'removedAt', 'removeNote']
  };

  var JSON_COLS = {
    People: ['sundayOff', 'history'], Rules: ['members', 'rosterSundayException', 'emergencyIfAllPresent'],
    Restrictions: ['appliesTo'], LeaveRequests: ['dates', 'approvals', 'history'], Punches: ['dress'], MonthSheet: ['result'], Audit: ['detail']
  };

  // Every cell is stored as plain text (so Sheets never turns '2026-11-25' or '09:30' into a date).
  // These lists tell the store how to turn text back into numbers and booleans.
  var NUM_COLS = ['pinTries', 'pinLockedUntil', 'pinLockLevel', 'requestedAt', 'decidedAt', 'submittedAt', 'noticeHours', 'run', 'emergencyNo',
    'at', 'lat', 'lng', 'accuracy', 'distance', 'minutes', 'statedMinutes', 'createdAt', 'disputeAt', 'disputeDecidedAt',
    'lockedAt', 'readAt', 'emailedAt', 'updatedAt', 'minPresent', 'fixedSalary', 'targetAllowance', 'disciplineBonus', 'dutyHours',
    'noticeAt', 'expectedMinutes', 'countInPeriod', 'grace', 'approvedAt', 'backAt', 'confirmedAt', 'correctedBackAt', 'remindedAt', 'startedAt', 'takenAt', 'clientAt', 'points', 'removedAt'];
  var BOOL_COLS = ['noApproval', 'noClash', 'noQuota', 'dressExempt', 'active', 'on', 'extremeEmergency', 'penaltyEmergency',
    'restrictionViolation', 'informed', 'signedOut', 'googleShare'];

  var SCHEMA_VERSION = 8; // 8: Points (GJ Points, 21 Dec 2026); // 5: Restrictions.fromTime / toTime (owner, 30 Nov 2026); 6: DeliveryDays, DeliveryPoints (17 Dec 2026); 7: DeliveryDays.kind (laptop-buying trips, 21 Dec 2026)
  // Tabs added after the first version: an older Sheet may rightly not have them yet. Every other
  // missing tab on a Sheet that is in use means a tab was renamed or deleted by hand.
  var TAB_SINCE = { Thumbs: 2, DeliveryDays: 6, DeliveryPoints: 6, Points: 8 };
  // What an empty or unreadable JSON cell is read as (everything else: null).
  var JSON_DEFAULT = { dates: [], approvals: {}, history: [], members: [] };

  var api = { TABS: TABS, JSON_COLS: JSON_COLS, NUM_COLS: NUM_COLS, BOOL_COLS: BOOL_COLS, SCHEMA_VERSION: SCHEMA_VERSION, TAB_SINCE: TAB_SINCE, JSON_DEFAULT: JSON_DEFAULT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJSchema = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/server/cachegrid.js =====
/**
 * Read cache in front of the Sheet. Reading a tab from the Sheet costs about half a second;
 * a screen needs up to ten tabs. With this cache a tab is read from the Sheet once and then
 * served from memory until something writes to it.
 *
 * Safety comes from a VERSION per tab:
 *   - the data of a tab is cached under  d:<tab>:<version>
 *   - a writer, after its writes are on the Sheet and still inside the server lock, moves the
 *     tab to a new version. Whatever was cached under the old version is never read again.
 * So a reader can never keep serving rows from before a write, even when two requests overlap.
 * Cached data also expires by itself after TTL seconds, which bounds the effect of a manual
 * edit made directly in the Sheet (the owner is told not to do that).
 *
 * cache = { getAll(keys) -> {key: text}, put(key, text, ttlSeconds), putAll(map, ttlSeconds) }
 */
(function (root) {
  'use strict';
  var DATA_TTL = 600;       // 10 minutes
  var VERSION_TTL = 21600;  // 6 hours (the longest Apps Script allows)
  var MAX_CHARS = 90000;    // one cache value may hold 100 KB; a bigger tab is kept in several pieces
  var MAX_PIECES = 12;      // about 1 MB of text per tab; beyond that the tab is read from the Sheet

  function wrap(grid, cache, tabNames, newVersion) {
    var versions = null, dirty = {}, readAt = {};
    function vkey(tab) { return 'v:' + tab; }
    function loadVersions() {
      if (versions) return versions;
      var got = {};
      try { got = cache.getAll(tabNames.map(vkey)) || {}; } catch (e) { got = {}; }
      versions = {};
      var fresh = {};
      tabNames.forEach(function (t) {
        if (got[vkey(t)]) versions[t] = got[vkey(t)];
        else { versions[t] = newVersion(); fresh[vkey(t)] = versions[t]; }
      });
      if (Object.keys(fresh).length) { try { cache.putAll(fresh, VERSION_TTL); } catch (e) { /* cache is optional */ } }
      return versions;
    }
    function dkey(tab) { return 'd:' + tab + ':' + (loadVersions()[tab] || 'x'); }
    /** Store a tab's text under key; a long text goes in numbered pieces with a small index entry. */
    function putText(key, json) {
      try {
        if (json.length <= MAX_CHARS) { cache.put(key, json, DATA_TTL); return; }
        var n = Math.ceil(json.length / MAX_CHARS);
        if (n > MAX_PIECES) return; // too big to keep: it is read from the Sheet
        var map = {};
        for (var i = 0; i < n; i++) map[key + ':' + i] = json.substr(i * MAX_CHARS, MAX_CHARS);
        map[key] = '#pieces:' + n + ':' + json.length;
        cache.putAll(map, DATA_TTL);
      } catch (e) { /* cache down or full: fine */ }
    }
    function getText(key) {
      var text = null;
      try { text = (cache.getAll([key]) || {})[key]; } catch (e) { return null; }
      if (!text || text.indexOf('#pieces:') !== 0) return text || null;
      var a = text.split(':'), n = +a[1], len = +a[2], keys = [], out = '';
      for (var i = 0; i < n; i++) keys.push(key + ':' + i);
      var got = {}; try { got = cache.getAll(keys) || {}; } catch (e) { return null; }
      for (var j = 0; j < n; j++) { if (typeof got[keys[j]] !== 'string') return null; out += got[keys[j]]; }
      return out.length === len ? out : null; // a missing or half-expired piece = not cached
    }
    function read(tab) {
      var key = dkey(tab), text = null;
      readAt[tab] = loadVersions()[tab];
      text = getText(key);
      if (text) { try { return JSON.parse(text); } catch (e) { /* fall through to the Sheet */ } }
      var data = grid.read(tab);
      try { putText(key, JSON.stringify(data)); } catch (e) { /* fine */ }
      return data;
    }
    return {
      /** Forget the versions seen so far: the next read asks the cache which copy is current. */
      reset: function () { versions = null; readAt = {}; },
      tabNames: function () { return grid.tabNames(); },
      addTab: function (name) { dirty[name] = true; return grid.addTab(name); },
      read: read,
      // Headers change only in setup, so they have their own long-lived entry and inserting a row
      // never needs the whole tab.
      headers: function (tab) {
        var key = 'h:' + tab, text = null;
        try { text = (cache.getAll([key]) || {})[key]; } catch (e) { text = null; }
        if (text) { try { return JSON.parse(text); } catch (e) { /* fall through */ } }
        var h = grid.headers ? grid.headers(tab) : (grid.read(tab)[0] || []);
        try { if (h.length) cache.put(key, JSON.stringify(h), VERSION_TTL); } catch (e) { /* optional */ }
        return h;
      },
      /** The header row straight from the Sheet; the remembered copy is refreshed with it. */
      liveHeaders: function (tab) {
        var h = grid.headers ? grid.headers(tab) : (grid.read(tab)[0] || []);
        try { if (h.length) cache.put('h:' + tab, JSON.stringify(h), VERSION_TTL); } catch (e) { /* optional */ }
        return h;
      },
      /** Header rows of many tabs with one cache call (used by the "is the Sheet upgraded?" check). */
      allHeaders: function (tabs) {
        var got = {}, out = {};
        try { got = cache.getAll(tabs.map(function (t) { return 'h:' + t; })) || {}; } catch (e) { got = {}; }
        tabs.forEach(function (t) {
          var text = got['h:' + t];
          if (text) { try { out[t] = JSON.parse(text); return; } catch (e) { /* read it */ } }
          var h = grid.headers ? grid.headers(t) : (grid.read(t)[0] || []);
          try { if (h.length) cache.put('h:' + t, JSON.stringify(h), VERSION_TTL); } catch (e) { /* optional */ }
          out[t] = h;
        });
        return out;
      },
      /** One row and the whole tab, straight from the Sheet (to check where a row stands before it is written). */
      readRow: function (tab, i) { return grid.readRow ? grid.readRow(tab, i) : (grid.read(tab)[i] || null); },
      readLive: function (tab) { return grid.read(tab); },
      tail: function (tab, n) { return grid.tail ? grid.tail(tab, n) : grid.read(tab).slice(1).slice(-n); },
      appendMany: function (batch) {
        batch.forEach(function (b) { dirty[b.tab] = true; });
        if (grid.appendMany) return grid.appendMany(batch);
        var first = {}; batch.forEach(function (b) { first[b.tab] = grid.appendRows(b.tab, b.rows); }); return first;
      },
      append: function (tab, row) { dirty[tab] = true; return grid.append(tab, row); },
      appendRows: function (tab, rows) { dirty[tab] = true; return grid.appendRows(tab, rows); },
      writeRow: function (tab, i, row) { dirty[tab] = true; return grid.writeRow(tab, i, row); },
      /** Called by the store after its writes are on the Sheet (inside the lock): retire the old versions. */
      commit: function (full) {
        var names = Object.keys(dirty);
        if (!names.length) return;
        var map = {}, current = {};
        loadVersions();
        // The writer holds the server lock here. If nobody else has written a tab since this
        // request read it, the request knows the tab's exact new content and can cache it.
        try { current = cache.getAll(names.map(vkey)) || {}; } catch (e) { current = {}; }
        names.forEach(function (t) {
          var untouched = readAt[t] && current[vkey(t)] === readAt[t];
          versions[t] = newVersion(); map[vkey(t)] = versions[t];
          if (full && full[t] && untouched) {
            try { putText('d:' + t + ':' + versions[t], JSON.stringify(full[t])); } catch (e) { /* optional */ }
          }
          readAt[t] = versions[t];
        });
        dirty = {};
        // The new versions MUST reach the cache: otherwise other requests keep reading the copy from before this write.
        try { cache.putAll(map, VERSION_TTL); }
        catch (e) {
          Object.keys(map).forEach(function (k) {
            try { cache.put(k, map[k], VERSION_TTL); }
            catch (e2) { try { if (cache.remove) cache.remove(k); } catch (e3) { /* the data TTL (10 min) is the last bound */ } }
          });
        }
      }
    };
  }

  var api = { wrap: wrap, DATA_TTL: DATA_TTL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJCacheGrid = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/server/store.js =====
/**
 * Sheet store. Turns tabs of plain-text cells into row objects and back.
 * It talks to a tiny "grid" interface so the same code is tested in Node with a fake grid
 * and runs in Apps Script on the real Sheet:
 *
 *   grid.tabNames() -> [name]
 *   grid.addTab(name)
 *   grid.read(name) -> 2D array of strings (row 0 = headers); [] when empty
 *   grid.append(name, rowArray)
 *   grid.writeRow(name, rowIndex /* 0-based, 0 = headers *\/, rowArray)
 *
 * Rows are never deleted. The first column of every tab is its key.
 */
(function (root) {
  'use strict';
  var Schema = (typeof require !== 'undefined') ? require('./schema.js') : root.GJSchema;
  var Clash = (typeof require !== 'undefined') ? require('../rules/clash.js') : root.GJClash;
  var Cal = (typeof require !== 'undefined') ? require('../rules/calendar.js') : root.GJCalendar;

  function has(list, x) { return list.indexOf(x) !== -1; }

  function encode(tab, col, v) {
    if (v === undefined || v === null) return '';
    if (has(Schema.JSON_COLS[tab] || [], col)) return JSON.stringify(v);
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    var s = String(v);
    // Text that a spreadsheet could read as a formula is stored with a leading apostrophe
    // (the cells are plain text as well; this is the second lock on the same door).
    return /^[=+\-@']/.test(s) ? "'" + s : s;
  }
  function jsonDefault(col) { var d = Schema.JSON_DEFAULT[col]; return d === undefined ? null : JSON.parse(JSON.stringify(d)); }
  function decode(tab, col, text) {
    var isJson = has(Schema.JSON_COLS[tab] || [], col);
    if (text === '' || text === undefined || text === null) return isJson ? jsonDefault(col) : '';
    text = String(text);
    if (/^'[=+\-@']/.test(text)) text = text.slice(1);
    var trimmed = text.replace(/^\s+|\s+$/g, '');
    if (isJson) {
      try { return JSON.parse(text); } catch (e) { /* typed by hand: understand the plain forms, else the default */ }
      if (col === 'sundayOff' && /^every$/i.test(trimmed)) return 'every';
      if (col === 'dates' && Cal.isDate(trimmed)) return [trimmed];
      return jsonDefault(col);
    }
    if (has(Schema.BOOL_COLS, col)) return trimmed.toUpperCase() === 'TRUE';
    if (has(Schema.NUM_COLS, col)) { var n = Number(trimmed.replace(/,/g, '')); return trimmed === '' || isNaN(n) ? '' : n; }
    return text;
  }
  /** A row the app cannot work with (its dates were damaged by a hand edit). It is left alone and reported. */
  function damaged(tab, obj) {
    if (tab !== 'LeaveRequests') return false;
    return !(Array.isArray(obj.dates) && obj.dates.length && obj.dates.every(Cal.isDate));
  }

  /**
   * Create missing tabs and add missing columns. Safe to run twice: it never removes or
   * reorders anything that exists and never touches data rows.
   */
  function setup(grid, options) {
    var done = [];
    var names = grid.tabNames();
    var trim = function (h) { return String(h).replace(/^\s+|\s+$/g, ''); };
    // Which schema does this Sheet say it has? (0 = a new, empty Sheet.)
    var stored = 0;
    if (has(names, 'Settings')) {
      var st = grid.read('Settings'), kc = st.length ? st[0].map(trim).indexOf('key') : -1, vc = st.length ? st[0].map(trim).indexOf('value') : -1;
      st.slice(1).forEach(function (r) { if (kc !== -1 && r[kc] === 'schemaVersion') stored = Number(r[vc]) || 1; });
    }
    var inUse = stored > 0 || names.some(function (n) { return Schema.TABS[n] && grid.read(n).length > 1; });
    // First look at everything, and refuse before anything is written.
    Object.keys(Schema.TABS).forEach(function (tab) {
      if (!has(names, tab)) {
        if (inUse && (Schema.TAB_SINCE[tab] || 1) <= Math.max(stored, 1)) throw new Error('The "' + tab + '" tab is missing. It was renamed or deleted. Rename it back (or restore it from version history) and run this again. Nothing was changed.');
        return;
      }
      var data = grid.read(tab);
      if (data.length > 1 && !data[0].some(function (h) { return trim(h) !== ''; })) throw new Error('Row 1 of the "' + tab + '" tab (the column names) is empty. Restore it from version history and run this again. Nothing was changed.');
      if (data.length && data[0].some(function (h) { return trim(h) !== ''; }) && !has(data[0].map(trim), Schema.TABS[tab][0]))
        throw new Error('The "' + tab + '" tab has lost its "' + Schema.TABS[tab][0] + '" column. Restore the header row before using the app. Nothing was changed.');
    });
    Object.keys(Schema.TABS).forEach(function (tab) {
      if (!has(names, tab)) { grid.addTab(tab); grid.append(tab, Schema.TABS[tab].slice()); done.push('created ' + tab); return; }
      var data = grid.read(tab);
      if (!data.length) { grid.append(tab, Schema.TABS[tab].slice()); done.push('headers ' + tab); return; }
      var headers = data[0].map(String);
      // A space typed after a column name is repaired in place (never answered with a second, empty column).
      var tidy = headers.map(function (h) { return has(Schema.TABS[tab], trim(h)) ? trim(h) : h; });
      var changed = tidy.some(function (h, i) { return h !== headers[i]; });
      var missing = Schema.TABS[tab].filter(function (c) { return !has(tidy, c); });
      if (changed || missing.length) {
        grid.writeRow(tab, 0, tidy.concat(missing));
        if (changed) done.push('repaired column names in ' + tab);
        if (missing.length) done.push('columns ' + tab + ': ' + missing.join(', '));
      }
    });
    var db = open(grid);
    // The default clash rules are written once. If that first run broke off half-way, the next run adds the ones still
    // missing; after it has completed, a rule the owner deleted is never put back.
    var seeded = db.rows('Settings').some(function (s) { return s.key === 'rulesSeeded'; });
    if (!seeded) {
      var have = {}; db.rows('Rules').forEach(function (r) { have[r.id] = 1; });
      var virgin = !db.rows('Rules').length || !db.rows('Settings').some(function (s) { return s.key === 'schemaVersion'; });
      if (virgin) Clash.DEFAULT_RULES.forEach(function (r) { if (!have[r.id]) { db.insert('Rules', r); if (done.indexOf('seeded Rules') === -1) done.push('seeded Rules'); } });
      db.flush && db.flush();
      db.insert('Settings', { key: 'rulesSeeded', value: 'yes', updatedAt: '', updatedBy: 'setup' });
    }
    var row = db.rows('Settings').filter(function (s) { return s.key === 'schemaVersion'; })[0];
    if (!row) {
      db.insert('Settings', { key: 'schemaVersion', value: String(Schema.SCHEMA_VERSION), updatedAt: '', updatedBy: 'setup' });
      done.push('schemaVersion ' + Schema.SCHEMA_VERSION);
      // A brand-new Sheet remembers the day it was made: nobody is marked absent for days before it.
      if (!inUse && options && options.today && !db.rows('Settings').some(function (s) { return s.key === 'startDate'; })) {
        db.insert('Settings', { key: 'startDate', value: options.today, updatedAt: '', updatedBy: 'setup' });
        done.push('startDate ' + options.today);
      }
    } else if (String(row.value) !== String(Schema.SCHEMA_VERSION)) {
      db.update('Settings', 'schemaVersion', { value: String(Schema.SCHEMA_VERSION), updatedBy: 'setup' });
      done.push('schemaVersion ' + row.value + ' -> ' + Schema.SCHEMA_VERSION);
    }
    return done;
  }

  /**
   * Open a db over the grid. Each tab is read at most once per request and cached.
   *
   * options.buffer = true (used on the real Sheet): inserts and updates are collected and
   * written together by flush() - one write per tab instead of one per row. That is the
   * difference between a 3-second and a 12-second check-in. flush() is called inside the
   * server lock, so nothing is visible to another request half-written.
   * A tab that is only written to in a request (Audit, usually Notifications) is never read in full.
   */
  function open(grid, options) {
    var buffer = !!(options && options.buffer);
    var cache = {};
    function entry(tab) {
      if (!cache[tab]) cache[tab] = { headers: null, rows: null, pending: [], dirty: [], damaged: [] };
      return cache[tab];
    }
    function headersOf(tab) {
      var t = entry(tab);
      if (!t.headers) {
        var h = grid.headers ? grid.headers(tab) : (grid.read(tab)[0] || []);
        t.headers = h && h.length ? h.map(function (x) { return String(x).replace(/^\s+|\s+$/g, ''); }) : Schema.TABS[tab].slice();
      }
      return t.headers;
    }
    function load(tab) {
      var t = entry(tab);
      if (t.rows) return t;
      var data = grid.read(tab);
      t.headers = data.length ? data[0].map(function (x) { return String(x).replace(/^\s+|\s+$/g, ''); }) : Schema.TABS[tab].slice();
      var rows = [];
      for (var i = 1; i < data.length; i++) {
        var obj = {}, empty = true;
        for (var c = 0; c < t.headers.length; c++) {
          var cell = data[i][c];
          if (cell !== '' && cell !== undefined && cell !== null) empty = false;
          obj[t.headers[c]] = decode(tab, t.headers[c], cell);
        }
        if (empty) continue;
        if (damaged(tab, obj)) { t.damaged.push(tab + ' row ' + (i + 1)); continue; }
        Object.defineProperty(obj, '__row', { value: i, enumerable: false, writable: true });
        rows.push(obj);
      }
      t.rows = rows.concat(t.pending); // rows inserted earlier in this request, before the tab was read
      return t;
    }
    function toArray(tab, headers, obj) { return headers.map(function (h) { return encode(tab, h, obj[h]); }); }
    var CELL_MAX = 49000; // a Sheet cell holds 50,000 characters
    function flush() {
      // Nothing is written unless everything can be written: one oversized cell must not leave half an action on the Sheet.
      Object.keys(cache).forEach(function (tab) {
        var t = cache[tab];
        t.pending.concat(t.dirty).forEach(function (r) {
          toArray(tab, t.headers, r).forEach(function (cell) { if (cell.length > CELL_MAX) { discard(); throw new Error('A value is too long to store.'); } });
        });
      });
      try { write(); } catch (e) { try { if (grid.commit) grid.commit({}); } catch (e2) { /* the cache expires by itself */ } discard(); throw e; } // a failed write is never repeated by a second flush
    }
    /** Forget everything read and everything not yet written (after a refused action, and when the server lock is taken). */
    function discard() { cache = {}; if (grid.reset) grid.reset(); }
    /** The header row as it is on the Sheet right now (never a remembered copy). */
    function liveHeaders(tab) {
      var h = grid.liveHeaders ? grid.liveHeaders(tab) : grid.headers ? grid.headers(tab) : (grid.read(tab)[0] || []);
      return h && h.length ? h.map(function (x) { return String(x).replace(/^\s+|\s+$/g, ''); }) : null;
    }
    function same(a, b) { return a.length === b.length && a.every(function (x, i) { return x === b[i]; }); }
    function write() {
      var full = {}, firstRows = {}, batch = [], live = {}, unsure = {};
      // Rows are laid out by the header row the Sheet has NOW. A column the owner inserted by hand,
      // or a header that changed since it was last read, can then never shift a row.
      Object.keys(cache).forEach(function (tab) {
        var t = cache[tab];
        if (!t.pending.length && !t.dirty.length) return;
        if (!t.headers) headersOf(tab);
        live[tab] = liveHeaders(tab) || t.headers;
        if (!same(live[tab], t.headers)) unsure[tab] = true;
      });
      // All appended rows of this request go to the Sheet in ONE step (reads first, then writes),
      // because on the real Sheet every read placed between two writes costs a round trip.
      Object.keys(cache).forEach(function (tab) {
        var t = cache[tab];
        if (t.pending.length) batch.push({ tab: tab, rows: t.pending.map(function (r) { return toArray(tab, live[tab], r); }) });
      });
      // Where does each changed row stand now? (A row deleted or sorted by hand moves the others.)
      var places = [];
      Object.keys(cache).forEach(function (tab) {
        var t = cache[tab], key = Schema.TABS[tab][0], kc = live[tab] ? live[tab].indexOf(key) : -1, fresh = null;
        t.dirty.forEach(function (r) {
          if (!(r.__row > 0)) return;
          var at = r.__row;
          if (grid.readRow && kc !== -1) {
            var now = grid.readRow(tab, at);
            r.__was = now;
            if (!now || String(decode(tab, key, now[kc])) !== String(r[key])) {
              unsure[tab] = true;
              fresh = fresh || (grid.readLive ? grid.readLive(tab) : grid.read(tab));
              at = -1;
              for (var i = 1; i < fresh.length; i++) if (String(decode(tab, key, fresh[i][kc])) === String(r[key])) { at = i; break; }
              if (at === -1) throw new Error('A row of "' + tab + '" is no longer on the Sheet.');
              r.__was = fresh[at];
            }
          }
          // Only the app's own columns are written; whatever else the owner keeps in that row is not touched.
          var cells = [];
          live[tab].forEach(function (h, c) { if (has(Schema.TABS[tab], h) && Object.prototype.hasOwnProperty.call(r, h)) cells[c] = encode(tab, h, r[h]); });
          // What the Sheet holds in these cells now: put back if a later step of this write fails.
          var was = null;
          if (r.__was) { was = []; cells.forEach(function (v, c) { was[c] = r.__was[c] === undefined ? '' : r.__was[c]; }); }
          delete r.__was;
          places.push({ tab: tab, at: at, cells: cells, row: r, was: was });
        });
      });
      // One request is saved whole or not at all, as far as the Sheet allows: changed rows first, new rows
      // (alerts, audit, violations) last; if any step fails, the rows already changed are put back as they were.
      var done = [];
      try {
        places.forEach(function (p) { done.push(p); grid.writeRow(p.tab, p.at, p.cells); }); // listed first: a row written in two pieces may fail half-way
        if (batch.length) {
          if (grid.appendMany) firstRows = grid.appendMany(batch) || {};
          else batch.forEach(function (b) {
            if (grid.appendRows) firstRows[b.tab] = grid.appendRows(b.tab, b.rows);
            else { firstRows[b.tab] = null; b.rows.forEach(function (a) { grid.append(b.tab, a); }); }
          });
        }
      } catch (e) {
        // Put back what was changed, and take out again the new rows that did get in (the tabs are appended one
        // after the other): the action is then saved whole or not at all, and can simply be done again.
        done.forEach(function (p) { if (p.was) { try { grid.writeRow(p.tab, p.at, p.was); } catch (x) { /* the Sheet is down: nothing more can be done here */ } } });
        batch.forEach(function (b) {
          try {
            var key = Schema.TABS[b.tab][0], kc = live[b.tab] ? live[b.tab].indexOf(key) : -1;
            if (kc === -1) return;
            var mine = {}; b.rows.forEach(function (r) { mine[String(r[kc])] = 1; });
            var now = grid.readLive ? grid.readLive(b.tab) : grid.read(b.tab);
            for (var i = now.length - 1; i >= 1 && i >= now.length - b.rows.length - 50; i--) {
              if (now[i] && now[i][kc] !== '' && mine[String(now[i][kc])]) grid.writeRow(b.tab, i, now[i].map(function () { return ''; }));
            }
          } catch (x) { /* best effort */ }
        });
        cache = {}; if (grid.reset) grid.reset();
        throw e;
      }
      places.forEach(function (p) { p.row.__row = p.at; });
      Object.keys(cache).forEach(function (tab) {
        var t = cache[tab];
        var changed = t.pending.length || t.dirty.length;
        if (t.pending.length) {
          var first = firstRows[tab];
          t.pending.forEach(function (r, i) { r.__row = first === null || first === undefined ? -1 : first + i; });
          t.pending = [];
        }
        t.dirty = [];
        // For a tab this request has read in full, hand the cache its exact new content, so the next
        // request does not have to read the Sheet again. Never when the Sheet was found changed by hand.
        if (changed && !unsure[tab] && !t.damaged.length && t.rows && t.rows.every(function (r) { return r.__row > 0; })) {
          var last = t.rows.reduce(function (m, r) { return Math.max(m, r.__row); }, 0), blank = t.headers.map(function () { return ''; });
          var data = [t.headers.slice()];
          for (var i = 1; i <= last; i++) data.push(blank);
          t.rows.forEach(function (r) { data[r.__row] = toArray(tab, t.headers, r); });
          full[tab] = data;
        }
        if (unsure[tab]) { t.rows = null; t.headers = null; } // read again if this request needs the tab once more
      });
      if (grid.commit) grid.commit(full); // retire cached copies of the tabs just written
    }
    var db = {
      rows: function (tab) { return load(tab).rows; },
      insert: function (tab, obj) {
        var headers = headersOf(tab), t = entry(tab), row = {};
        headers.forEach(function (h) { row[h] = decode(tab, h, encode(tab, h, obj[h])); });
        Object.defineProperty(row, '__row', { value: 0, enumerable: false, writable: true }); // 0 = not written yet
        t.pending.push(row);
        if (t.rows) t.rows.push(row);
        if (!buffer) flush();
      },
      update: function (tab, key, patch) {
        var t = load(tab);
        var keyCol = has(t.headers, Schema.TABS[tab][0]) ? Schema.TABS[tab][0] : t.headers[0]; // by name, wherever the column stands
        var row = t.rows.filter(function (r) { return String(r[keyCol]) === String(key); })[0];
        if (!row) throw new Error('update: no row in ' + tab + ' for ' + key);
        Object.keys(patch).forEach(function (k) {
          if (!has(t.headers, k)) {
            // A column of the current schema that this Sheet does not have yet (upgrade not run): skipped, never a crash.
            if (has(Schema.TABS[tab], k)) return;
            throw new Error('update: unknown column ' + tab + '.' + k);
          }
          row[k] = decode(tab, k, encode(tab, k, patch[k]));
        });
        if (row.__row > 0 && t.dirty.indexOf(row) === -1) t.dirty.push(row); // a not-yet-written row is simply written with its new values
        if (!buffer) flush();
      },
      /** The last n rows of a tab without reading the whole tab (used for today's thumbnails). */
      tail: function (tab, n) {
        var t = entry(tab);
        if (t.rows) return t.rows.slice(-n);
        var headers = headersOf(tab), data = grid.tail ? grid.tail(tab, n) : grid.read(tab).slice(1).slice(-n);
        var out = data.map(function (r) { var o = {}; headers.forEach(function (h, c) { o[h] = decode(tab, h, r[c]); }); return o; });
        return out.concat(t.pending).slice(-n);
      },
      flush: flush,
      /** Tabs and columns of the current schema that the Sheet does not have ([] = ready). */
      schemaProblems: function () {
        var tabs = Object.keys(Schema.TABS), out = [];
        var got = grid.allHeaders ? grid.allHeaders(tabs) : null;
        tabs.forEach(function (tab) {
          var h = (got ? got[tab] : (grid.headers ? grid.headers(tab) : (grid.read(tab)[0] || []))) || [];
          h = h.map(function (x) { return String(x).replace(/^\s+|\s+$/g, ''); });
          if (!h.length) { out.push(tab); return; }
          Schema.TABS[tab].forEach(function (c) { if (!has(h, c)) out.push(tab + '.' + c); });
        });
        return out;
      },
      /** Rows left out because a hand edit damaged them, as "Tab row N". */
      damaged: function () { var out = []; Object.keys(cache).forEach(function (tab) { out = out.concat(cache[tab].damaged); }); return out; },
      /** Called as the first thing inside the server lock: whatever was read while waiting is stale. */
      reset: function () { flush(); discard(); },
      discard: discard
    };
    return db;
  }

  var api = { setup: setup, open: open, encode: encode, decode: decode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/server/core.js =====
/**
 * Server core: login + phone binding, leave requests (preview, submit, decide, cancel).
 * Pure logic over a small storage interface, so the same code runs in Node tests
 * (memory store) and in Apps Script (Sheet store). The SERVER is the only source of truth:
 * every rule is enforced here, never trusted from the phone.
 *
 * ctx = { db, now (epoch ms, server time), env: { sha256(str), randomId(), withLock(fn) } }
 * db  = { rows(tab) -> array of objects, insert(tab, obj), update(tab, id, patch) }
 */
(function (root) {
  'use strict';
  var req = (typeof require !== 'undefined') ? require : null;
  var Cal = req ? req('../rules/calendar.js') : root.GJCalendar;
  var Clash = req ? req('../rules/clash.js') : root.GJClash;
  var Leave = req ? req('../rules/leave.js') : root.GJLeave;
  var Minutes = req ? req('../rules/minutes.js') : root.GJMinutes;

  var IST_OFFSET_MS = 5.5 * 3600000;
  var PIN_MAX_TRIES = 5;
  var PIN_LOCK_MS = 15 * 60000;       // first lock; each further lock in a row is 4 times longer, up to a day
  var PIN_LOCK_MAX_MS = 24 * 3600000;
  var MAX_PENDING_PHONES = 3;
  var HALF_DAY_MINUTES = 270;         // owner: a half day is any 4 h 30 min
  var REASONS = ['Sick', 'Family function', 'Family emergency', 'Personal work', 'Travel', 'Exam', 'Other'];
  var OPEN = { 'Pending with Aakash': 1, 'Special – waiting': 1, 'Pending with Varun': 1 };
  var GRANTED = { 'Approved': 1, 'Recorded': 1 };
  var ABSENT = 'Absent – unannounced';

  var RULE_LABELS = { 'not-informed-over-30': 'Not informed, more than 30 min', 'not-informed-beyond-passes': 'Not informed, after the 3 passes',
    'extra-2-hours-beyond-bank': 'Extra 2 hours beyond the bank', 'unannounced-leave': 'Unannounced leave', 'emergency-beyond-2': 'Emergency leave beyond 2 in the month',
    'leave-in-restricted-period': 'Leave in a restricted period', 'absent-no-request': 'Absent with no request',
    'points:5': 'GJ Points: 5 points this month', 'points:10': 'GJ Points: 10 points this month', 'points:15': 'GJ Points: 15 points this month' };
  function ruleLabel(rule) { return RULE_LABELS[rule] || String(rule).replace('manual:', 'Recorded by Aakash: '); }
  function fail(code, message) { var e = new Error(message); e.code = code; throw e; }
  /** A refusal whose side effects must still be saved (a wrong PIN is counted). */
  function failKeep(code, message) { var e = new Error(message); e.code = code; e.keep = true; throw e; }
  /** Months that Aakash and Varun have locked. Nothing dated in a locked month is changed in place any more. */
  function lockedMonths(ctx) {
    var out = {};
    ctx.db.rows('MonthSheet').forEach(function (m) { if (m.personId !== 'lock-ack' && m.personId !== 'correction') out[m.month] = true; });
    return out;
  }
  function assertOpen(ctx, dates) {
    var locked = lockedMonths(ctx);
    [].concat(dates || []).forEach(function (d) {
      if (d && locked[Cal.monthKey(String(d))]) fail('BLOCKED', 'This month is locked. Add a correction in the month report instead.');
    });
  }
  /** The moment a record is really made (an entry Aakash back-dates still starts its 24-hour dispute window now). */
  function stamp(ctx) { return ctx.stampNow || ctx.now; }
  /**
   * The history of a request, with new entries added. It never grows without limit: beyond 40 entries
   * the first one, a note and the latest 30 are kept (every step is in the Audit tab as well), so no
   * amount of editing can make a request too big to decide, cancel or lock.
   */
  function addHistory(list, add) {
    var out = (Array.isArray(list) ? list : []).concat(add);
    if (out.length <= 40) return out;
    var tail = out.slice(-30), dropped = out.length - 31 + (out[1] && out[1].dropped ? out[1].dropped - 1 : 0);
    return [out[0], { action: 'older entries are in the Audit tab', dropped: dropped }].concat(tail);
  }
  var MAX_EDITS = 10;
  function hhmmToMin(t) { var a = t.split(':'); return +a[0] * 60 + +a[1]; }
  /**
   * The duty hours of one person on one date. Owner, 22 Nov 2026: on Sundays everybody works 12:00 to 17:00
   * (Settings sundayDutyStart / sundayDutyEnd); on other days the person's own hours as they were on that date.
   */
  var SUNDAY_DEFAULT = { start: '12:00', end: '17:00' };
  function dutyOn(ctx, person, date) {
    if (Cal.isDate(date) && Cal.weekday(date) === 0) {
      var s = settingValue(ctx, 'sundayDutyStart'), e = settingValue(ctx, 'sundayDutyEnd');
      return { start: Cal.isTime(s) ? s : SUNDAY_DEFAULT.start, end: Cal.isTime(e) ? e : SUNDAY_DEFAULT.end };
    }
    var then = Cal.isDate(date) ? Cal.asOn(person, date) : person;
    return { start: Cal.isTime(then.dutyStart) ? then.dutyStart : person.dutyStart, end: Cal.isTime(then.dutyEnd) ? then.dutyEnd : person.dutyEnd };
  }
  function settingValue(ctx, key) { var s = ctx.db.rows('Settings').filter(function (x) { return x.key === key; })[0]; return s ? s.value : ''; }
  /** Shop-closed days (Settings). A leave on a closed day uses no quota. */
  function closedSet(ctx) {
    var out = {};
    try { var list = JSON.parse(settingValue(ctx, 'closedDays') || '[]'); if (Array.isArray(list)) list.forEach(function (d) { if (typeof d === 'string') out[d] = true; }); } catch (e) { /* bad setting = no closed days */ }
    return out;
  }
  /** Days on which the total away time is over 2 hours: a half day, or a full day over 4 h 30 min. */
  function autoDays(ctx, personId) {
    var sum = {};
    ctx.db.rows('DayMinutes').forEach(function (m) { if (m.personId === personId) sum[m.date] = (sum[m.date] || 0) + m.minutes; });
    var shut = closedSet(ctx);
    return Object.keys(sum).sort().filter(function (d) { return !shut[d] && sum[d] > Minutes.DEFAULTS.halfDayAfterMinutes; })
      .map(function (d) { return { date: d, minutes: sum[d], amount: sum[d] > HALF_DAY_MINUTES ? 1 : 0.5 }; });
  }
  function find(ctx, tab, id) { return ctx.db.rows(tab).filter(function (r) { return r.id === id; })[0]; }
  function audit(ctx, actor, action, ref, detail) {
    ctx.db.insert('Audit', { id: ctx.env.randomId(), at: ctx.now, actor: actor, action: action, ref: ref || '', detail: detail || {} });
  }
  // Owner 17 Dec 2026 ("one summary, cut the junk alerts"): for Aakash and Varun these come only in the daily
  // summary (in the app and one e-mail), not one alert each. Staff still get their own.
  var BOSS_SUMMARY_ONLY = { violation: 1, absent: 1, withdrawn: 1, clash: 1, checkout: 1 };
  function notify(ctx, to, kind, title, body, ref) {
    if (BOSS_SUMMARY_ONLY[kind]) {
      var who = ctx.db.rows('People').filter(function (p) { return p.id === to; })[0];
      if (who && (who.role === 'owner' || who.role === 'manager')) return;
    }
    ctx.db.insert('Notifications', { id: ctx.env.randomId(), to: to, kind: kind, title: title, body: body, ref: ref || '', createdAt: ctx.now, readAt: '', emailedAt: '' });
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** "25 Nov" or "7 Dec – 10 Dec (4 days)" for alerts and e-mails. */
  function niceDates(dates) {
    var one = function (d) { return (+d.slice(8)) + ' ' + MONTHS[+d.slice(5, 7) - 1]; };
    if (!dates || !dates.length) return '';
    return dates.length === 1 ? one(dates[0]) : one(dates[0]) + ' \u2013 ' + one(dates[dates.length - 1]) + ' (' + dates.length + ' days)';
  }
  /** The people who must hear about something waiting for Aakash: Aakash, plus Varun when Aakash is on leave today or there is no manager. */
  function deciders(ctx) {
    var day = today(ctx);
    var managers = byRole(ctx, 'manager'), here = managers.filter(function (m) {
      return !ctx.db.rows('LeaveRequests').some(function (r) { return r.personId === m.id && GRANTED[r.status] && r.dates.indexOf(day) !== -1; });
    });
    return here.length === managers.length && managers.length ? managers : managers.concat(byRole(ctx, 'owner'));
  }
  function byRole(ctx, role) { return ctx.db.rows('People').filter(function (p) { return p.role === role && p.active !== false; }); }
  function toMs(date, hhmm) {
    var d = date.split('-'), t = hhmm.split(':');
    return Date.UTC(+d[0], +d[1] - 1, +d[2], +t[0], +t[1]) - IST_OFFSET_MS;
  }
  function today(ctx) { return new Date(ctx.now + IST_OFFSET_MS).toISOString().slice(0, 10); }

  // ---------- Login and phone binding (handoff 3.9) ----------

  /** Owner sets or resets a PIN. Returns the PIN once; only its salted hash is stored. */
  function setPin(ctx, actor, personId, pin) {
    return ctx.env.withLock(function () { return setPinLocked(ctx, actor, personId, pin); });
  }
  function setPinLocked(ctx, actor, personId, pin) {
    if (actor.role !== 'owner') fail('FORBIDDEN', 'Only the owner can set a PIN.');
    if (!find(ctx, 'People', personId)) fail('NOT_FOUND', 'Choose a person.');
    if (typeof pin !== 'string' || !/^\d{4,6}$/.test(pin)) fail('BAD_PIN', 'PIN must be 4 to 6 digits.');
    var salt = ctx.env.randomId();
    ctx.db.update('People', personId, { pinSalt: salt, pinHash: ctx.env.sha256(salt + ':' + pin), pinTries: 0, pinLockedUntil: 0, pinLockLevel: 0 }); // a reset by the owner also clears what a stranger's guesses had built up
    audit(ctx, actor.id, 'pin.set', personId);
    return { ok: true };
  }

  /**
   * Login from a phone. First login on a phone creates a device request that only the
   * owner can approve. The device token is returned once; the server keeps only its hash.
   */
  function login(ctx, personId, pin, deviceToken, deviceLabel) {
    return ctx.env.withLock(function () { return loginLocked(ctx, personId, pin, deviceToken, deviceLabel); });
  }
  function loginLocked(ctx, personId, pin, deviceToken, deviceLabel) {
    var p = typeof personId === 'string' && typeof pin === 'string' ? find(ctx, 'People', personId) : null;
    if (!p || p.active === false) fail('LOGIN', 'Wrong name or PIN.');
    if (deviceToken !== undefined && deviceToken !== null && typeof deviceToken !== 'string') deviceToken = '';
    var known = null;
    if (deviceToken) {
      var hash = ctx.env.sha256(String(deviceToken));
      known = ctx.db.rows('Devices').filter(function (d) { return d.personId === personId && d.tokenHash === hash; })[0] || null;
    }
    // The person's own approved phone has its own counter, so a stranger hammering the public
    // sign-in screen cannot lock a staff member out of the phone they already use.
    var own = known && known.status === 'approved';
    var lockedUntil = own ? known.pinLockedUntil : p.pinLockedUntil;
    if (lockedUntil && ctx.now < lockedUntil) fail('LOCKED', 'Too many wrong PINs. Try again later, or ask the owner to reset your PIN.');
    if (!p.pinHash || ctx.env.sha256(p.pinSalt + ':' + pin) !== p.pinHash) {
      var tries = ((own ? known.pinTries : p.pinTries) || 0) + 1;
      var patch = { pinTries: tries };
      if (tries >= PIN_MAX_TRIES) {
        var level = ((own ? known.pinLockLevel : p.pinLockLevel) || 0) + 1;
        patch.pinTries = 0; patch.pinLockedUntil = ctx.now + Math.min(PIN_LOCK_MAX_MS, PIN_LOCK_MS * Math.pow(4, level - 1));
        patch.pinLockLevel = level;
      }
      if (own) ctx.db.update('Devices', known.id, patch); else ctx.db.update('People', personId, patch);
      audit(ctx, personId, 'login.wrong-pin', personId);
      failKeep('LOGIN', 'Wrong name or PIN.');
    }
    // A right PIN clears only the counter it was checked against: signing in on the approved phone
    // does not lift a lock that guesses from elsewhere have earned.
    if (own) { if (known.pinTries || known.pinLockedUntil || known.pinLockLevel || known.signedOut) ctx.db.update('Devices', known.id, { pinTries: 0, pinLockedUntil: 0, pinLockLevel: 0, signedOut: false }); }
    else if (p.pinTries || p.pinLockedUntil || p.pinLockLevel) ctx.db.update('People', personId, { pinTries: 0, pinLockedUntil: 0, pinLockLevel: 0 });

    // A phone that was rejected or removed may ask again (a new request, a new token); it never comes back by itself.
    if (known && (known.status === 'approved' || known.status === 'pending')) return { ok: known.status === 'approved', deviceStatus: known.status, deviceId: known.id };
    var label = String(deviceLabel || '').slice(0, 120);
    var everyPhone = ctx.db.rows('Devices');
    // The owner's first sign-in (accepted by itself) repeated from the same phone within 15 minutes: the reply was lost,
    // nobody else could approve it. The same phone row gets a new token; the owner is told.
    var boot = everyPhone.filter(function (d) { return d.personId === personId && d.status === 'approved' && d.decidedBy === 'bootstrap' && !d.signedOut && d.label === label && ctx.now - d.requestedAt < 15 * 60000; })[0];
    if (p.role === 'owner' && boot) { everyPhone = [boot];
      var retry = ctx.env.randomId() + ctx.env.randomId();
      ctx.db.update('Devices', everyPhone[0].id, { tokenHash: ctx.env.sha256(retry) });
      audit(ctx, personId, 'device.first-sign-in-repeated', everyPhone[0].id);
      notify(ctx, personId, 'device', 'First sign-in repeated', 'Your first sign-in was repeated from a phone with the same name. If this was not you, change your PIN.', everyPhone[0].id);
      return { ok: true, deviceStatus: 'approved', deviceId: everyPhone[0].id, deviceToken: retry };
    }
    var same = ctx.db.rows('Devices').filter(function (d) { return d.personId === personId && d.status === 'pending' && d.label === label; })[0];
    if (same) {
      var again = ctx.env.randomId() + ctx.env.randomId();
      // Kept as one request, but never silently: the card says it was asked again, the approvers are told, Audit has a row.
      var first = same.decidedBy !== 'asked-again'; // told once per request, however often the sign-in is repeated
      ctx.db.update('Devices', same.id, { tokenHash: ctx.env.sha256(again), decidedAt: ctx.now, decidedBy: 'asked-again' });
      if (first) audit(ctx, personId, 'device.asked-again', same.id, { label: label });
      if (first) (p.role === 'owner' ? byRole(ctx, 'manager') : byRole(ctx, 'owner')).forEach(function (o) {
        notify(ctx, o.id, 'device', 'Phone request repeated: ' + p.name, 'The sign-in was repeated; the request now belongs to the phone that asked last. Approve only after ' + p.name + ' confirms it is the phone in hand.', same.id);
      });
      return { ok: false, deviceStatus: 'pending', deviceId: same.id, deviceToken: again };
    }
    var waiting = ctx.db.rows('Devices').filter(function (d) { return d.personId === personId && d.status === 'pending'; }).length;
    if (waiting >= MAX_PENDING_PHONES) fail('BLOCKED', 'Phone requests for this account are already waiting. Ask the owner to approve or reject them.');
    var token = ctx.env.randomId() + ctx.env.randomId();
    var dev = { id: ctx.env.randomId(), personId: personId, tokenHash: ctx.env.sha256(token), label: String(deviceLabel || '').slice(0, 120),
      status: 'pending', requestedAt: ctx.now, decidedAt: '', decidedBy: '', pinTries: 0, pinLockedUntil: 0, pinLockLevel: 0, signedOut: false };
    // The owner's very first phone is approved automatically (otherwise nobody could approve anything).
    var anyOwnerDevice = ctx.db.rows('Devices').some(function (d) { var o = find(ctx, 'People', d.personId); return o && o.role === 'owner' && d.status === 'approved'; });
    if (p.role === 'owner' && !anyOwnerDevice) { dev.status = 'approved'; dev.decidedAt = ctx.now; dev.decidedBy = 'bootstrap'; }
    ctx.db.insert('Devices', dev);
    audit(ctx, personId, 'device.request', dev.id, { label: dev.label, status: dev.status });
    if (dev.status === 'pending' && !waiting) byRole(ctx, 'owner').forEach(function (o) {
      notify(ctx, o.id, 'device', 'New phone request', p.name + ' wants to sign in on a new phone.', dev.id);
    });
    return { ok: dev.status === 'approved', deviceStatus: dev.status, deviceId: dev.id, deviceToken: token };
  }

  function decideDevice(ctx, actor, deviceId, approve) {
    return ctx.env.withLock(function () { return decideDeviceLocked(ctx, actor, deviceId, approve); });
  }
  function decideDeviceLocked(ctx, actor, deviceId, approve) {
    var dev = find(ctx, 'Devices', deviceId);
    var devOwner = dev && find(ctx, 'People', dev.personId);
    // The owner's own new phone (lost phone, cleared browser) is approved by the manager: the owner is signed in nowhere and cannot do it himself.
    var ownerRecovery = actor.role === 'manager' && approve && dev && dev.status === 'pending' && devOwner && devOwner.role === 'owner';
    if (actor.role !== 'owner' && !ownerRecovery) fail('FORBIDDEN', 'Only the owner can approve a phone.');
    if (dev && dev.status === 'approved' && !approve) {
      // Lost or stolen phone: the owner switches it off. It can never be used again.
      var owner = find(ctx, 'People', dev.personId);
      var otherOwnerPhones = ctx.db.rows('Devices').filter(function (d) { var o = find(ctx, 'People', d.personId); return d.id !== dev.id && d.status === 'approved' && o && o.role === 'owner' && o.active !== false; }).length;
      if (owner && owner.role === 'owner' && !otherOwnerPhones) fail('BLOCKED', 'This is the only approved owner phone. Approve another owner phone first.');
      ctx.db.update('Devices', deviceId, { status: 'revoked', decidedAt: ctx.now, decidedBy: actor.id });
      audit(ctx, actor.id, 'device.revoke', deviceId);
      notify(ctx, dev.personId, 'device', 'Phone removed', 'This phone can no longer use the app. Ask the owner.', deviceId);
      return { ok: true, status: 'revoked' };
    }
    if (!dev || dev.status !== 'pending') fail('NOT_FOUND', 'No such pending phone request.');
    if (approve) {
      // One phone per person: approving a new phone revokes the old one.
      ctx.db.rows('Devices').forEach(function (d) {
        if (d.personId === dev.personId && d.status === 'approved') ctx.db.update('Devices', d.id, { status: 'revoked', decidedAt: ctx.now, decidedBy: actor.id });
      });
    }
    ctx.db.update('Devices', deviceId, { status: approve ? 'approved' : 'rejected', decidedAt: ctx.now, decidedBy: actor.id });
    audit(ctx, actor.id, approve ? 'device.approve' : 'device.reject', deviceId);
    if (ownerRecovery) byRole(ctx, 'owner').forEach(function (o) { notify(ctx, o.id, 'device', 'Owner phone approved by ' + actor.name, 'A new phone was approved for ' + devOwner.name + '. If this was not you, remove it under Phones and change your PIN.', deviceId); });
    notify(ctx, dev.personId, 'device', approve ? 'Phone approved' : 'Phone not approved', approve ? 'You can now use the app on this phone.' : 'Ask the owner.', deviceId);
    return { ok: true };
  }

  /** "Sign out": from now on this phone's token is refused until the PIN is entered on it again. */
  function signOut(ctx, actor) {
    return ctx.env.withLock(function () {
      ctx.db.update('Devices', actor.deviceId, { signedOut: true });
      audit(ctx, actor.id, 'signout', actor.deviceId);
      return { ok: true };
    });
  }

  /** Every API call: who is this? Only an approved phone bound to that person passes. */
  function authenticate(ctx, personId, deviceToken) {
    var p = find(ctx, 'People', personId);
    if (typeof personId !== 'string' || typeof deviceToken !== 'string' || !deviceToken) fail('AUTH', 'Please sign in again.');
    if (!p || p.active === false) fail('AUTH', 'Please sign in again.');
    var hash = ctx.env.sha256(deviceToken);
    var dev = ctx.db.rows('Devices').filter(function (d) { return d.personId === personId && d.tokenHash === hash && d.status === 'approved'; })[0];
    if (!dev) fail('AUTH', 'This phone is not approved for this account.');
    if (dev.signedOut) fail('AUTH', 'Please sign in again.'); // after Sign out the token alone opens nothing: the PIN is needed
    return { id: p.id, name: p.name, role: p.role, deviceId: dev.id };
  }

  // ---------- Leave ----------

  function peopleMap(ctx) {
    var m = {};
    ctx.db.rows('People').forEach(function (p) { if (p.active !== false) m[p.name] = p; });
    return m;
  }
  function rules(ctx) {
    var all = ctx.db.rows('Rules'), list = function (v) { return Array.isArray(v) ? v : null; };
    var good = all.filter(function (x) { return x && Array.isArray(x.members) && x.members.length >= 2; })
      .map(function (x) { return Object.assign({}, x, { emergencyIfAllPresent: list(x.emergencyIfAllPresent), rosterSundayException: list(x.rosterSundayException) }); });
    return all.length ? good : Clash.DEFAULT_RULES;
  }
  /**
   * Owner 30 Nov 2026: the "nobody may be away" time windows (meeting etc.) that hold for this person on this date.
   * Returns [{ from: minutes, to: minutes, text: "15:00-16:00 (Meeting)" }].
   */
  function awayWindows(ctx, person, date) {
    return restrictions(ctx).filter(function (r) {
      if (r.on === false || date < r.from || date > r.to || Leave.timeMin(r.fromTime) === '' || Leave.timeMin(r.toTime) === '') return false;
      return r.appliesTo ? r.appliesTo.indexOf(person.name) !== -1 : !person.noClash;
    }).map(function (r) { return { from: Leave.timeMin(r.fromTime), to: Leave.timeMin(r.toTime), text: r.fromTime + '\u2013' + r.toTime + ' (' + r.note + ')' }; });
  }
  /** Fails when being away from fromMin to toMin (minutes of the day) touches such a window. */
  function assertNotInWindow(ctx, person, date, fromMin, toMin) {
    var hit = awayWindows(ctx, person, date).filter(function (w) { return fromMin < w.to && toMin > w.from; })[0];
    if (hit) fail('BLOCKED', 'Not allowed: nobody may be away ' + hit.text + '. Only Varun can make an exception.');
  }

  function restrictions(ctx) {
    return ctx.db.rows('Restrictions').filter(function (x) { return x && Cal.isDate(x.from) && Cal.isDate(x.to); })
      .map(function (x) { return Array.isArray(x.appliesTo) || x.appliesTo === null || x.appliesTo === undefined || x.appliesTo === '' ? x : Object.assign({}, x, { appliesTo: null }); });
  }

  /** Approved away entries of everyone except one request (by id). */
  function approvedAway(ctx, exceptId) {
    var names = {}; ctx.db.rows('People').forEach(function (p) { names[p.id] = p.name; });
    var out = [];
    ctx.db.rows('LeaveRequests').forEach(function (r) {
      if (r.id === exceptId) return;
      if (r.status !== 'Approved' && r.status !== 'Recorded') return;
      r.dates.forEach(function (d) { out.push({ person: names[r.personId], date: d, kind: r.kind, extreme: !!r.extremeEmergency }); });
    });
    var shutDays = closedSet(ctx);
    ctx.db.rows('DayMinutes').forEach(function (m) { if (m.minutes > 0 && !shutDays[m.date]) out.push({ person: names[m.personId], date: m.date, kind: m.kind }); }); // a row set to 0 (taken back, shop closed) is not time away
    // Planned late/early and approved outings also make a person "away" that day.
    ctx.db.rows('ShortRequests').forEach(function (q) {
      if (q.status === 'Approved' && q.id !== exceptId) out.push({ person: names[q.personId], date: q.date, kind: q.kind });
    });
    ctx.db.rows('Outings').forEach(function (o) {
      if (o.id !== exceptId && (o.status === 'Approved' || o.status === 'Back' || o.status === 'Confirmed')) out.push({ person: names[o.personId], date: o.date, kind: 'out' });
    });
    return out;
  }

  function liveLeaves(ctx, personId, exceptId) {
    return ctx.db.rows('LeaveRequests').filter(function (r) {
      return r.personId === personId && r.id !== exceptId && (GRANTED[r.status] || OPEN[r.status] || r.status === ABSENT);
    });
  }

  function violationsInMonth(ctx, personId, monthKey) {
    return ctx.db.rows('Violations').filter(function (v) {
      return v.personId === personId && Cal.monthKey(v.date) === monthKey && v.disputeState !== 'removed';
    }).length;
  }

  /**
   * Evaluate a request against every rule. Used for the live preview and again on submit,
   * on edit and at approval time. Never writes.
   */
  function evaluate(ctx, person, input, exceptId, opts) {
    var problems = [];
    var dates = (Array.isArray(input.dates) ? input.dates : []).filter(function (d) { return typeof d === 'string'; }).sort();
    if (!dates.length || !Array.isArray(input.dates) || dates.length !== input.dates.length) problems.push('Pick exact dates.');
    dates.forEach(function (d, i) {
      if (!Cal.isDate(d)) problems.push('Invalid date.');
      if (i && Cal.addDays(dates[i - 1], 1) !== d) problems.push('Dates in one request must be consecutive.');
    });
    if (input.kind !== 'full' && input.kind !== 'half') problems.push('Choose full day or half day.');
    if (input.kind === 'half' && (dates.length !== 1 || !Cal.isTime(input.halfStart))) problems.push('A half day is one date with a start time.');
    else if (input.kind === 'half' && (hhmmToMin(input.halfStart) < hhmmToMin(dutyOn(ctx, person, input.dates[0]).start) || hhmmToMin(input.halfStart) + HALF_DAY_MINUTES > hhmmToMin(dutyOn(ctx, person, input.dates[0]).end)))
      problems.push('The half day (4 h 30 min) must be inside your duty hours.');
    if (REASONS.indexOf(input.reasonCode) === -1) problems.push('Choose a reason.');
    if (typeof input.reasonText !== 'string' || !input.reasonText.trim()) problems.push('Write the reason.');
    if (problems.length) return { decision: 'blocked', reasons: problems, valid: false };

    var lockedSet = lockedMonths(ctx);
    var hadDays = (opts && opts.had) || [];
    if (dates.some(function (d) { return lockedSet[Cal.monthKey(d)] && hadDays.indexOf(d) === -1; })) return { decision: 'blocked', reasons: ['This month is locked.'], valid: false };

    var others = liveLeaves(ctx, person.id, exceptId);
    var overlap = others.some(function (r) { return r.dates.some(function (d) { return dates.indexOf(d) !== -1; }); });
    if (overlap) return { decision: 'blocked', reasons: ['You already have a request on one of these dates. Edit or cancel it first.'], valid: false };

    // Notice runs from the SERVER time of sending to the person's duty start on the first leave day
    // (handoff 3.4), also for a half day. Nothing the phone sends can change that time; only an
    // entry by Aakash or Varun may carry the time of the phone call it records (opts.at).
    // The first LEAVE day: the person's own roster Sunday or a shop-closed day at the front of the request is not it.
    var shut = closedSet(ctx);
    var firstDay = dates.filter(function (d) { return !Cal.isRosterOff(person, d) && !shut[d]; })[0] || dates[0];
    var dutyStartAt = toMs(firstDay, dutyOn(ctx, person, firstDay).start);
    var submittedAt = (opts && opts.at) || ctx.now;
    var noticeHours = (dutyStartAt - submittedAt) / 3600000;
    var type = Leave.noticeType(submittedAt, dutyStartAt, null, firstDay);
    var nRule = Leave.noticeRule(firstDay);
    // Owner 24 Nov 2026: an exception Aakash or Varun marked on the request (original proof seen / accident) changes its type.
    var exc = opts && opts.exception;
    if (exc === 'accident') type = 'Exception';
    else if (exc === 'proof' && type === 'Unannounced') type = 'Emergency';
    var proofWindow = type === 'Unannounced' && nRule.proofNoticeHours > 0 && noticeHours >= nRule.proofNoticeHours;

    var people = peopleMap(ctx);
    var clash = Clash.checkRequest({ person: person.name, dates: dates, extremeEmergency: !!input.extremeEmergency }, people, approvedAway(ctx, exceptId), rules(ctx));
    var restr = Leave.checkRestrictions(person.name, person, dates, restrictions(ctx), { kind: input.kind, halfStart: input.halfStart });

    var approvedDates = [];
    others.forEach(function (r) { if (r.kind === 'full') approvedDates = approvedDates.concat(r.dates); });
    var run = input.kind === 'full' ? Leave.runLength(person, dates, approvedDates) : 1;

    // Emergency number in the month of the first day.
    var month = Cal.monthKey(dates[0]);
    var closed = closedSet(ctx);
    var emergencyNo = 0;
    if (type === 'Emergency') {
      emergencyNo = 1 + others.filter(function (r) { return isEmergency(r, closed) && Cal.monthKey(r.dates[0]) === month; }).length;
    }
    var penaltyEmergency = emergencyNo > 0 && Leave.isPenaltyEmergency(emergencyNo);

    // Quota after this request, for EVERY month the request touches (a leave across a month end
    // is checked against both months). Counted: leaves, auto absences, automatic half days.
    var amount = input.kind === 'half' ? 0.5 : 1;
    var days = [];
    others.forEach(function (r) { r.dates.forEach(function (d) { if (!closed[d]) days.push({ date: d, amount: r.kind === 'half' ? 0.5 : 1, penaltyEmergency: !!r.penaltyEmergency && !!GRANTED[r.status] }); }); });
    autoDays(ctx, person.id).forEach(function (a) { days.push({ date: a.date, amount: a.amount }); });
    dates.forEach(function (d) { if (!closed[d]) days.push({ date: d, amount: amount, penaltyEmergency: penaltyEmergency }); });
    var quota = Leave.monthQuota(person, month, days), worst = quota;
    dates.forEach(function (d) {
      var q = Leave.monthQuota(person, Cal.monthKey(d), days);
      if (q.total > worst.total) worst = q;
    });
    var leaveDays = dates.filter(function (d) { return !closed[d] && !Cal.isRosterOff(person, d); }).length;

    var routed = Leave.route({
      // "Always Aakash" (Anita): needs approval but no clash rule applies. Decided by the flags, never by how the group name is spelled.
      person: { noApproval: person.noApproval, isManager: person.role === 'manager', alwaysAakash: !!person.noClash && !person.noApproval },
      days: leaveDays, run: run, noticeHours: noticeHours, type: type, restrictionViolation: restr.violations > 0,
      clash: clash, restricted: restr.blocked, quotaAfter: worst.total,
      violationsThisMonth: violationsInMonth(ctx, person.id, Cal.monthKey(today(ctx)))
    });
    if (restr.blocked) routed.reasons = restr.hits.map(function (h) { return h.message; });

    var warnings = [];
    if (type === 'Unannounced') warnings.push('Less than ' + nRule.emergencyNoticeHours + ' hours notice: this is an unannounced leave and counts as 1 violation.');
    if (proofWindow) warnings.push('Ill, or a sudden family problem? Give the ORIGINAL proof (doctor\u2019s report or prescription) to Aakash. When he marks it, this counts as an emergency leave and the violation is removed.');
    if (penaltyEmergency) warnings.push('This is emergency no. ' + emergencyNo + ' this month: 1 violation, and it is not a free leave.');
    if (restr.violations) warnings.push(restr.hits[0].message);
    if (worst.daysAboveQuota > 0 && !person.noQuota) warnings.push('Above the 5 free leaves ' + (worst === quota ? 'this month' : 'in the second month') + ' by ' + worst.daysAboveQuota + '.');
    if (input.kind === 'half' && hhmmToMin(input.halfStart) > hhmmToMin(dutyOn(ctx, person, input.dates[0]).start) && hhmmToMin(input.halfStart) + HALF_DAY_MINUTES < hhmmToMin(dutyOn(ctx, person, input.dates[0]).end))
      warnings.push('This half day is in the middle of your shift. Do not check out when you leave: come back after it and check out at the end of duty. If you check out when it starts, the time after it counts as leaving early.');
    if (clash.ok) {
      // A request that is still waiting blocks no one, but the applicant is told: the first one approved holds the slot.
      var names = {}; ctx.db.rows('People').forEach(function (x) { names[x.id] = x.name; });
      var waiting = [];
      ctx.db.rows('LeaveRequests').forEach(function (r) {
        if (OPEN[r.status] && r.id !== exceptId && r.personId !== person.id) r.dates.forEach(function (d) { waiting.push({ person: names[r.personId], date: d, kind: r.kind }); });
      });
      if (waiting.length) {
        var maybe = Clash.checkRequest({ person: person.name, dates: dates, extremeEmergency: !!input.extremeEmergency }, people, approvedAway(ctx, exceptId).concat(waiting), rules(ctx));
        if (!maybe.ok) warnings.push('Possible clash: ' + maybe.blocks.map(function (b) { return (b.who || []).join(' and '); }).filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join(', ') +
          ' has a request waiting for the same day. The first one approved holds the slot.');
      }
    }
    if (clash.extremeEmergencyPossible) warnings.push('Only possible as an extreme emergency, with Aakash’s approval.');

    return {
      valid: true, decision: routed.decision, reasons: routed.reasons, warnings: warnings,
      dates: dates, type: type, noticeHours: Math.round(noticeHours * 10) / 10, run: run, submittedAt: submittedAt,
      emergencyNo: emergencyNo, penaltyEmergency: penaltyEmergency, restrictionViolation: restr.violations > 0, proofWindow: proofWindow,
      quota: person.noQuota ? null : { total: worst.total, left: worst.left, daysAboveQuota: worst.daysAboveQuota }
    };
  }

  function previewLeave(ctx, actor, input) {
    var me = find(ctx, 'People', actor.id);
    return requestLimit(ctx, me, actor, evaluate(ctx, me, input, input.editId), input.editId);
  }

  function addViolation(ctx, personId, date, rule, ref) {
    var who = find(ctx, 'People', personId);
    if (who && Cal.asOn(who, date).noApproval) return; // records only (intern) on that day: never a violation
    ctx.db.insert('Violations', { id: ctx.env.randomId(), personId: personId, date: date, rule: rule, source: 'auto', proof: ref,
      note: '', createdBy: 'system', createdAt: stamp(ctx), disputeState: '', disputeAt: '', disputeText: '', disputeDecidedBy: '', disputeDecidedAt: '' });
    byRole(ctx, 'owner').concat(byRole(ctx, 'manager')).forEach(function (m) { notify(ctx, m.id, 'violation', 'Violation recorded', (who ? who.name + ': ' : '') + ruleLabel(rule), ref); });
    notify(ctx, personId, 'violation', 'Violation recorded', ruleLabel(rule) + '. You can dispute it within 24 hours.', ref);
  }

  /** An emergency leave that counts: granted, and not only on days the shop was closed. */
  function isEmergency(r, closed) { return r.type === 'Emergency' && r.dates.some(function (d) { return !closed[d]; }); }
  /**
   * The granted emergencies of one person in one month, numbered in the order they were granted.
   * The 3rd and later carry the penalty (violation + day cut). Called whenever one is granted,
   * cancelled, shortened or falls on a day that became a closed day: the others are numbered again.
   */
  function renumberEmergencies(ctx, personId, month) {
    var closed = closedSet(ctx), who = find(ctx, 'People', personId), n = 0;
    ctx.db.rows('LeaveRequests').filter(function (x) { return x.personId === personId && x.type === 'Emergency' && Cal.monthKey(x.dates[0]) === month; })
      .sort(function (a, b) { return (a.decidedAt || 0) - (b.decidedAt || 0); })
      .forEach(function (x) {
        var counts = GRANTED[x.status] && isEmergency(x, closed);
        var no = counts ? ++n : 0, pen = counts && Leave.isPenaltyEmergency(no);
        if (GRANTED[x.status] && (no !== x.emergencyNo || pen !== !!x.penaltyEmergency)) ctx.db.update('LeaveRequests', x.id, { emergencyNo: no, penaltyEmergency: pen });
      });
  }

  function plainNote(note) { return String(note || '').replace(/( \| )?(No longer applies|Applies again|Recalculated after a correction|Applies again after a correction)/g, ''); }
  function removedByVarun(v) { return v.disputeState === 'removed' && /Dispute removed:|Removed by Varun:/.test(v.note || ''); }
  /** A violation that no longer applies is marked removed (never deleted); the person and the owner are told. */
  function withdrawRow(ctx, v, why) {
    var note = plainNote(v.note);
    ctx.db.update('Violations', v.id, { disputeState: 'removed', note: (note ? note + ' | ' : '') + 'No longer applies' });
    toldWithdrawn(ctx, v, why);
  }
  /** It applies again: back as it was (upheld stays upheld, a dispute that was waiting waits again). Never when Varun removed it. */
  function reviveRow(ctx, v) {
    if (removedByVarun(v)) return false;
    var note = plainNote(v.note);
    var state = /Dispute upheld:/.test(note) ? 'upheld' : (v.disputeText && !v.disputeDecidedBy ? 'open' : '');
    ctx.db.update('Violations', v.id, { disputeState: state, note: (note ? note + ' | ' : '') + 'Applies again' });
    notify(ctx, v.personId, 'violation', 'Violation applies again', ruleLabel(v.rule) + ' (' + niceDates([v.date]) + '). The change that had withdrawn it was undone.', v.id);
    return true;
  }
  /** Leave requests the person sent on the IST day of `at` (their own sends; edits are not new requests). */
  function sentOnDay(ctx, personId, at, exceptId, before) {
    var d0 = toMs(new Date(at + IST_OFFSET_MS).toISOString().slice(0, 10), '00:00');
    return ctx.db.rows('LeaveRequests').filter(function (x) {
      var h = (x.history || [])[0];
      return x.id !== exceptId && x.personId === personId && x.route !== 'system' && h && h.action === 'submitted' && h.by === personId && h.at >= d0 && h.at < d0 + 86400000 && (!before || h.at < at);
    }).length;
  }
  /**
   * Owner, 20 Nov 2026: from the 4th request a person sends in one day, it always goes for approval and everyone sees a
   * red warning; from the 6th it goes to Varun directly. Nothing is refused for this reason.
   */
  function requestLimit(ctx, person, actor, ev, exceptId) {
    if (!ev || ev.decision === 'blocked' || actor.id !== person.id || person.role !== 'staff') return ev;
    // An edited request keeps its place in the count of the day it was first sent.
    var orig = exceptId ? find(ctx, 'LeaveRequests', exceptId) : null, h0 = orig && (orig.history || [])[0];
    if (orig && !(h0 && h0.action === 'submitted' && h0.by === person.id)) return ev; // entered by Aakash: not counted
    var at = h0 ? h0.at : ctx.now;
    // A new request counts every other send of the day (two sends in flight at once must count each other); an edit counts those before it.
    var n = sentOnDay(ctx, person.id, at, exceptId, !!orig);
    if (n < 3) return ev;
    var to = n >= 5 ? 'Varun' : 'Aakash';
    ev = Object.assign({}, ev, { tooMany: n + 1, reasons: (ev.reasons || []).slice(), warnings: (ev.warnings || []).slice() });
    ev.warnings.unshift('This is request number ' + (n + 1) + ' from you today. That is too many: it goes to ' + to + ' for approval, who will check what the issue is.');
    if (ev.decision === 'recorded') return ev;
    if (n >= 5 && ev.decision !== 'special') ev.decision = 'varun';
    else if (ev.decision === 'auto') ev.decision = 'aakash';
    ev.reasons.push('Request number ' + (n + 1) + ' today from ' + person.name + '.');
    return ev;
  }
  var LEAVE_RULES = { 'unannounced-leave': 1, 'emergency-beyond-2': 1, 'leave-in-restricted-period': 1, 'absent-no-request': 1 };
  /**
   * Keeps the violations that come from leave rows (unannounced, 3rd emergency, restricted period,
   * absent) in step with those rows AS THEY STAND NOW. It is called after every change to a leave:
   * grant, reject, cancel, shorten, edit, a closed day entered or removed, a rule change. So a
   * violation can never stay behind without its reason, or go missing while its reason stands.
   *  - A request that is waiting for a decision keeps what it has until it is decided.
   *  - A violation Varun removed after a dispute is never recorded again.
   *  - Nothing is deleted: a violation that no longer applies is marked removed, and comes back if it applies again.
   */
  function syncLeaveViolations(ctx, personId) {
    var who = find(ctx, 'People', personId);
    if (!who) return;
    var closed = closedSet(ctx), mine = ctx.db.rows('LeaveRequests').filter(function (r) { return r.personId === personId; });
    var months = {}; mine.forEach(function (r) { if (r.type === 'Emergency') months[Cal.monthKey(r.dates[0])] = 1; });
    Object.keys(months).forEach(function (m) { renumberEmergencies(ctx, personId, m); });
    var wanted = {}, waiting = {}, locked = lockedMonths(ctx);
    var firstOpen = function (dates) { for (var i = 0; i < dates.length; i++) if (!locked[Cal.monthKey(dates[i])] && !closed[dates[i]]) return dates[i]; return ''; };
    ctx.db.rows('LeaveRequests').forEach(function (r) {
      if (r.personId !== personId) return;
      if (OPEN[r.status]) { waiting[r.id] = 1; return; }
      if (who.role !== 'staff' && r.route === 'system') return;
      // Dated on the first day of the leave that is in an open month and not a closed day. No such day: nothing to record.
      var on = firstOpen(r.dates);
      if (!on || Cal.asOn(who, on).noApproval) return;
      if (r.status === ABSENT) { if (r.noticeException !== 'accident') wanted[r.id + '|absent-no-request'] = on; return; }
      if (!GRANTED[r.status] || r.route === 'system' || r.route === 'override') return;
      if (r.type === 'Unannounced') wanted[r.id + '|unannounced-leave'] = on;
      if (r.penaltyEmergency) wanted[r.id + '|emergency-beyond-2'] = on;
      if (r.restrictionViolation) wanted[r.id + '|leave-in-restricted-period'] = on;
    });
    var byKey = {};
    var byVarun = removedByVarun;
    ctx.db.rows('Violations').forEach(function (v) {
      if (v.personId !== personId || !LEAVE_RULES[v.rule]) return;
      var key = v.proof + '|' + v.rule;
      // A waiting request keeps what it has. A violation of a LOCKED month is never touched again, whatever happens later.
      if (waiting[v.proof] || locked[Cal.monthKey(v.date)]) { delete wanted[key]; return; }
      (byKey[key] = byKey[key] || []).push(v);
    });
    // A 3rd-emergency violation Varun removed stays removed for that month, also when the numbering moves it to another request.
    var forgiven = {};
    Object.keys(byKey).forEach(function (key) {
      if (key.split('|')[1] !== 'emergency-beyond-2' || wanted[key]) return;
      byKey[key].forEach(function (v) { if (byVarun(v)) forgiven[Cal.monthKey(v.date)] = (forgiven[Cal.monthKey(v.date)] || 0) + 1; });
    });
    Object.keys(byKey).forEach(function (key) {
      var list = byKey[key], live = list.filter(function (v) { return v.disputeState !== 'removed'; });
      if (wanted[key]) {
        delete wanted[key];
        if (live.length) return;
        if (list.some(byVarun)) return; // removed by Varun after a dispute: never again
        reviveRow(ctx, list[0]);
        return;
      }
      live.forEach(function (v) { withdrawRow(ctx, v, 'It no longer applies'); });
    });
    Object.keys(wanted).sort().forEach(function (key) {
      var p = key.split('|'), m = Cal.monthKey(wanted[key]);
      if (p[1] === 'emergency-beyond-2' && forgiven[m] > 0) { forgiven[m] -= 1; return; }
      addViolation(ctx, personId, wanted[key], p[1], p[0]);
    });
  }

  /** Whoever was told "Violation recorded" is told when it is withdrawn again. */
  function toldWithdrawn(ctx, v, why) {
    var p = find(ctx, 'People', v.personId), day = (+v.date.slice(8)) + ' ' + MONTHS[+v.date.slice(5, 7) - 1];
    notify(ctx, v.personId, 'withdrawn', 'Violation withdrawn', ruleLabel(v.rule) + ' (' + day + '). ' + why + '.', v.id);
    byRole(ctx, 'owner').forEach(function (o) { notify(ctx, o.id, 'withdrawn', 'Violation withdrawn: ' + (p ? p.name : ''), ruleLabel(v.rule) + ' (' + day + '). ' + why + '.', v.id); });
  }

  /** Violations that came from a request are withdrawn (never deleted) when the request is edited or cancelled. */
  function withdrawViolations(ctx, leaveId, note) {
    ctx.db.rows('Violations').forEach(function (v) {
      if (v.proof !== leaveId || v.disputeState === 'removed') return;
      ctx.db.update('Violations', v.id, { disputeState: 'removed', note: note });
      toldWithdrawn(ctx, v, note);
    });
  }

  /** "Absent – unannounced" for one date (full day, or the half that no leave covers) + 1 violation. */
  function markAbsent(ctx, p, date, kind, why) {
    if (closedSet(ctx)[date] || lockedMonths(ctx)[Cal.monthKey(date)]) return null;
    var row = { id: ctx.env.randomId(), personId: p.id, kind: kind || 'full', dates: [date], halfStart: '', reasonCode: '', reasonText: '', submittedAt: ctx.now,
      type: 'Unannounced', noticeHours: 0, run: 1, route: 'system', status: Cal.asOn(p, date).noApproval ? 'Recorded' : ABSENT, approvals: {},
      extremeEmergency: false, emergencyNo: 0, penaltyEmergency: false, restrictionViolation: false, enteredBy: 'system', decidedAt: ctx.now,
      decidedBy: 'system', decisionReason: why || '', history: [{ at: ctx.now, by: 'system', action: 'absent-no-request' }] };
    ctx.db.insert('LeaveRequests', row);
    var day = date.slice(8) + '-' + date.slice(5, 7);
    if (!Cal.asOn(p, date).noApproval) {
      ctx.db.insert('Violations', { id: ctx.env.randomId(), personId: p.id, date: date, rule: 'absent-no-request', source: 'auto', proof: row.id, note: '',
        createdBy: 'system', createdAt: stamp(ctx), disputeState: '', disputeAt: '', disputeText: '', disputeDecidedBy: '', disputeDecidedAt: '' });
      notify(ctx, p.id, 'violation', ABSENT, (why || 'No request and no check-in') + ' on ' + day + '.', row.id);
    }
    byRole(ctx, 'owner').concat(byRole(ctx, 'manager')).forEach(function (m) { notify(ctx, m.id, 'absent', ABSENT + ': ' + p.name, day + (kind === 'half' ? ' (half day)' : ''), row.id); });
    audit(ctx, 'system', 'absent.auto', row.id);
    return row;
  }
  function hasCheckIn(ctx, personId, date) {
    return ctx.db.rows('Punches').some(function (x) { return x.personId === personId && x.date === date && x.kind === 'in'; });
  }
  /** Has this working day ended for the person (server time)? */
  function dayOver(ctx, person, date) { return ctx.now >= toMs(date, dutyOn(ctx, person, date).end); }

  /** Called whenever a request becomes Approved or Recorded. */
  function onGranted(ctx, r) {
    // Which emergency of the month this is, is settled NOW, among the GRANTED ones only:
    // a request that was rejected or is still waiting never pushes another one over the limit.
    // A "+1 violation" restriction counts as it stands NOW, at the moment the leave is granted.
    var who = find(ctx, 'People', r.personId);
    if (who && r.route !== 'override') {
      var rv = Leave.checkRestrictions(who.name, who, r.dates, restrictions(ctx), r).violations > 0;
      if (rv !== !!r.restrictionViolation) { ctx.db.update('LeaveRequests', r.id, { restrictionViolation: rv }); r = Object.assign({}, r, { restrictionViolation: rv }); }
    }
    syncLeaveViolations(ctx, r.personId);
    r.dates.forEach(function (d) {
      // The person may already have arrived or left today while this was waiting: that day is counted again.
      if (hooks.recountDay) hooks.recountDay(ctx, r.personId, d);
      // A half day granted for a day that has gone by with no check-in at all: the other half is an absence.
      if (r.kind === 'half' && who && who.role === 'staff' && !who.noApproval && d <= today(ctx) && dayOver(ctx, who, d) && !hasCheckIn(ctx, r.personId, d) &&
        !ctx.db.rows('LeaveRequests').some(function (x) { return x.personId === r.personId && x.route === 'system' && x.dates.indexOf(d) !== -1; }))
        markAbsent(ctx, who, d, 'half', 'Half day, but no check-in for the other half');
    });
  }

  var hooks = {}; // set by the attendance module (which this module cannot load itself)
  var STATUS_FOR = { aakash: 'Pending with Aakash', special: 'Special – waiting', varun: 'Pending with Varun', auto: 'Approved', recorded: 'Recorded' };

  /**
   * Submit a leave request. Each person applies only for themselves; a manager/owner may
   * enter one for someone else, and it is labelled "entered by".
   */
  function submitLeave(ctx, actor, input) {
    return ctx.env.withLock(function () {
      var personId = input.forPersonId || actor.id;
      if (personId !== actor.id && actor.role === 'staff') fail('FORBIDDEN', 'You can apply only for yourself.');
      var person = find(ctx, 'People', personId);
      if (!person) fail('NOT_FOUND', 'No such person.');
      var opts = null, called = '';
      if (personId !== actor.id && input.calledAt !== undefined && input.calledAt !== '') {
        // "Called – emergency": Aakash records a phone call. Notice runs from the time of the call.
        if (!Cal.isTime(input.calledAt)) fail('BLOCKED', 'Enter the exact time of the call.');
        var at = toMs(today(ctx), input.calledAt);
        if (at > ctx.now) at -= 86400000; // a time later than now means yesterday evening
        if (ctx.now - at > 86400000) fail('BLOCKED', 'The call time must be within the last 24 hours.');
        opts = { at: at }; called = input.calledAt;
      }
      var ev = requestLimit(ctx, person, actor, evaluate(ctx, person, input, undefined, opts));
      if (ev.decision === 'blocked') fail('BLOCKED', ev.reasons.join(' '));
      // From the 7th request of a day the request still goes to Varun's Approvals, but without another alert (one person cannot fill his alerts and e-mails).
      var quiet = ev.tooMany > 6;
      var row = {
        id: ctx.env.randomId(), personId: personId, kind: input.kind, dates: ev.dates, halfStart: input.halfStart || '',
        reasonCode: input.reasonCode, reasonText: String(input.reasonText).trim(), submittedAt: ctx.now, noticeAt: opts ? opts.at : '', type: ev.type,
        noticeHours: ev.noticeHours, run: ev.run, route: ev.decision, status: STATUS_FOR[ev.decision],
        approvals: ev.decision === 'special' ? { aakash: '', varun: '' } : {}, extremeEmergency: !!input.extremeEmergency,
        emergencyNo: ev.emergencyNo, penaltyEmergency: ev.penaltyEmergency, restrictionViolation: ev.restrictionViolation,
        enteredBy: personId === actor.id ? '' : actor.id, decidedAt: '', decidedBy: '', decisionReason: '',
        history: [{ at: ctx.now, by: actor.id, action: called ? 'called – emergency (' + called + ')' : 'submitted' }]
      };
      if (ev.decision === 'auto' || ev.decision === 'recorded') { row.decidedAt = ctx.now; row.decidedBy = 'system'; }
      ctx.db.insert('LeaveRequests', row);
      audit(ctx, actor.id, 'leave.submit', row.id, { status: row.status });
      if (row.status === 'Approved' || row.status === 'Recorded') onGranted(ctx, row);
      if (!quiet && (row.route === 'aakash' || row.route === 'special')) deciders(ctx).forEach(function (m) { if (row.route === 'special' && m.role === 'owner') return; notify(ctx, m.id, 'approval', 'Leave request', person.name + ': ' + niceDates(ev.dates), row.id); });
      if (!quiet && (row.route === 'varun' || row.route === 'special')) byRole(ctx, 'owner').forEach(function (o) { notify(ctx, o.id, 'approval', row.route === 'special' ? 'Special approval' : 'Leave request', person.name + ': ' + niceDates(ev.dates), row.id); });
      if (!quiet) notify(ctx, personId, 'decision', 'Leave: ' + row.status, niceDates(ev.dates), row.id); // the person sees the answer on the screen anyway
      return { id: row.id, status: row.status, warnings: ev.warnings, tooMany: ev.tooMany || 0 };
    });
  }

  /**
   * Approve or reject. Under a server lock. The clash rules are checked again at this moment:
   * if another approval got there first, this request becomes "Rejected - clash".
   */
  function decideLeave(ctx, actor, id, approve, reason) {
    return ctx.env.withLock(function () {
      var r = find(ctx, 'LeaveRequests', id);
      if (!r || !OPEN[r.status]) fail('NOT_FOUND', 'This request is not waiting for a decision.');
      // A request that reaches into an open month can still be decided; the locked month keeps its locked result.
      if (r.dates.every(function (d) { return lockedMonths(ctx)[Cal.monthKey(d)]; })) assertOpen(ctx, r.dates);
      if (r.personId === actor.id) fail('FORBIDDEN', 'Nobody approves their own leave.');
      if (actor.role === 'staff') fail('FORBIDDEN', 'Only Aakash or Varun can decide.');
      var person = find(ctx, 'People', r.personId);
      if (r.route === 'varun' && actor.role !== 'owner') fail('FORBIDDEN', 'Only Varun can decide this.');
      if (!approve && !String(reason || '').trim()) fail('REASON', 'A reason is required to reject.');

      var hist = addHistory(r.history, [{ at: ctx.now, by: actor.id, action: approve ? 'approved' : 'rejected', reason: reason || '' }]);
      function finish(status, why) {
        ctx.db.update('LeaveRequests', id, { status: status, decidedAt: ctx.now, decidedBy: actor.id, decisionReason: why || '', history: hist });
        audit(ctx, actor.id, 'leave.decide', id, { status: status });
        notify(ctx, r.personId, 'decision', 'Leave: ' + status, niceDates(r.dates) + (why ? ' — ' + why : ''), id);
        // An edited request kept the violations of its old version until this decision.
        if (status === 'Approved') onGranted(ctx, Object.assign({}, r, { status: status }));
        else { syncLeaveViolations(ctx, r.personId); r.dates.forEach(function (d) { if (hooks.recountDay) hooks.recountDay(ctx, r.personId, d); }); }
        return { id: id, status: status };
      }

      if (!approve) {
        var out = finish('Rejected', reason);
        // Rejected after the day has already gone by with no check-in: that day is an absence with no approval.
        r.dates.forEach(function (d) {
          if (person.role !== 'staff') return; // Aakash and Varun are not tracked
          if (d > today(ctx) || Cal.isRosterOff(person, d) || closedSet(ctx)[d] || hasCheckIn(ctx, person.id, d) || !dayOver(ctx, person, d)) return;
          if (ctx.db.rows('LeaveRequests').some(function (x) { return x.personId === person.id && x.route === 'system' && x.dates.indexOf(d) !== -1; })) return;
          markAbsent(ctx, person, d, 'full', 'Leave request rejected, and no check-in');
        });
        return out;
      }
      // A restriction added after the request was sent still holds: only Varun can override it.
      var restr = Leave.checkRestrictions(person.name, person, r.dates, restrictions(ctx), r);
      if (restr.blocked) fail('BLOCKED', restr.hits.filter(function (h) { return h.rule === 'no-leave'; })[0].message + ' Reject it, or Varun can override.');

      if (r.route === 'special') {
        // The run may have shrunk since it was sent (another piece was cancelled or rejected): then one approval is enough.
        var rest = [];
        liveLeaves(ctx, r.personId, id).forEach(function (x) { if (x.kind === 'full') rest = rest.concat(x.dates); });
        if (r.kind === 'full' && Leave.runLength(person, r.dates, rest) <= Leave.CFG.specialAboveDays) {
          ctx.db.update('LeaveRequests', id, { route: 'aakash' }); r = Object.assign({}, r, { route: 'aakash' });
        }
      }
      if (r.route === 'special') {
        var key = actor.role === 'owner' ? 'varun' : 'aakash';
        var approvals = Object.assign({}, r.approvals); approvals[key] = 'yes';
        // With no active manager (or owner) there is nobody to give the other yes: the one who exists decides.
        if (!byRole(ctx, 'manager').length) approvals.aakash = 'yes';
        if (!byRole(ctx, 'owner').length) approvals.varun = 'yes';
        if (!(approvals.aakash === 'yes' && approvals.varun === 'yes')) {
          ctx.db.update('LeaveRequests', id, { approvals: approvals, history: hist });
          audit(ctx, actor.id, 'leave.special-approve', id, approvals);
          return { id: id, status: r.status, approvals: approvals };
        }
        ctx.db.update('LeaveRequests', id, { approvals: approvals });
      }

      // Re-check clash and restrictions at the moment of approval.
      var clash = Clash.checkRequest({ person: person.name, dates: r.dates, extremeEmergency: r.extremeEmergency }, peopleMap(ctx), approvedAway(ctx, id), rules(ctx));
      if (!clash.ok) {
        var res = finish('Rejected – clash', clash.blocks[0].message);
        byRole(ctx, 'manager').forEach(function (m) { notify(ctx, m.id, 'clash', 'Rejected – clash', person.name + ': ' + clash.blocks[0].message, id); });
        // The person who holds the slot is told too (never the other person's reason).
        var holders = {}; clash.blocks.forEach(function (b) { (b.who || []).forEach(function (w) { holders[w] = b.date; }); });
        Object.keys(holders).forEach(function (name) {
          var h = peopleMap(ctx)[name];
          if (h) notify(ctx, h.id, 'clash', 'A clashing request was rejected', person.name + ' asked for ' + niceDates(r.dates) + '. Your approved time off keeps the slot.', id);
        });
        return res;
      }
      return finish('Approved', reason);
    });
  }

  /** Staff can cancel their own request until it starts. After that only Aakash or Varun, with a reason. */
  function cancelLeave(ctx, actor, id, reason) {
    return ctx.env.withLock(function () {
      var r = find(ctx, 'LeaveRequests', id);
      if (!r || r.status === 'Cancelled' || r.status.indexOf('Rejected') === 0) fail('NOT_FOUND', 'Nothing to cancel.');
      if (r.route === 'system') {
        // An absence the evening job recorded for someone who WAS at work (dead phone, app down): Aakash or Varun takes it back.
        if (actor.role === 'staff') fail('FORBIDDEN', 'Ask Aakash or Varun.');
        if (!String(reason || '').trim()) fail('REASON', 'A reason is required.');
        assertOpen(ctx, r.dates);
        ctx.db.update('LeaveRequests', id, { status: 'Cancelled', decisionReason: 'Absence taken back: ' + String(reason).trim(), decidedBy: actor.id, decidedAt: ctx.now,
          history: addHistory(r.history, [{ at: ctx.now, by: actor.id, action: 'absence taken back', reason: reason }]) });
        syncLeaveViolations(ctx, r.personId);
        r.dates.forEach(function (d) { if (hooks.recountDay) hooks.recountDay(ctx, r.personId, d); });
        audit(ctx, actor.id, 'absent.cancel', id, { reason: reason });
        notify(ctx, r.personId, 'decision', 'Absence taken back', niceDates(r.dates) + ' \u2014 ' + String(reason).trim(), id);
        return { id: id, status: 'Cancelled' };
      }
      var person = find(ctx, 'People', r.personId);
      var started = ctx.now >= toMs(r.dates[0], r.kind === 'half' ? r.halfStart : dutyOn(ctx, person, r.dates[0]).start);
      var isBoss = actor.role !== 'staff';
      if (actor.id !== r.personId && !isBoss) fail('FORBIDDEN', 'You can cancel only your own request.');
      if (started && !isBoss) fail('FORBIDDEN', 'This leave has started. Ask Aakash or Varun.');
      if (isBoss && actor.id !== r.personId && !String(reason || '').trim()) fail('REASON', 'A reason is required.');
      var month = Cal.monthKey(r.dates[0]), allDates = r.dates.slice();
      // Days that stay as leave: past days on which the person was really away, and today too when duty
      // has begun and the person has not come in (cancelling "the rest" at noon does not make today an absence).
      var now = today(ctx);
      var gone = started && GRANTED[r.status] ? r.dates.filter(function (d) {
        if (hasCheckIn(ctx, r.personId, d)) return false;
        return d < now || (d === now && ctx.now >= toMs(d, dutyOn(ctx, person, d).start));
      }) : [];
      // Ended on its last day: the days before today were taken and stay; today is given back (the person is coming in).
      if (gone.length === r.dates.length && r.dates.length > 1 && r.dates.indexOf(now) !== -1) gone = gone.filter(function (d) { return d < now; });
      // Only the days that are given back must lie in an open month.
      var kept = gone.length && gone.length < r.dates.length ? gone : [];
      if (r.route === 'system') kept = [];
      var freed = r.dates.filter(function (d) { return kept.indexOf(d) === -1; });
      // A waiting request that reaches into an open month can always be closed. A granted one gives back only days of an open month.
      if (GRANTED[r.status] || freed.every(function (d) { return lockedMonths(ctx)[Cal.monthKey(d)]; })) assertOpen(ctx, freed);
      // A leave that is still running is shortened. One that is completely over is cancelled as a whole (a correction by Aakash or Varun).
      if (gone.length && gone.length < r.dates.length) {
        // The leave has started: the days already taken stay as leave; only the days from today on are given back.
        ctx.db.update('LeaveRequests', id, { dates: gone, run: gone.length, restrictionViolation: !!r.restrictionViolation && Leave.checkRestrictions(person.name, person, gone, restrictions(ctx), r).violations > 0, history: addHistory(r.history, [{ at: ctx.now, by: actor.id, action: 'shortened', from: { dates: r.dates }, reason: reason || '' }]) });
        syncLeaveViolations(ctx, r.personId);
        allDates.forEach(function (d) { if (hooks.recountDay) hooks.recountDay(ctx, r.personId, d); });
        audit(ctx, actor.id, 'leave.shorten', id, { reason: reason || '', dates: gone });
        if (actor.id !== r.personId) notify(ctx, r.personId, 'decision', 'Leave shortened', niceDates(gone) + ' stays as leave \u2014 ' + reason, id);
        return { id: id, status: r.status, dates: gone };
      }
      ctx.db.update('LeaveRequests', id, { status: 'Cancelled', history: addHistory(r.history, [{ at: ctx.now, by: actor.id, action: 'cancelled', reason: reason || '' }]) });
      syncLeaveViolations(ctx, r.personId);
      // The person may have come in on a day of this leave: that day's late / early minutes count now.
      allDates.forEach(function (d) { if (hooks.recountDay) hooks.recountDay(ctx, r.personId, d); });
      audit(ctx, actor.id, 'leave.cancel', id, { reason: reason || '' });
      if (actor.id !== r.personId) notify(ctx, r.personId, 'decision', 'Leave cancelled', niceDates(r.dates) + ' — ' + reason, id);
      return { id: id, status: 'Cancelled' };
    });
  }

  var api = { REASONS: REASONS, setPin: setPin, login: login, decideDevice: decideDevice, authenticate: authenticate,
    signOut: signOut, previewLeave: previewLeave, submitLeave: submitLeave, decideLeave: decideLeave, cancelLeave: cancelLeave, toMs: toMs,
    _: { awayWindows: awayWindows, assertNotInWindow: assertNotInWindow, dutyOn: dutyOn, requestLimit: requestLimit, sentOnDay: sentOnDay, withdrawRow: withdrawRow, reviveRow: reviveRow, removedByVarun: removedByVarun, restrictions: restrictions, rules: rules, syncLeaveViolations: syncLeaveViolations, hist: addHistory, MAX_EDITS: MAX_EDITS, toldWithdrawn: toldWithdrawn, addDays: Cal.addDays, deciders: deciders, isEmergency: isEmergency, renumberEmergencies: renumberEmergencies, niceDates: niceDates, hooks: hooks, lockedMonths: lockedMonths, assertOpen: assertOpen, stamp: stamp, fail: fail, failKeep: failKeep, closedSet: closedSet, autoDays: autoDays, markAbsent: markAbsent, hasCheckIn: hasCheckIn, dayOver: dayOver,
      withdrawViolations: withdrawViolations, GRANTED: GRANTED, ABSENT: ABSENT, HALF_DAY_MINUTES: HALF_DAY_MINUTES, settingValue: settingValue, hhmmToMin: hhmmToMin, find: find, audit: audit, notify: notify, byRole: byRole, today: today, peopleMap: peopleMap, rules: rules,
      approvedAway: approvedAway, liveLeaves: liveLeaves, IST_OFFSET_MS: IST_OFFSET_MS,
      evaluate: evaluate, onGranted: onGranted, ruleLabel: ruleLabel, STATUS_FOR: STATUS_FOR, OPEN: OPEN } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/server/delivery.js =====
/**
 * Delivery days (owner, 17 Dec 2026).
 *
 * A staff member that Aakash or Varun allows (first: Harsh) can say in the morning "Today I am on delivery",
 * with the state and the district / town (or "Other" in words). On that day:
 *  - the app must have the phone's location, or there is no check-in (and no check-in = absent, as on any day);
 *  - check-in and check-out are allowed anywhere and at any time; nothing is late or early, and there is no overtime;
 *  - the worked time (check-in to check-out) short of the day's duty time is cut from the pay (pure minutes, no bank,
 *    no violation);
 *  - while the app is open, the phone sends its location every few minutes; the points are kept with the SERVER's
 *    time and can never be changed or deleted (no action exists for it);
 *  - nobody is alerted about the day (owner 17 Dec 2026, 01:08: keep it simple). Aakash and Varun see the day as a
 *    timeline in the app; a time with no location is shown as such (the app may have been closed).
 */
(function (root) {
  'use strict';
  var req = (typeof require !== 'undefined') ? require : null;
  var Cal = req ? req('../rules/calendar.js') : root.GJCalendar;
  var Core = req ? req('./core.js') : root.GJCore;
  var H = Core._;

  var GAP_MINUTES = 15;          // no location for this long while on delivery: in-app alert to Aakash / Varun
  var MAX_POINTS = 60;           // per request (the phone queues while offline)
  var LATE_SENT_MS = 20 * 60000; // a point that reached the server this much after the phone took it: "sent late"
  var JUMP_KMH = 150;            // faster than this between two points: "jump" (a wrong or faked reading)
  var WEAK_M = 200;              // accuracy worse than this: "weak signal"

  function setting(ctx, key) { var s = ctx.db.rows('Settings').filter(function (x) { return x.key === key; })[0]; return s ? s.value : ''; }
  function boss(actor) { if (actor.role !== 'manager' && actor.role !== 'owner') H.fail('FORBIDDEN', 'Only Aakash or Varun can do this.'); }
  function num(v, max) { return typeof v === 'number' && isFinite(v) && Math.abs(v) <= max; }
  function hasLocation(a) { return !!a && num(a.lat, 90) && num(a.lng, 180) && !(a.lat === 0 && a.lng === 0); }
  function distanceM(lat1, lng1, lat2, lng2) {
    var R = 6371000, t = Math.PI / 180, dLat = (lat2 - lat1) * t, dLng = (lng2 - lng1) * t;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * t) * Math.cos(lat2 * t) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(2 * R * Math.asin(Math.sqrt(x)));
  }
  function timeOf(ms) { var d = new Date(ms + H.IST_OFFSET_MS); return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2); }

  /** Who may go on delivery: Settings 'deliveryPeople' = JSON list of person ids. */
  function allowedList(ctx) { try { var v = JSON.parse(setting(ctx, 'deliveryPeople') || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function allowed(ctx, personId) { return allowedList(ctx).indexOf(personId) !== -1; }

  function dayOf(ctx, personId, date) {
    return ctx.db.rows('DeliveryDays').filter(function (d) { return d.personId === personId && d.date === date && d.status !== 'Cancelled'; })[0] || null;
  }
  function punch(ctx, personId, date, kind) {
    return ctx.db.rows('Punches').filter(function (p) { return p.personId === personId && p.date === date && p.kind === kind; })[0] || null;
  }

  function cleanText(v, max) { return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max); }

  /**
   * Morning: "Today I am on delivery". Allowed staff only, before the check-in. The phone's location is required
   * (it proves the location is on and allowed). Saying it again before the check-in changes the place.
   */
  function start(ctx, actor, a) {
    return ctx.env.withLock(function () {
      a = a || {};
      if (actor.role !== 'staff') H.fail('FORBIDDEN', 'Only staff go on delivery in the app.');
      if (!allowed(ctx, actor.id)) H.fail('FORBIDDEN', 'Work outside the shop is not switched on for you. Ask Aakash.');
      var date = H.today(ctx);
      if (punch(ctx, actor.id, date, 'in')) H.fail('BLOCKED', 'You have already checked in today. Delivery is chosen before the check-in.');
      // Owner 21 Dec 2026: the same day, for buying laptops (Raunak to Suman Computers, Nehru Place, anywhere in Delhi or elsewhere).
      var kind = a.kind === 'stock' ? 'stock' : 'delivery';
      var state = cleanText(a.state, 60), place = cleanText(a.place, 80), other = cleanText(a.placeOther, 120);
      if (kind === 'stock') {
        if (!place && !other) H.fail('BLOCKED', 'Choose where you are going to buy laptops, or write the place under "Other".');
      } else if (!state) H.fail('BLOCKED', 'Choose the state.');
      if (kind !== 'stock' && !place && !other) H.fail('BLOCKED', 'Choose the district or town, or write the place under "Other".');
      if (place === 'Other' && !other) H.fail('BLOCKED', 'Write the place under "Other".');
      if (!hasLocation(a)) H.fail('LOCATION', 'Location is off or not allowed. Without location you cannot check in today, and a day with no check-in counts as leave without notice (absent).');
      var had = dayOf(ctx, actor.id, date);
      var row = { state: state, place: place === 'Other' ? '' : place, placeOther: other, googleShare: !!a.googleShare, kind: kind, updatedAt: ctx.now };
      if (had) ctx.db.update('DeliveryDays', had.id, row);
      else {
        row.id = ctx.env.randomId(); row.personId = actor.id; row.date = date; row.startedAt = ctx.now; row.status = 'On';
        ctx.db.insert('DeliveryDays', row);
      }
      var id = had ? had.id : row.id;
      addPoint(ctx, actor.id, date, id, { lat: a.lat, lng: a.lng, accuracy: a.accuracy, clientAt: a.clientAt }, 'start', '', '');
      H.audit(ctx, actor.id, had ? 'delivery.place' : 'delivery.start', id, { kind: kind, state: state, place: row.place || other });
      return { id: id, date: date, kind: kind, state: state, place: row.place, placeOther: other };
    });
  }

  /** A day on delivery that the person turned back before the check-in (chose it by mistake). */
  function cancel(ctx, actor) {
    return ctx.env.withLock(function () {
      var date = H.today(ctx), d = dayOf(ctx, actor.id, date);
      if (!d) H.fail('NOT_FOUND', 'You are not on delivery or a laptop-buying trip today.');
      if (punch(ctx, actor.id, date, 'in')) H.fail('BLOCKED', 'You have already checked in on delivery. Ask Aakash to change it.');
      ctx.db.update('DeliveryDays', d.id, { status: 'Cancelled', updatedAt: ctx.now });
      H.audit(ctx, actor.id, 'delivery.cancel', d.id, {});
      return { cancelled: true };
    });
  }

  /** One location point (server time). Flags: weak signal, sent late (offline), jump (impossible speed). */
  function addPoint(ctx, personId, date, dayId, p, kind, photoId, note) {
    var flags = [];
    var acc = num(p.accuracy, 1e6) && p.accuracy >= 0 ? Math.round(p.accuracy) : '';
    var clientAt = num(p.clientAt, 1e14) ? Math.round(p.clientAt) : '';
    if (acc !== '' && acc > WEAK_M) flags.push('weak-signal');
    if (clientAt !== '' && ctx.now - clientAt > LATE_SENT_MS) flags.push('sent-late');
    if (clientAt !== '' && clientAt - ctx.now > 5 * 60000) flags.push('phone-clock-ahead');
    var prev = ctx.db.rows('DeliveryPoints').filter(function (x) { return x.dayId === dayId && x.lat !== ''; });
    prev = prev[prev.length - 1];
    var when = clientAt !== '' && clientAt <= ctx.now && ctx.now - clientAt < 6 * 3600000 ? clientAt : ctx.now; // the moment it was taken (never in the future)
    if (prev) {
      var km = distanceM(prev.lat, prev.lng, p.lat, p.lng) / 1000, hours = Math.max(when - (prev.takenAt || prev.at), 60000) / 3600000;
      if (km > 1 && km / hours > JUMP_KMH) flags.push('jump');
    }
    var row = { id: ctx.env.randomId(), personId: personId, date: date, dayId: dayId, kind: kind, at: ctx.now, takenAt: when, clientAt: clientAt,
      lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6, accuracy: acc, photoId: photoId || '', note: cleanText(note, 300), flag: flags.join(',') };
    ctx.db.insert('DeliveryPoints', row);
    return row;
  }

  /**
   * The phone sends what it recorded (a queue, oldest first). Only on the person's own delivery day, after the
   * check-in and before the check-out (a few minutes of slack for the queue). Nothing can be changed afterwards.
   */
  function track(ctx, actor, a) {
    return ctx.env.withLock(function () {
      a = a || {};
      var date = H.today(ctx), d = dayOf(ctx, actor.id, date);
      if (!d) H.fail('NOT_FOUND', 'You are not on delivery or a laptop-buying trip today.');
      var pin = punch(ctx, actor.id, date, 'in'), pout = punch(ctx, actor.id, date, 'out');
      if (!pin) H.fail('BLOCKED', 'Check in first.');
      var list = Array.isArray(a.points) ? a.points.slice(0, MAX_POINTS) : [];
      var kept = 0;
      list.forEach(function (p) {
        if (!hasLocation(p)) return;
        if (num(p.clientAt, 1e14) && (p.clientAt < pin.at - 60000 || (pout && p.clientAt > pout.at + 60000))) return; // outside the working time
        addPoint(ctx, actor.id, date, d.id, p, 'track', '', '');
        kept += 1;
      });
      return { kept: kept, at: ctx.now };
    });
  }

  /**
   * The day as a timeline, like Google Timeline: stays (same place for 5 min or more), moves, gaps (no location
   * for 15 min or more: app closed, phone off or location off), stops with photos, check-in and check-out.
   * Staff see their own; Aakash and Varun see everybody's.
   */
  function timeline(ctx, actor, a) {
    a = a || {};
    var personId = actor.role === 'staff' ? actor.id : (a.personId || '');
    var date = a.date || H.today(ctx);
    if (!Cal.isDate(date)) H.fail('BLOCKED', 'Pick an exact date.');
    var person = H.find(ctx, 'People', personId);
    if (!person) H.fail('NOT_FOUND', 'No such person.');
    var d = dayOf(ctx, personId, date);
    var days = ctx.db.rows('DeliveryDays').filter(function (x) { return x.personId === personId && x.status !== 'Cancelled'; })
      .map(function (x) { return x.date; }).sort().reverse().slice(0, 60);
    if (!d) return { person: { id: person.id, name: person.name }, date: date, onDelivery: false, days: days };
    var pts = ctx.db.rows('DeliveryPoints').filter(function (x) { return x.dayId === d.id; })
      .sort(function (x, y) { return (x.takenAt || x.at) - (y.takenAt || y.at); });
    var pin = punch(ctx, personId, date, 'in'), pout = punch(ctx, personId, date, 'out');
    var raw = pts.map(function (x) {
      return { t: x.takenAt || x.at, at: x.at, lat: x.lat, lng: x.lng, acc: x.accuracy, kind: x.kind, photoId: x.photoId, note: x.note, flag: x.flag };
    });
    if (pin && pin.lat !== '') raw.push({ t: pin.at, at: pin.at, lat: pin.lat, lng: pin.lng, acc: pin.accuracy, kind: 'in', photoId: pin.photoId, note: '', flag: '' });
    if (pout && pout.lat !== '') raw.push({ t: pout.at, at: pout.at, lat: pout.lat, lng: pout.lng, acc: pout.accuracy, kind: 'out', photoId: pout.photoId, note: '', flag: '' });
    raw.sort(function (x, y) { return x.t - y.t; });
    // A point flagged as an impossible jump is listed, but not used for the route or the distance.
    var route = raw.filter(function (p) { return !/jump/.test(p.flag || ''); });
    var end = pout ? pout.at : Math.min(ctx.now, Core.toMs(date, '23:59'));
    var segs = [], km = 0;
    var STAY_M = 150;
    for (var i = 0; i < route.length; i++) {
      var p = route[i], last = segs[segs.length - 1];
      if (i > 0) {
        var q = route[i - 1], gap = p.t - q.t;
        if (gap >= GAP_MINUTES * 60000 && q.t >= (pin ? pin.at : 0) - 60000) segs.push({ type: 'gap', from: q.t, to: p.t });
        var dm = distanceM(q.lat, q.lng, p.lat, p.lng); if (dm > 30) km += dm / 1000;
        last = segs[segs.length - 1];
      }
      if (last && last.type === 'stay' && distanceM(last.lat, last.lng, p.lat, p.lng) <= STAY_M) {
        last.to = p.t; last.n += 1; if (p.photoId || p.kind === 'stop' || p.kind === 'in' || p.kind === 'out') last.events.push(p);
        continue;
      }
      if (last && last.type === 'move') { last.to = p.t; last.path.push([p.lat, p.lng]); }
      segs.push({ type: 'stay', from: p.t, to: p.t, lat: p.lat, lng: p.lng, n: 1, events: (p.photoId || p.kind === 'stop' || p.kind === 'in' || p.kind === 'out') ? [p] : [] });
    }
    // A "stay" of one point between moves is part of the journey.
    var out = [];
    segs.forEach(function (s) {
      if (s.type === 'stay' && s.to - s.from < 5 * 60000 && !s.events.length) {
        var prev = out[out.length - 1];
        if (prev && prev.type === 'move') { prev.to = s.to; prev.path.push([s.lat, s.lng]); return; }
        out.push({ type: 'move', from: s.from, to: s.to, path: [[s.lat, s.lng]] }); return;
      }
      out.push(s);
    });
    // If nothing has come in for the last 15 minutes of the working time, that is a gap too (still open).
    var lastT = raw.length ? raw[raw.length - 1].t : (pin ? pin.at : 0);
    // (18 Dec 2026: a day with no check-out ends at midnight; before, its gap went on growing on the days after it.)
    if (pin && !pout && end - lastT >= GAP_MINUTES * 60000) out.push({ type: 'gap', from: lastT, to: end, open: date === H.today(ctx) });
    var gaps = out.filter(function (s) { return s.type === 'gap'; });
    return {
      person: { id: person.id, name: person.name }, date: date, onDelivery: true, days: days,
      place: { state: d.state, place: d.place, other: d.placeOther, kind: d.kind === 'stock' ? 'stock' : 'delivery' }, googleShare: !!d.googleShare,
      checkInAt: pin ? pin.at : '', checkOutAt: pout ? pout.at : '', lastPointAt: lastT || '',
      points: raw.map(function (p) { return { t: p.t, lat: p.lat, lng: p.lng, acc: p.acc, kind: p.kind, flag: p.flag, photoId: p.photoId ? p.photoId : '', note: p.note }; }),
      segments: out, km: Math.round(km * 10) / 10,
      gapMinutes: gaps.reduce(function (s, g) { return s + Math.round((g.to - g.from) / 60000); }, 0),
      flags: raw.filter(function (p) { return p.flag; }).length
    };
  }

  /** Aakash / Varun: switch delivery on or off for a staff member. */
  function setAllowed(ctx, actor, a) {
    return ctx.env.withLock(function () {
      boss(actor);
      var p = H.find(ctx, 'People', a && a.personId);
      if (!p || p.role !== 'staff') H.fail('NOT_FOUND', 'No such staff member.');
      var list = allowedList(ctx).filter(function (x) { return x !== p.id; });
      if (a.on) list.push(p.id);
      var text = JSON.stringify(list);
      if (ctx.db.rows('Settings').some(function (x) { return x.key === 'deliveryPeople'; })) ctx.db.update('Settings', 'deliveryPeople', { value: text, updatedAt: ctx.now, updatedBy: actor.id });
      else ctx.db.insert('Settings', { key: 'deliveryPeople', value: text, updatedAt: ctx.now, updatedBy: actor.id });
      H.audit(ctx, actor.id, a.on ? 'delivery.allow' : 'delivery.disallow', p.id, {});
      return { people: list };
    });
  }
  function staffList(ctx, actor) {
    boss(actor);
    var on = allowedList(ctx);
    return { people: ctx.db.rows('People').filter(function (p) { return p.role === 'staff' && p.active !== false; }).map(function (p) { return { id: p.id, name: p.name, group: p.group, on: on.indexOf(p.id) !== -1 }; }) };
  }

  /** Today's delivery state for the person's own Today screen. */
  function mine(ctx, actor) {
    var date = H.today(ctx), d = dayOf(ctx, actor.id, date);
    var can = actor.role === 'staff' && allowed(ctx, actor.id);
    if (!can && !d) return null;
    var lastPt = d ? ctx.db.rows('DeliveryPoints').filter(function (x) { return x.dayId === d.id; }).reduce(function (m, x) { return Math.max(m, x.at); }, 0) : 0;
    return { allowed: can, on: !!d, id: d ? d.id : '', kind: d && d.kind === 'stock' ? 'stock' : 'delivery', state: d ? d.state : '', place: d ? (d.place || d.placeOther) : '', lastPointAt: lastPt || '' };
  }

  /** For the daily summary: who was on delivery and how the day went. */
  function summaryLines(ctx, date) {
    return ctx.db.rows('DeliveryDays').filter(function (d) { return d.date === date && d.status !== 'Cancelled'; }).map(function (d) {
      var who = H.find(ctx, 'People', d.personId), t = timeline(ctx, { role: 'owner', id: 'system' }, { personId: d.personId, date: date });
      var span = t.checkInAt ? timeOf(t.checkInAt) + '–' + (t.checkOutAt ? timeOf(t.checkOutAt) : 'no check-out') : 'no check-in';
      return (who ? who.name : d.personId) + (d.kind === 'stock' ? ' buying laptops' : '') + ' (' + (d.place || d.placeOther) + (d.state ? ', ' + d.state : '') + '): ' + span + ', about ' + t.km + ' km' +
        (t.gapMinutes ? ', no location for ' + t.gapMinutes + ' min' : '') + (t.flags ? ', ' + t.flags + ' doubtful point(s)' : '');
    });
  }

  /** The person's day outside the shop on a date, for the "Shop today" board: { kind, place }, or null. */
  function info(ctx, personId, date) {
    var d = dayOf(ctx, personId, date);
    return d ? { kind: d.kind === 'stock' ? 'stock' : 'delivery', place: d.place || d.placeOther || '' } : null;
  }

  /** Is this a delivery day for the person? (Used by attendance: no late / early, no shop area.) */
  function isOn(ctx, personId, date) { return !!dayOf(ctx, personId, date); }

  var api = { start: start, cancel: cancel, track: track, timeline: timeline, setAllowed: setAllowed, staffList: staffList, mine: mine,
    summaryLines: summaryLines, isOn: isOn, info: info, allowed: allowed, hasLocation: hasLocation, GAP_MINUTES: GAP_MINUTES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJDelivery = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/server/attendance.js =====
/**
 * Attendance: check-in / check-out, informed late / early requests, going out,
 * end-of-day absent job and the "My month" page data (handoff 3.5, 3.8, 3.10).
 * All times are SERVER time. The phone clock is never trusted.
 */
(function (root) {
  'use strict';
  var req = (typeof require !== 'undefined') ? require : null;
  var Cal = req ? req('../rules/calendar.js') : root.GJCalendar;
  var Clash = req ? req('../rules/clash.js') : root.GJClash;
  var Leave = req ? req('../rules/leave.js') : root.GJLeave;
  var Minutes = req ? req('../rules/minutes.js') : root.GJMinutes;
  var Core = req ? req('./core.js') : root.GJCore;
  var Delivery = req ? req('./delivery.js') : root.GJDelivery;
  var H = Core._;

  var HALF_DAY_MINUTES = 270;       // owner: a half day is any 4 h 30 min
  var SHOP_RADIUS_M = 50;
  var ACCURACY_CREDIT_M = 30; // owner 17 Dec 2026: a reading within 50 m is fine; the phone's own error is allowed up to 30 m more

  function hhmmToMin(t) { var a = t.split(':'); return +a[0] * 60 + +a[1]; }
  function minToHhmm(m) { return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); }
  function nowMin(ctx) { var d = new Date(ctx.now + H.IST_OFFSET_MS); return d.getUTCHours() * 60 + d.getUTCMinutes(); }
  function setting(ctx, key) { var s = ctx.db.rows('Settings').filter(function (x) { return x.key === key; })[0]; return s ? s.value : ''; }

  function grantedLeaveOn(ctx, personId, date) {
    return ctx.db.rows('LeaveRequests').filter(function (r) {
      return r.personId === personId && (r.status === 'Approved' || r.status === 'Recorded') && r.dates.indexOf(date) !== -1;
    })[0];
  }

  /** Expected start and end of work today, moved by an approved half day at either end. */
  function expectedDay(ctx, person, date) {
    var hours = H.dutyOn(ctx, person, date); // the hours of THAT day: Sunday hours on a Sunday, else the person's hours then
    var start = hhmmToMin(hours.start), end = hhmmToMin(hours.end);
    var lv = grantedLeaveOn(ctx, person.id, date);
    var win = null;
    if (lv && lv.kind === 'half' && lv.halfStart) {
      var hs = hhmmToMin(lv.halfStart), he = hs + HALF_DAY_MINUTES;
      if (hs <= start) start = Math.min(he, end);
      else if (he >= end) end = hs;
      else win = { from: hs, to: he }; // a half day in the middle of the shift: an approved window
    }
    return { start: start, end: end, win: win, fullLeave: !!(lv && lv.kind === 'full') };
  }
  /** Duty minutes between a and b that are NOT inside the approved half-day window. */
  function uncovered(a, b, win) {
    if (b <= a) return 0;
    var inside = win ? Math.max(0, Math.min(b, win.to) - Math.max(a, win.from)) : 0;
    return (b - a) - inside;
  }

  /** Is this a working day for the person? On a full leave day, a roster Sunday off or a shop-closed day no minutes are counted at all. */
  function dayCounts(ctx, personId, date) {
    var p = H.find(ctx, 'People', personId);
    return !!p && !expectedDay(ctx, p, date).fullLeave && !Cal.isRosterOff(p, date) && !H.closedSet(ctx)[date];
  }
  /**
   * How many of the minutes from..to (minutes of the day) were covered by a leave that
   *  (a) had been GRANTED before the moment `at` (the arrival or the leaving), and
   *  (b) was taken back by Aakash, Varun or a rule change ON that day or LATER?
   * That time was approved leave when it happened, so it counts as "informed". A leave the person cancelled, one taken
   * back before the day began, or one entered or approved only afterwards changes nothing. A half day covers only its
   * own hours. Returns Infinity for a full day, else the covered minutes (0 = none).
   */
  function knownByLeave(ctx, personId, date, from, to, at) {
    var dayStart = Core.toMs(date, '00:00'), best = 0;
    var cover = function (kind, halfStart) {
      if (kind === 'full') return Infinity;
      if (kind !== 'half' || !halfStart) return 0;
      var hs = hhmmToMin(halfStart);
      return Math.max(0, Math.min(to, hs + HALF_DAY_MINUTES) - Math.max(from, hs));
    };
    ctx.db.rows('LeaveRequests').forEach(function (r) {
      if (r.personId !== personId || r.route === 'system') return;
      var hist = r.history || [];
      hist.forEach(function (h, k) {
        if (!h || h.by === personId || !(h.at >= dayStart)) return;
        var a = h.action || '', got = 0;
        if (a === 'cancelled') got = r.status === 'Cancelled' && !!r.decidedAt && r.dates.indexOf(date) !== -1 ? cover(r.kind, r.halfStart) : 0;
        else if (/^rejected – clash \(rule changed\)/.test(a)) got = r.dates.indexOf(date) !== -1 ? cover(r.kind, r.halfStart) : 0;
        else if (/^shortened/.test(a)) got = h.from && (h.from.dates || []).indexOf(date) !== -1 && r.dates.indexOf(date) === -1 ? Infinity : 0;
        else if (a === 'edited') got = h.from && /^(Approved|Recorded)$/.test(h.from.status || '') && h.from.kind === 'full' && h.from.first <= date && date <= h.from.last && r.dates.indexOf(date) === -1 ? Infinity : 0;
        if (!got) return;
        // When was it granted (as it stood just before this take-back)? The last approval after the last submit / edit; with no approval it was granted by itself at that submit / edit.
        var s = -1, granted = 0;
        for (var i = 0; i < k; i++) { var x = hist[i] && hist[i].action || ''; if (x === 'submitted' || x === 'edited' || /^called/.test(x) || /^override/.test(x)) { s = i; granted = hist[i].at; } else if (x === 'approved' && i > s) granted = hist[i].at; }
        if (s === -1) granted = r.submittedAt;
        if (!(granted < at)) return;
        if (got > best) best = got;
      });
    });
    return best;
  }
  function punchesToday(ctx, personId, date, kind) {
    return ctx.db.rows('Punches').filter(function (p) { return p.personId === personId && p.date === date && p.kind === kind; });
  }

  function distanceM(lat1, lng1, lat2, lng2) {
    var R = 6371000, toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(2 * R * Math.asin(Math.sqrt(a)));
  }

  function addDayMinutes(ctx, personId, date, kind, minutes, informed, statedMinutes, source, shortId) {
    var row = { id: ctx.env.randomId(), personId: personId, date: date, kind: kind, minutes: minutes, informed: informed,
      statedMinutes: statedMinutes === undefined ? '' : statedMinutes, source: source, note: '', shortId: shortId || '' };
    ctx.db.insert('DayMinutes', row);
    return row;
  }

  function checkClashToday(ctx, person, date, exceptId) {
    var clash = Clash.checkRequest({ person: person.name, dates: [date] }, H.peopleMap(ctx), H.approvedAway(ctx, exceptId), H.rules(ctx));
    if (!clash.ok) H.fail('BLOCKED', clash.blocks[0].message);
  }

  // ---------- Informed late / early ----------

  /**
   * "I will be late" (before duty start, with the expected arrival time) or
   * "I will leave early" (before leaving, with the time).
   * Owner, 20 Nov 2026: the staff member can send it, but Aakash must APPROVE it.
   * The minutes are "informed" only when it is approved. If Aakash decides after the person
   * has already arrived or left, the day is corrected at that moment (approved = informed,
   * rejected = not informed).
   */
  function requestShort(ctx, actor, a) {
    return ctx.env.withLock(function () {
      var person = H.find(ctx, 'People', actor.id);
      var date = a.date || H.today(ctx);
      if (!Cal.isDate(date)) H.fail('BLOCKED', 'Pick an exact date.');
      if (a.kind !== 'late' && a.kind !== 'early') H.fail('BLOCKED', 'Choose late or early.');
      if (!Cal.isTime(a.time)) H.fail('BLOCKED', 'Enter the exact time.');
      if (date < H.today(ctx)) H.fail('BLOCKED', 'This date has passed.');
      if (date > Cal.addDays(H.today(ctx), 14)) H.fail('BLOCKED', 'A late or early request can be sent for the next 14 days only.');
      if (ctx.db.rows('ShortRequests').filter(function (q) { return q.personId === actor.id && q.date >= H.today(ctx) && (q.status === 'Pending' || q.status === 'Approved'); }).length >= 8) H.fail('BLOCKED', 'You already have 8 late / early requests open. Cancel one first.');
      var day = expectedDay(ctx, person, date), t = hhmmToMin(a.time);
      if (day.fullLeave) H.fail('BLOCKED', 'You are on leave that day.');
      var minutes = a.kind === 'late' ? t - day.start : day.end - t;
      if (minutes <= 0) H.fail('BLOCKED', a.kind === 'late' ? 'That time is not after your duty start.' : 'That time is not before your duty end.');
      if (minutes > Minutes.DEFAULTS.halfDayAfterMinutes) H.fail('BLOCKED', 'More than 2 hours is a half day. Please apply for a half-day leave.');
      if (punchesToday(ctx, actor.id, date, a.kind === 'late' ? 'in' : 'out').length) H.fail('BLOCKED', a.kind === 'late' ? 'You have already checked in.' : 'You have already checked out. An early leaving can be informed only before you leave.');
      // Owner 30 Nov 2026: nobody may be away in a restricted time window (meeting etc.).
      H.assertNotInWindow(ctx, person, date, a.kind === 'late' ? day.start : t, a.kind === 'late' ? t : day.end);
      if (date === H.today(ctx)) {
        if (a.kind === 'late' && nowMin(ctx) >= day.start) H.fail('BLOCKED', 'Duty has started. A late arrival can be informed only before duty start.');
        if (a.kind === 'early' && nowMin(ctx) > t) H.fail('BLOCKED', 'That time has passed.');
      }
      // The same request sent again (a second tap, a retry) is the same request: no new alert to Aakash.
      var twin = ctx.db.rows('ShortRequests').filter(function (q) { return q.personId === actor.id && q.date === date && q.kind === a.kind && q.time === a.time && (q.status === 'Pending' || q.status === 'Approved'); })[0];
      if (twin) return { id: twin.id, minutes: minutes, status: twin.status, repeated: true };
      if (ctx.db.rows('ShortRequests').filter(function (q) { return q.personId === actor.id && q.date === date && q.kind === a.kind; }).length >= 5) H.fail('BLOCKED', 'This request has been changed too many times today. Call Aakash.');
      checkClashToday(ctx, person, date);
      ctx.db.rows('ShortRequests').forEach(function (q) { // a new one replaces the old one of the same kind
        if (q.personId === actor.id && q.date === date && q.kind === a.kind && (q.status === 'Pending' || q.status === 'Approved')) ctx.db.update('ShortRequests', q.id, { status: 'Replaced' });
      });
      var row = { id: ctx.env.randomId(), personId: actor.id, date: date, kind: a.kind, time: a.time, submittedAt: ctx.now, status: 'Pending', note: '', decidedAt: '', decidedBy: '', decisionReason: '' };
      ctx.db.insert('ShortRequests', row);
      H.audit(ctx, actor.id, 'short.request', row.id, { kind: a.kind, time: a.time });
      H.deciders(ctx).forEach(function (m) {
        H.notify(ctx, m.id, 'approval', person.name + (a.kind === 'late' ? ' asks to come late' : ' asks to leave early'), niceDay(date) + ', ' + a.time, row.id);
      });
      return { id: row.id, minutes: minutes, status: 'Pending' };
    });
  }

  /** Aakash (or Varun) approves or rejects a late / early request. */
  function decideShort(ctx, actor, id, approve, reason) {
    return ctx.env.withLock(function () {
      boss(actor);
      var q = H.find(ctx, 'ShortRequests', id);
      if (!q || q.status !== 'Pending') H.fail('NOT_FOUND', 'This request is not waiting.');
      H.assertOpen(ctx, q.date);
      if (q.personId === actor.id) H.fail('FORBIDDEN', 'Nobody approves their own request.');
      if (!approve && !String(reason || '').trim()) H.fail('REASON', 'A reason is required to reject.');
      // If the person has already arrived or left, the time away has happened: the approval only says it was
      // informed, and the clash rule (which is about letting someone go) has nothing left to stop.
      var happened = ctx.db.rows('DayMinutes').some(function (m) { return m.shortId === id; });
      if (approve && !happened) checkClashToday(ctx, H.find(ctx, 'People', q.personId), q.date, id);
      if (approve && !happened && actor.role !== 'owner') {
        var qd = expectedDay(ctx, H.find(ctx, 'People', q.personId), q.date), qt = hhmmToMin(q.time);
        H.assertNotInWindow(ctx, H.find(ctx, 'People', q.personId), q.date, q.kind === 'late' ? qd.start : qt, q.kind === 'late' ? qt : qd.end);
      }
      ctx.db.update('ShortRequests', id, { status: approve ? 'Approved' : 'Rejected', decidedAt: ctx.now, decidedBy: actor.id, decisionReason: reason || '' });
      // The person may already have arrived or left while this was pending: the day is counted again.
      recountDay(ctx, q.personId, q.date);
      H.audit(ctx, actor.id, approve ? 'short.approve' : 'short.reject', id);
      H.notify(ctx, q.personId, 'decision', (q.kind === 'late' ? 'Late arrival ' : 'Early leaving ') + (approve ? 'approved' : 'not approved'),
        niceDay(q.date) + ', ' + q.time + (reason ? ' \u2014 ' + reason : ''), id);
      return { id: id, status: approve ? 'Approved' : 'Rejected' };
    });
  }
  function niceDay(d) { return d.slice(8) + '-' + d.slice(5, 7); }
  /**
   * Owner 12 Dec 2026: Aakash or Varun gives someone a late arrival / early leaving that the clash rule
   * would stop (two people of Calls away at the same time). A written reason is required; it is logged and
   * the other of the two is told. Staff cannot do this. Varun's restricted times still stop Aakash.
   * An open request of the same kind that day is replaced; the new one is approved at once.
   */
  function overrideShort(ctx, actor, a) {
    return ctx.env.withLock(function () {
      boss(actor);
      var person = H.find(ctx, 'People', a.forPersonId);
      if (!person || person.role === 'owner') H.fail('NOT_FOUND', 'No such staff member.');
      if (person.id === actor.id) H.fail('FORBIDDEN', 'Nobody overrides a rule for himself.');
      var why = String(a.overrideReason || '').trim();
      if (!why) H.fail('REASON', 'Write the reason for the override.');
      var date = a.date || H.today(ctx);
      if (!Cal.isDate(date)) H.fail('BLOCKED', 'Pick an exact date.');
      if (a.kind !== 'late' && a.kind !== 'early') H.fail('BLOCKED', 'Choose late or early.');
      if (!Cal.isTime(a.time)) H.fail('BLOCKED', 'Enter the exact time.');
      if (date < H.today(ctx)) H.fail('BLOCKED', 'This date has passed.');
      if (date > Cal.addDays(H.today(ctx), 14)) H.fail('BLOCKED', 'Only the next 14 days.');
      H.assertOpen(ctx, date);
      var day = expectedDay(ctx, person, date), t = hhmmToMin(a.time);
      if (day.fullLeave) H.fail('BLOCKED', person.name + ' is on leave that day.');
      var minutes = a.kind === 'late' ? t - day.start : day.end - t;
      if (minutes <= 0) H.fail('BLOCKED', a.kind === 'late' ? 'That time is not after the duty start.' : 'That time is not before the duty end.');
      if (minutes > Minutes.DEFAULTS.halfDayAfterMinutes) H.fail('BLOCKED', 'More than 2 hours is a half day. Use "Override a rule (leave)" with a half day.');
      if (punchesToday(ctx, person.id, date, a.kind === 'late' ? 'in' : 'out').length) H.fail('BLOCKED', a.kind === 'late' ? person.name + ' has already checked in.' : person.name + ' has already checked out.');
      if (date === H.today(ctx) && (a.kind === 'late' ? nowMin(ctx) >= t : nowMin(ctx) > t)) H.fail('BLOCKED', 'That time has passed.');
      if (actor.role !== 'owner') H.assertNotInWindow(ctx, person, date, a.kind === 'late' ? day.start : t, a.kind === 'late' ? t : day.end);
      ctx.db.rows('ShortRequests').forEach(function (q) {
        if (q.personId === person.id && q.date === date && q.kind === a.kind && (q.status === 'Pending' || q.status === 'Approved')) ctx.db.update('ShortRequests', q.id, { status: 'Replaced' });
      });
      var note = 'Clash rule overridden by ' + actor.name + ': ' + why;
      var row = { id: ctx.env.randomId(), personId: person.id, date: date, kind: a.kind, time: a.time, submittedAt: ctx.now, status: 'Approved', note: note,
        decidedAt: ctx.now, decidedBy: actor.id, decisionReason: note };
      ctx.db.insert('ShortRequests', row);
      recountDay(ctx, person.id, date);
      H.audit(ctx, actor.id, 'short.override', row.id, { personId: person.id, kind: a.kind, time: a.time, reason: why });
      H.notify(ctx, person.id, 'decision', (a.kind === 'late' ? 'Late arrival' : 'Early leaving') + ' approved', niceDay(date) + ', ' + a.time + ' (entered by ' + actor.name + ')', row.id);
      H.byRole(ctx, 'manager').concat(H.byRole(ctx, 'owner')).forEach(function (m) {
        if (m.id !== actor.id) H.notify(ctx, m.id, 'override', 'Override by ' + actor.name, person.name + ': ' + (a.kind === 'late' ? 'late till ' : 'leaves at ') + a.time + ', ' + niceDay(date) + ' \u2014 ' + why, row.id);
      });
      return { id: row.id, status: 'Approved', minutes: minutes };
    });
  }

  /**
   * Owner 12 Dec 2026: Aakash or Varun can change the time of someone's late / early request
   * (waiting or approved), for example when it was approved for the wrong time. Setting the time is
   * their decision, so a waiting request is approved at the new time. The person is told.
   * The same checks as a new request apply; a longer time away is also checked against the clash rule
   * and (for Aakash) the restricted windows, as an approval is.
   */
  function changeShort(ctx, actor, id, time, reason) {
    return ctx.env.withLock(function () {
      boss(actor);
      var q = H.find(ctx, 'ShortRequests', id);
      if (!q || (q.status !== 'Pending' && q.status !== 'Approved')) H.fail('NOT_FOUND', 'This request cannot be changed.');
      if (q.personId === actor.id) H.fail('FORBIDDEN', 'Nobody changes his own request this way. Send a new request.');
      if (!Cal.isTime(time)) H.fail('BLOCKED', 'Enter the exact time.');
      if (time === q.time) H.fail('BLOCKED', 'That is already the time.');
      H.assertOpen(ctx, q.date);
      var today = H.today(ctx);
      if (q.date < today || ctx.db.rows('DayMinutes').some(function (m) { return m.shortId === id; }) ||
          (q.date === today && punchesToday(ctx, q.personId, q.date, q.kind === 'late' ? 'in' : 'out').length)) {
        H.fail('BLOCKED', q.kind === 'late' ? 'The person has already checked in. Correct the day instead.' : 'The person has already checked out. Correct the day instead.');
      }
      var person = H.find(ctx, 'People', q.personId);
      var day = expectedDay(ctx, person, q.date), t = hhmmToMin(time);
      var minutes = q.kind === 'late' ? t - day.start : day.end - t;
      if (minutes <= 0) H.fail('BLOCKED', q.kind === 'late' ? 'That time is not after the duty start.' : 'That time is not before the duty end.');
      if (minutes > Minutes.DEFAULTS.halfDayAfterMinutes) H.fail('BLOCKED', 'More than 2 hours is a half day. Enter it as a half-day leave.');
      if (q.date === today) {
        if (q.kind === 'late' && nowMin(ctx) >= t) H.fail('BLOCKED', 'That time has passed.');
        if (q.kind === 'early' && nowMin(ctx) > t) H.fail('BLOCKED', 'That time has passed.');
      }
      var oldMinutes = q.kind === 'late' ? hhmmToMin(q.time) - day.start : day.end - hhmmToMin(q.time);
      if (minutes > oldMinutes || q.status === 'Pending') {
        checkClashToday(ctx, person, q.date, id);
        if (actor.role !== 'owner') H.assertNotInWindow(ctx, person, q.date, q.kind === 'late' ? day.start : t, q.kind === 'late' ? t : day.end);
      }
      var why = String(reason || '').trim();
      var note = 'Time changed from ' + q.time + ' to ' + time + ' by ' + actor.name + (why ? ': ' + why : '');
      var patch = { time: time, note: (q.note ? q.note + ' | ' : '') + note, decisionReason: note };
      if (q.status === 'Pending') { patch.status = 'Approved'; patch.decidedAt = ctx.now; patch.decidedBy = actor.id; }
      ctx.db.update('ShortRequests', id, patch);
      recountDay(ctx, q.personId, q.date);
      H.audit(ctx, actor.id, 'short.change', id, { from: q.time, to: time, reason: why });
      H.notify(ctx, q.personId, 'decision', (q.kind === 'late' ? 'Late arrival' : 'Early leaving') + ': time changed to ' + time,
        niceDay(q.date) + ', ' + q.time + ' \u2192 ' + time + ' (' + actor.name + (why ? ': ' + why : '') + ')', id);
      return { id: id, status: 'Approved', time: time, minutes: minutes };
    });
  }

  function activeShort(ctx, personId, date, kind) {
    return ctx.db.rows('ShortRequests').filter(function (q) { return q.personId === personId && q.date === date && q.kind === kind && (q.status === 'Pending' || q.status === 'Approved'); })[0];
  }

  // ---------- Check-in / check-out ----------

  function checkIn(ctx, actor, a) {
    return ctx.env.withLock(function () {
      a = a || {};
      var person = H.find(ctx, 'People', actor.id), date = H.today(ctx);
      if (punchesToday(ctx, actor.id, date, 'in').length) H.fail('BLOCKED', 'You have already checked in today.');
      var day = expectedDay(ctx, person, date);
      // Owner 17 Dec 2026: on a delivery day the check-in is allowed anywhere and at any time, but never without the location.
      var onDelivery = Delivery.isOn(ctx, actor.id, date);
      // (24 Dec 2026: not for a check-in that Aakash / Varun enter by hand - the phone or camera failed, so there is no reading.
      //  Before, a hand entry on a delivery day was refused with "Location is off", and the person stayed absent.)
      if (onDelivery && !a.byHand && !Delivery.hasLocation(a)) H.fail('LOCATION', 'Location is off or not allowed. On a delivery day you cannot check in without location. With no check-in, the day counts as leave without notice (absent).');
      var where = onDelivery ? { flag: ['delivery'], distance: '' } : placeOf(ctx, a), flag = where.flag, distance = where.distance;
      if (day.fullLeave || Cal.isRosterOff(person, date) || H.closedSet(ctx)[date]) flag.push('off-day');
      var punch = { id: ctx.env.randomId(), personId: actor.id, date: date, kind: 'in', at: ctx.now, photoId: a.photoId || '',
        lat: a.lat === undefined ? '' : a.lat, lng: a.lng === undefined ? '' : a.lng, accuracy: a.accuracy === undefined ? '' : a.accuracy,
        distance: distance, deviceId: actor.deviceId || '', flag: flag.join(','), note: '', thumbId: a.thumbId || '', dress: null, dressDecision: '', enteredBy: '' };
      // Owner 30 Nov 2026: the automatic dress check is switched OFF (not reliable). Varun / Aakash check the dress by
      // hand and record it as a manual violation ("Dress"). A result still sent by an old app is ignored.
      if (DRESS_CHECK_ON && a.dress && !person.dressExempt && Cal.weekday(date) !== 0) {
        punch.dress = cleanDress(a.dress);
        if (dressIssues(punch.dress).length) H.deciders(ctx).forEach(function (m) {
          H.notify(ctx, m.id, 'dress', 'Dress check: ' + person.name, 'Possible issue: ' + dressIssues(punch.dress).join(', ') + '. Confirm or dismiss.', punch.id);
        });
      }
      ctx.db.insert('Punches', punch);

      recountDay(ctx, actor.id, date);
      var counted = ctx.db.rows('DayMinutes').filter(function (m) { return m.personId === actor.id && m.date === date && m.kind === 'late' && m.minutes > 0; })[0] || null;
      var late = counted ? counted.minutes : (onDelivery || !dayCounts(ctx, actor.id, date)) ? 0 : Math.min(uncovered(day.start, nowMin(ctx), day.win), uncovered(day.start, day.end, day.win));
      H.audit(ctx, actor.id, 'punch.in', punch.id, { late: late, flag: punch.flag });
      return { id: punch.id, at: ctx.now, lateMinutes: Math.max(0, late), informed: counted ? counted.informed : null, flag: punch.flag, distance: distance };
    });
  }

  /** Where a check-in or check-out photo was taken: cleans the phone's reading and compares it with the shop point. */
  function placeOf(ctx, a) {
    var flag = [], distance = '';
    var shop = setting(ctx, 'shopPoint');
    var num = function (v, max) { return typeof v === 'number' && isFinite(v) && Math.abs(v) <= max; };
    var located = num(a.lat, 90) && num(a.lng, 180);
    if (!located) { a.lat = ''; a.lng = ''; }               // anything that is not a real reading is "no location"
    if (!(typeof a.accuracy === 'number' && isFinite(a.accuracy) && a.accuracy >= 0)) a.accuracy = '';
    if (shop && located) {
      var pt = null; try { pt = JSON.parse(shop); } catch (e) { pt = null; } // a cell damaged by hand must not stop every check-in
      if (pt && typeof pt.lat === 'number' && typeof pt.lng === 'number') {
        distance = distanceM(pt.lat, pt.lng, a.lat, a.lng);
        // Owner 17 Dec 2026: alerts came for people standing in the shop. A phone reading of "60 m, give or take
        // 40 m" may well be inside: the error the phone itself reports is allowed, up to 30 m on top of the 50 m.
        var credit = a.accuracy === '' ? 0 : Math.min(a.accuracy, ACCURACY_CREDIT_M);
        if (distance > SHOP_RADIUS_M + credit) flag.push('outside-shop-area');
      } else flag.push('shop-location-not-set');
    } else if (shop) flag.push('no-location');
    return { flag: flag, distance: distance };
  }

  function checkOut(ctx, actor, a) {
    return ctx.env.withLock(function () {
      var person = H.find(ctx, 'People', actor.id), date = H.today(ctx);
      if (!punchesToday(ctx, actor.id, date, 'in').length) H.fail('BLOCKED', 'Check in first.');
      if (punchesToday(ctx, actor.id, date, 'out').length) H.fail('BLOCKED', 'You have already checked out today.');
      var open = ctx.db.rows('Outings').filter(function (o) { return o.personId === actor.id && o.date === date && o.status === 'Approved'; })[0];
      if (open) H.fail('BLOCKED', 'You are marked as out. Tap I’m back first.');
      var day = expectedDay(ctx, person, date);
      a = a || {};
      var where = Delivery.isOn(ctx, actor.id, date) ? { flag: ['delivery'], distance: '' } : placeOf(ctx, a);
      var punch = { id: ctx.env.randomId(), personId: actor.id, date: date, kind: 'out', at: ctx.now, photoId: a.photoId || '', lat: a.lat === undefined ? '' : a.lat,
        lng: a.lng === undefined ? '' : a.lng, accuracy: a.accuracy === undefined ? '' : a.accuracy, distance: where.distance, deviceId: actor.deviceId || '', flag: where.flag.join(','), note: '' };
      ctx.db.insert('Punches', punch);
      // Owner 17 Dec 2026 (fewer alerts): a check-out away from the shop or with the location off is no longer an alert of its own.
      // It is shown in "Today at GJ" (with the photo) and listed in the one daily summary.
      var now = nowMin(ctx), early = uncovered(now, day.end, day.win);
      recountDay(ctx, actor.id, date);
      H.audit(ctx, actor.id, 'punch.out', punch.id, { early: Math.max(0, early) });
      return { id: punch.id, at: ctx.now, earlyMinutes: Math.max(0, early), flag: punch.flag, distance: where.distance };
    });
  }

  var DRESS_PARTS = { top: 'top not white', trousers: 'trousers not black', shoes: 'shoes not black', belt: 'belt not seen' };
  function cleanDress(d) {
    var out = {};
    Object.keys(DRESS_PARTS).forEach(function (k) { out[k] = d[k] === 'ok' || d[k] === 'issue' ? d[k] : 'unknown'; });
    return out;
  }
  /** Belt is a weak signal, so it is shown as a hint but never raises a flag on its own. */
  var DRESS_CHECK_ON = false;
  function dressIssues(d) {
    return ['top', 'trousers', 'shoes'].filter(function (k) { return d && d[k] === 'issue'; }).map(function (k) { return DRESS_PARTS[k]; });
  }

  /** Aakash confirms (uses the dress grace, then a violation) or dismisses with 1 tap. Never automatic. */
  function decideDress(ctx, actor, punchId, confirm, recordIncident) {
    return ctx.env.withLock(function () {
      boss(actor);
      var p = H.find(ctx, 'Punches', punchId);
      if (!p || !p.dress || p.dressDecision || !dressIssues(p.dress).length) H.fail('NOT_FOUND', 'Nothing to decide.');
      H.assertOpen(ctx, p.date);
      var result = { id: punchId, decision: 'dismissed' };
      if (confirm) result = Object.assign({ decision: 'confirmed' }, recordIncident(ctx, actor, { personId: p.personId, item: 'dress', date: p.date, note: 'Dress check: ' + dressIssues(p.dress).join(', '), photoId: p.photoId }));
      ctx.db.update('Punches', punchId, { dressDecision: confirm ? 'confirmed' : 'dismissed' });
      H.audit(ctx, actor.id, confirm ? 'dress.confirm' : 'dress.dismiss', punchId);
      return result;
    });
  }

  /**
   * Owner 19 Dec 2026: Aakash may enter a check-in for a person only once a calendar month, and a check-out only
   * twice a month (owner 21 Dec 2026; separately). Varun is not limited. Entries Aakash made earlier in the month count.
   */
  function assertManualQuota(ctx, actor, person, date, kind) {
    if (actor.role !== 'manager') return;
    var month = date.slice(0, 7);
    var managers = {}; ctx.db.rows('People').forEach(function (p) { if (p.role === 'manager') managers[p.id] = 1; });
    // Owner 21 Dec 2026: check-out twice a month (check-in stays once).
    var limit = kind === 'out' ? 2 : 1;
    var usedAll = ctx.db.rows('Punches').filter(function (x) {
      return x.personId === person.id && x.kind === kind && x.date.slice(0, 7) === month && managers[x.enteredBy] && String(x.flag || '').indexOf('entered-by-manager') !== -1;
    });
    var used = usedAll[usedAll.length - 1];
    if (usedAll.length >= limit) H.fail('BLOCKED', 'A ' + (kind === 'in' ? 'check-in' : 'check-out') + ' for ' + person.name + ' was already entered by hand ' + (limit === 1 ? 'this month' : limit + ' times this month') + ' (last ' +
      used.date.slice(8) + '-' + used.date.slice(5, 7) + '). Aakash can do it only ' + (limit === 1 ? 'once' : 'twice') + ' a month per person. Ask Varun.');
  }

  /** When a phone or camera fails: Aakash enters the check-in, labelled "entered by Aakash", with a reason. */
  function manualCheckIn(ctx, actor, a) {
    return ctx.env.withLock(function () {
      boss(actor);
      var person = H.find(ctx, 'People', a.personId), date = a.date || H.today(ctx);
      if (!person || person.role !== 'staff') H.fail('NOT_FOUND', 'Choose a staff member.');
      if (!Cal.isDate(date) || date > H.today(ctx)) H.fail('BLOCKED', 'Pick the date.');
      H.assertOpen(ctx, date);
      if (!String(a.reason || '').trim()) H.fail('REASON', 'Write why the person could not check in.');
      if (!Cal.isTime(a.time)) H.fail('BLOCKED', 'Enter the exact arrival time.');
      if (punchesToday(ctx, a.personId, date, 'in').length) H.fail('BLOCKED', 'Already checked in today.');
      assertManualQuota(ctx, actor, person, date, 'in');
      var at = Core.toMs(date, a.time);
      if (at > ctx.now) H.fail('BLOCKED', 'The time cannot be in the future.');
      // The person was at work: an absence the evening job has already recorded for that day is taken back.
      ctx.db.rows('LeaveRequests').forEach(function (x) {
        if (x.personId !== person.id || x.route !== 'system' || x.dates.indexOf(date) === -1 || x.status === 'Cancelled') return;
        ctx.db.update('LeaveRequests', x.id, { status: 'Cancelled', decisionReason: 'Check-in entered by ' + actor.name, decidedBy: actor.id, decidedAt: ctx.now,
          history: H.hist(x.history, [{ at: ctx.now, by: actor.id, action: 'absence taken back (check-in entered)' }]) });
      });
      var asThen = { db: ctx.db, env: ctx.env, now: at, stampNow: ctx.now };
      var r = checkIn(asThen, { id: person.id, name: person.name, role: 'staff', deviceId: '' }, { byHand: true });
      ctx.db.update('Punches', r.id, { enteredBy: actor.id, note: 'Entered by ' + actor.name + ': ' + String(a.reason).trim(), flag: 'entered-by-manager' });
      H.syncLeaveViolations(ctx, person.id);
      H.audit(ctx, actor.id, 'punch.manual', r.id, { personId: a.personId, time: a.time, reason: a.reason });
      return { id: r.id, lateMinutes: r.lateMinutes };
    });
  }

  /** A forgotten check-out: Aakash enters the time the person left, with a reason. Labelled "entered by". */
  function manualCheckOut(ctx, actor, a) {
    return ctx.env.withLock(function () {
      boss(actor);
      var person = H.find(ctx, 'People', a.personId), date = a.date || H.today(ctx);
      if (!person) H.fail('NOT_FOUND', 'Choose a person.');
      if (!Cal.isDate(date) || date > H.today(ctx)) H.fail('BLOCKED', 'Pick the date.');
      H.assertOpen(ctx, date);
      if (!String(a.reason || '').trim()) H.fail('REASON', 'Write why the check-out is entered by hand.');
      if (!Cal.isTime(a.time)) H.fail('BLOCKED', 'Enter the exact time the person left.');
      var pin = punchesToday(ctx, a.personId, date, 'in')[0];
      if (!pin) H.fail('BLOCKED', 'There is no check-in on that day.');
      if (punchesToday(ctx, a.personId, date, 'out').length) H.fail('BLOCKED', 'Already checked out on that day.');
      assertManualQuota(ctx, actor, person, date, 'out');
      var at = Core.toMs(date, a.time);
      if (at > ctx.now || at < pin.at) H.fail('BLOCKED', 'The time must be after the check-in and not in the future.');
      var r = checkOut({ db: ctx.db, env: ctx.env, now: at, stampNow: ctx.now }, { id: person.id, name: person.name, role: person.role, deviceId: '' }, { byHand: true });
      ctx.db.update('Punches', r.id, { enteredBy: actor.id, note: 'Entered by ' + actor.name + ': ' + String(a.reason).trim(), flag: 'entered-by-manager' });
      H.audit(ctx, actor.id, 'punch.manual-out', r.id, { personId: a.personId, date: date, time: a.time, reason: a.reason });
      return { id: r.id, earlyMinutes: r.earlyMinutes };
    });
  }

  /** People checked in today and not yet checked out: who can be sent home early. */
  function inShopNow(ctx, actor) {
    boss(actor);
    var date = H.today(ctx), names = {};
    ctx.db.rows('People').forEach(function (p) { names[p.id] = p.name; });
    return ctx.db.rows('Punches').filter(function (x) { return x.date === date && x.kind === 'in'; })
      .filter(function (x) { return !punchesToday(ctx, x.personId, date, 'out').length; })
      .map(function (x) { return { personId: x.personId, name: names[x.personId] || x.personId, inAt: x.at }; });
  }

  /**
   * Owner, 26 Nov 2026: Varun or Aakash let people go before duty end (the shop closes early, etc.).
   * They are checked out now, with no photo; the minutes before duty end are NOT counted for them
   * (no early minutes, nothing from the 2-hour bank, no violation), because it was the boss's decision.
   */
  function sendHomeEarly(ctx, actor, a) {
    return ctx.env.withLock(function () {
      boss(actor);
      var reason = String(a.reason || '').trim();
      if (!reason) H.fail('REASON', 'Write why they are going early (for example: Shop closing early).');
      var ids = Array.isArray(a.personIds) ? a.personIds.filter(function (x) { return typeof x === 'string'; }) : [];
      if (!ids.length) H.fail('BLOCKED', 'Choose at least one person.');
      if (ids.length > 50) H.fail('BLOCKED', 'Too many people.');
      var date = H.today(ctx);
      H.assertOpen(ctx, date);
      var done = [], skipped = [];
      ids.forEach(function (pid) {
        var person = H.find(ctx, 'People', pid);
        var isOut = person && ctx.db.rows('Outings').some(function (o) { return o.personId === pid && o.date === date && o.status === 'Approved'; });
        if (!person || isOut || !punchesToday(ctx, pid, date, 'in').length || punchesToday(ctx, pid, date, 'out').length) { skipped.push(person ? person.name + (isOut ? ' (marked as out)' : '') : pid); return; }
        var r = checkOut(ctx, { id: person.id, name: person.name, role: person.role, deviceId: '' }, { byHand: true });
        ctx.db.update('Punches', r.id, { enteredBy: actor.id, flag: 'sent-home-early', note: 'Sent home early by ' + actor.name + ': ' + reason });
        recountDay(ctx, pid, date);
        H.notify(ctx, pid, 'checkout', 'Checked out early by ' + actor.name,
          'You were checked out at ' + minToHhmm(nowMin(ctx)) + ' (' + reason + '). These minutes are not counted against you.', r.id);
        done.push(person.name);
      });
      H.audit(ctx, actor.id, 'punch.sent-home-early', date, { personIds: ids, reason: reason, done: done, skipped: skipped });
      return { done: done, skipped: skipped };
    });
  }

  /**
   * A check-out tapped by mistake: Aakash takes it back, with a reason. Nothing is deleted: the
   * check-out is kept as "void", its minutes are set to 0, and the person can check out again.
   */
  function undoCheckOut(ctx, actor, a) {
    return ctx.env.withLock(function () {
      boss(actor);
      var date = a.date || H.today(ctx);
      if (!Cal.isDate(date) || date > H.today(ctx)) H.fail('BLOCKED', 'Pick the date.');
      H.assertOpen(ctx, date);
      if (!String(a.reason || '').trim()) H.fail('REASON', 'Write why the check-out is taken back.');
      var out = punchesToday(ctx, a.personId, date, 'out')[0];
      if (!out) H.fail('NOT_FOUND', 'There is no check-out on that day.');
      ctx.db.update('Punches', out.id, { kind: 'out-void', note: 'Taken back by ' + actor.name + ': ' + String(a.reason).trim() });
      recountDay(ctx, a.personId, date);
      H.audit(ctx, actor.id, 'punch.undo-out', out.id, { personId: a.personId, date: date, reason: a.reason });
      H.notify(ctx, a.personId, 'decision', 'Check-out taken back', niceDay(date) + ': you are checked in again. Check out when you leave.', out.id);
      return { id: out.id };
    });
  }

  /**
   * Aakash or Varun takes back a check-in tapped by mistake (wrong person, wrong day, a test). The check-out of that
   * day goes with it; nothing is deleted (the punches are marked void) and the day is counted again.
   */
  function undoCheckIn(ctx, actor, a) {
    return ctx.env.withLock(function () {
      boss(actor);
      var date = a.date || H.today(ctx);
      if (!Cal.isDate(date) || date > H.today(ctx)) H.fail('BLOCKED', 'Pick the date.');
      H.assertOpen(ctx, date);
      if (!String(a.reason || '').trim()) H.fail('REASON', 'Write why the check-in is taken back.');
      var pin = punchesToday(ctx, a.personId, date, 'in')[0];
      if (!pin) H.fail('NOT_FOUND', 'There is no check-in on that day.');
      ctx.db.update('Punches', pin.id, { kind: 'in-void' });
      punchesToday(ctx, a.personId, date, 'out').forEach(function (p) { ctx.db.update('Punches', p.id, { kind: 'out-void' }); });
      recountDay(ctx, a.personId, date);
      H.audit(ctx, actor.id, 'punch.undo-in', pin.id, { personId: a.personId, date: date, reason: String(a.reason).trim() });
      H.notify(ctx, a.personId, 'decision', 'Check-in taken back', niceDay(date) + ': your check-in was taken back by ' + actor.name + '. ' + String(a.reason).trim(), pin.id);
      return { id: pin.id };
    });
  }

  /** The person withdraws a late / early request before it takes effect. */
  function cancelShort(ctx, actor, id) {
    return ctx.env.withLock(function () {
      var q = H.find(ctx, 'ShortRequests', id), today = H.today(ctx);
      if (!q || q.personId !== actor.id || (q.status !== 'Pending' && q.status !== 'Approved')) H.fail('NOT_FOUND', 'Nothing to cancel.');
      var used = q.date < today || (q.date === today && punchesToday(ctx, actor.id, today, q.kind === 'late' ? 'in' : 'out').length > 0);
      if (used) H.fail('BLOCKED', 'This request has already been used.');
      ctx.db.update('ShortRequests', id, { status: 'Cancelled', decisionReason: 'Cancelled by ' + actor.name });
      H.audit(ctx, actor.id, 'short.cancel', id);
      H.deciders(ctx).forEach(function (m) { H.notify(ctx, m.id, 'approval', actor.name + ' cancelled a ' + (q.kind === 'late' ? 'late arrival' : 'early leaving') + ' request', niceDay(q.date) + ', ' + q.time, id); });
      return { id: id, status: 'Cancelled' };
    });
  }

  /** Aakash has looked at an automatic absence and leaves it as it is: it no longer waits in Approvals. */
  function keepAbsent(ctx, actor, id) {
    return ctx.env.withLock(function () {
      boss(actor);
      var r = H.find(ctx, 'LeaveRequests', id);
      if (!r || r.status !== H.ABSENT) H.fail('NOT_FOUND', 'Not an unannounced absence.');
      ctx.db.update('LeaveRequests', id, { decidedBy: actor.id, decidedAt: ctx.now, decisionReason: 'Kept as absent', history: H.hist(r.history, [{ at: ctx.now, by: actor.id, action: 'kept as absent' }]) });
      H.audit(ctx, actor.id, 'absent.keep', id);
      return { id: id };
    });
  }

  // ---------- Going out (owner's flow, handoff 3.8) ----------

  function goingOut(ctx, actor, a) {
    return ctx.env.withLock(function () {
      var person = H.find(ctx, 'People', actor.id), date = H.today(ctx);
      if (typeof a.reason !== 'string' || !a.reason.trim()) H.fail('BLOCKED', 'Write the reason.');
      if (!(typeof a.expectedMinutes === 'number' && a.expectedMinutes > 0 && a.expectedMinutes <= 600)) H.fail('BLOCKED', 'Enter the expected minutes.');
      if (!punchesToday(ctx, actor.id, date, 'in').length || punchesToday(ctx, actor.id, date, 'out').length) H.fail('BLOCKED', 'You are not checked in.');
      var busy = ctx.db.rows('Outings').some(function (o) { return o.personId === actor.id && o.date === date && (o.status === 'Pending' || o.status === 'Approved'); });
      if (busy) H.fail('BLOCKED', 'You already have an open going-out request.');
      H.assertNotInWindow(ctx, person, date, nowMin(ctx), nowMin(ctx) + (+a.expectedMinutes));
      checkClashToday(ctx, person, date);
      var row = { id: ctx.env.randomId(), personId: actor.id, date: date, reason: String(a.reason).trim(), expectedMinutes: +a.expectedMinutes,
        requestedAt: ctx.now, status: 'Pending', approvedAt: '', approvedBy: '', decisionReason: '', backAt: '', confirmedAt: '',
        confirmedBy: '', correctedBackAt: '', minutes: '', remindedAt: '' };
      ctx.db.insert('Outings', row);
      H.audit(ctx, actor.id, 'out.request', row.id);
      H.deciders(ctx).forEach(function (m) { H.notify(ctx, m.id, 'out', 'Going out: ' + person.name, row.reason + ' (' + row.expectedMinutes + ' min)', row.id); });
      return { id: row.id, status: 'Pending' };
    });
  }

  function boss(actor) { if (actor.role === 'staff') H.fail('FORBIDDEN', 'Only Aakash or Varun.'); }

  function decideOuting(ctx, actor, id, approve, reason) {
    return ctx.env.withLock(function () {
      boss(actor);
      var o = H.find(ctx, 'Outings', id);
      if (!o || o.status !== 'Pending') H.fail('NOT_FOUND', 'This request is not waiting.');
      if (o.personId === actor.id) H.fail('FORBIDDEN', 'Nobody approves their own request.');
      if (!approve && !String(reason || '').trim()) H.fail('REASON', 'A reason is required to reject.');
      if (approve && punchesToday(ctx, o.personId, o.date, 'out').length) H.fail('BLOCKED', 'This person has already checked out for the day. Reject the request.');
      if (approve) checkClashToday(ctx, H.find(ctx, 'People', o.personId), o.date, id);
      if (approve && actor.role !== 'owner') H.assertNotInWindow(ctx, H.find(ctx, 'People', o.personId), o.date, nowMin(ctx), nowMin(ctx) + (+o.expectedMinutes || 1));
      // The outing clock starts at the approval time.
      ctx.db.update('Outings', id, approve ? { status: 'Approved', approvedAt: ctx.now, approvedBy: actor.id }
        : { status: 'Rejected', approvedBy: actor.id, decisionReason: reason });
      H.audit(ctx, actor.id, approve ? 'out.approve' : 'out.reject', id);
      H.notify(ctx, o.personId, 'out', approve ? 'Going out approved' : 'Going out not approved', approve ? 'Tap I’m back when you return.' : reason, id);
      return { id: id, status: approve ? 'Approved' : 'Rejected' };
    });
  }

  /** Minutes of an outing that fall inside the person's duty hours (time after duty end is their own). */
  function outingMinutes(o, backAt, ctx) {
    var end = backAt, start = o.approvedAt, p = ctx ? H.find(ctx, 'People', o.personId) : null;
    if (p) {
      var day = expectedDay(ctx, p, o.date); // the person's own time before duty start and after duty end is not counted
      end = Math.min(backAt, Core.toMs(o.date, minToHhmm(day.end))); start = Math.max(o.approvedAt, Core.toMs(o.date, minToHhmm(day.start)));
    }
    return Math.max(0, Math.floor((end - start) / 60000));
  }

  /** Staff taps "I'm back". The counted time ends at THIS tap, not at Aakash's confirmation. */
  function imBack(ctx, actor, id) {
    return ctx.env.withLock(function () {
      var o = H.find(ctx, 'Outings', id);
      if (!o || o.personId !== actor.id || o.status !== 'Approved') H.fail('NOT_FOUND', 'No open outing.');
      var minutes = outingMinutes(o, ctx.now, ctx);
      ctx.db.update('Outings', id, { status: 'Back', backAt: ctx.now, minutes: minutes });
      recountDay(ctx, actor.id, o.date);
      H.audit(ctx, actor.id, 'out.back', id, { minutes: minutes });
      H.deciders(ctx).forEach(function (m) { H.notify(ctx, m.id, 'out', H.find(ctx, 'People', actor.id).name + ' is back', minutes + ' min. Please confirm.', id); });
      return { id: id, minutes: minutes };
    });
  }

  /** Aakash confirms. He may correct the back time (HH:MM); the correction is logged. */
  function confirmBack(ctx, actor, id, correctedTime) {
    return ctx.env.withLock(function () {
      boss(actor);
      var o = H.find(ctx, 'Outings', id);
      if (o) H.assertOpen(ctx, o.date);
      if (o && o.status === 'Approved') {
        // The person never tapped "I'm back": Aakash closes the outing with the time they returned.
        if (!Cal.isTime(correctedTime)) H.fail('BLOCKED', 'Enter the exact time the person came back.');
        var back = Core.toMs(o.date, correctedTime);
        if (back < o.approvedAt || back > ctx.now) H.fail('BLOCKED', 'That time is outside the outing.');
        var mins = outingMinutes(o, back, ctx);
        ctx.db.update('Outings', id, { status: 'Confirmed', backAt: back, correctedBackAt: back, minutes: mins, confirmedAt: ctx.now, confirmedBy: actor.id });
        recountDay(ctx, o.personId, o.date);
        H.audit(ctx, actor.id, 'out.close', id, { back: back, minutes: mins });
        H.notify(ctx, o.personId, 'out', 'Going out closed by ' + actor.name, mins + ' min counted (back at ' + correctedTime + ').', id);
        return { id: id, status: 'Confirmed', minutes: mins };
      }
      if (!o || o.status !== 'Back') H.fail('NOT_FOUND', 'Nothing to confirm.');
      var patch = { status: 'Confirmed', confirmedAt: ctx.now, confirmedBy: actor.id };
      if (correctedTime) {
        if (!Cal.isTime(correctedTime)) H.fail('BLOCKED', 'Enter the exact time.');
        var corrected = Core.toMs(o.date, correctedTime);
        if (corrected < o.approvedAt || corrected > ctx.now) H.fail('BLOCKED', 'That time is outside the outing.');
        patch.correctedBackAt = corrected; patch.minutes = outingMinutes(o, corrected, ctx);
        H.audit(ctx, actor.id, 'out.correct', id, { from: o.backAt, to: corrected });
      }
      ctx.db.update('Outings', id, patch);
      recountDay(ctx, o.personId, o.date);
      H.audit(ctx, actor.id, 'out.confirm', id);
      return { id: id, status: 'Confirmed', minutes: patch.minutes === undefined ? o.minutes : patch.minutes };
    });
  }

  var REMIND_GAP_MS = 10 * 60000;
  function remindBack(ctx, actor, id) {
    return ctx.env.withLock(function () {
      var o = H.find(ctx, 'Outings', id);
      if (!o || o.personId !== actor.id || o.status !== 'Back') H.fail('NOT_FOUND', 'Nothing to remind.');
      if (o.remindedAt && ctx.now - o.remindedAt < REMIND_GAP_MS) H.fail('BLOCKED', 'A reminder was sent a few minutes ago.');
      ctx.db.update('Outings', id, { remindedAt: ctx.now });
      H.deciders(ctx).forEach(function (m) { H.notify(ctx, m.id, 'out', 'Reminder: confirm ' + H.find(ctx, 'People', actor.id).name + ' is back', '', id); });
      return { ok: true };
    });
  }

  /**
   * A leave was granted for a day on which the person had already checked in or out (the request was
   * still waiting at that moment). The late / early minutes of that day are worked out again against
   * the day as it stands now; nothing is deleted, a row that no longer counts is set to 0 with a note.
   */
  /**
   * What one day costs, worked out from the facts alone: the check-in and check-out, the outings, the late /
   * early requests, and the leave of that day AS IT STANDS NOW. Nothing here depends on which tap came first.
   */
  function deriveDay(ctx, person, date) {
    var out = [], id = person.id;
    var pin = punchesToday(ctx, id, date, 'in')[0], pout = punchesToday(ctx, id, date, 'out')[0];
    if (!pin) return out;
    var day = expectedDay(ctx, person, date), counts = dayCounts(ctx, id, date);
    var minOf = function (p) { var d = new Date(p.at + H.IST_OFFSET_MS); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
    // Owner 17 Dec 2026: a delivery day has no late and no early. The time worked (check-in to check-out) short of the
    // day's duty time is cut, minute for minute; more time is not overtime. Nothing is counted before the check-out.
    if (counts && Delivery.isOn(ctx, id, date)) {
      if (pout && String(pout.flag || '').indexOf('sent-home-early') === -1) {
        var due = uncovered(day.start, day.end, day.win), worked = Math.max(0, Math.round((pout.at - pin.at) / 60000));
        var short = Math.max(0, due - worked);
        out.push({ kind: 'delivery', minutes: short, informed: true, statedMinutes: '', source: pout.id, shortId: '' });
      }
      return out;
    }
    if (counts) {
      var cin = minOf(pin), late = Math.min(uncovered(day.start, cin, day.win), uncovered(day.start, day.end, day.win));
      if (late > Minutes.DEFAULTS.lateGraceMinutes) {
        var q = activeShort(ctx, id, date, 'late');
        // "Informed" only if it was applied before duty start AND Aakash approved it. Still pending: not informed for now.
        var inTime = !!q && q.submittedAt < Core.toMs(date, minToHhmm(day.start));
        var told = inTime && q.status === 'Approved', byLeave = knownByLeave(ctx, id, date, day.start, cin, pin.at);
        // Told by an approved request: informed up to the stated time. Covered by a leave taken back that day: informed for the hours the leave covered.
        var statedMin = told ? hhmmToMin(q.time) - day.start : (inTime ? hhmmToMin(q.time) - day.start : '');
        if (byLeave) statedMin = byLeave === Infinity ? (told ? statedMin : '') : Math.max(told ? statedMin : 0, Math.min(late, byLeave));
        out.push({ kind: 'late', minutes: late, informed: told || byLeave > 0, statedMinutes: statedMin, source: pin.id, shortId: inTime && q.status === 'Pending' ? q.id : '' });
      }
      if (pout && String(pout.flag || '').indexOf('sent-home-early') === -1) { // sent home early by Varun / Aakash: nothing counted
        var cout = minOf(pout), early = uncovered(cout, day.end, day.win);
        if (early > 0) {
          var e = activeShort(ctx, id, date, 'early');
          if (e && !(e.submittedAt < pout.at)) e = null; // sent after the leaving: it cannot make the leaving informed
          var stated = e ? hhmmToMin(e.time) : null;
          var ok = !!e && e.status === 'Approved', wait = e && e.status === 'Pending' ? e.id : '';
          var known = knownByLeave(ctx, id, date, cout, day.end, pout.at), pieces = [];
          if (e && ok && cout < stated) { // approved, but left before the stated time: the extra minutes are not informed
            if (uncovered(stated, day.end, day.win) > 0) pieces.push([uncovered(stated, day.end, day.win), true, '']);
            if (uncovered(cout, stated, day.win) > 0) pieces.push([uncovered(cout, stated, day.win), false, '']);
          } else pieces.push([early, ok, wait]); // one leaving = one row while nothing is approved (pending counts as not informed for now)
          if (known === Infinity) pieces = pieces.map(function (p) { return [p[0], true, p[2]]; });
          else if (known > 0 && pieces.length === 1 && !pieces[0][1] && known < early) pieces = [[known, true, ''], [early - known, false, wait]];
          else if (known > 0 && pieces.length === 1) pieces = [[pieces[0][0], true, pieces[0][2]]];
          known = false;
          pieces.forEach(function (p) { out.push({ kind: 'early', minutes: p[0], informed: p[1] || known, statedMinutes: '', source: pout.id, shortId: p[2] }); });
        }
      }
    }
    // Going out: counted on a working day only (a full-leave day, a roster Sunday off and a closed day cost nothing).
    ctx.db.rows('Outings').forEach(function (o) {
      if (o.personId !== id || o.date !== date || !(o.status === 'Back' || o.status === 'Confirmed') || !(o.minutes > 0)) return;
      out.push({ kind: 'out', minutes: counts ? o.minutes : 0, informed: true, statedMinutes: '', source: o.id, shortId: '' });
    });
    return out;
  }

  /**
   * The minute rows of one day are made to say exactly what deriveDay says. It runs after EVERY change that can
   * touch a day (a tap, a decision, a leave granted / cancelled / edited / shortened, a closed day, a rule change),
   * so the same facts always give the same count. Rows are never deleted: one that no longer counts is set to 0.
   */
  function recountDay(ctx, personId, date) {
    if (H.lockedMonths(ctx)[Cal.monthKey(date)]) return; // a locked month is never counted again
    var person = H.find(ctx, 'People', personId);
    if (!person) return;
    var want = deriveDay(ctx, person, date);
    var have = ctx.db.rows('DayMinutes').filter(function (m) { return m.personId === personId && m.date === date; });
    var touched = false, used = {};
    var same = function (m, w) { return m.minutes === w.minutes && !!m.informed === !!w.informed && String(m.statedMinutes === undefined || m.statedMinutes === null ? '' : m.statedMinutes) === String(w.statedMinutes) && (m.source || '') === w.source && (m.shortId || '') === w.shortId; };
    want.forEach(function (w) {
      // An outing keeps its own row; late / early rows are reused in order (their violations hang on the row).
      var row = have.filter(function (m) { return !used[m.id] && m.kind === w.kind && (w.kind !== 'out' || m.source === w.source); })[0];
      if (!row) {
        if (!(w.minutes > 0)) return;
        var made = addDayMinutes(ctx, personId, date, w.kind, w.minutes, w.informed, w.statedMinutes === '' ? undefined : w.statedMinutes, w.source, w.shortId);
        used[made.id] = 1; touched = true; return;
      }
      used[row.id] = 1;
      if (!same(row, w)) { ctx.db.update('DayMinutes', row.id, { minutes: w.minutes, informed: w.informed, statedMinutes: w.statedMinutes, source: w.source, shortId: w.shortId, note: w.minutes > 0 ? '' : 'Not counted on this day' }); touched = true; }
    });
    have.forEach(function (m) { if (!used[m.id] && m.minutes > 0) { ctx.db.update('DayMinutes', m.id, { minutes: 0, note: 'Not counted: the day was counted again' }); touched = true; } });
    if (touched) syncViolations(ctx, personId, Cal.monthKey(date));
  }
  H.hooks.recountDay = recountDay;
  H.hooks.endOfDay = function (ctx, date) { return endOfDay(ctx, date); };
  H.hooks.syncViolations = function (ctx, personId, monthKey) { return syncViolations(ctx, personId, monthKey); };

  // ---------- Month calculation ----------

  /** Days on which the total away time is over 2 hours become a half day (or a full day over 4 h 30 min). */
  /** Only the first short outing (15 min or less) of a day is free; the other short outings of that day are counted. */
  function markFreeOuting(ctx, events) {
    var at = {}; ctx.db.rows('Outings').forEach(function (o) { at[o.id] = o.approvedAt || o.requestedAt || 0; });
    var byDay = {}, notFree = {};
    events.forEach(function (e) { if (e.kind === 'out' && e.minutes > 0 && e.minutes <= Minutes.DEFAULTS.outFreeMinutes) (byDay[e.date] = byDay[e.date] || []).push(e); });
    Object.keys(byDay).forEach(function (d) {
      byDay[d].sort(function (a, b) { return (at[a.source] || 0) - (at[b.source] || 0); }).forEach(function (e, i) { if (i > 0) notFree[e.id] = true; });
    });
    return notFree; // ids of rows, never written into the rows themselves
  }
  function splitDays(rows) {
    var byDate = {};
    rows.forEach(function (m) { (byDate[m.date] = byDate[m.date] || []).push(m); });
    var events = [], converted = [];
    Object.keys(byDate).sort().forEach(function (date) {
      var total = byDate[date].reduce(function (s, m) { return s + m.minutes; }, 0);
      if (total > Minutes.DEFAULTS.halfDayAfterMinutes) converted.push({ date: date, minutes: total, amount: total > HALF_DAY_MINUTES ? 1 : 0.5 });
      else byDate[date].forEach(function (m) { events.push(m); });
    });
    return { events: events, converted: converted };
  }

  function monthMinutes(ctx, personId, monthKey) {
    var shut = H.closedSet(ctx);
    var rows = ctx.db.rows('DayMinutes').filter(function (m) { return m.personId === personId && Cal.monthKey(m.date) === monthKey && m.minutes > 0 && !shut[m.date] && (m.kind === 'late' || m.kind === 'early' || m.kind === 'out'); }); // a kind cell damaged by hand is left out, not a crash
    var s = splitDays(rows);
    var notFree = markFreeOuting(ctx, s.events);
    var person = H.find(ctx, 'People', personId);
    var pay = ctx.db.rows('PayInfo').filter(function (p) { return p.personId === personId; })[0];
    var dutyHours = (pay && pay.dutyHours) || (hhmmToMin(person.dutyEnd) - hhmmToMin(person.dutyStart)) / 60;
    var run = Minutes.runMonth({ salary: pay ? pay.fixedSalary : 0, dutyHours: dutyHours },
      s.events.map(function (m) { return { kind: m.kind, minutes: m.minutes, informed: m.informed, noFree: !!notFree[m.id], statedMinutes: (m.statedMinutes === '' || !m.informed) ? undefined : m.statedMinutes }; }));
    // Informed minutes already beyond the bank (they decide the "extra 2 hours" violations).
    var used = 0, beyondInformed = 0;
    run.lines.forEach(function (l, i) { if (s.events[i].informed) beyondInformed += l.beyondBank; used += l.fromBank; });
    run.beyondInformed = beyondInformed;
    // Delivery days: the short time is cut minute for minute (no bank, no violation).
    var del = ctx.db.rows('DayMinutes').filter(function (m) { return m.personId === personId && Cal.monthKey(m.date) === monthKey && m.minutes > 0 && m.kind === 'delivery' && !shut[m.date]; });
    run.deliveryMinutes = del.reduce(function (t, m) { return t + m.minutes; }, 0);
    run.deliveryDays = del.map(function (m) { return { date: m.date, minutes: m.minutes }; });
    run.deliveryDeducted = Math.round(run.deliveryMinutes * run.ratePerMinute);
    return { run: run, events: s.events, converted: s.converted, pay: pay || null, dutyHours: dutyHours };
  }

  /** Keep the Violations tab in step with the minute rules. Never deletes: a dropped one is marked removed. */
  function syncViolations(ctx, personId, monthKey) {
    var who = H.find(ctx, 'People', personId);
    if (H.lockedMonths(ctx)[monthKey]) return; // a locked month is never counted again
    var mm = monthMinutes(ctx, personId, monthKey);
    var wanted = {}, perEvent = {};
    mm.run.violations.forEach(function (v) {
      var src = mm.events[v.eventIndex];
      var k = (perEvent[src.id + v.rule] = (perEvent[src.id + v.rule] || 0) + 1);
      if (who && Cal.asOn(who, src.date).noApproval) return; // "records only" on that day: never a violation
      wanted['dm:' + src.id + ':' + v.rule + ':' + k] = { rule: v.rule, date: src.date };
    });
    // A day that became a half/full day is outside the bank, but "not informed and more than
    // 30 min" is still a violation on that day.
    var convertedDates = {}; mm.converted.forEach(function (c) { convertedDates[c.date] = true; });
    ctx.db.rows('DayMinutes').forEach(function (m) {
      if (m.personId !== personId || !convertedDates[m.date] || !(m.minutes > 0)) return;
      // The part nobody was told about: everything when not informed; when informed, the minutes after the stated time.
      var stated = m.statedMinutes === '' || m.statedMinutes === undefined || m.statedMinutes === null ? null : m.statedMinutes;
      var silent = !m.informed ? m.minutes : (stated === null ? 0 : Math.max(0, m.minutes - stated));
      if (silent > Minutes.DEFAULTS.notInformedMaxMinutes && !(who && Cal.asOn(who, m.date).noApproval)) {
        wanted['dm:' + m.id + ':not-informed-over-30:1'] = { rule: 'not-informed-over-30', date: m.date };
      }
    });
    var existing = ctx.db.rows('Violations').filter(function (v) {
      return v.personId === personId && Cal.monthKey(v.date) === monthKey && String(v.proof).indexOf('dm:') === 0;
    });
    existing.forEach(function (v) {
      if (wanted[v.proof]) return;
      var heir = Object.keys(wanted).filter(function (k) { return wanted[k].rule === v.rule && wanted[k].date === v.date && !existing.some(function (x) { return x.proof === k; }); })[0];
      if (heir) ctx.db.update('Violations', v.id, { proof: heir });
    });
    existing.forEach(function (v) {
      if (wanted[v.proof]) {
        if (v.disputeState === 'removed') H.reviveRow(ctx, v); // never when Varun removed it
        delete wanted[v.proof]; return;
      }
      if (v.disputeState !== 'removed') H.withdrawRow(ctx, v, 'Counted again after a correction or a later approval');
    });
    Object.keys(wanted).forEach(function (proof) {
      ctx.db.insert('Violations', { id: ctx.env.randomId(), personId: personId, date: wanted[proof].date, rule: wanted[proof].rule, source: 'auto',
        proof: proof, note: '', createdBy: 'system', createdAt: H.stamp(ctx), disputeState: '', disputeAt: '', disputeText: '', disputeDecidedBy: '', disputeDecidedAt: '' });
      H.notify(ctx, personId, 'violation', 'Violation recorded', H.ruleLabel(wanted[proof].rule) + '. You can dispute it within 24 hours.', proof);
      H.byRole(ctx, 'owner').concat(H.byRole(ctx, 'manager')).forEach(function (m) { H.notify(ctx, m.id, 'violation', 'Violation recorded', H.find(ctx, 'People', personId).name + ': ' + H.ruleLabel(wanted[proof].rule), proof); });
    });
  }

  /**
   * "My month" (handoff 3.10). Only the person, Aakash and Varun may call this for a person;
   * the API layer enforces that. Money lines are estimates and are labelled so.
   */
  function myMonth(ctx, personId, monthKey) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(monthKey))) H.fail('BLOCKED', 'Pick a month.');
    // A locked month is shown exactly as it was locked, to the person and in the report alike.
    var frozen = ctx.db.rows('MonthSheet').filter(function (m) { return m.month === monthKey && m.personId === personId && m.result; })[0];
    if (frozen) return Object.assign({}, frozen.result, { locked: true });
    return liveMonth(ctx, personId, monthKey);
  }
  function liveMonth(ctx, personId, monthKey) {
    var person = H.find(ctx, 'People', personId);
    var mm = monthMinutes(ctx, personId, monthKey);
    var closed = H.closedSet(ctx), today = H.today(ctx), undecided = [];
    var days = [], emergencies = 0;
    ctx.db.rows('LeaveRequests').forEach(function (r) {
      if (r.personId !== personId) return;
      var counted = H.GRANTED[r.status] || r.status === H.ABSENT;
      if (counted && H.isEmergency(r, closed) && Cal.monthKey(r.dates[0]) === monthKey) emergencies += 1;
      r.dates.forEach(function (d) {
        if (closed[d]) return; // the shop was closed: no leave is used
        // A request nobody decided, for a day that has gone by with no check-in, is still a day away.
        var gone = !counted && H.OPEN[r.status] && d <= today && !Cal.isRosterOff(person, d) && H.dayOver(ctx, person, d) && !H.hasCheckIn(ctx, personId, d);
        if (gone && Cal.monthKey(d) === monthKey) undecided.push(d);
        if (counted || gone) days.push({ date: d, amount: r.kind === 'half' ? 0.5 : 1, penaltyEmergency: !!r.penaltyEmergency && counted, group: r.id,
          what: gone ? 'Away, request still waiting' : r.route === 'system' || r.status === H.ABSENT ? 'Absent' : (H.isEmergency(r, closed) ? 'Emergency leave' : 'Leave') + (r.kind === 'half' ? ', half day' : ''),
          reason: r.route === 'system' || r.status === H.ABSENT ? '' : r.reasonCode || '' });
      });
    });
    mm.converted.forEach(function (c) { days.push({ date: c.date, amount: c.amount, what: 'Automatic leave for late / early', group: 'auto:' + c.date }); });
    var salary = mm.pay ? mm.pay.fixedSalary : 0;
    var quota = Leave.monthQuota({ sundayOff: person.sundayOff, history: person.history, salary: salary }, monthKey, days);
    var violations = ctx.db.rows('Violations').filter(function (v) {
      return v.personId === personId && Cal.monthKey(v.date) === monthKey && v.disputeState !== 'removed';
    });
    var ladder = Minutes.ladder(violations.length, { disciplineBonus: mm.pay ? mm.pay.disciplineBonus : Minutes.DEFAULTS.disciplineBonus });
    var lines = [];
    if (salary && quota.daysCut > 0) {
      var parts = [];
      if (quota.daysAboveQuota > 0) parts.push(quota.total + ' leaves − ' + Leave.CFG.freeLeaves + ' free = ' + quota.daysAboveQuota + ' day(s)');
      if (quota.penaltyEmergencyDays > 0) parts.push(quota.penaltyEmergencyDays + ' day(s) of emergency leave beyond 2 (never free)');
      lines.push(parts.join(' + ') + (parts.length > 1 ? ' = ' + quota.daysCut + ' day(s)' : '') + ' × Rs ' + Math.round(quota.dayRate) + ' = Rs ' + quota.wouldBeDeducted);
    }
    if (salary && mm.run.beyondBankMinutes > 0) lines.push(mm.run.beyondBankMinutes + ' min beyond bank × Rs ' + mm.run.ratePerMinute.toFixed(2) + ' = Rs ' + mm.run.wouldBeDeducted);
    if (salary && mm.run.deliveryMinutes > 0) lines.push(mm.run.deliveryMinutes + ' min short on delivery days × Rs ' + mm.run.ratePerMinute.toFixed(2) + ' = Rs ' + mm.run.deliveryDeducted);
    return {
      month: monthKey, personId: personId, name: person.name, onPayroll: !person.noQuota,
      leaves: { total: quota.total, free: Leave.CFG.freeLeaves, left: quota.left, rosterSundays: quota.rosterSundays, taken: quota.leavesTaken,
        emergencies: emergencies, emergenciesAllowed: Leave.CFG.maxEmergencies, daysCut: quota.daysCut, autoHalfDays: mm.converted, undecided: undecided,
        days: quota.days },
      bank: { minutes: mm.run.bankMinutes, used: mm.run.bankUsed, left: mm.run.bankLeft, beyond: mm.run.beyondBankMinutes,
        passesUsed: mm.run.passesUsed, passes: Minutes.DEFAULTS.freePasses, notInformed: mm.run.notInformedCount,
        days: mm.events.map(function (m, i) { var l = mm.run.lines[i]; return { date: m.date, kind: m.kind, minutes: m.minutes, counted: l.counted, fromBank: l.fromBank, informed: m.informed, notes: l.notes || [] }; }) },
      // The record of the last 3 months (this month and the two before it) stays in view.
      last3: [2, 1, 0].map(function (back) {
        var y = +monthKey.slice(0, 4), mo = +monthKey.slice(5, 7) - back;
        while (mo < 1) { mo += 12; y -= 1; }
        var key = y + '-' + (mo < 10 ? '0' + mo : mo);
        var n = ctx.db.rows('Violations').filter(function (v) { return v.personId === personId && Cal.monthKey(v.date) === key && v.disputeState !== 'removed'; }).length;
        var frozen = ctx.db.rows('MonthSheet').filter(function (s) { return s.month === key && s.personId === personId; })[0];
        if (frozen && frozen.result && frozen.result.ladder) n = frozen.result.ladder.violations;
        return { month: key, violations: n, stage: Minutes.ladder(n).notice ? 'notice' : n >= 2 ? 'bonus and allowance' : n === 1 ? 'record only' : 'none' };
      }),
      violations: violations.map(function (v) { return { id: v.id, date: v.date, rule: v.rule, source: v.source, note: v.source === 'manual' ? v.note : '', disputeState: v.disputeState, createdAt: v.createdAt }; }),
      ladder: ladder,
      delivery: { minutes: mm.run.deliveryMinutes, days: mm.run.deliveryDays },
      wouldBeDeducted: salary ? { lines: lines, total: quota.wouldBeDeducted + mm.run.wouldBeDeducted + mm.run.deliveryDeducted,
        label: 'Estimate as per company rules. Final salary is decided by management.' } : null
    };
  }

  // ---------- Proactive warnings (owner wants the person to see the effect BEFORE sending) ----------

  function rupees(mm, minutes) { return mm.pay && mm.pay.fixedSalary ? ' \u2248 Rs ' + Math.round(minutes * mm.run.ratePerMinute) + ' would be deducted' : ' would be deducted'; }

  /** What a late / early / going-out request of N minutes would do to this month. Never writes. */
  function effectOf(ctx, personId, kind, minutes, date) {
    var mm = monthMinutes(ctx, personId, Cal.monthKey(date || H.today(ctx)));
    var day = date || H.today(ctx);
    var freeUsed = kind === 'out' && ctx.db.rows('DayMinutes').some(function (m) { return m.personId === personId && m.date === day && m.kind === 'out' && m.minutes > 0 && m.minutes <= Minutes.DEFAULTS.outFreeMinutes; });
    var counted = kind === 'late' ? Math.max(0, minutes - Minutes.DEFAULTS.lateGraceMinutes) : kind === 'out' ? (minutes <= Minutes.DEFAULTS.outFreeMinutes && !freeUsed ? 0 : minutes) : minutes;
    var left = mm.run.bankLeft, lines = [];
    if (minutes > Minutes.DEFAULTS.halfDayAfterMinutes) return { counted: 0, lines: ['More than 2 hours in one day is a half day (0.5 leave), not the bank.'] };
    if (kind === 'out' && freeUsed && minutes <= Minutes.DEFAULTS.outFreeMinutes) lines.push('Your free outing of today is used: this one counts from the bank.');
    if (counted === 0) lines.push(kind === 'out' ? 'Up to 15 min is free, once a day. Nothing is counted.' : 'Inside the 10-min grace. Nothing is counted.');
    else if (counted <= left) lines.push('This uses ' + counted + ' min. Bank left after this: ' + (left - counted) + ' min.');
    else {
      var beyond = counted - left;
      lines.push(left > 0 ? 'This uses the last ' + left + ' min of your bank. ' + beyond + ' min are beyond the bank:' + rupees(mm, beyond) + '.'
        : 'The bank is exhausted: these ' + beyond + ' min' + rupees(mm, beyond) + '.');
      var before = Math.floor(mm.run.beyondInformed / Minutes.DEFAULTS.extraViolationMinutes), after = Math.floor((mm.run.beyondInformed + beyond) / Minutes.DEFAULTS.extraViolationMinutes);
      if (after > before) lines.push('This crosses an extra 2 hours beyond the bank: 1 violation.');
      else lines.push((Minutes.DEFAULTS.extraViolationMinutes - ((mm.run.beyondInformed + beyond) % Minutes.DEFAULTS.extraViolationMinutes)) + ' more min beyond the bank = 1 violation.');
    }
    return { counted: counted, bankLeft: Math.max(0, left - counted), lines: lines };
  }

  /** Short status lines for the Today screen: how to avoid the next violation. */
  function hints(ctx, personId) {
    var person = H.find(ctx, 'People', personId);
    if (!person || person.noApproval) return [];
    var month = Cal.monthKey(H.today(ctx)), mm = monthMinutes(ctx, personId, month), out = [];
    var violations = ctx.db.rows('Violations').filter(function (v) { return v.personId === personId && Cal.monthKey(v.date) === month && v.disputeState !== 'removed'; }).length;
    out.push('2-hour bank: ' + mm.run.bankLeft + ' min left.');
    var n = mm.run.notInformedCount, passes = Minutes.DEFAULTS.freePasses;
    if (n < passes) out.push('Not-informed passes: ' + (passes - n) + ' of ' + passes + ' left.');
    else if ((n + 1 - passes) % Minutes.DEFAULTS.passViolationEvery === 0) out.push('You have ' + n + ' not-informed times. The next one (no. ' + (n + 1) + ') is a violation. Inform before duty start.');
    else out.push('You have ' + n + ' not-informed times. No. ' + (n + 2) + ' will be a violation.');
    var bonus = mm.pay ? mm.pay.disciplineBonus : Minutes.DEFAULTS.disciplineBonus;
    if (violations === 0) out.push('No violation this month.');
    else if (violations === 1) out.push('1 violation (record only). 1 more = Rs ' + bonus + ' discipline bonus and target allowance would be lost.');
    else if (violations === 2) out.push('2 violations. 1 more = notice.');
    else out.push(violations + ' violations: notice stage.');
    return out;
  }

  // ---------- End of day: absent with no request ----------

  /** Run after closing time. Creates "Absent - unannounced" + 1 violation for staff with no request and no check-in. */
  function endOfDay(ctx, date) {
    return ctx.env.withLock(function () {
      if (H.closedSet(ctx)[date]) return [];
      if (H.lockedMonths(ctx)[Cal.monthKey(date)]) return [];
      var made = [];
      ctx.db.rows('People').forEach(function (p) {
        if (p.role !== 'staff' || !Cal.wasActive(p, date) || Cal.isRosterOff(p, date)) return; // as the person was ON THAT DAY, not as Settings say today
        if (p.joinedOn && date < p.joinedOn) return; // not yet part of the shop on that day
        if (!H.dayOver(ctx, p, date)) return; // never before that person's duty end (a job run by hand in the morning marks nobody)
        if (punchesToday(ctx, p.id, date, 'in').length) return;
        var rows = ctx.db.rows('LeaveRequests').filter(function (r) { return r.personId === p.id && r.dates.indexOf(date) !== -1; });
        if (rows.some(function (r) { return r.route === 'system'; })) return; // the job has dealt with this day once (also when Aakash took the absence back): never marked twice
        var held = rows.filter(function (r) { return H.GRANTED[r.status] || r.status === H.ABSENT; });
        if (held.some(function (r) { return r.kind === 'full'; })) return;
        if (held.length) {
          // An approved half day, and the person did not come for the other half either.
          if (held.length < 2) { H.markAbsent(ctx, p, date, 'half', 'Approved half day, but no check-in for the other half'); made.push(p.name); }
          return;
        }
        var open = rows.filter(function (r) { return H.OPEN[r.status]; })[0];
        if (open) {
          // Asked, nobody decided, and the person stayed away: counted as a day away; the bosses must still decide.
          var told = ctx.db.rows('Notifications').some(function (n) { return n.kind === 'undecided' && n.ref === open.id + ':' + date; });
          if (!told) H.byRole(ctx, 'owner').concat(H.byRole(ctx, 'manager')).forEach(function (m) {
            H.notify(ctx, m.id, 'undecided', 'Not decided: ' + p.name + ' was away today', 'The leave request for ' + niceDay(date) + ' is still waiting. Approve or reject it.', open.id + ':' + date);
          });
          return;
        }
        H.markAbsent(ctx, p, date, 'full');
        made.push(p.name);
      });
      return made;
    });
  }

  /** Aakash marks an auto absence "humanitarian - excused" with a reason: the violation is removed. */
  function excuseAbsence(ctx, actor, leaveId, reason) {
    return ctx.env.withLock(function () {
      boss(actor);
      if (!String(reason || '').trim()) H.fail('REASON', 'A reason is required.');
      var r = H.find(ctx, 'LeaveRequests', leaveId);
      if (!r || r.status !== H.ABSENT) H.fail('NOT_FOUND', 'Not an unannounced absence.');
      H.assertOpen(ctx, r.dates);
      ctx.db.update('LeaveRequests', leaveId, { status: 'Approved', decisionReason: 'Humanitarian – excused: ' + reason, decidedBy: actor.id, decidedAt: ctx.now,
        history: H.hist(r.history, [{ at: ctx.now, by: actor.id, action: 'excused', reason: reason }]) });
      ctx.db.rows('Violations').forEach(function (v) {
        if (v.proof === leaveId && v.rule === 'absent-no-request') ctx.db.update('Violations', v.id, { disputeState: 'removed', note: 'Humanitarian – excused: ' + reason });
      });
      r.dates.forEach(function (d) { recountDay(ctx, r.personId, d); }); // a late tap on that day counts nothing on an excused full-leave day
      H.audit(ctx, actor.id, 'absent.excuse', leaveId, { reason: reason });
      H.notify(ctx, r.personId, 'decision', 'Absence excused', H.niceDates(r.dates) + ': the violation is removed. The day stays as a leave day. \u2014 ' + String(reason).trim(), leaveId);
      H.byRole(ctx, 'owner').forEach(function (o) { if (o.id !== actor.id) H.notify(ctx, o.id, 'decision', 'Absence excused: ' + H.find(ctx, 'People', r.personId).name, H.niceDates(r.dates) + ' \u2014 ' + String(reason).trim() + ' (by ' + actor.name + ')', leaveId); });
      return { id: leaveId, status: 'Approved' };
    });
  }

  var api = { requestShort: requestShort, decideShort: decideShort, checkIn: checkIn, checkOut: checkOut, goingOut: goingOut, decideOuting: decideOuting,
    imBack: imBack, confirmBack: confirmBack, _setDressCheck: function (on) { DRESS_CHECK_ON = H.dressOn = !!on; }, _dressCheckOn: function () { return DRESS_CHECK_ON; }, manualCheckOut: manualCheckOut, inShopNow: inShopNow, sendHomeEarly: sendHomeEarly, undoCheckOut: undoCheckOut, undoCheckIn: undoCheckIn, cancelShort: cancelShort, changeShort: changeShort, overrideShort: overrideShort, keepAbsent: keepAbsent, expectedDay: expectedDay, uncovered: uncovered, decideDress: decideDress, manualCheckIn: manualCheckIn, effectOf: effectOf, hints: hints, dressIssues: dressIssues, remindBack: remindBack, myMonth: myMonth, liveMonth: liveMonth, endOfDay: endOfDay, excuseAbsence: excuseAbsence,
    syncViolations: syncViolations };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJAttendance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/server/admin.js =====
/**
 * Management actions: manual violations with the grace table, disputes, editing a leave,
 * the owner's override, and Settings (people, pay, rules, restrictions, shop point).
 * Every change is written to the Audit tab.
 */
(function (root) {
  'use strict';
  var req = (typeof require !== 'undefined') ? require : null;
  var Cal = req ? req('../rules/calendar.js') : root.GJCalendar;
  var Leave = req ? req('../rules/leave.js') : root.GJLeave;
  var Core = req ? req('./core.js') : root.GJCore;
  var H = Core._;

  // Owner's grace table (handoff 3.7). Editable in Settings. per: 'month' | 'quarter'.
  var DEFAULT_GRACE = [
    { item: 'Dress (Mon–Sat)', key: 'dress', grace: 1, per: 'month' },
    { item: 'Display photo', key: 'display-photo', grace: 1, per: 'month' },
    { item: 'BytePhase job sheet', key: 'job-sheet', grace: 0, per: 'month' },
    { item: 'Monday inventory list', key: 'inventory-list', grace: 0, per: 'month' },
    { item: 'Windows late', key: 'windows-late', grace: 1, per: 'month' },
    { item: 'Chai cup', key: 'chai-cup', grace: 2, per: 'month' },
    { item: 'Wrapper / kachra (rubbish)', key: 'rubbish', grace: 3, per: 'quarter' },
    { item: 'Phone / reels / games', key: 'phone', grace: 0, per: 'month' },
    { item: 'Grouping (idle together)', key: 'grouping', grace: 0, per: 'month' }
  ];
  var DISPUTE_WINDOW_MS = 24 * 3600000;
  var SETTING_KEYS = { graceTable: 1, closedDays: 1, reminderHours: 1, ownerEmail: 1, managerEmail: 1, startDate: 1, sundayDutyStart: 1, sundayDutyEnd: 1 };

  function owner(actor) { if (actor.role !== 'owner') H.fail('FORBIDDEN', 'Only the owner can do this.'); }
  function boss(actor) { if (actor.role === 'staff') H.fail('FORBIDDEN', 'Only Aakash or Varun.'); }
  function need(text, msg) { if (!String(text || '').trim()) H.fail('REASON', msg || 'A reason is required.'); }
  function setting(ctx, key) { var s = ctx.db.rows('Settings').filter(function (x) { return x.key === key; })[0]; return s ? s.value : ''; }
  function putSetting(ctx, actor, key, value) {
    var text = typeof value === 'string' ? value : JSON.stringify(value);
    var before = setting(ctx, key);
    if (ctx.db.rows('Settings').some(function (x) { return x.key === key; })) ctx.db.update('Settings', key, { value: text, updatedAt: ctx.now, updatedBy: actor.id });
    else ctx.db.insert('Settings', { key: key, value: text, updatedAt: ctx.now, updatedBy: actor.id });
    H.audit(ctx, actor.id, 'settings.' + key, key, { before: before, after: text });
  }
  /** Owner 27 Dec 2026: the app has nothing to do with the dress any more, not even by hand. The item is gone, also from a saved table. */
  function graceTable(ctx) { return fullTable(ctx).filter(function (g) { return g.key !== 'dress' || H.dressOn; }); }
  function fullTable(ctx) {
    try { var t = JSON.parse(setting(ctx, 'graceTable') || 'null'); return Array.isArray(t) && t.length && t.every(function (g) { return g && typeof g.key === 'string' && typeof g.item === 'string'; }) ? t : DEFAULT_GRACE; }
    catch (e) { return DEFAULT_GRACE; }
  }
  function periodKey(date, per) { return per === 'quarter' ? date.slice(0, 4) + '-Q' + (Math.floor((+date.slice(5, 7) - 1) / 3) + 1) : Cal.monthKey(date); }

  // ---------- Manual violations by Aakash ----------

  /**
   * Aakash records an incident (with a photo or note). Inside the grace number it is only
   * recorded; beyond it, it becomes a violation in the same monthly counter as the auto ones.
   */
  function recordIncident(ctx, actor, a) {
    return ctx.env.withLock(function () {
      boss(actor);
      var person = H.find(ctx, 'People', a.personId);
      if (!person || person.role !== 'staff') H.fail('NOT_FOUND', 'Choose a staff member.');
      var row = graceTable(ctx).filter(function (g) { return g.key === a.item; })[0];
      if (!row) H.fail('BLOCKED', 'Choose an item from the list.');
      if (!String(a.note || '').trim() && !a.photoId) H.fail('REASON', 'Add a photo or a note.');
      if (a.item === 'dress' && person.dressExempt) H.fail('BLOCKED', person.name + ' is exempt from the dress check.');
      var date = a.date || H.today(ctx);
      if (!Cal.isDate(date)) H.fail('BLOCKED', 'Pick the date.');
      if (date > H.today(ctx)) H.fail('BLOCKED', 'The date cannot be in the future.');
      H.assertOpen(ctx, date);
      if (a.item === 'dress' && Cal.weekday(date) === 0) H.fail('BLOCKED', 'The dress code is Monday to Saturday. Sunday is casual.');
      // The same entry sent twice (a retry after a slow reply) is one incident, not two.
      var twin = ctx.db.rows('Incidents').filter(function (i) {
        return i.personId === a.personId && i.item === a.item && i.date === date && i.createdBy === actor.id && i.note === String(a.note || '').trim() &&
          (i.photoId || '') === (a.photoId || '') && Math.abs(ctx.now - i.createdAt) < 5 * 60000;
      })[0];
      if (twin) return { id: twin.id, result: twin.result, count: twin.countInPeriod, grace: twin.grace, repeated: true };
      var pk = periodKey(date, row.per);
      var count = 1 + ctx.db.rows('Incidents').filter(function (i) { return i.personId === a.personId && i.item === a.item && periodKey(i.date, row.per) === pk && i.result !== 'cancelled'; }).length;
      var isViolation = count > row.grace && !person.noApproval; // Muskan: recorded only, never a violation
      var inc = { id: ctx.env.randomId(), personId: a.personId, date: date, item: a.item, note: String(a.note || '').trim(), photoId: a.photoId || '',
        createdBy: actor.id, createdAt: ctx.now, result: isViolation ? 'violation' : 'grace', countInPeriod: count, grace: row.grace };
      ctx.db.insert('Incidents', inc);
      if (isViolation) {
        ctx.db.insert('Violations', { id: ctx.env.randomId(), personId: a.personId, date: date, rule: 'manual:' + a.item, source: 'manual', proof: inc.id,
          note: inc.note, createdBy: actor.id, createdAt: ctx.now, disputeState: '', disputeAt: '', disputeText: '', disputeDecidedBy: '', disputeDecidedAt: '' });
        H.byRole(ctx, 'owner').forEach(function (o) { H.notify(ctx, o.id, 'violation', 'Violation: ' + person.name, row.item, inc.id); });
      }
      H.notify(ctx, a.personId, isViolation ? 'violation' : 'incident', isViolation ? 'Violation recorded' : 'Noted (within grace)',
        row.item + ' — ' + count + ' this ' + row.per + ', grace ' + row.grace + (isViolation ? '. You can dispute it within 24 hours.' : '.'), inc.id);
      H.audit(ctx, actor.id, 'incident.record', inc.id, { item: a.item, result: inc.result });
      return { id: inc.id, result: inc.result, count: count, grace: row.grace };
    });
  }

  // ---------- Disputes ----------

  /** Any violation can be disputed by the person within 24 hours. */
  function disputeViolation(ctx, actor, id, text) {
    return ctx.env.withLock(function () {
      var v = H.find(ctx, 'Violations', id);
      if (!v || v.personId !== actor.id) H.fail('NOT_FOUND', 'No such violation.');
      H.assertOpen(ctx, v.date);
      if (v.disputeState) H.fail('BLOCKED', 'This violation has already been disputed.');
      if (ctx.now - v.createdAt > DISPUTE_WINDOW_MS) H.fail('BLOCKED', 'The 24-hour dispute window has passed.');
      need(text, 'Write why you dispute it.');
      ctx.db.update('Violations', id, { disputeState: 'open', disputeAt: ctx.now, disputeText: String(text).trim() });
      H.byRole(ctx, 'owner').forEach(function (o) { H.notify(ctx, o.id, 'dispute', 'Dispute from ' + actor.name, v.rule, id); });
      H.audit(ctx, actor.id, 'violation.dispute', id);
      return { id: id, disputeState: 'open' };
    });
  }

  /** Varun checks it personally and marks it upheld or removed. */
  function decideDispute(ctx, actor, id, uphold, note) {
    return ctx.env.withLock(function () {
      owner(actor);
      var v = H.find(ctx, 'Violations', id);
      if (!v || v.disputeState !== 'open') H.fail('NOT_FOUND', 'No open dispute.');
      // Varun may decide a dispute also after the month is locked: the locked report stays as it was locked.
      need(note, 'Write your decision note.');
      var state = uphold ? 'upheld' : 'removed';
      ctx.db.update('Violations', id, { disputeState: state, disputeDecidedBy: actor.id, disputeDecidedAt: ctx.now, note: (v.note ? v.note + ' | ' : '') + 'Dispute ' + state + ': ' + String(note).trim() });
      H.notify(ctx, v.personId, 'dispute', 'Dispute ' + state, String(note).trim(), id);
      H.audit(ctx, actor.id, 'violation.dispute-' + state, id);
      return { id: id, disputeState: state };
    });
  }

  /**
   * Owner, 22 Nov 2026: Varun can remove ANY violation directly (a mistake, a test, a trial day), and put a removed one
   * back. Nothing is deleted; a removed one never comes back by itself, also when the day is counted again.
   */
  function removeViolation(ctx, actor, id, note) {
    return ctx.env.withLock(function () {
      owner(actor);
      var v = H.find(ctx, 'Violations', id);
      if (!v || v.disputeState === 'removed') H.fail('NOT_FOUND', 'This violation is not active.');
      need(note, 'Write why it is removed.');
      ctx.db.update('Violations', id, { disputeState: 'removed', disputeDecidedBy: actor.id, disputeDecidedAt: ctx.now, note: (v.note ? v.note + ' | ' : '') + 'Removed by Varun: ' + String(note).trim() });
      H.notify(ctx, v.personId, 'dispute', 'Violation removed', H.ruleLabel(v.rule) + ' (' + H.niceDates([v.date]) + '): ' + String(note).trim(), id);
      H.audit(ctx, actor.id, 'violation.remove', id, { note: String(note).trim() });
      return { id: id };
    });
  }
  /**
   * Owner, 24 Nov 2026 (rules of 1 Dec 2026 on): Aakash or Varun marks a leave
   *  - 'proof': ill / sudden family problem informed 1 to 2 hours before duty, ORIGINAL proof seen -> counts as an
   *    emergency leave (numbered with the month's emergencies), the unannounced violation is withdrawn;
   *  - 'accident': an accident or a real emergency -> full exception: no notice rule, no violation (also for a day
   *    absent without a request), not counted as one of the 2 emergencies;
   *  - '' : Varun takes the mark back.
   * The leave days themselves still count in the month's leaves as before.
   */
  var EXC_LABEL = { proof: 'Original proof seen', accident: 'Accident / real emergency' };
  function markLeaveException(ctx, actor, id, kind, note) {
    return ctx.env.withLock(function () {
      boss(actor);
      var r = H.find(ctx, 'LeaveRequests', id);
      if (!r) H.fail('NOT_FOUND', 'Leave not found.');
      if (kind !== 'proof' && kind !== 'accident' && kind !== '') H.fail('VALIDATION', 'Choose proof or accident.');
      if (kind === '' && actor.role !== 'owner') H.fail('FORBIDDEN', 'Only Varun can take this back.');
      need(note, kind === 'proof' ? 'Write what proof you saw (e.g. doctor\u2019s prescription, report).' : 'Write what happened.');
      if (H.lockedMonths(ctx)[Cal.monthKey(r.dates[0])]) H.fail('LOCKED', 'This month is locked.');
      if ((r.noticeException || '') === kind) H.fail('VALIDATION', 'Already marked so.');
      var person = H.find(ctx, 'People', r.personId), first = r.dates[0], rule = Leave.noticeRule(first);
      if (kind && !rule.proofNoticeHours) H.fail('VALIDATION', 'These exceptions start on 1 Dec 2026. Before that, Varun removes a violation directly.');
      var patch = { noticeException: kind, exceptionBy: kind ? actor.id : '', exceptionAt: kind ? ctx.now : '', exceptionNote: String(note).trim() };
      if (r.status !== H.ABSENT) {
        if (kind === 'proof') {
          if (r.noticeException === 'accident') H.fail('VALIDATION', 'Already marked as an accident / real emergency.');
          if (r.type !== 'Unannounced') H.fail('VALIDATION', 'This leave is not unannounced; nothing to excuse.');
          if (['Sick', 'Family emergency'].indexOf(r.reasonCode) === -1) H.fail('VALIDATION', 'Only for an illness or a family emergency.');
          if (!(Number(r.noticeHours) >= rule.proofNoticeHours)) H.fail('VALIDATION', 'Informed less than ' + rule.proofNoticeHours + ' hour before duty: the proof rule does not apply. Use "Accident / real emergency" only for a real one.');
        }
        var ev = H.evaluate(ctx, person, { kind: r.kind, dates: r.dates, halfStart: r.halfStart, reasonCode: r.reasonCode, reasonText: r.reasonText || '-', extremeEmergency: r.extremeEmergency },
          r.id, { at: r.noticeAt || r.submittedAt, had: r.dates, exception: kind });
        if (!ev.valid) H.fail('BLOCKED', (ev.reasons || []).join(' '));
        patch.type = ev.type; patch.emergencyNo = ev.emergencyNo; patch.penaltyEmergency = ev.penaltyEmergency;
      } else if (kind === 'proof') H.fail('VALIDATION', 'Absent without informing: the proof rule needs the leave to be informed at least 1 hour before duty.');
      patch.history = H.hist(r.history, [{ at: ctx.now, by: actor.id, action: kind ? 'exception ' + kind : 'exception removed', note: String(note).trim() }]);
      ctx.db.update('LeaveRequests', id, patch);
      H.syncLeaveViolations(ctx, r.personId);
      var what = kind ? EXC_LABEL[kind] : 'Exception taken back';
      H.notify(ctx, r.personId, 'leave', what, H.niceDates(r.dates) + ': ' + String(note).trim(), id);
      H.byRole(ctx, 'owner').concat(H.byRole(ctx, 'manager')).forEach(function (m) { if (m.id !== actor.id) H.notify(ctx, m.id, 'leave', what + ': ' + (person ? person.name : ''), H.niceDates(r.dates) + ': ' + String(note).trim(), id); });
      H.audit(ctx, actor.id, 'leave.exception', id, { kind: kind, note: String(note).trim() });
      return { id: id, type: patch.type || r.type, noticeException: kind };
    });
  }
  function restoreViolation(ctx, actor, id, note) {
    return ctx.env.withLock(function () {
      owner(actor);
      var v = H.find(ctx, 'Violations', id);
      if (!v || v.disputeState !== 'removed') H.fail('NOT_FOUND', 'This violation is not removed.');
      need(note, 'Write why it is put back.');
      var clean = String(v.note || '').replace(/( \| )?(Removed by Varun|Dispute removed): [^|]*/g, '');
      ctx.db.update('Violations', id, { disputeState: '', disputeDecidedBy: '', disputeDecidedAt: '', note: (clean ? clean + ' | ' : '') + 'Put back by Varun: ' + String(note).trim() });
      H.notify(ctx, v.personId, 'violation', 'Violation put back', H.ruleLabel(v.rule) + ' (' + H.niceDates([v.date]) + '): ' + String(note).trim(), id);
      H.audit(ctx, actor.id, 'violation.restore', id, { note: String(note).trim() });
      return { id: id };
    });
  }

  // ---------- Edit a leave ----------

  /** An edit re-runs every check. The request is decided again from scratch. */
  function editLeave(ctx, actor, id, input) {
    return ctx.env.withLock(function () {
      var r = H.find(ctx, 'LeaveRequests', id);
      if (!r || !(r.status === 'Approved' || H.OPEN[r.status]) || r.route === 'system' || r.route === 'override') H.fail('NOT_FOUND', 'This request cannot be edited.');
      if (r.personId !== actor.id && actor.role === 'staff') H.fail('FORBIDDEN', 'You can edit only your own request.');
      // Days of a locked month that the request already has may stay; only what changes must lie in an open month.
      if (r.dates.every(function (d) { return H.lockedMonths(ctx)[Cal.monthKey(d)]; })) H.assertOpen(ctx, r.dates);
      var newDates = Array.isArray(input.dates) ? input.dates : [];
      if (newDates.length && newDates.every(function (d) { return Cal.isDate(d) && H.lockedMonths(ctx)[Cal.monthKey(d)]; })) H.fail('BLOCKED', 'Those days are in a locked month. To give back the days of the open month, use "End this leave" or Cancel.');
      H.assertOpen(ctx, r.dates.filter(function (d) { return newDates.indexOf(d) === -1; }).concat(newDates.filter(function (d) { return r.dates.indexOf(d) === -1; })));
      // A request can be changed a limited number of times; after that it is cancelled and sent again.
      if (r.history.filter(function (x) { return x && x.action === 'edited'; }).length >= H.MAX_EDITS && actor.role === 'staff') H.fail('BLOCKED', 'This request has been changed ' + H.MAX_EDITS + ' times. Cancel it and send a new one.');
      var person = H.find(ctx, 'People', r.personId);
      // Same moment as Cancel: the duty start of that day (Sunday hours on a Sunday, the hours in force on that date).
      if (ctx.now >= Core.toMs(r.dates[0], r.kind === 'half' ? r.halfStart : H.dutyOn(ctx, person, r.dates[0]).start) && actor.role === 'staff') H.fail('FORBIDDEN', 'This leave has started. Ask Aakash or Varun.');
      // A recorded phone call keeps its time when Aakash or Varun corrects the entry for the same first day.
      // The notice for the first day was given when the request was first sent (or when the recorded call was made).
      // Changing the end, the reason or the kind does not make that day a late request.
      var sameStart = Array.isArray(input.dates) && input.dates.slice().sort()[0] === r.dates[0];
      var keep = sameStart ? { at: r.noticeAt || r.submittedAt, had: r.dates, exception: r.noticeException || '' } : { had: r.dates };
      var ev = H.requestLimit(ctx, person, actor, H.evaluate(ctx, person, input, id, keep), id);
      if (ev.decision === 'blocked') H.fail('BLOCKED', ev.reasons.join(' '));
      // Handoff Part 6: an edit after approval goes back to pending. It is never approved again by the system.
      if (r.status === 'Approved' && ev.decision === 'auto') { ev.decision = 'aakash'; ev.reasons = ['Edited after approval.']; }
      // Violations that came from the old version are withdrawn; the new version earns its own.
      var patch = { kind: input.kind, dates: ev.dates, halfStart: input.halfStart || '', reasonCode: input.reasonCode, reasonText: String(input.reasonText).trim(),
        submittedAt: ctx.now, noticeAt: keep.at || '', noticeException: keep.exception || '', type: ev.type, noticeHours: ev.noticeHours, run: ev.run, route: ev.decision, status: H.STATUS_FOR[ev.decision],
        approvals: ev.decision === 'special' ? { aakash: '', varun: '' } : {}, extremeEmergency: !!input.extremeEmergency, emergencyNo: ev.emergencyNo,
        penaltyEmergency: ev.penaltyEmergency, restrictionViolation: ev.restrictionViolation, decidedAt: '', decidedBy: '', decisionReason: '',
        history: H.hist(r.history, [{ at: ctx.now, by: actor.id, action: 'edited', from: { first: r.dates[0], last: r.dates[r.dates.length - 1], days: r.dates.length, kind: r.kind, status: r.status } }]) };
      if (ev.decision === 'auto' || ev.decision === 'recorded') { patch.decidedAt = ctx.now; patch.decidedBy = 'system'; }
      var oldDates = r.dates.slice();
      ctx.db.update('LeaveRequests', id, patch);
      // The violations of the old version stand until the new version is decided (granted now, or by Aakash later).
      if (patch.status === 'Approved' || patch.status === 'Recorded') H.onGranted(ctx, Object.assign({}, r, patch));
      else H.syncLeaveViolations(ctx, r.personId);
      oldDates.concat(ev.dates).forEach(function (d) { if (H.hooks.recountDay) H.hooks.recountDay(ctx, r.personId, d); });
      if (ev.decision === 'aakash' || ev.decision === 'special') H.byRole(ctx, 'manager').forEach(function (m) { H.notify(ctx, m.id, 'approval', 'Leave request edited', person.name + ': ' + H.niceDates(ev.dates), id); });
      if (ev.decision === 'varun' || ev.decision === 'special') H.byRole(ctx, 'owner').forEach(function (o) { H.notify(ctx, o.id, 'approval', 'Leave request edited', person.name + ': ' + H.niceDates(ev.dates), id); });
      H.audit(ctx, actor.id, 'leave.edit', id, { status: patch.status });
      return { id: id, status: patch.status, warnings: ev.warnings };
    });
  }

  /**
   * Only Varun can override a hard rule (clash or restriction), with a written reason.
   * It is logged and shown in the month report.
   */
  function overrideLeave(ctx, actor, input) {
    return ctx.env.withLock(function () {
      // Owner 12 Dec 2026: Aakash can override the clash rule too (two people of Calls away at the same time).
      // Varun's restrictions (blackout dates, restricted times) still stop Aakash; only Varun overrides those.
      if (actor.role !== 'owner' && actor.role !== 'manager') H.fail('FORBIDDEN', 'Only Aakash or Varun can do this.');
      need(input.overrideReason, 'Write the reason for the override.');
      var person = H.find(ctx, 'People', input.forPersonId);
      if (!person) H.fail('NOT_FOUND', 'No such person.');
      if (person.id === actor.id) H.fail('FORBIDDEN', 'Nobody overrides a rule for his own leave.');
      var dates = (Array.isArray(input.dates) ? input.dates : []).filter(function (d, i, a) { return a.indexOf(d) === i; }).sort();
      if (!dates.length || !/^(full|half)$/.test(input.kind) || !dates.every(Cal.isDate)) H.fail('BLOCKED', 'Pick exact dates.');
      if (dates.some(function (d, i) { return i && Cal.addDays(dates[i - 1], 1) !== d; })) H.fail('BLOCKED', 'Dates in one request must be consecutive.');
      if (input.kind === 'half' && (dates.length !== 1 || !Cal.isTime(input.halfStart))) H.fail('BLOCKED', 'A half day is one date with a start time.');
      H.assertOpen(ctx, dates);
      H.assertOpen(ctx, dates);
      var clashOverlap = H.liveLeaves(ctx, person.id).some(function (r) { return r.dates.some(function (d) { return dates.indexOf(d) !== -1; }); });
      if (clashOverlap) H.fail('BLOCKED', 'This person already has a request on one of these dates.');
      var restr = actor.role === 'owner' ? null : Leave.checkRestrictions(person.name, person, dates, H.restrictions(ctx), { kind: input.kind, halfStart: input.halfStart });
      if (restr && (restr.blocked || restr.violations > 0)) {
        H.fail('BLOCKED', 'These dates fall in a restriction set by Varun. Only Varun can override it.');
      }
      var row = { id: ctx.env.randomId(), personId: person.id, kind: input.kind, dates: dates, halfStart: input.halfStart || '', reasonCode: input.reasonCode || 'Other',
        reasonText: String(input.reasonText || '').trim(), submittedAt: ctx.now, type: 'Regular', noticeHours: 0, run: dates.length, route: 'override', status: 'Approved',
        approvals: {}, extremeEmergency: false, emergencyNo: 0, penaltyEmergency: false, restrictionViolation: false, enteredBy: actor.id, decidedAt: ctx.now,
        decidedBy: actor.id, decisionReason: 'Override by ' + actor.name + ': ' + String(input.overrideReason).trim(), history: [{ at: ctx.now, by: actor.id, action: 'override' }],
        override: String(input.overrideReason).trim() };
      ctx.db.insert('LeaveRequests', row);
      // The person may already have come in on one of these days: nothing is counted on a full-leave day.
      H.syncLeaveViolations(ctx, person.id);
      dates.forEach(function (d) { if (H.hooks.recountDay) H.hooks.recountDay(ctx, person.id, d); });
      H.audit(ctx, actor.id, 'leave.override', row.id, { reason: row.override, dates: dates });
      H.notify(ctx, person.id, 'decision', 'Leave: Approved', H.niceDates(dates), row.id);
      H.byRole(ctx, 'manager').concat(H.byRole(ctx, 'owner')).forEach(function (m) { if (m.id !== actor.id) H.notify(ctx, m.id, 'override', 'Override by ' + actor.name, person.name + ': ' + H.niceDates(dates) + ' \u2014 ' + row.override, row.id); });
      return { id: row.id, status: 'Approved' };
    });
  }

  // ---------- Settings ----------

  var PERSON_FIELDS = ['name', 'group', 'role', 'dutyStart', 'dutyEnd', 'sundayOff', 'noApproval', 'noClash', 'noQuota', 'dressExempt', 'active', 'email', 'phone'];
  function flag(v, name) { if (!(v === true || v === false || v === '' || v === undefined)) H.fail('BLOCKED', name + ' must be yes or no.'); }
  function validPerson(p) {
    ['noApproval', 'noClash', 'noQuota', 'dressExempt', 'active'].forEach(function (f) { flag(p[f], f); });
    if (typeof p.name !== 'string' || typeof p.group !== 'string' && p.group !== undefined) H.fail('BLOCKED', 'Name and group must be text.');
    if (!String(p.name || '').trim()) H.fail('BLOCKED', 'Name is required.');
    if (!Cal.isTime(p.dutyStart) || !Cal.isTime(p.dutyEnd) || p.dutyEnd <= p.dutyStart) H.fail('BLOCKED', 'Duty times must be HH:MM and the end after the start.');
    if (['staff', 'manager', 'owner'].indexOf(p.role) === -1) H.fail('BLOCKED', 'Role must be staff, manager or owner.');
    var s = p.sundayOff;
    if (!(s === 'every' || (Array.isArray(s) && s.every(function (n) { return n >= 1 && n <= 5; })))) H.fail('BLOCKED', 'Sunday roster is not valid.');
  }
  /** Rules and restrictions hold names. When a name is corrected, they follow, so no rule silently loses a member. */
  function renameEverywhere(ctx, actor, from, to) {
    var swap = function (list) { return Array.isArray(list) ? list.map(function (n) { return n === from ? to : n; }) : list; };
    var has = function (list) { return Array.isArray(list) && list.indexOf(from) !== -1; };
    if (!ctx.db.rows('Rules').length) H.rules(ctx).forEach(function (r) { ctx.db.insert('Rules', r); });
    ctx.db.rows('Rules').forEach(function (r) {
      if (has(r.members) || has(r.emergencyIfAllPresent)) ctx.db.update('Rules', r.id, { members: swap(r.members), emergencyIfAllPresent: swap(r.emergencyIfAllPresent) });
    });
    ctx.db.rows('Restrictions').forEach(function (r) { if (has(r.appliesTo)) ctx.db.update('Restrictions', r.id, { appliesTo: swap(r.appliesTo) }); });
    H.audit(ctx, actor.id, 'people.rename', from, { to: to });
  }
  function savePerson(ctx, actor, p) {
    return ctx.env.withLock(function () {
      owner(actor);
      validPerson(p);
      var clean = {}; PERSON_FIELDS.forEach(function (f) { clean[f] = p[f] === undefined ? '' : p[f]; });
      clean.name = String(clean.name).trim();
      var existing = p.id && H.find(ctx, 'People', p.id);
      var sameName = ctx.db.rows('People').some(function (x) { return x.name === clean.name && x.id !== p.id && x.active !== false; });
      if (sameName) H.fail('BLOCKED', 'Another active person already has this name.');
      if (existing) {
        var losesOwner = existing.role === 'owner' && existing.active !== false && (clean.role !== 'owner' || clean.active === false);
        if (losesOwner && ctx.db.rows('People').filter(function (x) { return x.role === 'owner' && x.active !== false; }).length < 2) H.fail('BLOCKED', 'There must always be one active owner.');
        if (existing.name !== clean.name) renameEverywhere(ctx, actor, existing.name, clean.name);
        // The roster and the active state as they were until yesterday are kept, so days already gone are
        // never judged again by what Settings say from today on.
        var changed = JSON.stringify(existing.sundayOff) !== JSON.stringify(clean.sundayOff) || (existing.active !== false) !== (clean.active !== false) || !!existing.noApproval !== !!clean.noApproval;
        var hours = existing.dutyStart !== clean.dutyStart || existing.dutyEnd !== clean.dutyEnd;
        if (hours) changed = true;
        if (changed) {
          // New duty hours apply from tomorrow (today's arrival is judged by the hours of this morning); the other changes from today.
          var past = Array.isArray(existing.history) ? existing.history.slice() : [], until = hours ? H.today(ctx) : Cal.addDays(H.today(ctx), -1);
          var yest = Cal.addDays(H.today(ctx), -1), old = { sundayOff: existing.sundayOff, active: existing.active !== false, noApproval: !!existing.noApproval, dutyStart: existing.dutyStart, dutyEnd: existing.dutyEnd };
          if (!past.length || past[past.length - 1].until < yest) past.push(Object.assign({ until: yest }, old));
          // Today: the new roster / records-only / active already apply, the old duty hours still do (they change from tomorrow).
          // A second save the same day (hours were already changed today): today's entry takes the new roster / records-only / active too.
          if (!hours && past.length && past[past.length - 1].until === H.today(ctx)) past[past.length - 1] = Object.assign({}, past[past.length - 1], { sundayOff: clean.sundayOff, active: clean.active !== false, noApproval: !!clean.noApproval });
          if (hours && (!past.length || past[past.length - 1].until < until)) past.push(Object.assign({ until: until }, old, { sundayOff: clean.sundayOff, active: clean.active !== false, noApproval: !!clean.noApproval }));
          clean.history = past;
        }
        var before = {}; PERSON_FIELDS.forEach(function (f) { before[f] = existing[f]; });
        ctx.db.update('People', p.id, clean);
        H.audit(ctx, actor.id, 'people.update', p.id, { before: before, after: clean });
        // The change applies from today: today is counted again now, not at the person's next tap.
        if (changed) {
          if (H.hooks.recountDay) H.hooks.recountDay(ctx, p.id, H.today(ctx));
          H.syncLeaveViolations(ctx, p.id);
          if (H.hooks.syncViolations) H.hooks.syncViolations(ctx, p.id, Cal.monthKey(H.today(ctx)));
        }
        return { id: p.id };
      }
      var id = clean.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + ctx.env.randomId().slice(0, 4);
      if (clean.active === '') clean.active = true;
      clean.joinedOn = H.today(ctx); // nobody is marked absent for days before they were added
      ctx.db.insert('People', Object.assign({ id: id, pinSalt: '', pinHash: '', pinTries: 0, pinLockedUntil: 0, pinLockLevel: 0 }, clean));
      H.audit(ctx, actor.id, 'people.create', id, clean);
      return { id: id };
    });
  }

  function setPay(ctx, actor, a) {
    return ctx.env.withLock(function () {
      owner(actor);
      if (!H.find(ctx, 'People', a.personId)) H.fail('NOT_FOUND', 'No such person.');
      ['fixedSalary', 'targetAllowance', 'disciplineBonus', 'dutyHours'].forEach(function (f) { if (!(Number(a[f]) >= 0)) H.fail('BLOCKED', f + ' must be a number.'); });
      if (!(Number(a.dutyHours) > 0)) H.fail('BLOCKED', 'Duty hours must be more than 0.');
      var row = { fixedSalary: +a.fixedSalary, targetAllowance: +a.targetAllowance, disciplineBonus: +a.disciplineBonus, dutyHours: +a.dutyHours, updatedAt: ctx.now, updatedBy: actor.id };
      if (ctx.db.rows('PayInfo').some(function (x) { return x.personId === a.personId; })) ctx.db.update('PayInfo', a.personId, row);
      else ctx.db.insert('PayInfo', Object.assign({ personId: a.personId }, row));
      H.audit(ctx, actor.id, 'pay.set', a.personId, {}); // the amounts are NOT copied into the audit log
      return { ok: true };
    });
  }

  /**
   * Handoff 3.3: when a rule is added or switched on later, a leave that now clashes is marked
   * "Rejected – clash": the one approved LAST gives way, the first approved keeps the slot. Only days
   * from today on, never Varun's overrides. Both people, Aakash and Varun are told.
   */
  function recheckClashes(ctx, actor) {
    var Clash = (typeof require !== 'undefined') ? require('../rules/clash.js') : root.GJClash;
    var today = H.today(ctx), out = [], again = [];
    ctx.db.rows('LeaveRequests').filter(function (r) { return r.status === 'Approved' && r.route !== 'override' && r.route !== 'system' && r.dates.some(function (d) { return d >= today; }); })
      .sort(function (a, b) { return (b.decidedAt || 0) - (a.decidedAt || 0); })
      .forEach(function (r) {
        var person = H.find(ctx, 'People', r.personId);
        if (!person) return;
        var clash = Clash.checkRequest({ person: person.name, dates: r.dates.filter(function (d) { return d >= today; }), extremeEmergency: r.extremeEmergency }, H.peopleMap(ctx), H.approvedAway(ctx, r.id), H.rules(ctx));
        if (clash.ok) return;
        // Days of this leave that are already over were taken as approved leave and stay so: only the days from today on are given back.
        var taken = r.dates.filter(function (d) { return d < today; }), was = r.dates.slice(), back = was.filter(function (d) { return d >= today; });
        if (taken.length) ctx.db.update('LeaveRequests', r.id, { dates: taken, run: taken.length, restrictionViolation: !!r.restrictionViolation && Leave.checkRestrictions(person.name, person, taken, H.restrictions(ctx), r).violations > 0,
          history: H.hist(r.history, [{ at: ctx.now, by: actor.id, action: 'shortened – clash (rule changed)', from: { dates: r.dates } }]) });
        else ctx.db.update('LeaveRequests', r.id, { status: 'Rejected – clash', decisionReason: clash.blocks[0].message, decidedAt: ctx.now, decidedBy: 'system',
          history: H.hist(r.history, [{ at: ctx.now, by: actor.id, action: 'rejected – clash (rule changed)' }]) });
        H.syncLeaveViolations(ctx, r.personId);
        again.push([r.personId, was]);
        H.notify(ctx, r.personId, 'clash', 'Leave: Rejected – clash', H.niceDates(back) + ' \u2014 a clash rule was changed. ' + clash.blocks[0].message, r.id);
        H.byRole(ctx, 'manager').concat(H.byRole(ctx, 'owner')).forEach(function (m) { H.notify(ctx, m.id, 'clash', 'Rejected – clash', person.name + ': ' + clash.blocks[0].message, r.id); });
        var holders = {}; clash.blocks.forEach(function (b) { (b.who || []).forEach(function (w) { holders[w] = 1; }); });
        Object.keys(holders).forEach(function (name) { var h = H.peopleMap(ctx)[name]; if (h) H.notify(ctx, h.id, 'clash', 'A clashing leave was rejected', person.name + ' had ' + H.niceDates(back) + '. Your approved time off keeps the slot.', r.id); });
        out.push(r.id);
      });
    // Days given back are counted again only now: minutes booked here must not decide the next leave in this same check.
    again.forEach(function (x) { x[1].forEach(function (d) { if (H.hooks.recountDay) H.hooks.recountDay(ctx, x[0], d); }); });
    return out;
  }
  function saveRule(ctx, actor, r) {
    return ctx.env.withLock(function () {
      owner(actor);
      var names = ctx.db.rows('People').map(function (p) { return p.name; });
      if (!Array.isArray(r.members) || r.members.length < 2 || !r.members.every(function (m) { return names.indexOf(m) !== -1; })) H.fail('BLOCKED', 'Choose at least 2 people.');
      if (!(r.minPresent >= 1 && r.minPresent < r.members.length)) H.fail('BLOCKED', 'Minimum present must be between 1 and one less than the group size.');
      var e = r.emergencyIfAllPresent, x = r.rosterSundayException;
      if (!(e === null || e === undefined || e === '' || (Array.isArray(e) && e.every(function (m) { return names.indexOf(m) !== -1; })))) H.fail('BLOCKED', 'The extreme-emergency list must be people from the list.');
      if (!(x === null || x === undefined || x === '' || (Array.isArray(x) && x.every(function (n) { return n >= 1 && n <= 5; })))) H.fail('BLOCKED', 'The Sunday exception must be Sunday numbers 1 to 5.');
      var clean = { on: r.on !== false, label: String(r.label || '').trim() || r.id, members: r.members, minPresent: +r.minPresent,
        rosterSundayException: r.rosterSundayException || null, emergencyIfAllPresent: r.emergencyIfAllPresent || null };
      if (r.id && H.find(ctx, 'Rules', r.id)) { ctx.db.update('Rules', r.id, clean); H.audit(ctx, actor.id, 'rules.update', r.id, clean); return { id: r.id, rejected: recheckClashes(ctx, actor) }; }
      var id = 'C' + (ctx.db.rows('Rules').length + 1) + '-' + ctx.env.randomId().slice(0, 3);
      ctx.db.insert('Rules', Object.assign({ id: id }, clean));
      H.audit(ctx, actor.id, 'rules.create', id, clean);
      return { id: id, rejected: recheckClashes(ctx, actor) };
    });
  }

  /** Varun or Aakash can add a restriction (blackout period). */
  function saveRestriction(ctx, actor, r) {
    return ctx.env.withLock(function () {
      boss(actor);
      if (!Cal.isDate(r.from) || !Cal.isDate(r.to) || r.to < r.from) H.fail('BLOCKED', 'Pick a valid date range.');
      var old = r.id && H.find(ctx, 'Restrictions', r.id);
      if (r.id && !old) H.fail('NOT_FOUND', 'No such restriction.');
      // Aakash can add a restriction, and change one he added himself. Changing or switching off
      // any other one lifts a hard rule, and only Varun can do that.
      if (old && actor.role !== 'owner' && old.createdBy !== actor.id) H.fail('FORBIDDEN', 'Only Varun can change or switch off this restriction.');
      var known = ctx.db.rows('People').map(function (p) { return p.name; });
      if (Array.isArray(r.appliesTo) && !r.appliesTo.every(function (n) { return known.indexOf(n) !== -1; })) H.fail('BLOCKED', 'Choose people from the list.');
      need(r.note, 'Write a note, for example "Peak sales season".');
      if (r.rule !== 'no-leave' && r.rule !== 'violation') H.fail('BLOCKED', 'Choose the rule.');
      // Owner 30 Nov 2026: a restriction may cover only part of each day (a meeting). Then nobody may be away in it at all.
      var fromTime = r.fromTime || '', toTime = r.toTime || '';
      if (fromTime || toTime) {
        if (!Cal.isTime(fromTime) || !Cal.isTime(toTime) || toTime <= fromTime) H.fail('BLOCKED', 'Write both times as HH:MM, the end after the start.');
        r.rule = 'no-leave';
      }
      var usual = ctx.db.rows('People').filter(function (p) { return p.active !== false && p.role === 'staff' && !p.noClash; }).map(function (p) { return p.name; }).sort();
      var list = Array.isArray(r.appliesTo) && r.appliesTo.length ? r.appliesTo.slice().sort() : null;
      // The usual ticks (everyone except Anita and Muskan) are stored as "the default", so a person who joins later is covered too.
      if (list && JSON.stringify(list) === JSON.stringify(usual)) list = null;
      var clean = { from: r.from, to: r.to, note: String(r.note).trim(), rule: r.rule, appliesTo: list, on: r.on !== false, fromTime: fromTime, toTime: toTime };
      if (old) { ctx.db.update('Restrictions', r.id, clean); H.audit(ctx, actor.id, 'restrictions.update', r.id, clean); return { id: r.id }; }
      // The same new restriction sent twice (a retry) is one restriction.
      var twin = ctx.db.rows('Restrictions').filter(function (x) { return x.from === clean.from && x.to === clean.to && x.note === clean.note && x.rule === clean.rule && (x.fromTime || '') === fromTime && (x.toTime || '') === toTime && x.on !== false && JSON.stringify(x.appliesTo || null) === JSON.stringify(clean.appliesTo); })[0];
      if (twin) return { id: twin.id, repeated: true };
      var id = 'R' + ctx.env.randomId().slice(0, 6);
      ctx.db.insert('Restrictions', Object.assign({ id: id, createdBy: actor.id, createdAt: ctx.now }, clean));
      H.audit(ctx, actor.id, 'restrictions.create', id, clean);
      return { id: id };
    });
  }

  function setSetting(ctx, actor, key, value) {
    return ctx.env.withLock(function () {
      owner(actor);
      if (!Object.prototype.hasOwnProperty.call(SETTING_KEYS, key)) H.fail('BLOCKED', 'Unknown setting.');
      if (key === 'closedDays' && !(Array.isArray(value) && value.length <= 400 && value.every(Cal.isDate))) H.fail('BLOCKED', 'Closed days must be a list of dates.');
      if (key === 'closedDays') {
        // Adding or removing a closed day re-counts that month: not possible once the month is locked.
        var before = []; try { before = JSON.parse(setting(ctx, 'closedDays') || '[]') || []; } catch (e) { before = []; }
        H.assertOpen(ctx, value.filter(function (d) { return before.indexOf(d) === -1; }).concat(before.filter(function (d) { return value.indexOf(d) === -1; })));
      }
      if (key === 'reminderHours' && !(Number(value) >= 1 && Number(value) <= 48)) H.fail('BLOCKED', 'Reminder hours must be between 1 and 48.');
      if (key === 'startDate' && !Cal.isDate(value)) H.fail('BLOCKED', 'Pick the start date.');
      var changedDays = [];
      if (key === 'closedDays') { var was = H.closedSet(ctx); changedDays = value.filter(function (d) { return !was[d]; }).concat(Object.keys(was).filter(function (d) { return value.indexOf(d) === -1; })); }
      if (key === 'sundayDutyStart' || key === 'sundayDutyEnd') {
        if (!Cal.isTime(value)) H.fail('BLOCKED', 'Write the time as HH:MM.');
        var other = H.settingValue(ctx, key === 'sundayDutyStart' ? 'sundayDutyEnd' : 'sundayDutyStart') || (key === 'sundayDutyStart' ? '17:00' : '12:00');
        if (key === 'sundayDutyStart' ? value >= other : value <= other) H.fail('BLOCKED', 'The Sunday end must be after the start.');
      }
      if (key === 'graceTable') {
        if (!(Array.isArray(value) && value.length && value.length <= 40 && value.every(function (g) {
          return g && typeof g === 'object' && typeof g.item === 'string' && g.item.trim() && typeof g.key === 'string' && /^[a-z0-9-]{1,40}$/.test(g.key) && (g.per === 'month' || g.per === 'quarter');
        }))) H.fail('BLOCKED', 'The grace table is not valid.');
        if (!value.every(function (g) { return typeof g.grace === 'number' && g.grace >= 0 && g.grace <= 31 && Math.floor(g.grace) === g.grace; })) H.fail('BLOCKED', 'Grace must be a whole number from 0 to 31.');
      }
      putSetting(ctx, actor, key, value);
      // Closed days are never written into the rows: everything is counted again from the rows as they
      // are, with the closed days left out. So a closed day entered by mistake can simply be removed again.
      if (key === 'closedDays') {
        ctx.db.rows('People').forEach(function (p) {
          changedDays.forEach(function (d) { if (H.hooks.recountDay) H.hooks.recountDay(ctx, p.id, d); });
          H.syncLeaveViolations(ctx, p.id);
          var months = {}; changedDays.forEach(function (d) { months[Cal.monthKey(d)] = 1; });
          Object.keys(months).forEach(function (m) { if (H.hooks.syncViolations) H.hooks.syncViolations(ctx, p.id, m); });
        });
        // A day that is a working day again and is already over: its absent check runs now (the nightly job only looks 3 days back).
        var start = setting(ctx, 'startDate');
        changedDays.forEach(function (d) { if (value.indexOf(d) === -1 && d < H.today(ctx) && (!start || d >= start) && H.hooks.endOfDay) H.hooks.endOfDay(ctx, d); });
      }
      return { ok: true };
    });
  }

  /** "Set shop location": standing inside the shop, a few seconds of GPS samples are averaged. */
  function setShopPoint(ctx, actor, samples) {
    return ctx.env.withLock(function () {
      boss(actor);
      // The first time, Aakash or Varun sets it standing in the shop. Once set, only Varun can move it.
      if (setting(ctx, 'shopPoint') && actor.role !== 'owner') H.fail('FORBIDDEN', 'The shop location is already set. Only Varun can change it.');
      var good = (Array.isArray(samples) ? samples.slice(0, 60) : []).filter(function (s) { return s && typeof s.lat === 'number' && typeof s.lng === 'number' && isFinite(s.lat) && isFinite(s.lng) && Math.abs(s.lat) <= 90 && Math.abs(s.lng) <= 180; });
      if (good.length < 3) H.fail('BLOCKED', 'Not enough location readings. Stand inside the shop and try again.');
      var lat = good.reduce(function (t, s) { return t + +s.lat; }, 0) / good.length, lng = good.reduce(function (t, s) { return t + +s.lng; }, 0) / good.length;
      putSetting(ctx, actor, 'shopPoint', { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, samples: good.length });
      return { lat: lat, lng: lng };
    });
  }

  /** Everything the Settings screen needs. Owner only. PIN and token data are never included. */
  function getSettings(ctx, actor) {
    owner(actor);
    var pay = {}; ctx.db.rows('PayInfo').forEach(function (p) { pay[p.personId] = { fixedSalary: p.fixedSalary, targetAllowance: p.targetAllowance, disciplineBonus: p.disciplineBonus, dutyHours: p.dutyHours }; });
    var s = {}; ctx.db.rows('Settings').forEach(function (x) { s[x.key] = x.value; });
    return {
      people: ctx.db.rows('People').map(function (p) { var o = { id: p.id, hasPin: !!p.pinHash, pay: pay[p.id] || null }; PERSON_FIELDS.forEach(function (f) { o[f] = p[f]; }); return o; }),
      rules: ctx.db.rows('Rules'), restrictions: ctx.db.rows('Restrictions'), graceTable: graceTable(ctx), settings: s
    };
  }

  var api = { DEFAULT_GRACE: DEFAULT_GRACE, graceTable: graceTable, recordIncident: recordIncident, disputeViolation: disputeViolation, decideDispute: decideDispute, removeViolation: removeViolation, restoreViolation: restoreViolation, markLeaveException: markLeaveException,
    editLeave: editLeave, overrideLeave: overrideLeave, savePerson: savePerson, setPay: setPay, saveRule: saveRule, saveRestriction: saveRestriction,
    setSetting: setSetting, setShopPoint: setShopPoint, getSettings: getSettings };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJAdmin = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/server/views.js =====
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

// ===== src/server/progress.js =====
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

// ===== src/server/webpush.js =====
/**
 * Web Push (VAPID) without any library: P-256 ECDSA signing in plain JavaScript (BigInt), so the
 * Apps Script server can sign the VAPID header itself. Pushes are sent WITHOUT a payload: the phone's
 * service worker then asks the server for the alert text (no message content travels through Google /
 * Apple / Mozilla push servers, and no payload encryption is needed).
 *
 * Owner, 12 Dec 2026: "notification on karo ... sirf uske kaam ki".
 */
(function (root) {
  'use strict';
  var P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
  var N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  var A = P - BigInt(3);
  var G = { x: BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'), y: BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5') };
  var ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2), THREE = BigInt(3), FOUR = BigInt(4), EIGHT = BigInt(8);

  function mod(a, m) { var r = a % m; return r < ZERO ? r + m : r; }
  function inv(a, m) { // extended Euclid
    var t = ZERO, nt = ONE, r = m, nr = mod(a, m);
    while (nr !== ZERO) { var q = r / nr, x = t - q * nt; t = nt; nt = x; x = r - q * nr; r = nr; nr = x; }
    return mod(t, m);
  }
  // Jacobian coordinates: (X, Y, Z) stands for (X/Z^2, Y/Z^3). Z = 0 is the point at infinity.
  function dbl(p) {
    if (p.z === ZERO || p.y === ZERO) return { x: ZERO, y: ONE, z: ZERO };
    var yy = mod(p.y * p.y, P), s = mod(FOUR * p.x * yy, P), zz = mod(p.z * p.z, P);
    var m = mod(THREE * mod((p.x - zz) * (p.x + zz), P), P); // a = -3
    var x = mod(m * m - TWO * s, P);
    var y = mod(m * (s - x) - EIGHT * yy * yy, P);
    var z = mod(TWO * p.y * p.z, P);
    return { x: x, y: y, z: z };
  }
  function add(p, q) {
    if (p.z === ZERO) return q; if (q.z === ZERO) return p;
    var z1z1 = mod(p.z * p.z, P), z2z2 = mod(q.z * q.z, P);
    var u1 = mod(p.x * z2z2, P), u2 = mod(q.x * z1z1, P);
    var s1 = mod(p.y * q.z * z2z2, P), s2 = mod(q.y * p.z * z1z1, P);
    if (u1 === u2) return s1 === s2 ? dbl(p) : { x: ZERO, y: ONE, z: ZERO };
    var h = mod(u2 - u1, P), r = mod(s2 - s1, P), hh = mod(h * h, P), hhh = mod(h * hh, P), v = mod(u1 * hh, P);
    var x = mod(r * r - hhh - TWO * v, P);
    var y = mod(r * (v - x) - s1 * hhh, P);
    var z = mod(p.z * q.z * h, P);
    return { x: x, y: y, z: z };
  }
  function mul(k, pt) {
    var r = { x: ZERO, y: ONE, z: ZERO }, q = { x: pt.x, y: pt.y, z: ONE };
    while (k > ZERO) { if (k & ONE) r = add(r, q); q = dbl(q); k >>= ONE; }
    return r;
  }
  function affine(p) { var zi = inv(p.z, P), zi2 = mod(zi * zi, P); return { x: mod(p.x * zi2, P), y: mod(p.y * zi2 * zi, P) }; }

  function bytesToBig(b) { var h = '0x'; for (var i = 0; i < b.length; i++) h += ('0' + (b[i] & 255).toString(16)).slice(-2); return b.length ? BigInt(h) : ZERO; }
  function bigToBytes(x, len) { var h = x.toString(16); while (h.length < len * 2) h = '0' + h; var out = []; for (var i = 0; i < len; i++) out.push(parseInt(h.substr(i * 2, 2), 16)); return out; }
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function b64url(bytes) {
    var s = '', i;
    for (i = 0; i + 2 < bytes.length; i += 3) { var n = ((bytes[i] & 255) << 16) | ((bytes[i + 1] & 255) << 8) | (bytes[i + 2] & 255); s += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63]; }
    var rest = bytes.length - i;
    if (rest === 1) { var a = (bytes[i] & 255) << 16; s += B64[a >> 18] + B64[(a >> 12) & 63]; }
    if (rest === 2) { var b = ((bytes[i] & 255) << 16) | ((bytes[i + 1] & 255) << 8); s += B64[b >> 18] + B64[(b >> 12) & 63] + B64[(b >> 6) & 63]; }
    return s;
  }
  function fromB64url(s) {
    var out = [], buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) { var v = B64.indexOf(s[i]); if (v < 0) continue; buf = (buf << 6) | v; bits += 6; if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); } }
    return out;
  }
  function utf8(s) { var out = [], e = unescape(encodeURIComponent(s)); for (var i = 0; i < e.length; i++) out.push(e.charCodeAt(i)); return out; }

  /** A new key pair from 32+ random bytes: { d: hex, publicKey: base64url of the 65-byte uncompressed point }. */
  function makeKeys(random) {
    var d = mod(bytesToBig(random), N - ONE) + ONE;
    var q = affine(mul(d, G));
    return { d: d.toString(16), publicKey: b64url([4].concat(bigToBytes(q.x, 32), bigToBytes(q.y, 32))) };
  }
  /** ES256 signature (64 bytes r||s) of a SHA-256 hash, with a random nonce. */
  function sign(hash, dHex, random) {
    var d = BigInt('0x' + dHex), e = bytesToBig(hash);
    for (var tries = 0; tries < 8; tries++) {
      var k = mod(bytesToBig(random(tries)), N - ONE) + ONE;
      var r = mod(affine(mul(k, G)).x, N);
      if (r === ZERO) continue;
      var s = mod(inv(k, N) * (e + r * d), N);
      if (s === ZERO) continue;
      if (s > N / TWO) s = N - s; // low-S form
      return bigToBytes(r, 32).concat(bigToBytes(s, 32));
    }
    throw new Error('signing failed');
  }
  /**
   * The Authorization header for one push service (its origin is the JWT audience).
   * sha256(bytes) -> bytes; random(i) -> 32+ random bytes.
   */
  function vapidAuth(endpoint, keys, subject, nowMs, sha256, random) {
    var aud = /^(https:\/\/[^\/]+)/.exec(endpoint)[1];
    var head = b64url(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    var body = b64url(utf8(JSON.stringify({ aud: aud, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: subject })));
    var input = head + '.' + body;
    var sig = sign(sha256(utf8(input)), keys.d, random);
    return 'vapid t=' + input + '.' + b64url(sig) + ', k=' + keys.publicKey;
  }

  var api = { makeKeys: makeKeys, sign: sign, vapidAuth: vapidAuth, b64url: b64url, fromB64url: fromB64url, utf8: utf8 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJWebPush = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/server/push.js =====
/**
 * Phone notifications (Web Push). Owner, 12 Dec 2026: every person gets a push only for alerts that are
 * about them / need them; no spam; a daily limit; nothing at night.
 *
 * Storage: Script Properties (no new Sheet tab, no schema change).
 *   push.vapid          { d, publicKey }                       the server's key pair (made once)
 *   push.p.<personId>   { subs: [{ endpoint, label, at }], last, day, count }
 * A push carries no text. The phone's service worker asks the server ('notifications') for the alert itself.
 *
 * env needs: props { get(k), set(k, v), del(k), all() }, fetchAll([{ url, headers }]) -> [status], sha256Bytes(bytes),
 * randomBytes() -> 32+ bytes, withLock(fn). Without env.props (old server glue) everything here is a quiet no-op.
 */
(function (root) {
  'use strict';
  var req = (typeof require !== 'undefined') ? require : null;
  var Core = req ? req('./core.js') : root.GJCore;
  var WP = req ? req('./webpush.js') : root.GJWebPush;
  var H = Core._;

  var SUBJECT = 'mailto:varunsaini08581@gmail.com';
  var CAP = { staff: 6, manager: 15, owner: 15 };      // pushes per person per day; more alerts stay in the app
  var QUIET_FROM = 22, QUIET_TO = 8;                   // IST hours: no push at night (the alerts wait in the app)
  var MAX_AGE = 12 * 3600000;                          // an alert older than this is not pushed any more
  var MAX_SUBS = 3;                                    // phones / browsers per person
  // Info-only alerts that the bosses see in the app but are not pushed for (the same idea as the owner's e-mail rule of 30 Nov 2026).
  var NOT_PUSHED = {
    manager: { violation: 1, withdrawn: 1, incident: 1 },
    owner: { violation: 1, absent: 1, withdrawn: 1, incident: 1 }
  };
  // Push services of Chrome / Android, Firefox, Edge / Windows and Safari / iPhone. Nothing else is ever called.
  var HOSTS = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com|web\.push\.apple\.com|[a-z0-9.-]+\.push\.apple\.com)\//;

  function ready(ctx) { return !!(ctx.env && ctx.env.props && ctx.env.fetchAll); }
  function readJson(ctx, key) { try { var v = ctx.env.props.get(key); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function state(ctx, pid) { var s = readJson(ctx, 'push.p.' + pid) || {}; s.subs = Array.isArray(s.subs) ? s.subs : []; return s; }
  function save(ctx, pid, s) { if (s.subs.length) ctx.env.props.set('push.p.' + pid, JSON.stringify(s)); else ctx.env.props.del('push.p.' + pid); }
  function locked(ctx, fn) { return ctx.env.withLock ? ctx.env.withLock(fn) : fn(); }

  function keys(ctx) {
    var k = readJson(ctx, 'push.vapid');
    if (k && k.d && k.publicKey) return k;
    return locked(ctx, function () {
      var again = readJson(ctx, 'push.vapid');
      if (again && again.d && again.publicKey) return again;
      var made = WP.makeKeys(ctx.env.randomBytes());
      ctx.env.props.set('push.vapid', JSON.stringify(made));
      return made;
    });
  }

  function pushKey(ctx) {
    if (!ready(ctx)) H.fail('BLOCKED', 'Notifications are not available on the server yet.');
    return { publicKey: keys(ctx).publicKey };
  }
  function subscribe(ctx, actor, a) {
    if (!ready(ctx)) H.fail('BLOCKED', 'Notifications are not available on the server yet.');
    var endpoint = String(a.endpoint || '');
    if (endpoint.length > 1000 || !HOSTS.test(endpoint)) H.fail('BLOCKED', 'This browser cannot receive notifications.');
    return locked(ctx, function () {
      // One phone belongs to one person: the same endpoint is removed from anybody else (a shared or handed-over phone).
      var all = ctx.env.props.all();
      Object.keys(all).forEach(function (k) {
        if (k.indexOf('push.p.') !== 0 || k === 'push.p.' + actor.id) return;
        var pid = k.slice(7), s = state(ctx, pid), before = s.subs.length;
        s.subs = s.subs.filter(function (x) { return x.endpoint !== endpoint; });
        if (s.subs.length !== before) save(ctx, pid, s);
      });
      var mine = state(ctx, actor.id);
      mine.subs = mine.subs.filter(function (x) { return x.endpoint !== endpoint; });
      mine.subs.push({ endpoint: endpoint, label: String(a.label || '').slice(0, 60), at: ctx.now });
      mine.subs = mine.subs.slice(-MAX_SUBS);
      if (!mine.last) mine.last = ctx.now; // nothing from before the switch-on is pushed
      save(ctx, actor.id, mine);
      return { on: true };
    });
  }
  function unsubscribe(ctx, actor, a) {
    if (!ready(ctx)) return { on: false };
    return locked(ctx, function () {
      var mine = state(ctx, actor.id);
      mine.subs = mine.subs.filter(function (x) { return x.endpoint !== String(a.endpoint || ''); });
      save(ctx, actor.id, mine);
      return { on: false };
    });
  }
  /** Is this phone (endpoint) registered for this person? */
  function status(ctx, actor, a) {
    if (!ready(ctx)) return { available: false, on: false };
    var mine = state(ctx, actor.id);
    return { available: true, on: mine.subs.some(function (x) { return x.endpoint === String(a.endpoint || ''); }) };
  }

  function istHour(ms) { return new Date(ms + H.IST_OFFSET_MS).getUTCHours(); }
  function istDay(ms) { return new Date(ms + H.IST_OFFSET_MS).toISOString().slice(0, 10); }

  /**
   * Sends a push to every person who has new alerts for them since their last push.
   * Called right after a change (the phone asks for it once the change is saved) and by the 5-minute job.
   * Returns { sent, people }.
   */
  function flush(ctx) {
    if (!ready(ctx)) return { sent: 0, people: 0 };
    var hour = istHour(ctx.now);
    if (hour >= QUIET_FROM || hour < QUIET_TO) return { sent: 0, people: 0, quiet: true };
    var all = ctx.env.props.all(), owners = Object.keys(all).filter(function (k) { return k.indexOf('push.p.') === 0; });
    if (!owners.length) return { sent: 0, people: 0 };
    var people = {}; ctx.db.rows('People').forEach(function (p) { people[p.id] = p; });
    var plan = [], before = {};
    locked(ctx, function () {
      if (ctx.db.reset) ctx.db.reset();
      var notes = ctx.db.rows('Notifications'), today = istDay(ctx.now);
      owners.forEach(function (k) {
        var pid = k.slice(7), p = people[pid], s = state(ctx, pid);
        if (!s.subs.length) return;
        if (!p || p.active === false) { s.subs = []; save(ctx, pid, s); return; } // the person has left
        var skip = NOT_PUSHED[p.role] || {}, since = Math.max(Number(s.last) || 0, ctx.now - MAX_AGE);
        var fresh = notes.filter(function (n) { return n.to === pid && Number(n.createdAt) > since && !n.readAt && !skip[n.kind]; });
        if (!fresh.length) return;
        if (s.day !== today) { s.day = today; s.count = 0; }
        if ((s.count || 0) >= (CAP[p.role] || CAP.staff)) return; // today's limit reached: the alerts wait in the app
        before[pid] = { last: s.last, count: s.count, day: s.day };
        s.count = (s.count || 0) + 1;
        s.last = ctx.now;
        save(ctx, pid, s);
        s.subs.forEach(function (sub) { plan.push({ pid: pid, endpoint: sub.endpoint }); });
      });
    });
    if (!plan.length) return { sent: 0, people: 0 };
    var vapid = keys(ctx), auths = {};
    var requests = plan.map(function (x) {
      var origin = /^(https:\/\/[^\/]+)/.exec(x.endpoint)[1];
      if (!auths[origin]) auths[origin] = WP.vapidAuth(x.endpoint, vapid, SUBJECT, ctx.now, ctx.env.sha256Bytes, ctx.env.randomBytes);
      return { url: x.endpoint, headers: { TTL: '43200', Urgency: 'high', Authorization: auths[origin] } };
    });
    var codes = [];
    try { codes = ctx.env.fetchAll(requests); }
    catch (e) {
      // Not sent at all (e.g. the owner has not allowed "connect to an external service" yet): the alerts stay waiting for the next try.
      try { if (typeof console !== 'undefined' && console.warn) console.warn('GJ Leave push not sent: ' + (e && e.message)); } catch (x) { /* no log */ }
      locked(ctx, function () { Object.keys(before).forEach(function (pid) { var s = state(ctx, pid); s.last = before[pid].last; s.count = before[pid].count; s.day = before[pid].day; save(ctx, pid, s); }); });
      return { sent: 0, people: 0, failed: true };
    }
    // A phone that is gone (uninstalled, permission removed, new key): its registration is removed.
    var gone = [];
    plan.forEach(function (x, i) { var c = codes[i]; if (c === 404 || c === 410 || c === 403) gone.push(x); });
    if (gone.length) locked(ctx, function () {
      gone.forEach(function (x) { var s = state(ctx, x.pid); s.subs = s.subs.filter(function (y) { return y.endpoint !== x.endpoint; }); save(ctx, x.pid, s); });
    });
    var sent = codes.filter(function (c) { return c >= 200 && c < 300; }).length;
    var who = {}; plan.forEach(function (x) { who[x.pid] = 1; });
    return { sent: sent, people: Object.keys(who).length };
  }

  var api = { pushKey: pushKey, subscribe: subscribe, unsubscribe: unsubscribe, status: status, flush: flush, CAP: CAP, NOT_PUSHED: NOT_PUSHED, HOSTS: HOSTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJPush = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/server/points.js =====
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

// ===== src/server/jobs.js =====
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

// ===== src/server/api.js =====
/**
 * API dispatcher. One entry point for every call from the phone.
 * request = { action, personId, deviceToken, clientVersion, args }
 * Always returns { ok: true, data } or { ok: false, code, message }.
 *
 * Privacy: every reply is built here from an explicit list of fields. Salary data
 * (PayInfo) is never included in anything that another staff member can receive.
 */
(function (root) {
  'use strict';
  var Core = (typeof require !== 'undefined') ? require('./core.js') : root.GJCore;
  var Att = (typeof require !== 'undefined') ? require('./attendance.js') : root.GJAttendance;
  var Delivery = (typeof require !== 'undefined') ? require('./delivery.js') : root.GJDelivery;
  var Admin = (typeof require !== 'undefined') ? require('./admin.js') : root.GJAdmin;
  var Views = (typeof require !== 'undefined') ? require('./views.js') : root.GJViews;
  var Progress = (typeof require !== 'undefined') ? require('./progress.js') : root.GJProgressSrv;
  var Push = (typeof require !== 'undefined') ? require('./push.js') : root.GJPush;
  var Points = (typeof require !== 'undefined') ? require('./points.js') : root.GJPoints;

  var MIN_CLIENT_VERSION = 1; // version gate: an old cached app must update before it can do anything
  var SERVER_VERSION = 19;    // goes up with every server release; the phone shows it under More
  var Schema = (typeof require !== 'undefined') ? require('./schema.js') : root.GJSchema;
  var Leave = (typeof require !== 'undefined') ? require('../rules/leave.js') : root.GJLeave;

  function leaveView(r, names, viewer) {
    var own = r.personId === viewer.id, boss = viewer.role !== 'staff';
    var v = { id: r.id, personId: r.personId, name: names[r.personId], kind: r.kind, dates: r.dates, halfStart: r.halfStart,
      status: r.status, type: r.type };
    if (own || boss) {
      // The reason is visible only to the applicant, Aakash and Varun.
      v.reasonCode = r.reasonCode; v.reasonText = r.reasonText; v.submittedAt = r.submittedAt; v.route = r.route;
      v.approvals = r.approvals; v.decisionReason = r.decisionReason; v.enteredBy = r.enteredBy ? names[r.enteredBy] : '';
      v.history = r.history; v.run = r.run; v.noticeHours = r.noticeHours;
      v.extremeEmergency = !!r.extremeEmergency; // read-only (22 Dec 2026): "Edit" keeps the request's own mark
      v.noticeException = r.noticeException || ''; v.exceptionNote = r.exceptionNote || ''; v.proofRuleHours = Leave.noticeRule(r.dates[0]).proofNoticeHours;
      if (r.route === 'special' && /^Special/.test(r.status)) v.waitingFor = [r.approvals.aakash === 'yes' ? '' : 'Aakash', r.approvals.varun === 'yes' ? '' : 'Varun'].filter(Boolean).join(' and ');
    }
    return v;
  }

  var PUBLIC = {
    names: function (ctx) {
      // Login screen: names only. Nothing else leaves the server without a bound phone.
      return ctx.db.rows('People').filter(function (p) { return p.active !== false; }).map(function (p) { return { id: p.id, name: p.name }; });
    },
    login: function (ctx, a) { return Core.login(ctx, a.personId, a.pin, a.deviceToken, a.deviceLabel); }
  };

  var PRIVATE = {
    me: function (ctx, actor) {
      var p = ctx.db.rows('People').filter(function (x) { return x.id === actor.id; })[0];
      var shop = ctx.db.rows('Settings').filter(function (x) { return x.key === 'shopPoint'; })[0], point = null;
      try { if (shop) { var sp = JSON.parse(shop.value); point = { lat: sp.lat, lng: sp.lng }; } } catch (e) { point = null; }
      return { id: p.id, name: p.name, role: p.role, group: p.group, dutyStart: p.dutyStart, dutyEnd: p.dutyEnd, reasons: Core.REASONS,
        serverVersion: SERVER_VERSION, schemaVersion: Schema.SCHEMA_VERSION, dressExempt: !!p.dressExempt, deviceShort: String(actor.deviceId || '').slice(-4), shopPoint: point, serverTime: ctx.now };
    },
    previewLeave: function (ctx, actor, a) { return Core.previewLeave(ctx, actor, a); },
    submitLeave: function (ctx, actor, a) { return Core.submitLeave(ctx, actor, a); },
    decideLeave: function (ctx, actor, a) { return Core.decideLeave(ctx, actor, a.id, !!a.approve, a.reason); },
    cancelLeave: function (ctx, actor, a) { return Core.cancelLeave(ctx, actor, a.id, a.reason); },
    myLeaves: function (ctx, actor) {
      var names = nameMap(ctx);
      return ctx.db.rows('LeaveRequests').filter(function (r) { return r.personId === actor.id; }).map(function (r) { return leaveView(r, names, actor); });
    },
    pending: function (ctx, actor) {
      if (actor.role === 'staff') throw err('FORBIDDEN', 'Only Aakash or Varun.');
      var names = nameMap(ctx);
      return ctx.db.rows('LeaveRequests').filter(function (r) { return /^(Pending|Special)/.test(r.status); }).map(function (r) { return leaveView(r, names, actor); });
    },
    staffLeaves: function (ctx, actor) {
      // Aakash / Varun: every running, coming or waiting leave, to cancel or shorten it from the phone.
      if (actor.role === 'staff') throw err('FORBIDDEN', 'Only Aakash or Varun.');
      var names = nameMap(ctx), day = Core._.today(ctx);
      return ctx.db.rows('LeaveRequests').filter(function (r) {
        if (r.status === 'Absent \u2013 unannounced') return r.dates[0] >= Core._.addDays(day, -31); // absences of the last month stay findable (to excuse or take back)
        return (r.status === 'Approved' || r.status === 'Recorded' || /^(Pending|Special)/.test(r.status)) && r.route !== 'system' && r.dates[r.dates.length - 1] >= Core._.addDays(day, -7);
      }).map(function (r) { return leaveView(r, names, actor); }).sort(function (a, b) { return a.dates[0] < b.dates[0] ? -1 : 1; });
    },
    requestShort: function (ctx, actor, a) { return Att.requestShort(ctx, actor, a); },
    effect: function (ctx, actor, a) {
      // Live preview for late / early / going out, shown before the request is sent.
      var me = ctx.db.rows('People').filter(function (x) { return x.id === actor.id; })[0], minutes = +a.minutes;
      if (a.kind !== 'out' && /^\d{2}:\d{2}$/.test(a.time || '')) {
        var hrs = Core._.dutyOn(ctx, me, a.date), t = +a.time.slice(0, 2) * 60 + +a.time.slice(3), s = +hrs.start.slice(0, 2) * 60 + +hrs.start.slice(3), e = +hrs.end.slice(0, 2) * 60 + +hrs.end.slice(3);
        minutes = a.kind === 'late' ? t - s : e - t;
      }
      if (!(minutes > 0)) return { counted: 0, lines: [] };
      if (a.date !== undefined && a.date !== '' && !(typeof a.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.date))) throw err('BLOCKED', 'Pick an exact date.');
      return Att.effectOf(ctx, actor.id, a.kind, minutes, a.date);
    },
    // Owner 17 Dec 2026: delivery days.
    deliveryStart: function (ctx, actor, a) { return Delivery.start(ctx, actor, a); },
    deliveryCancel: function (ctx, actor) { return Delivery.cancel(ctx, actor); },
    deliveryTrack: function (ctx, actor, a) { return Delivery.track(ctx, actor, a); },
    deliveryTimeline: function (ctx, actor, a) { return Delivery.timeline(ctx, actor, a); },
    deliveryStaff: function (ctx, actor) { return Delivery.staffList(ctx, actor); },
    deliverySet: function (ctx, actor, a) { return Delivery.setAllowed(ctx, actor, a); },
    decideShort: function (ctx, actor, a) { return Att.decideShort(ctx, actor, a.id, !!a.approve, a.reason); },
    checkIn: function (ctx, actor, a) {
      // a = what PREPARE.checkIn made of the phone's request. Inside the server lock, on fresh data:
      // a second copy of the same check-in (a retry, a second tab) is refused here.
      var result = Att.checkIn(ctx, actor, { lat: a.lat, lng: a.lng, accuracy: a.accuracy, dress: a.dress, photoId: a.photoId, thumbId: a.thumbId });
      ctx.db.insert('Thumbs', { id: a.thumbId, personId: actor.id, date: Core._.today(ctx), data: a.thumb });
      return result;
    },
    photo: function (ctx, actor, a) {
      if (typeof a.id !== 'string' || !a.id) throw err('NOT_FOUND', 'No such photo.');
      var p = ctx.db.rows('Punches').filter(function (x) { return x.photoId === a.id || x.thumbId === a.id; })[0];
      if (!p) throw err('NOT_FOUND', 'No such photo.');
      var isThumbToday = p.thumbId === a.id && p.date === Core._.today(ctx);   // "Today at GJ": everyone
      if (!(isThumbToday || actor.role !== 'staff' || p.personId === actor.id)) throw err('FORBIDDEN', 'You cannot see this photo.');
      if (p.thumbId === a.id) {
        var th = ctx.db.tail('Thumbs', 80).filter(function (x) { return x.id === a.id; })[0]; // recent thumbnails only
        if (th) return { data: th.data };
        return { data: ctx.env.readPhoto(p.photoId) }; // older than the recent rows: fall back to the photo itself
      }
      return { data: ctx.env.readPhoto(a.id) };
    },
    decideDress: function (ctx, actor, a) { return Att.decideDress(ctx, actor, a.id, !!a.confirm, Admin.recordIncident); },
    manualCheckIn: function (ctx, actor, a) { return Att.manualCheckIn(ctx, actor, a); },
    manualCheckOut: function (ctx, actor, a) { return Att.manualCheckOut(ctx, actor, a); },
    inShopNow: function (ctx, actor) { return Att.inShopNow(ctx, actor); },
    sendHomeEarly: function (ctx, actor, a) { return Att.sendHomeEarly(ctx, actor, { personIds: a.personIds, reason: a.reason }); },
    undoCheckOut: function (ctx, actor, a) { return Att.undoCheckOut(ctx, actor, a); },
    cancelShort: function (ctx, actor, a) { return Att.cancelShort(ctx, actor, a.id); },
    overrideShort: function (ctx, actor, a) { return Att.overrideShort(ctx, actor, a); },
    changeShort: function (ctx, actor, a) { return Att.changeShort(ctx, actor, a.id, a.time, a.reason); },
    keepAbsent: function (ctx, actor, a) { return Att.keepAbsent(ctx, actor, a.id); },
    checkOut: function (ctx, actor, a) { return Att.checkOut(ctx, actor, { lat: a.lat, lng: a.lng, accuracy: a.accuracy, photoId: a.photoId }); },
    goingOut: function (ctx, actor, a) { return Att.goingOut(ctx, actor, a); },
    decideOuting: function (ctx, actor, a) { return Att.decideOuting(ctx, actor, a.id, !!a.approve, a.reason); },
    imBack: function (ctx, actor, a) { return Att.imBack(ctx, actor, a.id); },
    confirmBack: function (ctx, actor, a) { return Att.confirmBack(ctx, actor, a.id, a.correctedTime); },
    remindBack: function (ctx, actor, a) { return Att.remindBack(ctx, actor, a.id); },
    excuseAbsence: function (ctx, actor, a) { return Att.excuseAbsence(ctx, actor, a.id, a.reason); },
    myMonth: function (ctx, actor, a) {
      // A staff member sees only their own month. Aakash and Varun may open anyone's.
      var personId = a.personId || actor.id;
      if (personId !== actor.id && actor.role === 'staff') throw err('FORBIDDEN', 'You can see only your own page.');
      if (typeof personId !== 'string' || !ctx.db.rows('People').some(function (p) { return p.id === personId; })) throw err('NOT_FOUND', 'No such person.');
      var m = Att.myMonth(ctx, personId, a.month), items = {};
      Admin.graceTable(ctx).forEach(function (g) { items['manual:' + g.key] = g.item; });
      // A violation is shown with its plain name and, when Aakash recorded it, his note: the person must know what to dispute.
      m.violations = (m.violations || []).map(function (v) { return Object.assign({}, v, { label: items[v.rule] ? 'Recorded by Aakash: ' + items[v.rule] : Core._.ruleLabel(v.rule) }); });
      return m;
    },
    today: function (ctx, actor) {
      var date = Core._.today(ctx);
      var mine = function (tab, later) { return ctx.db.rows(tab).filter(function (r) { return r.personId === actor.id && (later ? r.date >= date : r.date === date); }); };
      var punches = mine('Punches');
      var pick = function (kind) { var p = punches.filter(function (x) { return x.kind === kind; })[0]; return p ? { at: p.at, flag: p.flag } : null; };
      // The outing that needs the person now (waiting or out) comes first; outings that only wait for Aakash's
      // "Confirm back" are listed apart, so a new going-out asked meanwhile is never hidden behind an earlier one.
      var open = mine('Outings').filter(function (o) { return o.status === 'Pending' || o.status === 'Approved' || o.status === 'Back'; });
      var outing = open.filter(function (o) { return o.status !== 'Back'; })[0] || open[0];
      var outView = function (o) { return { id: o.id, status: o.status, reason: o.reason, approvedAt: o.approvedAt, backAt: o.backAt, minutes: o.minutes }; };
      // Owner 11 Dec 2026: that day's duty hours (Sunday hours on a Sunday), so the app does not show the weekday hours.
      var self = ctx.db.rows('People').filter(function (x) { return x.id === actor.id; })[0];
      var duty = self ? Core._.dutyOn(ctx, self, date) : null;
      return { date: date, serverTime: ctx.now, duty: duty ? { start: duty.start, end: duty.end } : null, hints: Att.hints(ctx, actor.id), checkIn: pick('in'), checkOut: pick('out'),
        delivery: Delivery.mine(ctx, actor),
        outing: outing ? outView(outing) : null, outingsBack: open.filter(function (o) { return o !== outing && o.status === 'Back'; }).map(outView),
        // Today's and all coming late / early requests, so one sent for another day does not vanish from sight.
        shorts: mine('ShortRequests', true).filter(function (q) { return q.status === 'Pending' || q.status === 'Approved' || (q.status === 'Rejected' && q.date === date); })
          .map(function (q) { return { id: q.id, date: q.date, kind: q.kind, time: q.time, status: q.status, decisionReason: q.decisionReason }; }) };
    },
    approvals: function (ctx, actor) {
      if (actor.role === 'staff') throw err('FORBIDDEN', 'Only Aakash or Varun.');
      var names = nameMap(ctx);
      // The same test as changeShort: counted for the day already, or the check-in / check-out it is about exists.
      // Read only when an approved request of today is there (a later day cannot have happened yet).
      var shortUsed = null, punched = null;
      var shortHappened = function (q) {
        if (q.date !== Core._.today(ctx)) return false;
        if (!shortUsed) {
          shortUsed = {}; ctx.db.rows('DayMinutes').forEach(function (m) { if (m.shortId) shortUsed[m.shortId] = 1; });
          punched = {}; ctx.db.rows('Punches').forEach(function (p) { punched[p.personId + '|' + p.date + '|' + p.kind] = 1; });
        }
        return !!(shortUsed[q.id] || punched[q.personId + '|' + q.date + '|' + (q.kind === 'late' ? 'in' : 'out')]);
      };
      var out = {
        leaves: ctx.db.rows('LeaveRequests').filter(function (r) {
          if (!/^(Pending|Special)/.test(r.status)) return false;
          if (r.personId === actor.id) return false; // nobody decides his own request
          // A special request this approver has already said yes to waits for the other one, not for him.
          return !(r.route === 'special' && r.approvals[actor.role === 'owner' ? 'varun' : 'aakash'] === 'yes');
        }).map(function (r) { return Object.assign(leaveView(r, names, actor), { context: Views.pendingContext(ctx, r) }); }),
        absences: ctx.db.rows('LeaveRequests').filter(function (r) { return r.status === 'Absent \u2013 unannounced' && r.decidedBy === 'system' && !Core._.closedSet(ctx)[r.dates[0]]; }).map(function (r) { return { id: r.id, name: names[r.personId], dates: r.dates }; }),
        outings: ctx.db.rows('Outings').filter(function (o) { return o.status === 'Pending' || o.status === 'Back'; }).map(function (o) {
          return { id: o.id, name: names[o.personId], status: o.status, reason: o.reason, expectedMinutes: o.expectedMinutes, requestedAt: o.requestedAt, approvedAt: o.approvedAt, backAt: o.backAt, minutes: o.minutes };
        }),
        // Out right now: if the person never taps "I'm back", Aakash closes it with the real time.
        outNow: ctx.db.rows('Outings').filter(function (o) { return o.status === 'Approved'; }).map(function (o) {
          return { id: o.id, name: names[o.personId], date: o.date, reason: o.reason, expectedMinutes: o.expectedMinutes, approvedAt: o.approvedAt };
        }),
        shorts: ctx.db.rows('ShortRequests').filter(function (q) { return q.status === 'Pending'; })
          .map(function (q) { return { id: q.id, name: names[q.personId], kind: q.kind, date: q.date, time: q.time, submittedAt: q.submittedAt }; }),
        // Owner 12 Dec 2026: approved late / early requests from today on, so a wrong time can be changed.
        // 13 Dec 2026: only those 'changeShort' can still change (the person has not yet arrived / left for it).
        shortsAhead: ctx.db.rows('ShortRequests').filter(function (q) { return q.status === 'Approved' && q.date >= Core._.today(ctx) && q.personId !== actor.id && !shortHappened(q); })
          .map(function (q) { return { id: q.id, name: names[q.personId], kind: q.kind, date: q.date, time: q.time }; }),
        // Owner 30 Nov 2026: automatic dress check off; old flags are no longer shown for a decision.
        dress: (Att._dressCheckOn && Att._dressCheckOn() ? ctx.db.rows('Punches') : []).filter(function (x) { return x.dress && !x.dressDecision && Att.dressIssues(x.dress).length; })
          .map(function (x) { return { id: x.id, name: names[x.personId], date: x.date, issues: Att.dressIssues(x.dress), belt: x.dress.belt, photoId: x.photoId }; }),
        devices: []
      };
      var ownerIds = {}; ctx.db.rows('People').forEach(function (p) { if (p.role === 'owner') ownerIds[p.id] = 1; });
      // The manager sees only the owner's own new phone (he approves it when the owner has lost his phone).
      if (actor.role !== 'staff') out.devices = ctx.db.rows('Devices').filter(function (d) { return d.status === 'pending' && (actor.role === 'owner' || ownerIds[d.personId]); })
        .map(function (d) {
          var card = { id: d.id, name: names[d.personId], label: d.label, requestedAt: d.requestedAt };
          if (d.decidedBy === 'asked-again') card.askedAgainAt = d.decidedAt; // the sign-in was repeated: the request belongs to the phone that asked last
          if (actor.role !== 'owner') card.ownerRecovery = true;              // the manager may approve it, nothing else
          return card;
        });
      return out;
    },
    // management
    recordIncident: function (ctx, actor, a) { return Admin.recordIncident(ctx, actor, a); },
    // GJ Points (owner 21 Dec 2026)
    pointItems: function (ctx, actor) {
      if (actor.role === 'staff') throw err('FORBIDDEN', 'Only Aakash or Varun.');
      return { items: Points.items().filter(function (i) { return i.source === 'manual'; }),
        people: ctx.db.rows('People').filter(function (p) { return p.active !== false && p.role === 'staff'; }).map(function (p) { return { id: p.id, name: p.name }; }) };
    },
    points: function (ctx, actor, a) { return Points.list(ctx, actor, a && a.month); },
    recordPoint: function (ctx, actor, a) { return Points.record(ctx, actor, a); },
    removePoint: function (ctx, actor, a) { return Points.remove(ctx, actor, a.id, a.note); },
    incidentItems: function (ctx, actor) {
      if (actor.role === 'staff') throw err('FORBIDDEN', 'Only Aakash or Varun.');
      return { items: Admin.graceTable(ctx), people: ctx.db.rows('People').filter(function (p) { return p.active !== false && p.role === 'staff'; }).map(function (p) { return { id: p.id, name: p.name }; }) };
    },
    disputeViolation: function (ctx, actor, a) { return Admin.disputeViolation(ctx, actor, a.id, a.text); },
    decideDispute: function (ctx, actor, a) { return Admin.decideDispute(ctx, actor, a.id, !!a.uphold, a.note); },
    removeViolation: function (ctx, actor, a) { return Admin.removeViolation(ctx, actor, a.id, a.note); },
    markLeaveException: function (ctx, actor, a) { return Admin.markLeaveException(ctx, actor, a.id, a.kind == null ? '' : String(a.kind), a.note); },
    restoreViolation: function (ctx, actor, a) { return Admin.restoreViolation(ctx, actor, a.id, a.note); },
    undoCheckIn: function (ctx, actor, a) { return Att.undoCheckIn(ctx, actor, a); },
    /** Owner 27 Dec 2026: "I have checked these". The reminder mails stop for every violation written up to the newest one he was shown. */
    violationsSeen: function (ctx, actor, a) {
      if (actor.role !== 'owner') Core._.fail('FORBIDDEN', 'Only the owner can do this.');
      return ctx.env.withLock(function () {
        var upTo = Math.min(Number(a.upTo) || 0, ctx.now), had = ctx.db.rows('Settings').filter(function (x) { return x.key === 'violationsSeenAt'; })[0];
        if (!(upTo > 0)) Core._.fail('BLOCKED', 'Nothing to mark.');
        if (had) { if (upTo > (Number(had.value) || 0)) ctx.db.update('Settings', 'violationsSeenAt', { value: String(upTo), updatedAt: ctx.now, updatedBy: actor.id }); }
        else ctx.db.insert('Settings', { key: 'violationsSeenAt', value: String(upTo), updatedAt: ctx.now, updatedBy: actor.id });
        Core._.audit(ctx, actor.id, 'violations.seen', '', { upTo: upTo });
        return { seen: true };
      });
    },
    /** Owner: every violation of a month, active and removed, to remove or put back. */
    violations: function (ctx, actor, a) {
      if (actor.role !== 'owner') Core._.fail('FORBIDDEN', 'Only the owner can see this.');
      var month = a && /^\d{4}-\d{2}$/.test(a.month) ? a.month : Core._.today(ctx).slice(0, 7), names = {};
      ctx.db.rows('People').forEach(function (p) { names[p.id] = p.name; });
      var seen = Number(Core._.settingValue(ctx, 'violationsSeenAt')) || 0;
      return ctx.db.rows('Violations').filter(function (v) { return String(v.date).slice(0, 7) === month; })
        .sort(function (x, y) { return x.date < y.date ? 1 : x.date > y.date ? -1 : 0; })
        .map(function (v) { return { id: v.id, name: names[v.personId] || v.personId, date: v.date, rule: v.rule, note: v.note || '', removed: v.disputeState === 'removed', state: v.disputeState || '', at: v.createdAt, unseen: v.disputeState !== 'removed' && Number(v.createdAt) > seen }; });
    },
    disputes: function (ctx, actor) {
      if (actor.role !== 'owner') throw err('FORBIDDEN', 'Only the owner.');
      var names = nameMap(ctx);
      return ctx.db.rows('Violations').filter(function (v) { return v.disputeState === 'open'; })
        .map(function (v) { return { id: v.id, name: names[v.personId], date: v.date, rule: v.rule, note: v.note, text: v.disputeText, disputeAt: v.disputeAt }; });
    },
    editLeave: function (ctx, actor, a) { return Admin.editLeave(ctx, actor, a.id, a); },
    overrideLeave: function (ctx, actor, a) { return Admin.overrideLeave(ctx, actor, a); },
    getSettings: function (ctx, actor) { return Admin.getSettings(ctx, actor); },
    savePerson: function (ctx, actor, a) { return Admin.savePerson(ctx, actor, a); },
    setPay: function (ctx, actor, a) { return Admin.setPay(ctx, actor, a); },
    saveRule: function (ctx, actor, a) { return Admin.saveRule(ctx, actor, a); },
    saveRestriction: function (ctx, actor, a) { return Admin.saveRestriction(ctx, actor, a); },
    restrictions: function (ctx, actor) {
      if (actor.role === 'staff') throw err('FORBIDDEN', 'Only Aakash or Varun.');
      return { list: ctx.db.rows('Restrictions'), people: ctx.db.rows('People').filter(function (p) { return p.active !== false && p.role === 'staff'; }).map(function (p) { return p.name; }) };
    },
    setSetting: function (ctx, actor, a) { return Admin.setSetting(ctx, actor, a.key, a.value); },
    setShopPoint: function (ctx, actor, a) { return Admin.setShopPoint(ctx, actor, a.samples); },
    board: function (ctx, actor) { return Views.board(ctx, actor); },
    // Levels, XP, streaks, badges (owner 9 Dec 2026: everyone sees everyone's progress; never leave, violation or pay).
    progress: function (ctx, actor) { return Progress.progress(ctx, actor); },
    todayAtGJ: function (ctx, actor, a) { return Views.todayAtGJ(ctx, actor, a && a.date); },
    calendar: function (ctx, actor, a) { return Views.calendar(ctx, actor, a.month); },
    myRestrictions: function (ctx, actor) { return Views.myRestrictions(ctx, actor); },
    monthReport: function (ctx, actor, a) { return Views.monthReport(ctx, actor, a.month); },
    lockMonth: function (ctx, actor, a) { return Views.lockMonth(ctx, actor, a.month); },
    addCorrection: function (ctx, actor, a) { return Views.addCorrection(ctx, actor, a.month, a.personId, a.note); },
    signOut: function (ctx, actor) { return Core.signOut(ctx, actor); },
    setPin: function (ctx, actor, a) { return Core.setPin(ctx, actor, a.personId, a.pin); },
    devices: function (ctx, actor) {
      if (actor.role !== 'owner') throw err('FORBIDDEN', 'Only the owner.');
      var names = nameMap(ctx);
      return ctx.db.rows('Devices').map(function (d) { return { id: d.id, name: names[d.personId], label: d.label, status: d.status, requestedAt: d.requestedAt, decidedAt: d.decidedAt }; });
    },
    decideDevice: function (ctx, actor, a) { return Core.decideDevice(ctx, actor, a.id, !!a.approve); },
    // Phone notifications (owner, 12 Dec 2026). They use their own short lock (Script Properties), never the Sheet lock.
    pushKey: function (ctx) { return Push.pushKey(ctx); },
    pushSubscribe: function (ctx, actor, a) { return Push.subscribe(ctx, actor, a); },
    pushUnsubscribe: function (ctx, actor, a) { return Push.unsubscribe(ctx, actor, a); },
    pushStatus: function (ctx, actor, a) { return Push.status(ctx, actor, a); },
    pushFlush: function (ctx) { var r = Push.flush(ctx); return { sent: r.sent }; },
    batch: function () { return []; }, // handled in handle() (needs the whole request)
    notifications: function (ctx, actor) {
      return ctx.db.rows('Notifications').filter(function (n) { return n.to === actor.id; }).slice(-50)
        .map(function (n) { return { id: n.id, kind: n.kind, title: n.title, body: n.body, ref: n.ref, createdAt: n.createdAt, readAt: n.readAt }; });
    }
  };

  function nameMap(ctx) { var m = {}; ctx.db.rows('People').forEach(function (p) { m[p.id] = p.name; }); return m; }
  function err(code, message) { var e = new Error(message); e.code = code; return e; }

  // Actions that only read. Everything else changes data and runs, from start to end, inside the server lock.
  var READ_ONLY = { points: 1, pointItems: 1, violations: 1, me: 1, previewLeave: 1, myLeaves: 1, pending: 1, effect: 1, photo: 1, myMonth: 1, today: 1, approvals: 1, incidentItems: 1,
    disputes: 1, staffLeaves: 1, getSettings: 1, restrictions: 1, board: 1, todayAtGJ: 1, inShopNow: 1, calendar: 1, myRestrictions: 1, monthReport: 1, devices: 1, notifications: 1, progress: 1,
    pushKey: 1, pushSubscribe: 1, pushUnsubscribe: 1, pushStatus: 1, pushFlush: 1, batch: 1, deliveryTimeline: 1, deliveryStaff: 1 };
  var JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+\/]+=*$/;
  var TEXT_ARGS = ['reason', 'note', 'text', 'reasonText', 'overrideReason', 'label', 'deviceLabel', 'reasonCode', 'email', 'phone', 'halfStart', 'photoId', 'name', 'group',
    'dutyStart', 'dutyEnd', 'time', 'date', 'month', 'item', 'from', 'to', 'correctedTime', 'calledAt', 'joinedOn', 'kind', 'forPersonId', 'personId', 'id', 'key', 'endpoint',
    'state', 'place', 'placeOther'];
  var TEXT_MAX = 2000, LIST_MAX = 400, TOTAL_MAX = 12000; // one request, without its photo, is never bigger than this

  /** Slow work that must not hold the lock: the photo upload. Runs after sign-in is checked, before the lock. */
  var PREPARE = {
    checkIn: function (ctx, actor, a) {
      // The check-in photo is taken inside the app (a selfie since 5 Dec 2026) and is required.
      // An app from before the photo check-in sends no photo at all: it must update, it can never check in.
      if (!a.photo || !a.thumb) throw err('UPDATE', 'Please update the app: close it and open it again.');
      // Owner 17 Dec 2026: no check-in without the phone's location.
      if (!Delivery.hasLocation(a)) throw err('LOCATION', 'Location is off. Turn on Location (GPS) and allow it for this app, then check in again. Without location the check-in is not allowed.');
      if (typeof a.photo !== 'string' || typeof a.thumb !== 'string' || a.photo.length > 900000 || a.thumb.length > 45000) throw err('BLOCKED', 'The photo is too large. Please try again.');
      // Only a picture made by the app is stored: never a link that other phones would then load.
      if (!JPEG.test(a.thumb) || !JPEG.test(a.photo)) throw err('BLOCKED', 'The photo could not be read. Please take it again.');
      if (ctx.db.rows('Punches').some(function (x) { return x.personId === actor.id && x.date === Core._.today(ctx) && x.kind === 'in'; })) throw err('BLOCKED', 'You have already checked in today.');
      var stamp = Core._.today(ctx) + '_' + actor.id + '_' + ctx.now;
      // Full photo: private Drive folder. Thumbnail: a small cell in the Thumbs tab (no second Drive file).
      return { lat: a.lat, lng: a.lng, accuracy: a.accuracy, dress: a.dress, thumb: a.thumb, photoId: ctx.env.savePhoto(stamp + '.jpg', a.photo), thumbId: 't_' + ctx.env.randomId() };
    },
    // Owner, 25 Nov 2026: the check-out needs a photo too (proof of where and when the day was ended).
    checkOut: function (ctx, actor, a) {
      if (!a.photo) throw err('UPDATE', 'Please update the app: close it and open it again.');
      if (typeof a.photo !== 'string' || a.photo.length > 900000) throw err('BLOCKED', 'The photo is too large. Please try again.');
      if (!JPEG.test(a.photo)) throw err('BLOCKED', 'The photo could not be read. Please take it again.');
      if (!Delivery.hasLocation(a)) throw err('LOCATION', 'Location is off. Turn on Location (GPS) and allow it for this app, then check out again. Without location the check-out is not allowed.');
      var date = Core._.today(ctx), mine = ctx.db.rows('Punches').filter(function (x) { return x.personId === actor.id && x.date === date; });
      if (!mine.some(function (x) { return x.kind === 'in'; })) throw err('BLOCKED', 'Check in first.');
      if (mine.some(function (x) { return x.kind === 'out'; })) throw err('BLOCKED', 'You have already checked out today.');
      return { lat: a.lat, lng: a.lng, accuracy: a.accuracy, photoId: ctx.env.savePhoto(date + '_' + actor.id + '_' + ctx.now + '_out.jpg', a.photo) };
    }
  };

  function own(map, key) { return typeof key === 'string' && Object.prototype.hasOwnProperty.call(map, key); }

  /** Sizes are enforced here, not only in the phone: no text beyond 2,000 characters, no endless lists. */
  function checkSizes(v, key, depth) {
    if (typeof v === 'string') {
      var max = key === 'photo' ? 900000 : key === 'thumb' ? 45000 : TEXT_MAX;
      if (v.length > max) throw err('BLOCKED', 'That text is too long.');
    } else if (v && typeof v === 'object') {
      if (depth > 5) throw err('BLOCKED', 'The request is not valid.');
      var keys = Object.keys(v);
      if (keys.length > LIST_MAX) throw err('BLOCKED', 'That list is too long.');
      keys.forEach(function (k) { checkSizes(v[k], k, depth + 1); });
    }
  }

  /**
   * Run a changing action inside the server lock. Whatever was read while waiting for the lock is
   * thrown away first, so every decision is made on what the Sheet holds NOW. If the action is
   * refused half-way, nothing of it is saved (except a counted wrong PIN).
   */
  function locked(ctx, fn) {
    return ctx.env.withLock(function () {
      if (ctx.db.reset) ctx.db.reset();
      try { return fn(); }
      catch (e) { if (!(e && e.keep) && ctx.db.discard) ctx.db.discard(); throw e; }
    });
  }

  // Speed (12 Dec 2026): several reads in one request (one Apps Script start-up instead of 3 or 4, the Sheet read once).
  // Only reads; each answer is exactly what the single call would have answered.
  var BATCHABLE = { points: 1, pointItems: 1, me: 1, today: 1, notifications: 1, approvals: 1, myMonth: 1, myLeaves: 1, myRestrictions: 1, board: 1, todayAtGJ: 1, calendar: 1, monthReport: 1,
    getSettings: 1, restrictions: 1, incidentItems: 1, disputes: 1, devices: 1, pending: 1, staffLeaves: 1, progress: 1, violations: 1, inShopNow: 1,
    previewLeave: 1 }; // 22 Dec 2026 (server 17): Apply asks for the result together with its lists (one start-up instead of two)
  function batch(ctx, actor, args, request) {
    var calls = Array.isArray(args.calls) ? args.calls.slice(0, 12) : [];
    return calls.map(function (c) {
      try {
        if (!c || typeof c !== 'object' || !own(BATCHABLE, c.action) || !own(READ_ONLY, c.action)) return { ok: false, code: 'UNKNOWN', message: 'Unknown action.' };
        var a = c.args && typeof c.args === 'object' && !Array.isArray(c.args) ? c.args : {};
        for (var ti = 0; ti < TEXT_ARGS.length; ti++) { var tv = a[TEXT_ARGS[ti]]; if (tv !== undefined && tv !== null && typeof tv !== 'string') return { ok: false, code: 'BLOCKED', message: 'The request is not valid.' }; }
        return { ok: true, data: PRIVATE[c.action](ctx, actor, a) };
      } catch (e) {
        if (e && e.code) return { ok: false, code: e.code, message: e.message };
        var ref = 'E' + String(ctx && ctx.now || 0).slice(-7);
        try { if (typeof console !== 'undefined' && console.error) console.error('GJ Leave error ' + ref + ' in batch "' + (c && c.action) + '": ' + (e && (e.stack || e.message || e))); } catch (e2) { /* no log */ }
        return { ref: ref, ok: false, code: 'ERROR', message: 'Something went wrong. Please try again.' };
      }
    });
  }

  function handle(ctx, request) {
    try {
      request = request || {};
      var args = request.args && typeof request.args === 'object' && !Array.isArray(request.args) ? request.args : {};
      var action = request.action;
      if (!(request.clientVersion >= MIN_CLIENT_VERSION)) return { ok: false, code: 'UPDATE', message: 'Please update the app.' };
      if (!own(PUBLIC, action) && !own(PRIVATE, action)) return { ok: false, code: 'UNKNOWN', message: 'Unknown action.' };
      checkSizes(args, '', 0);
      // Free-text fields are text for everyone (a list or an object here would be stored and shown as "[object Object]").
      for (var ti = 0; ti < TEXT_ARGS.length; ti++) { var tv = args[TEXT_ARGS[ti]]; if (tv !== undefined && tv !== null && typeof tv !== 'string') return { ok: false, code: 'BLOCKED', message: 'The request is not valid.' }; }
      // The pieces are limited one by one above; here the request as a whole (a text sent as a long list of texts must not slip through).
      var bulk = 0; try { bulk = JSON.stringify(args, function (k, v) { return k === 'photo' || k === 'thumb' ? '' : v; }).length; } catch (e) { bulk = TOTAL_MAX + 1; }
      if (bulk > TOTAL_MAX) return { ok: false, code: 'BLOCKED', message: 'That request is too large.' };
      if (request.personId !== undefined && typeof request.personId !== 'string') return { ok: false, code: 'AUTH', message: 'Please sign in again.' };
      if (action === 'names') return { ok: true, data: PUBLIC.names(ctx, args) };
      if (own(PUBLIC, action)) return { ok: true, data: locked(ctx, function () { return PUBLIC[action](ctx, args); }) };
      // New code on a Sheet that has not been upgraded yet (setupOrUpgrade not run): nothing is
      // attempted, nothing is half-saved, and the phone gets a clear answer.
      if (ctx.db.schemaProblems && ctx.db.schemaProblems().length) return { ok: false, code: 'UPGRADE', message: 'The app is being updated. Please try again in a few minutes.' };
      var actor = Core.authenticate(ctx, request.personId, request.deviceToken);
      // The owner's first phone is in use from its first call (also a read): a repeated first sign-in is then an ordinary new phone request.
      if (actor.deviceId && ctx.db.rows('Devices').some(function (d) { return d.id === actor.deviceId && d.decidedBy === 'bootstrap'; }))
        locked(ctx, function () { var d = ctx.db.rows('Devices').filter(function (x) { return x.id === actor.deviceId && x.decidedBy === 'bootstrap'; })[0]; if (d) ctx.db.update('Devices', d.id, { decidedBy: 'bootstrap-used' }); });
      if (action === 'batch') return { ok: true, data: batch(ctx, actor, args, request) };
      if (own(READ_ONLY, action)) return { ok: true, data: PRIVATE[action](ctx, actor, args) };
      if (own(PREPARE, action)) args = PREPARE[action](ctx, actor, args);
      var photoId = own(PREPARE, action) && args ? args.photoId : '';
      return { ok: true, data: locked(ctx, function () {
        var fresh = Core.authenticate(ctx, request.personId, request.deviceToken); // the phone may have been removed meanwhile
        // The owner's first phone is in use from here on: a repeated first sign-in is then an ordinary new phone request.
        var firstPhone = fresh.deviceId ? ctx.db.rows('Devices').filter(function (d) { return d.id === fresh.deviceId && d.decidedBy === 'bootstrap'; })[0] : null;
        if (firstPhone) ctx.db.update('Devices', firstPhone.id, { decidedBy: 'bootstrap-used' });
        try { return PRIVATE[action](ctx, fresh, args); }
        catch (e) { if (photoId && ctx.env.removePhoto) { try { ctx.env.removePhoto(photoId); } catch (x) { /* the file stays; nothing depends on it */ } } throw e; } // refused after the upload: the photo is not kept
      }) };
    } catch (e) {
      if (e && e.code) return { ok: false, code: e.code, message: e.message };
      // Unexpected: leave a trace the owner or a developer can find (Apps Script: Executions log).
      var ref = 'E' + String(ctx && ctx.now || 0).slice(-7);
      try { if (typeof console !== 'undefined' && console.error) console.error('GJ Leave error ' + ref + ' in "' + (request && request.action) + '": ' + (e && (e.stack || e.message || e))); } catch (e2) { /* no log available */ }
      return { ref: ref, ok: false, code: 'ERROR', message: 'Something went wrong. Please try again.' };
    }
  }

  var api = { handle: handle, MIN_CLIENT_VERSION: MIN_CLIENT_VERSION, SERVER_VERSION: SERVER_VERSION };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJApi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ===== src/gas/main.js =====
/**
 * Apps Script glue (runs only inside Google Apps Script, bound to the "GJ Leave" Sheet).
 * Everything with logic lives in the tested modules above; this file only connects them
 * to SpreadsheetApp, LockService and the web app entry points.
 */

/** Real Sheet behind the grid interface used by the store. */
function gjGrid_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return {
    tabNames: function () { return ss.getSheets().map(function (s) { return s.getName(); }); },
    addTab: function (name) {
      var sh = ss.insertSheet(name);
      if (sh.getMaxColumns() < 40) sh.insertColumnsAfter(sh.getMaxColumns(), 40 - sh.getMaxColumns());
      sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@'); // plain text everywhere
    },
    read: function (name) {
      gjReads_ += 1;
      var sh = ss.getSheetByName(name);
      if (!sh || sh.getLastRow() === 0) return [];
      return sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues();
    },
    append: function (name, row) { return this.appendRows(name, [row]); },
    headers: function (name) {
      var sh = ss.getSheetByName(name);
      if (!sh || sh.getLastRow() === 0) return [];
      return sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    },
    /** The last n data rows of a tab, without reading the whole tab. */
    tail: function (name, n) {
      var sh = ss.getSheetByName(name), last = sh ? sh.getLastRow() : 0;
      if (last < 2) return [];
      var from = Math.max(2, last - n + 1);
      return sh.getRange(from, 1, last - from + 1, sh.getLastColumn()).getDisplayValues();
    },
    appendRows: function (name, rows) { return this.appendMany([{ tab: name, rows: rows }])[name]; },
    /**
     * Appends rows to several tabs. All reads (where does each tab end?) happen first, then all
     * writes, so Apps Script sends the writes together. Returns { tab: 0-based index of the first row }.
     */
    appendMany: function (batch) {
      var plan = batch.map(function (b) {
        var sh = ss.getSheetByName(b.tab);
        return { b: b, sh: sh, at: sh.getLastRow() + 1, max: sh.getMaxRows() };
      });
      var first = {};
      plan.forEach(function (p) {
        var need = p.at + p.b.rows.length - 1;
        if (need > p.max) { // grow the tab; new rows are plain text like the rest
          p.sh.insertRowsAfter(p.max, Math.max(500, need - p.max));
          p.sh.getRange(p.max + 1, 1, p.sh.getMaxRows() - p.max, p.sh.getMaxColumns()).setNumberFormat('@');
        }
        p.sh.getRange(p.at, 1, p.b.rows.length, p.b.rows[0].length).setValues(p.b.rows);
        first[p.b.tab] = p.at - 1;
      });
      return first;
    },
    /** One row as the Sheet shows it now (0-based index, 0 = headers); null when there is no such row. */
    readRow: function (name, index) {
      var sh = ss.getSheetByName(name);
      if (!sh || index + 1 > sh.getLastRow()) return null;
      return sh.getRange(index + 1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    },
    /**
     * Writes the given cells of one row. The row array may have gaps: a gap is a column that is not
     * the app's own (something the owner added), and it is not touched.
     */
    writeRow: function (name, index, row) {
      var sh = ss.getSheetByName(name), start = -1, run = [];
      for (var c = 0; c <= row.length; c++) {
        if (c < row.length && row[c] !== undefined) { if (start === -1) start = c; run.push(row[c]); continue; }
        if (start !== -1) { sh.getRange(index + 1, start + 1, 1, run.length).setNumberFormat('@').setValues([run]); start = -1; run = []; }
      }
    }
  };
}

var gjReads_ = 0;
var gjT_ = {}; // where the time of a request went (returned as _t, for tuning)
function gjTime_(key, fn) { var a = Date.now(); try { return fn(); } finally { gjT_[key] = (gjT_[key] || 0) + Date.now() - a; } }
var gjLockDepth_ = 0;
var gjDb_ = null; // the request's db, so buffered writes are flushed before the lock is released

function gjEnv_() {
  return {
    sha256: function (s) {
      var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
      return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
    },
    randomId: function () { return Utilities.getUuid().replace(/-/g, ''); },
    savePhoto: function (name, data) { return gjTime_('drive', function () { return gjSavePhoto_(name, data); }); },
    readPhoto: function (id) { return gjReadPhoto_(id); },
    removePhoto: function (id) { DriveApp.getFileById(id).setTrashed(true); },
    // Phone notifications (Web Push): keys and registrations live in Script Properties; pushes go only to the browser push services.
    props: {
      get: function (k) { return PropertiesService.getScriptProperties().getProperty(k); },
      set: function (k, v) { PropertiesService.getScriptProperties().setProperty(k, v); },
      del: function (k) { PropertiesService.getScriptProperties().deleteProperty(k); },
      all: function () { return PropertiesService.getScriptProperties().getProperties(); }
    },
    fetchAll: function (list) {
      return gjTime_('push', function () {
        return UrlFetchApp.fetchAll(list.map(function (r) { return { url: r.url, method: 'post', headers: r.headers, payload: '', muteHttpExceptions: true, followRedirects: false }; }))
          .map(function (res) { return res.getResponseCode(); });
      });
    },
    sha256Bytes: function (bytes) {
      return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes.map(function (b) { return b > 127 ? b - 256 : b; })).map(function (b) { return (b + 256) % 256; });
    },
    randomBytes: function () {
      var hex = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid(), out = [];
      hex = hex.replace(/-/g, '');
      for (var i = 0; i + 1 < hex.length && out.length < 40; i += 2) out.push(parseInt(hex.substr(i, 2), 16) ^ Math.floor(Math.random() * 256));
      return out;
    },
    withLock: function (fn) {
      if (gjLockDepth_ > 0) return fn(); // already inside the lock in this run
      var lock = LockService.getScriptLock();
      gjTime_('lockWait', function () { lock.waitLock(25000); });
      gjLockDepth_ += 1;
      // Writes are flushed while the lock is still held. A refused action has already thrown its
      // writes away (GJApi.locked), except a wrong PIN, which must still be counted.
      try { return fn(); } finally { try { if (gjDb_) gjTime_('flush', function () { gjDb_.flush(); }); } finally { gjLockDepth_ -= 1; lock.releaseLock(); } }
    }
  };
}

function gjCache_() {
  var c = CacheService.getScriptCache();
  return {
    getAll: function (keys) { return c.getAll(keys); },
    put: function (k, v, ttl) { c.put(k, v, ttl); },
    putAll: function (map, ttl) { c.putAll(map, ttl); },
    remove: function (k) { c.remove(k); }
  };
}
function gjCachedGrid_() {
  return GJCacheGrid.wrap(gjGrid_(), gjCache_(), Object.keys(GJSchema.TABS), function () { return Utilities.getUuid().slice(0, 8); });
}
function gjCtx_() {
  var ctx = { db: GJStore.open(gjCachedGrid_(), { buffer: true }), now: Date.now(), env: gjEnv_() }; // server time only
  gjDb_ = ctx.db;
  return ctx;
}

/**
 * Run from the editor after a rule change that should apply to days already passed (for example the Sunday hours):
 * every person's every day from startDate to today is counted again (locked months are never touched). Safe to run again.
 */
function recountAllDays() {
  var lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    var ctx = gjCtx_(), H = GJCore._, n = 0;
    var start = H.settingValue(ctx, 'startDate') || H.today(ctx), today = H.today(ctx);
    ctx.db.rows('People').forEach(function (p) {
      for (var d = start; d <= today; d = GJCalendar.addDays(d, 1)) { if (H.hooks.recountDay) { H.hooks.recountDay(ctx, p.id, d); n++; } }
    });
    ctx.db.flush();
    Logger.log('Counted again: ' + n + ' person-days from ' + start + ' to ' + today + '.');
  } finally { lock.releaseLock(); }
}

/** Run once from the editor after pasting the code. Safe to run again. */
function setupOrUpgrade() {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var done = GJStore.setup(gjGrid_(), { today: Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd') });
    // Setup may have changed columns: retire every cached copy.
    var all = {}; Object.keys(GJSchema.TABS).forEach(function (t) { all['v:' + t] = Utilities.getUuid().slice(0, 8); });
    CacheService.getScriptCache().putAll(all, 21600);
    CacheService.getScriptCache().removeAll(Object.keys(GJSchema.TABS).map(function (t) { return 'h:' + t; }));
    Logger.log(done.length ? done.join('\n') : 'Nothing to do. Already up to date.');
    return done;
  } finally { lock.releaseLock(); }
}

function doPost(e) {
  var request = {};
  try { request = JSON.parse(e.postData.contents); } catch (err) { request = {}; }
  var t0 = Date.now(); gjT_ = {};
  var ctx = gjCtx_();
  var reply = GJApi.handle(ctx, request);
  ctx.db.flush(); // anything written outside a locked action
  gjT_.total = Date.now() - t0; gjT_.sheetReads = gjReads_; reply._t = gjT_;
  return ContentService.createTextOutput(JSON.stringify(reply)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, data: { app: 'GJ Leave & Attendance', time: Date.now() } }))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Lists every Google service the app will ever use, so Google asks the owner for
 * permission ONCE (Sheet, email alerts, the private photo folder, timed jobs).
 */
function authorizeAll() {
  SpreadsheetApp.getActiveSpreadsheet().getName();
  MailApp.getRemainingDailyQuota();
  DriveApp.getRootFolder().getName();
  ScriptApp.getProjectTriggers();
  UrlFetchApp.getRequest('https://fcm.googleapis.com/'); // phone notifications (12 Dec 2026)
  return 'Authorized.';
}

// ---------- Timed jobs ----------

function gjMailer_() {
  return {
    quota: function () { return MailApp.getRemainingDailyQuota(); },
    send: function (to, subject, body) { MailApp.sendEmail(to, subject, body, { name: 'GJ Leave & Attendance' }); }
  };
}
function gjJob_(name) {
  var ctx = gjCtx_();
  ctx.env.ownerEmail = Session.getEffectiveUser().getEmail();
  try { return GJJobs.run(ctx, name, gjMailer_()); }
  finally { ctx.db.flush(); } // whatever the job managed to do is saved, also when it stopped half-way
}
function jobEmails() {
  var r = gjJob_('emails');
  try { gjLearnSync_(); } catch (e) { console.warn('GJ Learn sync: ' + (e && e.message)); } // owner 21 Dec 2026: daily learning minimum
  try { GJPush.flush(gjCtx_()); } catch (e) { console.warn('GJ Leave push: ' + (e && e.message)); } // phone notifications the app did not send yet (also those of the timed jobs)
  return r;
}
// ---------- GJ Learn: daily learning minimum (owner 21 Dec 2026) ----------
// Every night from 23:00 IST, GJ Leave tells GJ Learn who checked in today. GJ Learn then judges the day
// (4 new videos done on a duty day, extra videos count for the later days of the same week) and records a
// violation for staff who fell short. Each person gets an alert here; the manager's result goes only to the owner.
var GJ_LEARN_RPC = 'https://xkoktzterfujtcvtptto.supabase.co/rest/v1/rpc/';
var GJ_LEARN_PUBLIC_KEY = 'sb_publishable_BSmr0e554MK4l3fK9b4Brg_VNnLy4ko'; // publishable (public) key; the pairing key below is the secret
function gjLearnCall_(fn, body) {
  var res = UrlFetchApp.fetch(GJ_LEARN_RPC + fn, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: GJ_LEARN_PUBLIC_KEY }, payload: JSON.stringify(body)
  });
  if (res.getResponseCode() !== 200) throw new Error(fn + ' HTTP ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}
/** The pairing key lives only in this project's Script Properties; GJ Learn keeps its hash and accepts the first key only. */
function gjLearnKey_() {
  var props = PropertiesService.getScriptProperties(), key = props.getProperty('learn.key');
  if (key) return key;
  key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  if (gjLearnCall_('learn_duty_register', { p_key: key }) !== true) throw new Error('GJ Learn already has a pairing key - ask Claude to reset it');
  props.setProperty('learn.key', key);
  return key;
}
function gjLearnSync_() {
  var tz = 'Asia/Kolkata', now = new Date(), hm = Utilities.formatDate(now, tz, 'HH:mm');
  var today = Utilities.formatDate(now, tz, 'yyyy-MM-dd'), yday = Utilities.formatDate(new Date(now.getTime() - 86400000), tz, 'yyyy-MM-dd');
  var props = PropertiesService.getScriptProperties(), done = props.getProperty('learn.done') || '';
  var day = hm >= '23:00' ? today : yday; // a night that was missed is sent the next day
  if (done >= day || day < '2026-12-22') return;
  var key = gjLearnKey_();
  var ctx0 = gjCtx_(), people0 = ctx0.db.rows('People'), byId = {};
  people0.forEach(function (p) { byId[p.id] = p; });
  var inIds = {};
  ctx0.db.rows('Punches').forEach(function (x) { if (x.date === day && x.kind === 'in') inIds[x.personId] = 1; });
  var phones = Object.keys(inIds).map(function (id) { return byId[id] && String(byId[id].phone || ''); }).filter(function (m) { return /^[6-9][0-9]{9}$/.test(m); });
  var learn = gjLearnCall_('learn_duty_post', { p_key: key, p_day: day, p_mobiles: phones });
  var calls = gjLearnCall_('calldesk_day_counts', { p_key: key, p_day: day });
  // 24 Dec 2026: CallDesk counts a mistake on the day Varun / Aakash confirm it ("Count as violation", wrong information).
  // A confirm after this job has run (23:00 to midnight) was never read. The day before is read once more: every entry
  // has its own ref, so only what is new comes in (the day's limit of 3 CallDesk points still holds).
  var before = Utilities.formatDate(new Date(new Date(day + 'T12:00:00+05:30').getTime() - 86400000), tz, 'yyyy-MM-dd'), callsBefore = null;
  if (before >= '2026-12-24') { try { callsBefore = gjLearnCall_('calldesk_day_counts', { p_key: key, p_day: before }); } catch (e) { console.warn('CallDesk, day before: ' + (e && e.message)); } }
  var ctx = gjCtx_();
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    if (callsBefore) GJPoints.fromSync(ctx, before, [], callsBefore);
    GJPoints.fromSync(ctx, day, learn, calls);
  });
  ctx.db.flush();
  props.setProperty('learn.done', day);
}

/**
 * Run ONCE from the editor (owner, 24 Dec 2026): removes every CallDesk point recorded so far (CallDesk changed its
 * rules), then reads CallDesk again for 22 and 23 Dec with the new rules. Old items keep their refs, so only the new
 * kind of entries (a low AI score counted by Varun / Aakash) can come back.
 */
function calldeskReset() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('calldesk.reset.2026-12-24')) { Logger.log('Already done.'); return; }
  var key = gjLearnKey_(), days = ['2026-12-22', '2026-12-23'], calls = {};
  days.forEach(function (d) { calls[d] = gjLearnCall_('calldesk_day_counts', { p_key: key, p_day: d }); Logger.log(d + ': ' + JSON.stringify(calls[d])); });
  var ctx = gjCtx_(), out = {};
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner'; })[0];
    out.removed = GJPoints.removeAllCallDesk(ctx, owner, 'CallDesk rules changed on 24 Dec 2026: all earlier CallDesk points removed by Varun');
    days.forEach(function (d) { out[d] = GJPoints.fromSync(ctx, d, [], calls[d]).calldesk; });
  });
  ctx.db.flush();
  props.setProperty('calldesk.reset.2026-12-24', String(Date.now()));
  Logger.log(JSON.stringify(out));
  var left = gjCtx_().db.rows('Points').filter(function (r) { return r.source === 'calldesk' && r.status !== 'removed'; });
  Logger.log('CallDesk points now: ' + JSON.stringify(left.map(function (r) { return [r.personId, r.date, r.item, r.points, r.note]; })));
}
/** Run ONCE from the editor after calldeskReset (owner, 24 Dec 2026): reads CallDesk for 22 and 23 Dec again with the new rules. */
function calldeskResync() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('calldesk.resync.2026-12-24')) { Logger.log('Already done.'); return; }
  var key = gjLearnKey_(), days = ['2026-12-22', '2026-12-23'], calls = {}, out = {};
  days.forEach(function (d) { calls[d] = gjLearnCall_('calldesk_day_counts', { p_key: key, p_day: d }); Logger.log(d + ': ' + JSON.stringify(calls[d])); });
  var ctx = gjCtx_();
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    days.forEach(function (d) { out[d] = GJPoints.fromSync(ctx, d, [], calls[d]).calldesk; });
  });
  ctx.db.flush();
  props.setProperty('calldesk.resync.2026-12-24', String(Date.now()));
  var left = gjCtx_().db.rows('Points').filter(function (r) { return r.source === 'calldesk' && r.status !== 'removed'; });
  Logger.log(JSON.stringify(out) + ' CallDesk points now: ' + JSON.stringify(left.map(function (r) { return [r.personId, r.date, r.item, r.points, r.note]; })));
}
/**
 * Run ONCE from the editor (owner, chat of 24 Dec 2026, 20:23): "remove Manish's violation, and make Manish's time 10 to 7".
 * 1. His violation "Unannounced leave" of 23 Dec 2026 (his only one this month) is removed with the same function as the
 *    owner's own Remove button: marked "Removed by Varun" (so no later re-check brings it back), Manish is told, the audit keeps it.
 * 2. His duty hours become 10:00 to 19:00 with the same function as the People screen: they apply from tomorrow, today stays
 *    judged by the hours of this morning.
 * The violation is touched only if it is exactly the one the owner meant; a part that is already done is skipped.
 */
function ownerTaskManish24Dec() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-24.manish';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var VID = 'b7f2580630e34f3ca5050216a962482e', WHO = 'manish', FROM = '10:00', TO = '19:00';
  var FIELDS = ['name', 'group', 'role', 'dutyStart', 'dutyEnd', 'sundayOff', 'noApproval', 'noClash', 'noQuota', 'dressExempt', 'active', 'email', 'phone'];
  var ctx = gjCtx_(), out = {};
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var actor = { id: owner.id, name: owner.name, role: 'owner', deviceId: '' };
    var v = ctx.db.rows('Violations').filter(function (x) { return x.id === VID; })[0];
    if (!v || v.personId !== WHO || v.rule !== 'unannounced-leave' || v.date !== '2026-12-23') out.violation = 'NOT TOUCHED, it is not the expected one: ' + JSON.stringify(v ? [v.personId, v.rule, v.date, v.disputeState] : null);
    else if (v.disputeState === 'removed') out.violation = 'already removed';
    else { GJAdmin.removeViolation(ctx, actor, VID, 'Varun\'s decision, 24 Dec 2026'); out.violation = 'removed'; }
    var m = ctx.db.rows('People').filter(function (p) { return p.id === WHO; })[0];
    if (!m) out.hours = 'NOT TOUCHED, person not found';
    else if (m.dutyStart === FROM && m.dutyEnd === TO) out.hours = 'already ' + FROM + ' to ' + TO;
    else {
      var was = m.dutyStart + ' to ' + m.dutyEnd, p = { id: WHO };
      FIELDS.forEach(function (f) { p[f] = m[f]; });
      p.dutyStart = FROM; p.dutyEnd = TO;
      GJAdmin.savePerson(ctx, actor, p);
      out.hours = was + ' -> ' + FROM + ' to ' + TO + ' (from tomorrow)';
    }
  });
  ctx.db.flush();
  if (!/NOT TOUCHED/.test(JSON.stringify(out))) props.setProperty(KEY, String(Date.now()));
  Logger.log(JSON.stringify(out));
  var now = gjCtx_().db, me = now.rows('People').filter(function (p) { return p.id === WHO; })[0], vv = now.rows('Violations').filter(function (x) { return x.id === VID; })[0];
  Logger.log('Manish now: ' + JSON.stringify(me ? { dutyStart: me.dutyStart, dutyEnd: me.dutyEnd, history: me.history } : null));
  Logger.log('Violation now: ' + JSON.stringify(vv ? { date: vv.date, rule: vv.rule, state: vv.disputeState, by: vv.disputeDecidedBy, note: vv.note } : null));
  Logger.log('Manish, violations still counted: ' + JSON.stringify(now.rows('Violations').filter(function (x) { return x.personId === WHO && x.disputeState !== 'removed'; }).map(function (x) { return [x.date, x.rule]; })));
  try { GJPush.flush(gjCtx_()); } catch (e) { console.warn('GJ Leave push: ' + (e && e.message)); } // Manish's phone is told now, not at the next hourly run
}
/**
 * Run ONCE from the editor (owner, chat of 24 Dec 2026, 20:52): the shop is open 10:00 to 19:30 from 25 Dec 2026.
 * Ashu, Neha, Anita, Manish, Pooja 10:00-19:00; Vikas, Muskan, Harsh 10:30-19:30. Same function as the People screen:
 * the new hours apply from tomorrow, today and before stay judged by the old ones. Who has the right hours already is skipped.
 */
function ownerTaskHours24Dec() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-24.hours';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var WANT = { 'ashu-7c2e': ['10:00', '19:00'], neha: ['10:00', '19:00'], anita: ['10:00', '19:00'], manish: ['10:00', '19:00'], pooja: ['10:00', '19:00'],
    vikas: ['10:30', '19:30'], muskan: ['10:30', '19:30'], harsh: ['10:30', '19:30'] };
  var FIELDS = ['name', 'group', 'role', 'dutyStart', 'dutyEnd', 'sundayOff', 'noApproval', 'noClash', 'noQuota', 'dressExempt', 'active', 'email', 'phone'];
  var ctx = gjCtx_(), out = {};
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var actor = { id: owner.id, name: owner.name, role: 'owner', deviceId: '' };
    Object.keys(WANT).forEach(function (id) {
      var m = ctx.db.rows('People').filter(function (p) { return p.id === id; })[0], w = WANT[id];
      if (!m) throw new Error('Person not found: ' + id);
      if (m.dutyStart === w[0] && m.dutyEnd === w[1]) { out[id] = 'already ' + w.join('-'); return; }
      var was = m.dutyStart + '-' + m.dutyEnd, p = { id: id };
      FIELDS.forEach(function (f) { p[f] = m[f]; });
      p.dutyStart = w[0]; p.dutyEnd = w[1];
      GJAdmin.savePerson(ctx, actor, p);
      out[id] = was + ' -> ' + w.join('-');
    });
  });
  ctx.db.flush();
  props.setProperty(KEY, String(Date.now()));
  Logger.log(JSON.stringify(out));
  Logger.log('Now: ' + gjCtx_().db.rows('People').filter(function (p) { return p.active !== false; }).map(function (p) { return p.name + ' ' + p.dutyStart + '-' + p.dutyEnd; }).join(', '));
}
/** Run ONCE from the editor (owner, chat of 27 Dec 2026, 00:15): take back the CallDesk points that count now, EXCEPT "daily report not sent" (00:17: the daily report must be sent). 4 points, all Ashu. The daily check goes on. */
function ownerTaskCallDesk27DecKeepReports() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-27.calldesk';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var ctx = gjCtx_(), n = 0;
  var pick = function (r) { return r.source === 'calldesk' && r.status !== 'removed' && r.item !== 'calldesk-report'; };
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var ids = ctx.db.rows('Points').filter(pick).map(function (r) { return r.id; });
    ids.forEach(function (id) { GJPoints.remove(ctx, { id: owner.id, name: owner.name, role: 'owner', deviceId: '' }, id, 'Taken back by Varun, 27 Dec 2026'); n++; });
  });
  ctx.db.flush();
  props.setProperty(KEY, String(Date.now()));
  var db = gjCtx_().db;
  Logger.log('Taken back: ' + n + '. CallDesk points still counted: ' + JSON.stringify(db.rows('Points').filter(function (r) { return r.source === 'calldesk' && r.status !== 'removed'; }).map(function (r) { return [r.personId, r.date, r.item]; })));
  Logger.log('Violations now: ' + JSON.stringify(db.rows('Violations').filter(function (v) { return v.disputeState !== 'removed' && v.date >= '2026-12-01'; }).map(function (v) { return [v.personId, v.date, v.rule]; })));
  try { GJPush.flush(gjCtx_()); } catch (e) { console.warn('GJ Leave push: ' + (e && e.message)); }
}

/**
 * Run ONCE from the editor (owner, chat of 27 Dec 2026, 00:21), Anita: 1. she had told him about 21 Dec: that violation goes.
 * 2. Her hours were meant to be 10:00-17:30 from 25 Dec (10:00-19:00 was a mistake): 25 and 26 Dec are corrected in her hours history and counted again.
 */
function ownerTaskAnita27Dec() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-27.anita';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var ctx = gjCtx_(), out = {};
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var actor = { id: owner.id, name: owner.name, role: 'owner', deviceId: '' };
    var a = ctx.db.rows('People').filter(function (p) { return p.id === 'anita'; })[0];
    if (a.dutyStart !== '10:00' || a.dutyEnd !== '17:30') throw new Error('Hours are not 10:00-17:30 now: ' + a.dutyStart + '-' + a.dutyEnd + '. Nothing changed.');
    var v = ctx.db.rows('Violations').filter(function (x) { return x.personId === 'anita' && x.date === '2026-12-21' && x.rule === 'unannounced-leave' && x.disputeState !== 'removed'; });
    if (v.length !== 1) throw new Error('Expected 1 violation on 21 Dec, found ' + v.length + '. Nothing changed.');
    out.days = [];
    var hist = a.history.map(function (h) {
      if (h.until !== '2026-12-25' && h.until !== '2026-12-26') return h;
      out.days.push(h.until); var c = {}; Object.keys(h).forEach(function (k) { c[k] = h[k]; }); c.dutyStart = '10:00'; c.dutyEnd = '17:30'; return c;
    });
    ctx.db.update('People', 'anita', { history: hist });
    ['2026-12-25', '2026-12-26'].forEach(function (d) { GJCore._.hooks.recountDay(ctx, 'anita', d); });
    GJCore._.audit(ctx, owner.id, 'person.hours-corrected', 'anita', '25 and 26 Dec 2026: 10:00-17:30');
    GJAdmin.removeViolation(ctx, actor, v[0].id, 'She had informed him before');
  });
  ctx.db.flush();
  props.setProperty(KEY, String(Date.now()));
  var db = gjCtx_().db;
  Logger.log(JSON.stringify(out));
  Logger.log('Anita minutes: ' + JSON.stringify(db.rows('DayMinutes').filter(function (m) { return m.personId === 'anita'; }).map(function (m) { return [m.date, m.kind, m.minutes, m.note]; })));
  Logger.log('Violations now: ' + JSON.stringify(db.rows('Violations').filter(function (x) { return x.disputeState !== 'removed' && x.date >= '2026-12-01'; }).map(function (x) { return [x.personId, x.date, x.rule]; })));
  try { GJPush.flush(gjCtx_()); } catch (e) { console.warn('GJ Leave push: ' + (e && e.message)); }
}

/**
 * Run ONCE from the editor (owner, chat of 27 Dec 2026, 00:27): the November violations he did not count are removed
 * (22 Nov Harsh, Vikas, Pooja; 25 Nov Manish dress; 28 Nov Harsh; 30 Nov Raunak dress). Kept: 23 Nov Raunak, 29 Nov Neha, Manish, Bhawna.
 * What is left was shown to him in the chat, so the new reminder mails start with the next violation.
 */
function ownerTaskNovember27Dec() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-27.november';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var IDS = ['d5e992a0d119415bb3e4d6c1dc654520', '4a6a6b8641db45fcadf3f82b03ef09e2', 'eea77a75e77f48daafbfa6f42c2c1587', 'a14b31141c7f436e90e12be4e91fb4a9', '96e81faee3524322a31f72b0bfdd78af', '72e0ef278f6d460b8f0cb8f58fa1f4d1'];
  var ctx = gjCtx_();
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var actor = { id: owner.id, name: owner.name, role: 'owner', deviceId: '' };
    var live = ctx.db.rows('Violations').filter(function (v) { return IDS.indexOf(v.id) !== -1 && v.disputeState !== 'removed' && String(v.date).slice(0, 7) === '2026-11'; });
    if (live.length !== IDS.length) throw new Error('Expected ' + IDS.length + ', found ' + live.length + '. Nothing changed.');
    live.forEach(function (v) { GJAdmin.removeViolation(ctx, actor, v.id, 'Not counted for November'); });
    if (!ctx.db.rows('Settings').some(function (s) { return s.key === 'violationsSeenAt'; })) ctx.db.insert('Settings', { key: 'violationsSeenAt', value: String(ctx.now), updatedAt: ctx.now, updatedBy: owner.id });
  });
  ctx.db.flush();
  props.setProperty(KEY, String(Date.now()));
  Logger.log('Violations now: ' + JSON.stringify(gjCtx_().db.rows('Violations').filter(function (v) { return v.disputeState !== 'removed' && v.date >= '2026-11-21'; }).map(function (v) { return [v.personId, v.date, v.rule]; })));
}

/**
 * Run ONCE from the editor (owner, 30 Dec 2026, 08:22): every CallDesk point except "daily report" is taken back, and the two
 * daily-report points of a day without duty (Ashu 27 Dec weekly off, Pooja 29 Dec approved leave). New ones are paused in fromSync.
 */
function ownerTaskCallDesk30Dec() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-30.calldesk';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var ctx = gjCtx_(), n = 0, OFF = { 'ashu-7c2e|2026-12-27': 1, 'pooja|2026-12-29': 1 };
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var ids = ctx.db.rows('Points').filter(function (r) { return r.source === 'calldesk' && r.status !== 'removed' && (r.item !== 'calldesk-report' || OFF[r.personId + '|' + r.date]); })
      .map(function (r) { return [r.id, r.item === 'calldesk-report' ? 'Not on duty that day' : 'CallDesk points are paused (Varun, 30 Dec 2026)']; });
    ids.forEach(function (x) { GJPoints.remove(ctx, { id: owner.id, name: owner.name, role: 'owner', deviceId: '' }, x[0], x[1]); n++; });
  });
  ctx.db.flush();
  props.setProperty(KEY, String(Date.now()));
  var db = gjCtx_().db, tot = {};
  db.rows('Points').forEach(function (r) { if (r.status === 'counted' && String(r.date).slice(0, 7) === '2026-12') tot[r.personId] = (tot[r.personId] || 0) + Number(r.points); });
  Logger.log('Taken back: ' + n + '. Points now: ' + JSON.stringify(tot) + '. CallDesk left: ' + JSON.stringify(db.rows('Points').filter(function (r) { return r.source === 'calldesk' && r.status !== 'removed'; }).map(function (r) { return [r.personId, r.date, r.item]; })));
  Logger.log('Violations now: ' + JSON.stringify(db.rows('Violations').filter(function (v) { return v.disputeState !== 'removed' && v.date >= '2026-12-01'; }).map(function (v) { return [v.personId, v.date, v.rule]; })));
  try { GJPush.flush(gjCtx_()); } catch (e) { console.warn('GJ Leave push: ' + (e && e.message)); }
}

/** Read-only check from the editor: what GJ CallDesk's calldesk_day_counts gives for a day (default today, IST). Changes nothing. */
function calldeskPeek(day) {
  day = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  var rows = gjLearnCall_('calldesk_day_counts', { p_key: gjLearnKey_(), p_day: day });
  Logger.log(day + ': ' + JSON.stringify(rows));
  return rows;
}
/** Run once from the editor after the notifications update: Google asks the owner to allow "connect to an external service" (the push services). */
function authorizePush() { UrlFetchApp.getRequest('https://fcm.googleapis.com/'); return 'Notifications are allowed.'; }
function jobHourly() { return gjJob_('hourly'); }
function jobEvening() { return gjJob_('evening'); }
function jobEndOfDay() { return gjJob_('endOfDay'); }

/** Run once from the editor. Removes this project's old timers and installs the four jobs. Safe to run again. */
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('jobEmails').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('jobHourly').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('jobEvening').timeBased().atHour(19).everyDays(1).inTimezone('Asia/Kolkata').create();
  ScriptApp.newTrigger('jobEndOfDay').timeBased().atHour(21).everyDays(1).inTimezone('Asia/Kolkata').create();
  // Nobody is marked absent for days before the timers were switched on (the Sheet may have been set up days earlier).
  var ss = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Settings'), today = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  var rows = ss.getDataRange().getDisplayValues(), at = -1;
  for (var i = 1; i < rows.length; i++) if (rows[i][0] === 'startDate') at = i;
  if (at === -1) ss.getRange(ss.getLastRow() + 1, 1, 1, 4).setNumberFormat('@').setValues([['startDate', today, '', 'installTriggers']]);
  else ss.getRange(at + 1, 2).setNumberFormat('@').setValue(today);
  CacheService.getScriptCache().put('v:Settings', Utilities.getUuid().slice(0, 8), 21600);
  return 'Timers installed. Absent check starts from ' + today + '.';
}

// ---------- Photos (private Drive folder; the Sheet keeps only the file id) ----------

function gjPhotoFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('photoFolderId');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* folder was removed: make a new one */ } }
  var folder = DriveApp.createFolder('GJ Leave - check-in photos (private)');
  props.setProperty('photoFolderId', folder.getId());
  return folder;
}
function gjSavePhoto_(name, base64) {
  var blob = Utilities.newBlob(Utilities.base64Decode(String(base64).replace(/^data:image\/jpeg;base64,/, '')), 'image/jpeg', name);
  return gjPhotoFolder_().createFile(blob).getId(); // not shared with anyone
}
/**
 * RECOVERY, run by hand from this editor only (the owner owns this script): the owner has lost his phone and
 * the manager cannot help. All owner phones are removed; the next sign-in of the owner with his PIN is
 * accepted as the first phone again.
 */
function resetOwnerPhones() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), people = ss.getSheetByName('People').getDataRange().getDisplayValues(), dev = ss.getSheetByName('Devices');
  var pid = people[0].indexOf('id'), prole = people[0].indexOf('role'), owners = {};
  for (var i = 1; i < people.length; i++) if (people[i][prole] === 'owner') owners[people[i][pid]] = 1;
  var rows = dev.getDataRange().getDisplayValues(), cp = rows[0].indexOf('personId'), cs = rows[0].indexOf('status'), n = 0;
  for (var r = 1; r < rows.length; r++) if (owners[rows[r][cp]] && (rows[r][cs] === 'approved' || rows[r][cs] === 'pending')) { dev.getRange(r + 1, cs + 1).setNumberFormat('@').setValue('revoked'); n += 1; }
  // Wrong PINs typed on the owner's name (by anyone) must not keep the owner out after this reset.
  var ps = ss.getSheetByName('People');
  ['pinTries', 'pinLockedUntil', 'pinLockLevel'].forEach(function (f) {
    var c = people[0].indexOf(f); if (c === -1) return;
    for (var k = 1; k < people.length; k++) if (people[k][prole] === 'owner') ps.getRange(k + 1, c + 1).setNumberFormat('@').setValue('0');
  });
  CacheService.getScriptCache().put('v:Devices', Utilities.getUuid().slice(0, 8), 21600);
  CacheService.getScriptCache().put('v:People', Utilities.getUuid().slice(0, 8), 21600);
  return n + ' owner phone(s) removed. Sign in with the owner PIN now.';
}
/** A menu in the Google Sheet. Only someone who can open the Sheet (the owner) sees it. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('GJ Leave')
    .addItem('Set owner PIN', 'setOwnerPin')
    .addItem('Reset owner phones (lost phone)', 'resetOwnerPhonesFromMenu')
    .addToUi();
}
/**
 * The owner sets (or resets) his own PIN here, typed by him in the Sheet; nobody else ever sees it.
 * Staff PINs are set by the owner inside the app (More > People > PIN).
 */
function setOwnerPin() {
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('Set owner PIN', 'Type a new PIN of 4 to 6 digits.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  var pin = String(a.getResponseText()).replace(/\s/g, '');
  if (!/^\d{4,6}$/.test(pin)) { ui.alert('The PIN must be 4 to 6 digits. Nothing was changed.'); return; }
  var b = ui.prompt('Set owner PIN', 'Type the same PIN again.', ui.ButtonSet.OK_CANCEL);
  if (b.getSelectedButton() !== ui.Button.OK) return;
  if (String(b.getResponseText()).replace(/\s/g, '') !== pin) { ui.alert('The two PINs are not the same. Nothing was changed.'); return; }
  var lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    var db = GJStore.open(gjGrid_()), env = gjEnv_();
    var owner = db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    if (!owner) { ui.alert('There is no owner in the People tab.'); return; }
    var salt = env.randomId();
    db.update('People', owner.id, { pinSalt: salt, pinHash: env.sha256(salt + ':' + pin), pinTries: 0, pinLockedUntil: 0, pinLockLevel: 0 });
    db.insert('Audit', { id: env.randomId(), at: Date.now(), actor: owner.id, action: 'pin.set-owner-from-sheet', ref: owner.id, detail: {} });
    db.flush();
    CacheService.getScriptCache().put('v:People', Utilities.getUuid().slice(0, 8), 21600);
    CacheService.getScriptCache().put('v:Audit', Utilities.getUuid().slice(0, 8), 21600);
  } finally { lock.releaseLock(); }
  ui.alert('Owner PIN saved for ' + owner.name + '. Sign in on your phone with it now.');
}
function resetOwnerPhonesFromMenu() {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('Reset owner phones', 'Your current phone will stop working in the app. Continue?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  ui.alert(resetOwnerPhones());
}
function gjReadPhoto_(id) {
  return 'data:image/jpeg;base64,' + Utilities.base64Encode(DriveApp.getFileById(id).getBlob().getBytes());
}
