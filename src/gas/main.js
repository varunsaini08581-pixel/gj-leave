/**
 * Apps Script glue (runs only inside Google Apps Script, bound to the "GJ Leave" Sheet).
 * Everything with logic lives in the tested modules above; this file only connects them
 * to SpreadsheetApp, LockService and the web app entry points.
 */

/** Real Sheet behind the grid interface used by the store. */
function gjGrid_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return {
    tabNames: function () { return ss.getSheets().map(function (s) { return s.getName(); }); },
    addTab: function (name) {
      var sh = ss.insertSheet(name);
      if (sh.getMaxColumns() < 40) sh.insertColumnsAfter(sh.getMaxColumns(), 40 - sh.getMaxColumns());
      sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@'); // plain text everywhere
    },
    read: function (name) {
      gjReads_ += 1;
      var sh = ss.getSheetByName(name);
      if (!sh || sh.getLastRow() === 0) return [];
      return sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues();
    },
    append: function (name, row) { return this.appendRows(name, [row]); },
    headers: function (name) {
      var sh = ss.getSheetByName(name);
      if (!sh || sh.getLastRow() === 0) return [];
      return sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    },
    /** The last n data rows of a tab, without reading the whole tab. */
    tail: function (name, n) {
      var sh = ss.getSheetByName(name), last = sh ? sh.getLastRow() : 0;
      if (last < 2) return [];
      var from = Math.max(2, last - n + 1);
      return sh.getRange(from, 1, last - from + 1, sh.getLastColumn()).getDisplayValues();
    },
    appendRows: function (name, rows) { return this.appendMany([{ tab: name, rows: rows }])[name]; },
    /**
     * Appends rows to several tabs. All reads (where does each tab end?) happen first, then all
     * writes, so Apps Script sends the writes together. Returns { tab: 0-based index of the first row }.
     */
    appendMany: function (batch) {
      var plan = batch.map(function (b) {
        var sh = ss.getSheetByName(b.tab);
        return { b: b, sh: sh, at: sh.getLastRow() + 1, max: sh.getMaxRows() };
      });
      var first = {};
      plan.forEach(function (p) {
        var need = p.at + p.b.rows.length - 1;
        if (need > p.max) { // grow the tab; new rows are plain text like the rest
          p.sh.insertRowsAfter(p.max, Math.max(500, need - p.max));
          p.sh.getRange(p.max + 1, 1, p.sh.getMaxRows() - p.max, p.sh.getMaxColumns()).setNumberFormat('@');
        }
        p.sh.getRange(p.at, 1, p.b.rows.length, p.b.rows[0].length).setValues(p.b.rows);
        first[p.b.tab] = p.at - 1;
      });
      return first;
    },
    /** One row as the Sheet shows it now (0-based index, 0 = headers); null when there is no such row. */
    readRow: function (name, index) {
      var sh = ss.getSheetByName(name);
      if (!sh || index + 1 > sh.getLastRow()) return null;
      return sh.getRange(index + 1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    },
    /**
     * Writes the given cells of one row. The row array may have gaps: a gap is a column that is not
     * the app's own (something the owner added), and it is not touched.
     */
    writeRow: function (name, index, row) {
      var sh = ss.getSheetByName(name), start = -1, run = [];
      for (var c = 0; c <= row.length; c++) {
        if (c < row.length && row[c] !== undefined) { if (start === -1) start = c; run.push(row[c]); continue; }
        if (start !== -1) { sh.getRange(index + 1, start + 1, 1, run.length).setNumberFormat('@').setValues([run]); start = -1; run = []; }
      }
    }
  };
}

var gjReads_ = 0;
var gjT_ = {}; // where the time of a request went (returned as _t, for tuning)
function gjTime_(key, fn) { var a = Date.now(); try { return fn(); } finally { gjT_[key] = (gjT_[key] || 0) + Date.now() - a; } }
var gjLockDepth_ = 0;
var gjDb_ = null; // the request's db, so buffered writes are flushed before the lock is released

function gjEnv_() {
  return {
    sha256: function (s) {
      var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
      return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
    },
    randomId: function () { return Utilities.getUuid().replace(/-/g, ''); },
    savePhoto: function (name, data) { return gjTime_('drive', function () { return gjSavePhoto_(name, data); }); },
    readPhoto: function (id) { return gjReadPhoto_(id); },
    removePhoto: function (id) { DriveApp.getFileById(id).setTrashed(true); },
    // Phone notifications (Web Push): keys and registrations live in Script Properties; pushes go only to the browser push services.
    props: {
      get: function (k) { return PropertiesService.getScriptProperties().getProperty(k); },
      set: function (k, v) { PropertiesService.getScriptProperties().setProperty(k, v); },
      del: function (k) { PropertiesService.getScriptProperties().deleteProperty(k); },
      all: function () { return PropertiesService.getScriptProperties().getProperties(); }
    },
    fetchAll: function (list) {
      return gjTime_('push', function () {
        return UrlFetchApp.fetchAll(list.map(function (r) { return { url: r.url, method: 'post', headers: r.headers, payload: '', muteHttpExceptions: true, followRedirects: false }; }))
          .map(function (res) { return res.getResponseCode(); });
      });
    },
    sha256Bytes: function (bytes) {
      return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes.map(function (b) { return b > 127 ? b - 256 : b; })).map(function (b) { return (b + 256) % 256; });
    },
    randomBytes: function () {
      var hex = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid(), out = [];
      hex = hex.replace(/-/g, '');
      for (var i = 0; i + 1 < hex.length && out.length < 40; i += 2) out.push(parseInt(hex.substr(i, 2), 16) ^ Math.floor(Math.random() * 256));
      return out;
    },
    withLock: function (fn) {
      if (gjLockDepth_ > 0) return fn(); // already inside the lock in this run
      var lock = LockService.getScriptLock();
      gjTime_('lockWait', function () { lock.waitLock(25000); });
      gjLockDepth_ += 1;
      // Writes are flushed while the lock is still held. A refused action has already thrown its
      // writes away (GJApi.locked), except a wrong PIN, which must still be counted.
      try { return fn(); } finally { try { if (gjDb_) gjTime_('flush', function () { gjDb_.flush(); }); } finally { gjLockDepth_ -= 1; lock.releaseLock(); } }
    }
  };
}

function gjCache_() {
  var c = CacheService.getScriptCache();
  return {
    getAll: function (keys) { return c.getAll(keys); },
    put: function (k, v, ttl) { c.put(k, v, ttl); },
    putAll: function (map, ttl) { c.putAll(map, ttl); },
    remove: function (k) { c.remove(k); }
  };
}
function gjCachedGrid_() {
  return GJCacheGrid.wrap(gjGrid_(), gjCache_(), Object.keys(GJSchema.TABS), function () { return Utilities.getUuid().slice(0, 8); });
}
function gjCtx_() {
  var ctx = { db: GJStore.open(gjCachedGrid_(), { buffer: true }), now: Date.now(), env: gjEnv_() }; // server time only
  gjDb_ = ctx.db;
  return ctx;
}

/**
 * Run from the editor after a rule change that should apply to days already passed (for example the Sunday hours):
 * every person's every day from startDate to today is counted again (locked months are never touched). Safe to run again.
 */
function recountAllDays() {
  var lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    var ctx = gjCtx_(), H = GJCore._, n = 0;
    var start = H.settingValue(ctx, 'startDate') || H.today(ctx), today = H.today(ctx);
    ctx.db.rows('People').forEach(function (p) {
      for (var d = start; d <= today; d = GJCalendar.addDays(d, 1)) { if (H.hooks.recountDay) { H.hooks.recountDay(ctx, p.id, d); n++; } }
    });
    ctx.db.flush();
    Logger.log('Counted again: ' + n + ' person-days from ' + start + ' to ' + today + '.');
  } finally { lock.releaseLock(); }
}

/** Run once from the editor after pasting the code. Safe to run again. */
function setupOrUpgrade() {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var done = GJStore.setup(gjGrid_(), { today: Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd') });
    // Setup may have changed columns: retire every cached copy.
    var all = {}; Object.keys(GJSchema.TABS).forEach(function (t) { all['v:' + t] = Utilities.getUuid().slice(0, 8); });
    CacheService.getScriptCache().putAll(all, 21600);
    CacheService.getScriptCache().removeAll(Object.keys(GJSchema.TABS).map(function (t) { return 'h:' + t; }));
    Logger.log(done.length ? done.join('\n') : 'Nothing to do. Already up to date.');
    return done;
  } finally { lock.releaseLock(); }
}

function doPost(e) {
  var request = {};
  try { request = JSON.parse(e.postData.contents); } catch (err) { request = {}; }
  var t0 = Date.now(); gjT_ = {};
  var ctx = gjCtx_();
  var reply = GJApi.handle(ctx, request);
  ctx.db.flush(); // anything written outside a locked action
  gjT_.total = Date.now() - t0; gjT_.sheetReads = gjReads_; reply._t = gjT_;
  return ContentService.createTextOutput(JSON.stringify(reply)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, data: { app: 'GJ Leave & Attendance', time: Date.now() } }))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Lists every Google service the app will ever use, so Google asks the owner for
 * permission ONCE (Sheet, email alerts, the private photo folder, timed jobs).
 */
function authorizeAll() {
  SpreadsheetApp.getActiveSpreadsheet().getName();
  MailApp.getRemainingDailyQuota();
  DriveApp.getRootFolder().getName();
  ScriptApp.getProjectTriggers();
  UrlFetchApp.getRequest('https://fcm.googleapis.com/'); // phone notifications (12 Dec 2026)
  return 'Authorized.';
}

// ---------- Timed jobs ----------

function gjMailer_() {
  return {
    quota: function () { return MailApp.getRemainingDailyQuota(); },
    send: function (to, subject, body) { MailApp.sendEmail(to, subject, body, { name: 'GJ Leave & Attendance' }); }
  };
}
function gjJob_(name) {
  var ctx = gjCtx_();
  ctx.env.ownerEmail = Session.getEffectiveUser().getEmail();
  try { return GJJobs.run(ctx, name, gjMailer_()); }
  finally { ctx.db.flush(); } // whatever the job managed to do is saved, also when it stopped half-way
}
function jobEmails() {
  var r = gjJob_('emails');
  try { gjLearnSync_(); } catch (e) { console.warn('GJ Learn sync: ' + (e && e.message)); } // owner 21 Dec 2026: daily learning minimum
  try { GJPush.flush(gjCtx_()); } catch (e) { console.warn('GJ Leave push: ' + (e && e.message)); } // phone notifications the app did not send yet (also those of the timed jobs)
  return r;
}
// ---------- GJ Learn: daily learning minimum (owner 21 Dec 2026) ----------
// Every night from 23:00 IST, GJ Leave tells GJ Learn who checked in today. GJ Learn then judges the day
// (4 new videos done on a duty day, extra videos count for the later days of the same week) and records a
// violation for staff who fell short. Each person gets an alert here; the manager's result goes only to the owner.
var GJ_LEARN_RPC = 'https://xkoktzterfujtcvtptto.supabase.co/rest/v1/rpc/';
var GJ_LEARN_PUBLIC_KEY = 'sb_publishable_BSmr0e554MK4l3fK9b4Brg_VNnLy4ko'; // publishable (public) key; the pairing key below is the secret
function gjLearnCall_(fn, body) {
  var res = UrlFetchApp.fetch(GJ_LEARN_RPC + fn, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: GJ_LEARN_PUBLIC_KEY }, payload: JSON.stringify(body)
  });
  if (res.getResponseCode() !== 200) throw new Error(fn + ' HTTP ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}
/** The pairing key lives only in this project's Script Properties; GJ Learn keeps its hash and accepts the first key only. */
function gjLearnKey_() {
  var props = PropertiesService.getScriptProperties(), key = props.getProperty('learn.key');
  if (key) return key;
  key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  if (gjLearnCall_('learn_duty_register', { p_key: key }) !== true) throw new Error('GJ Learn already has a pairing key - ask Claude to reset it');
  props.setProperty('learn.key', key);
  return key;
}
function gjLearnSync_() {
  var tz = 'Asia/Kolkata', now = new Date(), hm = Utilities.formatDate(now, tz, 'HH:mm');
  var today = Utilities.formatDate(now, tz, 'yyyy-MM-dd'), yday = Utilities.formatDate(new Date(now.getTime() - 86400000), tz, 'yyyy-MM-dd');
  var props = PropertiesService.getScriptProperties(), done = props.getProperty('learn.done') || '';
  var day = hm >= '23:00' ? today : yday; // a night that was missed is sent the next day
  if (done >= day || day < '2026-12-22') return;
  var key = gjLearnKey_();
  var ctx0 = gjCtx_(), people0 = ctx0.db.rows('People'), byId = {};
  people0.forEach(function (p) { byId[p.id] = p; });
  var inIds = {};
  ctx0.db.rows('Punches').forEach(function (x) { if (x.date === day && x.kind === 'in') inIds[x.personId] = 1; });
  var phones = Object.keys(inIds).map(function (id) { return byId[id] && String(byId[id].phone || ''); }).filter(function (m) { return /^[6-9][0-9]{9}$/.test(m); });
  var learn = gjLearnCall_('learn_duty_post', { p_key: key, p_day: day, p_mobiles: phones });
  var calls = gjLearnCall_('calldesk_day_counts', { p_key: key, p_day: day });
  // 24 Dec 2026: CallDesk counts a mistake on the day Varun / Aakash confirm it ("Count as violation", wrong information).
  // A confirm after this job has run (23:00 to midnight) was never read. The day before is read once more: every entry
  // has its own ref, so only what is new comes in (the day's limit of 3 CallDesk points still holds).
  var before = Utilities.formatDate(new Date(new Date(day + 'T12:00:00+05:30').getTime() - 86400000), tz, 'yyyy-MM-dd'), callsBefore = null;
  if (before >= '2026-12-24') { try { callsBefore = gjLearnCall_('calldesk_day_counts', { p_key: key, p_day: before }); } catch (e) { console.warn('CallDesk, day before: ' + (e && e.message)); } }
  var ctx = gjCtx_();
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    if (callsBefore) GJPoints.fromSync(ctx, before, [], callsBefore);
    GJPoints.fromSync(ctx, day, learn, calls);
  });
  ctx.db.flush();
  props.setProperty('learn.done', day);
}

/**
 * Run ONCE from the editor (owner, 24 Dec 2026): removes every CallDesk point recorded so far (CallDesk changed its
 * rules), then reads CallDesk again for 22 and 23 Dec with the new rules. Old items keep their refs, so only the new
 * kind of entries (a low AI score counted by Varun / Aakash) can come back.
 */
function calldeskReset() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('calldesk.reset.2026-12-24')) { Logger.log('Already done.'); return; }
  var key = gjLearnKey_(), days = ['2026-12-22', '2026-12-23'], calls = {};
  days.forEach(function (d) { calls[d] = gjLearnCall_('calldesk_day_counts', { p_key: key, p_day: d }); Logger.log(d + ': ' + JSON.stringify(calls[d])); });
  var ctx = gjCtx_(), out = {};
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner'; })[0];
    out.removed = GJPoints.removeAllCallDesk(ctx, owner, 'CallDesk rules changed on 24 Dec 2026: all earlier CallDesk points removed by Varun');
    days.forEach(function (d) { out[d] = GJPoints.fromSync(ctx, d, [], calls[d]).calldesk; });
  });
  ctx.db.flush();
  props.setProperty('calldesk.reset.2026-12-24', String(Date.now()));
  Logger.log(JSON.stringify(out));
  var left = gjCtx_().db.rows('Points').filter(function (r) { return r.source === 'calldesk' && r.status !== 'removed'; });
  Logger.log('CallDesk points now: ' + JSON.stringify(left.map(function (r) { return [r.personId, r.date, r.item, r.points, r.note]; })));
}
/** Run ONCE from the editor after calldeskReset (owner, 24 Dec 2026): reads CallDesk for 22 and 23 Dec again with the new rules. */
function calldeskResync() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('calldesk.resync.2026-12-24')) { Logger.log('Already done.'); return; }
  var key = gjLearnKey_(), days = ['2026-12-22', '2026-12-23'], calls = {}, out = {};
  days.forEach(function (d) { calls[d] = gjLearnCall_('calldesk_day_counts', { p_key: key, p_day: d }); Logger.log(d + ': ' + JSON.stringify(calls[d])); });
  var ctx = gjCtx_();
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    days.forEach(function (d) { out[d] = GJPoints.fromSync(ctx, d, [], calls[d]).calldesk; });
  });
  ctx.db.flush();
  props.setProperty('calldesk.resync.2026-12-24', String(Date.now()));
  var left = gjCtx_().db.rows('Points').filter(function (r) { return r.source === 'calldesk' && r.status !== 'removed'; });
  Logger.log(JSON.stringify(out) + ' CallDesk points now: ' + JSON.stringify(left.map(function (r) { return [r.personId, r.date, r.item, r.points, r.note]; })));
}
/**
 * Run ONCE from the editor (owner, chat of 24 Dec 2026, 20:23): "remove Manish's violation, and make Manish's time 10 to 7".
 * 1. His violation "Unannounced leave" of 23 Dec 2026 (his only one this month) is removed with the same function as the
 *    owner's own Remove button: marked "Removed by Varun" (so no later re-check brings it back), Manish is told, the audit keeps it.
 * 2. His duty hours become 10:00 to 19:00 with the same function as the People screen: they apply from tomorrow, today stays
 *    judged by the hours of this morning.
 * The violation is touched only if it is exactly the one the owner meant; a part that is already done is skipped.
 */
function ownerTaskManish24Dec() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-24.manish';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var VID = 'b7f2580630e34f3ca5050216a962482e', WHO = 'manish', FROM = '10:00', TO = '19:00';
  var FIELDS = ['name', 'group', 'role', 'dutyStart', 'dutyEnd', 'sundayOff', 'noApproval', 'noClash', 'noQuota', 'dressExempt', 'active', 'email', 'phone'];
  var ctx = gjCtx_(), out = {};
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var actor = { id: owner.id, name: owner.name, role: 'owner', deviceId: '' };
    var v = ctx.db.rows('Violations').filter(function (x) { return x.id === VID; })[0];
    if (!v || v.personId !== WHO || v.rule !== 'unannounced-leave' || v.date !== '2026-12-23') out.violation = 'NOT TOUCHED, it is not the expected one: ' + JSON.stringify(v ? [v.personId, v.rule, v.date, v.disputeState] : null);
    else if (v.disputeState === 'removed') out.violation = 'already removed';
    else { GJAdmin.removeViolation(ctx, actor, VID, 'Varun\'s decision, 24 Dec 2026'); out.violation = 'removed'; }
    var m = ctx.db.rows('People').filter(function (p) { return p.id === WHO; })[0];
    if (!m) out.hours = 'NOT TOUCHED, person not found';
    else if (m.dutyStart === FROM && m.dutyEnd === TO) out.hours = 'already ' + FROM + ' to ' + TO;
    else {
      var was = m.dutyStart + ' to ' + m.dutyEnd, p = { id: WHO };
      FIELDS.forEach(function (f) { p[f] = m[f]; });
      p.dutyStart = FROM; p.dutyEnd = TO;
      GJAdmin.savePerson(ctx, actor, p);
      out.hours = was + ' -> ' + FROM + ' to ' + TO + ' (from tomorrow)';
    }
  });
  ctx.db.flush();
  if (!/NOT TOUCHED/.test(JSON.stringify(out))) props.setProperty(KEY, String(Date.now()));
  Logger.log(JSON.stringify(out));
  var now = gjCtx_().db, me = now.rows('People').filter(function (p) { return p.id === WHO; })[0], vv = now.rows('Violations').filter(function (x) { return x.id === VID; })[0];
  Logger.log('Manish now: ' + JSON.stringify(me ? { dutyStart: me.dutyStart, dutyEnd: me.dutyEnd, history: me.history } : null));
  Logger.log('Violation now: ' + JSON.stringify(vv ? { date: vv.date, rule: vv.rule, state: vv.disputeState, by: vv.disputeDecidedBy, note: vv.note } : null));
  Logger.log('Manish, violations still counted: ' + JSON.stringify(now.rows('Violations').filter(function (x) { return x.personId === WHO && x.disputeState !== 'removed'; }).map(function (x) { return [x.date, x.rule]; })));
  try { GJPush.flush(gjCtx_()); } catch (e) { console.warn('GJ Leave push: ' + (e && e.message)); } // Manish's phone is told now, not at the next hourly run
}
/**
 * Run ONCE from the editor (owner, chat of 24 Dec 2026, 20:52): the shop is open 10:00 to 19:30 from 25 Dec 2026.
 * Ashu, Neha, Anita, Manish, Pooja 10:00-19:00; Vikas, Muskan, Harsh 10:30-19:30. Same function as the People screen:
 * the new hours apply from tomorrow, today and before stay judged by the old ones. Who has the right hours already is skipped.
 */
function ownerTaskHours24Dec() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-24.hours';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var WANT = { 'ashu-7c2e': ['10:00', '19:00'], neha: ['10:00', '19:00'], anita: ['10:00', '19:00'], manish: ['10:00', '19:00'], pooja: ['10:00', '19:00'],
    vikas: ['10:30', '19:30'], muskan: ['10:30', '19:30'], harsh: ['10:30', '19:30'] };
  var FIELDS = ['name', 'group', 'role', 'dutyStart', 'dutyEnd', 'sundayOff', 'noApproval', 'noClash', 'noQuota', 'dressExempt', 'active', 'email', 'phone'];
  var ctx = gjCtx_(), out = {};
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var actor = { id: owner.id, name: owner.name, role: 'owner', deviceId: '' };
    Object.keys(WANT).forEach(function (id) {
      var m = ctx.db.rows('People').filter(function (p) { return p.id === id; })[0], w = WANT[id];
      if (!m) throw new Error('Person not found: ' + id);
      if (m.dutyStart === w[0] && m.dutyEnd === w[1]) { out[id] = 'already ' + w.join('-'); return; }
      var was = m.dutyStart + '-' + m.dutyEnd, p = { id: id };
      FIELDS.forEach(function (f) { p[f] = m[f]; });
      p.dutyStart = w[0]; p.dutyEnd = w[1];
      GJAdmin.savePerson(ctx, actor, p);
      out[id] = was + ' -> ' + w.join('-');
    });
  });
  ctx.db.flush();
  props.setProperty(KEY, String(Date.now()));
  Logger.log(JSON.stringify(out));
  Logger.log('Now: ' + gjCtx_().db.rows('People').filter(function (p) { return p.active !== false; }).map(function (p) { return p.name + ' ' + p.dutyStart + '-' + p.dutyEnd; }).join(', '));
}
/** Run ONCE from the editor (owner, chat of 27 Dec 2026, 00:15): take back the CallDesk points that count now, EXCEPT "daily report not sent" (00:17: the daily report must be sent). 4 points, all Ashu. The daily check goes on. */
function ownerTaskCallDesk27DecKeepReports() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-27.calldesk';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var ctx = gjCtx_(), n = 0;
  var pick = function (r) { return r.source === 'calldesk' && r.status !== 'removed' && r.item !== 'calldesk-report'; };
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var ids = ctx.db.rows('Points').filter(pick).map(function (r) { return r.id; });
    ids.forEach(function (id) { GJPoints.remove(ctx, { id: owner.id, name: owner.name, role: 'owner', deviceId: '' }, id, 'Taken back by Varun, 27 Dec 2026'); n++; });
  });
  ctx.db.flush();
  props.setProperty(KEY, String(Date.now()));
  var db = gjCtx_().db;
  Logger.log('Taken back: ' + n + '. CallDesk points still counted: ' + JSON.stringify(db.rows('Points').filter(function (r) { return r.source === 'calldesk' && r.status !== 'removed'; }).map(function (r) { return [r.personId, r.date, r.item]; })));
  Logger.log('Violations now: ' + JSON.stringify(db.rows('Violations').filter(function (v) { return v.disputeState !== 'removed' && v.date >= '2026-12-01'; }).map(function (v) { return [v.personId, v.date, v.rule]; })));
  try { GJPush.flush(gjCtx_()); } catch (e) { console.warn('GJ Leave push: ' + (e && e.message)); }
}

/**
 * Run ONCE from the editor (owner, chat of 27 Dec 2026, 00:21), Anita: 1. she had told him about 21 Dec: that violation goes.
 * 2. Her hours were meant to be 10:00-17:30 from 25 Dec (10:00-19:00 was a mistake): 25 and 26 Dec are corrected in her hours history and counted again.
 */
function ownerTaskAnita27Dec() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-27.anita';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var ctx = gjCtx_(), out = {};
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var actor = { id: owner.id, name: owner.name, role: 'owner', deviceId: '' };
    var a = ctx.db.rows('People').filter(function (p) { return p.id === 'anita'; })[0];
    if (a.dutyStart !== '10:00' || a.dutyEnd !== '17:30') throw new Error('Hours are not 10:00-17:30 now: ' + a.dutyStart + '-' + a.dutyEnd + '. Nothing changed.');
    var v = ctx.db.rows('Violations').filter(function (x) { return x.personId === 'anita' && x.date === '2026-12-21' && x.rule === 'unannounced-leave' && x.disputeState !== 'removed'; });
    if (v.length !== 1) throw new Error('Expected 1 violation on 21 Dec, found ' + v.length + '. Nothing changed.');
    out.days = [];
    var hist = a.history.map(function (h) {
      if (h.until !== '2026-12-25' && h.until !== '2026-12-26') return h;
      out.days.push(h.until); var c = {}; Object.keys(h).forEach(function (k) { c[k] = h[k]; }); c.dutyStart = '10:00'; c.dutyEnd = '17:30'; return c;
    });
    ctx.db.update('People', 'anita', { history: hist });
    ['2026-12-25', '2026-12-26'].forEach(function (d) { GJCore._.hooks.recountDay(ctx, 'anita', d); });
    GJCore._.audit(ctx, owner.id, 'person.hours-corrected', 'anita', '25 and 26 Dec 2026: 10:00-17:30');
    GJAdmin.removeViolation(ctx, actor, v[0].id, 'She had informed him before');
  });
  ctx.db.flush();
  props.setProperty(KEY, String(Date.now()));
  var db = gjCtx_().db;
  Logger.log(JSON.stringify(out));
  Logger.log('Anita minutes: ' + JSON.stringify(db.rows('DayMinutes').filter(function (m) { return m.personId === 'anita'; }).map(function (m) { return [m.date, m.kind, m.minutes, m.note]; })));
  Logger.log('Violations now: ' + JSON.stringify(db.rows('Violations').filter(function (x) { return x.disputeState !== 'removed' && x.date >= '2026-12-01'; }).map(function (x) { return [x.personId, x.date, x.rule]; })));
  try { GJPush.flush(gjCtx_()); } catch (e) { console.warn('GJ Leave push: ' + (e && e.message)); }
}

/**
 * Run ONCE from the editor (owner, chat of 27 Dec 2026, 00:27): the November violations he did not count are removed
 * (22 Nov Harsh, Vikas, Pooja; 25 Nov Manish dress; 28 Nov Harsh; 30 Nov Raunak dress). Kept: 23 Nov Raunak, 29 Nov Neha, Manish, Bhawna.
 * What is left was shown to him in the chat, so the new reminder mails start with the next violation.
 */
function ownerTaskNovember27Dec() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-27.november';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var IDS = ['d5e992a0d119415bb3e4d6c1dc654520', '4a6a6b8641db45fcadf3f82b03ef09e2', 'eea77a75e77f48daafbfa6f42c2c1587', 'a14b31141c7f436e90e12be4e91fb4a9', '96e81faee3524322a31f72b0bfdd78af', '72e0ef278f6d460b8f0cb8f58fa1f4d1'];
  var ctx = gjCtx_();
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var actor = { id: owner.id, name: owner.name, role: 'owner', deviceId: '' };
    var live = ctx.db.rows('Violations').filter(function (v) { return IDS.indexOf(v.id) !== -1 && v.disputeState !== 'removed' && String(v.date).slice(0, 7) === '2026-11'; });
    if (live.length !== IDS.length) throw new Error('Expected ' + IDS.length + ', found ' + live.length + '. Nothing changed.');
    live.forEach(function (v) { GJAdmin.removeViolation(ctx, actor, v.id, 'Not counted for November'); });
    if (!ctx.db.rows('Settings').some(function (s) { return s.key === 'violationsSeenAt'; })) ctx.db.insert('Settings', { key: 'violationsSeenAt', value: String(ctx.now), updatedAt: ctx.now, updatedBy: owner.id });
  });
  ctx.db.flush();
  props.setProperty(KEY, String(Date.now()));
  Logger.log('Violations now: ' + JSON.stringify(gjCtx_().db.rows('Violations').filter(function (v) { return v.disputeState !== 'removed' && v.date >= '2026-11-21'; }).map(function (v) { return [v.personId, v.date, v.rule]; })));
}

/**
 * Run ONCE from the editor (owner, 30 Dec 2026, 08:22): every CallDesk point except "daily report" is taken back, and the two
 * daily-report points of a day without duty (Ashu 27 Dec weekly off, Pooja 29 Dec approved leave). New ones are paused in fromSync.
 */
function ownerTaskCallDesk30Dec() {
  var props = PropertiesService.getScriptProperties(), KEY = 'task.2026-12-30.calldesk';
  if (props.getProperty(KEY)) { Logger.log('Already done.'); return; }
  var ctx = gjCtx_(), n = 0, OFF = { 'ashu-7c2e|2026-12-27': 1, 'pooja|2026-12-29': 1 };
  ctx.env.withLock(function () {
    if (ctx.db.reset) ctx.db.reset();
    var owner = ctx.db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    var ids = ctx.db.rows('Points').filter(function (r) { return r.source === 'calldesk' && r.status !== 'removed' && (r.item !== 'calldesk-report' || OFF[r.personId + '|' + r.date]); })
      .map(function (r) { return [r.id, r.item === 'calldesk-report' ? 'Not on duty that day' : 'CallDesk points are paused (Varun, 30 Dec 2026)']; });
    ids.forEach(function (x) { GJPoints.remove(ctx, { id: owner.id, name: owner.name, role: 'owner', deviceId: '' }, x[0], x[1]); n++; });
  });
  ctx.db.flush();
  props.setProperty(KEY, String(Date.now()));
  var db = gjCtx_().db, tot = {};
  db.rows('Points').forEach(function (r) { if (r.status === 'counted' && String(r.date).slice(0, 7) === '2026-12') tot[r.personId] = (tot[r.personId] || 0) + Number(r.points); });
  Logger.log('Taken back: ' + n + '. Points now: ' + JSON.stringify(tot) + '. CallDesk left: ' + JSON.stringify(db.rows('Points').filter(function (r) { return r.source === 'calldesk' && r.status !== 'removed'; }).map(function (r) { return [r.personId, r.date, r.item]; })));
  Logger.log('Violations now: ' + JSON.stringify(db.rows('Violations').filter(function (v) { return v.disputeState !== 'removed' && v.date >= '2026-12-01'; }).map(function (v) { return [v.personId, v.date, v.rule]; })));
  try { GJPush.flush(gjCtx_()); } catch (e) { console.warn('GJ Leave push: ' + (e && e.message)); }
}

/** Read-only check from the editor: what GJ CallDesk's calldesk_day_counts gives for a day (default today, IST). Changes nothing. */
function calldeskPeek(day) {
  day = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  var rows = gjLearnCall_('calldesk_day_counts', { p_key: gjLearnKey_(), p_day: day });
  Logger.log(day + ': ' + JSON.stringify(rows));
  return rows;
}
/** Run once from the editor after the notifications update: Google asks the owner to allow "connect to an external service" (the push services). */
function authorizePush() { UrlFetchApp.getRequest('https://fcm.googleapis.com/'); return 'Notifications are allowed.'; }
function jobHourly() { return gjJob_('hourly'); }
function jobEvening() { return gjJob_('evening'); }
function jobEndOfDay() { return gjJob_('endOfDay'); }

/** Run once from the editor. Removes this project's old timers and installs the four jobs. Safe to run again. */
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('jobEmails').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('jobHourly').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('jobEvening').timeBased().atHour(19).everyDays(1).inTimezone('Asia/Kolkata').create();
  ScriptApp.newTrigger('jobEndOfDay').timeBased().atHour(21).everyDays(1).inTimezone('Asia/Kolkata').create();
  // Nobody is marked absent for days before the timers were switched on (the Sheet may have been set up days earlier).
  var ss = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Settings'), today = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  var rows = ss.getDataRange().getDisplayValues(), at = -1;
  for (var i = 1; i < rows.length; i++) if (rows[i][0] === 'startDate') at = i;
  if (at === -1) ss.getRange(ss.getLastRow() + 1, 1, 1, 4).setNumberFormat('@').setValues([['startDate', today, '', 'installTriggers']]);
  else ss.getRange(at + 1, 2).setNumberFormat('@').setValue(today);
  CacheService.getScriptCache().put('v:Settings', Utilities.getUuid().slice(0, 8), 21600);
  return 'Timers installed. Absent check starts from ' + today + '.';
}

// ---------- Photos (private Drive folder; the Sheet keeps only the file id) ----------

function gjPhotoFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('photoFolderId');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* folder was removed: make a new one */ } }
  var folder = DriveApp.createFolder('GJ Leave - check-in photos (private)');
  props.setProperty('photoFolderId', folder.getId());
  return folder;
}
function gjSavePhoto_(name, base64) {
  var blob = Utilities.newBlob(Utilities.base64Decode(String(base64).replace(/^data:image\/jpeg;base64,/, '')), 'image/jpeg', name);
  return gjPhotoFolder_().createFile(blob).getId(); // not shared with anyone
}
/**
 * RECOVERY, run by hand from this editor only (the owner owns this script): the owner has lost his phone and
 * the manager cannot help. All owner phones are removed; the next sign-in of the owner with his PIN is
 * accepted as the first phone again.
 */
function resetOwnerPhones() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), people = ss.getSheetByName('People').getDataRange().getDisplayValues(), dev = ss.getSheetByName('Devices');
  var pid = people[0].indexOf('id'), prole = people[0].indexOf('role'), owners = {};
  for (var i = 1; i < people.length; i++) if (people[i][prole] === 'owner') owners[people[i][pid]] = 1;
  var rows = dev.getDataRange().getDisplayValues(), cp = rows[0].indexOf('personId'), cs = rows[0].indexOf('status'), n = 0;
  for (var r = 1; r < rows.length; r++) if (owners[rows[r][cp]] && (rows[r][cs] === 'approved' || rows[r][cs] === 'pending')) { dev.getRange(r + 1, cs + 1).setNumberFormat('@').setValue('revoked'); n += 1; }
  // Wrong PINs typed on the owner's name (by anyone) must not keep the owner out after this reset.
  var ps = ss.getSheetByName('People');
  ['pinTries', 'pinLockedUntil', 'pinLockLevel'].forEach(function (f) {
    var c = people[0].indexOf(f); if (c === -1) return;
    for (var k = 1; k < people.length; k++) if (people[k][prole] === 'owner') ps.getRange(k + 1, c + 1).setNumberFormat('@').setValue('0');
  });
  CacheService.getScriptCache().put('v:Devices', Utilities.getUuid().slice(0, 8), 21600);
  CacheService.getScriptCache().put('v:People', Utilities.getUuid().slice(0, 8), 21600);
  return n + ' owner phone(s) removed. Sign in with the owner PIN now.';
}
/** A menu in the Google Sheet. Only someone who can open the Sheet (the owner) sees it. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('GJ Leave')
    .addItem('Set owner PIN', 'setOwnerPin')
    .addItem('Reset owner phones (lost phone)', 'resetOwnerPhonesFromMenu')
    .addToUi();
}
/**
 * The owner sets (or resets) his own PIN here, typed by him in the Sheet; nobody else ever sees it.
 * Staff PINs are set by the owner inside the app (More > People > PIN).
 */
function setOwnerPin() {
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('Set owner PIN', 'Type a new PIN of 4 to 6 digits.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  var pin = String(a.getResponseText()).replace(/\s/g, '');
  if (!/^\d{4,6}$/.test(pin)) { ui.alert('The PIN must be 4 to 6 digits. Nothing was changed.'); return; }
  var b = ui.prompt('Set owner PIN', 'Type the same PIN again.', ui.ButtonSet.OK_CANCEL);
  if (b.getSelectedButton() !== ui.Button.OK) return;
  if (String(b.getResponseText()).replace(/\s/g, '') !== pin) { ui.alert('The two PINs are not the same. Nothing was changed.'); return; }
  var lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    var db = GJStore.open(gjGrid_()), env = gjEnv_();
    var owner = db.rows('People').filter(function (p) { return p.role === 'owner' && p.active !== false; })[0];
    if (!owner) { ui.alert('There is no owner in the People tab.'); return; }
    var salt = env.randomId();
    db.update('People', owner.id, { pinSalt: salt, pinHash: env.sha256(salt + ':' + pin), pinTries: 0, pinLockedUntil: 0, pinLockLevel: 0 });
    db.insert('Audit', { id: env.randomId(), at: Date.now(), actor: owner.id, action: 'pin.set-owner-from-sheet', ref: owner.id, detail: {} });
    db.flush();
    CacheService.getScriptCache().put('v:People', Utilities.getUuid().slice(0, 8), 21600);
    CacheService.getScriptCache().put('v:Audit', Utilities.getUuid().slice(0, 8), 21600);
  } finally { lock.releaseLock(); }
  ui.alert('Owner PIN saved for ' + owner.name + '. Sign in on your phone with it now.');
}
function resetOwnerPhonesFromMenu() {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('Reset owner phones', 'Your current phone will stop working in the app. Continue?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  ui.alert(resetOwnerPhones());
}
function gjReadPhoto_(id) {
  return 'data:image/jpeg;base64,' + Utilities.base64Encode(DriveApp.getFileById(id).getBlob().getBytes());
}
