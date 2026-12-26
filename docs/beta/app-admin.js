/* GJ Leave & Attendance - screens for Aakash and Varun, plus the shared "Today at GJ" and notifications. */
(function () {
  'use strict';
  var A = window.GJApp, h = A.h, api = A.api, run = A.run, button = A.button, show = A.show, toast = A.toast, V = A.VIEWS, state = A.state;
  function I(n, s, c) { return window.GJIcon ? window.GJIcon(n, s, c) : null; }
  function open(name, arg, fromHistory) {
    state.tab = 'more'; state.gen += 1; A.drawTabs();
    show(A.skeleton ? A.skeleton() : h('p', { class: 'muted' }, 'Loading…')); state.sub = name; state.loading = true;
    state.reload = function () { open(name, arg, true); };
    if (!fromHistory) { try { history.pushState({ tab: 'more', sub: name, arg: typeof arg === 'string' ? arg : undefined }, ''); } catch (e) { /* fine */ } }
    (A.twoPass || function (f) { f(); })(function () { V[name](arg); });
  }
  window.GJOpen = open;
  var fieldNo = 0;
  function back() { return button('‹ Back', 'tiny back', function () { A.go('more'); }); }
  function field(label, el) { var id = el.id || ('f' + (++fieldNo)); try { el.id = id; } catch (e) { /* fine */ } return h('div', {}, [h('label', { for: id }, label), el]); }
  function dur(m) { return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; }
  function month() { return A.todayStr().slice(0, 7); }
  function prevMonth(m) { var y = +m.slice(0, 4), n = +m.slice(5) - 1; if (n < 1) { n = 12; y -= 1; } return y + '-' + (n < 10 ? '0' + n : n); }
  function nextMonth(m) { var y = +m.slice(0, 4), n = +m.slice(5) + 1; if (n > 12) { n = 1; y += 1; } return y + '-' + (n < 10 ? '0' + n : n); }
  function monthName(m) { return A.MON[+m.slice(5) - 1] + ' ' + m.slice(0, 4); }
  /** Another month / day of the same screen. The tap answers at once, like a tab: from the copy kept on this phone, or the
      grey loading page, then the server's fresh answer. (Before 16 Dec 2026 nothing moved until the server had answered,
      and with two quick taps an earlier answer could arrive last and stay on screen.) */
  function turn(fn, arg) {
    state.gen += 1; show(A.skeleton ? A.skeleton() : h('p', { class: 'muted' }, 'Loading…')); state.loading = true;
    state.reload = function () { turn(fn, arg); };
    (A.twoPass || function (f) { f(); })(function () { fn(arg); });
  }
  function monthNav(m, fn) {
    return h('div', { class: 'month-nav' }, [button('‹ ' + monthName(prevMonth(m)), 'tiny', function () { turn(fn, prevMonth(m)); }), h('span', { class: 'm' }, monthName(m)), button(monthName(nextMonth(m)) + ' ›', 'tiny', function () { turn(fn, nextMonth(m)); })]);
  }

  // A photo is fetched through the API (private Drive folder), never by a public link.
  // fullId (optional): the full photo opened on a tap; without it the picture shown is opened.
  window.GJPhoto = function (id, fullId) {
    if (!id) return null;
    var img = h('img', { alt: 'Check-in photo', style: 'width:100%;border-radius:10px;margin-top:8px;background:#e7ebf3;min-height:60px;cursor:zoom-in' });
    var big = fullId || id;
    api('photo', { id: id }).then(function (r) { img.src = r.data; }).catch(function () { img.replaceWith(h('div', { class: 'muted' }, 'Photo not available.')); });
    img.addEventListener('click', function () { viewPhoto(big, big === id ? img.src : ''); });
    var tip = h('div', { class: 'muted', style: 'font-size:13px;margin-top:4px' }, fullId ? 'Tap the photo to open it in full size.' : 'Tap the photo to enlarge it.');
    return h('div', {}, [img, tip]);
  };
  /** Full-screen photo: fits the screen first; Zoom in / Zoom out, and the picture can be dragged around. */
  function viewPhoto(id, src) {
    var zoom = 1;
    var pic = h('img', { alt: 'Check-in photo', style: 'display:block;flex:0 0 auto;width:100%;max-width:none;height:auto;margin:auto' });
    var pane = h('div', { style: 'flex:1;overflow:auto;-webkit-overflow-scrolling:touch;background:#000;display:flex;align-items:center' }, pic);
    var label = h('span', { style: 'min-width:54px;text-align:center;font-weight:700' }, '100%');
    function set(z) { zoom = Math.max(1, Math.min(5, z)); pic.style.width = (zoom * 100) + '%'; pane.style.alignItems = zoom > 1 ? 'flex-start' : 'center'; label.textContent = Math.round(zoom * 100) + '%'; }
    var bar = h('div', { style: 'display:flex;gap:8px;align-items:center;padding:10px;background:#14213d;color:#fff;padding-bottom:calc(10px + env(safe-area-inset-bottom))' }, [
      button('Zoom out', 'small', function () { set(zoom / 1.6); }), label, button('Zoom in', 'small', function () { set(zoom * 1.6); }),
      h('span', { style: 'flex:1' }), button('Close', 'small', function () { wrap.remove(); })]);
    var note = h('div', { style: 'padding:8px 12px;background:#14213d;color:#fff;font-size:14px' }, src ? '' : 'Loading the full photo…');
    var wrap = h('div', { style: 'position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;background:#000' }, [note, pane, bar]);
    pic.addEventListener('dblclick', function () { set(zoom > 1 ? 1 : 2.5); });
    document.body.appendChild(wrap);
    if (src) { pic.src = src; note.remove(); return; }
    api('photo', { id: id }).then(function (r) { pic.src = r.data; note.remove(); }).catch(function () { note.textContent = 'The full photo could not be loaded.'; });
  }

  // ---------- menu on the More tab ----------
  window.GJMenu = function () {
    var role = state.me.role;
    // [label, screen, icon, owner-only]
    var groups = [['Today', [['Today at GJ', 'gj', 'camera'], ['Notifications', 'notes', 'bell']].concat((state.me.serverVersion || 0) >= 16 ? [[role === 'staff' ? 'My GJ Points' : 'GJ Points this month', 'pointslist', 'report']] : [])]];
    // GJ Points (owner 21 Dec 2026)
    if (role !== 'staff' && (state.me.serverVersion || 0) >= 16) groups.push(['GJ Points', [['Record a point', 'recordpoint', 'incident']]]);
    if (role !== 'staff') groups = groups.concat([
      ['Attendance', [['Enter a check-in (phone or camera problem)', 'manualin', 'login'], ['Enter a forgotten check-out', 'manualout', 'logout'], ['Fix a check-in or check-out (taken by mistake)', 'fixpunch', 'fix'], ['Send staff home early', 'sendhome', 'home-early'], ['Record a violation / incident', 'incident', 'incident'], ['Violations: remove or put back', 'violations', 'violation', 1], ['Disputes', 'disputes', 'dispute', 1]]],
      ['Leave', [['Enter leave for a staff member', 'enter', 'enterleave'], ['Staff leaves: cancel or shorten', 'leaves', 'cancelleave'], ['Override the clash rule: leave', 'override', 'shield'], ['Override the clash rule: late / early', 'overrideshort', 'shield']]],
      // Delivery (17 Dec 2026): only once the server knows it (server version 14).
      ['Outside the shop', (state.me.serverVersion || 0) >= 14 ? [['Timeline: delivery and laptop buying (where staff went)', 'deliverytl', 'pin'], ['Who can work outside the shop', 'deliverystaff', 'users']] : []],
      ['Reports & calendar', [['Calendar', 'calendar', 'calendar'], ['Month report', 'report', 'report']]],
      ['Staff', [['People, duty times and pay', 'people', 'users', 1], ['Phones', 'phones', 'phone', 1]]],
      ['Rules & settings', [['Restrictions (blackout dates)', 'restrictions', 'restrict'], ['Set shop location', 'shop', 'pin'], ['Sunday duty hours', 'sunday', 'sun', 1], ['Clash rules', 'rules', 'rules', 1], ['Shop-closed days', 'closed', 'closed', 1], ['Grace table', 'grace', 'grace', 1]]]]);
    return h('div', {}, groups.map(function (g) {
      var items = g[1].filter(function (it) { return !it[3] || role === 'owner'; });
      if (!items.length) return null;
      return h('div', { class: 'menu-group' }, [h('div', { class: 'section-title' }, g[0])].concat(items.map(function (it) {
        return h('button', { type: 'button', class: 'menu-item', onclick: function () { open(it[1]); } }, [h('span', { class: 'icon-tile' }, I(it[2], 20)),
          it[0], it[3] ? h('span', { class: 'owner' }, 'Owner') : null, I('right', 18, 'chev')]);
      })));
    }));
  };

  // ---------- board on the Today tab (Aakash / Varun) ----------
  /** What the board says about a person. On a shop-closed day nobody is "late" (nothing is counted that day); a person who
      came in on a roster Sunday off is in the shop, not away. An older server does not send "closed": there, "late" with
      0 late minutes happens on a closed day only. */
  function boardState(p, closed) {
    if (p.checkInAt) return p.state !== 'Roster off' ? p.state : p.checkOutAt ? 'Checked out' : p.outSince ? 'Out right now' : 'In';
    if (p.state === 'Not in yet – late' && (closed || !p.lateMinutes) || closed && p.state === 'Not in yet') return 'Shop closed';
    return p.state;
  }
  window.GJBoard = function () {
    var card = h('div', { class: 'card' }, [h('h2', {}, [I('store', 18), 'Shop today']), h('div', { class: 'skel', style: 'height:56px' }), h('div', { class: 'skel', style: 'height:56px;margin-top:8px' })]);
    api('board').then(function (b) {
      var cls = { 'In': 'green', 'On leave': 'blue', 'Roster off': 'blue', 'Shop closed': 'blue', 'Checked out': 'blue', 'Out right now': 'amber', 'Not in yet': 'amber', 'Not in yet – late': 'red' };
      var people = b.people.map(function (p) { return Object.assign({}, p, { state: boardState(p, b.closed), rosterOff: p.state === 'Roster off' && !!p.checkInAt }); });
      var cnt = function (f) { return people.filter(f).length; };
      var sum = h('div', { class: 'board-sum' }, [
        h('div', { class: 'good' }, [h('b', {}, String(cnt(function (p) { return p.state === 'In'; }))), 'In']),
        h('div', { class: 'warnv' }, [h('b', {}, String(cnt(function (p) { return p.state === 'Out right now' || p.state === 'Not in yet'; }))), 'Not in']),
        h('div', { class: 'bad' }, [h('b', {}, String(cnt(function (p) { return p.state.indexOf('late') !== -1 || (p.lateMinutes > 10 && p.checkInAt); }))), 'Late']),
        h('div', {}, [h('b', {}, String(cnt(function (p) { return p.state === 'On leave' || p.state === 'Roster off' || p.state === 'Shop closed'; }))), 'Away'])]);
      card.replaceChildren(h('h2', {}, [I('store', 18), 'Shop today']), sum, h('ul', { class: 'list' }, people.map(function (p) {
        var detail = p.checkInAt ? 'In ' + A.timeOf(p.checkInAt) + (p.lateMinutes > 10 ? ' · ' + dur(p.lateMinutes) + ' late' : '') + (p.checkOutAt ? ' · out ' + A.timeOf(p.checkOutAt) : '')
          : p.state.indexOf('late') !== -1 ? dur(p.lateMinutes) + ' past ' + p.dutyStart : 'Duty ' + p.dutyStart;
        if (p.outSince) detail += ' · out since ' + A.timeOf(p.outSince);
        if (p.halfDay) detail += ' · half day from ' + p.halfDay;
        if (p.rosterOff) detail += ' · roster Sunday off';
        // 24 Dec 2026: a day outside the shop is said in words (before: "late", or nothing at all until the check-in).
        if (p.outside) detail += ' · ' + (p.outside.kind === 'stock' ? 'Buying laptops' : 'On delivery') + (p.outside.place ? ': ' + p.outside.place : '') + (p.checkInAt ? '' : ' · no check-in yet');
        if (p.flag && !(p.outside && /^delivery(,off-day)?$/.test(p.flag))) detail += ' · flag: ' + p.flag.replace(/-/g, ' ');
        return h('li', {}, h('div', { class: 'item' }, [window.GJAvatar ? window.GJAvatar(p.name) : null, h('div', { class: 'grow' }, [h('div', { class: 'row' }, [h('strong', {}, p.name), h('span', { class: 'chip ' + (cls[p.state] || 'amber') }, p.state)]), h('div', { class: 'faint' }, p.group + ' · ' + detail)])]));
      })));
    }).catch(function () {});
    return card;
  };

  // ---------- shared ----------
  V.gj = function (day) {
    var boss = state.me.role !== 'staff';
    run(api('todayAtGJ', day ? { date: day } : {})).then(function (list) {
      var nav = null;
      if (boss) {
        var today = A.todayStr();
        var pick = h('input', { type: 'date', value: day || '', max: today || undefined, style: 'max-width:170px' });
        pick.addEventListener('change', function () { if (pick.value) turn(V.gj, pick.value); });
        nav = h('div', { class: 'card' }, [h('label', {}, 'Show another day'), h('div', { class: 'btns', style: 'align-items:center' }, [pick, day ? button('Today', 'small', function () { turn(V.gj); }) : null])]);
      }
      var title = day ? 'Check-ins on ' + A.niceDate(day) : 'Today at GJ';
      show([back(), h('h1', {}, title), h('p', { class: 'sub' }, boss ? 'Check-in and check-out photos. Tap a photo to open it in full size.' : 'Today’s check-ins, visible to everyone.'), nav,
        h('div', { class: 'card' }, list.length ? h('ul', { class: 'list' }, list.map(function (x) {
          var flag = x.outFlag ? h('span', { class: 'chip amber' }, x.outFlag.replace(/,/g, ', ').replace(/-/g, ' ') + (x.outDistance !== '' && x.outDistance !== undefined ? ' (' + x.outDistance + ' m)' : '')) : null;
          var outPart = x.outAt ? [h('div', { class: 'row', style: 'margin-top:12px' }, [h('strong', {}, 'Check-out'), h('span', {}, A.timeOf(x.outAt))]), flag,
            x.outPhotoId ? window.GJPhoto(x.outPhotoId) : (x.outBy ? h('div', { class: 'muted' }, 'Entered by Aakash or Varun (no photo).') : (boss ? h('div', { class: 'muted' }, 'No check-out photo.') : null))] : [];
          return h('li', {}, [h('div', { class: 'row' }, [h('strong', {}, x.name), h('span', {}, 'In ' + A.timeOf(x.at))]),
            window.GJPhoto ? window.GJPhoto(x.fullId || x.photoId, x.fullId) : null].concat(outPart));
        })) : h('p', { class: 'muted' }, day ? 'Nobody checked in that day.' : 'Nobody has checked in yet.'))]);
    }).catch(function () {});
  };
  V.notes = function () {
    run(api('notifications')).then(function (list) {
      show([back(), h('h1', {}, 'Notifications'), h('div', { class: 'card' }, list.length ? h('ul', { class: 'list' }, list.slice().reverse().map(function (n) {
        return h('li', {}, [h('strong', {}, n.title), n.body ? h('div', { class: 'muted', style: 'white-space:pre-line' }, n.body) : null, h('div', { class: 'muted' }, A.whenOf(n.createdAt))]);
      })) : h('p', { class: 'muted' }, 'Nothing yet.'))]);
    }).catch(function () {});
  };

  // ---------- incidents ----------
  V.incident = function () {
    run(api('incidentItems')).then(function (d) {
      var who = h('select', {}, d.people.map(function (p) { return h('option', { value: p.id }, p.name); }));
      var item = h('select', {}, d.items.map(function (g) { return h('option', { value: g.key }, g.item + ' (grace ' + (g.grace || 'none') + (g.grace ? ' / ' + g.per : '') + ')'); }));
      var note = h('textarea', { placeholder: 'What happened (required unless there is a photo)', maxlength: 300 }), date = h('input', { type: 'date', value: A.todayStr(), max: A.todayStr() });
      var out = h('div', {});
      show([back(), h('h1', {}, 'Record an incident'), h('p', { class: 'sub' }, 'Inside the grace number it is only noted. Beyond it, it becomes a violation.'),
        h('div', { class: 'card' }, [field('Staff member', who), field('Item', item), field('Date', date), field('Note', note),
          h('div', { class: 'btns' }, button('Record', 'primary', function () {
            return run(api('recordIncident', { personId: who.value, item: item.value, note: note.value, date: date.value })).then(function (r) {
              out.replaceChildren(h('div', { class: 'result ' + (r.result === 'violation' ? 'red' : 'green') }, r.result === 'violation' ? 'Violation recorded (' + r.count + ' this period, grace ' + r.grace + ').' : 'Noted, within grace (' + r.count + ' of ' + r.grace + ').'));
              note.value = '';
            });
          })), out])]);
    }).catch(function () {});
  };

  V.manualin = function () {
    run(api('incidentItems')).then(function (d) {
      var who = h('select', {}, d.people.map(function (p) { return h('option', { value: p.id }, p.name); })), day = h('input', { type: 'date', value: A.todayStr(), max: A.todayStr() }), time = h('input', { type: 'time' }), why = h('input', { placeholder: 'Why could the person not check in?', maxlength: 120 }), out = h('div', {});
      show([back(), h('h1', {}, 'Enter a check-in'), h('p', { class: 'sub' }, 'Only when the phone or camera failed. It is labelled "entered by ' + state.me.name + '" and has no photo. If the evening job already marked the person absent for that day, the absence and its violation are taken back.' + (state.me.role === 'manager' ? ' You can do this once a month per person.' : '')),
        h('div', { class: 'card' }, [field('Staff member', who), field('Date', day), field('Arrival time', time), field('Reason', why), h('div', { class: 'btns' }, button('Save check-in', 'primary', function () {
          return run(api('manualCheckIn', { personId: who.value, date: day.value, time: time.value, reason: why.value })).then(function (r) { out.replaceChildren(h('div', { class: 'result green' }, 'Saved. ' + (r.lateMinutes > 10 ? r.lateMinutes + ' min late.' : 'On time.'))); });
        })), out])]);
    }).catch(function () {});
  };

  // ---------- Varun / Aakash: let people go before duty end (owner, 26 Nov 2026) ----------
  V.sendhome = function () {
    run(api('inShopNow')).then(function (list) {
      var boxes = list.map(function (x) { return { id: x.personId, box: h('input', { type: 'checkbox', style: 'width:22px;height:22px' }), name: x.name, inAt: x.inAt }; });
      var why = h('input', { placeholder: 'Reason (for example: Shop closing early)', maxlength: 120 }), out = h('div', {});
      var all = button('Select everyone', 'small', function () { var on = !boxes.every(function (b) { return b.box.checked; }); boxes.forEach(function (b) { b.box.checked = on; }); });
      show([back(), h('h1', {}, 'Send staff home early'), h('p', { class: 'sub' }, 'Checks out the people you select right now. No photo is needed, and the minutes before their duty end are not counted against them.'),
        h('div', { class: 'card' }, list.length ? [h('div', { class: 'btns' }, all), h('ul', { class: 'list' }, boxes.map(function (b) {
          return h('li', {}, h('label', { style: 'display:flex;gap:12px;align-items:center;font-weight:600' }, [b.box, h('span', { style: 'flex:1' }, b.name), h('span', { class: 'muted' }, 'In ' + A.timeOf(b.inAt))]));
        })), field('Reason', why), h('div', { class: 'btns' }, A.confirmButton('Check out the selected now', 'primary', 'Tap again to check them out now', function () {
          var ids = boxes.filter(function (b) { return b.box.checked; }).map(function (b) { return b.id; });
          if (!ids.length) { toast('Select at least one person.', true); return Promise.resolve(); }
          return run(api('sendHomeEarly', { personIds: ids, reason: why.value })).then(function (r) {
            out.replaceChildren(h('div', { class: 'result green' }, 'Checked out: ' + (r.done.join(', ') || 'nobody') + (r.skipped.length ? '. Not checked out: ' + r.skipped.join(', ') + '.' : '.')));
            setTimeout(V.sendhome, 2500);
          });
        })), out] : h('p', { class: 'muted' }, 'Nobody is checked in right now.'))]);
    }).catch(function () {});
  };

  V.manualout = function () {
    run(api('incidentItems')).then(function (d) {
      var who = h('select', {}, d.people.map(function (p) { return h('option', { value: p.id }, p.name); })), date = h('input', { type: 'date', value: A.todayStr(), max: A.todayStr() }),
        time = h('input', { type: 'time' }), why = h('input', { placeholder: 'Why is it entered by hand?', maxlength: 120 }), out = h('div', {});
      show([back(), h('h1', {}, 'Enter a forgotten check-out'), h('p', { class: 'sub' }, 'When someone left without checking out. It is labelled "entered by ' + state.me.name + '".' + (state.me.role === 'manager' ? ' You can do this twice a month per person.' : '')),
        h('div', { class: 'card' }, [field('Staff member', who), field('Date', date), field('Time the person left', time), field('Reason', why), h('div', { class: 'btns' }, button('Save check-out', 'primary', function () {
          return run(api('manualCheckOut', { personId: who.value, date: date.value, time: time.value, reason: why.value })).then(function (r) { out.replaceChildren(h('div', { class: 'result green' }, 'Saved. ' + (r.earlyMinutes > 0 ? r.earlyMinutes + ' min before duty end.' : 'After duty end.'))); });
        })), out]),
        h('div', { class: 'card' }, [h('h2', {}, 'Take back a wrong check-out'), h('p', { class: 'muted' }, 'When someone tapped Check out by mistake. The person is checked in again; the minutes counted for that check-out are removed. Uses the staff member, date and reason above.'),
          h('div', { class: 'btns' }, A.confirmButton('Take back the check-out', '', 'Tap again to take back this check-out', function () {
            return run(api('undoCheckOut', { personId: who.value, date: date.value, reason: why.value }), 'Check-out taken back.');
          }))])]);
    }).catch(function () {});
  };

  // ---------- Aakash / Varun: take back a check-in or check-out tapped by mistake ----------
  V.fixpunch = function () {
    run(api('incidentItems')).then(function (d) {
      var who = h('select', {}, d.people.map(function (p) { return h('option', { value: p.id }, p.name); })), date = h('input', { type: 'date', value: A.todayStr(), max: A.todayStr() }),
        why = h('input', { placeholder: 'Why? (required)', maxlength: 120 });
      show([back(), h('h1', {}, 'Fix a check-in or check-out'), h('p', { class: 'sub' }, 'For a tap made by mistake: wrong person, wrong time, a test. Nothing is deleted; the tap is marked as taken back and the day is counted again. The person is told.'),
        h('div', { class: 'card' }, [field('Staff member', who), field('Date', date), field('Reason', why)]),
        h('div', { class: 'card' }, [h('h2', {}, 'Take back the check-out'), h('p', { class: 'muted' }, 'The person is checked in again and can check out later. Minutes counted for that check-out are removed.'),
          h('div', { class: 'btns' }, A.confirmButton('Take back the check-out', '', 'Tap again to take back this check-out', function () {
            return run(api('undoCheckOut', { personId: who.value, date: date.value, reason: why.value }), 'Check-out taken back.');
          }))]),
        h('div', { class: 'card' }, [h('h2', {}, 'Take back the check-in'), h('p', { class: 'muted' }, 'The check-in and the check-out of that day are both taken back. The person can check in again; if the day is over and nobody enters a check-in, the evening check may mark the day absent.'),
          h('div', { class: 'btns' }, A.confirmButton('Take back the check-in', 'danger', 'Tap again to take back this check-in', function () {
            return run(api('undoCheckIn', { personId: who.value, date: date.value, reason: why.value }), 'Check-in taken back.');
          }))])]);
    }).catch(function () {});
  };

  // Speed (19 Dec 2026): after the server has accepted an action on one of these lists, the list is read again (a second
  // server wait of about 1.6 s). Until then the old card stayed as it was, with working buttons. Now the card (or the line)
  // of the tapped button is greyed and cannot be tapped again at once. A refused action leaves it as it was. Screen only.
  function after(view) {
    var b = A.lastTap ? A.lastTap() : null;
    return function (x) {
      var c = b && b.closest ? b.closest('li') || b.closest('.card') : null;
      if (c && c.classList) { c.classList.add('settled'); c.setAttribute('inert', ''); }
      return view(x);
    };
  }
  // ---------- owner: remove or put back any violation ----------
  V.violations = function (month) {
    month = typeof month === 'string' ? month : A.todayStr().slice(0, 7);
    run(api('violations', { month: month })).then(function (list) {
      var prev = A.shiftMonth ? A.shiftMonth(month, -1) : null, next = A.shiftMonth ? A.shiftMonth(month, 1) : null;
      var live = list.filter(function (v) { return !v.removed; }).length;
      var cards = [back(), h('h1', {}, 'Violations'), h('p', { class: 'sub' }, (A.MON ? A.MON[+month.slice(5) - 1] + ' ' + month.slice(0, 4) : month) + ': ' + live + ' active, ' + (list.length - live) + ' removed. Remove one given by mistake; a removed one never comes back by itself.')];
      if (prev) cards.push(h('div', { class: 'btns' }, [button('Previous month', 'small', function () { turn(V.violations, prev); }), next && next <= A.todayStr().slice(0, 7) ? button('Next month', 'small', function () { turn(V.violations, next); }) : null]));
      // Owner 27 Dec 2026: mails at 10 AM and 8 PM until he has checked them.
      var unseen = list.filter(function (v) { return v.unseen; });
      if (unseen.length) cards.push(h('div', { class: 'card' }, [h('h2', {}, unseen.length + ' not checked yet'), h('p', { class: 'muted' }, 'You get a mail at 10 AM and 8 PM until you check them. Remove the ones that should not count, then tap below.'),
        h('div', { class: 'btns' }, button('I have checked these', 'primary', function () { return run(api('violationsSeen', { upTo: Math.max.apply(null, unseen.map(function (v) { return Number(v.at); })) }), 'Marked as checked. The mails stop.').then(after(function () { V.violations(month); })); }))]));
      list.forEach(function (v) {
        var note = h('input', { placeholder: v.removed ? 'Why is it put back? (required)' : 'Why is it removed? (required)', maxlength: 200 });
        cards.push(h('div', { class: 'card' }, [h('div', { class: 'row' }, [h('strong', {}, v.name + ' · ' + A.niceDate(v.date)), h('span', { class: 'chip ' + (v.removed ? 'blue' : 'red') }, v.removed ? 'Removed' : v.unseen ? 'New' : 'Active')]),
          h('p', {}, A.RULE_TEXT[v.rule] || v.rule), v.note ? h('p', { class: 'muted' }, v.note) : null, note,
          h('div', { class: 'btns' }, v.removed
            ? button('Put back', '', function () { return run(api('restoreViolation', { id: v.id, note: note.value }), 'Put back.').then(after(function () { V.violations(month); })); })
            : button('Remove violation', 'good', function () { return run(api('removeViolation', { id: v.id, note: note.value }), 'Removed.').then(after(function () { V.violations(month); })); }))]));
      });
      if (!list.length) cards.push(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No violations in this month.')));
      show(cards);
    }).catch(function () {});
  };

  // ---------- GJ Points (owner 21 Dec 2026) ----------
  V.recordpoint = function () {
    run(api('pointItems')).then(function (d) {
      var who = h('select', {}, d.people.map(function (p) { return h('option', { value: p.id }, p.name); }));
      var item = h('select', {}, d.items.map(function (g) { return h('option', { value: g.key }, g.item + ' — ' + g.points + (g.points === 1 ? ' point' : ' points') + (g.grace ? ' (grace ' + g.grace + ' / month)' : '')); }));
      var note = h('textarea', { placeholder: 'What happened: laptop, job, bill number, customer (required)', maxlength: 300 }), date = h('input', { type: 'date', value: A.todayStr(), max: A.todayStr() });
      var out = h('div', {});
      show([back(), h('h1', {}, 'Record a point'), h('p', { class: 'sub' }, 'Only with proof. 5 points in a month make one violation. Inside an item\'s grace it is only noted. The person is told at once and can ask you within 24 hours.'),
        h('div', { class: 'card' }, [field('Staff member', who), field('Item', item), field('Date (last 7 days)', date), field('Note', note),
          h('div', { class: 'btns' }, button('Record', 'primary', function () {
            return run(api('recordPoint', { personId: who.value, item: item.value, note: note.value, date: date.value })).then(function (r) {
              out.replaceChildren(h('div', { class: 'result ' + (r.status === 'grace' ? 'green' : 'red') }, r.status === 'grace' ? 'Noted inside the grace: 0 points. This month: ' + r.total + ' points.' : '+' + r.points + (r.points === 1 ? ' point' : ' points') + '. This month: ' + r.total + ' points.'));
              note.value = '';
            });
          })), out])]);
    }).catch(function () {});
  };
  V.pointslist = function (month) {
    month = typeof month === 'string' ? month : A.todayStr().slice(0, 7);
    run(api('points', { month: month })).then(function (d) {
      var boss = state.me.role !== 'staff';
      var prev = A.shiftMonth(month, -1), next = A.shiftMonth(month, 1);
      var cards = [back(), h('h1', {}, boss ? 'GJ Points' : 'My GJ Points'), h('p', { class: 'sub' }, A.MON[+month.slice(5) - 1] + ' ' + month.slice(0, 4) + '. Each ' + d.step + ' points in a month make one violation (5, 10, 15). Points start at 0 every month.' + (boss ? '' : ' A point you think is wrong: tell Aakash within 24 hours.')),
        h('div', { class: 'btns' }, [button('Previous month', 'small', function () { turn(V.pointslist, prev); }), next <= A.todayStr().slice(0, 7) ? button('Next month', 'small', function () { turn(V.pointslist, next); }) : null])];
      if (d.people.length) cards.push(h('div', { class: 'card' }, h('ul', { class: 'list' }, d.people.map(function (t) {
        return h('li', {}, h('div', { class: 'row' }, [h('strong', {}, boss ? t.name : 'This month'), h('span', { class: 'chip ' + (t.total >= 5 ? 'red' : t.total ? 'amber' : 'green') }, t.total + ' points' + (t.violations ? ' · ' + t.violations + ' violation' + (t.violations > 1 ? 's' : '') : ''))]));
      }))));
      d.rows.forEach(function (r) {
        var removed = r.status === 'removed', note = boss && !removed ? h('input', { placeholder: 'Why is it removed? (required)', maxlength: 200 }) : null;
        cards.push(h('div', { class: 'card' + (removed ? ' muted' : '') }, [h('div', { class: 'row' }, [h('strong', {}, (boss ? r.name + ' · ' : '') + A.niceDate(r.date)),
            h('span', { class: 'chip ' + (removed ? 'blue' : r.status === 'grace' ? 'green' : 'red') }, removed ? 'Removed' : r.status === 'grace' ? 'Grace (0)' : '+' + r.points)]),
          h('p', {}, r.item), r.note ? h('p', { class: 'muted' }, r.note) : null, removed && r.removeNote ? h('p', { class: 'muted' }, 'Removed: ' + r.removeNote) : null,
          note, note ? h('div', { class: 'btns' }, A.confirmButton('Remove point', '', 'Tap again to remove this point', function () {
            return run(api('removePoint', { id: r.id, note: note.value }), 'Removed.').then(after(function () { V.pointslist(month); }));
          })) : null]));
      });
      if (!d.rows.length) cards.push(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No points in this month.')));
      show(cards);
    }).catch(function () {});
  };

  // ---------- owner: Sunday duty hours ----------
  V.sunday = function () {
    run(api('getSettings')).then(function (s) {
      var st = h('input', { type: 'time', value: s.settings.sundayDutyStart || '12:00' }), en = h('input', { type: 'time', value: s.settings.sundayDutyEnd || '17:00' });
      var s0 = st.value, e0 = en.value; // as stored on the server (the server uses the same defaults)
      // 21 Dec 2026. Bug: the start was always saved first and the server checks it against the end STORED then, so moving the
      // hours past the old end (12:00–17:00 -> 18:00–20:00) was refused ("The Sunday end must be after the start"). Now the end
      // goes first when the new start is not before the stored end. Speed: only a changed time is sent (one server wait, not two).
      function sundaySave() {
        var s1 = st.value, e1 = en.value, both = s1 === s0 && e1 === e0;
        var calls = [];
        if (both || s1 !== s0) calls.push({ key: 'sundayDutyStart', value: s1 });
        if (both || e1 !== e0) calls.push({ key: 'sundayDutyEnd', value: e1 });
        if (calls.length === 2 && !(s1 < e0)) calls.reverse();
        return calls.reduce(function (p, c, i) { return p.then(function () { return run(api('setSetting', c), i === calls.length - 1 ? 'Saved.' : ''); }); }, Promise.resolve()).then(V.sunday);
      }
      show([back(), h('h1', {}, 'Sunday duty hours'), h('p', { class: 'sub' }, 'On Sundays these hours apply to everyone who works that Sunday (roster Sundays off are not affected). Late, early, absent and leave notice on a Sunday are counted from these hours.'),
        h('div', { class: 'card' }, [field('Start', st), field('End', en), h('div', { class: 'btns' }, button('Save', 'primary', sundaySave))])]);
    }).catch(function () {});
  };

  // ---------- shop-closed days (owner) ----------
  V.closed = function () {
    run(api('getSettings')).then(function (s) {
      var list = []; try { list = JSON.parse(s.settings.closedDays || '[]') || []; } catch (e) { list = []; }
      list.sort();
      var day = h('input', { type: 'date' });
      function save(next) { return run(api('setSetting', { key: 'closedDays', value: next }), 'Saved.').then(V.closed); }
      show([back(), h('h1', {}, 'Shop-closed days'), h('p', { class: 'sub' }, 'Days the whole shop is closed (festival, shutdown). Nobody is marked absent, and a leave on such a day uses no quota, also when the day is added later.'),
        h('div', { class: 'card' }, [field('Add a closed day', day), h('div', { class: 'btns' }, button('Add', 'primary', function () {
          if (!day.value) { A.toast('Pick a date.'); return Promise.resolve(); }
          return save(list.indexOf(day.value) === -1 ? list.concat([day.value]) : list);
        }))]),
        h('div', { class: 'card' }, list.length ? h('ul', { class: 'list' }, list.map(function (d) {
          return h('li', {}, h('div', { class: 'row' }, [h('strong', {}, A.niceDate(d)), button('Remove', 'small', function () { return save(list.filter(function (x) { return x !== d; })); })]));
        })) : h('p', { class: 'muted' }, 'No closed days.'))]);
    }).catch(function () {});
  };

  // ---------- phones (owner) ----------
  V.phones = function () {
    run(api('devices')).then(function (list) {
      var live = list.filter(function (d) { return d.status === 'approved' || d.status === 'pending'; });
      show([back(), h('h1', {}, 'Phones'), h('p', { class: 'sub' }, 'One approved phone per person. Remove a phone when it is lost, sold or the person has left. A removed phone can never sign in again.'),
        h('div', { class: 'card' }, live.length ? h('ul', { class: 'list' }, live.map(function (d) {
          return h('li', {}, [h('div', { class: 'row' }, [h('strong', {}, d.name), h('span', { class: 'chip ' + (d.status === 'approved' ? 'green' : 'amber') }, d.status === 'approved' ? 'Approved' : 'Waiting')]),
            h('div', { class: 'muted' }, (d.label || 'Phone') + ' · asked ' + A.niceDate(new Date(d.requestedAt + 19800000).toISOString().slice(0, 10))),
            d.status === 'approved' ? h('div', { class: 'btns' }, A.confirmButton('Remove this phone', 'danger', 'Tap again: ' + d.name + ' will not be able to use this phone', function () { return run(api('decideDevice', { id: d.id, approve: false }), 'Phone removed.').then(after(V.phones)); })) : null]);
        })) : h('p', { class: 'muted' }, 'No phones yet.'))]);
    }).catch(function () {});
  };

  // ---------- leave form for someone else (Aakash entry, or Varun override) ----------
  function leaveFor(title, sub, action, extra) {
    run(api('incidentItems')).then(function (d) {
      var people = d.people.slice();
      var who = h('select', {}, people.map(function (p) { return h('option', { value: p.id }, p.name); }));
      var from = h('input', { type: 'date', value: A.todayStr() }), to = h('input', { type: 'date', value: A.todayStr() });
      var kind = h('select', {}, [h('option', { value: 'full' }, 'Full day(s)'), h('option', { value: 'half' }, 'Half day')]), half = h('input', { type: 'time', value: '09:30' });
      var reason = h('select', {}, state.me.reasons.map(function (r) { return h('option', { value: r }, r); })), text = h('textarea', { placeholder: 'Reason, for example "Called – emergency"', maxlength: 200 });
      var called = extra ? null : h('input', { type: 'time' });
      var over = extra ? h('textarea', { placeholder: 'Why are you overriding the rule? (required, shown in the month report)', maxlength: 300 }) : null, out = h('div', {});
      function dates() { var a = []; for (var x = from.value; x && x <= (kind.value === 'half' ? from.value : to.value) && a.length < 62; x = A.addDays(x, 1)) a.push(x); return a; }
      show([back(), h('h1', {}, title), h('p', { class: 'sub' }, sub), h('div', { class: 'card' }, [field('Staff member', who), field('Type', kind), field('First day', from), field('Last day', to),
        field('Half day starts at', half), field('Reason', reason), text, called ? field('If the person phoned: time of the call (notice is counted from it)', called) : null, over ? field('Override reason', over) : null,
        h('div', { class: 'btns' }, button(extra ? 'Approve with override' : 'Enter request', 'primary', function () {
          return run(api(action, { forPersonId: who.value, kind: kind.value, dates: dates(), halfStart: kind.value === 'half' ? half.value : '', reasonCode: reason.value, reasonText: text.value, calledAt: called && called.value ? called.value : undefined, overrideReason: over ? over.value : undefined }))
            .then(function (r) { out.replaceChildren(h('div', { class: 'result green' }, 'Saved: ' + r.status + '. Labelled "entered by ' + state.me.name + '".')); });
        })), out])]);
    }).catch(function () {});
  }
  V.enter = function () { leaveFor('Enter leave for staff', 'Use this when the app was down or the person called. Every rule still applies.', 'submitLeave', false); };
  V.override = function () {
    leaveFor('Override a rule: leave', state.me.role === 'owner' ? 'Only you and Aakash can do this; staff cannot. It skips the clash and restriction rules, is logged, and shows in the month report.'
      : 'Only you and Varun can do this; staff cannot. Use it when two people must be away at the same time (for example both from Calls). It skips the clash rule only: Varun’s restrictions still apply. Varun is told, and it shows in the month report.', 'overrideLeave', true);
  };
  // Owner 12 Dec 2026: a late arrival / early leaving that the clash rule would stop, entered by Aakash or Varun.
  V.overrideshort = function () {
    run(api('incidentItems')).then(function (d) {
      var who = h('select', {}, d.people.map(function (p) { return h('option', { value: p.id }, p.name); }));
      var kind = h('select', {}, [h('option', { value: 'early' }, 'Leaving early'), h('option', { value: 'late' }, 'Coming late')]);
      var day = h('input', { type: 'date', value: A.todayStr() }), at = h('input', { type: 'time' });
      var over = h('textarea', { placeholder: 'Why both may be away at the same time (required, shown to Varun / Aakash)', maxlength: 300 }), out = h('div', {});
      show([back(), h('h1', {}, 'Override a rule: late / early'), h('p', { class: 'sub' }, 'Only Aakash and Varun can do this; staff cannot. It gives the time even if someone else from the same team is away then. ' +
          (state.me.role === 'owner' ? 'It is logged and Aakash is told.' : 'Varun’s restricted times still apply. It is logged and Varun is told.')),
        h('div', { class: 'card' }, [field('Staff member', who), field('Type', kind), field('Date', day), field('Time (leaves at / arrives by)', at), field('Override reason', over),
          h('div', { class: 'btns' }, button('Approve with override', 'primary', function () {
            if (!at.value) { A.toast('Enter the time.'); return; }
            return run(api('overrideShort', { forPersonId: who.value, kind: kind.value, date: day.value, time: at.value, overrideReason: over.value }))
              .then(function () { out.replaceChildren(h('div', { class: 'result green' }, 'Approved: ' + who.selectedOptions[0].textContent + (kind.value === 'late' ? ' comes by ' : ' leaves at ') + at.value + '. They are notified.')); });
          })), out])]);
    }).catch(function () {});
  };

  // Owner 24 Nov 2026 (from 1 Dec 2026): excuse a late-informed leave. Proof: ill / family emergency informed 1-2 hours before
  // duty with the ORIGINAL proof seen = emergency leave. Accident / real emergency = no violation at all (also for an absence).
  function excButtons(r, why) {
    var btns = [], mark = function (kind, msg) { return function () { return run(api('markLeaveException', { id: r.id, kind: kind, note: why.value }), msg).then(after(function () { V.leaves(); })); }; };
    var unannounced = r.type === 'Unannounced' || /^Absent/.test(r.status);
    if (!r.proofRuleHours && !r.noticeException) return null; // the rules of 1 Dec 2026 on only
    if (!r.noticeException && r.type === 'Unannounced' && !/^Absent/.test(r.status) && r.proofRuleHours && (r.reasonCode === 'Sick' || r.reasonCode === 'Family emergency') && r.noticeHours >= r.proofRuleHours)
      btns.push(A.confirmButton('Original proof seen', 'good', 'Tap again: counts as an emergency leave, the violation is removed', mark('proof', 'Marked: original proof seen.')));
    if (r.noticeException !== 'accident' && (unannounced || r.noticeException === 'proof'))
      btns.push(A.confirmButton('Accident / real emergency', '', 'Tap again: no notice rule and no violation for this leave', mark('accident', 'Marked as an exception.')));
    if (r.noticeException && state.me.role === 'owner') btns.push(A.confirmButton('Take the mark back', 'danger', 'Tap again to take it back', mark('', 'Taken back.')));
    return btns.length ? h('div', { class: 'btns' }, btns) : null;
  }
  // ---------- staff leaves: cancel or shorten (Aakash / Varun) ----------
  V.leaves = function () {
    run(api('staffLeaves')).then(function (list) {
      var today = A.todayStr();
      var cards = [back(), h('h1', {}, 'Staff leaves'), h('p', { class: 'sub' }, 'Running, coming and waiting leaves of the last week onwards. A leave that has not started is cancelled as a whole. A leave that is running is shortened: the days already taken stay as leave.')];
      if (!list.length) cards.push(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No leaves.')));
      list.forEach(function (r) {
        if (r.personId === state.me.id) return; // nobody decides on their own leave
        var why = h('input', { placeholder: 'Reason (required)', maxlength: 120 });
        var running = r.dates[0] < today && r.dates[r.dates.length - 1] >= today, over = r.dates[r.dates.length - 1] < today;
        cards.push(h('div', { class: 'card' }, [h('div', { class: 'row' }, [h('strong', {}, r.name), A.statusChip(r.status, r.waitingFor)]),
          h('p', {}, A.niceDates(r.dates) + (r.kind === 'half' ? ' · half day ' + r.halfStart : '') + ' · ' + r.type),
          h('p', { class: 'muted' }, r.reasonCode + ': ' + r.reasonText + (r.enteredBy ? ' · entered by ' + r.enteredBy : '')),
          r.noticeException ? h('p', {}, h('span', { class: 'chip green' }, (r.noticeException === 'proof' ? 'Original proof seen' : 'Accident / real emergency: no violation') + (r.exceptionNote ? ' · ' + r.exceptionNote : ''))) : null, why,
          excButtons(r, why),
          h('div', { class: 'btns' }, A.confirmButton(running ? 'End this leave today' : over ? 'Cancel this past leave' : 'Cancel this leave', 'danger',
            running ? 'Tap again: the days already taken stay, the rest is given back' : 'Tap again to cancel ' + A.niceDates(r.dates) + ' for ' + r.name,
            function () { return run(api('cancelLeave', { id: r.id, reason: why.value })).then(after(function (x) { A.toast(x.dates ? 'Shortened to ' + A.niceDates(x.dates) + '.' : 'Cancelled.'); V.leaves(); })); }))]));
      });
      show(cards);
    }).catch(function () {});
  };

  // ---------- calendar ----------
  V.calendar = function (m) {
    m = m || month();
    run(api('calendar', { month: m })).then(function (c) {
      var rows = c.days.map(function (d) {
        var names = d.entries.map(function (e) { return e.name + (e.kind === 'roster' ? ' (roster)' : e.kind === 'half' ? ' (half)' : '') + (e.status && e.status !== 'Approved' && e.status !== 'Recorded' ? ' [' + e.status + ']' : ''); });
        var li = h('li', { style: d.risk.length ? 'background:#fde8e8;margin:0 -8px;padding:10px 8px;border-radius:8px' : '' }, [
          h('div', { class: 'row' }, [h('strong', {}, A.niceDate(d.date) + (d.sunday ? ' · Sunday ' + d.sunday : '')), d.risk.length ? h('span', { class: 'chip red wrap' }, 'Clash risk: ' + d.risk.join(', ')) : null]),
          names.length ? h('div', { class: 'muted' }, names.join(', ')) : null]);
        d.restrictions.forEach(function (r) { li.appendChild(h('div', { class: 'chip amber', style: 'margin-top:4px' }, 'Restricted: ' + r.note)); });
        return li;
      });
      show([back(), h('h1', {}, 'Calendar'), h('p', { class: 'sub' }, monthName(m) + ' · red days: a group is at its minimum, the next request will be refused.'), monthNav(m, V.calendar), h('div', { class: 'card' }, h('ul', { class: 'list' }, rows))]);
    }).catch(function () {});
  };

  // ---------- month report ----------
  V.report = function (m) {
    m = m || month();
    run(api('monthReport', { month: m })).then(function (r) {
      var cards = [back(), h('h1', {}, 'Month report'), h('p', { class: 'sub' }, monthName(m) + (r.locked ? ' · Locked' : ' · Live, not locked')), monthNav(m, V.report)];
      if (r.damaged && r.damaged.length) cards.push(h('div', { class: 'warn' }, 'The locked result of ' + r.damaged.length + ' person(s) cannot be read (' + r.damaged.join(', ') + '): a cell in the MonthSheet tab was changed by hand. They are not shown below.'));
      r.people.forEach(function (p) {
        cards.push(h('div', { class: 'card' }, [h('div', { class: 'row' }, [h('strong', {}, p.name), h('span', { class: 'chip ' + (p.ladder.notice ? 'red' : p.ladder.bonusLost ? 'amber' : 'green') }, p.ladder.violations + ' violation(s)')]),
          h('p', { class: 'muted' }, 'Leaves ' + p.leaves.total + ' / ' + p.leaves.free + ' · Emergencies ' + p.leaves.emergencies + ' · Bank used ' + p.bank.used + ' min' + (p.bank.beyond ? ' (+' + p.bank.beyond + ' beyond)' : '')),
          p.leaves.days && p.leaves.days.length ? h('p', {}, [h('strong', {}, 'Leave dates: '), A.leaveDaysLine(p.leaves.days)]) : null,
          p.wouldBeDeducted ? h('p', {}, (p.onPayroll ? 'Would be deducted (estimate): Rs ' : 'If on payroll: Rs ') + p.wouldBeDeducted.total) : null,
          p.wouldBeDeducted && p.wouldBeDeducted.lines.length ? h('ul', { class: 'list' }, p.wouldBeDeducted.lines.map(function (l) { return h('li', { class: 'muted' }, l); })) : null,
          r.locked ? null : button('Open ' + p.name + '’s month', 'small', function () { A.go('month', { personId: p.personId, month: m, back: function () { open('report', m); } }); })]));
      });
      if (r.overrides.length) cards.push(h('div', { class: 'card' }, [h('h2', {}, 'Overrides'), h('ul', { class: 'list' }, r.overrides.map(function (o) { return h('li', {}, (o.name || o.personId) + ': ' + o.dates.join(', ') + ' — ' + o.reason); }))]));
      if (r.locked) {
        var who = h('select', {}, r.people.map(function (p) { return h('option', { value: p.personId }, p.name); })), note = h('textarea', { placeholder: 'Correction (a new logged entry; the locked result does not change)' });
        cards.push(h('div', { class: 'card' }, [h('h2', {}, 'Corrections'), r.corrections.length ? h('ul', { class: 'list' }, r.corrections.map(function (c) { return h('li', {}, c.name + ': ' + c.note + ' (' + c.by + ')'); })) : h('p', { class: 'muted' }, 'None.'),
          who, h('div', { style: 'height:8px' }), note, h('div', { class: 'btns' }, button('Add correction', '', function () { return run(api('addCorrection', { month: m, personId: who.value, note: note.value }), 'Added.').then(function () { V.report(m); }); }))]));
      } else if (m < month()) {
        var done = r.lockConfirmedBy || [];
        cards.push(h('div', { class: 'card' }, [h('p', {}, 'This month has ended. Aakash and Varun both confirm the report; then it is locked. Locking freezes the result; later changes become logged corrections.'),
          done.length ? h('p', { class: 'muted' }, 'Confirmed by ' + done.join(', ') + '. Waiting for the other approver.') : null,
          button((done.length ? 'Confirm and lock ' : 'Confirm ') + monthName(m), 'primary', function () {
            return run(api('lockMonth', { month: m })).then(function (x) { A.toast(x.locked ? 'Locked.' : 'Confirmed. Waiting for ' + x.waitingFor.join(' / ') + '.'); V.report(m); });
          })]));
      }
      cards.push(h('p', { class: 'muted' }, 'Estimate as per company rules. Final salary is decided by management.'));
      show(cards);
    }).catch(function () {});
  };

  // ---------- restrictions ----------
  V.restrictions = function () {
    run(api('restrictions')).then(function (d) {
      var from = h('input', { type: 'date' }), to = h('input', { type: 'date' }), note = h('input', { placeholder: 'For example: Peak sales season', maxlength: 80 });
      var rule = h('select', {}, [h('option', { value: 'no-leave' }, 'No leave'), h('option', { value: 'violation' }, 'Leave allowed, counts as 1 violation')]);
      // Owner 30 Nov 2026: only part of each day (a meeting): nobody may be away in it at all.
      var fromT = h('input', { type: 'time' }), toT = h('input', { type: 'time' });
      var ticks = d.people.map(function (n) { var cb = h('input', { type: 'checkbox', class: 'tick' }); cb.checked = n !== 'Anita' && n !== 'Muskan'; return { name: n, cb: cb }; });
      var cards = [back(), h('h1', {}, 'Restrictions'), h('p', { class: 'sub' }, 'Blackout dates, or a time of the day when nobody may be away. They show on the apply form before dates are picked. A "No leave" restriction cannot be approved by Aakash; only Varun can override it.')];
      cards.push(h('div', { class: 'card' }, [h('h2', {}, 'New restriction'), field('From', from), field('To', to), field('Note', note), field('Rule', rule),
        h('p', { class: 'muted', style: 'margin:10px 0 0' }, 'Only part of the day (for example a meeting)? Fill both times. Then nobody may be away in that time: no leave, no late arrival or early leaving, no going out. Leave both empty for the whole day.'),
        h('div', { class: 'row', style: 'gap:10px' }, [field('From time', fromT), field('To time', toT)]), h('label', {}, 'Applies to'),
        h('div', {}, ticks.map(function (t) { return h('label', { style: 'font-weight:400;margin:6px 0' }, [t.cb, t.name]); })),
        h('div', { class: 'btns' }, button('Add restriction', 'primary', function () {
          return run(api('saveRestriction', { from: from.value, to: to.value, note: note.value, rule: rule.value, fromTime: fromT.value, toTime: toT.value, appliesTo: ticks.filter(function (t) { return t.cb.checked; }).map(function (t) { return t.name; }) }), 'Added.').then(V.restrictions);
        }))]));
      d.list.slice().reverse().forEach(function (r) {
        cards.push(h('div', { class: 'card' }, [h('div', { class: 'row' }, [h('strong', {}, A.niceDate(r.from) + ' – ' + A.niceDate(r.to)), h('span', { class: 'chip ' + (r.on === false ? 'blue' : 'amber') }, r.on === false ? 'Off' : 'On')]),
          h('p', {}, r.note + ' · ' + (r.fromTime ? 'Nobody away ' + r.fromTime + '\u2013' + r.toTime : r.rule === 'no-leave' ? 'No leave' : 'Leave = 1 violation')), h('p', { class: 'muted' }, 'Applies to: ' + (r.appliesTo ? r.appliesTo.join(', ') : 'all staff except Anita and Muskan')),
          button(r.on === false ? 'Switch on' : 'Switch off', 'small', function () { return run(api('saveRestriction', Object.assign({}, r, { on: r.on === false })), 'Saved.').then(after(V.restrictions)); })]));
      });
      show(cards);
    }).catch(function () {});
  };

  // ---------- shop location ----------
  V.shop = function () {
    var out = h('div', {});
    show([back(), h('h1', {}, 'Set shop location'), h('p', { class: 'sub' }, 'Stand inside the shop. The app reads the location for a few seconds and saves the average. Check-ins more than about 50 m away are flagged.'),
      h('div', { class: 'card' }, [button('Set shop location now', 'primary', function () {
        var samples = [], i = 0;
        function next() {
          return A.position().then(function (p) { if (p.lat !== undefined) samples.push(p); out.replaceChildren(h('p', { class: 'muted' }, 'Reading ' + (++i) + ' of 5…')); if (i < 5) return new Promise(function (ok) { setTimeout(ok, 1200); }).then(next); });
        }
        return next().then(function () {
          if (!samples.length) {
            out.replaceChildren(h('div', { class: 'warn' }, 'This phone did not give its location. Allow Location for this app (phone Settings, or the lock icon in the address bar), switch on GPS, and try again.'));
            var e = new Error('Location is switched off or not allowed on this phone.'); e.code = 'BLOCKED'; A.toast(e.message, true); throw e;
          }
          return run(api('setShopPoint', { samples: samples }));
        }).then(function (r) {
          out.replaceChildren(h('div', { class: 'result green' }, 'Saved: ' + r.lat.toFixed(5) + ', ' + r.lng.toFixed(5) + ' (' + samples.length + ' readings).'));
        });
      }), out, h('p', { class: 'muted', style: 'margin-top:10px' }, 'Indoor phone location can be off by 20–100 m. The check-in photo is the stronger proof.')])]);
  };

  // ---------- owner: disputes ----------
  V.disputes = function () {
    run(api('disputes')).then(function (list) {
      var cards = [back(), h('h1', {}, 'Disputes'), h('p', { class: 'sub' }, list.length ? list.length + ' open' : 'No open disputes.')];
      list.forEach(function (v) {
        var note = h('input', { placeholder: 'Your decision note (required)', maxlength: 200 });
        cards.push(h('div', { class: 'card' }, [h('strong', {}, v.name + ' · ' + A.niceDate(v.date)), h('p', {}, (A.RULE_TEXT[v.rule] || v.rule) + (v.note ? ' — ' + v.note : '')), h('p', { class: 'muted' }, 'Says: ' + v.text), note,
          h('div', { class: 'btns' }, [button('Uphold', '', function () { return run(api('decideDispute', { id: v.id, uphold: true, note: note.value }), 'Upheld.').then(after(V.disputes)); }),
            button('Remove violation', 'good', function () { return run(api('decideDispute', { id: v.id, uphold: false, note: note.value }), 'Removed.').then(after(V.disputes)); })])]));
      });
      show(cards);
    }).catch(function () {});
  };

  // ---------- owner: people, duty, pay ----------
  V.people = function () {
    run(api('getSettings')).then(function (s) {
      var cards = [back(), h('h1', {}, 'People, duty times and pay'), h('p', { class: 'sub' }, 'Only you can see and change this. Every change is logged. Salary is used only for the estimate.'),
        button('Add a new person', '', function () { personForm(null); })];
      s.people.forEach(function (p) {
        cards.push(h('div', { class: 'card' }, [h('div', { class: 'row' }, [h('strong', {}, p.name), h('span', { class: 'chip ' + (p.active === false ? 'red' : 'green') }, p.active === false ? 'Inactive' : p.role)]),
          h('p', { class: 'muted' }, p.group + ' · ' + p.dutyStart + '–' + p.dutyEnd + ' · Sunday off: ' + (p.sundayOff === 'every' ? 'every' : (p.sundayOff || []).join(', ') || 'none') + (p.hasPin ? '' : ' · no PIN yet')),
          h('p', { class: 'muted' }, p.pay ? 'Fixed Rs ' + p.pay.fixedSalary + ' · Target allowance Rs ' + p.pay.targetAllowance + ' · Discipline bonus Rs ' + p.pay.disciplineBonus + ' · ' + p.pay.dutyHours + ' h' : 'Salary structure not entered'),
          h('div', { class: 'btns' }, [button('Edit', 'small', function () { personForm(p); }), button('Salary structure', 'small', function () { payForm(p); })])]));
      });
      show(cards);
    }).catch(function () {});
  };
  function personForm(p) {
    p = p || { name: '', group: 'Sales', role: 'staff', dutyStart: '10:00', dutyEnd: '19:00', sundayOff: [1, 2], active: true };
    var name = h('input', { value: p.name }), group = h('input', { value: p.group }), role = h('select', {}, ['staff', 'manager', 'owner'].map(function (r) { return h('option', { value: r }, r); }));
    var ds = h('input', { type: 'time', value: p.dutyStart }), de = h('input', { type: 'time', value: p.dutyEnd }), email = h('input', { type: 'email', value: p.email || '', placeholder: 'For email alerts (optional)' }), phone = h('input', { value: p.phone || '', inputmode: 'numeric' });
    var sun = h('select', {}, [['[1,2]', '1st and 2nd Sunday'], ['[3,4]', '3rd and 4th Sunday'], ['[]', 'No Sunday off'], ['"every"', 'Every Sunday']].map(function (o) { return h('option', { value: o[0] }, o[1]); }));
    // 21 Dec 2026. Bug: a Sunday roster the server accepts but this list does not offer (for example only the 2nd Sunday)
    // left the choice empty and every Save of that person failed. It is now offered as it is, so it stays unless changed.
    var sunNow = JSON.stringify(p.sundayOff);
    if (sunNow && ![].some.call(sun.options, function (o) { return o.value === sunNow; })) {
      sun.appendChild(h('option', { value: sunNow }, Array.isArray(p.sundayOff) ? (p.sundayOff.length ? 'Sundays ' + p.sundayOff.join(', ') + ' off (as now)' : 'No Sunday off') : sunNow));
    }
    role.value = p.role; sun.value = sunNow;
    function tick(label, key) { var cb = h('input', { type: 'checkbox', class: 'tick' }); cb.checked = key === 'active' ? p.active !== false : !!p[key]; return { key: key, cb: cb, el: h('label', { style: 'font-weight:400;margin:6px 0' }, [cb, label]) }; }
    var ticks = [tick('Active', 'active'), tick('No approval needed (recorded only)', 'noApproval'), tick('Clash rules do not block this person', 'noClash'), tick('Not on payroll (no quota or deduction)', 'noQuota')];
    show([button('‹ Back', 'small', function () { open('people'); }), h('h1', {}, p.id ? 'Edit ' + p.name : 'New person'),
      h('div', { class: 'card' }, [field('Name', name), field('Group', group), field('Role', role), field('Duty start', ds), field('Duty end', de), field('Sunday off', sun), field('Email', email), field('Phone', phone)].concat(ticks.map(function (t) { return t.el; })).concat([
        h('div', { class: 'btns' }, button('Save', 'primary', function () {
          var body = { id: p.id, name: name.value, group: group.value, role: role.value, dutyStart: ds.value, dutyEnd: de.value, sundayOff: JSON.parse(sun.value), email: email.value, phone: phone.value };
          ticks.forEach(function (t) { body[t.key] = t.cb.checked; });
          return run(api('savePerson', body), 'Saved.').then(function () { open('people'); });
        }))]))]);
  }
  function payForm(p) {
    var pay = p.pay || { fixedSalary: '', targetAllowance: '', disciplineBonus: 500, dutyHours: 9 };
    function num(v) { return h('input', { type: 'number', inputmode: 'numeric', value: v }); }
    var a = num(pay.fixedSalary), b = num(pay.targetAllowance), c = num(pay.disciplineBonus), d = num(pay.dutyHours);
    show([button('‹ Back', 'small', function () { open('people'); }), h('h1', {}, p.name + ': salary structure'), h('p', { class: 'sub' }, 'Visible only to you, Aakash and ' + p.name + '. Used only for the "would be deducted" estimate.'),
      h('div', { class: 'card' }, [field('Fixed salary (Rs per month)', a), field('Target allowance (Rs)', b), field('Discipline bonus (Rs)', c), field('Duty hours per day', d),
        h('div', { class: 'btns' }, button('Save', 'primary', function () { return run(api('setPay', { personId: p.id, fixedSalary: a.value, targetAllowance: b.value, disciplineBonus: c.value, dutyHours: d.value }), 'Saved.').then(function () { open('people'); }); }))])]);
  }

  // ---------- owner: clash rules, grace table ----------
  V.rules = function () {
    run(api('getSettings')).then(function (s) {
      var cards = [back(), h('h1', {}, 'Clash rules'), h('p', { class: 'sub' }, 'Hard rules: a clashing request cannot be sent. Switching a rule off or on is logged.')];
      s.rules.forEach(function (r) {
        cards.push(h('div', { class: 'card' }, [h('div', { class: 'row' }, [h('strong', {}, r.id + ' · ' + r.label), h('span', { class: 'chip ' + (r.on === false ? 'blue' : 'green') }, r.on === false ? 'Off' : 'On')]),
          h('p', {}, 'At least ' + r.minPresent + ' present of: ' + r.members.join(', ')),
          r.rosterSundayException ? h('p', { class: 'muted' }, 'Sunday exception: roster alone is allowed on Sunday ' + r.rosterSundayException.join(' and ')) : null,
          r.emergencyIfAllPresent ? h('p', { class: 'muted' }, 'Extreme emergency allowed only if present: ' + r.emergencyIfAllPresent.join(' and ')) : null,
          h('div', { class: 'btns' }, [button(r.on === false ? 'Switch on' : 'Switch off', 'small', function () { return run(api('saveRule', Object.assign({}, r, { on: r.on === false })), 'Saved.').then(after(function (x) { if (x.rejected && x.rejected.length) A.toast(x.rejected.length + ' approved leave(s) now clash and were marked Rejected – clash.', true); V.rules(); })); }),
            button('Change people', 'small', function () { ruleForm(r, s.people); })])]));
      });
      show(cards);
    }).catch(function () {});
  };
  function ruleForm(r, people) {
    var staff = people.filter(function (p) { return p.role === 'staff' && p.active !== false; });
    var ticks = staff.map(function (p) { var cb = h('input', { type: 'checkbox', class: 'tick' }); cb.checked = r.members.indexOf(p.name) !== -1; return { name: p.name, cb: cb }; });
    var gone = r.members.filter(function (m) { return !staff.some(function (p) { return p.name === m; }); });
    var min = h('input', { type: 'number', inputmode: 'numeric', min: 1, value: r.minPresent, style: 'max-width:90px' });
    show([button('‹ Back', 'small', function () { V.rules(); }), h('h1', {}, r.id + ' · ' + r.label), h('p', { class: 'sub' }, 'Who is in this group, and how many of them must be present. Every change is logged. When someone leaves the shop, take them out here, otherwise the group cannot take leave.'),
      gone.length ? h('div', { class: 'warn', style: 'margin:0 0 12px' }, 'No longer active: ' + gone.join(', ') + '. Saving removes them from this rule.') : null,
      h('div', { class: 'card' }, [h('label', {}, 'People in this rule')].concat(ticks.map(function (t) { return h('label', { style: 'font-weight:400;margin:6px 0' }, [t.cb, t.name]); }))
        .concat([field('At least this many must be present', min), h('div', { class: 'btns' }, button('Save rule', 'primary', function () {
          var members = ticks.filter(function (t) { return t.cb.checked; }).map(function (t) { return t.name; });
          var extra = (r.emergencyIfAllPresent || []).filter(function (n) { return staff.some(function (p) { return p.name === n; }); });
          return run(api('saveRule', Object.assign({}, r, { members: members, minPresent: +min.value, emergencyIfAllPresent: extra.length ? extra : null })), 'Saved.').then(function (x) {
            if (x.rejected && x.rejected.length) A.toast(x.rejected.length + ' approved leave(s) now clash and were marked Rejected – clash.', true);
            V.rules();
          });
        }))]))]);
  }
  V.grace = function () {
    run(api('getSettings')).then(function (s) {
      var rows = s.graceTable.map(function (g) {
        var n = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: 31, step: 1, value: g.grace, style: 'max-width:90px' });
        var per = h('select', { style: 'max-width:170px' }, [h('option', { value: 'month' }, 'per month'), h('option', { value: 'quarter' }, 'per quarter')]); per.value = g.per;
        return { g: g, n: n, per: per, el: h('li', {}, [h('strong', {}, g.item), h('div', { class: 'row', style: 'margin-top:6px' }, [n, per])]) };
      });
      show([back(), h('h1', {}, 'Grace table'), h('p', { class: 'sub' }, 'How many times each item is only noted before it becomes a violation. 0 = no grace.'),
        h('div', { class: 'card' }, [h('ul', { class: 'list' }, rows.map(function (r) { return r.el; })), h('div', { class: 'btns' }, button('Save grace table', 'primary', function () {
          return run(api('setSetting', { key: 'graceTable', value: rows.map(function (r) { return Object.assign({}, r.g, { grace: +r.n.value, per: r.per.value }); }) }), 'Saved.');
        }))])]);
    }).catch(function () {});
  };
})();
