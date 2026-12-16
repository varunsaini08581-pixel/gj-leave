// Daily run 17 Dec 2026. Speed: an action the server has accepted shows on the screen at once (check-in / check-out card, the decided
// card in Approvals), not after a second server wait; Varun's More asks for the names only when "Set a PIN" is opened.
// Bugs: Team / My progress never opened for Aakash and Varun; a late progress answer painted over another tab; copies kept on the
// phone stayed there after the server had closed the sign-in; Apply said nothing when a request could not be checked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('docs/beta has the same app files as docs', () => {
  for (const f of ['app.js', 'app-admin.js', 'progress.js', 'styles.css', 'sw.js', 'push.js', 'camera.js', 'icons.js']) assert.equal(read('docs/beta/' + f), read('docs/' + f), f);
});
test('phone app at 320 / 390 px: progress screens, accepted actions, kept copies, Apply without a connection', () => {
  let ui; try { ui = JSON.parse(execFileSync('python3', [path.join(__dirname, 'daily-2026-12-17-ui.py')], { encoding: 'utf8', timeout: 300000, stdio: 'pipe' })); } catch (e) { if (!/No module named .playwright/.test(String(e.stderr))) throw e; return; }
  for (const w of ['320', '390']) {
    const r = ui[w], say = w + ' px: ' + JSON.stringify(r);
    assert.deepEqual(r.errors, [], say); assert.ok(r.wide <= 0, say);
    assert.equal(r['team-aakash'], true, 'Team progress opens for Aakash, ' + say); assert.equal(r['team-varun'], true, say);
    assert.equal(r['names-varun'], 0, say); assert.deepEqual(r['pin-names'], [true, 1], 'names are asked once, when needed, ' + say);
    assert.equal(r.late, true, 'a late progress answer stays off the More tab, ' + say); assert.equal(r.mine, true, say);
    assert.ok(r.checkin < 2100, 'check-in shown after one server wait (1.2 s), not two, ' + say); assert.equal(r.again, 0, 'no second "Check in", ' + say); assert.equal(r.fresh, 1, say);
    assert.equal(r.check, true, say); assert.equal(r.check2, true, say);
    assert.deepEqual(r.kept, [true, -1], 'kept copies go with the sign-in, ' + say);
    assert.ok(r.settled && r.settled < 2100, say); assert.equal(r.others, 1, 'only the decided card, ' + say);
    assert.deepEqual(r.status, ['Approved', 'Pending'], say); assert.deepEqual(r.refused, [0, true], 'a refused action leaves the card usable, ' + say);
  }
});
