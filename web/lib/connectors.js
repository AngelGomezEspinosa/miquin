// Broker connections on the PC: Trade Republic (via pytr) and MyInvestor (via the user's own browser session).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './platform.js';
import { sessions, newSession, fail, resolveSymbols, walk, mapTradeRepublic, parseMyInvestor } from '../../shared/lib/connectors-common.js';
export * from '../../shared/lib/connectors-common.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..'); // project root (.venv-tr lives there)
const DATA = path.join(DATA_DIR, 'connectors');
fs.mkdirSync(DATA, { recursive: true });
const IS_WIN = process.platform === 'win32';
const VENV = path.join(ROOT, '.venv-tr');
const VENV_PY = IS_WIN ? path.join(VENV, 'Scripts', 'python.exe') : path.join(VENV, 'bin', 'python');

// ---------------- helpers ----------------
function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true, ...opts });
    let out = '', err = '';
    p.stdout?.on('data', (d) => (out += d));
    p.stderr?.on('data', (d) => (err += d));
    p.on('error', (e) => resolve({ code: -1, out, err: err + e.message }));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

// =====================================================================
// Trade Republic
// =====================================================================
async function findSystemPython() {
  for (const [cmd, args] of IS_WIN ? [['py', ['-3']], ['python', []], ['python3', []]] : [['python3', []], ['python', []]]) {
    const r = await run(cmd, [...args, '-c', 'import sys; print(sys.version_info[:2] >= (3, 10))']);
    if (r.code === 0 && r.out.trim() === 'True') return [cmd, args];
  }
  return null;
}

/** Creates .venv-tr with pytr the first time it is needed. */
async function ensurePytr(s) {
  if (fs.existsSync(VENV_PY)) {
    const r = await run(VENV_PY, ['-c', 'import pytr']);
    if (r.code === 0) return true;
  }
  s.message = 'Instalando el componente de Trade Republic (solo la primera vez, 1-2 minutos)…';
  const py = await findSystemPython();
  if (!py) throw new Error('Necesitas Python 3.10 o superior instalado (python.org) para conectar con Trade Republic.');
  if (!fs.existsSync(VENV_PY)) {
    const r = await run(py[0], [...py[1], '-m', 'venv', VENV]);
    if (r.code !== 0) throw new Error('No se pudo crear el entorno de Python: ' + r.err.slice(-300));
  }
  const r = await run(VENV_PY, ['-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', 'pytr']);
  if (r.code !== 0) throw new Error('No se pudo instalar pytr: ' + r.err.slice(-300));
  return true;
}

export function startTradeRepublic({ phone, pin, notBefore = 0 }) {
  const s = newSession('traderepublic');
  if (!/^\+\d{8,15}$/.test(String(phone || '').replace(/\s/g, ''))) { fail(s, 'Número de teléfono no válido. Usa el formato internacional, p. ej. +34600123456.'); return s; }
  (async () => {
    try {
      await ensurePytr(s);
      s.status = 'connecting'; s.message = 'Conectando con Trade Republic…';
      const bridge = process.env.MIQUIN_TR_BRIDGE || path.join(import.meta.dirname, '..', 'connectors', 'tr_bridge.py');
      const proc = spawn(VENV_PY, ['-u', bridge], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
      s.proc = proc;
      s.cleanup = () => { try { proc.kill(); } catch {} };
      let buf = '', stderr = '';
      proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
      proc.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          let m; try { m = JSON.parse(line); } catch { continue; }
          onTrMessage(s, m).catch((e) => fail(s, e.message));
        }
      });
      proc.on('close', (code) => {
        if (s.status !== 'done' && s.status !== 'error' && s.status !== 'cancelled' && s.status !== 'mapping') {
          fail(s, `La conexión terminó inesperadamente (código ${code}). ${stderr.split('\n').filter(Boolean).slice(-2).join(' ')}`);
        }
      });
      proc.stdin.write(JSON.stringify({ phone: String(phone).replace(/\s/g, ''), pin: pin ? String(pin) : '', data_dir: DATA, not_before: notBefore }) + '\n');
    } catch (e) { fail(s, e.message); }
  })();
  return s;
}

export function sendTrCode(id, code) {
  const s = sessions.get(id);
  if (!s?.proc) throw new Error('Sesión no encontrada');
  s.proc.stdin.write(JSON.stringify({ code: String(code) }) + '\n');
  s.status = 'connecting'; s.message = 'Verificando código…';
}

async function onTrMessage(s, m) {
  if (m.event === 'status') s.message = m.message;
  else if (m.event === 'awaiting') {
    s.status = m.mode === 'authenticator' ? 'need_code' : 'need_confirm';
    s.message = m.mode === 'authenticator' ? 'Introduce el código de tu app de autenticación.' : 'Abre la app de Trade Republic en tu móvil y confirma el inicio de sesión.';
    s.info.countdown = m.countdown;
  } else if (m.event === 'logged_in') {
    s.status = 'downloading'; s.message = m.resumed ? 'Sesión recuperada. Descargando historial…' : 'Sesión iniciada. Descargando historial…';
  } else if (m.event === 'progress') {
    s.progress = { done: m.details, total: m.total, transactions: m.transactions };
    s.message = m.total ? `Descargando detalles de movimientos (${m.details}/${m.total})…` : `Leyendo movimientos (${m.transactions})…`;
  } else if (m.event === 'error') fail(s, m.message);
  else if (m.event === 'result') {
    s.status = 'mapping'; s.message = 'Identificando activos…';
    s.info = { ...s.info, events: m.events, unmapped: m.unmapped, failed: m.failed };
    s.rows = await mapTradeRepublic(m.rows);
    s.status = 'done';
    s.message = `${s.rows.filter((r) => !r.error && !r.skip).length} movimientos listos para importar`;
    s.cleanup?.();
  }
}

// =====================================================================
// MyInvestor (browser-assisted)
// =====================================================================
const BROWSERS = IS_WIN
  ? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe']
  : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
// app.myinvestor.es is now only the origin of the mobile app (it answers 403 in a browser); the web lives in newapp.
const MI_URL = 'https://newapp.myinvestor.es/';
const MI_API = 'https://api.myinvestor.es';
const MI_HOST = /(^|\.)myinvestor\.es$/;

export function startMyInvestor() {
  const s = newSession('myinvestor');
  s.captures = [];
  s.authHeaders = null;
  (async () => {
    try {
      const exe = BROWSERS.find((p) => p && fs.existsSync(p));
      if (!exe) throw new Error('No se encontró Google Chrome ni Microsoft Edge en este equipo.');
      const { default: puppeteer } = await import('puppeteer-core');
      const browser = await puppeteer.launch({
        executablePath: exe, headless: process.env.MIQUIN_HEADLESS === '1' ? 'new' : false, defaultViewport: null,
        userDataDir: path.join(DATA, 'myinvestor-browser'),
        args: ['--no-first-run', '--no-default-browser-check', '--window-size=1280,900'],
      });
      s.browser = browser;
      s.cleanup = () => { browser.close().catch(() => {}); };
      browser.on('disconnected', () => { if (s.status === 'waiting_login' || s.status === 'capturing') fail(s, 'Se cerró la ventana del navegador antes de leer los datos.'); });
      const watch = (page) => {
        page.on('request', (req) => {
          try {
            const u = new URL(req.url());
            if (!MI_HOST.test(u.hostname)) return;
            const h = req.headers();
            if (h.authorization) s.authHeaders = Object.fromEntries(Object.entries(h).filter(([k]) => /^(authorization|x-)/i.test(k)));
          } catch {}
        });
        page.on('response', async (res) => {
          try {
            const u = new URL(res.url());
            if (!MI_HOST.test(u.hostname) || res.status() !== 200) return;
            if (!(res.headers()['content-type'] || '').includes('json')) return;
            const body = await res.json();
            s.captures.push({ url: u.pathname + u.search, body });
            // Only requests made after logging in carry the bearer token.
            if (res.request().headers().authorization && s.status === 'waiting_login') { s.status = 'capturing'; s.message = 'Sesión detectada. Pulsa «Leer datos» para descargar tus inversiones y órdenes.'; }
            updateMiCounts(s);
          } catch {}
        });
      };
      browser.on('targetcreated', async (t) => { const p = await t.page().catch(() => null); if (p) watch(p); });
      const [page] = await browser.pages();
      watch(page);
      s.page = page;
      // puppeteer spawns the browser with windowsHide, so on Windows its first window is created hidden
      // (it shows up as a black rectangle). Minimising and restoring it makes Chrome really show it.
      if (IS_WIN && process.env.MIQUIN_HEADLESS !== '1') {
        try {
          const cdp = await page.createCDPSession();
          const { windowId } = await cdp.send('Browser.getWindowForTarget');
          await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
          await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
          await cdp.detach();
          await page.bringToFront();
        } catch {}
      }
      s.status = 'waiting_login';
      s.message = 'Inicia sesión en la ventana de MyInvestor que se ha abierto.';
      await page.goto(MI_URL, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    } catch (e) { fail(s, e.message); }
  })();
  return s;
}

function updateMiCounts(s) {
  const { orders, positions } = parseMyInvestor(s.captures);
  s.info = { responses: s.captures.length, orders: orders.length, positions: positions.length };
}

/** Actively requests the known MyInvestor endpoints from inside the logged-in page, then parses everything. */
export async function finishMyInvestor(id) {
  const s = sessions.get(id);
  if (!s?.browser) throw new Error('Sesión no encontrada');
  s.status = 'reading'; s.message = 'Leyendo tus inversiones y órdenes…';
  try {
    const page = (await s.browser.pages()).find((p) => p.url().includes('myinvestor')) || s.page;
    if (!s.authHeaders) throw new Error('Todavía no se ha detectado tu sesión de MyInvestor. Inicia sesión en la ventana y vuelve a intentarlo.');
    // Same requests the web makes, sent from the logged-in page. Returns the unwrapped `payload.data`.
    const call = async (ep) => {
      const body = await page.evaluate(async (url, headers) => {
        try {
          const r = await fetch(url, { credentials: 'include', headers: { accept: 'application/json', ...headers } });
          if (!r.ok) return null;
          return await r.json();
        } catch { return null; }
      }, MI_API + ep, s.authHeaders).catch(() => null);
      if (!body) return null;
      s.captures.push({ url: ep, body });
      return body.payload?.data ?? body;
    };
    const list = (v) => (Array.isArray(v) ? v : []);
    const ymd = new Date().toISOString().slice(0, 10);
    const funds = '/cperf-server/api';
    const accounts = new Set(list(await call(`${funds}/v2/securities-accounts/self-basic`)).map((a) => a?.accountId).filter(Boolean));
    walk(s.captures.map((c) => c.body), (o) => { if (o.accountId && (o.securitiesAccountInvestments || o.hasFundsOperations != null)) accounts.add(o.accountId); });
    for (const acc of accounts) {
      await call(`${funds}/v2/securities-accounts/${acc}`); // positions
      const orders = (await call(`${funds}/v3/securities-accounts/${acc}/orders?dateFrom=20100101&dateTo=${ymd.replaceAll('-', '')}`)) ?? (await call(`${funds}/v3/securities-accounts/${acc}/orders`));
      // The list lacks executed shares/prices; each order's detail has them.
      const refs = [...new Set(list(orders).map((o) => o?.reference).filter(Boolean))];
      for (const [i, ref] of refs.entries()) {
        s.message = `Leyendo órdenes de fondos (${i + 1}/${refs.length})…`;
        await call(`${funds}/v2/securities-accounts/${acc}/orders/${encodeURIComponent(ref)}`);
      }
    }
    // Stocks and ETFs.
    const stock = list(await call(`/broker/v2/stock-orders?dateFrom=2010-01-01&dateTo=${ymd}`));
    for (const [i, o] of stock.entries()) {
      if (o?.id == null) continue;
      s.message = `Leyendo órdenes de acciones y ETFs (${i + 1}/${stock.length})…`;
      await call(`/broker/v2/stock-orders/${encodeURIComponent(o.id)}`);
    }
    // Keep a local copy of what was read so the mapping can be improved if needed.
    fs.writeFileSync(path.join(DATA, `myinvestor-captura-${new Date().toISOString().slice(0, 10)}.json`), JSON.stringify(s.captures, null, 1));
    const { orders, positions } = parseMyInvestor(s.captures);
    s.info = { responses: s.captures.length, orders: orders.length, positions: positions.length };
    s.status = 'mapping'; s.message = 'Identificando activos…';
    s.rows = orders;
    s.positions = positions;
    await resolveSymbols(s.rows, 'EUR');
    await resolveSymbols(s.positions, 'EUR');
    s.status = 'done';
    s.message = orders.length ? `${orders.length} órdenes encontradas` : positions.length ? 'No se encontraron órdenes, pero sí tus posiciones actuales' : 'No se encontraron datos de inversión';
    s.cleanup();
  } catch (e) { fail(s, e.message); }
}
