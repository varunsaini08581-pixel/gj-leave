/* GJ Leave & Attendance - phone app. All rules are enforced on the server; this file only shows them. */
(function () {
  'use strict';
  var CFG = window.GJ_CONFIG || {};
  var CLIENT_VERSION = 1; // goes up when the server must refuse older copies of this file (server: MIN_CLIENT_VERSION)
  // Demo mode (sample data inside the phone, nothing saved) only when the address asks for it.
  // If the settings file did not arrive, the app stops: it must never quietly turn into a demo.
  var DEMO = /[?&]demo=1/.test(location.search);
  var BROKEN = !DEMO && !CFG.API_URL;
  // Speed: only what the sign-in screen needs is loaded first. The camera, the manager screens and the progress
  // screens (listed on this script's data-extra) load next, in the background, and always before the first screen after sign-in.
  var EXTRA = ((document.currentScript && document.currentScript.getAttribute('data-extra')) || '').split(/\s+/).filter(Boolean), extraP = null;
  function loadExtras() {
    if (extraP) return extraP;
    extraP = Promise.all(EXTRA.map(function (src) {
      return new Promise(function (ok, fail) {
        var s = document.createElement('script'); s.src = src; s.async = false;
        s.onload = ok; s.onerror = function () { extraP = null; var e = new Error('The app could not load completely. Check the connection and try again.'); e.code = 'NET'; fail(e); };
        document.body.appendChild(s);
      });
    }));
    return extraP;
  }
  function once(key) { try { if (sessionStorage.getItem(key)) return false; sessionStorage.setItem(key, '1'); return true; } catch (e) { return false; } }
  var app = document.getElementById('app'), tabsEl = document.getElementById('tabs'), toastEl = document.getElementById('toast');
  var state = { me: null, tab: 'home', sub: '', gen: 0, loading: false, reload: null, session: loadSession(), badge: 0 };

  // ---------- helpers ----------
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'class') el.className = attrs[k];
      else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    });
    [].concat(kids == null ? [] : kids).forEach(function (c) { if (c != null && c !== false) el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c))); });
    return el;
  }
  function I(name, size, cls) { return window.GJIcon ? window.GJIcon(name, size, cls) : null; }
  var AV_COLORS = ['#2563eb', '#7c3aed', '#0891b2', '#16a34a', '#d97706', '#db2777', '#4f46e5', '#0d9488', '#ea580c', '#475569'];
  function avatar(name, cls) {
    var n = String(name || '?'), sum = 0; for (var i = 0; i < n.length; i++) sum += n.charCodeAt(i);
    return h('span', { class: 'avatar' + (cls ? ' ' + cls : ''), style: 'background:' + AV_COLORS[sum % AV_COLORS.length], 'aria-hidden': 'true' }, n.trim().charAt(0).toUpperCase());
  }
  /** An icon in front of a button's text (skipped where the page cannot do it). */
  function withIcon(btn, name, size) { var ic = I(name, size); if (ic && btn && typeof btn.insertBefore === 'function') btn.insertBefore(ic, btn.firstChild); return btn; }
  function skeleton(hero) { return h('div', { class: 'loading-page', 'aria-label': 'Loading' }, [h('div', { class: 'skel', style: 'height:34px;width:60%;margin-bottom:16px' }), h('div', { class: 'skel' + (hero ? ' hero-s' : '') }), h('div', { class: 'skel' }), h('div', { class: 'skel' })]); }
  var labelNo = 0;
  function tieLabels() {
    if (!app.querySelectorAll) return;
    [].forEach.call(app.querySelectorAll('label:not([for])'), function (l) {
      var f = l.nextElementSibling;
      if (!f || !/^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName)) return;
      if (!f.id) f.id = 'l' + (++labelNo);
      l.setAttribute('for', f.id);
    });
    [].forEach.call(app.querySelectorAll('input:not([id]), textarea:not([id]), select:not([id])'), function (f) {
      if (!f.getAttribute('aria-label') && f.getAttribute('placeholder')) f.setAttribute('aria-label', f.getAttribute('placeholder'));
    });
  }
  function cardKey(c) { return c && c.textContent ? c.textContent.slice(0, 300) : ''; } // the whole card: two cards of one person differ by their date
  function show(nodes) {
    // A redraw that comes from the automatic refresh: dropped when the person has started to fill something in
    // meanwhile; the card in the middle of the screen stays where it is, also when a new card arrives above it.
    var cached = !!state.cachePass && state.cachePass === state.gen, fresh = !cached && !!state.fromCache && state.fromCache === state.gen;
    var auto = state.auto === state.gen + 1 || fresh; state.auto = 0;
    if (fresh) { state.fromCache = 0; staleUI(false); }
    state.loading = false;
    if (cached) { state.fromCache = state.gen; staleUI(true); }
    if (auto && typing()) return;
    var y = auto ? (window.scrollY || 0) : 0, anchor = null;
    if (auto && state.tab === 'approve' && document.elementFromPoint) { // Approvals: cards arrive and leave; Today keeps its plain scroll position
      var el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2), card = el && el.closest ? el.closest('.card') : null;
      if (card && cardKey(card)) anchor = { key: cardKey(card), top: card.getBoundingClientRect().top };
    }
    // The page keeps its height while parts of the new screen are still loading (the board on Today), so it cannot jump to the top.
    app.style.minHeight = auto && state.tab === 'home' ? app.offsetHeight + 'px' : '';
    app.replaceChildren.apply(app, [].concat(nodes).filter(function (n) { return n != null && n !== false; })); tieLabels();
    if (anchor) {
      var best = null;
      [].slice.call(app.querySelectorAll('.card')).forEach(function (c) {
        if (cardKey(c) !== anchor.key) return;
        var d = Math.abs(c.getBoundingClientRect().top - anchor.top);
        if (!best || d < best.d) best = { c: c, d: d };
      });
      if (best) y += best.c.getBoundingClientRect().top - anchor.top;
    }
    window.scrollTo(0, y);
    if (auto) { clearTimeout(state.holdTimer); state.holdTimer = setTimeout(function () { app.style.minHeight = ''; }, 20000); } // long enough for a slow shop board
  }
  /** A screen that could not load: say so, and offer to try again (never an endless "Loading"). */
  function showLoadError(message) {
    var again = state.reload;
    if (app.classList && app.classList.contains('stale')) { state.fromCache = 0; staleUI(false, true); toast('No connection: this is the last saved copy.', true); return; }
    show([h('div', { class: 'card' }, [h('div', { class: 'empty' }, [I('refresh', 30), h('b', {}, 'Could not load'), h('div', {}, message || 'Check the connection and try again.')]),
      h('div', { class: 'btns' }, [button('Try again', 'primary', function () { if (again) again(); }), state.tab === 'more' && state.sub ? button('‹ Back', '', function () { go('more'); }) : null])])]);
  }
  /** A button that asks once more before something that cannot be taken back. */
  function confirmButton(label, cls, question, fn) {
    var armed = false, timer, b = h('button', { class: cls || '', type: 'button' }, label);
    b.addEventListener('click', function () {
      if (b.disabled) return;
      if (!armed) { armed = true; b.textContent = typeof question === 'function' ? question() : question; clearTimeout(timer); timer = setTimeout(function () { armed = false; b.textContent = label; }, 6000); return; }
      clearTimeout(timer); armed = false; b.textContent = label; b.disabled = true;
      Promise.resolve().then(function () { tapped = b; return fn(); }).catch(function (e) { screenError(e); }).then(function () { b.disabled = false; });
    });
    return b;
  }
  function phoneLabel() {
    var u = navigator.userAgent || '', kind = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android phone' : /Windows/.test(u) ? 'Windows computer' : /Mac/.test(u) ? 'Mac' : 'Device';
    var m = u.match(/Android [\d.]+; ([^;)]+)/);
    return kind + (m && m[1] && m[1] !== 'K' ? ' (' + m[1].trim().slice(0, 30) + ')' : '') + ', ' + (/Chrome|CriOS/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : 'browser');
  }
  var toastTimer;
  // Bug fix (23 Dec 2026, Vikas): a camera problem (permission off, camera busy) was shown for a moment and then covered
  // by "Something went wrong on this screen", so nobody could see the real reason. A message already shown stays, and
  // an unexpected error now says what failed, so a screenshot tells us the cause.
  function screenError(e) {
    if (e && (e.code || e.shown)) return;
    var why = e && e.message ? String(e.message).slice(0, 120) : '';
    toast('Something went wrong on this screen' + (why ? ' (' + why + ')' : '') + '. Please try again.', true);
  }
  function toast(text, isError) {
    toastEl.textContent = text; toastEl.className = isError ? 'err' : ''; toastEl.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { toastEl.hidden = true; }, isError ? 6000 : 3000);
  }
  function loadSession() { try { return JSON.parse(localStorage.getItem(DEMO ? 'gjleave.demo' : 'gjleave.session')) || {}; } catch (e) { return {}; } }
  // The phone's approval token is kept apart from the sign-in: after "Sign out" the PIN is needed again,
  // but the phone stays the approved phone (no new approval from the owner).
  function loadDevice() { try { return JSON.parse(localStorage.getItem(DEMO ? 'gjleave.demo.device' : 'gjleave.device')) || {}; } catch (e) { return {}; } }
  function saveDevice(d) { try { localStorage.setItem(DEMO ? 'gjleave.demo.device' : 'gjleave.device', JSON.stringify(d)); } catch (e) { /* stays in memory */ } }
  function deviceTokens() {
    var d = loadDevice(), all = d.tokens && typeof d.tokens === 'object' ? d.tokens : {};
    if (d.personId && d.deviceToken && !all[d.personId]) all[d.personId] = d.deviceToken; // kept from the earlier one-slot form
    return all;
  }
  function keepToken(personId, token) { if (!personId || !token) return; var all = deviceTokens(); all[personId] = token; saveDevice({ tokens: all }); }
  function knownToken(personId) {
    var all = deviceTokens();
    if (Object.prototype.hasOwnProperty.call(all, personId) && all[personId]) return all[personId];
    return state.session.personId === personId ? (state.session.deviceToken || null) : null;
  }
  function signOut() {
    // The server is told first: after this the phone's token opens nothing until the PIN is entered again.
    // No connection: the server could not be told, so the phone is NOT shown as signed out (its token would still open the account).
    var done = state.session.deviceToken ? api('signOut') : Promise.resolve();
    keepToken(state.session.personId, state.session.deviceToken);
    // roleHint: only decides which screens are asked for at the same time as "me" at the next sign-in (never shown, never trusted).
    var hint = state.me && state.me.role ? state.me.role : state.session.roleHint;
    return done.then(function () { saveSession({ personId: state.session.personId, roleHint: hint }); state.me = null; forgetAll(); if (window.GJPushUI) window.GJPushUI.signedOut(); if (window.GJDeliveryUI) window.GJDeliveryUI.stop(); },
      function (e) { if (e && e.code === 'AUTH') { saveSession({ personId: state.session.personId, roleHint: hint }); state.me = null; return; } toast('Not signed out: no connection. Try again when the phone is online.'); throw e; });
  }
  function saveSession(s) { state.session = s; try { localStorage.setItem(DEMO ? 'gjleave.demo' : 'gjleave.session', JSON.stringify(s)); } catch (e) { /* stays in memory */ } }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ist(ms) { return new Date(ms + 19800000); }
  function timeOf(ms) { var d = ist(ms); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); }
  function whenOf(ms) { var d = ist(ms).toISOString().slice(0, 10); return (d === todayStr() ? 'Today' : niceDate(d)) + ', ' + timeOf(ms); }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function niceDate(d) { return (+d.slice(8)) + ' ' + MON[+d.slice(5, 7) - 1]; }
  function niceDates(ds) { return ds.length === 1 ? niceDate(ds[0]) : niceDate(ds[0]) + ' – ' + niceDate(ds[ds.length - 1]) + ' (' + ds.length + ' days)'; }
  // Owner 26 Dec 2026: "so many leaves" alone does not say when. The days behind the count, one line for days that belong together.
  function leaveGroups(days) {
    var out = [];
    (days || []).forEach(function (d) {
      var g = out[out.length - 1];
      if (g && d.group && g.group === d.group && d.what === g.what) { g.dates.push(d.date); g.amount += d.amount; return; }
      out.push({ group: d.group, what: d.what, reason: d.reason, outside: d.outside, dates: [d.date], amount: d.amount });
    });
    return out;
  }
  /** Consecutive days as a range, others one by one: "25 – 27 Dec", "4 Dec, 9 Dec". */
  function groupDates(ds) {
    var run = ds.every(function (d, i) { return !i || addDays(ds[i - 1], 1) === d; });
    return ds.length === 1 ? niceDate(ds[0]) : run ? niceDate(ds[0]) + ' – ' + niceDate(ds[ds.length - 1]) : ds.map(niceDate).join(', ');
  }
  function amountText(n) { return n === 0.5 ? 'half day' : n + (n === 1 ? ' day' : ' days'); }
  function leaveDaysList(days) {
    if (!days) return null; // a month locked before this list existed, or an older server
    if (!days.length) return h('p', { class: 'faint' }, 'No leave this month.');
    var today = todayStr();
    return h('ul', { class: 'list' }, leaveGroups(days).map(function (g) {
      return h('li', {}, [h('div', { class: 'row' }, [h('strong', {}, groupDates(g.dates)), h('span', { class: 'num' }, amountText(g.amount))]),
        h('div', { class: 'muted' }, g.what + (g.reason ? ' · ' + g.reason : '') + (g.outside ? ' · not in the free leaves' : '') + (g.dates[0] > today ? ' · coming' : ''))]);
    }));
  }
  /** The same in one line, for cards: "6 Dec (Roster Sunday), 25 – 27 Dec (Leave)". */
  function leaveDaysLine(days) { return leaveGroups(days).map(function (g) { return groupDates(g.dates) + ' (' + g.what + ')'; }).join(', '); }
  // Bug fix (15 Dec 2026): "now" on this phone follows the server's clock (state.offset, set from every "me" answer).
  // A phone whose clock or date is wrong no longer opens the wrong month, offers the wrong dates or hides the dispute button.
  function nowMs() { return Date.now() + (state.offset || 0); }
  function todayStr() { return ist(nowMs()).toISOString().slice(0, 10); }
  function addDays(d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }
  function statusChip(status, waitingFor) {
    var c = status === 'Approved' || status === 'Recorded' ? 'green' : /^Rejected|^Absent/.test(status) ? 'red' : status === 'Cancelled' ? 'blue' : /^Special/.test(status) ? 'violet' : 'amber';
    return h('span', { class: 'chip ' + c }, /^Special/.test(status) && waitingFor ? 'Special – waiting for ' + waitingFor : status);
  }

  // ---------- API ----------
  // Answers of these calls only fill a screen. If the person has moved to another screen meanwhile, the answer is dropped.
  var READS = { today: 1, notifications: 1, approvals: 1, myMonth: 1, myLeaves: 1, myRestrictions: 1, board: 1, todayAtGJ: 1, calendar: 1, monthReport: 1, getSettings: 1,
    restrictions: 1, incidentItems: 1, disputes: 1, devices: 1, pending: 1, staffLeaves: 1, violations: 1, deliveryTimeline: 1, deliveryStaff: 1 };
  var NEVER = { then: function () { return NEVER; }, catch: function () { return NEVER; } };
  // ---------- speed: the last answers are kept on this phone (for the person signed in only) ----------
  // A screen is drawn at once from them, then from the server's fresh answer (about 1.5 s later). Nothing is ever
  // decided from a kept copy: every action goes to the server, and buttons wait until the fresh copy is in.
  var KEEP = { me: 1, progress: 1 }; Object.keys(READS).forEach(function (k) { KEEP[k] = 1; });
  var KEEP_MS = 24 * 3600000, KEPT = null, KEPT_KEY = DEMO ? 'gjleave.demo.kept' : 'gjleave.kept', keptTimer = null;
  function kept() {
    if (KEPT && KEPT.who === state.session.personId) return KEPT;
    try { KEPT = JSON.parse(localStorage.getItem(KEPT_KEY)); } catch (e) { KEPT = null; }
    if (!KEPT || KEPT.who !== state.session.personId || typeof KEPT.v !== 'object' || !KEPT.v) KEPT = { who: state.session.personId, v: {} };
    return KEPT;
  }
  function keyOf(action, args) { return action + '|' + JSON.stringify(args || {}); }
  function keep(key, data) {
    if (!state.session.personId || !state.session.deviceToken) return;
    kept().v[key] = { d: data, at: Date.now() };
    clearTimeout(keptTimer); keptTimer = setTimeout(function () {
      try { var t = JSON.stringify(KEPT); if (t.length > 1500000) { KEPT.v = {}; t = JSON.stringify(KEPT); } localStorage.setItem(KEPT_KEY, t); } catch (e) { /* only a speed-up */ }
    }, 300);
  }
  function forgetAll() { KEPT = { who: state.session.personId, v: {} }; try { localStorage.removeItem(KEPT_KEY); } catch (e) { /* fine */ } }
  /** Draws a screen twice: at once from the kept copy (if there is one), then from the server. */
  function twoPass(fn) {
    var gen = state.gen;
    state.cachePass = gen;
    try { fn(); } catch (e) { /* the server pass below draws it */ }
    setTimeout(function () { if (state.cachePass === gen) state.cachePass = 0; if (gen === state.gen) fn(); }, 0);
  }
  var staleTimer = null;
  function staleUI(on, offline) {
    if (!app.classList) return;
    app.classList.toggle('stale', !!on); app.classList.toggle('stale-off', !!offline);
    clearTimeout(staleTimer);
    if (on) { var g = state.gen; staleTimer = setTimeout(function () { if (state.fromCache === g) { state.fromCache = 0; staleUI(false); } }, 10000); }
    if (offline) staleTimer = setTimeout(function () { app.classList.remove('stale-off'); }, 6000);
  }
  // While a kept copy is on screen, a tap on a button waits for the fresh copy (a second or two).
  if (app.addEventListener) app.addEventListener('click', function (ev) {
    if (!state.fromCache || state.fromCache !== state.gen) return;
    var b = ev.target && ev.target.closest ? ev.target.closest('button, a') : null;
    if (!b || /\bback\b/.test(b.className || '')) return;
    ev.preventDefault(); ev.stopPropagation(); toast('Updating\u2026 one moment.');
  }, true);
  // Speed (12 Dec 2026): reads asked in the same moment (Today asks for 3 or 4 things at once) go to the server as ONE
  // request. Each request costs about a second of Google's own start-up time; several at once also slowed each other down.
  // With a server that does not know "batch" yet, they are simply sent one by one again.
  var BATCH = { me: 1, today: 1, notifications: 1, approvals: 1, myMonth: 1, myLeaves: 1, myRestrictions: 1, board: 1, todayAtGJ: 1, calendar: 1, monthReport: 1,
    getSettings: 1, restrictions: 1, incidentItems: 1, disputes: 1, devices: 1, pending: 1, staffLeaves: 1, progress: 1, violations: 1, inShopNow: 1 };
  var queue = [], queueTimer = null, batchOff = false;
  function post(body) {
    // Speed (22 Dec 2026): from server 17 on, the leave result (previewLeave, a read) joins the same request as the lists
    // of the Apply screen (one server wait instead of two side by side). An older server answers it alone, as before.
    var joins = BATCH[body.action] || (body.action === 'previewLeave' && ((state.me && state.me.serverVersion) || 0) >= 17);
    if (batchOff || !joins) return postNow(body);
    return new Promise(function (ok, fail) {
      queue.push({ body: body, ok: ok, fail: fail });
      if (!queueTimer) queueTimer = setTimeout(sendQueue, 0);
    });
  }
  function sendQueue() {
    var all = queue; queue = []; queueTimer = null;
    var groups = {};
    all.forEach(function (q) { var k = q.body.personId + '|' + q.body.deviceToken; (groups[k] = groups[k] || []).push(q); });
    Object.keys(groups).forEach(function (k) {
      var list = groups[k];
      if (list.length === 1) { postNow(list[0].body).then(list[0].ok, list[0].fail); return; }
      var b0 = list[0].body;
      postNow({ action: 'batch', args: { calls: list.map(function (q) { return { action: q.body.action, args: q.body.args }; }) }, clientVersion: b0.clientVersion, personId: b0.personId, deviceToken: b0.deviceToken })
        .then(function (res) {
          if (res && res.ok && Array.isArray(res.data) && res.data.length === list.length) { list.forEach(function (q, i) { q.ok(res.data[i]); }); return; }
          // An older server (or an answer that is not a list): one by one.
          if (res && (res.code === 'UNKNOWN' || res.ok)) { batchOff = true; list.forEach(function (q) { postNow(q.body).then(q.ok, q.fail); }); return; }
          list.forEach(function (q) { q.ok(res); }); // AUTH, UPDATE, a server fault: every caller gets the same answer
        }, function (e) { list.forEach(function (q) { q.fail(e); }); });
    });
  }
  function postNow(body) {
    if (DEMO) return Promise.resolve().then(function () { return window.GJMock.handle(body); }).then(null, function () { var e = new Error('No connection, or the server took too long. Please try again.'); e.code = 'NET'; throw e; });
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 45000);
    return fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(timer); return r.json().catch(function () { return { ok: false, code: 'SERVER', message: 'The server did not answer properly. Please try again in a minute.' }; }); },
        function () { clearTimeout(timer); var e = new Error('No connection, or the server took too long. Please try again.'); e.code = 'NET'; throw e; });
  }
  function bodyOf(action, args) { return { action: action, args: args || {}, clientVersion: CLIENT_VERSION, personId: state.session.personId, deviceToken: state.session.deviceToken }; }
  // Speed: at sign-in the first screen's reads are sent at the same time as "me" (one server wait, not two).
  // Such an answer is a fresh server answer (asked for at most 8 s before, by this person, with no action sent since), used once.
  var PRE = {};
  function sendEarly(action, args) {
    var p = post(bodyOf(action, args)); p.then(null, function () { /* the screen asks again */ });
    PRE[keyOf(action, args)] = { p: p, at: Date.now(), who: state.session.personId, token: state.session.deviceToken };
  }
  // Calls that change nothing another screen shows (and cause no alert).
  var QUIET = { photo: 1, previewLeave: 1, effect: 1, names: 1, login: 1, signOut: 1, pushKey: 1, pushSubscribe: 1, pushUnsubscribe: 1, pushStatus: 1, pushFlush: 1, deliveryTrack: 1 };
  function api(action, args) {
    var body = bodyOf(action, args);
    var gen = state.gen, read = READS[action] === 1;
    // Speed: while a screen is first drawn from the copy kept on this phone, a read is answered from that copy.
    if (state.cachePass && state.cachePass === gen) {
      var hit = KEEP[action] && kept().v[keyOf(action, args)];
      return hit && Date.now() - hit.at < KEEP_MS ? Promise.resolve(JSON.parse(JSON.stringify(hit.d))) : NEVER;
    }
    var pre = read ? PRE[keyOf(action, args)] : null;
    var quiet = QUIET[action] === 1;
    if (read) delete PRE[keyOf(action, args)]; else if (!KEEP[action] && !quiet) PRE = {}; // any action may change what a read answers
    var sent = pre && pre.who === body.personId && pre.token === body.deviceToken && Date.now() - pre.at < 8000 ? pre.p : post(body);
    return sent.then(function (res) {
      // Kept only while the same sign-in is still on this phone: an answer that arrives after "Sign out" is not kept.
      if (res.ok && KEEP[action] && state.session.deviceToken && state.session.deviceToken === body.deviceToken) keep(keyOf(action, args), res.data);
      // A saved change may have made alerts for others: the server is asked (in the background) to send their phone notifications.
      if (res.ok && !read && !quiet && !KEEP[action] && window.GJPushUI) window.GJPushUI.afterWrite();
      if (read && gen !== state.gen) return NEVER; // the person is on another screen now
      if (res.ok) return res.data;
      // The server has closed this sign-in (phone replaced or taken back, PIN reset, person left): the copies kept on this phone go
      // too, as at "Sign out". Before 17 Dec 2026 they stayed up to 24 h and were shown again at every opening.
      if (res.code === 'AUTH') { if (state.session.deviceToken === body.deviceToken) forgetAll(); state.me = null; if (window.GJDeliveryUI) window.GJDeliveryUI.stop(); viewLogin(); }
      if (res.code === 'UPDATE') {
        // One reload fetches the new files. If the same old files come back, stop and say so: never a reload loop.
        if (once('gjleave.reloaded')) location.replace(location.origin + location.pathname + '?u=' + Date.now());
        else { res.message = 'This copy of the app is old. Close the app completely and open it again. If it stays, tell Varun.'; show([h('h1', {}, 'Update needed'), h('div', { class: 'card' }, h('p', {}, res.message))]); tabsEl.hidden = true; }
      }
      if (res.code === 'UNKNOWN') res.message = 'The app is newer than the server. Please tell Varun. (code UNKNOWN)';
      var e = new Error(res.message); e.code = res.code; throw e;
    }).then(null, function (e) {
      if (read && gen !== state.gen) return NEVER;
      if (read && state.fromCache === gen) { state.fromCache = 0; staleUI(false, true); } // no fresh copy: the saved one stays, usable
      if (read && state.loading && e.code !== 'AUTH' && e.code !== 'UPDATE') showLoadError(e.message);
      throw e;
    });
  }
  function run(promise, okText) {
    var gen = state.gen;
    return promise.then(function (d) { if (okText) toast(okText); return gen === state.gen ? d : NEVER; }, function (e) { if (e.code !== 'AUTH') toast(e.message, true); throw e; });
  }
  // Speed + bug fix (17 Dec 2026): after the server has accepted an action, the screen is read again (a second server wait,
  // about 1.6 s). Until then the old card stayed as it was with working buttons, as if nothing had happened, and a second tap
  // could only fail. Now the card of the tapped button is marked as done at once. Only the screen: the server decides everything.
  var tapped = null;
  function settle(btn) {
    var card = btn && btn.closest ? btn.closest('.pending-row') || btn.closest('.card') : null;
    if (!card || !card.classList) return;
    card.classList.add('settled'); card.setAttribute('inert', ''); // replaced by the fresh copy; nothing in it can be tapped meanwhile
  }
  /** Used as run(...).then(redraw(VIEWS.x)): called while the tap is handled, so it knows which button it was. */
  function redraw(view) { var btn = tapped; return function () { settle(btn); view(); }; }
  function busy(btn, fn) {
    return function () {
      if (btn.disabled) return;
      btn.disabled = true;
      Promise.resolve().then(function () { tapped = btn; return fn(); }).catch(function (e) { screenError(e); }).then(function () { btn.disabled = false; });
    };
  }
  function button(label, cls, fn) { var b = h('button', { class: cls || '', type: 'button' }, label); b.addEventListener('click', busy(b, fn)); return b; }

  // ---------- tabs ----------
  function drawTabs() {
    if (!state.me) { tabsEl.hidden = true; return; }
    var items = [['home', 'Today', 'home'], ['apply', 'Apply', 'apply'], ['month', 'My month', 'month']];
    if (state.me.role !== 'staff') items.push(['approve', 'Approvals', 'approve']);
    items.push(['more', 'More', 'more']);
    tabsEl.replaceChildren.apply(tabsEl, items.map(function (it) {
      var b = h('button', { class: state.tab === it[0] ? 'on' : '', type: 'button', 'aria-current': state.tab === it[0] ? 'page' : false, onclick: function () { go(it[0]); } }, [I(it[2], 22), h('span', {}, it[1])]);
      if (it[0] === 'approve' && state.badge) b.appendChild(h('span', { class: 'dot' }, state.badge));
      return b;
    }));
    tabsEl.hidden = false;
  }
  var VIEWS = {};
  function go(tab, arg, fromHistory) {
    state.tab = tab; state.sub = ''; state.gen += 1; drawTabs();
    show(skeleton(tab === 'home')); state.loading = true;
    state.reload = function () { go(tab, arg, true); };
    // Each screen is a step in the phone's own Back history, so Back goes to the previous screen and does not leave the app.
    if (!fromHistory) { try { history.pushState({ tab: tab }, ''); } catch (e) { /* no history: fine */ } }
    twoPass(function () { VIEWS[tab](arg); });
  }
  window.addEventListener && window.addEventListener('popstate', function (ev) {
    if (!state.me) return;
    var st = ev.state || { tab: 'home' };
    if (st.sub && window.GJOpen) window.GJOpen(st.sub, st.arg, true); else go(VIEWS[st.tab] ? st.tab : 'home', undefined, true);
  });
  // Nothing is pushed to the phone, so the screen itself must stay fresh: when the app comes back to the
  // front, and every 30 seconds while Today or Approvals is open and nobody is typing.
  // A form that holds anything the person entered is never redrawn under them, also after the keyboard was closed.
  function typing() {
    if (typeof document.querySelectorAll !== 'function') { var a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName || '') && (a.value || '') !== ''; }
    if ([].some.call(document.querySelectorAll('[data-changed]'), function (x) { return !(x.closest && x.closest('.settled')); })) return true; // a switch that is not an input (late / early)
    var list = document.querySelectorAll('input, textarea, select');
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.type === 'hidden' || el.type === 'file' || (el.closest && el.closest('.settled'))) continue; // (settled: already sent)
      if (el.tagName === 'SELECT') {
        // A list nobody touched shows its first option (or the one marked as chosen): that is not typing.
        if (!el.multiple) { var def = 0; for (var k = 0; k < el.options.length; k++) if (el.options[k].defaultSelected) def = k; if (el.options.length && el.selectedIndex !== def) return true; continue; }
        for (var j = 0; j < el.options.length; j++) if (el.options[j].selected !== el.options[j].defaultSelected) return true;
        continue;
      }
      if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked !== el.defaultChecked) return true; continue; }
      if ((el.value || '') !== (el.defaultValue || '')) return true;
    }
    return false;
  }
  function refresh() { if (state.me && !state.loading && !state.sub && (state.tab === 'home' || state.tab === 'approve') && !typing() && !state.camera) { state.autoCall = true; VIEWS[state.tab](); } }
  if (document.addEventListener) document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  if (typeof setInterval !== 'undefined' && (!DEMO || /[?&]poll=1/.test(location.search))) setInterval(function () { if (!document.hidden) refresh(); }, 30000);

  // ---------- login ----------
  function viewLogin(note) {
    tabsEl.hidden = true;
    var sel = h('select', { id: 'who' }, h('option', { value: '' }, 'Choose your name')), pin = h('input', { id: 'pin', type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 6, placeholder: '4 to 6 digits' });
    var msg = h('div', {});
    var btn = button('Sign in', 'primary', function () {
      return run(api('login', { personId: sel.value, pin: pin.value, deviceToken: knownToken(sel.value), deviceLabel: phoneLabel() })).then(function (r) {
        var token = r.deviceToken || knownToken(sel.value);
        keepToken(sel.value, token);
        saveSession({ personId: sel.value, deviceToken: token, roleHint: state.session.personId === sel.value ? state.session.roleHint : undefined });
        if (r.ok) return start();
        msg.replaceChildren(h('div', { class: 'warn' }, 'This phone is waiting for the owner’s approval. After he approves it, sign in again.'),
          !DEMO ? '' : button('Demo only: approve this phone', 'small', function () { window.GJMock.approveDevices(); toast('Approved (demo). Sign in again.'); }));
      });
    });
    pin.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') btn.click(); });
    show([
      h('div', { class: 'brand' }, [h('div', { class: 'logo' }, I('calendar', 26)), h('h1', {}, 'GJ Leave & Attendance'), h('p', { class: 'sub' }, 'Genuine Junction · sign in to continue')]),
      DEMO ? h('div', { class: 'demo' }, 'Demo mode: sample data on this phone only. Nothing is saved. Every PIN is 1234.') : null,
      note ? h('div', { class: 'warn' }, note) : null,
      h('div', { class: 'card' }, [h('label', { for: 'who', style: 'margin-top:0' }, 'Your name'), sel, h('label', { for: 'pin' }, 'PIN'), pin, h('div', { class: 'btns' }, btn), msg]),
      h('p', { class: 'faint', style: 'text-align:center;margin-top:14px' }, [I('lock', 14), ' Your PIN works only on your own approved phone.'])
    ]);
    var fill = function (list) {
      var chosen = sel.value;
      while (sel.options && sel.options.length > 1) sel.removeChild(sel.options[1]);
      list.forEach(function (p) { sel.appendChild(h('option', { value: p.id }, p.name)); });
      sel.value = chosen || state.session.personId || '';
    };
    var NAMES = DEMO ? 'gjleave.demo.names' : 'gjleave.names';
    try { var kn = JSON.parse(localStorage.getItem(NAMES)); if (Array.isArray(kn) && kn.length) fill(kn); } catch (e) { /* none kept */ }
    run(api('names')).then(function (list) { fill(list); try { localStorage.setItem(NAMES, JSON.stringify(list)); } catch (e) { /* fine */ } });
  }

  // ---------- today ----------
  VIEWS.home = function () {
    // wasAuto: this call is the automatic refresh. seq: an answer that arrives after a newer call was made is dropped.
    var wasAuto = !!state.autoCall, seq = state.seq = (state.seq || 0) + 1; state.autoCall = false;
    // Speed (13 Dec 2026): the shop board (Aakash / Varun) is asked in the same server request as Today, not one
    // round trip after it. The board card picks this answer up (same sign-in, at most 8 s old), as at sign-in.
    var bk = keyOf('board');
    if (state.me.role !== 'staff' && window.GJBoard && !(state.cachePass && state.cachePass === state.gen) && !(PRE[bk] && Date.now() - PRE[bk].at < 8000)) sendEarly('board');
    Promise.all([api('today'), api('notifications'), state.me.role !== 'staff' ? api('approvals') : null]).then(function (r) {
      if (seq !== state.seq) return;
      state.auto = wasAuto ? state.gen + 1 : 0;
      var t = r[0], notes = r[1].slice(-5).reverse(), ap = r[2];
      if (ap) { state.badge = ap.leaves.length + ap.outings.length + ap.devices.length + ap.absences.length + ap.shorts.length + (ap.dress || []).length; drawTabs(); }
      var cards = [h('div', { class: 'hello' }, [h('div', {}, [h('h1', {}, 'Hello, ' + state.me.name), h('p', { class: 'sub' }, niceDate(t.date) + ' · Duty ' + dutyOf(t).start + '–' + dutyOf(t).end)]), avatar(state.me.name, 'lg')])];
      var tracked = state.me.role === 'staff';
      if (!tracked && window.GJBoard) cards.push(window.GJBoard());
      if (tracked) {
        if (!wasAuto) warmLocation(t);
        cards.push(heroCard(t));
        var tiles = hintTiles(t.hints || []);
        if (tiles) cards.push(tiles);
        cards.push(requestsArea(t));
        var prog = progressSlot(); if (prog) cards.push(prog);
      }
      if (notes.length) cards.push(h('div', { class: 'card' }, [h('h2', {}, [I('bell', 18), 'Recent']), h('ul', { class: 'list' }, notes.map(function (n) {
        return h('li', {}, [h('div', { class: 'item' }, [h('div', { class: 'grow' }, [h('div', { class: 't' }, n.title), n.body ? h('div', { class: 's' }, n.body) : null, h('div', { class: 'faint' }, whenOf(n.createdAt))])])]);
      }))]));
      show(cards);
      if (!wasAuto) prefetch();
      if (!wasAuto && !state.cachePass && window.GJPushUI) window.GJPushUI.check(); // notifications not on yet: ask (once per opening)
      if (!wasAuto && !state.cachePass && window.GJInbox) window.GJInbox.show(ap, r[1]); // owner 17 Dec 2026: what waits, as cards (once per opening)
      if (!wasAuto && !state.cachePass) warmUp();
    }).catch(function (e) {
      if (e.code === 'AUTH') return;
      if (wasAuto) { state.auto = 0; state.loading = false; return; } // the screen stays as it is; the next refresh tries again
      showLoadError(e.message);
    });
  };
  // The first date / time box of a session is slow to build (the phone loads its date picker). Done once while idle,
  // so that Apply and the forms open quickly.
  var warmed = false;
  function warmUp() {
    if (warmed) return; warmed = true;
    var later = window.requestIdleCallback || function (f) { return setTimeout(f, 600); };
    later(function () {
      var box = h('div', { style: 'position:absolute;left:-9999px;top:0;width:300px', 'aria-hidden': 'true' }, [h('input', { type: 'date', value: todayStr(), tabindex: -1 }), h('input', { type: 'time', tabindex: -1 })]);
      try { document.body.appendChild(box); void box.offsetHeight; document.body.removeChild(box); } catch (e) { /* only a speed-up */ }
    }, { timeout: 2500 });
  }
  // After Today is on screen and the phone is idle, My month is fetched once so that it opens at once.
  // After Today is on screen and the phone is idle, the other main screens are fetched once, so that they open at once.
  // Speed (15 Dec 2026): work that waits for an idle phone runs in ONE idle moment, so the reads it asks for (the
  // progress card on Today and the other screens' prefetch) reach the server as one request instead of two.
  var idleList = null;
  function whenIdle(fn) {
    if (idleList) { idleList.push(fn); return; }
    idleList = [fn];
    var later = window.requestIdleCallback || function (f) { return setTimeout(f, 200); };
    later(function () { var l = idleList; idleList = null; l.forEach(function (f) { try { f(); } catch (e) { setTimeout(function () { throw e; }); } }); }, { timeout: 1500 });
  }
  var prefetching = {};
  function prefetch() {
    if (state.cachePass || !state.me) return;
    var who = state.me.id, list = state.me.role === 'staff'
      ? [['myMonth', { month: todayStr().slice(0, 7) }], ['myLeaves', {}], ['myRestrictions', {}]]
      : [['approvals', {}], ['myMonth', { month: todayStr().slice(0, 7) }], ['myLeaves', {}], ['myRestrictions', {}]];
    whenIdle(function () {
      list.forEach(function (x) {
        var key = keyOf(x[0], x[1]), hit = kept().v[key];
        if (prefetching[key] || (hit && Date.now() - hit.at < 120000)) return;
        prefetching[key] = true;
        post({ action: x[0], args: x[1], clientVersion: CLIENT_VERSION, personId: state.session.personId, deviceToken: state.session.deviceToken })
          .then(function (res) { prefetching[key] = false; if (res && res.ok && state.me && state.me.id === who) keep(key, res.data); }, function () { prefetching[key] = false; });
      });
      if (state.me && state.me.id === who && state.me.role !== 'staff') refreshUsed(who);
    });
  }
  // Speed (Aakash / Varun): the More screens this person has opened before (their copy is on this phone) are
  // fetched again while the phone is idle when that copy is 12 h old or more, at most 3 at a time, so the first visit
  // of the day opens at once. A screen never opened is not fetched. Only this month's / undated screens.
  var USED = { todayAtGJ: 1, violations: 1, disputes: 1, staffLeaves: 1, calendar: 1, monthReport: 1, getSettings: 1, devices: 1, restrictions: 1, incidentItems: 1 };
  function usedToRefresh() {
    var v = kept().v, out = [], thisMonth = JSON.stringify({ month: todayStr().slice(0, 7) });
    Object.keys(v).forEach(function (key) {
      var i = key.indexOf('|'), action = key.slice(0, i), args = key.slice(i + 1);
      if (USED[action] && (args === '{}' || args === thisMonth) && !(Date.now() - v[key].at < 12 * 3600000)) out.push([action, JSON.parse(args), key]);
    });
    return out;
  }
  function refreshUsed(who) {
    var list = usedToRefresh();
    function next() {
      var x = list.shift();
      if (!x || !state.me || state.me.id !== who || !state.session.deviceToken) return;
      if (prefetching[x[2]]) return next();
      prefetching[x[2]] = true;
      var token = state.session.deviceToken;
      post({ action: x[0], args: x[1], clientVersion: CLIENT_VERSION, personId: state.session.personId, deviceToken: token })
        .then(function (res) { prefetching[x[2]] = false; if (res && res.ok && state.me && state.me.id === who && state.session.deviceToken === token) keep(x[2], res.data); next(); },
          function () { prefetching[x[2]] = false; });
    }
    next(); next(); next();
  }
  // Today's duty hours from the server (Sunday hours on a Sunday). An older server does not send them: the person's usual hours.
  function dutyOf(t) { var d = t && t.duty; return d && /^\d\d:\d\d$/.test(d.start) && /^\d\d:\d\d$/.test(d.end) ? d : { start: state.me.dutyStart, end: state.me.dutyEnd }; }
  // Owner 17 Dec 2026: no check-in and no check-out without the phone's location. The location is asked for
  // BEFORE the camera opens; without it the step does not go on, and the card says why and how to turn it on.
  function locationOff(what, denied) {
    return h('div', { class: 'dlv-box off' }, [h('div', { class: 'dlv-t' }, 'Location is off. ' + what + ' is not allowed without location.'),
      h('div', { class: 'dlv-s' }, denied ? 'Allow it: phone Settings › Apps › Chrome (or this app) › Permissions › Location › Allow. Then tap ' + what + ' again.'
        : 'Turn on Location (GPS) in the phone\'s quick settings, wait a few seconds, then tap ' + what + ' again.')]);
  }
  // One reading of the phone's location, shared: { p: promise, done, pos: { lat, lng, accuracy, at } }.
  var fix = null;
  function askLocation() {
    var f = { done: false, pos: null };
    f.p = new Promise(function (ok, no) {
      navigator.geolocation.getCurrentPosition(function (p) {
        f.done = true;
        if (p && p.coords) f.pos = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), at: Math.min(Date.now(), p.timestamp || Date.now()) };
        ok(f.pos);
      }, function (err) { f.done = true; no(err); }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
    });
    f.p.then(null, function () { /* whoever waits for it hears it */ });
    return f;
  }
  // Speed (18 Dec 2026): the phone needs a few seconds to find its place, and the camera opens only after that. When the next step on
  // Today is a check-in or check-out, the phone starts looking as soon as Today is opened. Only if the person has already
  // allowed the location (never a question by itself), once per opening of Today; nothing is sent, and a reading older than
  // 30 seconds is not used (the same limit as before).
  function warmLocation(t) {
    if (DEMO || document.hidden || t.date !== todayStr() || t.checkOut || !navigator.geolocation || !navigator.permissions || !navigator.permissions.query) return;
    var d = ist(nowMs()), now = d.getUTCHours() * 60 + d.getUTCMinutes(), min = function (x) { return +x.slice(0, 2) * 60 + +x.slice(3); }, duty = dutyOf(t);
    if (t.checkIn ? now < min(duty.end) - 10 : (now < min(duty.start) - 60 || now > min(duty.end))) return; // not the time for it
    if (fix && (!fix.done || (fix.pos && Date.now() - fix.pos.at < 20000))) return;
    try { navigator.permissions.query({ name: 'geolocation' }).then(function (s) { if (s.state === 'granted' && state.me && !(fix && !fix.done)) fix = askLocation(); }, function () { /* only a speed-up */ }); } catch (e) { /* only a speed-up */ }
  }
  // Why the last try stopped: the red box stays through the automatic refresh of Today, until the next try.
  function locationNote(what, t) {
    var o = state.locOff;
    return h('div', {}, o && o.what === what && o.id === state.me.id && o.date === t.date ? locationOff(what, o.denied) : null);
  }
  function needLocation(box, what, t) {
    if (DEMO) return Promise.resolve();
    var gen = state.gen;
    state.locOff = null;
    return new Promise(function (ok, no) {
      var fail = function (denied) {
        state.camera = false; state.locOff = { what: what, denied: denied, id: state.me && state.me.id, date: t.date };
        box.replaceChildren(locationOff(what, denied)); var e = new Error('Location is off. ' + what + ' is not allowed without location.'); e.code = 'LOCATION'; no(e);
      };
      if (!navigator.geolocation) return fail(false);
      // No automatic refresh of Today meanwhile: it would replace this card, and a second tap would open a second camera.
      state.camera = true;
      var found = function (pos) {
        if (gen !== state.gen) { state.camera = false; return; } // the person has gone to another screen: no camera over it
        box.replaceChildren(); ok(pos);
      };
      var ready = fix && (!fix.done || (fix.pos && Date.now() - fix.pos.at < 30000)) ? fix : null;
      if (!(ready && ready.done)) box.replaceChildren(h('div', { class: 'dlv-box' }, 'Finding your location… please wait.'));
      var fresh = function () { fix = askLocation(); fix.p.then(found, function (err) { if (gen === state.gen) fail(!!err && err.code === 1); else state.camera = false; }); };
      if (ready) ready.p.then(found, fresh); else fresh();
    });
  }
  // The big attendance card: what the person must do now (check in / check out), with the same rules as before.
  function heroCard(t) {
    var c = h('div', { class: 'hero' });
    // The server's own answer to the check-in / check-out (its time) is shown at once; the whole screen follows with the next read.
    function punched(kind, res) {
      if (!res || !res.at || !c.parentNode || !c.parentNode.replaceChild) return;
      var now = {}; Object.keys(t).forEach(function (k) { now[k] = t[k]; }); now[kind] = { at: res.at };
      c.parentNode.replaceChild(heroCard(now), c);
    }
    if (!t.checkIn) {
      c.appendChild(h('div', { class: 'label' }, [I('clock', 15), 'Attendance']));
      c.appendChild(h('div', { class: 'state' }, 'Not checked in yet'));
      // Owner 17 Dec 2026: a delivery day (check in from anywhere, location required).
      var onDelivery = !!(window.GJDeliveryUI && window.GJDeliveryUI.before(t, c));
      c.appendChild(h('div', { class: 'meta' }, onDelivery ? 'Check in with a selfie where you are. Allow the location when the phone asks.' : 'Check in with a selfie inside the shop: your face clearly visible, the shop behind you.'));
      var locBox = locationNote('Check-in', t); c.appendChild(locBox);
      // A kept photo belongs to one person and one day: never offered to anybody else, or on another day.
      if (state.shot && !(state.shotFor && state.shotFor.id === state.me.id && state.shotFor.date === t.date)) { state.shot = null; state.shotFor = null; }
      if (state.shot) c.appendChild(h('div', { class: 'warn' }, ['Your photo is saved on this phone but was not sent. ', button('Send again', 'primary', function () {
        var shot = state.shot;
        return run(api('checkIn', shot), 'Checked in.').then(function (res) { state.shot = null; punched('checkIn', res); VIEWS.home(); });
      })]));
      var inBtn = button('Check in', 'light xl', function () {
        var sendShot = function (shot) {
          if (DEMO && shot && typeof shot.lat !== 'number') { shot.lat = 29.15; shot.lng = 75.72; shot.accuracy = 20; } // demo on a laptop: no GPS
          return run(api('checkIn', shot), 'Checked in.').then(function (res) {
            state.shot = null;
            if (res.flag && res.flag !== 'delivery') toast('Checked in. Flag: ' + res.flag.replace(/-/g, ' '), true);
            punched('checkIn', res);
            VIEWS.home();
          }, function (e) {
            // The photo is kept: it can be sent again without taking it once more.
            if (e.code === 'NET' || e.code === 'SERVER' || e.code === 'ERROR') { state.shot = shot; state.shotFor = { id: state.me.id, date: t.date }; VIEWS.home(); }
            if (e.code === 'LOCATION') locBox.replaceChildren(locationOff('Check-in', false));
            throw e;
          });
        };
        return needLocation(locBox, 'Check-in', t).then(function (pos) { state.camera = true;
        return window.GJCamera.capture({ name: state.me.name, deviceShort: state.me.deviceShort, serverOffsetMs: state.offset || 0, shopPoint: onDelivery ? null : state.me.shopPoint, position: pos,
          demo: DEMO, dressCheck: false }) /* owner 30 Nov 2026: automatic dress check off */.then(function (shot) { state.camera = false; return sendShot(shot); }, function (e) { state.camera = false; toast(e.message, true); if (e && typeof e === 'object') e.shown = true; throw e; });
        }, function (e) { toast(e.message, true); if (e && typeof e === 'object') e.shown = true; throw e; });
      });
      withIcon(inBtn, 'camera', 22);
      c.appendChild(inBtn);
      return c;
    }
    c.appendChild(h('div', { class: 'split' }, [
      h('div', {}, [h('div', { class: 'label' }, [I('login', 15), 'Checked in']), h('div', { class: 'time' }, timeOf(t.checkIn.at))]),
      t.checkOut ? h('div', {}, [h('div', { class: 'label' }, [I('logout', 15), 'Checked out']), h('div', { class: 'time' }, timeOf(t.checkOut.at))]) : null]));
    var deliveryDay = !!(t.delivery && t.delivery.on);
    if (t.checkOut) { if (window.GJDeliveryUI) window.GJDeliveryUI.after(t, c); c.appendChild(h('div', { class: 'meta' }, 'Your day is complete. See you tomorrow.')); return c; }
    if (t.outing && t.outing.status !== 'Back') { c.appendChild(h('div', { class: 'meta' }, 'You are on a going-out request. Check out after it is closed.')); return c; }
    var nowMin = (function () { var d = ist(Date.now() + (state.offset || 0)); return d.getUTCHours() * 60 + d.getUTCMinutes(); })();
    var dutyEnd = dutyOf(t).end, endMin = +dutyEnd.slice(0, 2) * 60 + +dutyEnd.slice(3), earlyBy = endMin - nowMin;
    // Owner, 25 Nov 2026: the check-out needs a photo too, taken in the shop like the check-in photo.
    var outLoc = locationNote('Check-out', t);
    var sendOut = function (shot) {
      if (DEMO && shot && typeof shot.lat !== 'number') { shot.lat = 29.15; shot.lng = 75.72; shot.accuracy = 20; } // demo on a laptop: no GPS
      return run(api('checkOut', shot), 'Checked out.').then(function (res) {
        state.outShot = null;
        if (res && res.flag && res.flag !== 'delivery') toast('Checked out. Flag: ' + res.flag.replace(/-/g, ' '), true);
        punched('checkOut', res);
        VIEWS.home();
      }, function (e) {
        if (e.code === 'NET' || e.code === 'SERVER' || e.code === 'ERROR') { state.outShot = shot; state.outShotFor = { id: state.me.id, date: t.date }; VIEWS.home(); }
        if (e.code === 'LOCATION') outLoc.replaceChildren(locationOff('Check-out', false));
        throw e;
      });
    };
    var doOut = function () {
      return needLocation(outLoc, 'Check-out', t).then(function (pos) { state.camera = true;
      return window.GJCamera.capture({ name: state.me.name, deviceShort: state.me.deviceShort, serverOffsetMs: state.offset || 0, shopPoint: deliveryDay ? null : state.me.shopPoint, position: pos,
        demo: DEMO, dressCheck: false, label: 'Check-out' }).then(function (shot) { state.camera = false; return sendOut(shot); }, function (e) { state.camera = false; toast(e.message, true); if (e && typeof e === 'object') e.shown = true; throw e; });
      }, function (e) { toast(e.message, true); if (e && typeof e === 'object') e.shown = true; throw e; });
    };
    if (state.outShot && !(state.outShotFor && state.outShotFor.id === state.me.id && state.outShotFor.date === t.date)) { state.outShot = null; state.outShotFor = null; }
    if (state.outShot) c.appendChild(h('div', { class: 'warn' }, ['Your check-out photo is saved on this phone but was not sent. ', button('Send again', 'primary', function () { return sendOut(state.outShot); })]));
    if (deliveryDay && window.GJDeliveryUI) window.GJDeliveryUI.after(t, c);
    else c.appendChild(h('div', { class: 'meta' }, earlyBy > 0 ? 'Duty ends at ' + dutyEnd + '. Check out with a selfie inside the shop when you leave.' : 'Check out with a selfie inside the shop, like the check-in.'));
    // Before duty end this ends the day and the missing time is counted: ask once more.
    var outBtn = earlyBy > 0
      ? confirmButton('Check out', 'outline xl', deliveryDay ? 'Tap again to end your day outside the shop (time short of your duty hours is cut)' : 'Duty ends at ' + dutyEnd + '. Tap again to check out ' + (earlyBy >= 60 ? Math.floor(earlyBy / 60) + ' h ' + (earlyBy % 60) + ' min' : earlyBy + ' min') + ' early', doOut)
      : button('Check out', 'light xl', doOut);
    c.appendChild(outLoc);
    c.appendChild(outBtn);
    if (earlyBy > 0) c.appendChild(h('div', { class: 'note' }, 'Check out only when you leave for the day. A wrong check-out can be taken back only by Aakash.'));
    return c;
  }
  // The three numbers of the month at a glance, read from the same lines the server sends ("hints").
  function hintTiles(hints) {
    var bank = null, passes = null, viol = null, other = [];
    hints.forEach(function (x) {
      var m;
      if ((m = /^2-hour bank: (-?\d+) min left/.exec(x))) bank = +m[1];
      else if ((m = /^Not-informed passes: (\d+) of (\d+) left/.exec(x))) passes = +m[1];
      else if (/^No violation this month/.test(x)) viol = 0;
      else if ((m = /^(\d+) violations?\b/.exec(x))) { viol = +m[1]; other.push(x); }
      else other.push(x);
    });
    if (bank === null && passes === null && viol === null) return hints.length ? h('div', { class: 'card' }, [h('h2', {}, 'This month'), h('ul', { class: 'list' }, hints.map(function (x) { return h('li', {}, x); }))]) : null;
    var tile = function (icon, v, k, cls) { return h('div', { class: 'tile ' + (cls || '') }, [I(icon, 18), h('div', { class: 'v' }, v), h('div', { class: 'k' }, k)]); };
    var wrap = h('div', {}, h('div', { class: 'tiles' }, [
      tile('wallet', bank === null ? '–' : bank + 'm', 'Bank left', bank !== null && bank <= 30 ? 'warnv' : ''),
      tile('clock', passes === null ? '0' : String(passes), 'Passes left', passes === null || passes === 0 ? 'bad' : passes === 1 ? 'warnv' : ''),
      tile('shield', viol === null ? '–' : String(viol), viol === 1 ? 'Violation' : 'Violations', viol ? 'bad' : 'good')]));
    other.forEach(function (x) { wrap.appendChild(h('div', { class: 'warn', style: 'margin:-4px 0 12px' }, x)); });
    return wrap;
  }
  /** Aakash / Varun: change the time of a late / early request. The person gets a notification. */
  function shortTimeFix(q, label) {
    var at = h('input', { type: 'time', value: q.time }), why = h('input', { type: 'text', placeholder: 'Reason (optional)', maxlength: '200' });
    return h('details', { class: 'more-info' }, [h('summary', {}, label),
      h('label', {}, q.kind === 'late' ? 'New arrival time' : 'New leaving time'), at, h('label', {}, 'Reason'), why,
      h('div', { class: 'btns' }, button('Save new time', 'good', function () {
        if (!at.value) { toast('Enter the time.'); return; }
        return run(api('changeShort', { id: q.id, time: at.value, reason: why.value }), 'Time changed to ' + at.value + '. ' + q.name + ' is notified.').then(redraw(VIEWS.approve));
      }))]);
  }
  // Late / early and going out: two buttons; the form opens only when the person needs it. Open requests stay in sight.
  function requestsArea(t) {
    var box = h('div', {}), panel = h('div', {});
    var canOut = t.checkIn && !t.checkOut;
    // A new going-out can be asked while an earlier one only waits for Aakash's "Confirm back" (the server allows it).
    // An older server does not send outingsBack and would hide the new request behind the earlier one: then, as before, no button.
    var canAskOut = canOut && (!t.outing || (t.outing.status === 'Back' && Array.isArray(t.outingsBack)));
    var openKind = state.openPanel || '';
    var pend = [];
    if (t.outing && canOut) pend.push(outingCard(t, t.outing));
    if (canOut) (t.outingsBack || []).forEach(function (o) { pend.push(outingCard(t, o)); });
    t.shorts.forEach(function (q) {
      var cls = q.status === 'Approved' ? 'green' : q.status === 'Rejected' ? 'red' : 'amber';
      pend.push(h('div', { class: 'pending-row' }, [h('span', { class: 'icon-tile ' + (q.kind === 'late' ? 'amber' : 'violet') }, I(q.kind === 'late' ? 'late' : 'sunset', 20)),
        h('div', { class: 'grow' }, [h('div', {}, h('strong', {}, (q.date && q.date !== t.date ? niceDate(q.date) + ': ' : '') + (q.kind === 'late' ? 'Arriving at ' : 'Leaving at ') + q.time)),
          h('span', { class: 'chip ' + cls }, q.status === 'Pending' ? 'Pending with Aakash' : q.status), q.decisionReason ? h('div', { class: 'faint' }, q.decisionReason) : null]),
        q.status !== 'Rejected' ? confirmButton('Cancel', 'tiny', 'Tap again to cancel', function () { return run(api('cancelShort', { id: q.id }), 'Cancelled.').then(redraw(VIEWS.home)); }) : null]));
    });
    if (pend.length) box.appendChild(h('div', { class: 'card' }, [h('h2', {}, [I('list', 18), 'Your requests'])].concat(pend)));
    var actions = [];
    function toggle(kind) { state.openPanel = state.openPanel === kind ? '' : kind; draw(); if (state.openPanel) setTimeout(function () { panel.scrollIntoView && panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 30); }
    function draw() {
      actions.forEach(function (a) { a.el.className = 'action' + (state.openPanel === a.kind ? ' open' : ''); });
      panel.replaceChildren();
      if (state.openPanel === 'short') panel.appendChild(shortCard(t));
      if (state.openPanel === 'out' && canAskOut) panel.appendChild(outingCard(t, null));
    }
    var shortBtn = h('button', { type: 'button', class: 'action', onclick: function () { toggle('short'); } }, [h('span', { class: 'icon-tile amber' }, I('late', 20)), h('span', {}, 'Late or leaving early'), h('span', { class: 's' }, 'Ask before, so it counts as informed')]);
    actions.push({ kind: 'short', el: shortBtn });
    var acts = [shortBtn];
    if (canAskOut) {
      var outBtn = h('button', { type: 'button', class: 'action', onclick: function () { toggle('out'); } }, [h('span', { class: 'icon-tile violet' }, I('out', 20)), h('span', {}, 'Going out'), h('span', { class: 's' }, 'Ask Aakash before you leave')]);
      actions.push({ kind: 'out', el: outBtn }); acts.push(outBtn);
    }
    state.openPanel = openKind;
    box.appendChild(h('div', { class: 'actions', style: acts.length === 1 ? 'grid-template-columns:1fr' : '' }, acts));
    box.appendChild(panel);
    draw();
    return box;
  }
  // Personal progress (XP, level, streak): filled in after the screen is shown, never holds the screen up.
  function progressSlot() {
    if (!window.GJProgress) return null;
    var slot = h('div', {});
    window.GJProgress.mini(slot);
    return slot;
  }
  function position() {
    return new Promise(function (resolve) {
      if (!navigator.geolocation) return resolve({});
      navigator.geolocation.getCurrentPosition(function (p) { resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }); },
        function () { resolve({}); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
    });
  }
  function outingCard(t, o) {
    if (!o) {
      var c = h('div', { class: 'card' }, h('h2', {}, [I('out', 18), 'Going out']));
      var reason = h('input', { placeholder: 'Reason', maxlength: 80 }), mins = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 120, placeholder: 'Expected minutes' });
      c.appendChild(h('p', { class: 'muted' }, 'The first outing of the day of up to 15 min is free (once a day). Any other outing, and any outing over 15 min, comes whole from your 2-hour bank.'));
      var eff = h('div', {});
      mins.addEventListener('input', function () { effectInto(eff, { kind: 'out', minutes: +mins.value }); });
      c.appendChild(h('label', {}, 'Reason')); c.appendChild(reason); c.appendChild(h('label', {}, 'Minutes you need')); c.appendChild(mins); c.appendChild(eff);
      var ask = button('Ask Aakash', 'primary', function () { var next = redraw(VIEWS.home); return run(api('goingOut', { reason: reason.value, expectedMinutes: +mins.value }), 'Sent to Aakash.').then(function () { state.openPanel = ''; next(); }); });
      withIcon(ask, 'home-early', 18);
      c.appendChild(h('div', { class: 'btns' }, ask));
      return c;
    }
    var row = h('div', { class: 'pending-row' }), body = h('div', { class: 'grow' });
    row.appendChild(h('span', { class: 'icon-tile violet' }, I('out', 20))); row.appendChild(body);
    if (o.status === 'Pending') {
      body.appendChild(h('div', {}, [h('strong', {}, 'Going out'), ' · ' + o.reason]));
      body.appendChild(h('span', { class: 'chip amber' }, 'Pending with Aakash'));
      body.appendChild(h('div', { class: 'faint' }, 'Wait for the approval before you leave.'));
    } else if (o.status === 'Approved') {
      body.appendChild(h('div', {}, h('strong', {}, 'Out since ' + timeOf(o.approvedAt) + ' – still open')));
      body.appendChild(h('span', { class: 'chip blue' }, 'Approved'));
      var back = button('I’m back', 'primary', function () { var next = redraw(VIEWS.home); return run(api('imBack', { id: o.id })).then(function (r) { toast('Back. ' + r.minutes + ' min.'); next(); }); });
      return h('div', {}, [row, back]);
    } else {
      body.appendChild(h('div', {}, h('strong', {}, 'Out ' + timeOf(o.approvedAt) + '–' + timeOf(o.backAt) + ' = ' + o.minutes + ' min')));
      body.appendChild(h('div', { class: 'faint' }, 'Waiting for Aakash to confirm.'));
      row.appendChild(button('Remind Aakash', 'tiny', function () { return run(api('remindBack', { id: o.id }), 'Reminder sent.'); }));
    }
    return row;
  }
  var effectTimer;
  function effectInto(box, args, now) {
    clearTimeout(effectTimer);
    // Bug fix (20 Dec 2026): only the answer to the LAST question is shown. A slower earlier answer (10 min) used to
    // arrive after the later one (40 min) and said "Up to 15 min is free" for a 40-min outing.
    var my = box._effSeq = (box._effSeq || 0) + 1;
    effectTimer = setTimeout(function () {
      api('effect', args).then(function (r) { if (my !== box._effSeq) return; box.replaceChildren.apply(box, r.lines.map(function (l) { return h('div', { class: 'warn' }, l); })); }).catch(function () {});
    }, now ? 0 : 350); // a picked time / date / kind is asked at once; typed minutes wait for a pause
  }
  function shortCard(t) {
    var c = h('div', { class: 'card' }, h('h2', {}, [I('late', 18), 'Late or leaving early']));
    var kind = 'late', seg = h('div', { class: 'seg' });
    var date = h('input', { type: 'date', value: t.date, min: t.date }), time = h('input', { type: 'time' });
    function drawSeg() {
      if (kind === 'early') seg.setAttribute('data-changed', '1'); else seg.removeAttribute('data-changed');
      seg.replaceChildren(h('button', { class: kind === 'late' ? 'on' : '', type: 'button', onclick: function () { kind = 'late'; drawSeg(); } }, 'I will be late'),
        h('button', { class: kind === 'early' ? 'on' : '', type: 'button', onclick: function () { kind = 'early'; drawSeg(); } }, 'I will leave early'));
    }
    drawSeg();
    c.appendChild(h('p', { class: 'muted' }, 'Ask before duty start (late) or before you leave (early). After Aakash approves, the minutes are "informed".'));
    c.appendChild(seg);
    var eff2 = h('div', {});
    function upd() { if (time.value) effectInto(eff2, { kind: kind, time: time.value, date: date.value }, true); }
    time.addEventListener('change', upd); date.addEventListener('change', upd); seg.addEventListener('click', upd);
    c.appendChild(h('div', { class: 'grid2' }, [h('div', {}, [h('label', {}, 'Date'), date]), h('div', {}, [h('label', {}, 'Exact time'), time])]));
    c.appendChild(eff2);
    var ask = button('Ask Aakash', 'primary', function () {
      var next = redraw(VIEWS.home);
      return run(api('requestShort', { kind: kind, date: date.value, time: time.value })).then(function (r) { toast(r.repeated ? 'This request was already sent.' : 'Sent to Aakash.'); state.openPanel = ''; next(); });
    });
    withIcon(ask, 'home-early', 18);
    c.appendChild(h('div', { class: 'btns' }, ask));
    return c;
  }

  // ---------- apply ----------
  VIEWS.apply = function () {
    var f = { kind: 'full', from: addDays(todayStr(), 3), to: addDays(todayStr(), 3), halfStart: state.me.dutyStart, reasonCode: '', reasonText: '', extremeEmergency: false };
    var seg = h('div', { class: 'seg' }), from = h('input', { type: 'date', value: f.from, min: todayStr() }), to = h('input', { type: 'date', value: f.to, min: todayStr() });
    var half = h('input', { type: 'time', value: f.halfStart }), toWrap = h('div', {}, [h('label', {}, 'Last day'), to]), halfWrap = h('div', { hidden: true }, [h('label', {}, 'Starts at (4 h 30 min)'), half]);
    var reason = h('select', {}, [h('option', { value: '' }, 'Choose a reason')].concat(state.me.reasons.map(function (r) { return h('option', { value: r }, r); })));
    var text = h('textarea', { maxlength: 200, placeholder: 'Write the reason' });
    var result = h('div', {}), mine = h('div', {}), restr = h('div', {}), editId = null;
    var send = button('Send request', 'primary', function () {
      var inp = input(); if (editId) inp.id = editId;
      return run(api(editId ? 'editLeave' : 'submitLeave', inp)).then(function (r) { toast('Request: ' + r.status); state.gen += 1; VIEWS.apply(); });
    });
    send.disabled = true;
    function dates() { var out = []; for (var d = from.value; d && d <= (f.kind === 'half' ? from.value : to.value) && out.length < 62; d = addDays(d, 1)) out.push(d); return out; }
    function input() { return { editId: editId || undefined, kind: f.kind, dates: dates(), halfStart: f.kind === 'half' ? half.value : '', reasonCode: reason.value, reasonText: text.value, extremeEmergency: f.extremeEmergency }; }
    var timer, seq = 0, touched = false, keptDraw = !!(state.cachePass && state.cachePass === state.gen);
    // Speed (22 Dec 2026): leaving the reason text (also by tapping "Send request") asked the server again for the very
    // same request it had just checked: a wasted request beside the Send itself. Now the answer for the same request is
    // drawn again (with the reason messages now shown). Every other change, and "Check again", still asks the server.
    var lastKey = '', lastP = null;
    function preview(now, reuse) {
      clearTimeout(timer);
      timer = setTimeout(function () {
        // Speed: the copy of this screen drawn from the kept data is replaced at once by the fresh one; its own
        // preview would be a wasted server request (its answer could only fill a screen that is gone).
        if (keptDraw || !document.body.contains(result)) return;
        var asked = input(), key = JSON.stringify(asked);
        if (reuse && key === lastKey) { if (lastP) paint(lastP); return; } // same request: its answer is shown again or is on its way
        var my = ++seq; lastKey = key; lastP = null;
        api('previewLeave', asked).then(function (p) {
          if (my !== seq) return;
          lastP = p; paint(p);
        }).catch(function (e) {
          // Bug fix (17 Dec 2026): no connection left "Send request" grey with no word why, or the result of the dates chosen before.
          if (my !== seq) return;
          lastKey = ''; // not answered: the next look asks again
          if (!e || e.code === 'AUTH' || e.code === 'UPDATE' || !document.body.contains(result)) return;
          send.disabled = true;
          result.replaceChildren(h('div', { class: 'warn' }, ['This request could not be checked. ' + (e.message || 'Check the connection.') + ' ', button('Check again', 'small', function () { preview(true); })]));
        });
      }, now ? 0 : 350); // the first preview of a fresh screen is asked at once (no typing to wait for)
    }
    function paint(p) {
          var map = { auto: ['green', 'Will be auto-approved', 'ok'], aakash: ['amber', 'Goes to Aakash', 'user'], special: ['violet', 'Needs Aakash + Varun', 'users'], varun: ['amber', 'Goes to Varun', 'user'], recorded: ['green', 'Will be recorded. No approval needed.', 'ok'], blocked: ['red', '', 'restrict'] };
          var m = map[p.decision];
          // A missing reason is not shown as an error before the person has reached the reason fields (same check, calmer screen).
          var shown = p.decision === 'blocked' && !touched ? p.reasons.filter(function (x) { return !/^(Choose a reason|Write the reason)/.test(x); }) : p.reasons;
          var kids = p.decision === 'blocked' && !shown.length
            ? [h('div', { class: 'result' }, [I('info', 20), h('span', {}, 'Choose a reason and write a few words to see the result.')])]
            : [h('div', { class: 'result ' + m[0] }, [I(m[2], 20), h('span', {}, p.decision === 'blocked' ? shown.join(' ') : m[1] + (p.type ? ' · ' + p.type : ''))])];
          if (p.decision !== 'blocked' && p.decision !== 'auto' && p.decision !== 'recorded') kids.push(h('p', { class: 'muted', style: 'margin-top:6px' }, p.reasons.join(' ')));
          (p.warnings || []).forEach(function (w) {
            var box = h('div', { class: /^This is request number/.test(w) ? 'warn red' : 'warn' }, w);
            if (/extreme emergency/.test(w)) box.appendChild(button(f.extremeEmergency ? 'Marked as extreme emergency' : 'Mark as extreme emergency', 'small', function () { f.extremeEmergency = !f.extremeEmergency; preview(true); }));
            kids.push(box);
          });
          if (p.quota) kids.push(h('div', { style: 'margin-top:10px' }, [h('div', { class: 'row' }, [h('span', { class: 'muted' }, 'Leaves this month after this'), h('strong', { class: 'num' }, p.quota.total + ' of 5')]),
            h('div', { class: 'bar' + (p.quota.total > 5 ? ' over' : '') }, h('span', { style: 'width:' + Math.min(100, p.quota.total / 5 * 100) + '%' }))]));
          result.replaceChildren.apply(result, kids);
          send.disabled = p.decision === 'blocked';
    }
    function drawSeg(now) {
      seg.replaceChildren(h('button', { class: f.kind === 'full' ? 'on' : '', type: 'button', onclick: function () { f.kind = 'full'; drawSeg(true); } }, 'Full day(s)'),
        h('button', { class: f.kind === 'half' ? 'on' : '', type: 'button', onclick: function () { f.kind = 'half'; drawSeg(true); } }, 'Half day'));
      toWrap.hidden = f.kind === 'half'; halfWrap.hidden = f.kind !== 'half'; if (typeof dayLabel !== 'undefined' && dayLabel) dayLabel.textContent = f.kind === 'half' ? 'Date' : 'First day'; preview(now === true);
    }
    // Speed (20 Dec 2026): a picked date, reason or Full / Half is one finished choice: the result is asked at once.
    // Only typing in the text box still waits 350 ms for a pause (fewer server questions while typing).
    from.addEventListener('change', function () { if (to.value < from.value) to.value = from.value; preview(true); });
    [to, half].forEach(function (el) { el.addEventListener('change', function () { preview(true); }); });
    reason.addEventListener('change', function () { touched = true; preview(true); });
    text.addEventListener('input', function () { preview(); });
    text.addEventListener('blur', function () { touched = true; preview(true, true); });
    var title = h('h1', {}, 'Apply for leave'), editBar = h('div', {}), dayLabel = null;
    dayLabel = h('label', {}, 'First day');
    withIcon(send, 'home-early', 18);
    show([title, h('p', { class: 'sub' }, 'Exact dates only. You will see the result before you send.'),
      restr,
      h('div', { class: 'card' }, [editBar, seg, h('div', { class: 'grid2' }, [h('div', {}, [dayLabel, from]), toWrap, halfWrap]), h('label', {}, 'Reason'), reason, h('div', { style: 'height:8px' }), text, result, h('div', { class: 'btns' }, send)]),
      mine]);
    drawSeg(true);
    api('myRestrictions').then(function (list) {
      if (list.length) restr.replaceChildren(h('div', { class: 'card', style: 'border-color:#f6d9a8;background:#fffaf1' }, [h('h2', {}, [I('restrict', 18), 'Restricted dates']), h('ul', { class: 'list' }, list.map(function (r) {
        return h('li', {}, [h('strong', {}, niceDate(r.from) + (r.to !== r.from ? ' – ' + niceDate(r.to) : '')), ' · ' + r.note, h('div', { class: 'faint' }, r.fromTime ? 'Nobody may be away ' + r.fromTime + '\u2013' + r.toTime : r.rule === 'no-leave' ? 'No leave' : 'Leave counts as 1 violation')]);
      }))]));
    }).catch(function () {});
    function loadMine() { return api('myLeaves').then(function (list) {
      if (!list.length) { mine.replaceChildren(); return; }
      mine.replaceChildren(h('div', { class: 'section-title' }, 'My requests'), h('div', { class: 'card' }, [h('ul', { class: 'list' }, list.slice().reverse().slice(0, 20).map(function (r) {
        var li = h('li', {}, [h('div', { class: 'row' }, [h('strong', {}, niceDates(r.dates) + (r.kind === 'half' ? ' · half day ' + r.halfStart : '')), statusChip(r.status, r.waitingFor)]),
          h('div', { class: 'muted' }, r.type + (r.decisionReason ? ' · ' + r.decisionReason : '') + (r.enteredBy ? ' · entered by ' + r.enteredBy : ''))]);
        if (r.status === 'Approved' || /^(Pending|Special)/.test(r.status)) {
          li.appendChild(h('div', { class: 'btns' }, [button('Edit', 'tiny', function () {
            editId = r.id; f.kind = r.kind; f.extremeEmergency = !!r.extremeEmergency; /* bug fix 22 Dec 2026: the request's own mark (older server: false) */ from.value = r.dates[0]; to.value = r.dates[r.dates.length - 1]; half.value = r.halfStart || state.me.dutyStart;
            reason.value = r.reasonCode; text.value = r.reasonText; send.textContent = 'Save changes'; drawSeg(true); window.scrollTo(0, 0);
            title.textContent = 'Change your request';
            editBar.replaceChildren(h('div', { class: 'warn', style: 'margin:0 0 12px' }, ['You are changing the request for ' + niceDates(r.dates) + '. Saving sends it for a decision again. ', button('Stop editing', 'small', function () { VIEWS.apply(); })]));
          }), confirmButton('Cancel this request', 'tiny danger', 'Tap again to cancel ' + niceDates(r.dates), function () {
            // Bug fix (19 Dec 2026): cancelling one of "My requests" drew the whole screen again, so the dates and reason
            // being typed above were lost. Now only the list and the result are read again (the cancel can change the
            // month's count). Cancelling the request that is being changed still starts the screen afresh.
            var was = editId, btn = tapped;
            return run(api('cancelLeave', { id: r.id }), 'Cancelled.').then(function () {
              if (was === r.id || !document.body.contains(mine)) return VIEWS.apply();
              var li = btn && btn.closest && btn.closest('li'); if (li) { li.classList.add('settled'); li.setAttribute('inert', ''); }
              preview(true); return loadMine();
            });
          })]));
        }
        return li;
      }))]));
    }); }
    loadMine().catch(function () {});
  };

  // ---------- my month ----------
  var RULE_TEXT = { 'not-informed-over-30': 'Not informed, more than 30 min', 'not-informed-beyond-passes': 'Not informed, after the 3 passes', 'extra-2-hours-beyond-bank': 'Extra 2 hours beyond the bank',
    'unannounced-leave': 'Unannounced leave', 'emergency-beyond-2': 'Emergency leave beyond 2 in the month', 'leave-in-restricted-period': 'Leave in a restricted period', 'absent-no-request': 'Absent with no request',
    'points:5': 'GJ Points: 5 points this month', 'points:10': 'GJ Points: 10 points this month', 'points:15': 'GJ Points: 15 points this month' };
  function shiftMonth(m, by) { var y = +m.slice(0, 4), mo = +m.slice(5) + by; if (mo < 1) { mo = 12; y -= 1; } if (mo > 12) { mo = 1; y += 1; } return y + '-' + pad(mo); }
  VIEWS.month = function (arg) {
    // arg: nothing (own page, this month) or { personId, month, back } from a report or an approval card.
    arg = typeof arg === 'string' ? { personId: arg } : (arg || {});
    var personId = arg.personId, month = arg.month || todayStr().slice(0, 7), thisMonth = todayStr().slice(0, 7);
    state.reload = function () { VIEWS.month(arg); };
    // Speed: the last copy of this page (kept for 5 minutes on this phone only) is shown at once, and the fresh
    // copy from the server replaces it as soon as it arrives. Nothing is ever decided from the kept copy.
    run(api('myMonth', { month: month, personId: personId })).then(function (m) { draw(m); }).catch(function () {});
    function draw(m) {
      var L = m.leaves, B = m.bank, lad = m.ladder;
      var open = function (mo) { state.gen += 1; show(skeleton()); state.loading = true; twoPass(function () { VIEWS.month({ personId: personId, month: mo, back: arg.back }); }); };
      var cards = [arg.back ? button('‹ Back', 'tiny back', arg.back) : null, h('h1', {}, personId ? m.name : 'My month'),
        h('div', { class: 'month-nav' }, [button('‹ ' + MON[+shiftMonth(month, -1).slice(5) - 1], 'tiny', function () { open(shiftMonth(month, -1)); }),
          h('span', { class: 'm' }, MON[+m.month.slice(5) - 1] + ' ' + m.month.slice(0, 4) + (m.locked ? ' · Locked' : '')),
          month < thisMonth ? button(MON[+shiftMonth(month, 1).slice(5) - 1] + ' ›', 'tiny', function () { open(shiftMonth(month, 1)); }) : h('span', { style: 'width:60px' })])];
      cards.push(h('div', { class: 'rings' }, [
        ring(L.total / L.free, L.total > L.free ? 'var(--red)' : 'var(--blue)', L.total + '/' + L.free, 'Leaves used'),
        ring(B.left / B.minutes, B.beyond ? 'var(--red)' : B.left <= 30 ? 'var(--amber)' : 'var(--green)', B.left + 'm', 'Bank left'),
        ring(Math.min(1, lad.violations / 3), lad.violations ? 'var(--red)' : 'var(--green)', String(lad.violations), lad.violations === 1 ? 'Violation' : 'Violations')]));
      cards.push(acc('apply', 'Leaves', L.total + ' of ' + L.free + ' used · ' + L.left + ' left', [h('div', { class: 'row' }, [h('span', {}, 'Used'), h('span', { class: 'big' }, L.total + ' / ' + L.free)]),
        h('div', { class: 'bar' + (L.total > L.free ? ' over' : '') }, h('span', { style: 'width:' + Math.min(100, L.total / L.free * 100) + '%' })),
        h('p', { class: 'muted' }, 'Roster Sundays ' + L.rosterSundays + ' · Leaves taken ' + L.taken + ' · Left ' + L.left),
        L.days ? h('p', { style: 'margin-top:10px' }, h('strong', {}, 'Dates')) : null, leaveDaysList(L.days),
        h('p', { class: 'muted' }, 'Emergencies ' + L.emergencies + ' of ' + L.emergenciesAllowed + (L.emergencies >= L.emergenciesAllowed ? ' · the next emergency is a violation' : '')),
        L.undecided && L.undecided.length ? h('p', { class: 'muted' }, 'Counted, not decided yet: ' + L.undecided.map(niceDate).join(', ') + ' (away, and the request is still waiting)') : null], true));
      cards.push(acc('wallet', '2-hour bank', B.left + ' min left · passes ' + B.passesUsed + ' of ' + B.passes + ' used', [h('div', { class: 'row' }, [h('span', {}, 'Left'), h('span', { class: 'big' }, B.left + ' min')]),
        h('div', { class: 'bar' + (B.beyond ? ' over' : '') }, h('span', { style: 'width:' + Math.min(100, B.used / B.minutes * 100) + '%' })),
        h('p', { class: 'muted' }, 'Used ' + B.used + ' of ' + B.minutes + ' min' + (B.beyond ? ' · ' + B.beyond + ' min beyond the bank' : '') + ' · Not-informed passes ' + B.passesUsed + ' of ' + B.passes),
        B.days.length ? h('ul', { class: 'list' }, B.days.map(function (d) {
          var what = d.kind === 'late' ? d.minutes + ' min late' : d.kind === 'early' ? 'left ' + d.minutes + ' min early' : 'out ' + d.minutes + ' min';
          return h('li', {}, [h('div', { class: 'row' }, [h('strong', {}, niceDate(d.date) + ': ' + what), h('span', { class: 'chip ' + (d.informed ? 'green' : 'amber') }, d.informed ? 'informed' : 'not informed')]),
            h('div', { class: 'faint' }, d.counted + ' counted' + (d.notes.length ? ' · ' + d.notes.join(' · ') : ''))]);
        })) : h('p', { class: 'faint' }, 'Nothing used this month.')], B.days.length > 0 && !personId));
      var vbody = [h('div', { class: 'row' }, [h('span', {}, 'This month'), h('span', { class: 'big' }, String(lad.violations))]),
        h('p', { class: 'muted' }, lad.violations === 0 ? 'None. 1st violation is a record only.' : lad.notice ? 'Notice stage. Varun decides.' : lad.bonusLost ? 'Rs ' + lad.bonusAmount + ' discipline bonus and target allowance would be lost. 1 more = notice.' : 'Record only. 1 more violation = discipline bonus and target allowance would be lost.'),
        m.last3 ? h('p', { class: 'muted' }, 'Last 3 months: ' + m.last3.map(function (x) { return MON[+x.month.slice(5) - 1] + ' ' + x.violations; }).join(' · ')) : null,
        m.violations.length ? h('ul', { class: 'list' }, m.violations.map(function (v) {
          var li = h('li', {}, h('strong', {}, niceDate(v.date) + ': ' + (v.label || RULE_TEXT[v.rule] || v.rule.replace('manual:', 'Recorded by Aakash: '))));
          if (v.note) li.appendChild(h('div', { class: 'muted' }, 'Note: ' + v.note));
          if (v.disputeState) li.appendChild(h('div', { class: 'muted' }, 'Dispute: ' + v.disputeState));
          else if (!personId && nowMs() - v.createdAt < 86400000) {
            var why = h('input', { placeholder: 'Why do you dispute it?', maxlength: 200, style: 'margin-top:8px' });
            li.appendChild(why);
            li.appendChild(h('div', { class: 'btns' }, button('Dispute (within 24 hours)', 'small', function () { return run(api('disputeViolation', { id: v.id, text: why.value }), 'Sent to Varun.').then(function () { VIEWS.month(arg); }); })));
          }
          return li;
        })) : null];
      cards.push(acc('violation', 'Violations', lad.violations === 0 ? 'None this month' : lad.violations + ' this month', vbody, lad.violations > 0));
      if (m.wouldBeDeducted) cards.push(h('div', { class: 'card est' }, [h('h2', {}, [I('info', 18), m.onPayroll ? 'Would be deducted' : 'If you were on payroll']),
        h('div', { class: 'row' }, [h('span', {}, 'Estimate'), h('span', { class: 'big' }, 'Rs ' + m.wouldBeDeducted.total)]),
        h('ul', { class: 'list' }, m.wouldBeDeducted.lines.map(function (l) { return h('li', {}, l); })), h('small', {}, m.wouldBeDeducted.label)]));
      show(cards);
    }
  };
  // A small progress ring (CSS, no library).
  function ring(frac, color, value, label) {
    frac = Math.max(0, Math.min(1, isFinite(frac) ? frac : 0));
    // A CSS ring (conic gradient): no SVG to build, cheapest to draw.
    return h('div', { class: 'ring' }, [h('div', { class: 'rc', style: 'background:conic-gradient(' + color + ' ' + Math.round(frac * 360) + 'deg,#edf1f7 0)' }, h('span', {}, String(value))), h('div', { class: 'k' }, label)]);
  }
  // A section that opens and closes (details/summary: no script needed).
  function acc(icon, title, summary, body, open) {
    return h('details', { class: 'acc', open: open ? true : false }, [h('summary', {}, [h('span', { class: 'icon-tile' }, I(icon, 20)), h('span', { class: 'grow' }, [title, h('span', { class: 's' }, summary)]), I('down', 20, 'chev')]),
      h('div', { class: 'body' }, body)]);
  }

  // ---------- approvals ----------
  VIEWS.approve = function () {
    var wasAuto = !!state.autoCall, seq = state.seq = (state.seq || 0) + 1; state.autoCall = false;
    run(api('approvals')).then(function (a) {
      if (seq !== state.seq) return;
      state.auto = wasAuto ? state.gen + 1 : 0;
      state.badge = a.leaves.length + a.outings.length + a.devices.length + a.absences.length + a.shorts.length + (a.dress || []).length; drawTabs();
      var cards = [h('h1', {}, 'Approvals'), h('p', { class: 'sub' }, state.badge ? state.badge + ' waiting for a decision' : 'Nothing is waiting.')];
      if (!state.badge && !(a.outNow || []).length) cards.push(h('div', { class: 'card' }, h('div', { class: 'empty' }, [I('ok', 34), h('b', {}, 'All clear'), h('div', {}, 'New requests appear here and on the badge below.')])));
      function decide(label, okFn, noFn) {
        var why = h('input', { placeholder: 'Reason (required to reject)', maxlength: 120 });
        return h('div', { style: 'margin-top:12px' }, [why, h('div', { class: 'btns' }, [button(label || 'Approve', 'good', function () { return okFn(why.value).then(redraw(VIEWS.approve)); }),
          noFn ? button('Reject', 'danger', function () { return noFn(why.value).then(redraw(VIEWS.approve)); }) : null])]);
      }
      function head(name, kind, chip) { return h('div', { class: 'req-head' }, [avatar(name), h('div', { class: 'grow' }, [h('strong', { class: 't' }, name), h('div', { class: 's' }, kind)]), chip]); }
      a.leaves.forEach(function (r) {
        var cx = r.context, facts = cx && cx.month ? h('div', { class: 'facts' }, [
          h('div', { class: 'fact' }, [h('b', {}, cx.month.leaves + ' / ' + cx.month.free), 'leaves this month']), h('div', { class: 'fact' }, [h('b', {}, String(cx.month.emergencies)), 'emergencies']),
          h('div', { class: 'fact' }, [h('b', {}, cx.month.bankLeft + ' min'), 'bank left']), h('div', { class: 'fact' }, [h('b', {}, String(cx.month.violations)), 'violations'])]) : null;
        cards.push(h('div', { class: 'card' }, [head(r.name, 'Leave · ' + r.type, statusChip(r.status, r.waitingFor)),
          h('div', { class: 'req-main' }, [h('strong', {}, niceDates(r.dates) + (r.kind === 'half' ? ' · half day ' + r.halfStart : '')), h('div', { class: 'muted' }, r.reasonCode + ': ' + r.reasonText)]),
          r.route === 'special' ? h('p', { class: 'muted' }, 'Aakash: ' + (r.approvals.aakash || 'waiting') + ' · Varun: ' + (r.approvals.varun || 'waiting')) : null,
          cx && cx.tooMany ? h('div', { class: 'warn red' }, 'Request number ' + cx.tooMany + ' from ' + r.name + ' on that day. Too many: check what the issue is.') : null,
          cx && cx.ruleResult.length ? h('div', { class: 'warn' }, 'Why it needs you: ' + cx.ruleResult.join(' ')) : null,
          cx ? h('p', { class: 'muted', style: 'margin-top:8px' }, [I('users', 15), ' Also away: ' + (cx.awayToo.length ? cx.awayToo.map(function (x) { return x.name + ' (' + niceDate(x.date) + ', ' + x.why + ')'; }).join(', ') : 'nobody')]) : null,
          facts,
          cx && cx.month && cx.month.days && cx.month.days.length ? h('p', { class: 'muted', style: 'margin-top:8px' }, 'Leaves this month: ' + leaveDaysLine(cx.month.days)) : null,
          h('div', { class: 'btns' }, button('Open ' + r.name + '’s month', 'tiny', function () { go('month', { personId: r.personId, month: r.dates[0].slice(0, 7), back: function () { go('approve'); } }); })),
          decide('Approve', function (w) { return run(api('decideLeave', { id: r.id, approve: true, reason: w })).then(function (x) { toast(x.status); }); },
            function (w) { return run(api('decideLeave', { id: r.id, approve: false, reason: w }), 'Rejected.'); })]));
      });
      a.shorts.forEach(function (q) {
        cards.push(h('div', { class: 'card' }, [head(q.name, q.kind === 'late' ? 'Coming late' : 'Leaving early', h('span', { class: 'chip amber' }, 'Pending')),
          h('div', { class: 'req-main' }, h('strong', {}, niceDate(q.date) + ' · ' + (q.kind === 'late' ? 'arriving at ' : 'leaving at ') + q.time)),
          decide('Approve', function () { return run(api('decideShort', { id: q.id, approve: true }), 'Approved.'); }, function (w) { return run(api('decideShort', { id: q.id, approve: false, reason: w }), 'Rejected.'); }),
          shortTimeFix(q, 'Approve at a different time')]));
      });
      // Owner 12 Dec 2026: an approved late / early time can be corrected (approved for the wrong time).
      if ((a.shortsAhead || []).length) cards.push(h('h2', { class: 'section-title' }, 'Approved late / early: change a time'));
      (a.shortsAhead || []).forEach(function (q) {
        cards.push(h('div', { class: 'card' }, [head(q.name, q.kind === 'late' ? 'Coming late' : 'Leaving early', h('span', { class: 'chip green' }, 'Approved')),
          h('div', { class: 'req-main' }, h('strong', {}, niceDate(q.date) + ' · ' + (q.kind === 'late' ? 'arriving at ' : 'leaving at ') + q.time)),
          shortTimeFix(q, 'Change the time')]));
      });
      a.outings.forEach(function (o) {
        if (o.status === 'Pending') cards.push(h('div', { class: 'card' }, [head(o.name, 'Going out', h('span', { class: 'chip amber' }, 'Pending')),
          h('div', { class: 'req-main' }, [h('strong', {}, o.reason), ' · about ' + o.expectedMinutes + ' min']),
          decide('Approve', function () { return run(api('decideOuting', { id: o.id, approve: true }), 'Approved.'); }, function (w) { return run(api('decideOuting', { id: o.id, approve: false, reason: w }), 'Rejected.'); })]));
        else {
          var fix = h('input', { type: 'time' });
          cards.push(h('div', { class: 'card' }, [head(o.name, 'Back from going out', h('span', { class: 'chip blue' }, o.minutes + ' min')),
            h('div', { class: 'req-main' }, h('strong', {}, 'Out ' + timeOf(o.approvedAt) + '–' + timeOf(o.backAt))),
            h('details', { class: 'more-info' }, [h('summary', {}, 'Correct the back time (only if wrong)'), fix]),
            h('div', { class: 'btns' }, button('Confirm back', 'good', function () { return run(api('confirmBack', { id: o.id, correctedTime: fix.value || undefined }), 'Confirmed.').then(redraw(VIEWS.approve)); }))]));
        }
      });
      (a.outNow || []).forEach(function (o) {
        var at = h('input', { type: 'time' });
        cards.push(h('div', { class: 'card' }, [head(o.name, 'Is out right now', h('span', { class: 'chip amber' }, 'Since ' + timeOf(o.approvedAt))),
          h('div', { class: 'req-main' }, [h('strong', {}, o.reason), ' · about ' + o.expectedMinutes + ' min']), h('label', {}, 'If the person forgot to tap I’m back: time they returned'), at,
          h('div', { class: 'btns' }, button('Close this outing', '', function () { return run(api('confirmBack', { id: o.id, correctedTime: at.value }), 'Closed.').then(redraw(VIEWS.approve)); }))]));
      });
      (a.dress || []).forEach(function (d) {
        cards.push(h('div', { class: 'card' }, [head(d.name, 'Dress check', h('span', { class: 'chip amber' }, 'Possible issue')),
          h('div', { class: 'req-main' }, niceDate(d.date) + ': ' + d.issues.join(', ') + (d.belt === 'issue' ? ' (hint: belt not seen)' : '')), h('p', { class: 'muted' }, 'The app only flags. Look at the photo and decide.'),
          window.GJPhoto ? window.GJPhoto(d.photoId) : null,
          h('div', { class: 'btns' }, [button('Confirm', 'danger', function () { var next = redraw(VIEWS.approve); return run(api('decideDress', { id: d.id, confirm: true })).then(function (r) { toast(r.result === 'violation' ? 'Violation recorded.' : 'Noted, within grace.'); next(); }); }),
            button('Dismiss', 'good', function () { return run(api('decideDress', { id: d.id, confirm: false }), 'Dismissed.').then(redraw(VIEWS.approve)); })])]));
      });
      a.absences.forEach(function (r) {
        var why = h('input', { placeholder: 'Reason (required to excuse or take back)', maxlength: 120 });
        cards.push(h('div', { class: 'card' }, [head(r.name, 'Absent with no request', h('span', { class: 'chip red' }, 'Absent – unannounced')), h('div', { class: 'req-main' }, h('strong', {}, niceDates(r.dates) + ' · 1 violation recorded')), why,
          h('div', { class: 'btns' }, [button('Humanitarian – excused', '', function () { return run(api('excuseAbsence', { id: r.id, reason: why.value }), 'Excused.').then(redraw(VIEWS.approve)); }),
            button('Keep as absent', '', function () { return run(api('keepAbsent', { id: r.id }), 'Kept as absent.').then(redraw(VIEWS.approve)); }),
            button('Was at work: take back', '', function () { return run(api('cancelLeave', { id: r.id, reason: why.value }), 'Absence taken back. Enter the check-in under More.').then(redraw(VIEWS.approve)); })]),
          h('p', { class: 'faint', style: 'margin-top:8px' }, 'Excused: the violation goes, the day stays a leave day. Taken back: the person was at work (phone or app problem); write the reason above.')]));
      });
      a.devices.forEach(function (d) {
        cards.push(h('div', { class: 'card' }, [head(d.name, 'New phone', h('span', { class: 'chip amber' }, 'Pending')), h('p', { class: 'muted', style: 'margin-top:8px' }, [I('phone', 15), ' ' + d.label]),
          d.ownerRecovery ? h('div', { class: 'warn' }, 'The owner is signing in on a new phone and cannot approve it himself. Approve only after he confirms it to you in person or by a call. His old phone stops working.') : null,
          d.askedAgainAt ? h('div', { class: 'warn' }, 'This sign-in was repeated at ' + timeOf(d.askedAgainAt) + '. The request now belongs to the phone that asked last. Check with ' + d.name + ' before you approve.') : null,
          h('div', { class: 'btns' }, [button('Approve phone', 'good', function () { return run(api('decideDevice', { id: d.id, approve: true }), 'Phone approved.').then(redraw(VIEWS.approve)); }),
            d.ownerRecovery ? null : button('Reject', 'danger', function () { return run(api('decideDevice', { id: d.id, approve: false }), 'Rejected.').then(redraw(VIEWS.approve)); })])]));
      });
      show(cards);
    }).catch(function () {});
  };

  // ---------- more ----------
  VIEWS.more = function () {
    var me = state.me;
    var cards = [h('h1', {}, 'More'), h('div', { class: 'card profile' }, [avatar(me.name, 'lg'), h('div', { class: 'grow' }, [h('div', { class: 't' }, [me.name, me.role !== 'staff' ? h('span', { class: 'chip blue', style: 'margin-left:8px;vertical-align:2px' }, me.role === 'owner' ? 'Owner' : 'Manager') : null]),
      h('div', { class: 's' }, me.group + ' · Duty ' + me.dutyStart + '–' + me.dutyEnd)])])];
    if (window.GJProgress) cards.push(h('div', { class: 'menu-group' }, [h('div', { class: 'section-title' }, 'Progress'),
      h('button', { type: 'button', class: 'menu-item', onclick: function () { window.GJProgress.open('me'); } }, [h('span', { class: 'icon-tile green' }, I('award', 20)), h('span', { class: 'grow' }, ['My progress', h('span', { class: 's' }, 'Level, streak and badges')]), I('right', 18, 'chev')]),
      h('button', { type: 'button', class: 'menu-item', onclick: function () { window.GJProgress.open('team'); } }, [h('span', { class: 'icon-tile violet' }, I('trophy', 20)), h('span', { class: 'grow' }, ['Team progress', h('span', { class: 's' }, 'Everyone’s level and badges')]), I('right', 18, 'chev')])]));
    if (window.GJMenu) cards.push(window.GJMenu());
    if (me.role === 'owner') {
      var sel = h('select', {}, h('option', { value: '' }, 'Choose a person')), out = h('div', {});
      // Speed (17 Dec 2026): the list of names is asked for only when this part is opened, not at every visit of More.
      var asked = false, names = function () {
        if (asked) return; asked = true;
        api('names').then(function (l) { l.forEach(function (p) { sel.appendChild(h('option', { value: p.id }, p.name)); }); }, function (e) { asked = false; toast(e.message, true); });
      };
      cards.push(h('div', { class: 'section-title' }, 'Account'));
      cards.push(h('details', { class: 'acc', ontoggle: names }, [h('summary', {}, [h('span', { class: 'icon-tile' }, I('key', 20)), h('span', { class: 'grow' }, ['Set a PIN', h('span', { class: 's' }, 'Owner only · shown once')]), I('down', 20, 'chev')]),
        h('div', { class: 'body' }, [h('p', { class: 'muted' }, 'A new PIN is made here and shown once. Send it from your own WhatsApp.'), sel,
        h('div', { class: 'btns' }, confirmButton('Create new PIN', 'primary', function () { return sel.value ? 'Tap again: ' + sel.options[sel.selectedIndex].text + '’s old PIN will stop working' : 'Choose a person first'; }, function () {
          if (!sel.value) return Promise.resolve();
          var pin = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
          var name = sel.options[sel.selectedIndex].text;
          return run(api('setPin', { personId: sel.value, pin: pin }), 'PIN set.').then(function () {
            var textMsg = 'GJ Leave & Attendance\nName: ' + name + '\nPIN: ' + pin + '\nOpen: ' + location.origin + location.pathname;
            out.replaceChildren(h('div', { class: 'result green' }, name + ': ' + pin), h('p', { class: 'muted', style: 'margin-top:6px' }, 'Shown once. It is not stored in readable form.'),
              h('div', { class: 'btns' }, h('a', { href: 'https://wa.me/?text=' + encodeURIComponent(textMsg), target: '_blank', rel: 'noopener' }, h('button', { type: 'button' }, 'Open WhatsApp with this message'))));
          });
        })), out])]));
    } else cards.push(h('div', { class: 'section-title' }, 'Account'));
    var so = button('Sign out', 'danger', function () { return signOut().then(viewLogin); });
    withIcon(so, 'logout', 18);
    cards.push(h('div', { class: 'card' }, [h('p', { class: 'muted' }, 'Signing out removes this phone’s sign-in. You will need your PIN again.'), h('div', { class: 'btns' }, so)]));
    show(cards);
  };

  // A screen is drawn only while it is the screen the person is on: an action that finishes after
  // they moved to another tab must not paint over that tab.
  ['home', 'apply', 'month', 'approve'].forEach(function (name) {
    var fn = VIEWS[name];
    VIEWS[name] = function (arg) { if (state.tab !== name || state.sub) return; return fn(arg); };
  });

  // ---------- start ----------
  function start() {
    // Speed: with a kept copy of "me" the app does not wait for it: Today is fetched at the same time (one wait, not two).
    var me0 = kept().v[keyOf('me', {})];
    if (me0 && me0.d && me0.d.id === state.session.personId && Date.now() - me0.at < KEEP_MS) {
      var meP = api('me');
      state.me = me0.d; state.offset = me0.d.serverTime - me0.at;
      loadExtras().then(function () { if (state.me) go('home'); }, function (e) { toast(e.message, true); });
      meP.then(function (me) {
        var same = ['id', 'name', 'role', 'group', 'dutyStart', 'dutyEnd', 'deviceShort'].every(function (k) { return state.me && me[k] === state.me[k]; });
        state.me = me; state.offset = me.serverTime - Date.now(); try { sessionStorage.removeItem('gjleave.reloaded'); } catch (e) { /* fine */ }
        if (!same && state.tab === 'home' && !state.sub) go('home');
      }, function () { /* AUTH: the sign-in screen is shown by api(); no connection: the kept copy stays */ });
      return meP.then(null, function () {});
    }
    sendEarly('today'); sendEarly('notifications');
    var hint = state.session.roleHint || (me0 && me0.d && me0.d.id === state.session.personId ? me0.d.role : '');
    if (hint && hint !== 'staff') { sendEarly('approvals'); sendEarly('board'); }
    return Promise.all([api('me'), loadExtras()]).then(function (r) { var me = r[0]; state.me = me; state.offset = me.serverTime - Date.now(); try { sessionStorage.removeItem('gjleave.reloaded'); } catch (e) { /* fine */ } go('home'); }, function (e) {
      if (e.code === 'AUTH') return;
      tabsEl.hidden = true;
      show([h('h1', {}, 'Could not load'), h('div', { class: 'card' }, [h('p', {}, e.message || 'Check the connection and try again.'), h('div', { class: 'btns' }, [button('Try again', 'primary', function () { return start(); }), button('Sign in with PIN', '', function () { viewLogin(); })])])]);
    });
  }
  window.GJAvatar = avatar;
  window.GJApp = { lastTap: function () { return tapped; }, twoPass: twoPass, skeleton: skeleton, avatar: avatar, I: I, h: h, show: show, toast: toast, api: api, run: run, button: button, confirmButton: confirmButton, whenOf: whenOf, state: state, VIEWS: VIEWS, go: go, drawTabs: drawTabs,
    niceDate: niceDate, niceDates: niceDates, leaveDaysLine: leaveDaysLine, timeOf: timeOf, todayStr: todayStr, addDays: addDays, statusChip: statusChip, MON: MON, RULE_TEXT: RULE_TEXT, position: position, shiftMonth: shiftMonth, whenIdle: whenIdle, redraw: redraw };
  try { if (navigator.serviceWorker && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js'); } catch (e) { /* the app works without it */ }
  function boot() {
    if (state.session.deviceToken) start();
    else {
      viewLogin();
      // While the person types the PIN: never before the sign-in screen is fully shown.
      var pre = function () { (window.requestIdleCallback || setTimeout)(function () { loadExtras().catch(function () { /* tried again at sign-in */ }); }); };
      if (document.readyState === 'complete' || !window.addEventListener) pre(); else window.addEventListener('load', pre);
    }
  }
  if (BROKEN) show([h('h1', {}, 'GJ Leave & Attendance'), h('div', { class: 'card' }, [h('p', {}, 'The app could not load completely. Check your internet connection, close the app and open it again.'), h('p', { class: 'muted' }, 'Nothing was saved. If this stays, tell Varun.')])]);
  else if (DEMO) { var s = document.createElement('script'); s.src = 'mock-server.js'; s.onload = function () { if (window.GJMock && GJMock.seedHistory) GJMock.seedHistory(); boot(); }; document.body.appendChild(s); } else boot();
})();
