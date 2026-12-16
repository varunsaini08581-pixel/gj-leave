/* GJ Leave & Attendance - phone notifications (owner, 12 Dec 2026).
   Every time the app is opened and notifications are not on yet, a short window asks to turn them on and says
   exactly what will come (only the person's own alerts, how many on average, nothing at night, no spam).
   Once they are on, the window never comes back.
   Owner 17 Dec 2026: notifications are REQUIRED. The window has no "Not now": the app cannot be used until they are
   on. Only a browser that cannot show notifications at all (not fixable by the person) may go on, with a warning. */
(function () {
  'use strict';
  var A = window.GJApp; if (!A) return;
  var h = A.h, api = A.api, state = A.state, I = A.I || function () { return null; };
  var DEMO = /[?&]demo=1/.test(location.search), CFG = window.GJ_CONFIG || {};
  var askedThisOpen = false, busy = false;
  var CHECKED = 'gjleave.push.checked';

  function supported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function ios() { return /iPhone|iPad|iPod/.test(navigator.userAgent || ''); }
  function standalone() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
  function keyBytes(b64) {
    var s = b64.replace(/-/g, '+').replace(/_/g, '/'); s += '===='.slice(0, (4 - s.length % 4) % 4);
    var raw = atob(s), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function sameKey(sub, keyB64) {
    try { var k = sub.options && sub.options.applicationServerKey; if (!k) return true; var a = new Uint8Array(k), b = keyBytes(keyB64); if (a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; } catch (e) { return true; }
  }
  function swReady() {
    return Promise.race([navigator.serviceWorker.ready, new Promise(function (ok, no) { setTimeout(function () { no(new Error('The app could not start its notification helper. Close the app and open it again.')); }, 8000); })]);
  }
  /** The service worker needs to know who is signed in, to fetch the alert text when a push comes. */
  function tellWorker() {
    if (!window.caches || !state.session || !state.session.deviceToken || DEMO) return Promise.resolve();
    var s = { api: CFG.API_URL, personId: state.session.personId, deviceToken: state.session.deviceToken, v: 1 };
    return caches.open('gj-push').then(function (c) { return c.put('/session', new Response(JSON.stringify(s), { headers: { 'Content-Type': 'application/json' } })); }).catch(function () {});
  }
  function forgetWorker() { if (window.caches) caches.open('gj-push').then(function (c) { c.delete('/session'); c.delete('/last'); }).catch(function () {}); }

  function subscribe() {
    return swReady().then(function (reg) {
      return api('pushKey').then(function (k) {
        return reg.pushManager.getSubscription().then(function (old) {
          if (old && !sameKey(old, k.publicKey)) return old.unsubscribe().then(function () { return null; });
          return old;
        }).then(function (old) {
          return old || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.publicKey) });
        }).then(function (sub) {
          var label = (/Android/.test(navigator.userAgent) ? 'Android' : ios() ? 'iPhone' : 'Browser');
          return api('pushSubscribe', { endpoint: sub.endpoint, label: label }).then(function () { return { reg: reg, sub: sub }; });
        });
      });
    }).then(function (x) {
      try { localStorage.setItem(CHECKED, JSON.stringify({ who: state.me.id, day: A.todayStr() })); } catch (e) { /* fine */ }
      return tellWorker().then(function () { return x; });
    });
  }

  // ---------- the window ----------
  function lines(role) {
    if (role === 'manager') return {
      lead: 'Know at once when something is waiting for you, without opening the app.',
      items: ['A leave, late / early, going-out or new-phone request that waits for your decision', 'A reminder when a request is still waiting', 'A missing check-out, or a check-out away from the shop'],
      promise: 'Only what needs you: on average 3 to 5 a day, never more than 15. Violations stay in the app.'
    };
    if (role === 'owner') return {
      lead: 'Know at once when something needs you, without opening the app.',
      items: ['A leave or a new phone that needs your approval', 'The daily summary in the evening', 'A check-out away from the shop'],
      promise: 'On average 2 to 3 a day, never more than 15. Violations and absences stay in the app and in the summary.'
    };
    return {
      lead: 'Know the moment something about you changes, without opening the app.',
      items: ['Your leave, late / early or going-out request is approved or rejected', 'A reminder the evening before your leave', 'A warning before your 2-hour bank or passes run out, and any violation recorded for you'],
      promise: 'On average about 1 a day, and on most days none. Never more than 6 in a day.'
    };
  }
  function close(box) { if (box && box.parentNode) box.parentNode.removeChild(box); document.documentElement.classList.remove('gj-modal-open'); }
  function sheet(content) {
    var box = h('div', { class: 'gj-modal', role: 'dialog', 'aria-modal': 'true' }, h('div', { class: 'gj-sheet' }, content));
    document.body.appendChild(box); document.documentElement.classList.add('gj-modal-open');
    return box;
  }
  function ask() {
    var role = state.me && state.me.role, t = lines(role), box, perm = window.Notification ? Notification.permission : 'default';
    var promise = h('div', { class: 'gj-promise' }, [I('shield', 18), h('div', {}, [h('b', {}, 'No spam. Ever.'), h('span', {}, ' ' + t.promise + ' Nothing between 10 PM and 8 AM, nothing about other people, no ads.')])]);
    var must = h('p', { class: 'gj-must' }, 'Notifications are required to use GJ Leave. The app opens once they are on.');
    if (!supported()) {
      if (ios() && !standalone()) {
        box = sheet([h('div', { class: 'gj-bell off' }, I('bell', 28)), h('h2', {}, 'Add GJ Leave to your Home Screen'), must,
          h('p', {}, 'On iPhone, notifications work only when the app is on your Home Screen:'), h('ol', {}, [h('li', {}, 'Tap the Share button (the square with an arrow) in Safari.'), h('li', {}, 'Tap “Add to Home Screen”, then “Add”.'), h('li', {}, 'Open GJ Leave from the new icon and sign in.')]), promise]);
        return;
      }
      // A browser with no notifications at all: the person cannot fix it here, so the app is not locked.
      box = sheet([h('div', { class: 'gj-bell off' }, I('bell', 28)), h('h2', {}, 'This browser cannot show notifications'), h('p', {}, 'Open GJ Leave in Google Chrome. Notifications are required for everyone.'),
        h('div', { class: 'btns' }, A.button('Continue for now', 'ghost', function () { close(box); }))]);
      return;
    }
    if (perm === 'denied') {
      var check = A.button('I have allowed it', 'primary', function () {
        if (Notification.permission !== 'granted') { A.toast('Notifications are still blocked. Follow the steps above.', true); return; }
        return subscribe().then(function () { close(box); done(); }, function (e) { A.toast(e.message, true); });
      });
      box = sheet([h('div', { class: 'gj-bell off' }, I('bell', 28)), h('h2', {}, 'Notifications are blocked'), must, h('p', { class: 'muted' }, 'They were turned off for this app on this phone. To turn them on:'),
        h('ol', {}, standalone()
          ? [h('li', {}, 'Press and hold the GJ Leave icon on your home screen.'), h('li', {}, 'Tap “App info” › “Notifications”.'), h('li', {}, 'Turn on “Allow notifications”, then come back here.')]
          : [h('li', {}, 'Tap the icon left of the web address (a lock or two sliders).'), h('li', {}, 'Tap “Permissions” or “Site settings” › “Notifications”.'), h('li', {}, 'Choose “Allow”, then come back here.')]),
        promise, h('div', { class: 'btns' }, check)]);
      return;
    }
    var on = A.button('Turn on notifications', 'primary', function () {
      return Notification.requestPermission().then(function (p) {
        if (p !== 'granted') { close(box); ask(); return; } // required: the window comes back
        return subscribe().then(function (x) { close(box); done(x); }, function (e) { A.toast(e.message || 'Could not turn on notifications. Please try again.', true); });
      });
    });
    on.insertBefore(I('bell', 18), on.firstChild);
    box = sheet([h('div', { class: 'gj-bell' }, I('bell', 28)), h('h2', {}, 'Turn on notifications'), must, h('p', { class: 'muted' }, t.lead),
      h('div', { class: 'gj-list-title' }, role === 'staff' ? 'You will hear only about you:' : 'You will hear about:'),
      h('ul', { class: 'gj-ticks' }, t.items.map(function (x) { return h('li', {}, [I('ok', 18), h('span', {}, x)]); })),
      promise, h('div', { class: 'btns stack' }, on)]);
  }
  function done(x) {
    A.toast('Notifications are on.');
    var reg = x && x.reg;
    if (reg && reg.showNotification) reg.showNotification('Notifications are on', { body: 'GJ Leave will tell you here when something needs you.', icon: 'icon-192.png', badge: 'badge-96.png', tag: 'gj-leave-on' }).catch(function () {});
  }

  /** Called once the first fresh Today screen of an app opening is shown. */
  function check() {
    if (askedThisOpen || busy || !state.me) return;
    askedThisOpen = true;
    // Automated test browsers never see the window (it would cover every screen they test), unless a test asks for it.
    var force = false; try { force = !!localStorage.getItem('gjleave.push.forceAsk'); } catch (e) { /* fine */ }
    if (navigator.webdriver && !force) return;
    if (!supported() || Notification.permission !== 'granted') { setTimeout(ask, 300); return; }
    // Allowed already: make sure this phone is still registered on the server (once a day), silently.
    var c = null; try { c = JSON.parse(localStorage.getItem(CHECKED)); } catch (e) { c = null; }
    tellWorker();
    if (c && c.who === state.me.id && c.day === A.todayStr()) return;
    busy = true;
    swReady().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return subscribe();
      return api('pushStatus', { endpoint: sub.endpoint }).then(function (s) {
        if (s && s.available === false) return; // the server has no notifications yet
        if (!s || !s.on) return subscribe();
        try { localStorage.setItem(CHECKED, JSON.stringify({ who: state.me.id, day: A.todayStr() })); } catch (e) { /* fine */ }
      });
    }).catch(function () { /* tried again at the next opening */ }).then(function () { busy = false; });
  }
  /** After a change is saved, the server is asked (in the background) to send the pushes it caused. */
  var flushTimer = null;
  function afterWrite() {
    if (DEMO) return;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(function () { api('pushFlush').catch(function () {}); }, 400);
  }
  function signedOut() {
    try { localStorage.removeItem(CHECKED); } catch (e) { /* fine */ }
    forgetWorker();
    if (!supported()) return;
    navigator.serviceWorker.getRegistration().then(function (reg) { return reg && reg.pushManager.getSubscription(); })
      .then(function (sub) { if (sub) return sub.unsubscribe(); }).catch(function () {});
  }
  window.GJPushUI = { check: check, afterWrite: afterWrite, signedOut: signedOut, ask: ask };
})();
