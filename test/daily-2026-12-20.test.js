// Daily run 20 Dec 2026. Bug: on Today › Going out (and Late or leaving early) a slower, older answer of the live effect
// painted over the newer one (40 min typed, "Up to 15 min is free" shown). Speed: a picked date / reason / Full-Half on
// Apply and a picked time / date / kind on "Late or leaving early" ask for the result at once; typing still waits 350 ms.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('docs/beta is in step; effect answers are numbered; typing keeps its pause', () => {
  assert.equal(read('docs/beta/app.js'), read('docs/app.js'));
  const app = read('docs/app.js');
  assert.ok(app.includes('if (my !== box._effSeq) return;'));
  assert.ok(app.includes("text.addEventListener('input', function () { preview(); });"), 'typing still waits for a pause');
  assert.ok(app.includes("mins.addEventListener('input', function () { effectInto(eff, { kind: 'out', minutes: +mins.value }); });"), 'typed minutes still wait');
});
test('phone app at 320 / 390 px: newest effect wins; picked choices answered after one server wait', () => {
  let ui; try { ui = JSON.parse(execFileSync('python3', [path.join(__dirname, 'daily-2026-12-20-ui.py')], { encoding: 'utf8', timeout: 300000, stdio: 'pipe' })); } catch (e) { if (!/No module named .playwright/.test(String(e.stderr))) throw e; return; }
  for (const w of ['320', '390']) {
    const r = ui[w], say = w + ' px: ' + JSON.stringify(r);
    assert.deepEqual(r.errors, [], say); assert.ok(r.wide <= 0, say);
    assert.ok(!/Up to 15 min is free/.test(r.out40), '40 min is not shown as free, ' + say);
    assert.ok(/15 min are beyond the bank/.test(r.out40), say);
    assert.ok(/bank/.test(r.lateText), say);
    assert.ok(r.lateMs > 1100 && r.lateMs < 1400, 'late / early effect after one wait (1.2 s), ' + say);
    assert.ok(r.applyMs > 1100 && r.applyMs < 1400, 'Apply result after one wait (1.2 s), ' + say);
  }
});
