// Bug fix 23 Dec 2026 (Vikas): a camera problem was shown for a moment and then covered by the generic
// "Something went wrong on this screen", so the real reason was never seen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
for (const f of ['docs/app.js', 'docs/beta/app.js']) {
  test(f + ': a message already shown is not covered by "Something went wrong"; an unexpected error says what failed', () => {
    const s = fs.readFileSync(__dirname + '/../' + f, 'utf8');
    const m = s.match(/function screenError\(e\) \{[\s\S]*?\n  \}/);
    assert.ok(m, 'screenError exists');
    const seen = [];
    const screenError = new Function('toast', m[0] + '; return screenError;')((t) => seen.push(t));
    screenError(Object.assign(new Error('Camera permission is off.'), { shown: true }));
    screenError(Object.assign(new Error('x'), { code: 'BLOCKED' }));
    assert.deepEqual(seen, []);
    screenError(new TypeError("Cannot read properties of undefined (reading 'at')"));
    assert.match(seen[0], /Something went wrong on this screen \(Cannot read properties of undefined/);
    assert.equal((s.match(/\.catch\(function \(e\) \{ screenError\(e\); \}\)/g) || []).length, 2);
    assert.equal((s.match(/(state\.camera = false;|\{) toast\(e\.message, true\); throw e;/g) || []).length, 0, 'every shown camera / location message is marked as shown');
  });
}
