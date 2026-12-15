// A stand-in for the real set-up, for measuring an app OPENING: GitHub Pages (files) + Apps Script (server).
//   node tools/perf/serve.js <docs folder> <port> [file latency ms = 300] [server latency ms = 1600]
// Files answer after the file latency, with an etag and "check again" (what a phone sees when it opens the app more
// than 10 minutes after the last time: GitHub Pages says max-age=600). The server part is the demo server, but its data
// stays in this process, so a page can be closed and opened again while signed in (the demo inside the page cannot).
// Every file request is counted: GET /_count gives {path: n} and starts again from zero.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), vm = require('node:vm');
const [dir, port, fileMs = '300', apiMs = '1600'] = process.argv.slice(2);
const root = path.resolve(dir);
vm.runInThisContext(fs.readFileSync(path.join(root, 'mock-server.js'), 'utf8'));
const mock = globalThis.GJMock;
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const config = `window.GJ_CONFIG = { API_URL: 'http://localhost:${port}/api', CLIENT_VERSION: 1 };\n`;
let count = {};
function file(name) {
  if (name === 'config.js') return Buffer.from(config);
  const full = path.join(root, name);
  if (!full.startsWith(root + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  const b = fs.readFileSync(full);
  return name === 'index.html' ? Buffer.from(b.toString().replace(/config\.js\?v=[0-9a-f]+/, 'config.js?v=' + hash(config).slice(0, 10))) : b;
}
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/_count') { res.end(JSON.stringify(count)); count = {}; return; }
  if (url.pathname === '/_approve') { mock.approveDevices(); res.end('ok'); return; }
  if (url.pathname === '/api') {
    let body = '';
    req.on('data', c => { body += c; }).on('end', () => {
      const out = JSON.stringify(mock.handle(JSON.parse(body)));
      setTimeout(() => { res.setHeader('Content-Type', 'application/json'); res.end(out); }, +apiMs);
    });
    return;
  }
  const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1)), data = file(name);
  count[name] = (count[name] || 0) + 1;
  setTimeout(() => {
    if (!data) { res.statusCode = 404; return res.end(); }
    const tag = '"' + hash(data).slice(0, 16) + '"';
    res.setHeader('ETag', tag); res.setHeader('Cache-Control', 'max-age=0, must-revalidate');
    res.setHeader('Content-Type', TYPES[path.extname(name)] || 'application/octet-stream');
    if (req.headers['if-none-match'] === tag) { res.statusCode = 304; return res.end(); }
    res.end(data);
  }, +fileMs);
}).listen(+port, () => console.log('serving ' + root + ' on ' + port));
