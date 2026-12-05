// The whole API of the app, independent of how it is served: the PC server exposes it over HTTP
// and the mobile app calls it in-process.
import { db, getSettings, setSettings, tx, dataVersion, bumpVersion } from './db.js';
import { search, refreshMarket, getAsset, decorateAsset, priceSeries, eventSeries, ensureAssetRow, fxSymbol, getLogo, fetchIntraday } from './market.js';
import { chat, portfolioContext, describeError, localModels } from './ai.js';
import * as conn from '#connectors';
import { compute, todayStr, addDays, makeLookup, computeRisk } from './analytics.js';
import { washMonths, addMonths } from './tax.js';
import { createDemo, removeDemo, demoStatus } from './demo.js';
import { parseCSV, toCSV, mapTransactions } from './csv.js';

// ---------------- helpers ----------------
export class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}
const readBody = async (req) => req.body ?? {};
const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));

const TX_TYPES = ['buy', 'sell', 'dividend', 'deposit', 'withdrawal', 'fee', 'tax', 'interest', 'adjustment'];
function validateTx(b) {
  if (!TX_TYPES.includes(b.type)) throw new HttpError(400, 'Tipo de transacción inválido');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '')) throw new HttpError(400, 'Fecha inválida');
  if (!db.prepare('SELECT 1 FROM portfolios WHERE id = ?').get(b.portfolio_id)) throw new HttpError(400, 'Cartera inválida');
  if (['buy', 'sell'].includes(b.type)) {
    if (!b.symbol) throw new HttpError(400, 'Falta el activo');
    if (!(num(b.quantity) > 0)) throw new HttpError(400, 'Cantidad inválida');
    if (!(num(b.price) >= 0)) throw new HttpError(400, 'Precio inválido');
  } else if (b.type === 'dividend' && !b.symbol) throw new HttpError(400, 'Falta el activo');
  else if (!(num(b.amount) >= 0) && !(['fee', 'tax', 'adjustment'].includes(b.type) && num(b.amount) != null)) throw new HttpError(400, 'Importe inválido');
  return {
    portfolio_id: Number(b.portfolio_id), type: b.type, date: b.date, symbol: b.symbol || null,
    quantity: num(b.quantity), price: num(b.price), amount: num(b.amount), fees: num(b.fees) || 0, taxes: num(b.taxes) || 0,
    currency: b.currency || null, fx_rate: num(b.fx_rate), note: b.note || null, ext_id: b.ext_id || null,
    transfer: ['buy', 'sell'].includes(b.type) && ['in', 'out'].includes(b.transfer) ? (b.type === 'sell' ? 'out' : 'in') : null,
  };
}
function insertTx(t) {
  if (!t.currency && t.symbol) t.currency = db.prepare('SELECT currency FROM assets WHERE symbol = ?').get(t.symbol)?.currency || null;
  const r = db.prepare(`INSERT INTO transactions(portfolio_id, type, date, symbol, quantity, price, amount, fees, taxes, currency, fx_rate, note, ext_id, transfer)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(t.portfolio_id, t.type, t.date, t.symbol, t.quantity, t.price, t.amount, t.fees, t.taxes, t.currency, t.fx_rate, t.note, t.ext_id, t.transfer ?? null);
  return Number(r.lastInsertRowid);
}

// ---------------- market data orchestration ----------------
function marketNeeds(extra = {}) {
  const base = getSettings().baseCurrency;
  const needs = {};
  const setNeed = (s, d) => { if (!needs[s] || d < needs[s]) needs[s] = d; };
  const rows = db.prepare(`SELECT t.symbol, MIN(t.date) AS d FROM transactions t JOIN assets a ON a.symbol = t.symbol
    WHERE t.symbol IS NOT NULL AND a.manual = 0 GROUP BY t.symbol`).all();
  for (const r of rows) setNeed(r.symbol, r.d);
  for (const [s, d] of Object.entries(extra)) setNeed(s, d);
  const first = db.prepare('SELECT MIN(date) AS d FROM transactions').get()?.d || addDays(todayStr(), -365);
  // FX for every currency in use
  const curs = new Set();
  for (const r of db.prepare('SELECT DISTINCT currency FROM transactions WHERE currency IS NOT NULL').all()) curs.add(r.currency);
  for (const s of Object.keys(needs)) {
    const a = db.prepare('SELECT currency FROM assets WHERE symbol = ?').get(s);
    if (a?.currency) curs.add(a.currency);
  }
  for (const r of db.prepare('SELECT DISTINCT currency FROM assets WHERE manual = 1').all()) if (r.currency) curs.add(r.currency);
  for (const c of curs) if (c && c !== base) setNeed(fxSymbol(c, base), first);
  return needs;
}

async function ensureMarket(extra = {}, opts = {}) {
  // First pass fetches symbols (learns their currencies); second pass fetches the FX pairs they need.
  const r1 = await refreshMarket(marketNeeds(extra), opts);
  db.exec(`UPDATE transactions SET currency = (SELECT currency FROM assets a WHERE a.symbol = transactions.symbol)
    WHERE currency IS NULL AND symbol IS NOT NULL`);
  const r2 = await refreshMarket(marketNeeds(extra), { profile: false });
  return [...r1.errors, ...r2.errors];
}

const cache = new Map();
function loadContext(pids, benchmark) {
  const settings = getSettings();
  let portfolios = db.prepare('SELECT * FROM portfolios ORDER BY id').all();
  if (pids?.length) portfolios = portfolios.filter((p) => pids.includes(p.id));
  const txs = db.prepare('SELECT * FROM transactions ORDER BY date, id').all();
  const assets = new Map(db.prepare('SELECT * FROM assets').all().map((a) => [a.symbol, decorateAsset(a)]));
  return { portfolios, txs, assets, settings, getSeries: priceSeries, getEvents: eventSeries, benchmark };
}
function computeCached(pids, benchmark) {
  const key = `${(pids || []).join(',')}|${benchmark || ''}|${dataVersion()}|${todayStr()}|${JSON.stringify(getSettings())}`;
  if (cache.has(key)) return cache.get(key);
  const r = compute(loadContext(pids, benchmark));
  cache.set(key, r);
  if (cache.size > 12) cache.delete(cache.keys().next().value);
  return r;
}

// ---------------- routes ----------------
const routes = [];
const route = (method, pattern, fn) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, fn });
};

route('GET', '/api/settings', () => getSettings());
route('PUT', '/api/settings', async (req) => {
  const b = await readBody(req);
  if (b.baseCurrency) b.baseCurrency = String(b.baseCurrency).toUpperCase().slice(0, 3);
  if (b.anthropicKey === undefined || b.anthropicKey === '********') delete b.anthropicKey;
  if (b.localAiKey === undefined || b.localAiKey === '********') delete b.localAiKey;
  if (b.localAiUrl) b.localAiUrl = String(b.localAiUrl).trim().replace(/[/]+$/, '');
  const layoutOnly = Object.keys(b).every((k) => ['homeLayout', 'privacy', 'chartAbsolute'].includes(k));
  setSettings(b);
  if (!layoutOnly) bumpVersion();
  return getSettings();
});

// Portfolios
route('GET', '/api/portfolios', () => db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM transactions t WHERE t.portfolio_id = p.id) AS tx_count FROM portfolios p ORDER BY id`).all());
route('POST', '/api/portfolios', async (req) => {
  const b = await readBody(req);
  if (!b.name?.trim()) throw new HttpError(400, 'Nombre requerido');
  const r = db.prepare('INSERT INTO portfolios(name, track_cash, color) VALUES (?, ?, ?)').run(b.name.trim(), b.track_cash ? 1 : 0, b.color || '#5b8def');
  bumpVersion();
  return { id: Number(r.lastInsertRowid) };
});
route('PUT', '/api/portfolios/:id', async (req, { id }) => {
  const b = await readBody(req);
  db.prepare('UPDATE portfolios SET name = COALESCE(?, name), track_cash = COALESCE(?, track_cash), color = COALESCE(?, color), abroad = COALESCE(?, abroad) WHERE id = ?')
    .run(b.name ?? null, b.track_cash == null ? null : (b.track_cash ? 1 : 0), b.color ?? null, b.abroad == null ? null : (b.abroad ? 1 : 0), Number(id));
  bumpVersion();
  return { ok: true };
});
const cashOf = (pf) => {
  if (!pf) throw new HttpError(404, 'Cartera no encontrada');
  if (!pf.track_cash) throw new HttpError(400, 'Activa «Efectivo» en esta cartera (Ajustes → Carteras)');
  return computeCached([pf.id]).summary.cash;
};
route('GET', '/api/portfolios/:id/cash', (req, { id }) => ({ cash: cashOf(db.prepare('SELECT * FROM portfolios WHERE id = ?').get(Number(id))), currency: getSettings().baseCurrency }));
// Sets the cash balance to `balance` by adding an 'adjustment' for the difference (not counted as a contribution).
route('POST', '/api/portfolios/:id/cash-adjust', async (req, { id }) => {
  const b = await readBody(req);
  const balance = num(b.balance);
  if (balance == null) throw new HttpError(400, 'Saldo inválido');
  const pf = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(Number(id));
  const diff = Math.round((balance - cashOf(pf)) * 100) / 100;
  if (!diff) return { diff: 0 };
  const txId = insertTx({ portfolio_id: pf.id, type: 'adjustment', date: todayStr(), symbol: null, quantity: null, price: null, amount: diff,
    fees: 0, taxes: 0, currency: getSettings().baseCurrency, fx_rate: 1, note: b.note || 'Ajuste de saldo', ext_id: null });
  bumpVersion();
  return { diff, id: txId };
});
route('DELETE', '/api/portfolios/:id', (req, { id }) => {
  if (db.prepare('SELECT COUNT(*) AS n FROM portfolios').get().n <= 1) throw new HttpError(400, 'Debe existir al menos una cartera');
  db.prepare('DELETE FROM portfolios WHERE id = ?').run(Number(id));
  bumpVersion();
  return { ok: true };
});

// Transactions
route('GET', '/api/transactions', (req, p, q) => {
  let sql = `SELECT t.*, COALESCE(a.user_name, a.name) AS asset_name, a.type AS asset_type FROM transactions t LEFT JOIN assets a ON a.symbol = t.symbol`;
  const args = [];
  const where = [];
  if (q.get('p')) { const ids = q.get('p').split(',').map(Number); where.push(`t.portfolio_id IN (${ids.map(() => '?').join(',')})`); args.push(...ids); }
  if (q.get('symbol')) { where.push('t.symbol = ?'); args.push(q.get('symbol')); }
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY t.date DESC, t.id DESC';
  return db.prepare(sql).all(...args);
});
route('POST', '/api/transactions', async (req) => {
  const b = await readBody(req);
  const t = validateTx(b);
  if (t.symbol) ensureAssetRow(t.symbol, b.asset || {});
  const id = insertTx(t);
  bumpVersion();
  if (t.symbol) await ensureMarket({ [t.symbol]: t.date }).catch(() => {});
  return { id };
});
route('PUT', '/api/transactions/:id', async (req, { id }) => {
  const b = await readBody(req);
  const t = validateTx(b);
  if (t.symbol) ensureAssetRow(t.symbol, b.asset || {});
  db.prepare(`UPDATE transactions SET portfolio_id=?, type=?, date=?, symbol=?, quantity=?, price=?, amount=?, fees=?, taxes=?, currency=?, fx_rate=?, note=?, transfer=? WHERE id=?`)
    .run(t.portfolio_id, t.type, t.date, t.symbol, t.quantity, t.price, t.amount, t.fees, t.taxes, t.currency, t.fx_rate, t.note, t.transfer, Number(id));
  bumpVersion();
  return { ok: true };
});
route('DELETE', '/api/transactions/:id', (req, { id }) => {
  db.prepare('DELETE FROM transactions WHERE id = ?').run(Number(id));
  bumpVersion();
  return { ok: true };
});
route('POST', '/api/transactions/bulk-delete', async (req) => {
  const b = await readBody(req);
  const ids = (b.ids || []).map(Number);
  tx(() => { for (const i of ids) db.prepare('DELETE FROM transactions WHERE id = ?').run(i); });
  bumpVersion();
  return { ok: true, deleted: ids.length };
});

// Search & assets
route('GET', '/api/search', async (req, p, q) => {
  const term = (q.get('q') || '').trim();
  if (!term) return [];
  const local = db.prepare(`SELECT symbol, COALESCE(user_name, name) AS name, type, exchange, manual FROM assets
    WHERE (symbol LIKE ? OR name LIKE ? OR user_name LIKE ? OR isin = ?) AND symbol NOT LIKE '%=X'
    AND (manual = 1 OR symbol IN (SELECT symbol FROM transactions)) LIMIT 8`)
    .all(`%${term}%`, `%${term}%`, `%${term}%`, term.toUpperCase());
  let remote = [];
  try { remote = await search(term); } catch { /* offline */ }
  const seen = new Set(local.map((x) => x.symbol));
  return [...local.map((x) => ({ ...x, local: true })), ...remote.filter((x) => !seen.has(x.symbol))];
});
route('GET', '/api/assets', () => db.prepare(`SELECT * FROM assets WHERE symbol NOT LIKE '%=X' ORDER BY symbol`).all().map((a) => {
  const d = decorateAsset(a);
  delete d.profile;
  return d;
}));
route('GET', '/api/assets/:symbol', async (req, { symbol }, q) => {
  symbol = decodeURIComponent(symbol);
  ensureAssetRow(symbol);
  const a0 = getAsset(symbol);
  let errors = [];
  if (!a0.manual) errors = await ensureMarket({ [symbol]: addDays(todayStr(), -365 * 10) }).catch((e) => [{ error: e.message }]);
  return {
    ...assetInBase(getAsset(symbol), priceSeries(symbol), eventSeries(symbol, 'div')),
    splits: eventSeries(symbol, 'split'),
    transactions: db.prepare('SELECT * FROM transactions WHERE symbol = ? ORDER BY date DESC, id DESC').all(symbol),
    inWatchlist: !!db.prepare('SELECT 1 FROM watchlist WHERE symbol = ?').get(symbol),
    notes: db.prepare('SELECT notes FROM assets WHERE symbol = ?').get(symbol)?.notes || '',
    errors,
  };
});
route('PUT', '/api/assets/:symbol', async (req, { symbol }) => {
  symbol = decodeURIComponent(symbol);
  const b = await readBody(req);
  const clean = (v) => (v === '' || v == null ? null : String(v));
  db.prepare('UPDATE assets SET user_name = ?, user_type = ?, user_sector = ?, user_country = ?, isin = COALESCE(?, isin), currency = CASE WHEN manual = 1 THEN COALESCE(?, currency) ELSE currency END WHERE symbol = ?')
    .run(clean(b.userName), clean(b.userType), clean(b.userSector), clean(b.userCountry), clean(b.isin), clean(b.currency), symbol);
  bumpVersion();
  return getAsset(symbol);
});
route('PUT', '/api/assets/:symbol/notes', async (req, { symbol }) => {
  const b = await readBody(req);
  db.prepare('UPDATE assets SET notes = ? WHERE symbol = ?').run(String(b.notes ?? ''), decodeURIComponent(symbol));
  return { ok: true };
});
route('POST', '/api/assets/manual', async (req) => {
  const b = await readBody(req);
  if (!b.name?.trim()) throw new HttpError(400, 'Nombre requerido');
  const slug = b.name.trim().toUpperCase().normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
  const symbol = `M:${slug}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  db.prepare('INSERT INTO assets(symbol, name, type, currency, manual, sector, country) VALUES (?, ?, ?, ?, 1, ?, ?)')
    .run(symbol, b.name.trim(), b.type || 'OTHER', (b.currency || getSettings().baseCurrency).toUpperCase(), b.sector || null, b.country || null);
  if (num(b.price) != null) db.prepare('INSERT INTO prices(symbol, date, close) VALUES (?, ?, ?)').run(symbol, b.date || todayStr(), num(b.price));
  bumpVersion();
  return getAsset(symbol);
});
route('POST', '/api/assets/:symbol/prices', async (req, { symbol }) => {
  symbol = decodeURIComponent(symbol);
  const b = await readBody(req);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '') || num(b.price) == null) throw new HttpError(400, 'Fecha o precio inválido');
  db.prepare('INSERT INTO prices(symbol, date, close) VALUES (?, ?, ?) ON CONFLICT(symbol, date) DO UPDATE SET close = excluded.close').run(symbol, b.date, num(b.price));
  bumpVersion();
  return { ok: true };
});
route('DELETE', '/api/assets/:symbol/prices/:date', (req, { symbol, date }) => {
  db.prepare('DELETE FROM prices WHERE symbol = ? AND date = ?').run(decodeURIComponent(symbol), date);
  bumpVersion();
  return { ok: true };
});
route('DELETE', '/api/assets/:symbol', (req, { symbol }) => {
  symbol = decodeURIComponent(symbol);
  if (db.prepare('SELECT 1 FROM transactions WHERE symbol = ?').get(symbol)) throw new HttpError(400, 'El activo tiene transacciones');
  db.prepare('DELETE FROM assets WHERE symbol = ?').run(symbol);
  db.prepare('DELETE FROM prices WHERE symbol = ?').run(symbol);
  db.prepare('DELETE FROM events WHERE symbol = ?').run(symbol);
  db.prepare('DELETE FROM watchlist WHERE symbol = ?').run(symbol);
  bumpVersion();
  return { ok: true };
});


// Logos
route('GET', '/api/logo/:symbol', async (req, { symbol }) => {
  const img = await getLogo(decodeURIComponent(symbol));
  if (!img) throw new HttpError(404, 'Sin logo');
  return { __raw: img.buf, type: img.ct, cache: true };
});

// Generic CRUD for small user tables
function crud(table, path, fields) {
  route('GET', path, () => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all());
  const values = (b) => fields.map((f) => (b[f] === '' || b[f] === undefined ? null : typeof b[f] === 'object' && b[f] !== null ? JSON.stringify(b[f]) : typeof b[f] === 'boolean' ? (b[f] ? 1 : 0) : b[f]));
  route('POST', path, async (req) => {
    const b = await readBody(req);
    if (fields.includes('name') && !b.name) throw new HttpError(400, 'Nombre requerido');
    const r = db.prepare(`INSERT INTO ${table}(${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`).run(...values(b));
    return { id: Number(r.lastInsertRowid) };
  });
  route('PUT', path + '/:id', async (req, { id }) => {
    const b = await readBody(req);
    db.prepare(`UPDATE ${table} SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`).run(...values(b), Number(id));
    return { ok: true };
  });
  route('DELETE', path + '/:id', (req, { id }) => { db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(Number(id)); return { ok: true }; });
}
crud('goals', '/api/goals', ['name', 'kind', 'target', 'target_date', 'initial', 'monthly', 'expected_return', 'linked', 'params', 'color']);
crud('liabilities', '/api/liabilities', ['name', 'type', 'balance', 'currency', 'interest_rate', 'monthly_payment', 'updated_at']);
crud('budget', '/api/budget', ['month', 'kind', 'category', 'amount', 'note']);
route('POST', '/api/alerts', async (req) => {
  const b = await readBody(req);
  if (!['above', 'below', 'drift'].includes(b.kind)) throw new HttpError(400, 'Tipo de alerta inválido');
  if (!(num(b.threshold) > 0)) throw new HttpError(400, 'Indica un valor mayor que cero');
  if (b.kind !== 'drift' && !b.symbol) throw new HttpError(400, 'Falta el activo');
  if (b.kind === 'drift') db.prepare("DELETE FROM alerts WHERE kind = 'drift'").run(); // only one drift alert
  const r = db.prepare('INSERT INTO alerts(kind, symbol, threshold, note) VALUES (?, ?, ?, ?)').run(b.kind, b.kind === 'drift' ? null : String(b.symbol), num(b.threshold), b.note || null);
  return { id: Number(r.lastInsertRowid) };
});
crud('alerts', '/api/alerts', ['kind', 'symbol', 'threshold', 'note', 'active']);

function latestFx(cur) {
  const base = getSettings().baseCurrency;
  if (!cur || cur === base) return 1;
  const r = db.prepare('SELECT close FROM prices WHERE symbol = ? ORDER BY date DESC LIMIT 1').get(fxSymbol(cur, base));
  return r?.close ?? 1;
}

/** Rate from `cur` to the base currency at any date (last known rate before it), or null if there is no FX data. */
function fxAt(cur) {
  const base = getSettings().baseCurrency;
  if (!cur || cur === base) return Object.assign(() => 1, { last: 1 });
  const s = priceSeries(fxSymbol(cur, base));
  if (!s.length) return null;
  const at = (d) => {
    let lo = 0, hi = s.length - 1, r = s[0][1];
    while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m][0] <= d) { r = s[m][1]; lo = m + 1; } else hi = m - 1; }
    return r;
  };
  return Object.assign(at, { last: s[s.length - 1][1] });
}

/** Asset detail with every quoted amount in the base currency (manual assets keep their own currency). */
function assetInBase(a, prices, dividends) {
  const base = getSettings().baseCurrency;
  const rate = a && !a.manual && a.currency !== base ? fxAt(a.currency) : null;
  if (!rate) return { asset: a, prices, dividends };
  const p = a.profile && { ...a.profile };
  if (p) {
    for (const k of ['marketCap', 'totalAssets', 'dividendRate', 'targetPrice']) if (p[k] != null) p[k] *= rate.last;
    const frate = fxAt(p.financialCurrency || a.currency);
    if (frate) {
      for (const k of ['eps', 'revenue', 'ebitda', 'freeCashflow']) if (p[k] != null) p[k] *= frate.last;
      p.financialCurrency = base;
    }
  }
  const meta = a.meta && { ...a.meta };
  if (meta) for (const k of ['low52', 'high52']) if (meta[k] != null) meta[k] *= rate.last;
  return {
    asset: { ...a, quoteCurrency: a.currency, currency: base, profile: p, meta },
    prices: prices.map(([d, v]) => [d, v * rate(d)]),
    dividends: dividends.map(([d, v]) => [d, v * rate(d)]),
  };
}

// Net worth: every portfolio (incl. manual assets) minus liabilities
route('GET', '/api/networth', async (req, p, q) => {
  const liabs = db.prepare('SELECT * FROM liabilities ORDER BY balance DESC').all();
  const base = getSettings().baseCurrency;
  const fxNeeds = {};
  for (const l of liabs) if (l.currency && l.currency !== base) fxNeeds[fxSymbol(l.currency, base)] = addDays(todayStr(), -30);
  if (q.get('offline') !== '1') await ensureMarket(fxNeeds).catch(() => {});
  const o = computeCached(null, null);
  const liabilities = liabs.map((l) => ({ ...l, balanceBase: (l.balance || 0) * latestFx(l.currency) }));
  const totalLiab = liabilities.reduce((s, l) => s + l.balanceBase, 0);
  return {
    base: o.base, assets: o.summary.value, liabilities, totalLiabilities: totalLiab, netWorth: o.summary.value - totalLiab,
    byType: o.allocation.type, byPortfolio: o.allocation.portfolio, dayChange: o.summary.dayChange,
    series: { dates: o.series.dates, values: o.series.values.map((v) => v - totalLiab) },
    cashflow: o.cashflow, passiveIncome: o.dividends.last12m + o.summary.interest, forwardIncome: o.dividends.forwardAnnual,
  };
});

// ---------------- alerts ----------------
/** Rebalancing deviation (percentage points) of every key with a target, like the Rebalanceo page computes it. */
function rebalanceDrift() {
  const targets = db.prepare('SELECT key, weight FROM targets').all();
  if (!targets.length) return [];
  const o = computeCached(null, null);
  const total = o.holdings.reduce((s, h) => s + h.value, 0) || 1;
  const byType = {};
  for (const h of o.holdings) byType['type:' + h.type] = (byType['type:' + h.type] || 0) + h.value;
  // The page works in one mode at a time: use type targets only when there are no asset targets.
  const assetMode = targets.some((t) => !t.key.startsWith('type:'));
  return targets.filter((t) => t.key.startsWith('type:') !== assetMode).map((t) => {
    const value = t.key.startsWith('type:') ? byType[t.key] || 0 : o.holdings.find((h) => h.symbol === t.key)?.value || 0;
    return { key: t.key, name: t.key.startsWith('type:') ? t.key.slice(5) : o.holdings.find((h) => h.symbol === t.key)?.name || t.key, target: t.weight, current: (value / total) * 100, deviation: (value / total) * 100 - t.weight };
  });
}

/** Evaluates every active alert, remembering since when each one has been met. */
async function evaluateAlerts({ refresh = true } = {}) {
  const alerts = db.prepare('SELECT * FROM alerts WHERE active = 1 ORDER BY id').all();
  const syms = [...new Set(alerts.filter((a) => a.symbol).map((a) => a.symbol))];
  if (refresh && syms.length) await refreshMarket(Object.fromEntries(syms.map((s) => [s, addDays(todayStr(), -10)])), { profile: false }).catch(() => {});
  const drift = alerts.some((a) => a.kind === 'drift') ? rebalanceDrift() : [];
  const today = todayStr();
  return alerts.map((a) => {
    let value = null, met = false, detail = null;
    if (a.kind === 'drift') {
      const worst = drift.reduce((w, d) => (!w || Math.abs(d.deviation) > Math.abs(w.deviation) ? d : w), null);
      value = worst ? Math.abs(worst.deviation) : null;
      met = value != null && value > a.threshold;
      detail = worst;
    } else {
      const asset = getAsset(a.symbol);
      const s = priceSeries(a.symbol);
      const last = s[s.length - 1]?.[1];
      if (last != null) value = last * (asset?.manual ? 1 : latestFx(asset?.currency));
      met = value != null && (a.kind === 'above' ? value >= a.threshold : value <= a.threshold);
      detail = { name: asset?.user_name || asset?.name || a.symbol };
    }
    if (met && !a.triggered_at) db.prepare('UPDATE alerts SET triggered_at = ? WHERE id = ?').run(a.triggered_at = today, a.id);
    else if (!met && a.triggered_at) db.prepare('UPDATE alerts SET triggered_at = NULL WHERE id = ?').run((a.triggered_at = null, a.id));
    return { ...a, value, met, detail };
  });
}
route('GET', '/api/alerts/status', () => evaluateAlerts());

// Notifications derived from the user's own data
route('GET', '/api/notifications', async () => {
  const alerts = await evaluateAlerts().catch(() => []);
  const o = computeCached(null, null);
  const out = [];
  const base = getSettings().baseCurrency;
  const fmt = (v) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: base }).format(v);
  for (const a of alerts.filter((x) => x.met)) {
    if (a.kind === 'drift') out.push({ kind: 'alert', text: `Tu cartera se desvía ${a.value.toFixed(1)} puntos del objetivo (${a.detail.name}: ${a.detail.current.toFixed(1)} % frente a ${a.detail.target} %)`, date: a.triggered_at, link: '#/rebalance' });
    else out.push({ kind: 'alert', symbol: a.symbol, text: `${a.detail.name} ${a.kind === 'above' ? 'ha superado' : 'ha bajado de'} ${fmt(a.threshold)} (ahora ${fmt(a.value)})${a.note ? ' · ' + a.note : ''}`, date: a.triggered_at });
  }
  const today = todayStr(), in14 = addDays(today, 14);
  for (const h of o.holdings) {
    const pr = getAsset(h.symbol)?.profile || {};
    if (!h.manual && Math.abs(h.dayChangePct) >= 0.03) out.push({ kind: 'move', symbol: h.symbol, text: `${h.name} ${h.dayChangePct > 0 ? 'sube' : 'cae'} un ${(Math.abs(h.dayChangePct) * 100).toFixed(1)} % en la última sesión`, value: h.dayChangePct, date: today });
    if (pr.exDividendDate && pr.exDividendDate >= today && pr.exDividendDate <= in14) out.push({ kind: 'exdiv', symbol: h.symbol, text: `Fecha ex-dividendo de ${h.name}`, date: pr.exDividendDate });
    if (pr.dividendDate && pr.dividendDate >= today && pr.dividendDate <= in14) out.push({ kind: 'paydiv', symbol: h.symbol, text: `Pago de dividendo de ${h.name}`, date: pr.dividendDate });
    if (pr.earningsDate && pr.earningsDate >= today && pr.earningsDate <= in14) out.push({ kind: 'earnings', symbol: h.symbol, text: `${h.name} presenta resultados`, date: pr.earningsDate });
  }
  for (const e of o.dividends.events.filter((x) => x.date > addDays(today, -7))) out.push({ kind: 'dividend', symbol: e.symbol, text: `Dividendo de ${e.symbol}`, value: e.netBase, date: e.date });
  for (const w of db.prepare('SELECT symbol FROM watchlist').all()) {
    const s = priceSeries(w.symbol);
    const l = s[s.length - 1]?.[1], pv = s[s.length - 2]?.[1];
    if (l && pv && Math.abs(l / pv - 1) >= 0.03) out.push({ kind: 'watch', symbol: w.symbol, text: `${w.symbol} ${l > pv ? 'sube' : 'cae'} un ${(Math.abs(l / pv - 1) * 100).toFixed(1)} % (seguimiento)`, value: l / pv - 1, date: today });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : -1));
});

// AI assistant
route('POST', '/api/ai/chat', async (req) => {
  const b = await readBody(req);
  if (!Array.isArray(b.messages) || !b.messages.length) throw new HttpError(400, 'Mensaje vacío');
  const o = computeCached(null, getSettings().benchmark);
  const goals = db.prepare('SELECT name, kind, target, target_date, monthly, expected_return FROM goals').all();
  const liabilities = db.prepare('SELECT name, type, balance, currency, interest_rate FROM liabilities').all();
  try {
    return await chat(b.messages.slice(-30), portfolioContext(o, { objetivos: goals, deudas: liabilities }), b.lang === 'en' ? 'en' : 'es');
  } catch (e) {
    throw new HttpError(502, describeError(e));
  }
});

// Models offered by a local OpenAI-compatible server (Ollama, LM Studio…), to check the connection.
route('GET', '/api/ai/local-models', async (req, p, q) => {
  try { return await localModels(q.get('url') || getSettings().localAiUrl); } catch (e) { throw new HttpError(502, describeError(e)); }
});

// Intraday (1D) series for the selected portfolios, or for one asset
route('GET', '/api/intraday', async (req, p, q) => {
  const pids = q.get('p') ? q.get('p').split(',').map(Number).filter(Boolean) : null;
  const o = computeCached(pids, null);
  const quoted = o.holdings.filter((h) => !h.manual);
  const fixed = o.holdings.filter((h) => h.manual).reduce((s, h) => s + h.value, 0) + o.summary.cash;
  const series = await Promise.all(quoted.map((h) => fetchIntraday(h.symbol).then((d) => ({ h, d })).catch(() => null)));
  // Funds without intraday quotes come back with no points and a stale previous close: value them like the rest of the app.
  const ok = series.filter((x) => x?.d.points.length);
  // Common 5-minute grid across all exchanges of the latest sessions.
  const grid = [...new Set(ok.flatMap(({ d }) => d.points.map(([t]) => Math.floor(t / 300000) * 300000)))].sort((a, b) => a - b);
  let prevTotal = fixed;
  const lookups = ok.map(({ h, d }) => {
    prevTotal += h.qty * (d.prevClose ?? h.price) * h.fxRate;
    return { h, d };
  });
  const missing = quoted.filter((h) => !ok.some((x) => x.h.symbol === h.symbol)).reduce((s, h) => s + h.value, 0);
  prevTotal += missing;
  const values = grid.map((t) => {
    let v = fixed + missing;
    for (const { h, d } of lookups) {
      let px = d.prevClose ?? h.price;
      for (const [pt, c] of d.points) { if (pt <= t + 299999) px = c; else break; }
      v += h.qty * px * h.fxRate;
    }
    return v;
  });
  return { times: grid, values, prevClose: prevTotal };
});
route('GET', '/api/intraday/:symbol', async (req, { symbol }) => {
  const d = await fetchIntraday(decodeURIComponent(symbol));
  const r = fxAt(d.currency);
  const k = r ? r.last : 1;
  return { times: d.points.map((x) => x[0]), values: d.points.map((x) => x[1] * k), prevClose: d.prevClose == null ? null : d.prevClose * k, currency: r ? getSettings().baseCurrency : d.currency };
});

// ---------------- broker connections ----------------
/**
 * Flags rows already imported (same broker id) or that look like an existing manual/CSV transaction
 * in the target portfolio (same type, asset, date ±2 days and quantity/amount within 1 %).
 */
function markDuplicates(rows, portfolioId) {
  const byExt = db.prepare('SELECT 1 FROM transactions WHERE ext_id = ?');
  const similar = db.prepare(`SELECT t.quantity, t.amount FROM transactions t LEFT JOIN assets a ON a.symbol = t.symbol
    WHERE t.portfolio_id = ? AND t.type = ? AND t.date BETWEEN date(?, '-2 day') AND date(?, '+2 day')
    AND (? IS NULL OR t.symbol = ? OR a.isin = ?)`);
  const anyTrade = db.prepare(`SELECT quantity, price FROM transactions WHERE portfolio_id = ? AND type = ? AND date BETWEEN date(?, '-2 day') AND date(?, '+2 day')`);
  for (const r of rows) {
    r.dup = r.ext_id && byExt.get(r.ext_id) ? 'exact' : false;
    if (r.dup || !portfolioId || !r.type) continue;
    const sym = r.symbol || null, isin = r.isin || null;
    if (['buy', 'sell', 'dividend'].includes(r.type) && !sym && !isin) continue;
    const close = (a, b, tol = 0.01) => a != null && b != null && Math.abs(Math.abs(a) - Math.abs(b)) <= Math.max(0.0001, Math.abs(b) * tol);
    const cands = similar.all(portfolioId, r.type, r.date, r.date, sym ?? isin, sym, isin);
    if (cands.some((c) => (r.quantity != null ? close(c.quantity, r.quantity) : close(c.amount, r.amount)))) { r.dup = 'probable'; continue; }
    // Same trade recorded under another listing of the asset: same day, quantity and price.
    if ((r.type === 'buy' || r.type === 'sell') && r.quantity && r.price) {
      if (anyTrade.all(portfolioId, r.type, r.date, r.date).some((c) => close(c.quantity, r.quantity, 0.001) && close(c.price, r.price, 0.03))) r.dup = 'probable';
    }
  }
}

const getConnection = (provider) => { try { return JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get('conn_' + provider)?.value || 'null'); } catch { return null; } };
const setConnection = (provider, v) => db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('conn_' + provider, JSON.stringify(v));
route('GET', '/api/connections', () => ({ traderepublic: getConnection('traderepublic'), myinvestor: getConnection('myinvestor') }));
route('DELETE', '/api/connections/:provider', (req, { provider }) => {
  db.prepare('DELETE FROM settings WHERE key = ?').run('conn_' + provider);
  return { ok: true };
});
route('POST', '/api/connect/traderepublic/start', async (req) => {
  const b = await readBody(req);
  const prev = getConnection('traderepublic');
  const phone = (b.phone || prev?.phone || '').replace(/\s/g, '');
  let notBefore = 0;
  if (b.since === 'last' && prev?.lastSync) notBefore = Date.parse(prev.lastSync) / 1000 - 14 * 86400; // overlap; duplicates are skipped
  else if (/^\d{4}-\d{2}-\d{2}$/.test(b.since || '')) notBefore = Date.parse(b.since) / 1000;
  const s = conn.startTradeRepublic({ phone, pin: b.pin, notBefore });
  return { id: s.id, phone };
});
route('POST', '/api/connect/myinvestor/start', () => ({ id: conn.startMyInvestor().id }));
route('GET', '/api/connect/:id', (req, { id }, q) => {
  const s = conn.getSession(id);
  if (!s) throw new HttpError(404, 'Sesión no encontrada');
  if (s.rows) markDuplicates(s.rows, Number(q.get('portfolio')) || null);
  return s;
});
route('POST', '/api/connect/:id/code', async (req, { id }) => {
  const b = await readBody(req);
  conn.sendTrCode(id, b.code);
  return { ok: true };
});
route('POST', '/api/connect/:id/finish', async (req, { id }) => {
  conn.finishMyInvestor(id).catch(() => {});
  return { ok: true };
});
route('POST', '/api/connect/:id/cancel', (req, { id }) => { conn.cancelSession(id); return { ok: true }; });
route('GET', '/api/connect/:id/positions', (req, { id }, q) => {
  const rows = conn.positionsAsRows(conn.sessionPositions(id), q.get('date') || todayStr());
  markDuplicates(rows, Number(q.get('portfolio')) || null);
  return rows;
});

// Overview (all computed analytics)
route('GET', '/api/overview', async (req, p, q) => {
  const pids = q.get('p') ? q.get('p').split(',').map(Number).filter(Boolean) : null;
  const benchmark = q.get('benchmark') || null;
  let errors = [];
  if (q.get('offline') !== '1') {
    const extra = {};
    if (benchmark) {
      ensureAssetRow(benchmark);
      extra[benchmark] = db.prepare('SELECT MIN(date) AS d FROM transactions').get()?.d || addDays(todayStr(), -365);
    }
    errors = await ensureMarket(extra, { force: q.get('refresh') === '1' }).catch((e) => [{ error: e.message }]);
  }
  const r = computeCached(pids, benchmark);
  return { ...r, marketErrors: errors };
});

// Spanish tax report: FIFO over every portfolio (the rule applies per taxpayer).
route('GET', '/api/tax', async (req, p, q) => {
  if (q.get('offline') !== '1') await ensureMarket().catch(() => {});
  const o = computeCached(null, null);
  const names = Object.fromEntries(o.holdings.concat(o.closed).map((h) => [h.symbol, h.name]));
  return { base: o.base, today: o.today, ...o.tax, names, dividends: o.dividends.events, legacyYears: o.realized.years };
});

// Tax impact of a sale before recording it: FIFO cost, gain and the two-month rule.
route('POST', '/api/tax/simulate-sale', async (req) => {
  const b = await readBody(req);
  const qty = num(b.quantity), price = num(b.price);
  if (!b.symbol || !(qty > 0) || price == null || !/^\d{4}-\d{2}-\d{2}$/.test(b.date || '')) throw new HttpError(400, 'Faltan datos de la venta');
  const ctx = loadContext(null, null);
  const asset = ctx.assets.get(b.symbol);
  const FAKE = -1e9;
  ctx.txs.push({ id: FAKE, portfolio_id: ctx.portfolios[0].id, type: 'sell', date: b.date, symbol: b.symbol, quantity: qty, price,
    amount: null, fees: num(b.fees) || 0, taxes: 0, currency: b.currency || asset?.currency || null, fx_rate: num(b.fx_rate), note: null });
  const sale = compute(ctx).tax.sales.find((s) => s.id === FAKE);
  if (!sale) throw new HttpError(400, 'No se pudo simular la venta');
  const months = washMonths(sale.type);
  return { ...sale, washMonths: months, washUntil: months ? addMonths(b.date, months) : null };
});

// ---------------- comparison with indices and model portfolios ----------------
// Model portfolios with accumulating UCITS ETFs in EUR (prices include reinvested income) and their TER.
const MODELS = {
  'model:100': { name: 'Cartera modelo 100 % acciones', parts: [['IWDA.AS', 1]], ter: 0.002 },
  'model:80': { name: 'Cartera modelo 80/20', parts: [['IWDA.AS', 0.8], ['EUNA.DE', 0.2]], ter: 0.8 * 0.002 + 0.2 * 0.001 },
  'model:60': { name: 'Cartera modelo 60/40', parts: [['IWDA.AS', 0.6], ['EUNA.DE', 0.4]], ter: 0.6 * 0.002 + 0.4 * 0.001 },
};
const COMPARE_PERIODS = { '1Y': 365, '3Y': 365 * 3, '5Y': 365 * 5 };

/**
 * Daily index of a comparator over the portfolio dates (weights rebalanced daily, TER deducted daily), and the
 * value it would have reached with the same contributions as the portfolio.
 */
function comparatorSeries(parts, ter, dates, flows) {
  const comps = parts.map(([sym, w]) => {
    const l = makeLookup(priceSeries(sym));
    const rate = fxAt(getAsset(sym)?.currency);
    return { w, at: (d) => { const p = l(d) ?? l.first; return p == null ? null : p * (rate ? rate(d) : 1); }, has: l.size > 0, from: l.size ? priceSeries(sym)[0][0] : null };
  });
  if (comps.some((c) => !c.has)) return null;
  const index = [], value = [];
  let idx = 1, units = 0;
  for (let i = 0; i < dates.length; i++) {
    if (i > 0) {
      let r = 0;
      for (const c of comps) { const a = c.at(dates[i - 1]), b = c.at(dates[i]); if (a && b) r += c.w * (b / a - 1); }
      idx *= 1 + r - ter / 365;
    }
    units += flows[i] / idx;
    if (units < 0) units = 0;
    index.push(idx); value.push(units * idx);
  }
  return { index, value, dataFrom: comps.map((c) => c.from).sort().pop() };
}
function seriesStats(dates, index, rf) {
  const n = dates.length, today = dates[n - 1];
  const perf = {};
  for (const [k, days] of Object.entries(COMPARE_PERIODS)) {
    const from = addDays(today, -days);
    const i0 = dates.findIndex((d) => d >= from);
    perf[k] = dates[0] <= from && i0 > 0 ? index[n - 1] / index[i0 - 1] - 1 : null;
  }
  perf.YTD = (() => { const i0 = dates.findIndex((d) => d >= today.slice(0, 4) + '-01-01'); return i0 > 0 ? index[n - 1] / index[i0 - 1] - 1 : null; })();
  perf.MAX = index[n - 1] / index[0] - 1;
  const years = (Date.parse(today) - Date.parse(dates[0])) / (365.25 * 86400000);
  const risk = computeRisk(dates, index, rf);
  return { perf, cagr: years >= 1 ? Math.pow(index[n - 1] / index[0], 1 / years) - 1 : null, volatility: risk?.max?.volatility ?? null, maxDrawdown: risk?.maxDrawdown ?? null };
}
route('GET', '/api/compare', async (req, p, q) => {
  const pids = q.get('p') ? q.get('p').split(',').map(Number).filter(Boolean) : null;
  const keys = (q.get('with') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 6);
  const first = db.prepare('SELECT MIN(date) AS d FROM transactions').get()?.d || addDays(todayStr(), -365);
  const extra = {};
  for (const k of keys) for (const [sym] of MODELS[k]?.parts || [[k]]) { ensureAssetRow(sym); extra[sym] = first; }
  if (q.get('offline') !== '1') await ensureMarket(extra).catch(() => {});
  const o = computeCached(pids, null);
  const { dates, invested, twr, values } = o.series;
  if (dates.length < 2) return { dates: [], portfolio: null, comparators: [] };
  const flows = invested.map((v, i) => v - (i ? invested[i - 1] : 0));
  const rf = getSettings().riskFreeRate / 100;
  const comparators = keys.map((k) => {
    const m = MODELS[k];
    const a = m ? null : getAsset(k);
    const s = comparatorSeries(m ? m.parts : [[k, 1]], m ? m.ter : 0, dates, flows);
    if (!s) return { key: k, name: m?.name || a?.name || k, error: 'Sin datos de mercado' };
    return { key: k, name: m?.name || a?.user_name || a?.name || k, model: !!m, ter: m ? m.ter : null, ...s, ...seriesStats(dates, s.index, rf), final: s.value[s.value.length - 1] };
  });
  return {
    dates, models: Object.entries(MODELS).map(([key, m]) => ({ key, name: m.name, ter: m.ter, parts: m.parts })),
    portfolio: { index: twr, value: values, ...seriesStats(dates, twr, rf), final: values[values.length - 1], ter: o.summary.weightedTer || null },
    comparators,
  };
});

// Demo data
route('GET', '/api/demo', () => demoStatus());
route('POST', '/api/demo', async () => {
  try { return await createDemo(); } catch (e) { throw new HttpError(e.status || 500, e.message); }
});
route('DELETE', '/api/demo', () => removeDemo());

// Watchlist
route('GET', '/api/watchlist', async () => {
  const syms = db.prepare('SELECT symbol FROM watchlist ORDER BY added_at').all().map((r) => r.symbol);
  const need = Object.fromEntries(syms.map((s) => [s, addDays(todayStr(), -365)]));
  if (syms.length) await refreshMarket(need).catch(() => {});
  // Exchange rates for the currencies just learned, so prices can be shown in the base currency.
  const base = getSettings().baseCurrency;
  const fxNeed = {};
  for (const s of syms) { const c = getAsset(s)?.currency; if (c && c !== base) fxNeed[fxSymbol(c, base)] = addDays(todayStr(), -365); }
  if (Object.keys(fxNeed).length) await refreshMarket(fxNeed, { profile: false }).catch(() => {});
  const from = addDays(todayStr(), -95);
  return syms.map((s) => {
    const { asset: a, prices: series } = assetInBase(getAsset(s), priceSeries(s), []);
    const last = series[series.length - 1]?.[1] ?? null;
    const prev = series[series.length - 2]?.[1] ?? null;
    const yAgo = series.find(([d]) => d >= addDays(todayStr(), -365))?.[1] ?? null;
    return {
      symbol: s, name: a?.name, type: a?.type, currency: a?.currency, price: last,
      change: last && prev ? last / prev - 1 : null, change1y: last && yAgo ? last / yAgo - 1 : null,
      high52: a?.meta?.high52, low52: a?.meta?.low52, dividendYield: a?.profile?.dividendYield,
      spark: series.filter(([d]) => d >= from).map((x) => x[1]),
    };
  });
});
route('POST', '/api/watchlist', async (req) => {
  const b = await readBody(req);
  if (!b.symbol) throw new HttpError(400, 'Símbolo requerido');
  ensureAssetRow(b.symbol, b.asset || {});
  db.prepare('INSERT OR IGNORE INTO watchlist(symbol) VALUES (?)').run(b.symbol);
  return { ok: true };
});
route('DELETE', '/api/watchlist/:symbol', (req, { symbol }) => {
  db.prepare('DELETE FROM watchlist WHERE symbol = ?').run(decodeURIComponent(symbol));
  return { ok: true };
});

// DCA plan: target blocks ({ name, target, symbols }) used to decide where the next contribution goes
route('GET', '/api/dca-plan', () => { try { return JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'dcaPlan'").get()?.value || 'null') || { buckets: [] }; } catch { return { buckets: [] }; } });
route('PUT', '/api/dca-plan', async (req) => {
  const b = await readBody(req);
  const buckets = (Array.isArray(b.buckets) ? b.buckets : []).filter((x) => String(x?.name || '').trim())
    .map((x) => ({ name: String(x.name).trim().slice(0, 60), target: Math.max(0, num(x.target) || 0), symbols: [...new Set((Array.isArray(x.symbols) ? x.symbols : []).map(String))] }));
  // Assets that accept any amount, so a contribution can be split among them.
  const split = [...new Set((Array.isArray(b.split) ? b.split : []).map(String))];
  db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('dcaPlan', JSON.stringify({ buckets, split }));
  return { buckets, split };
});

// Rebalancing targets
route('GET', '/api/targets', () => Object.fromEntries(db.prepare('SELECT key, weight FROM targets').all().map((r) => [r.key, r.weight])));
route('PUT', '/api/targets', async (req) => {
  const b = await readBody(req);
  tx(() => {
    db.exec('DELETE FROM targets');
    for (const [k, w] of Object.entries(b)) if (num(w) > 0) db.prepare('INSERT INTO targets(key, weight) VALUES (?, ?)').run(k, num(w));
  });
  return { ok: true };
});

// Import / export / backup
route('POST', '/api/import/preview', async (req) => {
  const b = await readBody(req);
  const { rows, columns, headers } = mapTransactions(parseCSV(b.text || ''));
  // Resolve ISINs/names to Yahoo symbols
  const resolved = new Map();
  for (const r of rows) {
    if (r.symbol || !r.isin || r.error?.includes('fecha')) continue;
    if (!resolved.has(r.isin)) {
      const local = db.prepare('SELECT symbol FROM assets WHERE isin = ?').get(r.isin);
      if (local) resolved.set(r.isin, local.symbol);
      else {
        let res = [];
        try { res = await search(r.isin); } catch {}
        // Prefer the listing whose exchange trades in the row's currency.
        const SUFFIX = { EUR: ['.DE', '.AS', '.PA', '.MI', '.MC', '.F', '.BR', '.LS', '.VI', '.HE', '.IR'], GBP: ['.L'], CHF: ['.SW'], CAD: ['.TO', '.V'], USD: [''] };
        const suf = SUFFIX[r.currency] || [];
        const hit = res.find((x) => suf.some((sx) => (sx ? x.symbol.endsWith(sx) : !x.symbol.includes('.'))));
        resolved.set(r.isin, (hit || res[0])?.symbol || null);
      }
    }
    r.symbol = resolved.get(r.isin);
    if (r.symbol && r.error === 'Falta: símbolo/ISIN') r.error = null;
    else if (!r.symbol) r.error = `ISIN ${r.isin} no encontrado`;
  }
  return { rows, columns, headers };
});
route('POST', '/api/import/commit', async (req) => {
  const b = await readBody(req);
  const portfolios = db.prepare('SELECT * FROM portfolios').all();
  let n = 0, dups = 0;
  const needs = {};
  // Transfers in arrive without a price: value them at the market close of that day.
  for (const r of b.rows || []) {
    if (r.needsPrice && r.symbol && !r.error && !r.skip) {
      ensureAssetRow(r.symbol, { name: r.assetName || r.name, isin: r.isin });
      await refreshMarket({ [r.symbol]: r.date }, { profile: false }).catch(() => {});
      const px = db.prepare('SELECT close FROM prices WHERE symbol = ? AND date <= ? ORDER BY date DESC LIMIT 1').get(r.symbol, r.date)?.close;
      if (px) { r.price = px; r.currency = db.prepare('SELECT currency FROM assets WHERE symbol = ?').get(r.symbol)?.currency || r.currency; } else r.error = 'Sin precio de mercado';
    }
  }
  tx(() => {
    for (const r of b.rows || []) {
      if (r.error || r.skip || r.exclude) continue;
      if (r.ext_id && db.prepare('SELECT 1 FROM transactions WHERE ext_id = ?').get(r.ext_id)) { dups++; continue; }
      if (!r.symbol && r.createManual && r.isin) {
        const sym = 'M:' + r.isin;
        if (!db.prepare('SELECT 1 FROM assets WHERE symbol = ?').get(sym)) {
          db.prepare('INSERT INTO assets(symbol, name, type, currency, manual, isin) VALUES (?, ?, ?, ?, 1, ?)').run(sym, r.name || r.isin, 'OTHER', r.currency || getSettings().baseCurrency, r.isin);
        }
        r.symbol = sym;
      }
      let pid = Number(b.portfolioId);
      if (b.usePortfolioColumn && r.portfolio) {
        let pf = portfolios.find((p) => p.name.toLowerCase() === r.portfolio.toLowerCase());
        if (!pf) {
          const ins = db.prepare('INSERT INTO portfolios(name, track_cash, color) VALUES (?, 0, ?)').run(r.portfolio, '#5b8def');
          pf = { id: Number(ins.lastInsertRowid), name: r.portfolio };
          portfolios.push(pf);
        }
        pid = pf.id;
      }
      if (r.symbol && !r.symbol.startsWith('M:')) {
        ensureAssetRow(r.symbol, { name: r.assetName || r.name, isin: r.isin });
        if (!needs[r.symbol] || r.date < needs[r.symbol]) needs[r.symbol] = r.date;
      }
      const t = validateTx({ ...r, portfolio_id: pid, currency: r.currency || null });
      insertTx(t);
      n++;
    }
  });
  bumpVersion();
  if (b.connection) {
    setConnection(b.connection.provider, { ...getConnection(b.connection.provider), portfolioId: Number(b.portfolioId), lastSync: new Date().toISOString(), ...(b.connection.phone ? { phone: b.connection.phone } : {}) });
  }
  ensureMarket(needs).catch(() => {});
  return { imported: n, duplicates: dups };
});
route('GET', '/api/export/transactions.csv', (req, p, q) => {
  const rows = db.prepare(`SELECT t.*, p.name AS portfolio, a.isin, COALESCE(a.user_name, a.name) AS name FROM transactions t
    JOIN portfolios p ON p.id = t.portfolio_id LEFT JOIN assets a ON a.symbol = t.symbol ORDER BY t.date, t.id`).all();
  const out = [['date', 'type', 'symbol', 'isin', 'name', 'quantity', 'price', 'amount', 'fees', 'taxes', 'currency', 'portfolio', 'note', 'transfer']];
  for (const r of rows) out.push([r.date, r.type, r.symbol, r.isin, r.name, r.quantity, r.price, r.amount, r.fees, r.taxes, r.currency, r.portfolio, r.note, r.transfer]);
  return { __raw: toCSV(out), type: 'text/csv; charset=utf-8', file: 'transacciones.csv' };
});
route('GET', '/api/backup', () => {
  const data = {
    app: 'miquin', version: 1, exported: new Date().toISOString(),
    settings: Object.fromEntries(db.prepare("SELECT key, value FROM settings WHERE key NOT IN ('anthropicKey', 'localAiKey')").all().map((r) => [r.key, r.value])),
    portfolios: db.prepare('SELECT * FROM portfolios').all(),
    transactions: db.prepare('SELECT * FROM transactions').all(),
    assets: db.prepare('SELECT symbol, name, type, currency, exchange, isin, manual, sector, industry, country, user_type, user_sector, user_country, user_name, notes FROM assets').all(),
    manualPrices: db.prepare('SELECT p.* FROM prices p JOIN assets a ON a.symbol = p.symbol WHERE a.manual = 1').all(),
    watchlist: db.prepare('SELECT * FROM watchlist').all(),
    targets: db.prepare('SELECT * FROM targets').all(),
    goals: db.prepare('SELECT * FROM goals').all(),
    alerts: db.prepare('SELECT * FROM alerts').all(),
    liabilities: db.prepare('SELECT * FROM liabilities').all(),
    budget: db.prepare('SELECT * FROM budget').all(),
  };
  return { __raw: JSON.stringify(data, null, 1), type: 'application/json', file: `miquin-backup-${todayStr()}.json` };
});
route('POST', '/api/restore', async (req) => {
  const b = await readBody(req);
  if (b.app !== 'miquin' || !Array.isArray(b.portfolios)) throw new HttpError(400, 'Archivo de copia no válido');
  tx(() => {
    db.exec('DELETE FROM transactions; DELETE FROM portfolios; DELETE FROM watchlist; DELETE FROM targets; DELETE FROM goals; DELETE FROM liabilities; DELETE FROM budget; DELETE FROM alerts;');
    db.exec("DELETE FROM settings WHERE key NOT IN ('anthropicKey', 'localAiKey')");
    db.exec("DELETE FROM prices WHERE symbol IN (SELECT symbol FROM assets WHERE manual = 1); DELETE FROM assets WHERE manual = 1;");
    for (const [k, v] of Object.entries(b.settings || {})) if (k !== 'anthropicKey' && k !== 'localAiKey') db.prepare('INSERT INTO settings(key, value) VALUES (?, ?)').run(k, v);
    for (const p of b.portfolios) db.prepare('INSERT INTO portfolios(id, name, track_cash, color, created_at, abroad) VALUES (?, ?, ?, ?, ?, ?)').run(p.id, p.name, p.track_cash, p.color, p.created_at, p.abroad ? 1 : 0);
    for (const a of b.assets || []) {
      db.prepare(`INSERT INTO assets(symbol, name, type, currency, exchange, isin, manual, sector, industry, country, user_type, user_sector, user_country, user_name, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(symbol) DO UPDATE SET user_type=excluded.user_type, user_sector=excluded.user_sector,
        user_country=excluded.user_country, user_name=excluded.user_name, notes=excluded.notes, isin=COALESCE(excluded.isin, isin)`)
        .run(a.symbol, a.name, a.type, a.currency, a.exchange, a.isin, a.manual, a.sector, a.industry, a.country, a.user_type, a.user_sector, a.user_country, a.user_name, a.notes ?? null);
    }
    for (const r of b.manualPrices || []) db.prepare('INSERT OR REPLACE INTO prices(symbol, date, close) VALUES (?, ?, ?)').run(r.symbol, r.date, r.close);
    for (const t of b.transactions) {
      db.prepare(`INSERT INTO transactions(id, portfolio_id, type, date, symbol, quantity, price, amount, fees, taxes, currency, fx_rate, note, created_at, ext_id, transfer)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(t.id, t.portfolio_id, t.type, t.date, t.symbol, t.quantity, t.price, t.amount, t.fees, t.taxes, t.currency, t.fx_rate, t.note, t.created_at, t.ext_id ?? null, t.transfer ?? null);
    }
    for (const w of b.watchlist || []) db.prepare('INSERT OR IGNORE INTO watchlist(symbol, added_at) VALUES (?, ?)').run(w.symbol, w.added_at);
    for (const t of b.targets || []) db.prepare('INSERT INTO targets(key, weight) VALUES (?, ?)').run(t.key, t.weight);
    const restoreRows = (table, cols, rows) => {
      for (const r of rows || []) db.prepare(`INSERT INTO ${table}(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => r[c] ?? null));
    };
    restoreRows('goals', ['id', 'name', 'kind', 'target', 'target_date', 'initial', 'monthly', 'expected_return', 'linked', 'params', 'color', 'created_at'], b.goals);
    restoreRows('liabilities', ['id', 'name', 'type', 'balance', 'currency', 'interest_rate', 'monthly_payment', 'updated_at'], b.liabilities);
    restoreRows('budget', ['id', 'month', 'kind', 'category', 'amount', 'note'], b.budget);
    restoreRows('alerts', ['id', 'kind', 'symbol', 'threshold', 'note', 'active', 'created_at'], b.alerts);
  });
  bumpVersion();
  return { ok: true, transactions: b.transactions.length };
});
route('POST', '/api/reset', async (req) => {
  const b = await readBody(req);
  if (b.confirm !== 'BORRAR') throw new HttpError(400, 'Confirmación requerida');
  db.exec("DELETE FROM transactions; DELETE FROM portfolios; DELETE FROM watchlist; DELETE FROM targets; DELETE FROM goals; DELETE FROM liabilities; DELETE FROM budget; DELETE FROM alerts; DELETE FROM settings WHERE key = 'demo';");
  db.prepare('INSERT INTO portfolios(name, track_cash, color) VALUES (?, 0, ?)').run('Mi cartera', '#5b8def');
  bumpVersion();
  return { ok: true };
});

/** Runs the route matching `method` + `pathname`. Returns its result (JSON-able, or { __raw, type, file, cache }). */
export async function handle(method, pathname, query, body) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = pathname.match(r.re);
    if (!m) continue;
    return (await r.fn({ body }, Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]])), query)) ?? {};
  }
  throw new HttpError(404, 'No encontrado');
}
