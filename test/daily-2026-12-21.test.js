// Daily run 21 Dec 2026 (owner screens). Bugs: (1) Sunday duty hours could not be moved past the old end (the start was
// always saved first and checked against the stored end); (2) a person whose Sunday roster is not one of the four choices
// could not be saved at all. Speed: Sunday duty hours sends only a changed time (one server wait instead of two).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('docs/beta is in step; Sunday save picks the order the server accepts', () => {
  assert.equal(read('docs/beta/app-admin.js'), read('docs/app-admin.js'));
  const a = read('docs/app-admin.js');
  assert.ok(a.includes("if (calls.length === 2 && !(s1 < e0)) calls.reverse();"));
  assert.ok(a.includes("(as now)"));
});
test('phone app at 320 / 390 px (owner): Sunday hours later / earlier / one change; custom roster saved', () => {
  let ui; try { ui = JSON.parse(execFileSync('python3', [path.join(__dirname, 'daily-2026-12-21-ui.py')], { encoding: 'utf8', timeout: 300000, stdio: 'pipe' })); } catch (e) { if (!/No module named .playwright/.test(String(e.stderr))) throw e; return; }
  for (const w of ['320', '390']) {
    const r = ui[w], say = w + ' px: ' + JSON.stringify(r);
    assert.deepEqual(r.errors, [], say); assert.ok(r.wide <= 0, say);
    assert.deepEqual(r.later.stored, ['18:00', '20:00'], 'moved past the old end, ' + say);
    assert.deepEqual(r.earlier.stored, ['10:00', '12:00'], say);
    assert.deepEqual(r.endOnly.stored, ['10:00', '13:00'], say);
    assert.deepEqual(r.endOnly.writes, ['sundayDutyEnd'], 'only the changed time is sent, ' + say);
    assert.ok(r.endOnly.savedMs > 1100 && r.endOnly.savedMs < 1500, 'one server wait (1.2 s), ' + say);
    assert.match(r.rosterChoice, /Sundays 2 off/, say);
    assert.deepEqual(r.pooja, { phone: '9876500000', sundayOff: [2] }, say);
  }
});
