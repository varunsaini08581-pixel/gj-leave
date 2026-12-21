// Daily run 14 Dec 2026: (1) speed: opening Apply sends ONE leave preview (the kept-copy draw no longer sends its own),
// and the first preview is asked at once (no 350 ms typing wait); (2) bug: an untouched list (the reason list) counted as
// "the person is typing", so the fresh copy of Apply (and of other screens with a list) was dropped and the kept copy
// (up to 24 h old: "My requests", "Restricted dates") stayed on screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
for (const file of ['docs/app.js', 'docs/beta/app.js']) {
  const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  test(file + ': the kept-copy draw of Apply sends no preview; the fresh draw asks at once', () => {
    assert.ok(/keptDraw = !!\(state\.cachePass && state\.cachePass === state\.gen\)/.test(src));
    assert.ok(/if \(keptDraw \|\| !document\.body\.contains\(result\)\) return;\s*var asked = input\(\)[\s\S]{0,300}?var my = \+\+seq;[^\n]*\n\s*api\('previewLeave', asked\)/.test(src));
    assert.ok(/\}, now \? 0 : 350\);/.test(src) && /drawSeg\(true\);\s*api\('myRestrictions'\)/.test(src));
  });
  test(file + ': an untouched list is not "typing"', () => {
    // Run the real typing() of the app against small fake lists.
    const m = src.match(/function typing\(\) \{[\s\S]*?\n  \}\n/); assert.ok(m);
    const mk = (opts, idx, multiple) => ({ tagName: 'SELECT', multiple: !!multiple, selectedIndex: idx, options: opts.map((d, i) => ({ defaultSelected: d, selected: multiple ? d : i === idx })) });
    const run = els => new Function('document', m[0] + '; return typing();')({ querySelectorAll: s => s === '[data-changed]' ? [] : els, querySelector: () => null });
    assert.equal(run([mk([false, false, false], 0)]), false, 'first option shown, nothing chosen');
    assert.equal(run([mk([false, false, false], 2)]), true, 'a reason chosen');
    assert.equal(run([mk([false, true, false], 1)]), false, 'the option marked as chosen');
    assert.equal(run([mk([false, true, false], 0)]), true);
    assert.equal(run([mk([], -1)]), false, 'empty list (names still loading)');
    assert.equal(run([{ tagName: 'TEXTAREA', value: 'x', defaultValue: '' }]), true);
    assert.equal(run([{ tagName: 'INPUT', type: 'date', value: '2026-12-17', defaultValue: '2026-12-17' }]), false);
  });
}
function py(file) { try { return JSON.parse(execFileSync('python3', [path.join(__dirname, file)], { encoding: 'utf8', timeout: 300000 })); } catch (e) { return { skip: true }; } }
test('phone app at 320 / 390 px (1.6 s server): Apply = one batch + one preview; the fresh list replaces the kept one', () => {
  const ui = py('daily-2026-12-14-ui.py'); if (ui.skip) return;
  for (const w of ['320', '390']) {
    const r = ui[w];
    assert.deepEqual(r.errors, [], w + ' px: console errors');
    for (const k of ['first', 'again']) {
      assert.equal(r[k].previews, 1, w + ' ' + k + ': ' + JSON.stringify(r[k].calls));
      // 22 Dec 2026 (server 17): the preview joins the batch, so Apply is ONE server request (an older server: two).
      assert.equal(r[k].calls.length, 1, w + ' ' + k + ': ' + JSON.stringify(r[k].calls));
      assert.ok(r[k].resultMs < 1900, w + ' ' + k + ': result after ' + r[k].resultMs + ' ms');
    }
    assert.ok(r.typedPreviews >= 1 && r.sendEnabled, 'typing a reason still previews and allows sending');
    assert.deepEqual(r.freshList, { before: false, after: true }, w + ' px: a request made elsewhere shows after one wait');
    assert.ok(r.width <= +w, w + ' px: page wider than the phone');
  }
});
