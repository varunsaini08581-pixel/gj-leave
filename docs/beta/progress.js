/* GJ Leave & Attendance - progress: level, XP, streak and badges (read-only).
   Loaded after the main screens. Never holds up a screen: everything here is filled in after it is shown. */
(function () {
  'use strict';
  var A = window.GJApp; if (!A) return;
  var h = A.h, api = A.api, state = A.state, I = A.I || function () { return null; };
  var cache = null, cacheAt = 0, inflight = null, TTL = 5 * 60000;
  var BADGE_ICON = { onTime: 'clock', perfectWeek: 'star', streak10: 'flame', streak20: 'trophy', excellence: 'medal', milestone: 'target', improved: 'up-trend' };
  var NAME_ICON = { 'On-Time Star': 'clock', 'Perfect Week': 'star', 'Reliability Streak': 'flame', 'Consistency Champion': 'trophy', 'Attendance Excellence': 'medal', 'Monthly Milestone': 'target', 'Improvement Champion': 'up-trend' };

  /** One request at a time; the answer is kept for 5 minutes (the Today screen refreshes often). */
  function load(force) {
    if (!force && cache && Date.now() - cacheAt < TTL && cache.who === state.me.id) return Promise.resolve(cache.data);
    // While a screen is first drawn from the copy kept on this phone, the "answer" is that copy, or nothing at all. It must never be
    // taken for the request under way: without a kept copy the screen then waited for ever (Aakash / Varun, 17 Dec 2026).
    if (state.cachePass && state.cachePass === state.gen) return api('progress');
    if (inflight) return inflight;
    var who = state.me.id;
    inflight = api('progress').then(function (d) { cache = { who: who, data: d }; cacheAt = Date.now(); inflight = null; return d; }, function (e) { inflight = null; throw e; });
    return inflight;
  }
  function pct(me) { return me.levelTo ? Math.max(3, Math.min(100, (me.xp - me.levelFrom) / (me.levelTo - me.levelFrom) * 100)) : 100; }
  function xpBar(me) {
    return h('div', { class: 'xp' }, [h('div', { class: 'xp-row' }, [h('span', {}, me.xp + ' XP'), h('span', { class: 'faint' }, me.levelTo ? (me.levelTo - me.xp) + ' XP to ' + me.nextName : 'Top level')]),
      h('div', { class: 'bar xpbar' }, h('span', { style: 'width:' + pct(me) + '%' }))]);
  }
  function levelBadge(level, cls) { return h('span', { class: 'badge-lv ' + (cls || '') }, [h('small', {}, 'LV'), String(level)]); }
  function streakChip(n) { return h('span', { class: 'streak' + (n ? '' : ' zero') }, [I('flame', 16), n + (n === 1 ? ' day' : ' days')]); }

  /** Small card on Today (staff) and My month. The slot stays empty if anything goes wrong. */
  function mini(slot) {
    if (!state.me || state.me.role !== 'staff') return;
    slot.appendChild(h('div', { class: 'card prog-mini' }, h('div', { class: 'skel', style: 'height:58px' })));
    // After the screen is painted and the browser is idle: the progress never competes with Today.
    // Same idle moment as the other screens' prefetch: both reads go to the server as one request.
    var later = A.whenIdle || window.requestIdleCallback || function (f) { return setTimeout(f, 200); };
    later(function () { fill(slot); }, { timeout: 1500 });
  }
  function fill(slot) {
    if (state.cachePass) { setTimeout(function () { fill(slot); }, 50); return; }
    load().then(function (d) {
      var me = d && d.me; if (!me) { slot.replaceChildren(); return; }
      var card = h('button', { type: 'button', class: 'card prog-mini', onclick: function () { open('me'); } }, [
        h('div', { class: 'item' }, [levelBadge(me.level), h('div', { class: 'grow' }, [h('div', { class: 't one' }, me.levelName), xpBar(me)]), streakChip(me.streak)])]);
      slot.replaceChildren(card);
    }).catch(function () { slot.replaceChildren(); });
  }

  function open(which) { if (window.GJOpen) window.GJOpen(which === 'team' ? 'progressTeam' : 'progressMe'); }

  function backBtn() { return A.button('‹ Back', 'tiny back', function () { A.go('more'); }); }

  /** Draws only while the person is still on the screen that asked: a late answer must not paint over another tab. */
  function here() { var g = state.gen; return function () { return g === state.gen; }; }

  A.VIEWS.progressMe = function () {
    var still = here();
    load(true).then(function (d) {
      if (!still()) return;
      var me = d.me;
      if (!me) { A.VIEWS.progressTeam(); return; }
      var dots = h('div', { class: 'dots' }, me.last14.map(function (k) { return h('span', { class: 'pd ' + k, title: k }); }));
      var earned = me.badges.filter(function (b) { return b.earned; }).length;
      A.show([backBtn(), h('h1', {}, 'My progress'),
        h('div', { class: 'hero prog-hero' }, [h('div', { class: 'item' }, [levelBadge(me.level, 'xl'), h('div', { class: 'grow' }, [h('div', { class: 'label' }, 'Level ' + me.level), h('div', { class: 'state' }, me.levelName)])]),
          xpBar(me)]),
        h('div', { class: 'tiles' }, [
          h('div', { class: 'tile' }, [I('flame', 18), h('div', { class: 'v' }, String(me.streak)), h('div', { class: 'k' }, 'Day streak')]),
          h('div', { class: 'tile' }, [I('trophy', 18), h('div', { class: 'v' }, String(me.bestStreak)), h('div', { class: 'k' }, 'Best streak')]),
          h('div', { class: 'tile' }, [I('award', 18), h('div', { class: 'v' }, earned + '/' + me.badges.length), h('div', { class: 'k' }, 'Badges')])]),
        h('div', { class: 'card' }, [h('h2', {}, [I('calendar', 18), 'Last 14 days']), dots,
          h('div', { class: 'legend' }, [h('span', {}, [h('i', { class: 'pd good' }), 'On time, full day']), h('span', {}, [h('i', { class: 'pd ok' }), 'Approved late / early']),
            h('span', {}, [h('i', { class: 'pd bad' }), 'Missed']), h('span', {}, [h('i', { class: 'pd off' }), 'Off / leave'])])]),
        h('div', { class: 'card' }, [h('h2', {}, [I('target', 18), 'This month']),
          h('div', { class: 'facts three' }, [h('div', { class: 'fact' }, [h('b', {}, me.month.good + ' / ' + me.month.workingDays), 'perfect days']), h('div', { class: 'fact' }, [h('b', {}, String(me.month.onTime)), 'on-time days']),
            h('div', { class: 'fact' }, [h('b', {}, String(me.month.perfectWeeks)), 'perfect weeks'])])]),
        h('div', { class: 'section-title' }, 'Badges'),
        h('div', { class: 'badges' }, me.badges.map(function (b) {
          return h('div', { class: 'bdg' + (b.earned ? ' on' : '') }, [h('span', { class: 'ic' }, I(b.earned ? (BADGE_ICON[b.key] || 'award') : 'lock', 22)), h('b', {}, b.name), h('small', {}, b.how), h('em', {}, b.earned ? 'Earned' : b.progress)]);
        })),
        h('div', { class: 'card' }, [h('h2', {}, [I('info', 18), 'How XP works']), h('ul', { class: 'list' }, [
          h('li', {}, 'Present on a working day: +' + d.rules.present + ' XP · on time: +' + d.rules.onTime + ' · full day: +' + d.rules.fullDay),
          h('li', {}, 'Perfect week: +' + d.rules.perfectWeek + ' XP · full month with no violation: +' + d.rules.cleanMonth + ' XP'),
          h('li', {}, 'Weekly offs, approved leave and shop-closed days never break a streak.'),
          h('li', {}, 'Others see your level, XP, streak and badges only.')])]),
        A.button('See team progress', '', function () { open('team'); })]);
    }).catch(function (e) { if (!still() || (e && e.code === 'AUTH')) return; A.show([backBtn(), h('h1', {}, 'Progress'), h('div', { class: 'card' }, h('div', { class: 'empty' }, [I('info', 30), h('b', {}, 'Not available right now'), h('div', {}, (e && e.message) || 'Please try again in a minute.')]))]); });
  };

  A.VIEWS.progressTeam = function () {
    var still = here();
    load(true).then(function (d) {
      if (!still()) return;
      A.show([backBtn(), h('h1', {}, 'Team progress'), h('p', { class: 'sub' }, 'Levels and badges come from attendance only.'),
        h('div', { class: 'card' }, d.team.length ? h('ul', { class: 'list' }, d.team.map(function (t) {
          var mine = state.me && t.id === state.me.id;
          return h('li', { class: mine ? 'mine' : '' }, h('div', { class: 'team-row' }, [A.avatar ? A.avatar(t.name) : null,
            h('div', { class: 'grow' }, [h('div', { class: 't' }, [t.name, mine ? h('span', { class: 'chip blue', style: 'margin-left:6px' }, 'You') : null]),
              h('div', { class: 's' }, 'Level ' + t.level + ' · ' + t.levelName + ' · ' + t.xp + ' XP'),
              t.badges.length ? h('div', { class: 'mini-badges' }, t.badges.map(function (b) { return h('span', { title: b, 'aria-label': b }, I(NAME_ICON[b] || 'award', 14)); }).concat(h('em', {}, t.badges.length + (t.badges.length === 1 ? ' badge' : ' badges')))) : null]),
            streakChip(t.streak)]));
        })) : h('div', { class: 'empty' }, [I('trophy', 34), h('b', {}, 'Nothing yet'), h('div', {}, 'Progress starts with the first check-ins.')]))]);
    }).catch(function (e) { if (!still() || (e && e.code === 'AUTH')) return; A.show([backBtn(), h('h1', {}, 'Progress'), h('div', { class: 'card' }, h('div', { class: 'empty' }, [I('info', 30), h('b', {}, 'Not available right now'), h('div', {}, (e && e.message) || 'Please try again in a minute.')]))]); });
  };

  window.GJProgress = { mini: mini, open: open, load: load };
})();
