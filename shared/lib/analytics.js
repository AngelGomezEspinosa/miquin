// Portfolio analytics: positions, daily valuation, TWR/IRR, dividends, allocation, risk, benchmark.
import { fxSymbol } from './market.js';
import { computeTax } from './tax.js';

const DAY = 86400000;
export const toDate = (s) => Date.parse(s + 'T00:00:00Z');
export const fromDate = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (s, n) => fromDate(toDate(s) + n * DAY);
export const todayStr = () => {
  const d = new Date();
  return fromDate(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};

/** Returns a function date -> last value at or before date (null if none). */
export function makeLookup(series) {
  const dates = series.map((p) => p[0]);
  const vals = series.map((p) => p[1]);
  const fn = (d) => {
    let lo = 0, hi = dates.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (dates[mid] <= d) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans >= 0 ? vals[ans] : null;
  };
  fn.first = vals.length ? vals[0] : null;
  fn.last = vals.length ? vals[vals.length - 1] : null;
  fn.prev = vals.length > 1 ? vals[vals.length - 2] : null;
  fn.lastDate = dates.length ? dates[dates.length - 1] : null;
  fn.size = dates.length;
  return fn;
}

export function xirr(flows) {
  // flows: [[dateStr, amount]] ; positive = money received by investor
  if (flows.length < 2) return null;
  const t0 = toDate(flows[0][0]);
  const f = flows.map(([d, a]) => [(toDate(d) - t0) / (365.25 * DAY), a]);
  if (!f.some((x) => x[1] > 0) || !f.some((x) => x[1] < 0)) return null;
  const npv = (r) => f.reduce((s, [t, a]) => s + a / Math.pow(1 + r, t), 0);
  const dnpv = (r) => f.reduce((s, [t, a]) => s - (t * a) / Math.pow(1 + r, t + 1), 0);
  let r = 0.1;
  for (let i = 0; i < 60; i++) {
    const v = npv(r), d = dnpv(r);
    if (!Number.isFinite(v) || !Number.isFinite(d) || d === 0) break;
    const nr = r - v / d;
    if (nr <= -0.9999 || !Number.isFinite(nr)) break;
    if (Math.abs(nr - r) < 1e-9) return nr;
    r = nr;
  }
  // Bisection fallback
  let lo = -0.9999, hi = 100;
  let flo = npv(lo), fhi = npv(hi);
  if (flo * fhi > 0) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2, fm = npv(mid);
    if (Math.abs(fm) < 1e-7) return mid;
    if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return (lo + hi) / 2;
}

const TYPE_ORDER = { deposit: 0, buy: 1, dividend: 2, interest: 3, sell: 4, fee: 5, tax: 6, withdrawal: 7, adjustment: 8 };

const REGION = {
  'United States': 'Norteamérica', Canada: 'Norteamérica', Mexico: 'Latinoamérica', Brazil: 'Latinoamérica', Chile: 'Latinoamérica',
  Argentina: 'Latinoamérica', Colombia: 'Latinoamérica', Peru: 'Latinoamérica',
  'United Kingdom': 'Europa', Germany: 'Europa', France: 'Europa', Spain: 'Europa', Italy: 'Europa', Netherlands: 'Europa',
  Switzerland: 'Europa', Sweden: 'Europa', Norway: 'Europa', Denmark: 'Europa', Finland: 'Europa', Belgium: 'Europa',
  Ireland: 'Europa', Portugal: 'Europa', Austria: 'Europa', Luxembourg: 'Europa', Poland: 'Europa', Greece: 'Europa',
  Japan: 'Asia-Pacífico', China: 'Mercados emergentes', 'Hong Kong': 'Asia-Pacífico', Taiwan: 'Mercados emergentes', 'South Korea': 'Mercados emergentes',
  India: 'Mercados emergentes', Singapore: 'Asia-Pacífico', Australia: 'Asia-Pacífico', 'New Zealand': 'Asia-Pacífico',
  Israel: 'Oriente Medio', 'Saudi Arabia': 'Oriente Medio', 'United Arab Emirates': 'Oriente Medio', 'South Africa': 'África',
};

/**
 * Main computation.
 * ctx: { portfolios, txs, assets (Map symbol->asset), settings, getSeries(sym), getEvents(sym, kind), benchmark? }
 */
export function compute(ctx) {
  const { portfolios, settings } = ctx;
  const base = settings.baseCurrency;
  const today = todayStr();
  const pmap = new Map(portfolios.map((p) => [p.id, p]));
  const txs = ctx.txs.filter((t) => pmap.has(t.portfolio_id));
  const assets = ctx.assets;

  const seriesCache = new Map();
  const lookup = (sym) => {
    if (!seriesCache.has(sym)) seriesCache.set(sym, makeLookup(ctx.getSeries(sym)));
    return seriesCache.get(sym);
  };
  const warnings = new Set();
  const fx = (cur, d) => {
    if (!cur || cur === base) return 1;
    const l = lookup(fxSymbol(cur, base));
    const v = l(d) ?? l.first;
    if (v == null) { warnings.add(`Sin tipo de cambio ${cur}/${base}`); return 1; }
    return v;
  };

  // ---- splits ----
  const splitsBySym = new Map();
  const splitFactor = (sym, d) => {
    if (!splitsBySym.has(sym)) splitsBySym.set(sym, ctx.getEvents(sym, 'split'));
    let f = 1;
    for (const [sd, r] of splitsBySym.get(sym)) if (sd > d && r > 0) f *= r;
    return f;
  };

  // ---- normalize transactions ----
  const norm = txs.map((t) => {
    const a = t.symbol ? assets.get(t.symbol) : null;
    const n = { ...t, fees: t.fees || 0, taxes: t.taxes || 0, amount: t.amount || 0, quantity: t.quantity || 0, price: t.price || 0 };
    n.currency = t.currency || a?.currency || base;
    if ((t.type === 'buy' || t.type === 'sell') && t.symbol && a?.currency && n.currency !== a.currency) {
      // Trade recorded in a different currency than the listing: express it in the asset's currency.
      const k = (t.fx_rate || fx(n.currency, t.date)) / fx(a.currency, t.date);
      n.price *= k; n.fees *= k; n.taxes *= k;
      n.currency = a.currency; n.fx_rate = null;
    }
    if ((t.type === 'buy' || t.type === 'sell') && t.symbol) {
      const f = a?.manual ? 1 : splitFactor(t.symbol, t.date);
      n.q = n.quantity * f;
      n.p = f ? n.price / f : n.price;
    }
    return n;
  }).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9) || a.id - b.id));

  // fallback prices from transactions
  const txPrices = new Map();
  for (const t of norm) if ((t.type === 'buy' || t.type === 'sell') && t.p > 0) {
    if (!txPrices.has(t.symbol)) txPrices.set(t.symbol, []);
    txPrices.get(t.symbol).push([t.date, t.p]);
  }
  const txLookups = new Map([...txPrices].map(([s, arr]) => [s, makeLookup(arr)]));
  const priceAt = (sym, d) => {
    const l = lookup(sym);
    const v = l(d);
    if (v != null) return v;
    const tl = txLookups.get(sym);
    const tv = tl ? tl(d) ?? tl.first : null;
    if (tv != null) return tv;
    return l.first ?? 0;
  };
  const curOf = (sym) => assets.get(sym)?.currency || base;

  // ---- manual dividend windows (to avoid duplicating auto dividends) ----
  const manualDivs = new Map();
  for (const t of norm) if (t.type === 'dividend' && t.symbol) {
    const k = `${t.portfolio_id}|${t.symbol}`;
    if (!manualDivs.has(k)) manualDivs.set(k, []);
    manualDivs.get(k).push(t.date);
  }
  const hasManualDivNear = (pid, sym, d) => {
    const arr = manualDivs.get(`${pid}|${sym}`);
    if (!arr) return false;
    const lo = addDays(d, -7), hi = addDays(d, 60);
    return arr.some((x) => x >= lo && x <= hi);
  };
  const divEvents = new Map(); // date -> [[sym, amount]]
  const symbolsTraded = [...new Set(norm.filter((t) => t.symbol).map((t) => t.symbol))];
  const allDivEvents = new Map();
  for (const sym of symbolsTraded) {
    if (assets.get(sym)?.manual) continue;
    const ev = ctx.getEvents(sym, 'div');
    allDivEvents.set(sym, ev);
    if (settings.autoDividends) for (const [d, v] of ev) {
      if (!divEvents.has(d)) divEvents.set(d, []);
      divEvents.get(d).push([sym, v]);
    }
  }

  // ---- iterate days ----
  const state = new Map();
  const getState = (pid, sym) => {
    const k = `${pid}|${sym}`;
    if (!state.has(k)) state.set(k, { pid, sym, qty: 0, cost: 0, costBase: 0, realized: 0, realizedBase: 0, divsBase: 0, divTaxBase: 0, feesBase: 0, boughtBase: 0, firstDate: null });
    return state.get(k);
  };
  const cash = new Map(portfolios.map((p) => [p.id, 0]));
  const realizedEvents = [];
  const dividendEvents = [];
  const totals = { feesBase: 0, taxesBase: 0, interestBase: 0, depositsBase: 0, withdrawalsBase: 0 };

  const byDate = new Map();
  for (const t of norm) {
    if (!byDate.has(t.date)) byDate.set(t.date, []);
    byDate.get(t.date).push(t);
  }

  let flowToday = 0;
  const apply = (t) => {
    const pf = pmap.get(t.portfolio_id);
    const track = !!pf.track_cash;
    const r = t.fx_rate || fx(t.currency, t.date);
    const pid = t.portfolio_id;
    const moveCash = (amtBase) => {
      if (track) cash.set(pid, cash.get(pid) + amtBase);
      else flowToday -= amtBase;
    };
    switch (t.type) {
      case 'buy': {
        if (!t.symbol || !(t.q > 0)) return;
        const s = getState(pid, t.symbol);
        const total = t.q * t.p + t.fees + t.taxes;
        s.qty += t.q; s.cost += total; s.costBase += total * r;
        s.feesBase += (t.fees + t.taxes) * r; s.boughtBase += total * r;
        s.firstDate ||= t.date;
        totals.feesBase += t.fees * r; totals.taxesBase += t.taxes * r;
        moveCash(-total * r);
        break;
      }
      case 'sell': {
        if (!t.symbol) return;
        const s = getState(pid, t.symbol);
        if (s.qty <= 1e-12) return;
        const q = Math.min(t.q, s.qty);
        const avg = s.cost / s.qty, avgB = s.costBase / s.qty;
        const proceeds = q * t.p - t.fees - t.taxes;
        const gainBase = proceeds * r - q * avgB;
        s.realized += proceeds - q * avg;
        s.realizedBase += gainBase;
        s.cost -= q * avg; s.costBase -= q * avgB; s.qty -= q;
        s.feesBase += (t.fees + t.taxes) * r;
        if (s.qty < 1e-9) { s.qty = 0; s.cost = 0; s.costBase = 0; }
        totals.feesBase += t.fees * r; totals.taxesBase += t.taxes * r;
        realizedEvents.push({ id: t.id, date: t.date, portfolioId: pid, symbol: t.symbol, quantity: q, price: t.p, proceedsBase: proceeds * r, costBase: q * avgB, gainBase, feesBase: (t.fees + t.taxes) * r });
        moveCash(proceeds * r);
        break;
      }
      case 'dividend': {
        const net = t.amount - t.taxes;
        if (t.symbol) {
          const s = getState(pid, t.symbol);
          s.divsBase += net * r; s.divTaxBase += t.taxes * r;
        }
        totals.taxesBase += t.taxes * r;
        dividendEvents.push({ id: t.id, date: t.date, portfolioId: pid, symbol: t.symbol, grossBase: t.amount * r, taxesBase: t.taxes * r, netBase: net * r, gross: t.amount, currency: t.currency, synthetic: !!t.synthetic, quantity: t.quantity || null, perShare: t.perShare || null });
        moveCash(net * r);
        break;
      }
      case 'interest': {
        const net = t.amount - t.taxes;
        totals.interestBase += net * r; totals.taxesBase += t.taxes * r;
        moveCash(net * r);
        break;
      }
      case 'fee': totals.feesBase += t.amount * r; moveCash(-t.amount * r); break;
      case 'tax': totals.taxesBase += t.amount * r; moveCash(-t.amount * r); break;
      case 'deposit':
        totals.depositsBase += t.amount * r;
        if (track) { cash.set(pid, cash.get(pid) + t.amount * r); flowToday += t.amount * r; }
        break;
      case 'withdrawal':
        totals.withdrawalsBase += t.amount * r;
        if (track) { cash.set(pid, cash.get(pid) - t.amount * r); flowToday -= t.amount * r; }
        break;
      // Corrects the cash balance without counting as a contribution: it shows up as gain/loss.
      case 'adjustment':
        if (track) cash.set(pid, cash.get(pid) + t.amount * r);
        break;
    }
  };

  const dates = [], values = [], invested = [], twr = [], flows = [], cashSeries = [];
  const yearEnd = {}; // year -> { positions: [{ pid, symbol, value }], cash: { pid: amount } } at 31 December
  const start = norm.length ? norm[0].date : today;
  let prevV = 0, idx = 1, cumFlow = 0;
  const wht = (settings.withholdingTax || 0) / 100;
  for (let d = start; d <= today; d = addDays(d, 1)) {
    flowToday = 0;
    // automatic dividends on ex-date (position held at previous close)
    const evs = divEvents.get(d);
    if (evs) for (const [sym, per] of evs) {
      for (const s of state.values()) {
        if (s.sym !== sym || s.qty <= 1e-9 || hasManualDivNear(s.pid, sym, d)) continue;
        const gross = s.qty * per;
        apply({ id: -1, type: 'dividend', portfolio_id: s.pid, symbol: sym, date: d, amount: gross, taxes: gross * wht, currency: curOf(sym), synthetic: true, quantity: s.qty, perShare: per, fees: 0 });
      }
    }
    for (const t of byDate.get(d) || []) apply(t);
    let v = 0;
    for (const s of state.values()) if (s.qty > 0) v += s.qty * priceAt(s.sym, d) * fx(curOf(s.sym), d);
    let c = 0;
    for (const p of portfolios) if (p.track_cash) c += cash.get(p.id);
    v += c;
    const denom = prevV + Math.max(flowToday, 0);
    const r = denom > 1e-9 ? (v - prevV - flowToday) / denom : 0;
    idx *= 1 + (Number.isFinite(r) ? r : 0);
    cumFlow += flowToday;
    dates.push(d); values.push(v); invested.push(cumFlow); twr.push(idx); flows.push(flowToday); cashSeries.push(c);
    if (d.endsWith('-12-31')) {
      const positions = [];
      for (const s of state.values()) if (s.qty > 1e-9) positions.push({ pid: s.pid, symbol: s.sym, value: s.qty * priceAt(s.sym, d) * fx(curOf(s.sym), d) });
      yearEnd[d.slice(0, 4)] = { positions, cash: Object.fromEntries(portfolios.filter((p) => p.track_cash).map((p) => [p.id, cash.get(p.id)])) };
    }
    prevV = v;
  }

  // ---- holdings ----
  const agg = new Map();
  for (const s of state.values()) {
    if (!agg.has(s.sym)) agg.set(s.sym, { symbol: s.sym, qty: 0, cost: 0, costBase: 0, realizedBase: 0, divsBase: 0, divTaxBase: 0, feesBase: 0, boughtBase: 0, firstDate: s.firstDate, portfolios: new Set() });
    const h = agg.get(s.sym);
    h.qty += s.qty; h.cost += s.cost; h.costBase += s.costBase; h.realizedBase += s.realizedBase;
    h.divsBase += s.divsBase; h.divTaxBase += s.divTaxBase; h.feesBase += s.feesBase; h.boughtBase += s.boughtBase;
    if (s.firstDate && (!h.firstDate || s.firstDate < h.firstDate)) h.firstDate = s.firstDate;
    if (s.qty > 0) h.portfolios.add(s.pid);
  }
  const fxNow = (cur) => fx(cur, today);
  const holdings = [];
  const closed = [];
  for (const h of agg.values()) {
    const a = assets.get(h.symbol) || { symbol: h.symbol, name: h.symbol, type: 'OTHER', currency: base };
    const l = lookup(h.symbol);
    const price = priceAt(h.symbol, today);
    const prev = l.size > 1 ? l.prev : price;
    const rate = fxNow(a.currency);
    const value = h.qty * price * rate;
    const row = {
      symbol: h.symbol, name: a.name, type: a.type, currency: a.currency, sector: a.sector, country: a.country,
      manual: a.manual, qty: h.qty, price, priceBase: price * rate, fxRate: rate,
      avgPrice: h.qty > 0 ? h.cost / h.qty : 0, costBase: h.costBase, value,
      unrealizedBase: h.qty > 0 ? value - h.costBase : 0,
      unrealizedPct: h.costBase > 0 ? value / h.costBase - 1 : 0,
      realizedBase: h.realizedBase, dividendsBase: h.divsBase, dividendTaxBase: h.divTaxBase, feesBase: h.feesBase,
      dayChangeBase: h.qty * (price - prev) * rate, dayChangePct: prev ? price / prev - 1 : 0,
      lastPriceDate: l.lastDate, firstDate: h.firstDate, portfolios: [...h.portfolios],
    };
    row.totalReturnBase = row.unrealizedBase + row.realizedBase + row.dividendsBase;
    row.totalReturnPct = h.boughtBase > 0 ? row.totalReturnBase / h.boughtBase : 0;
    // Price performance of the position over standard timeframes (in base currency).
    row.periods = { '1D': { abs: row.dayChangeBase, pct: row.dayChangePct } };
    for (const [k, from] of [['1W', addDays(today, -7)], ['1M', addDays(today, -30)], ['YTD', addDays(today.slice(0, 4) + '-01-01', -1)], ['1Y', addDays(today, -365)], ['MAX', h.firstDate || today]]) {
      const start = h.firstDate && from < h.firstDate ? h.firstDate : from;
      const p0 = priceAt(h.symbol, start) * fx(a.currency, start);
      row.periods[k] = p0 ? { abs: h.qty * (price * rate - p0), pct: (price * rate) / p0 - 1 } : null;
    }
    const prof = a.profile || {};
    row.ter = prof.expenseRatio || null;
    row.annualCost = row.ter ? value * row.ter : 0;
    row.logo = !a.manual;
    if (h.qty > 1e-9) holdings.push(row); else if (Math.abs(h.realizedBase) > 1e-9 || h.divsBase) closed.push(row);
  }
  const cashNow = cashSeries.length ? cashSeries[cashSeries.length - 1] : 0;
  const totalValue = holdings.reduce((s, h) => s + h.value, 0) + cashNow;
  for (const h of holdings) h.weight = totalValue ? h.value / totalValue : 0;
  holdings.sort((a, b) => b.value - a.value);
  closed.sort((a, b) => b.realizedBase - a.realizedBase);

  // ---- summary & periods ----
  const n = dates.length;
  const lastV = n ? values[n - 1] : 0;
  const netInvested = n ? invested[n - 1] : 0;
  const summary = {
    value: lastV,
    cash: cashNow,
    netInvested,
    totalGain: lastV - netInvested,
    unrealized: holdings.reduce((s, h) => s + h.unrealizedBase, 0),
    realized: [...agg.values()].reduce((s, h) => s + h.realizedBase, 0),
    dividends: dividendEvents.reduce((s, e) => s + e.netBase, 0),
    dividendTaxes: dividendEvents.reduce((s, e) => s + e.taxesBase, 0),
    interest: totals.interestBase,
    fees: totals.feesBase,
    taxes: totals.taxesBase,
    deposits: totals.depositsBase,
    withdrawals: totals.withdrawalsBase,
    costBasis: holdings.reduce((s, h) => s + h.costBase, 0),
    dayChange: holdings.reduce((s, h) => s + h.dayChangeBase, 0),
    twr: n ? twr[n - 1] - 1 : 0,
    irr: null,
    firstDate: n ? dates[0] : today,
  };
  summary.dayChangePct = lastV - summary.dayChange > 0 ? summary.dayChange / (lastV - summary.dayChange) : 0;

  const periodStats = (startDate) => {
    if (!n) return null;
    let i0 = dates.findIndex((d) => d >= startDate);
    if (i0 < 0) return null;
    // Value at the close before the period starts.
    const baseIdx = i0 > 0 ? i0 - 1 : -1;
    const v0 = baseIdx >= 0 ? values[baseIdx] : 0;
    const idx0 = baseIdx >= 0 ? twr[baseIdx] : 1;
    let f = 0;
    const cf = [];
    if (baseIdx >= 0 && v0 > 0) cf.push([dates[baseIdx], -v0]);
    for (let i = i0; i < n; i++) if (flows[i]) { f += flows[i]; cf.push([dates[i], -flows[i]]); }
    cf.push([dates[n - 1], lastV]);
    const irr = xirr(cf);
    const days = (toDate(dates[n - 1]) - toDate(baseIdx >= 0 ? dates[baseIdx] : dates[i0])) / DAY;
    return {
      start: baseIdx >= 0 ? dates[baseIdx] : dates[i0],
      twr: twr[n - 1] / idx0 - 1,
      gain: lastV - v0 - f,
      irr: irr == null ? null : days >= 365 ? irr : Math.pow(1 + irr, days / 365.25) - 1,
      annualized: days >= 365,
      cagr: days >= 365 ? Math.pow(twr[n - 1] / idx0, 365.25 / days) - 1 : null,
      days,
    };
  };
  const yStart = today.slice(0, 4) + '-01-01';
  const periods = {
    '1W': addDays(today, -7), '1M': addDays(today, -30), '3M': addDays(today, -91), '6M': addDays(today, -182),
    YTD: yStart, '1Y': addDays(today, -365), '3Y': addDays(today, -365 * 3), '5Y': addDays(today, -365 * 5), MAX: start,
  };
  const performance = {};
  for (const [k, s] of Object.entries(periods)) performance[k] = periodStats(s < start ? start : s);
  summary.irr = performance.MAX?.irr ?? null;
  summary.cagr = performance.MAX?.cagr ?? null;
  summary.annualCost = holdings.reduce((a, h) => a + h.annualCost, 0);
  summary.weightedTer = summary.value ? summary.annualCost / Math.max(1e-9, holdings.filter((h) => h.ter).reduce((a, h) => a + h.value, 0)) : 0;

  // ---- monthly returns ----
  const monthly = {};
  {
    let prevIdx = 1, curMonth = null, lastIdx = 1;
    for (let i = 0; i < n; i++) {
      const m = dates[i].slice(0, 7);
      if (curMonth && m !== curMonth) {
        monthly[curMonth] = lastIdx / prevIdx - 1;
        prevIdx = lastIdx;
      }
      curMonth = m; lastIdx = twr[i];
    }
    if (curMonth) monthly[curMonth] = lastIdx / prevIdx - 1;
  }
  const yearly = {};
  {
    let prevIdx = 1, curY = null, lastIdx = 1;
    for (let i = 0; i < n; i++) {
      const y = dates[i].slice(0, 4);
      if (curY && y !== curY) { yearly[curY] = lastIdx / prevIdx - 1; prevIdx = lastIdx; }
      curY = y; lastIdx = twr[i];
    }
    if (curY) yearly[curY] = lastIdx / prevIdx - 1;
  }

  // ---- dividends forecast ----
  const forecast = [];
  const yearAgo = addDays(today, -365);
  for (const h of holdings) {
    const ev = allDivEvents.get(h.symbol) || [];
    const recent = ev.filter(([d]) => d > yearAgo && d <= today);
    for (const [d, per] of recent) {
      const gross = h.qty * per * h.fxRate;
      forecast.push({ date: addDays(d, 365), symbol: h.symbol, name: h.name, perShare: per * h.fxRate, currency: base, grossBase: gross, netBase: gross * (1 - wht) });
    }
  }
  forecast.sort((a, b) => (a.date < b.date ? -1 : 1));
  const forwardAnnual = forecast.reduce((s, f) => s + f.grossBase, 0);
  for (const h of holdings) {
    const f = forecast.filter((x) => x.symbol === h.symbol).reduce((s, x) => s + x.grossBase, 0);
    h.forwardDividend = f;
    h.dividendYield = h.value ? f / h.value : 0;
    h.yieldOnCost = h.costBase ? f / h.costBase : 0;
  }
  const dividends = {
    events: dividendEvents.sort((a, b) => (a.date < b.date ? 1 : -1)),
    forecast,
    forwardAnnual,
    forwardYield: totalValue ? forwardAnnual / totalValue : 0,
    yieldOnCost: summary.costBasis ? forwardAnnual / summary.costBasis : 0,
    last12m: dividendEvents.filter((e) => e.date > yearAgo).reduce((s, e) => s + e.netBase, 0),
  };

  // ---- allocation ----
  const allocation = computeAllocation(holdings, cashNow, cash, assets, pmap, state, priceAt, fx, curOf, today);

  // ---- risk ----
  const risk = computeRisk(dates, twr, settings.riskFreeRate / 100);

  // ---- correlation ----
  const correlation = computeCorrelation(holdings.slice(0, 12), lookup, fx, today);

  // ---- benchmark ----
  let benchmark = null;
  if (ctx.benchmark) {
    const bsym = ctx.benchmark;
    const bcur = assets.get(bsym)?.currency || base;
    const bl = lookup(bsym);
    if (bl.size) {
      const bp = (d) => (bl(d) ?? bl.first) * fx(bcur, d);
      let units = 0;
      const bv = [], bidx = [];
      const p0 = bp(dates[0]);
      for (let i = 0; i < n; i++) {
        const p = bp(dates[i]);
        if (p > 0) units += flows[i] / p;
        if (units < 0) units = 0;
        bv.push(units * p);
        bidx.push(p / p0);
      }
      const bperf = {};
      for (const [k, s] of Object.entries(periods)) {
        const sd = s < start ? start : s;
        let i0 = dates.findIndex((d) => d >= sd);
        const bi = i0 > 0 ? i0 - 1 : 0;
        bperf[k] = i0 >= 0 ? bidx[n - 1] / bidx[bi] - 1 : null;
      }
      const brisk = computeRisk(dates, bidx, settings.riskFreeRate / 100);
      const rel = computeBeta(dates, twr, bidx);
      benchmark = { symbol: bsym, name: assets.get(bsym)?.name || bsym, value: bv, index: bidx, performance: bperf, risk: brisk, ...rel };
    } else warnings.add(`Sin datos del índice de referencia ${bsym}`);
  }

  // ---- realized report by year ----
  const years = {};
  const yr = (d) => (years[d.slice(0, 4)] ||= { year: d.slice(0, 4), gains: 0, losses: 0, dividendsGross: 0, dividendsNet: 0, dividendTaxes: 0, interest: 0, fees: 0, taxes: 0, invested: 0 });
  for (const e of realizedEvents) { const y = yr(e.date); if (e.gainBase >= 0) y.gains += e.gainBase; else y.losses += e.gainBase; }
  for (const e of dividendEvents) { const y = yr(e.date); y.dividendsGross += e.grossBase; y.dividendsNet += e.netBase; y.dividendTaxes += e.taxesBase; }
  for (const t of norm) {
    const r = t.fx_rate || fx(t.currency, t.date);
    if (t.type === 'interest') yr(t.date).interest += (t.amount - t.taxes) * r;
    if (t.type === 'fee') yr(t.date).fees += t.amount * r;
    if (t.type === 'tax') yr(t.date).taxes += t.amount * r;
    if (t.type === 'buy' || t.type === 'sell') { yr(t.date).fees += t.fees * r; yr(t.date).taxes += t.taxes * r; }
    if (t.type === 'buy') yr(t.date).invested += (t.q * t.p + t.fees + t.taxes) * r;
  }

  // ---- monthly cash flow (selected portfolios) ----
  const cf = {};
  const cm = (d) => (cf[d.slice(0, 7)] ||= { month: d.slice(0, 7), deposits: 0, withdrawals: 0, buys: 0, sells: 0, dividends: 0, interest: 0, fees: 0, taxes: 0 });
  for (const t of norm) {
    const r = t.fx_rate || fx(t.currency, t.date);
    const m = cm(t.date);
    if (t.type === 'deposit') m.deposits += t.amount * r;
    else if (t.type === 'withdrawal') m.withdrawals += t.amount * r;
    else if (t.type === 'buy') m.buys += (t.q * t.p + t.fees + t.taxes) * r;
    else if (t.type === 'sell') m.sells += (t.q * t.p - t.fees - t.taxes) * r;
    else if (t.type === 'interest') m.interest += (t.amount - t.taxes) * r;
    else if (t.type === 'fee') m.fees += t.amount * r;
    else if (t.type === 'tax') m.taxes += t.amount * r;
  }
  for (const e of dividendEvents) cm(e.date).dividends += e.netBase;
  const cashflow = Object.values(cf).sort((a, b) => (a.month < b.month ? -1 : 1));

  // ---- dividend growth: per-share history of current holdings ----
  const divHistory = {};
  let gwSum = 0, gSum = 0;
  for (const h of holdings) {
    const ev = allDivEvents.get(h.symbol) || [];
    const byY = {};
    for (const [d, v] of ev) byY[d.slice(0, 4)] = (byY[d.slice(0, 4)] || 0) + v;
    divHistory[h.symbol] = byY;
    const y1 = String(+today.slice(0, 4) - 1), y6 = String(+today.slice(0, 4) - 6);
    if (byY[y1] > 0 && byY[y6] > 0) {
      const g = Math.pow(byY[y1] / byY[y6], 1 / 5) - 1;
      h.dividendGrowth5y = g;
      if (Number.isFinite(g) && h.forwardDividend > 0) { gSum += Math.max(-0.2, Math.min(0.3, g)) * h.forwardDividend; gwSum += h.forwardDividend; }
    }
  }
  dividends.growth5y = gwSum ? gSum / gwSum : null;
  dividends.history = divHistory;

  const tax = computeTax({ norm, fx, assets, dividendEvents, yearEnd, portfolios });
  for (const w of tax.warnings) warnings.add(w);

  return {
    cashflow, tax,
    base, today, summary, holdings, closed, performance, monthly, yearly,
    series: { dates, values, invested, twr, cash: cashSeries },
    dividends, allocation, risk, correlation, benchmark,
    realized: { events: realizedEvents.sort((a, b) => (a.date < b.date ? 1 : -1)), years: Object.values(years).sort((a, b) => (a.year < b.year ? 1 : -1)) },
    warnings: [...warnings],
  };
}

const SECTOR_KEY = {
  realestate: 'Real Estate', consumer_cyclical: 'Consumer Cyclical', basic_materials: 'Basic Materials',
  consumer_defensive: 'Consumer Defensive', technology: 'Technology', communication_services: 'Communication Services',
  financial_services: 'Financial Services', utilities: 'Utilities', industrials: 'Industrials', energy: 'Energy',
  healthcare: 'Healthcare', bonds: 'Bonds', other: 'Other', cash: 'Cash',
};
const sectorName = (k) => SECTOR_KEY[k] || k;

function computeAllocation(holdings, cashNow, cash, assets, pmap, state, priceAt, fx, curOf, today) {
  // Contribution of every holding to each dimension, so the UI can re-aggregate any subset of assets.
  const parts = [];
  const companies = {};
  for (const h of holdings) {
    const a = assets.get(h.symbol) || {};
    const p = a.profile || {};
    const dims = { type: {}, sector: {}, country: {}, region: {}, currency: {}, portfolio: {}, asset: {}, company: {} };
    const add = (d, k, v) => { k = k || 'Desconocido'; dims[d][k] = (dims[d][k] || 0) + v; };
    add('type', h.type, h.value);
    add('currency', h.currency, h.value);
    add('asset', h.symbol, h.value);
    const isFund = h.type === 'ETF' || h.type === 'FUND';
    // Sector look-through for funds
    if (isFund && p.sectorWeights && !a.userSector) {
      const tot = Object.values(p.sectorWeights).reduce((s, x) => s + x, 0);
      const bondCash = Math.max(0, 1 - tot);
      // Some providers report weights adding up to slightly more than 100%.
      const scale = tot > 1 ? 1 / tot : 1;
      for (const [k, w] of Object.entries(p.sectorWeights)) add('sector', sectorName(k), h.value * w * scale);
      if (bondCash > 0.001) add('sector', (p.bondPosition || 0) > 0.5 ? 'Bonds' : 'Other', h.value * bondCash);
    } else add('sector', h.sector || (h.type === 'CRYPTO' ? 'Crypto' : null), h.value);
    const country = h.country || (isFund ? (p.category ? `Fondo: ${p.category}` : 'Fondo global') : null);
    add('country', country, h.value);
    add('region', REGION[h.country] || (h.type === 'CRYPTO' ? 'Crypto' : isFund ? 'Global (fondos)' : h.country ? 'Otros' : 'Desconocido'), h.value);
    // Look-through exposure to underlying companies
    if (isFund && p.holdings?.length) {
      for (const u of p.holdings) {
        if (!u.weight) continue;
        const k = u.symbol || u.name;
        companies[k] ||= { symbol: u.symbol, name: u.name };
        add('company', k, h.value * u.weight);
      }
    } else if (h.type === 'STOCK') {
      companies[h.symbol] ||= { symbol: h.symbol, name: h.name };
      add('company', h.symbol, h.value);
    }
    for (const s of state.values()) {
      if (s.sym !== h.symbol || s.qty <= 0) continue;
      add('portfolio', pmap.get(s.pid)?.name, s.qty * priceAt(s.sym, today) * fx(curOf(s.sym), today));
    }
    parts.push({ symbol: h.symbol, name: h.name, type: h.type, value: h.value, dims });
  }
  if (cashNow) {
    // Cash counts in every dimension (except look-through companies) so each one adds up to the portfolio value.
    const portfolio = {};
    for (const [pid, c] of cash) if (pmap.get(pid)?.track_cash && Math.abs(c) > 1e-9) portfolio[pmap.get(pid).name] = (portfolio[pmap.get(pid).name] || 0) + c;
    parts.push({ symbol: '__cash', name: 'Efectivo', type: 'CASH', value: cashNow, dims: { type: { CASH: cashNow }, currency: { Efectivo: cashNow }, sector: { Cash: cashNow }, asset: { Efectivo: cashNow }, country: { Efectivo: cashNow }, region: { Efectivo: cashNow }, portfolio, company: {} } });
  }
  const agg = (d) => {
    const m = new Map();
    for (const pt of parts) for (const [k, v] of Object.entries(pt.dims[d])) m.set(k, (m.get(k) || 0) + v);
    return [...m].map(([key, value]) => ({ key, value })).filter((x) => Math.abs(x.value) > 1e-6).sort((a, b) => b.value - a.value);
  };
  const exposure = agg('company').slice(0, 30).map((x) => ({
    ...companies[x.key], value: x.value,
    via: parts.filter((pt) => pt.dims.company[x.key]).map((pt) => (pt.type === 'STOCK' ? 'directo' : pt.symbol)),
  }));
  return {
    type: agg('type'), sector: agg('sector'), country: agg('country'), region: agg('region'),
    currency: agg('currency'), portfolio: agg('portfolio'), asset: agg('asset'),
    exposure, parts, companies,
  };
}

function weekdayReturns(dates, idx, fromIdx = 0) {
  const out = [];
  let prev = null;
  for (let i = fromIdx; i < dates.length; i++) {
    const wd = new Date(toDate(dates[i])).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (prev != null && prev > 0) out.push({ d: dates[i], r: idx[i] / prev - 1 });
    prev = idx[i];
  }
  return out;
}

function stats(rets, rf) {
  if (rets.length < 5) return null;
  const mean = rets.reduce((s, x) => s + x, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((s, x) => s + (x - mean) ** 2, 0) / (rets.length - 1));
  const downside = Math.sqrt(rets.filter((x) => x < 0).reduce((s, x) => s + x * x, 0) / rets.length);
  const total = rets.reduce((p, x) => p * (1 + x), 1);
  const annRet = Math.pow(total, 252 / rets.length) - 1;
  const vol = sd * Math.sqrt(252);
  return {
    annualReturn: annRet,
    volatility: vol,
    sharpe: vol ? (annRet - rf) / vol : null,
    sortino: downside ? (annRet - rf) / (downside * Math.sqrt(252)) : null,
    best: Math.max(...rets), worst: Math.min(...rets),
    positiveDays: rets.filter((x) => x > 0).length / rets.length,
  };
}

export function computeRisk(dates, idx, rf) {
  if (dates.length < 10) return null;
  const all = weekdayReturns(dates, idx);
  const yearAgo = addDays(dates[dates.length - 1], -365);
  const i1 = Math.max(0, dates.findIndex((d) => d >= yearAgo));
  const y1 = weekdayReturns(dates, idx, i1);
  let peak = -Infinity, mdd = 0, mddPeak = null, mddTrough = null, curPeakDate = null;
  const drawdown = [];
  for (let i = 0; i < idx.length; i++) {
    if (idx[i] > peak) { peak = idx[i]; curPeakDate = dates[i]; }
    const dd = peak > 0 ? idx[i] / peak - 1 : 0;
    drawdown.push(dd);
    if (dd < mdd) { mdd = dd; mddPeak = curPeakDate; mddTrough = dates[i]; }
  }
  const st = stats(all.map((x) => x.r), rf);
  const st1 = stats(y1.map((x) => x.r), rf);
  return { max: st, y1: st1, maxDrawdown: mdd, mddPeak, mddTrough, currentDrawdown: drawdown[drawdown.length - 1], drawdown, calmar: st && mdd ? st.annualReturn / -mdd : null };
}

function computeBeta(dates, idx, bidx) {
  const a = weekdayReturns(dates, idx), b = weekdayReturns(dates, bidx);
  const m = Math.min(a.length, b.length);
  if (m < 20) return {};
  const x = b.slice(-m).map((o) => o.r), y = a.slice(-m).map((o) => o.r);
  const mx = x.reduce((s, v) => s + v, 0) / m, my = y.reduce((s, v) => s + v, 0) / m;
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < m; i++) { cov += (x[i] - mx) * (y[i] - my); vx += (x[i] - mx) ** 2; vy += (y[i] - my) ** 2; }
  const beta = vx ? cov / vx : null;
  const corr = vx && vy ? cov / Math.sqrt(vx * vy) : null;
  const alpha = beta != null ? (my - beta * mx) * 252 : null;
  const te = Math.sqrt(y.reduce((s, v, i) => s + (v - x[i] - (my - mx)) ** 2, 0) / (m - 1)) * Math.sqrt(252);
  return { beta, correlation: corr, alpha, trackingError: te };
}

function computeCorrelation(holdings, lookup, fx, today) {
  const syms = holdings.filter((h) => !h.manual).map((h) => h);
  if (syms.length < 2) return null;
  const start = addDays(today, -365);
  const days = [];
  for (let d = start; d <= today; d = addDays(d, 1)) {
    const wd = new Date(toDate(d)).getUTCDay();
    if (wd !== 0 && wd !== 6) days.push(d);
  }
  const rets = syms.map((h) => {
    const l = lookup(h.symbol);
    const out = [];
    let prev = null;
    for (const d of days) {
      const p = l(d);
      const v = p != null ? p * fx(h.currency, d) : null;
      out.push(prev != null && v != null && prev > 0 ? v / prev - 1 : 0);
      prev = v;
    }
    return out;
  });
  const corr = (a, b) => {
    const n = a.length;
    const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
    let c = 0, va = 0, vb = 0;
    for (let i = 0; i < n; i++) { c += (a[i] - ma) * (b[i] - mb); va += (a[i] - ma) ** 2; vb += (b[i] - mb) ** 2; }
    return va && vb ? c / Math.sqrt(va * vb) : 0;
  };
  return { symbols: syms.map((h) => h.symbol), matrix: rets.map((a) => rets.map((b) => corr(a, b))) };
}
