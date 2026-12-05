// Demo portfolio with real tickers at real market prices, to try the app without connecting a broker.
// Everything it creates is recorded so it can be removed without touching the user's own data.
import { db, getSettings, tx, bumpVersion } from './db.js';
import { refreshMarket, ensureAssetRow, fxSymbol } from './market.js';
import { addDays, todayStr } from './analytics.js';

const DEMO_NAME = 'Cartera de demo';
const ASSETS = {
  'VWCE.DE': { name: 'Vanguard FTSE All-World UCITS ETF (Acc)', type: 'ETF' },
  AAPL: { name: 'Apple Inc.', type: 'STOCK' },
  MSFT: { name: 'Microsoft Corporation', type: 'STOCK' },
  'SAN.MC': { name: 'Banco Santander, S.A.', type: 'STOCK' },
  NKE: { name: 'NIKE, Inc.', type: 'STOCK' },
};

const getDemo = () => { try { return JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'demo'").get()?.value || 'null'); } catch { return null; } };
const setDemo = (v) => db.prepare("INSERT INTO settings(key, value) VALUES ('demo', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(v));
export const demoStatus = () => ({ loaded: !!getDemo() });

/** Close price on or before `date` (null if there is no market data). */
const closeAt = (sym, date) => db.prepare('SELECT close FROM prices WHERE symbol = ? AND date <= ? ORDER BY date DESC LIMIT 1').get(sym, date)?.close ?? null;
const monthStart = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

export async function createDemo() {
  if (getDemo()) throw Object.assign(new Error('La demo ya está cargada'), { status: 400 });
  const today = todayStr();
  const start = monthStart(today, -36);
  for (const [sym, a] of Object.entries(ASSETS)) ensureAssetRow(sym, a);
  const res = await refreshMarket(Object.fromEntries(Object.keys(ASSETS).map((s) => [s, addDays(start, -10)])), { profile: false }).catch((e) => ({ errors: [{ error: e.message }] }));
  // Exchange rate for the USD stocks.
  const base = getSettings().baseCurrency;
  if (base !== 'USD') await refreshMarket({ [fxSymbol('USD', base)]: addDays(start, -10) }, { profile: false }).catch(() => {});
  const missing = Object.keys(ASSETS).filter((s) => closeAt(s, today) == null);
  if (missing.length) throw Object.assign(new Error(`No se pudieron descargar las cotizaciones (${missing.join(', ')}). La demo necesita conexión a internet.`), { status: 502 });

  const rows = [];
  const buy = (date, symbol, { quantity, amount, note }) => {
    const p = closeAt(symbol, date);
    if (p == null) return;
    const q = quantity ?? Math.floor((amount / p) * 1e4) / 1e4;
    if (q > 0) rows.push({ type: 'buy', date, symbol, quantity: q, price: +p.toFixed(4), fees: 1, note });
  };
  const sell = (date, symbol, quantity, note) => { const p = closeAt(symbol, date); if (p != null) rows.push({ type: 'sell', date, symbol, quantity, price: +p.toFixed(4), fees: 1, note }); };

  for (let m = 0; m < 36; m++) {
    const d = monthStart(today, -36 + m);
    if (d > today) break;
    rows.push({ type: 'deposit', date: d, amount: 600, note: 'Aportación mensual' });
    buy(addDays(d, 2), 'VWCE.DE', { amount: 400, note: 'Plan de inversión mensual' });
    if (m % 3 === 0) buy(addDays(d, 9), 'AAPL', { quantity: 3 });
    if (m % 3 === 2) rows.push({ type: 'interest', date: addDays(d, 27), amount: 4.8, taxes: 0.91, note: 'Intereses de la cuenta' });
  }
  buy(addDays(start, 15), 'MSFT', { quantity: 10 });
  buy(addDays(start, 40), 'SAN.MC', { quantity: 400 });
  sell(monthStart(today, -12), 'MSFT', 5, 'Venta parcial con ganancia');
  // A loss followed by a repurchase within two months: the loss is deferred (two-month rule).
  buy(addDays(start, 60), 'NKE', { quantity: 15 });
  sell(monthStart(today, -20), 'NKE', 15, 'Venta con pérdida');
  buy(addDays(monthStart(today, -20), 35), 'NKE', { quantity: 15, note: 'Recompra antes de 2 meses' });

  const created = { portfolio: null, watchlist: [], targets: [], alerts: [], goals: [] };
  tx(() => {
    const pid = Number(db.prepare('INSERT INTO portfolios(name, track_cash, color) VALUES (?, 1, ?)').run(DEMO_NAME, '#a77bff').lastInsertRowid);
    created.portfolio = pid;
    const ins = db.prepare(`INSERT INTO transactions(portfolio_id, type, date, symbol, quantity, price, amount, fees, taxes, currency, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of rows) {
      const cur = r.symbol ? db.prepare('SELECT currency FROM assets WHERE symbol = ?').get(r.symbol)?.currency || base : base;
      ins.run(pid, r.type, r.date, r.symbol || null, r.quantity ?? null, r.price ?? null, r.amount ?? null, r.fees || 0, r.taxes || 0, cur, r.note || null);
    }
    for (const s of ['NVDA', 'BTC-USD']) {
      if (db.prepare('SELECT 1 FROM watchlist WHERE symbol = ?').get(s)) continue;
      ensureAssetRow(s, {});
      db.prepare('INSERT INTO watchlist(symbol) VALUES (?)').run(s);
      created.watchlist.push(s);
    }
    if (!db.prepare('SELECT 1 FROM targets LIMIT 1').get()) {
      for (const [k, w] of [['VWCE.DE', 70], ['AAPL', 10], ['MSFT', 5], ['SAN.MC', 10], ['NKE', 5]]) db.prepare('INSERT INTO targets(key, weight) VALUES (?, ?)').run(k, w);
      created.targets = true;
    }
    const aapl = closeAt('AAPL', today);
    created.alerts.push(Number(db.prepare("INSERT INTO alerts(kind, symbol, threshold, note) VALUES ('above', 'AAPL', ?, 'Demo: vender una parte')").run(Math.round(aapl * 1.15)).lastInsertRowid));
    created.goals.push(Number(db.prepare(`INSERT INTO goals(name, kind, target, target_date, monthly, expected_return, linked) VALUES ('Demo: entrada de una casa', 'goal', 60000, ?, 600, 6, 1)`).run(monthStart(today, 60)).lastInsertRowid));
    setDemo(created);
  });
  bumpVersion();
  // Remaining market data (watchlist, profiles) in the background.
  refreshMarket({ NVDA: addDays(today, -365), 'BTC-USD': addDays(today, -365), ...Object.fromEntries(Object.keys(ASSETS).map((s) => [s, start])) }).catch(() => {});
  return { portfolioId: created.portfolio, transactions: rows.length };
}

export function removeDemo() {
  const d = getDemo();
  if (!d) return { ok: true };
  tx(() => {
    if (d.portfolio) db.prepare('DELETE FROM portfolios WHERE id = ?').run(d.portfolio);
    for (const s of d.watchlist || []) db.prepare('DELETE FROM watchlist WHERE symbol = ?').run(s);
    if (d.targets === true) db.exec('DELETE FROM targets');
    for (const id of d.alerts || []) db.prepare('DELETE FROM alerts WHERE id = ?').run(id);
    for (const id of d.goals || []) db.prepare('DELETE FROM goals WHERE id = ?').run(id);
    if (!db.prepare('SELECT 1 FROM portfolios LIMIT 1').get()) db.prepare('INSERT INTO portfolios(name, track_cash, color) VALUES (?, 0, ?)').run('Mi cartera', '#5b8def');
    db.prepare("DELETE FROM settings WHERE key = 'demo'").run();
  });
  bumpVersion();
  return { ok: true };
}
