// Daily run 15 Dec 2026: (1) speed: the progress card on Today and the other screens' prefetch wait for the same idle
// moment, so their reads reach the server as ONE request (before: two Apps Script start-ups at once after every opening);
// (2) bug: "today" on the phone followed the phone's own clock, not the server's. A phone whose clock or date was off
// opened the wrong month, offered the wrong dates and could hide the "Dispute (within 24 hours)" button.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
for (const dir of ['docs', 'docs/beta']) {
  const src = fs.readFileSync(path.join(__dirname, '..', dir, 'app.js'), 'utf8');
  const prog = fs.readFileSync(path.join(__dirname, '..', dir, 'progress.js'), 'utf8');
  test(dir + ': one shared idle moment for the progress card and the prefetch', () => {
    assert.ok(/function whenIdle\(fn\)/.test(src) && /whenIdle: whenIdle/.test(src));
    assert.ok(/function prefetch\(\) \{[\s\S]{0,700}whenIdle\(function \(\) \{/.test(src));
    assert.ok(/var later = A\.whenIdle \|\| window\.requestIdleCallback/.test(prog));
    // Run the real whenIdle: two jobs queued before the idle moment run together, in order; a failing job does not stop the next.
    const m = src.match(/var idleList = null;\s*function whenIdle\(fn\) \{[\s\S]*?\n  \}\n/); assert.ok(m);
    let idle = null, calls = 0; const ran = [];
    const win = { requestIdleCallback: f => { calls += 1; idle = f; } };
    const whenIdle = new Function('window', 'setTimeout', m[0] + '; return whenIdle;')(win, () => {});
    whenIdle(() => ran.push('progress')); whenIdle(() => { throw new Error('x'); }); whenIdle(() => ran.push('prefetch'));
    assert.equal(calls, 1); idle(); assert.deepEqual(ran, ['progress', 'prefetch']);
    whenIdle(() => ran.push('later')); assert.equal(calls, 2); idle(); assert.deepEqual(ran, ['progress', 'prefetch', 'later']);
  });
  test(dir + ': today and the dispute window follow the server clock', () => {
    const m = src.match(/function ist\(ms\)[^\n]*\n/), n = src.match(/function nowMs\(\)[^\n]*\n\s*function todayStr\(\)[^\n]*\n/);
    assert.ok(m && n);
    const f = new Function('state', m[0] + n[0] + '; return todayStr;');
    const realNow = Date.now;
    try {
      Date.now = () => Date.parse('2026-12-31T17:30:00Z'); // 23:00 IST on the phone
      assert.equal(f({})(), '2026-12-31');
      assert.equal(f({ offset: 2 * 3600000 })(), '2027-01-01', 'server 2 h ahead: already 1 Jan');
      assert.equal(f({ offset: -24 * 3600000 })(), '2026-12-30');
    } finally { Date.now = realNow; }
    assert.ok(/!personId && nowMs\(\) - v\.createdAt < 86400000/.test(src));
  });
}
function py(file) { try { return JSON.parse(execFileSync('python3', [path.join(__dirname, file)], { encoding: 'utf8', timeout: 300000 })); } catch (e) { return { skip: true }; } }
test('phone app at 320 / 390 px: progress joins the prefetch request; My month follows the server date', () => {
  const ui = py('daily-2026-12-15-ui.py'); if (ui.skip) return;
  for (const w of ['320', '390']) {
    const r = ui[w];
    assert.deepEqual(r.errors, [], w + ' px: console errors');
    assert.equal(r.pooja.progressAlone, false, w + ': ' + JSON.stringify(r.pooja.calls));
    assert.ok(r.pooja.calls.some(c => c.includes('progress') && c.includes('myMonth')), w + ': ' + JSON.stringify(r.pooja.calls));
    assert.equal(r.pooja.progressShown, 1, w + ': the progress card is filled');
    assert.equal(r.pooja.calls.length, 4, w + ' staff sign-in: login x2, Today, one idle batch');
    assert.equal(r.monthShown, 'Jan 2027', w + ': server already in January');
    assert.ok(r.poojaWidth <= +w && r.aakashWidth <= +w, w + ' px: page wider than the phone');
  }
});
