// Demo boot: sample roster in memory, every PIN 1234. NOT used when a real API_URL is set.
(function (root) {
  'use strict';
  var data = {};
  Object.keys(root.GJSchema.TABS).forEach(function (t) { data[t] = []; });
  var db = {
    rows: function (tab) { return data[tab]; },
    tail: function (tab, n) { return data[tab].slice(-n); },
    insert: function (tab, obj) { data[tab].push(JSON.parse(JSON.stringify(obj))); },
    update: function (tab, id, patch) {
      var key = root.GJSchema.TABS[tab][0];
      var row = data[tab].filter(function (r) { return r[key] === id; })[0];
      Object.assign(row, JSON.parse(JSON.stringify(patch)));
    }
  };
  var n = 0, photos = {};
  var env = {
    sha256: function (s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return 'demo' + h.toString(16); }, // demo only, not secure
    randomId: function () { return 'd' + (++n) + Math.random().toString(36).slice(2, 10); },
    withLock: function (fn) { return fn(); },
    savePhoto: function (name, data) { var id = 'p' + (++n); photos[id] = data; return id; },
    readPhoto: function (id) { return photos[id]; },
    // Demo: notifications can be switched on (a real browser registration); nothing is ever sent.
    props: (function () { var m = {}; return { get: function (k) { return m[k] || null; }, set: function (k, v) { m[k] = v; }, del: function (k) { delete m[k]; }, all: function () { return Object.assign({}, m); } }; })(),
    fetchAll: function (list) { return list.map(function () { return 201; }); },
    sha256Bytes: function (b) { return b.slice(0, 32).concat(new Array(Math.max(0, 32 - b.length)).fill(0)); },
    randomBytes: function () { var a = []; for (var i = 0; i < 40; i++) a.push(Math.floor(Math.random() * 256)); return a; }
  };
  [['Neha', 'Sales', 'staff', '09:30', '18:30', [3, 4]], ['Vikas', 'Sales', 'staff', '11:00', '20:00', [1, 2]], ['Harsh', 'Sales', 'staff', '10:30', '19:30', [1, 2]],
    ['Raunak', 'Repairing', 'staff', '10:30', '19:30', [1, 2]], ['Manish', 'Repairing', 'staff', '09:30', '18:30', [3, 4]], ['Muskan', 'Testing', 'staff', '10:45', '19:45', []],
    ['Bhawna', 'Calls', 'staff', '09:30', '18:30', [3, 4]], ['Pooja', 'Calls', 'staff', '10:00', '19:00', [1, 2]], ['Anita', 'Housekeeping', 'staff', '09:30', '17:30', 'every'],
    ['Aakash', 'Manager', 'manager', '10:00', '19:00', []], ['Varun', 'Owner', 'owner', '10:00', '19:00', []]
  ].forEach(function (p) {
    var id = p[0].toLowerCase();
    db.insert('People', { id: id, name: p[0], group: p[1], role: p[2], dutyStart: p[3], dutyEnd: p[4], sundayOff: p[5], noApproval: p[0] === 'Muskan',
      noClash: p[0] === 'Muskan' || p[0] === 'Anita', noQuota: p[0] === 'Muskan', dressExempt: p[0] === 'Anita', active: true,
      pinSalt: 's', pinHash: env.sha256('s:1234'), pinTries: 0, pinLockedUntil: 0 });
    if (p[2] === 'staff') db.insert('PayInfo', { personId: id, fixedSalary: 17000, targetAllowance: 2000, disciplineBonus: 500, dutyHours: 9 }); // sample figure from the handoff example
  });
  root.GJClash.DEFAULT_RULES.forEach(function (r) { db.insert('Rules', r); }); // as setupOrUpgrade seeds them
  db.insert('Settings', { key: 'deliveryPeople', value: '["harsh","raunak"]', updatedAt: 0, updatedBy: 'demo' }); // demo: Harsh (delivery, 17 Dec 2026) and Raunak (buying laptops, 21 Dec 2026) can work outside the shop
  root.GJMock = {
    data: data,
    handle: function (request) { return JSON.parse(JSON.stringify(root.GJApi.handle({ db: db, now: Date.now(), env: env }, request))); },
    // Beta demo only: about 5 weeks of past attendance so the progress screens have something to show.
    seedHistory: function () {
      if (data.Punches.some(function (x) { return x.id.indexOf('hist') === 0; })) return;
      if (typeof location !== 'undefined' && /noseed/.test(location.search)) return; // speed measurements: same data as the live demo
      var IST = 5.5 * 3600000, today = new Date(Date.now() + IST).toISOString().slice(0, 10), k = 0;
      var add = function (d, n) { return new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10); };
      var at = function (d, t) { return Date.parse(d + 'T' + t + ':00+05:30'); };
      var mm = function (t, plus) { var m = +t.slice(0, 2) * 60 + +t.slice(3) + plus; return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); };
      data.People.filter(function (p) { return p.role === 'staff'; }).forEach(function (p, pi) {
        for (var i = 36; i >= 1; i--) {
          var d = add(today, -i);
          if (root.GJCalendar.isRosterOff(p, d)) continue;
          var r = (pi * 7 + i * 13) % 23;
          if (r === 5 && pi % 3 === 0) continue; // an absence now and then
          var late = r === 3 || r === 11 && pi % 2 ? 25 : 0;
          db.insert('Punches', { id: 'hist' + (++k), personId: p.id, date: d, kind: 'in', at: at(d, mm(p.dutyStart, late ? late : -5)), flag: '' });
          db.insert('Punches', { id: 'hist' + (++k), personId: p.id, date: d, kind: 'out', at: at(d, mm(p.dutyEnd, 4)), flag: '' });
          if (late) db.insert('DayMinutes', { id: 'hist' + (++k), personId: p.id, date: d, kind: 'late', minutes: late, informed: r === 3, statedMinutes: '', source: '', note: '', shortId: '' });
        }
      });
    },
    approveDevices: function () { data.Devices.forEach(function (d) { if (d.status === 'pending') d.status = 'approved'; }); }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
