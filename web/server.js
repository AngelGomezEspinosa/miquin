import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { handle, HttpError } from '../shared/lib/api.js';
import { VENDOR, iconSprite } from '../shared/lib/vendor.js';

const PORT = Number(process.env.PORT) || 3737;
const ROOT = import.meta.dirname;
const PUBLIC = path.join(ROOT, '..', 'shared', 'ui'); // the interface, shared with the Android app
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve, reject) => {
  let s = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { s += c; if (s.length > 50e6) reject(new HttpError(413, 'Demasiado grande')); });
  req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new HttpError(400, 'JSON inválido')); } });
  req.on('error', reject);
});

// ---------------- server ----------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const out = await handle(req.method, url.pathname, url.searchParams, ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req));
      if (out.__raw != null) {
        const extra = out.file ? { 'Content-Disposition': `attachment; filename="${out.file}"` } : {};
        if (out.cache) extra['Cache-Control'] = 'public, max-age=604800';
        return send(res, 200, typeof out.__raw === 'string' ? out.__raw : Buffer.from(out.__raw), out.type, extra);
      }
      return send(res, 200, out);
    }
    if (url.pathname === '/vendor/icons.svg') return send(res, 200, iconSprite(), 'image/svg+xml', { 'Cache-Control': 'public, max-age=86400' });
    let file = VENDOR[url.pathname];
    if (!file) {
      const p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
      file = path.join(PUBLIC, p);
      if (!file.startsWith(PUBLIC)) throw new HttpError(403, 'Prohibido');
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html');
    }
    send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.message || 'Error interno' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}`;
  console.log(`\n  miQuin funcionando en ${url}\n  (Ctrl+C para detener)\n`);
  if (process.env.NO_BROWSER !== '1') {
    const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open ${url}` : `xdg-open ${url}`;
    exec(cmd);
  }
});
