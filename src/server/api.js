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
