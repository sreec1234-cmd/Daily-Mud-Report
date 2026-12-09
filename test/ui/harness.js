'use strict';
// Development harness: serves the window in a normal browser and answers window.api calls over HTTP,
// using the same database class and permission map as the Electron main process.
// Usage: node test/ui/harness.js [dbFile] [port]
const http = require('http');
const fs = require('fs');
const path = require('path');
const { MudDatabase } = require('../../src/db');
const { PERMS } = require('../../src/stage1');

const ROOT = path.join(__dirname, '..', '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

const SHIM = `
(function () {
  const enc = (k, v) => (v instanceof Uint8Array ? { __bytes: btoa(Array.from(v, (c) => String.fromCharCode(c)).join('')) } : v);
  const dec = (k, v) => (v && typeof v === 'object' && typeof v.__bytes === 'string' ? Uint8Array.from(atob(v.__bytes), (c) => c.charCodeAt(0)) : v);
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body, enc) });
    const res = JSON.parse(await r.text(), dec);
    if (res && res.ok === false) throw new Error(res.error);
    return res ? res.data : undefined;
  }
  window.api = {
    db: (method, ...args) => post('/__db', { method, args }),
    info: () => post('/__info', {}),
    backup: async () => null,
    showDb: async () => null,
    quit: async () => null,
  };
}());`;

function encode(v) {
  return JSON.stringify(v, (k, x) => {
    if (x && x.type === 'Buffer' && Array.isArray(x.data)) return { __bytes: Buffer.from(x.data).toString('base64') };
    if (x instanceof Uint8Array) return { __bytes: Buffer.from(x).toString('base64') };
    return x;
  });
}
const decode = (s) => JSON.parse(s, (k, v) => (v && typeof v === 'object' && typeof v.__bytes === 'string' ? new Uint8Array(Buffer.from(v.__bytes, 'base64')) : v));

async function start(dbFile, port = 0) {
  const db = await MudDatabase.open(dbFile);
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        let out;
        try {
          if (url === '/__info') out = { ok: true, data: { dbPath: dbFile, version: 'dev' } };
          else {
            const { method, args } = decode(body);
            const perm = Object.prototype.hasOwnProperty.call(PERMS, method) ? PERMS[method] : null;
            if (!perm || method.startsWith('_') || typeof db[method] !== 'function') out = { ok: false, error: `Unknown action: ${method}` };
            else if (perm !== 'public' && !db._can(perm)) out = { ok: false, error: db.session ? 'You do not have permission for this action.' : 'Please sign in first.' };
            else out = { ok: true, data: await db[method](...(args || [])) };
          }
        } catch (err) { out = { ok: false, error: err.message }; }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(encode(out === undefined ? null : out));
      });
      return;
    }
    if (url === '/__shim.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(SHIM); return; }
    const file = path.normalize(path.join(ROOT, url === '/' ? 'renderer/index.html' : url));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    let data = fs.readFileSync(file);
    if (file.endsWith('index.html')) data = Buffer.from(String(data).replace('<script src="../src/services/units.js">', '<script src="/__shim.js"></script>\n  <script src="../src/services/units.js">'));
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { server, db, url: `http://127.0.0.1:${server.address().port}/renderer/index.html` };
}

module.exports = { start };

if (require.main === module) {
  start(process.argv[2] || path.join(ROOT, 'dev.db'), Number(process.argv[3]) || 5180).then((h) => console.log(`Open ${h.url}`));
}
