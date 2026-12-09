// The redesigned test copy (docs/beta) must pass every phone-app test that the live app passes.
// Runs the phone-app suites (round 2, 4, 6) once more, pointed at docs/beta/app.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process');
const ROOT = path.join(__dirname, '..');

test('docs/beta passes the phone-app suites of the live app', { skip: !fs.existsSync(path.join(ROOT, 'docs/beta/app.js')) }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gj-beta-'));
  ['round2', 'round4', 'round6'].forEach(name => {
    let src = fs.readFileSync(path.join(__dirname, name + '.test.js'), 'utf8');
    src = src.replace(/const ROOT = __dirname \+ '\/\.\.';/, 'const ROOT = ' + JSON.stringify(ROOT) + ';')
      .split("'/docs/app.js'").join("'/docs/beta/app.js'")
      .split("require('./").join("require('" + __dirname + "/");
    fs.writeFileSync(path.join(dir, name + '.test.js'), src);
  });
  const r = cp.spawnSync(process.execPath, ['--test'].concat(['round2', 'round4', 'round6'].map(n => path.join(dir, n + '.test.js'))), { encoding: 'utf8', env: (function () { const e = Object.assign({}, process.env); delete e.NODE_TEST_CONTEXT; return e; })() });
  const fail = /# fail (\d+)/.exec(r.stdout), pass = /# pass (\d+)/.exec(r.stdout);
  assert.ok(pass && +pass[1] > 50, 'the suites ran: ' + (pass && pass[1]));
  assert.equal(fail && +fail[1], 0, r.stdout.split('\n').filter(l => /^not ok/.test(l)).join('\n'));
});
