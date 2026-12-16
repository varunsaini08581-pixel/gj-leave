/**
 * Delivery days (owner, 17 Dec 2026).
 *
 * A staff member that Aakash or Varun allows (first: Harsh) can say in the morning "Today I am on delivery",
 * with the state and the district / town (or "Other" in words). On that day:
 *  - the app must have the phone's location, or there is no check-in (and no check-in = absent, as on any day);
 *  - check-in and check-out are allowed anywhere and at any time; nothing is late or early, and there is no overtime;
 *  - the worked time (check-in to check-out) short of the day's duty time is cut from the pay (pure minutes, no bank,
 *    no violation);
 *  - while the app is open, the phone sends its location every few minutes, and "Reached a stop" adds a photo;
 *    the points are kept with the SERVER's time and can never be changed or deleted (no action exists for it);
 *  - nobody is e-mailed or pushed about the day. If no location arrives for 15 minutes during the working day,
 *    Aakash and Varun get an alert inside the app only ("no location since 14:10").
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
      if (!allowed(ctx, actor.id)) H.fail('FORBIDDEN', 'Delivery is not switched on for you. Ask Aakash.');
      var date = H.today(ctx);
      if (punch(ctx, actor.id, date, 'in')) H.fail('BLOCKED', 'You have already checked in today. Delivery is chosen before the check-in.');
      var state = cleanText(a.state, 60), place = cleanText(a.place, 80), other = cleanText(a.placeOther, 120);
      if (!state) H.fail('BLOCKED', 'Choose the state.');
      if (!place && !other) H.fail('BLOCKED', 'Choose the district or town, or write the place under "Other".');
      if (place === 'Other' && !other) H.fail('BLOCKED', 'Write the place under "Other".');
      if (!hasLocation(a)) H.fail('LOCATION', 'Location is off or not allowed. Without location you cannot check in today, and a day with no check-in counts as leave without notice (absent).');
      var had = dayOf(ctx, actor.id, date);
      var row = { state: state, place: place === 'Other' ? '' : place, placeOther: other, googleShare: !!a.googleShare, updatedAt: ctx.now };
      if (had) ctx.db.update('DeliveryDays', had.id, row);
      else {
        row.id = ctx.env.randomId(); row.personId = actor.id; row.date = date; row.startedAt = ctx.now; row.status = 'On';
        ctx.db.insert('DeliveryDays', row);
      }
      var id = had ? had.id : row.id;
      addPoint(ctx, actor.id, date, id, { lat: a.lat, lng: a.lng, accuracy: a.accuracy, clientAt: a.clientAt }, 'start', '', '');
      H.audit(ctx, actor.id, had ? 'delivery.place' : 'delivery.start', id, { state: state, place: row.place || other });
      return { id: id, date: date, state: state, place: row.place, placeOther: other };
    });
  }

  /** A day on delivery that the person turned back before the check-in (chose it by mistake). */
  function cancel(ctx, actor) {
    return ctx.env.withLock(function () {
      var date = H.today(ctx), d = dayOf(ctx, actor.id, date);
      if (!d) H.fail('NOT_FOUND', 'You are not on delivery today.');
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
      if (!d) H.fail('NOT_FOUND', 'You are not on delivery today.');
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
      if (a.stop) {
        var s = a.stop;
        if (!hasLocation(s)) H.fail('LOCATION', 'The phone gave no location. Turn the location on and try again.');
        if (pout) H.fail('BLOCKED', 'You have already checked out today.');
        addPoint(ctx, actor.id, date, d.id, s, 'stop', a.photoId || '', s.note);
        kept += 1;
      }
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
    if (pin && !pout && ctx.now - lastT >= GAP_MINUTES * 60000) out.push({ type: 'gap', from: lastT, to: ctx.now, open: true });
    var gaps = out.filter(function (s) { return s.type === 'gap'; });
    return {
      person: { id: person.id, name: person.name }, date: date, onDelivery: true, days: days,
      place: { state: d.state, place: d.place, other: d.placeOther }, googleShare: !!d.googleShare,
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
    return { allowed: can, on: !!d, id: d ? d.id : '', state: d ? d.state : '', place: d ? (d.place || d.placeOther) : '', lastPointAt: lastPt || '' };
  }

  /**
   * Timed check (with the e-mail job, every few minutes): someone on delivery, checked in and not out, and no
   * location for 15 minutes or more. Aakash and Varun get ONE in-app alert per silence (no e-mail, no push).
   */
  function watch(ctx) {
    var date = H.today(ctx), n = 0, hour = new Date(ctx.now + H.IST_OFFSET_MS).getUTCHours();
    if (hour < 6 || hour >= 22) return 0;
    ctx.db.rows('DeliveryDays').forEach(function (d) {
      if (d.date !== date || d.status === 'Cancelled') return;
      var pin = punch(ctx, d.personId, date, 'in'), pout = punch(ctx, d.personId, date, 'out');
      if (!pin || pout) return;
      var last = ctx.db.rows('DeliveryPoints').filter(function (x) { return x.dayId === d.id; }).reduce(function (m, x) { return Math.max(m, x.at); }, pin.at);
      if (ctx.now - last < GAP_MINUTES * 60000) return;
      var ref = 'gap:' + d.id + ':' + last;
      if (ctx.db.rows('Notifications').some(function (x) { return x.ref === ref; })) return; // one alert per silence
      var who = H.find(ctx, 'People', d.personId), name = who ? who.name : d.personId;
      H.byRole(ctx, 'manager').concat(H.byRole(ctx, 'owner')).forEach(function (m) {
        ctx.db.insert('Notifications', { id: ctx.env.randomId(), to: m.id, kind: 'delivery-gap', title: name + ': no location since ' + timeOf(last),
          body: 'On delivery (' + (d.place || d.placeOther || d.state) + '). The app is closed, the phone is off or the location is off. See the timeline.', ref: ref,
          createdAt: ctx.now, readAt: '', emailedAt: -3 }); // -3: in the app only, never e-mailed
      });
      n += 1;
    });
    return n;
  }

  /** For the daily summary: who was on delivery and how the day went. */
  function summaryLines(ctx, date) {
    return ctx.db.rows('DeliveryDays').filter(function (d) { return d.date === date && d.status !== 'Cancelled'; }).map(function (d) {
      var who = H.find(ctx, 'People', d.personId), t = timeline(ctx, { role: 'owner', id: 'system' }, { personId: d.personId, date: date });
      var span = t.checkInAt ? timeOf(t.checkInAt) + '–' + (t.checkOutAt ? timeOf(t.checkOutAt) : 'no check-out') : 'no check-in';
      return (who ? who.name : d.personId) + ' (' + (d.place || d.placeOther) + ', ' + d.state + '): ' + span + ', about ' + t.km + ' km' +
        (t.gapMinutes ? ', no location for ' + t.gapMinutes + ' min' : '') + (t.flags ? ', ' + t.flags + ' doubtful point(s)' : '');
    });
  }

  /** Is this a delivery day for the person? (Used by attendance: no late / early, no shop area.) */
  function isOn(ctx, personId, date) { return !!dayOf(ctx, personId, date); }

  var api = { start: start, cancel: cancel, track: track, timeline: timeline, setAllowed: setAllowed, staffList: staffList, mine: mine, watch: watch,
    summaryLines: summaryLines, isOn: isOn, allowed: allowed, hasLocation: hasLocation, GAP_MINUTES: GAP_MINUTES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJDelivery = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
