/* GJ Leave & Attendance - "Waiting for you" cards (owner, 17 Dec 2026).
   When the app is opened, whatever is waiting comes up at once as cards, one after the other (like the offer cards
   in PhonePe): for Aakash / Varun every request that waits for a decision, for everyone the alerts that came since
   the app was last opened. Each card: "Do it now" (opens the right screen) or "Later" (next card). At most 5 cards.
   Requests that still wait come again at the next opening; an alert is shown once. */
(function () {
  'use strict';
  var A = window.GJApp; if (!A) return;
  var h = A.h, state = A.state, I = A.I || function () { return null; };
  var SEEN = 'gjleave.inbox.seen', MAX = 5, shownThisOpen = false;

  function seenAt() { try { var v = JSON.parse(localStorage.getItem(SEEN) || 'null'); return v && v.who === state.me.id ? v.at : 0; } catch (e) { return 0; } }
  function markSeen(at) { try { localStorage.setItem(SEEN, JSON.stringify({ who: state.me.id, at: at })); } catch (e) { /* fine */ } }
  function dates(d) { return A.niceDates ? A.niceDates(d) : (d || []).join(', '); }

  function cardsFrom(ap, notes) {
    var out = [];
    if (ap) {
      (ap.leaves || []).forEach(function (r) { out.push({ icon: 'calendar', tag: 'Waiting for you', title: r.name + ': leave', body: dates(r.dates) + (r.reasonCode ? ' · ' + r.reasonCode : ''), go: 'approve' }); });
      (ap.shorts || []).forEach(function (q) { out.push({ icon: 'clock', tag: 'Waiting for you', title: q.name + (q.kind === 'late' ? ' asks to come late' : ' asks to leave early'), body: A.niceDate(q.date) + ', ' + q.time, go: 'approve' }); });
      (ap.outings || []).forEach(function (o) { out.push({ icon: 'logout', tag: 'Waiting for you', title: o.name + (o.status === 'Back' ? ' is back: confirm' : ': going out'), body: o.reason + (o.expectedMinutes ? ' (' + o.expectedMinutes + ' min)' : ''), go: 'approve' }); });
      (ap.devices || []).forEach(function (d) { out.push({ icon: 'phone', tag: 'Waiting for you', title: (d.name || 'Someone') + ': new phone', body: 'Approve or reject the new phone.', go: 'approve' }); });
      (ap.absences || []).forEach(function (a) { out.push({ icon: 'violation', tag: 'Check', title: a.name + ': absent with no request', body: dates(a.dates) + '. Keep it, or mark it excused.', go: 'approve' }); });
    }
    var since = seenAt();
    (notes || []).filter(function (n) { return n.createdAt > since && !n.readAt; }).sort(function (a, b) { return b.createdAt - a.createdAt; }).forEach(function (n) {
      // An alert about a request that is already a card above is not shown twice.
      if (ap && /^(approval|reminder|out|device)$/.test(n.kind)) return;
      out.push({ icon: 'bell', tag: 'New', title: n.title, body: n.body || '', when: n.createdAt, go: 'notes' });
    });
    return out;
  }

  function show(list, total) {
    var i = 0, box;
    function close() { if (box && box.parentNode) box.parentNode.removeChild(box); document.documentElement.classList.remove('gj-modal-open'); }
    function open(where) { close(); if (where === 'notes') { if (window.GJOpen) window.GJOpen('notes'); } else A.go(where); }
    function draw() {
      var c = list[i];
      var dots = h('div', { class: 'ibx-dots' }, list.map(function (_, k) { return h('span', { class: k === i ? 'on' : '' }); }));
      var card = h('div', { class: 'ibx-card' }, [
        h('div', { class: 'ibx-tag' + (c.tag === 'Waiting for you' ? ' wait' : '') }, [I(c.icon, 15), ' ', c.tag]),
        h('div', { class: 'ibx-title' }, c.title), c.body ? h('div', { class: 'ibx-body' }, String(c.body).slice(0, 220)) : null,
        c.when ? h('div', { class: 'faint' }, A.whenOf ? A.whenOf(c.when) : '') : null]);
      var now = A.button(c.go === 'notes' ? 'Open' : 'Do it now', 'primary', function () { open(c.go); });
      var later = A.button(i < list.length - 1 ? 'Later · next' : 'Later', 'ghost', function () { i += 1; if (i >= list.length) close(); else draw(); });
      var head = h('div', { class: 'ibx-head' }, [h('h2', {}, total > list.length ? 'Waiting for you (' + total + ')' : list.length === 1 ? 'Waiting for you' : 'Waiting for you · ' + (i + 1) + ' of ' + list.length),
        h('button', { type: 'button', class: 'ibx-x', 'aria-label': 'Close', onclick: close }, '×')]);
      var sheetEl = h('div', { class: 'gj-sheet ibx' }, [head, dots, card, h('div', { class: 'btns' }, [later, now]),
        total > list.length ? h('p', { class: 'muted', style: 'text-align:center;margin-top:6px' }, (total - list.length) + ' more in Approvals / Notifications.') : null]);
      if (!box) { box = h('div', { class: 'gj-modal', role: 'dialog', 'aria-modal': 'true' }, sheetEl); document.body.appendChild(box); document.documentElement.classList.add('gj-modal-open'); }
      else box.replaceChildren(sheetEl);
    }
    draw();
  }

  /** Called once per opening, after the fresh Today screen. ap: the approvals answer (Aakash / Varun), notes: notifications. */
  window.GJInbox = {
    show: function (ap, notes) {
      if (shownThisOpen || !state.me) return;
      shownThisOpen = true;
      var force = false; try { force = !!localStorage.getItem('gjleave.inbox.force'); } catch (e) { /* fine */ }
      if (navigator.webdriver && !force) return; // automated test browsers: the cards would cover every screen they test
      var all = cardsFrom(ap, notes);
      var newest = (notes || []).reduce(function (m, n) { return Math.max(m, n.createdAt || 0); }, seenAt());
      markSeen(newest);
      if (!all.length) return;
      // Never on top of the notifications window: wait until it is closed.
      var tries = 0;
      (function wait() {
        if (document.querySelector('.gj-modal') && tries++ < 600) { setTimeout(wait, 500); return; }
        show(all.slice(0, MAX), all.length);
      })();
    },
    _cards: cardsFrom
  };
})();
