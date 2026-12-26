// Daily run 22 Dec 2026 (Apply: edit / cancel). Bug: "Edit" of one of My requests did not take the request's own
// "extreme emergency" mark: a marked request was shown unmarked (Save would drop it) and a mark left on the form was
// carried into the edit of another request. Server (allowed exception, read-only): myLeaves adds extremeEmergency for the
// applicant, Aakash and Varun only; the app falls back to "not marked" when an older server leaves it out.
require('./_loc.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const Api = require('../src/server/api.js');

test('docs/beta is in step; Edit sets the mark from the request', () => {
  assert.equal(read('docs/beta/app.js'), read('docs/app.js'));
  assert.ok(read('docs/app.js').includes('f.extremeEmergency = !!r.extremeEmergency;'));
  assert.ok(read('apps-script/Code.js').includes('v.extremeEmergency = !!r.extremeEmergency;'));
});
test('server: the mark is in the own / boss view only (read-only field)', () => {
  const src = read('src/server/api.js');
  const own = src.slice(src.indexOf('if (own || boss) {'), src.indexOf('return v;', src.indexOf('function leaveView')));
  assert.ok(own.includes('v.extremeEmergency = !!r.extremeEmergency;'), 'inside the own / boss block');
  assert.equal(typeof Api.handle, 'function');
});
test('server 17: previewLeave may join a batch; the app joins it only from server 17 on', () => {
  assert.ok(Number(read("src/server/api.js").match(/var SERVER_VERSION = (\d+);/)[1]) >= 17);
  assert.match(read('src/server/api.js'), /previewLeave: 1 \}; \/\/ 22 Dec 2026/);
  assert.ok(read('docs/app.js').includes("(body.action === 'previewLeave' && ((state.me && state.me.serverVersion) || 0) >= 17)"));
  assert.ok(read('docs/app.js').includes("text.addEventListener('blur', function () { touched = true; preview(true, true); });"));
});
test('mock server: myLeaves answers the mark to the applicant', () => {
  global.window = global.window || {};
  const m = read('docs/mock-server.js');
  assert.ok(m.includes('v.extremeEmergency = !!r.extremeEmergency;'), 'mock-server built from src');
});
test('phone app at 320 / 390 px: Edit keeps / clears the extreme emergency mark per request', () => {
  let ui; try { ui = JSON.parse(execFileSync('python3', [path.join(__dirname, 'daily-2026-12-22-ui.py')], { encoding: 'utf8', timeout: 300000, stdio: 'pipe' })); } catch (e) { if (!/No module named .playwright/.test(String(e.stderr))) throw e; return; }
  for (const w of ['320', '390']) {
    const r = ui[w], say = w + ' px: ' + JSON.stringify(r);
    assert.deepEqual(r.errors, [], say); assert.ok(r.wide <= 0, say);
    assert.deepEqual(r.submitted, [true, true], say);
    assert.deepEqual(r.marked, { action: 'previewLeave', date: '2026-12-29', extreme: true }, say);
    assert.deepEqual(r.unmarked, { action: 'previewLeave', date: '2026-12-31', extreme: false }, say);
    // Speed: Apply opens with ONE server request (server 17+: the result joins the lists), and Send is followed by one.
    assert.deepEqual(r.openLog, ['batch(myRestrictions,myLeaves,previewLeave)'], say);
    assert.deepEqual(r.sendLog, ['submitLeave', 'batch(myRestrictions,myLeaves,previewLeave)'], say);
  }
});
