/* GJ Leave & Attendance - service worker.
   1. Offline message: when there is no network at all, the phone shows a short page instead of the browser's own
      error page. The page itself (index.html) always comes from the network, so a new release is seen at once.
   2. Phone notifications (owner, 12 Dec 2026): a push carries no text. On a push this worker asks the server for
      the person's newest alerts and shows them. Tapping the notification opens the app.
   3. Speed (16 Dec 2026): the app's own files whose address carries the hash of their content (app.js?v=...) are kept
      on the phone and not asked again. A file is kept only after its content was checked against that hash, so an old
      or half-published copy can never be kept; a new release has new addresses. No personal data is kept here. */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
// ---------- the app's own files (address = hash of the content) ----------
var FILES = 'gj-leave-files';
function hashOf(buf) {
  return crypto.subtle.digest('SHA-256', buf).then(function (d) {
    return Array.prototype.map.call(new Uint8Array(d), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
  });
}
/** Keeps a file only when its content is exactly what its address says; earlier versions of that file go. */
function keepFile(url, res) {
  var v = new URL(url).searchParams.get('v'), path = new URL(url).pathname;
  return res.clone().arrayBuffer().then(hashOf).then(function (hash) {
    if (hash.slice(0, v.length) !== v) return;
    return caches.open(FILES).then(function (c) {
      return c.put(url, res).then(function () { return c.keys(); }).then(function (all) {
        return Promise.all(all.filter(function (r) { return r.url !== url && new URL(r.url).pathname === path; }).map(function (r) { return c.delete(r); }));
      });
    });
  }).catch(function () { /* only a speed-up */ });
}
function isHashedFile(req) {
  if (req.method !== 'GET') return false;
  var u = new URL(req.url);
  return u.origin === self.location.origin && /\.(js|css)$/.test(u.pathname) && /^\?v=[0-9a-f]{10}$/.test(u.search);
}
function hashedFile(e) {
  return caches.open(FILES).then(function (c) { return c.match(e.request.url); }).catch(function () { return null; }).then(function (hit) {
    if (hit) return hit;
    return fetch(e.request).then(function (res) {
      if (res.status === 200 && res.type === 'basic') e.waitUntil(keepFile(e.request.url, res.clone()));
      return res;
    });
  });
}

self.addEventListener('fetch', function (e) {
  if (isHashedFile(e.request)) { e.respondWith(hashedFile(e)); return; }
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(function () {
    return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GJ Leave &amp; Attendance</title>' +
      '<body style="font:17px system-ui,sans-serif;margin:0;padding:32px 20px;background:#f3f5f9;color:#14213d"><h1 style="font-size:22px">No connection</h1>' +
      '<p>GJ Leave &amp; Attendance needs the internet. Check your mobile data or Wi-Fi and open the app again.</p>' +
      '<p>If the app stays down: call Aakash, or message him directly.</p><p><a href="./" style="display:inline-block;padding:14px 18px;border-radius:12px;background:#2563eb;color:#fff;font-weight:700;text-decoration:none">Try again</a></p></body>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }));
});

// ---------- notifications ----------
var BOX = 'gj-push';
function readJson(key) {
  return caches.open(BOX).then(function (c) { return c.match(key); }).then(function (r) { return r ? r.json() : null; }).catch(function () { return null; });
}
function writeJson(key, value) {
  return caches.open(BOX).then(function (c) { return c.put(key, new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })); }).catch(function () {});
}
var ICON = 'icon-192.png', BADGE = 'badge-96.png';
function generic() {
  return self.registration.showNotification('GJ Leave & Attendance', { body: 'You have a new update. Tap to open the app.', icon: ICON, badge: BADGE, tag: 'gj-leave', renotify: true });
}
function showLatest() {
  return readJson('/session').then(function (s) {
    if (!s || !s.api || !s.personId || !s.deviceToken) return generic();
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, t = setTimeout(function () { if (ctl) ctl.abort(); }, 20000);
    return fetch(s.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: ctl ? ctl.signal : undefined,
      body: JSON.stringify({ action: 'notifications', args: {}, clientVersion: s.v || 1, personId: s.personId, deviceToken: s.deviceToken }) })
      .then(function (r) { clearTimeout(t); return r.json(); })
      .then(function (res) {
        if (!res || !res.ok || !Array.isArray(res.data)) return generic();
        return readJson('/last').then(function (last) {
          var seen = last && last.at || 0;
          var fresh = res.data.filter(function (n) { return !n.readAt && Number(n.createdAt) > seen; }).sort(function (a, b) { return b.createdAt - a.createdAt; });
          if (!fresh.length) return generic();
          var n = fresh[0], more = fresh.length - 1;
          var body = String(n.body || '').slice(0, 180) + (more ? (n.body ? '\n' : '') + '+ ' + more + ' more update' + (more > 1 ? 's' : '') + ' in the app' : '');
          return writeJson('/last', { at: Number(n.createdAt) }).then(function () {
            return self.registration.showNotification(n.title || 'GJ Leave & Attendance', { body: body, icon: ICON, badge: BADGE, tag: 'gj-leave', renotify: true, timestamp: Number(n.createdAt) || Date.now(), data: { at: n.createdAt } });
          });
        });
      })
      .catch(function () { clearTimeout(t); return generic(); });
  });
}
self.addEventListener('push', function (e) { e.waitUntil(showLatest()); });
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var scope = self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if (list[i].url.indexOf(scope) === 0 && list[i].focus) { try { list[i].navigate && list[i].postMessage({ gj: 'refresh' }); } catch (x) { /* fine */ } return list[i].focus(); }
    return self.clients.openWindow(scope);
  }));
});
// The page tells the worker who is signed in (or that nobody is any more).
self.addEventListener('message', function (e) {
  var m = e.data || {};
  if (m.gj === 'session') e.waitUntil(m.session ? writeJson('/session', m.session) : caches.open(BOX).then(function (c) { return Promise.all([c.delete('/session'), c.delete('/last')]); }));
});
