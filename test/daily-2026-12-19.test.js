// Daily run 19 Dec 2026. Bug: on Apply, cancelling one of "My requests" drew the whole screen again and lost the dates and
// reason being typed. Speed: on the manager lists under More (Phones, Violations, Staff leaves, Disputes, Restrictions, Clash
// rules) the card or line of an accepted action is greyed at once instead of after the second server wait.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('docs/beta is in step and the manager lists use the settled card', () => {
  for (const f of ['app.js', 'app-admin.js']) assert.equal(read('docs/beta/' + f), read('docs/' + f), f);
  const admin = read('docs/app-admin.js');
  for (const v of ['after(V.phones)', 'after(V.disputes)', 'after(V.restrictions)', 'after(function () { V.violations(month); })', 'after(function () { V.leaves(); })']) assert.ok(admin.includes(v), v);
  assert.ok(/lastTap: function \(\) \{ return tapped; \}/.test(read('docs/app.js')));
});
test('phone app at 320 / 390 px: cancel on Apply keeps what is typed; Phones line greys after one wait', () => {
  let ui; try { ui = JSON.parse(execFileSync('python3', [path.join(__dirname, 'daily-2026-12-19-ui.py')], { encoding: 'utf8', timeout: 300000, stdio: 'pipe' })); } catch (e) { if (!/No module named .playwright/.test(String(e.stderr))) throw e; return; }
  for (const w of ['320', '390']) {
    const r = ui[w], say = w + ' px: ' + JSON.stringify(r);
    assert.deepEqual(r.errors, [], say); assert.ok(r.wide <= 0, say);
    assert.equal(r.listed, 1, say); assert.equal(r.settled, true, say);
    assert.deepEqual(r.kept, ['Second, typed', '2026-12-28', 2], 'typed text, date and reason stay, ' + say);
    assert.deepEqual(r.after, [0, 0, true], say); assert.equal(r.send, true, say);
    assert.ok(r.phone && r.phone < 1900, 'Phones: line greyed after one server wait, ' + say); assert.equal(r.phoneOthers, 1, say); assert.equal(r.phoneGone, 0, say);
  }
});
