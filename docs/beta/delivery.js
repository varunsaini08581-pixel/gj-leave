/* GJ Leave & Attendance - delivery days (owner, 17 Dec 2026).
 * Staff allowed by Aakash / Varun (first: Harsh) say in the morning "I am on delivery today", choose the state and the
 * district / town (or Other), allow the location, and then check in and out from anywhere. While the app is open the
 * phone sends its location every few minutes. Aakash and Varun see the day as a timeline (stays, moves, and times
 * with no location, when the app may have been closed) on a map. Kept simple on purpose (owner 17 Dec 2026, 01:08).
 */
(function () {
  'use strict';
  var A = window.GJApp, h = A.h, api = A.api, run = A.run, button = A.button, show = A.show, toast = A.toast, V = A.VIEWS, state = A.state;
  function I(n, s, c) { return window.GJIcon ? window.GJIcon(n, s, c) : null; }
  var DEMO = /[?&]demo=1\b/.test(location.search);
  var SEND_EVERY_MS = 3 * 60000, MOVE_M = 150, QKEY = 'gjleave.dq';

  function distance(a, b) {
    var R = 6371000, t = Math.PI / 180, dLat = (b.lat - a.lat) * t, dLng = (b.lng - a.lng) * t;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(2 * R * Math.asin(Math.sqrt(x)));
  }
  function nowMs() { return Date.now() + (state.offset || 0); }
  function hhmm(ms) { return A.timeOf(ms); }
  function dur(m) { m = Math.round(m); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60 ? (m % 60) + ' min' : ''); }
  function back(to) { return button('‹ Back', 'tiny back', function () { A.go(to || 'more'); }); }
  var fieldNo = 0;
  function field(label, el) { var id = el.id || ('d' + (++fieldNo)); try { el.id = id; } catch (e) { /* fine */ } return h('div', {}, [h('label', { for: id }, label), el]); }

  /** One reading from the phone, or a clear reason why not. */
  function locate() {
    return new Promise(function (ok, no) {
      if (!navigator.geolocation) { var e0 = new Error('This phone or browser cannot give a location.'); e0.code = 'LOCATION'; return no(e0); }
      navigator.geolocation.getCurrentPosition(function (p) { ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), clientAt: nowMs() }); },
        function (err) {
          var e = new Error(err && err.code === 1 ? 'Location permission is not given to this app.' : 'The phone could not find its location. Turn on Location (GPS) and try again.');
          e.code = 'LOCATION'; e.denied = err && err.code === 1; no(e);
        }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
    });
  }

  // ---------- India: state -> district / town (52 KB, loaded only on this screen) ----------
  var placesP = null;
  function places() {
    if (!placesP) placesP = fetch('india-places.json?v=1').then(function (r) { if (!r.ok) throw new Error('x'); return r.json(); }).catch(function (e) { placesP = null; throw e; });
    return placesP;
  }

  /** The red box: what happens without location. Shown before and when the location is refused. */
  function locationRules(denied) {
    return h('div', { class: 'warn', style: 'border-left:4px solid #c62828' }, [
      h('strong', {}, denied ? 'Location is not allowed. You cannot check in today.' : 'Location must stay ON the whole day.'),
      h('ul', { class: 'list', style: 'margin:6px 0 0' }, [
        h('li', {}, 'Without location the app does not let you check in on a day outside the shop.'),
        h('li', {}, 'No check-in = the day counts as leave without notice, and you are marked absent.'),
        h('li', {}, 'Keep this app open while you travel. Aakash and Varun see where you went, and any time with no location.'),
        h('li', {}, 'Every place and time is saved by the server and cannot be changed or deleted.')]),
      denied ? h('p', { style: 'margin:8px 0 0' }, 'To allow it: phone Settings › Apps › Chrome (or this app) › Permissions › Location › Allow. Also turn on Location in the quick settings. Then come back and tap the button again.') : null]);
  }

  // ---------- "I am on delivery today" ----------
  // Owner 21 Dec 2026: Raunak goes out to buy laptops (Suman Computers, Nehru Place, anywhere in Delhi or elsewhere).
  var STOCK_PLACES = ['Suman Computers', 'Nehru Place, Delhi', 'Delhi (another market)'];
  V.deliverystart = function () {
    var canStock = (state.me && state.me.serverVersion || 0) >= 15;
    var kind = 'delivery';
    var kindBtns = h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' });
    var stockPlace = '', stockOther = h('input', { type: 'text', maxlength: 120, placeholder: 'Shop name and area / city' });
    var stockList = h('div', {});
    var stockOtherBox = h('div', { hidden: true }, field('Other: write the place', stockOther));
    function drawStock() {
      stockList.replaceChildren.apply(stockList, STOCK_PLACES.concat(['Other']).map(function (n) {
        return h('div', { style: 'margin:6px 0' }, button((stockPlace === n ? '● ' : '○ ') + (n === 'Other' ? 'Somewhere else (write it)' : n), stockPlace === n ? 'primary' : 'outline', function () { stockPlace = n; stockOtherBox.hidden = n !== 'Other'; drawStock(); }));
      }));
    }
    drawStock();
    var stockCard = h('div', { class: 'card', hidden: true }, [h('h2', {}, [I('pin', 18), 'Where are you going to buy laptops?']), stockList, stockOtherBox]);
    var stSel = h('select', {}, [h('option', { value: '' }, 'Loading states…')]);
    var placeSel = h('select', { disabled: true }, [h('option', { value: '' }, 'Choose the state first')]);
    var find = h('input', { type: 'search', placeholder: 'Type to find (district or town)', autocomplete: 'off' });
    var other = h('input', { type: 'text', maxlength: 120, placeholder: 'Village / area, and the nearest town' });
    var otherBox = h('div', { hidden: true }, field('Other: write the place', other));
    var errBox = h('div', {});
    var data = null;
    function fillPlaces() {
      var s = data && data[stSel.value], q = find.value.trim().toLowerCase();
      placeSel.replaceChildren();
      if (!s) { placeSel.disabled = true; placeSel.appendChild(h('option', { value: '' }, 'Choose the state first')); return; }
      placeSel.disabled = false;
      placeSel.appendChild(h('option', { value: '' }, 'Choose the district or town'));
      var add = function (label, list) {
        var hit = list.filter(function (x) { return !q || x.toLowerCase().indexOf(q) !== -1; });
        if (!hit.length) return;
        placeSel.appendChild(h('optgroup', { label: label }, hit.map(function (x) { return h('option', { value: x }, x); })));
      };
      add('Districts', s.districts); add('Towns and cities', s.towns);
      placeSel.appendChild(h('option', { value: 'Other' }, 'Other (village or a place not in the list)'));
    }
    stSel.addEventListener('change', function () { find.value = ''; fillPlaces(); otherBox.hidden = true; });
    find.addEventListener('input', function () { fillPlaces(); otherBox.hidden = true; });
    placeSel.addEventListener('change', function () { otherBox.hidden = placeSel.value !== 'Other'; });
    places().then(function (d) {
      data = d; stSel.replaceChildren(h('option', { value: '' }, 'Choose the state'));
      Object.keys(d).forEach(function (n) { stSel.appendChild(h('option', { value: n }, n)); });
      if (d.Haryana) { stSel.value = 'Haryana'; fillPlaces(); }
    }).catch(function () { stSel.replaceChildren(h('option', { value: '' }, 'The list could not load. Check the internet.')); });
    var deliveryCard, title = h('h1', {}, 'On delivery today');
    var go = button('Allow location and start the day', 'primary xl', function () {
      errBox.replaceChildren();
      if (kind === 'stock') {
        if (!stockPlace) { toast('Choose where you are going.', true); return; }
        if (stockPlace === 'Other' && !stockOther.value.trim()) { toast('Write the place under Other.', true); return; }
        return locate().then(function (pos) {
          return run(api('deliveryStart', { kind: 'stock', state: '', place: stockPlace, placeOther: stockPlace === 'Other' ? stockOther.value : '',
            lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy, clientAt: pos.clientAt }), 'Laptop-buying trip started. Now check in.').then(function () { A.go('home'); });
        }, function (e) {
          errBox.replaceChildren(locationRules(true), h('p', { class: 'muted' }, e.message));
          errBox.scrollIntoView && errBox.scrollIntoView({ behavior: 'smooth' });
        });
      }
      if (!stSel.value) { toast('Choose the state.', true); return; }
      if (!placeSel.value) { toast('Choose the district or town, or Other.', true); return; }
      if (placeSel.value === 'Other' && !other.value.trim()) { toast('Write the place under Other.', true); return; }
      return locate().then(function (pos) {
        return run(api('deliveryStart', { state: stSel.value, place: placeSel.value, placeOther: placeSel.value === 'Other' ? other.value : '', // (a text written before another place was chosen is not sent)
          lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy, clientAt: pos.clientAt }), 'Delivery day started. Now check in.').then(function () { A.go('home'); });
      }, function (e) {
        errBox.replaceChildren(locationRules(true), h('p', { class: 'muted' }, e.message));
        errBox.scrollIntoView && errBox.scrollIntoView({ behavior: 'smooth' });
      });
    });
    deliveryCard = h('div', { class: 'card' }, [h('h2', {}, [I('pin', 18), 'Where are you going?']), field('State', stSel), field('Find', find), field('District or town', placeSel), otherBox]);
    function setKind(k) {
      kind = k; deliveryCard.hidden = k === 'stock'; stockCard.hidden = k !== 'stock';
      title.textContent = k === 'stock' ? 'Buying laptops today' : 'On delivery today';
      kindBtns.replaceChildren(button('Delivery', k === 'delivery' ? 'primary' : 'outline', function () { setKind('delivery'); }),
        button('Buying laptops', k === 'stock' ? 'primary' : 'outline', function () { setKind('stock'); }));
    }
    setKind('delivery');
    show([back('home'), title, h('p', { class: 'sub' }, 'Check-in and check-out work from anywhere, at any time. Late and early do not count today; time short of your duty hours is cut, and extra time is not overtime.'),
      canStock ? h('div', { class: 'card' }, [h('h2', {}, 'Why are you going out today?'), kindBtns]) : null,
      locationRules(false), deliveryCard, stockCard,
      errBox, h('div', { class: 'btns' }, go)]);
    state.loading = false;
  };

  // ---------- the tracker (while the app is open) ----------
  var T = { on: false, watch: null, timer: null, last: null, lastSentAt: 0, status: null, error: '', wake: null };
  // The points belong to one person: on a phone where somebody else signs in they are never sent in that person's name.
  function me() { return (state.session && state.session.personId) || ''; }
  function queue() { try { var v = JSON.parse(localStorage.getItem(QKEY) || '[]'); return Array.isArray(v) ? v : v && v.who === me() && Array.isArray(v.q) ? v.q : []; } catch (e) { return []; } }
  function setQueue(q) { try { localStorage.setItem(QKEY, JSON.stringify({ who: me(), q: q.slice(-300) })); } catch (e) { /* full: points are lost, gaps will show */ } }
  function paint() {
    if (!T.status) return;
    var q = queue();
    T.status.replaceChildren(T.error
      ? h('div', { class: 'dlv-box off' }, [h('div', { class: 'dlv-t' }, 'Location is OFF'), h('div', { class: 'dlv-s' }, T.error + ' Turn it on now. The time without location shows in your timeline.')])
      : h('div', { class: 'dlv-box' }, [h('div', { class: 'dlv-t' }, [I('pin', 16), ' Location is on']), h('div', { class: 'dlv-s' }, (T.lastSentAt ? 'Last saved ' + hhmm(T.lastSentAt) + '. ' : 'Starting… ') + (q.length ? q.length + ' waiting to send (no internet). ' : '') + 'Keep this app open.')]));
  }
  function push(pos) {
    var q = queue(), lastQ = q[q.length - 1] || T.last;
    if (lastQ && pos.clientAt - lastQ.clientAt < SEND_EVERY_MS - 15000 && distance(lastQ, pos) < MOVE_M) return;
    q.push({ lat: Math.round(pos.lat * 1e6) / 1e6, lng: Math.round(pos.lng * 1e6) / 1e6, accuracy: pos.accuracy, clientAt: pos.clientAt });
    setQueue(q); T.last = pos;
  }
  var sending = false, listening = false;
  function flush() {
    var q = queue();
    if (sending || !q.length || !state.session || !state.session.deviceToken) return Promise.resolve();
    // Bug fix (18 Dec 2026): while Today is drawn from the kept copy no call goes out and api() never answers. "sending" then stayed
    // on, and no point was sent any more until the app was opened again. The draw from the server's answer, right after, sends them.
    if (state.cachePass && state.cachePass === state.gen) return Promise.resolve();
    sending = true;
    var part = q.slice(0, 60);
    return api('deliveryTrack', { points: part }).then(function (r) {
      sending = false; var left = queue().slice(part.length); setQueue(left); T.lastSentAt = r.at || nowMs(); paint();
      if (left.length) return flush();
    }, function (e) {
      sending = false;
      if (e && (e.code === 'BLOCKED' || e.code === 'NOT_FOUND')) { setQueue([]); stop(); } // checked out / not on delivery: nothing more to send
      paint();
    });
  }
  function onPos(p) { T.error = ''; push({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), clientAt: nowMs() }); paint(); if (queue().length && (nowMs() - T.lastSentAt > SEND_EVERY_MS - 15000)) flush(); }
  function onErr(err) { T.error = err && err.code === 1 ? 'Location permission was taken away.' : 'The phone gives no location.'; paint(); }
  function start() {
    if (T.on || !navigator.geolocation) return;
    T.on = true;
    try { T.watch = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 60000, timeout: 60000 }); } catch (e) { onErr(null); }
    // A phone that stands still sends no new reading: ask once a minute, send every 3 minutes.
    T.timer = setInterval(function () {
      if (document.hidden) return;
      navigator.geolocation.getCurrentPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 60000, timeout: 30000 });
      if (nowMs() - T.lastSentAt >= SEND_EVERY_MS) flush();
    }, 60000);
    if (listening) return; listening = true; // once, also when the tracker is stopped and started again
    document.addEventListener('visibilitychange', function () { if (!document.hidden && T.on) { navigator.geolocation.getCurrentPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 30000, timeout: 30000 }); flush(); } });
    window.addEventListener('online', function () { flush(); });
  }
  function stop() {
    T.on = false;
    if (T.watch !== null) { try { navigator.geolocation.clearWatch(T.watch); } catch (e) { /* fine */ } T.watch = null; }
    if (T.timer) { clearInterval(T.timer); T.timer = null; }
  }

  // ---------- hooks for the Today card ----------
  window.GJDeliveryUI = {
    /** Before the check-in: the "On delivery today?" button, or the day's place with "Not on delivery". */
    before: function (t, c) {
      var d = t.delivery;
      if (!d) return false;
      if (!d.on) {
        if (d.allowed) c.appendChild(h('div', { style: 'margin-top:10px' }, button('I am working outside the shop today', 'outline', function () { window.GJOpen('deliverystart'); })));
        return false;
      }
      var what = d.kind === 'stock' ? 'Buying laptops today' : 'On delivery today';
      c.appendChild(h('div', { class: 'dlv-box' }, [h('div', { class: 'dlv-t' }, [I('pin', 16), ' ' + what]), h('div', {}, d.place + (d.state ? ', ' + d.state : '')), h('div', { class: 'dlv-s' }, 'Check in from where you are. Location is required.')]));
      c.appendChild(h('div', { class: 'row', style: 'gap:8px;margin-bottom:8px' }, [
        button('Change place', 'tiny', function () { window.GJOpen('deliverystart'); }),
        A.confirmButton('Not going out', 'tiny', 'Tap again: not going out today', function () { return run(api('deliveryCancel'), 'Taken back.').then(function () { A.VIEWS.home(); }); })]));
      return true; // on delivery: the check-in text and camera follow the delivery rules
    },
    /** After the check-in (not yet out): the tracker, "Reached a stop" and the own timeline. */
    after: function (t, c) {
      var d = t.delivery;
      if (!d || !d.on || !t.checkIn) return false;
      if (t.checkOut) { stop(); flush(); return true; } // the last points (before the check-out) go out too; the server takes them
      T.status = h('div', {}); paint(); start(); flush();
      c.appendChild(h('div', { style: 'margin:8px 0' }, [h('div', { class: 'meta' }, (d.kind === 'stock' ? 'Buying laptops: ' : 'On delivery: ') + d.place + (d.state ? ', ' + d.state : '') + '. Check out from anywhere when your day ends.'), T.status,
        h('div', { style: 'margin-top:8px' }, button('My timeline', 'tiny', function () { window.GJOpen('deliverytl', JSON.stringify({ personId: state.me.id, date: A.todayStr() })); }))]));
      return true;
    },
    locationError: function (e) {
      if (!e || e.code !== 'LOCATION') return null;
      return locationRules(true);
    },
    stop: stop
  };

  // ---------- timeline (Google Timeline style) ----------
  var leafletP = null;
  function leaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (!leafletP) leafletP = new Promise(function (ok, no) {
      var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
      var s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
      s.onload = function () { ok(window.L); }; s.onerror = function () { leafletP = null; no(new Error('map')); }; document.head.appendChild(s);
    });
    return leafletP;
  }
  function gmaps(lat, lng) { return 'https://www.google.com/maps/search/?api=1&query=' + lat + ',' + lng; }
  function drawMap(el, tl) {
    leaflet().then(function (L) {
      var map = L.map(el, { zoomControl: true, attributionControl: true });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
      var good = tl.points.filter(function (p) { return !/jump/.test(p.flag || ''); });
      var line = good.map(function (p) { return [p.lat, p.lng]; });
      if (line.length > 1) L.polyline(line, { color: '#2563eb', weight: 4, opacity: 0.8 }).addTo(map);
      var n = 0;
      tl.segments.forEach(function (s) {
        if (s.type !== 'stay') return;
        n += 1;
        L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', html: '<div style="background:#14213d;color:#fff;border-radius:50%;width:26px;height:26px;display:flex;align-items:center;justify-content:center;font:700 13px system-ui;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)">' + n + '</div>', iconSize: [26, 26], iconAnchor: [13, 13] }) })
          .addTo(map).bindPopup(hhmm(s.from) + (s.to > s.from ? '–' + hhmm(s.to) : ''));
      });
      tl.points.filter(function (p) { return /jump/.test(p.flag || ''); }).forEach(function (p) { L.circleMarker([p.lat, p.lng], { color: '#c62828', radius: 7 }).addTo(map).bindPopup('Doubtful point ' + hhmm(p.t)); });
      if (line.length) map.fitBounds(L.latLngBounds(line).pad(0.2)); else map.setView([29.15, 75.72], 12);
      setTimeout(function () { map.invalidateSize(); }, 200);
    }).catch(function () { el.replaceChildren(h('p', { class: 'muted', style: 'padding:12px' }, 'The map could not load (no internet). The list below has every place with a Google Maps link.')); });
  }
  var firstSeen = '';
  V.deliverytl = function (arg) {
    var q = {}; try { q = typeof arg === 'string' ? JSON.parse(arg) : (arg || {}); } catch (e) { q = {}; }
    var boss = state.me.role !== 'staff';
    // Speed (18 Dec 2026): the list of people and the day are asked at the same time (one server wait, not two). Opened without a name,
    // the first person of the list seen last is asked for; if the list has changed meanwhile, the right one is asked then.
    var day0 = q.date || A.todayStr(), guess = q.personId || (boss ? firstSeen : state.me.id);
    var ask = function (pid) { return api('deliveryTimeline', { personId: pid, date: day0 }); };
    var early = guess ? ask(guess) : null;
    if (early) early.then(null, function () { /* said below, if this answer is used */ });
    (boss ? api('deliveryStaff') : Promise.resolve(null)).then(function (st) {
      var list = st ? st.people.filter(function (p) { return p.on; }) : [];
      if (st) firstSeen = list[0] ? list[0].id : '';
      var pid = q.personId || (boss ? firstSeen : state.me.id);
      if (!pid) return [st, null];
      return (pid === guess && early ? early : ask(pid)).then(function (tl) { return [st, tl]; });
    }).then(function (r) {
      var people = r[0] ? r[0].people.filter(function (p) { return p.on; }) : [], tl = r[1] || { date: q.date || A.todayStr(), days: [] };
      var who = h('select', {}, (boss ? people : [{ id: state.me.id, name: state.me.name }]).map(function (p) { return h('option', { value: p.id, selected: !!tl.person && tl.person.id === p.id }, p.name); }));
      var day = h('input', { type: 'date', value: tl.date, max: A.todayStr() });
      var openIt = function () { window.GJOpen('deliverytl', JSON.stringify({ personId: who.value, date: day.value })); };
      who.addEventListener('change', openIt); day.addEventListener('change', openIt);
      var top = [back(boss ? 'more' : 'home'), h('h1', {}, 'Outside-work timeline'),
        h('div', { class: 'card' }, [boss ? h('div', {}, [h('label', {}, 'Staff member'), who]) : null, h('label', {}, 'Day'), day,
          tl.days && tl.days.length ? h('p', { class: 'muted' }, 'Days outside: ' + tl.days.slice(0, 8).map(function (d) { return A.niceDate(d); }).join(', ')) : null])];
      if (!tl.person) { show(top.concat([h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Nobody can work outside the shop yet. Switch it on under More › Who can work outside the shop.'))])); return; }
      if (!tl.onDelivery) { show(top.concat([h('div', { class: 'card' }, h('p', { class: 'muted' }, (tl.person ? tl.person.name : 'This person') + ' was not outside the shop (delivery or buying laptops) on ' + A.niceDate(tl.date) + '.'))])); return; }
      var mapEl = h('div', { style: 'position:relative;z-index:0;height:320px;border-radius:12px;overflow:hidden;background:#e7ebf3' });
      var sum = h('div', { class: 'card' }, [
        h('h2', {}, tl.person.name + ' · ' + (tl.place.kind === 'stock' ? 'Buying laptops · ' : 'Delivery · ') + (tl.place.place || tl.place.other) + (tl.place.state ? ', ' + tl.place.state : '')),
        tl.place.place && tl.place.other ? h('p', { class: 'muted' }, tl.place.other) : null,
        h('div', { class: 'tiles', style: 'grid-template-columns:repeat(2,1fr)' }, [
          h('div', { class: 'tile' }, [h('div', { class: 'v' }, tl.checkInAt ? hhmm(tl.checkInAt) : '–'), h('div', { class: 'k' }, 'Check-in')]),
          h('div', { class: 'tile' }, [h('div', { class: 'v' }, tl.checkOutAt ? hhmm(tl.checkOutAt) : '–'), h('div', { class: 'k' }, 'Check-out')]),
          h('div', { class: 'tile' }, [h('div', { class: 'v' }, tl.km + ' km'), h('div', { class: 'k' }, 'Travelled')]),
          h('div', { class: 'tile ' + (tl.gapMinutes ? 'bad' : 'good') }, [h('div', { class: 'v' }, tl.gapMinutes ? dur(tl.gapMinutes) : '0'), h('div', { class: 'k' }, 'No location')])]),
        tl.flags ? h('p', { class: 'muted' }, tl.flags + ' doubtful point(s) (weak signal, sent late or impossible jump).') : null,
        mapEl]);
      var n = 0, items = tl.segments.map(function (s) {
        if (s.type === 'gap') return h('li', { style: 'border-left:4px solid #c62828;padding-left:10px' }, [h('div', { class: 't', style: 'color:#c62828' }, hhmm(s.from) + '–' + hhmm(s.to) + ' · No location for ' + dur((s.to - s.from) / 60000) + (s.open ? ' (still)' : '')),
          h('div', { class: 's' }, 'No location reached the app. The app may have been closed, or the phone or its location was off.')]);
        if (s.type === 'move') {
          var last = s.path[s.path.length - 1];
          return h('li', { style: 'border-left:4px dashed #2563eb;padding-left:10px' }, [h('div', { class: 't' }, s.to > s.from ? hhmm(s.from) + '–' + hhmm(s.to) + ' · On the move, ' + dur((s.to - s.from) / 60000) : hhmm(s.from) + ' · Seen on the way'),
            last ? h('a', { href: gmaps(last[0], last[1]), target: '_blank', rel: 'noopener' }, 'Open in Google Maps') : null]);
        }
        n += 1;
        var evs = (s.events || []).map(function (e) {
          var label = e.kind === 'in' ? 'Checked in' : e.kind === 'out' ? 'Checked out' : 'Point';
          return h('div', { style: 'margin-top:6px' }, h('strong', {}, hhmm(e.t) + ' ' + label));
        });
        return h('li', { style: 'border-left:4px solid #14213d;padding-left:10px' }, [h('div', { class: 't' }, n + '. ' + hhmm(s.from) + (s.to > s.from ? '–' + hhmm(s.to) + ' · Stayed ' + dur((s.to - s.from) / 60000) : '')),
          h('a', { href: gmaps(s.lat, s.lng), target: '_blank', rel: 'noopener' }, 'Open this place in Google Maps')].concat(evs));
      });
      show(top.concat([sum, h('div', { class: 'card' }, [h('h2', {}, 'The day, step by step'), h('ul', { class: 'list' }, items),
        h('p', { class: 'muted' }, 'Times and places are saved by the server and cannot be changed by anybody.')])]));
      if (!(state.cachePass && state.cachePass === state.gen)) drawMap(mapEl, tl); // the map once, with the fresh answer
    }).catch(function () { /* the error is shown by the app */ });
  };

  // ---------- Aakash / Varun: who can go on delivery ----------
  V.deliverystaff = function () {
    api('deliveryStaff').then(function (d) {
      show([back(), h('h1', {}, 'Who can work outside the shop'), h('p', { class: 'sub' }, 'Delivery or buying laptops. Only the people switched on here see "I am working outside the shop today" in the app, and can check in and out from anywhere.'),
        h('div', { class: 'card' }, h('ul', { class: 'list' }, d.people.map(function (p) {
          return h('li', {}, h('div', { class: 'item' }, [h('div', { class: 'grow' }, [h('div', { class: 't' }, p.name), h('div', { class: 's' }, p.group)]),
            button(p.on ? 'On — switch off' : 'Off — switch on', p.on ? 'good' : 'outline', function () { return run(api('deliverySet', { personId: p.id, on: !p.on }), p.on ? 'Switched off.' : 'Switched on.').then(A.redraw(function () { state.loading = true; V.deliverystaff(); })); })]));
        })))]);
    }).catch(function () { /* shown by the app */ });
  };
})();
