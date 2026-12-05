// Market data from Yahoo Finance (public endpoints), cached in SQLite.
import { db, bumpVersion } from './db.js';
import { httpGet, logoStore } from '#platform';

const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
  Accept: 'application/json,text/plain,*/*',
};
const QUOTE_TTL = 10 * 60 * 1000;
const PROFILE_TTL = 7 * 24 * 3600 * 1000;

// Minor currency units quoted by some exchanges (e.g. LSE in pence).
const MINOR_UNITS = { GBp: ['GBP', 0.01], GBX: ['GBP', 0.01], ZAc: ['ZAR', 0.01], ILA: ['ILS', 0.01] };
export function normCurrency(c) {
  if (!c) return ['USD', 1];
  return MINOR_UNITS[c] || [c.toUpperCase(), 1];
}

let auth = { cookie: '', crumb: '', ts: 0 };
async function getAuth(force = false) {
  if (!force && auth.crumb && Date.now() - auth.ts < 6 * 3600 * 1000) return auth;
  const r = await httpGet('https://fc.yahoo.com', { headers: UA }).catch(() => null);
  const cookie = (r?.setCookie || []).map((c) => c.split(';')[0]).join('; ');
  const crumb = (await httpGet('https://query1.finance.yahoo.com/v1/test/getcrumb', { headers: { ...UA, ...(cookie ? { cookie } : {}) } })).text;
  if (!crumb || crumb.includes('<') || crumb.length > 30) throw new Error('No se pudo autenticar con Yahoo');
  auth = { cookie, crumb, ts: Date.now() };
  return auth;
}

async function getJSON(url, timeout = 15000) {
  const r = await httpGet(url, { headers: UA, timeout });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return JSON.parse(r.text);
}

const TYPE_MAP = {
  EQUITY: 'STOCK', ETF: 'ETF', MUTUALFUND: 'FUND', CRYPTOCURRENCY: 'CRYPTO', INDEX: 'INDEX',
  CURRENCY: 'CURRENCY', FUTURE: 'COMMODITY', BOND: 'BOND', MONEYMARKET: 'FUND',
};
export const mapType = (t) => TYPE_MAP[t] || t || 'OTHER';

export async function search(q) {
  const j = await getJSON(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=15&newsCount=0&listsCount=0`);
  return (j.quotes || [])
    .filter((x) => x.symbol && x.isYahooFinance !== false)
    .map((x) => ({
      symbol: x.symbol,
      name: x.longname || x.shortname || x.symbol,
      type: mapType(x.quoteType),
      exchange: x.exchDisp || x.exchange,
      sector: x.sectorDisp || x.sector || null,
      industry: x.industryDisp || x.industry || null,
    }));
}

const dayOf = (ts, offset = 0) => new Date((ts + offset) * 1000).toISOString().slice(0, 10);

export async function fetchChart(symbol, { period1, range } = {}) {
  let url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&events=div,split&includeAdjustedClose=false`;
  if (period1) url += `&period1=${Math.floor(new Date(period1).getTime() / 1000)}&period2=${Math.floor(Date.now() / 1000) + 86400}`;
  else url += `&range=${range || '1mo'}`;
  const j = await getJSON(url);
  const r = j?.chart?.result?.[0];
  if (!r) throw new Error(j?.chart?.error?.description || `Sin datos para ${symbol}`);
  const meta = r.meta || {};
  const [currency, scale] = normCurrency(meta.currency);
  const off = meta.gmtoffset || 0;
  const closes = r.indicators?.quote?.[0]?.close || [];
  const points = [];
  (r.timestamp || []).forEach((ts, i) => {
    const c = closes[i];
    if (c != null && Number.isFinite(c)) points.push([dayOf(ts, off), c * scale]);
  });
  // Make sure the latest real-time price is reflected for today.
  if (meta.regularMarketPrice && meta.regularMarketTime) {
    const d = dayOf(meta.regularMarketTime, off);
    const last = points[points.length - 1];
    if (!last || last[0] < d) points.push([d, meta.regularMarketPrice * scale]);
    else if (last[0] === d) last[1] = meta.regularMarketPrice * scale;
  }
  const divs = Object.values(r.events?.dividends || {}).map((d) => [dayOf(d.date, off), d.amount * scale]);
  const splits = Object.values(r.events?.splits || {}).map((s) => [dayOf(s.date, off), s.numerator / s.denominator]);
  return {
    meta: {
      currency,
      name: meta.longName || meta.shortName || symbol,
      type: mapType(meta.instrumentType),
      exchange: meta.fullExchangeName || meta.exchangeName,
      price: meta.regularMarketPrice != null ? meta.regularMarketPrice * scale : null,
      high52: meta.fiftyTwoWeekHigh != null ? meta.fiftyTwoWeekHigh * scale : null,
      low52: meta.fiftyTwoWeekLow != null ? meta.fiftyTwoWeekLow * scale : null,
      marketTime: meta.regularMarketTime,
      firstTrade: meta.firstTradeDate ? dayOf(meta.firstTradeDate, off) : null,
    },
    points,
    divs,
    splits,
  };
}

export async function fetchProfile(symbol) {
  const modules = 'assetProfile,topHoldings,summaryDetail,fundProfile,defaultKeyStatistics,price,financialData,recommendationTrend,calendarEvents,fundPerformance';
  let a = await getAuth();
  const url = () => `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${modules}&crumb=${encodeURIComponent(a.crumb)}`;
  const get = () => httpGet(url(), { headers: { ...UA, ...(a.cookie ? { cookie: a.cookie } : {}) } });
  let r = await get();
  if (r.status === 401 || r.status === 403) {
    a = await getAuth(true);
    r = await get();
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = JSON.parse(r.text);
  const x = j?.quoteSummary?.result?.[0];
  if (!x) return null;
  const raw = (v) => (v && typeof v === 'object' ? v.raw : v);
  const ap = x.assetProfile || {};
  const th = x.topHoldings || {};
  const sd = x.summaryDetail || {};
  const ks = x.defaultKeyStatistics || {};
  const fd = x.financialData || {};
  const rt = (x.recommendationTrend?.trend || []).find((t) => t.period === '0m') || null;
  const ce = x.calendarEvents || {};
  const date = (v) => { const r = raw(v); return r ? new Date(r * 1000).toISOString().slice(0, 10) : null; };
  const sectorWeights = {};
  for (const o of th.sectorWeightings || []) {
    for (const [k, v] of Object.entries(o)) if (raw(v) > 0) sectorWeights[k] = raw(v);
  }
  return {
    country: ap.country || null,
    sector: ap.sector || null,
    industry: ap.industry || null,
    website: ap.website || null,
    employees: ap.fullTimeEmployees || null,
    description: ap.longBusinessSummary || x.fundProfile?.description || null,
    family: x.fundProfile?.family || null,
    category: x.fundProfile?.categoryName || null,
    expenseRatio: raw(x.fundProfile?.feesExpensesInvestment?.annualReportExpenseRatio) ?? null,
    sectorWeights: Object.keys(sectorWeights).length ? sectorWeights : null,
    holdings: (th.holdings || []).map((h) => ({ symbol: h.symbol, name: h.holdingName, weight: raw(h.holdingPercent) })),
    stockPosition: raw(th.stockPosition) ?? null,
    bondPosition: raw(th.bondPosition) ?? null,
    cashPosition: raw(th.cashPosition) ?? null,
    dividendYield: raw(sd.dividendYield) ?? raw(sd.yield) ?? raw(sd.trailingAnnualDividendYield) ?? null,
    payoutRatio: raw(sd.payoutRatio) ?? null,
    pe: raw(sd.trailingPE) ?? null,
    forwardPE: raw(sd.forwardPE) ?? null,
    marketCap: raw(sd.marketCap) ?? raw(x.price?.marketCap) ?? null,
    beta: raw(sd.beta) ?? raw(ks.beta3Year) ?? null,
    totalAssets: raw(sd.totalAssets) ?? raw(ks.totalAssets) ?? null,
    eps: raw(ks.trailingEps) ?? null,
    floatShares: raw(ks.floatShares) ?? null,
    sharesOutstanding: raw(ks.sharesOutstanding) ?? null,
    revenue: raw(fd.totalRevenue) ?? null,
    ebitda: raw(fd.ebitda) ?? null,
    freeCashflow: raw(fd.freeCashflow) ?? null,
    profitMargin: raw(fd.profitMargins) ?? null,
    revenueGrowth: raw(fd.revenueGrowth) ?? null,
    targetPrice: raw(fd.targetMeanPrice) ?? null,
    analystCount: raw(fd.numberOfAnalystOpinions) ?? null,
    recommendation: fd.recommendationKey || null,
    ratings: rt ? { strongBuy: rt.strongBuy, buy: rt.buy, hold: rt.hold, sell: rt.sell, strongSell: rt.strongSell } : null,
    financialCurrency: fd.financialCurrency || null,
    exDividendDate: date(ce.exDividendDate) || date(sd.exDividendDate),
    dividendDate: date(ce.dividendDate),
    earningsDate: date(ce.earnings?.earningsDate?.[0]),
    dividendRate: raw(sd.dividendRate) ?? raw(sd.trailingAnnualDividendRate) ?? null,
    fiveYearAvgYield: raw(sd.fiveYearAvgDividendYield) ?? null,
    returns: x.fundPerformance?.trailingReturns ? Object.fromEntries(Object.entries(x.fundPerformance.trailingReturns).map(([k, v]) => [k, raw(v)]).filter(([, v]) => typeof v === 'number')) : null,
  };
}

// ---------- cache layer ----------
const upsertPrice = db.prepare('INSERT INTO prices(symbol, date, close) VALUES (?, ?, ?) ON CONFLICT(symbol, date) DO UPDATE SET close = excluded.close');
const upsertEvent = db.prepare('INSERT INTO events(symbol, date, kind, value) VALUES (?, ?, ?, ?) ON CONFLICT(symbol, date, kind) DO UPDATE SET value = excluded.value');

export function ensureAssetRow(symbol, info = {}) {
  const ex = db.prepare('SELECT symbol FROM assets WHERE symbol = ?').get(symbol);
  if (!ex) {
    db.prepare('INSERT INTO assets(symbol, name, type, currency, exchange, isin, manual, sector, industry) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      symbol, info.name || symbol, info.type || null, info.currency || null, info.exchange || null,
      info.isin || null, info.manual ? 1 : 0, info.sector || null, info.industry || null,
    );
  } else {
    const fields = ['name', 'type', 'currency', 'exchange', 'isin', 'sector', 'industry'].filter((f) => info[f]);
    if (fields.length) {
      db.prepare(`UPDATE assets SET ${fields.map((f) => `${f} = COALESCE(${f}, ?)`).join(', ')} WHERE symbol = ?`).run(...fields.map((f) => info[f]), symbol);
    }
  }
}

function storeChart(symbol, ch, fullFrom) {
  db.exec('BEGIN');
  try {
    for (const [d, c] of ch.points) upsertPrice.run(symbol, d, c);
    for (const [d, v] of ch.divs) upsertEvent.run(symbol, d, 'div', v);
    for (const [d, v] of ch.splits) upsertEvent.run(symbol, d, 'split', v);
    const m = ch.meta;
    db.prepare(`UPDATE assets SET name = COALESCE(user_name, ?), currency = ?, exchange = COALESCE(exchange, ?),
      type = COALESCE(type, ?), meta_json = ?, quote_updated = ?, history_from = COALESCE(?, history_from) WHERE symbol = ?`)
      .run(m.name, m.currency, m.exchange, m.type, JSON.stringify(m), Date.now(), fullFrom || null, symbol);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

async function refreshSymbol(symbol, needFrom, { force = false, profile = true } = {}) {
  ensureAssetRow(symbol);
  const a = db.prepare('SELECT * FROM assets WHERE symbol = ?').get(symbol);
  if (a.manual) return false;
  let changed = false;
  const needFull = needFrom && (!a.history_from || a.history_from > needFrom);
  if (needFull) {
    const from = new Date(new Date(needFrom).getTime() - 10 * 86400000).toISOString().slice(0, 10);
    const ch = await fetchChart(symbol, { period1: from });
    storeChart(symbol, ch, from);
    changed = true;
  } else if (force || !a.quote_updated || Date.now() - a.quote_updated > QUOTE_TTL) {
    const ch = await fetchChart(symbol, { range: a.history_from ? '1mo' : '1y' });
    storeChart(symbol, ch, a.history_from ? null : ch.points[0]?.[0]);
    changed = true;
  }
  const isFx = symbol.endsWith('=X');
  if (profile && !isFx && (!a.profile_updated || Date.now() - a.profile_updated > PROFILE_TTL)) {
    try {
      const p = await fetchProfile(symbol);
      db.prepare(`UPDATE assets SET profile_json = ?, profile_updated = ?, sector = COALESCE(?, sector),
        industry = COALESCE(?, industry), country = COALESCE(?, country) WHERE symbol = ?`)
        .run(JSON.stringify(p), Date.now(), p?.sector || null, p?.industry || null, p?.country || null, symbol);
      changed = true;
    } catch {
      // Profiles are optional; retry later.
      db.prepare('UPDATE assets SET profile_updated = ? WHERE symbol = ?').run(Date.now() - PROFILE_TTL + 3600000, symbol);
    }
  }
  return changed;
}

export const fxSymbol = (from, to) => `${from}${to}=X`;

let inflight = null;
/**
 * Refresh market data for the given symbols. `needs` maps symbol -> earliest date needed.
 * Errors are collected (offline mode keeps working with cached data).
 */
export async function refreshMarket(needs, opts = {}) {
  // Serialize refreshes so concurrent requests don't hammer Yahoo.
  while (inflight) await inflight.catch(() => {});
  const run = (async () => {
    const entries = Object.entries(needs);
    const errors = [];
    let changed = false;
    let i = 0;
    const worker = async () => {
      while (i < entries.length) {
        const [sym, from] = entries[i++];
        try {
          if (await refreshSymbol(sym, from, opts)) changed = true;
        } catch (e) {
          errors.push({ symbol: sym, error: e.message });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, entries.length) }, worker));
    if (changed) bumpVersion();
    return { errors, changed };
  })();
  inflight = run;
  try {
    return await run;
  } finally {
    inflight = null;
  }
}

export function getAsset(symbol) {
  const a = db.prepare('SELECT * FROM assets WHERE symbol = ?').get(symbol);
  if (!a) return null;
  return decorateAsset(a);
}

export function decorateAsset(a) {
  const meta = a.meta_json ? JSON.parse(a.meta_json) : {};
  const profile = a.profile_json ? JSON.parse(a.profile_json) : null;
  let type = a.user_type || a.type || meta.type || 'OTHER';
  return {
    symbol: a.symbol,
    name: a.user_name || a.name || a.symbol,
    type,
    currency: a.currency || meta.currency || 'EUR',
    exchange: a.exchange,
    isin: a.isin,
    manual: !!a.manual,
    sector: a.user_sector || a.sector || (type === 'CRYPTO' ? 'Crypto' : null),
    industry: a.industry,
    country: a.user_country || a.country || null,
    userType: a.user_type, userSector: a.user_sector, userCountry: a.user_country, userName: a.user_name,
    meta,
    profile,
    quoteUpdated: a.quote_updated,
  };
}

export function priceSeries(symbol) {
  return db.prepare('SELECT date, close FROM prices WHERE symbol = ? ORDER BY date').all(symbol).map((r) => [r.date, r.close]);
}

export function eventSeries(symbol, kind) {
  return db.prepare('SELECT date, value FROM events WHERE symbol = ? AND kind = ? ORDER BY date').all(symbol, kind).map((r) => [r.date, r.value]);
}

// ---------- logos ----------
const logoMiss = new Map();

async function fetchImage(url) {
  const r = await httpGet(url, { headers: UA, timeout: 8000, binary: true }).catch(() => null);
  if (!r?.ok || !r.contentType.startsWith('image/')) return null;
  return r.bytes.length > 200 ? { buf: r.bytes, ct: r.contentType } : null;
}

/** Returns {buf, ct} for a symbol's logo (cached), or null. */
export async function getLogo(symbol) {
  const safe = symbol.replace(/[^\w.-]/g, '_');
  const hit = await logoStore.get(safe);
  if (hit) return hit;
  if (symbol.startsWith('M:') || symbol.endsWith('=X')) return null;
  if (logoMiss.has(symbol) && Date.now() - logoMiss.get(symbol) < 6 * 3600 * 1000) return null;
  const a = db.prepare('SELECT type, profile_json FROM assets WHERE symbol = ?').get(symbol);
  const candidates = [];
  if (/-(USD|EUR|GBP|USDT)$/.test(symbol)) candidates.push(`https://financialmodelingprep.com/image-stock/${symbol.split('-')[0]}USD.png`);
  candidates.push(`https://financialmodelingprep.com/image-stock/${encodeURIComponent(symbol)}.png`);
  if (symbol.includes('.')) candidates.push(`https://financialmodelingprep.com/image-stock/${encodeURIComponent(symbol.split('.')[0])}.png`);
  const web = a?.profile_json ? JSON.parse(a.profile_json)?.website : null;
  if (web) candidates.push(`https://icons.duckduckgo.com/ip3/${new URL(web).hostname.replace(/^www\./, '')}.ico`);
  for (const u of candidates) {
    // The bare-ticker fallback can match an unrelated US company, so only use it for stocks.
    if (u.includes('image-stock') && symbol.includes('.') && !u.includes(encodeURIComponent(symbol)) && a?.type !== 'STOCK') continue;
    const img = await fetchImage(u);
    if (img) {
      const ext = img.ct.includes('png') ? 'png' : 'ico';
      await logoStore.set(safe, ext, img.buf);
      return { buf: img.buf, ct: ext === 'png' ? 'image/png' : 'image/x-icon' };
    }
  }
  logoMiss.set(symbol, Date.now());
  return null;
}

// ---------- intraday (1D charts) ----------
const intradayCache = new Map();
/** 5-minute bars for the latest session: { points: [[ms, price]], prevClose, currency }. */
export async function fetchIntraday(symbol) {
  const hit = intradayCache.get(symbol);
  if (hit && Date.now() - hit.at < 4 * 60 * 1000) return hit.data;
  const j = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=5m&includePrePost=false`);
  const r = j?.chart?.result?.[0];
  if (!r) throw new Error(`Sin datos intradía para ${symbol}`);
  const [currency, scale] = normCurrency(r.meta?.currency);
  const closes = r.indicators?.quote?.[0]?.close || [];
  const points = [];
  (r.timestamp || []).forEach((ts, i) => { if (closes[i] != null) points.push([ts * 1000, closes[i] * scale]); });
  const prev = r.meta?.chartPreviousClose ?? r.meta?.previousClose;
  const data = { points, prevClose: prev != null ? prev * scale : points[0]?.[1] ?? null, currency };
  intradayCache.set(symbol, { at: Date.now(), data });
  return data;
}
