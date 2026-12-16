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
    manager: { violation: 1, withdrawn: 1, incident: 1, 'delivery-gap': 1 },
    owner: { violation: 1, absent: 1, withdrawn: 1, incident: 1, 'delivery-gap': 1 }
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
