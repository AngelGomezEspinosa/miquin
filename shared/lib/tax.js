// Spanish tax view of the transactions: capital gains with FIFO lots (art. 37.2 LIRPF), shared by every
// portfolio because the rule applies per taxpayer, not per account.

/**
 * norm: normalized transactions from analytics.compute (sorted; buys/sells carry q, p in the asset currency).
 * fx(cur, date) -> rate to base. assets: Map symbol -> asset.
 */
export function computeTax({ norm, fx, assets }) {
  const keyOf = (sym) => assets.get(sym)?.isin || sym; // homogeneous securities: same ISIN across listings
  const lots = new Map(); // key -> [{ txId, date, qty, costBase, pid }]
  const queue = (k) => (lots.has(k) ? lots.get(k) : lots.set(k, []).get(k));
  const sales = [];
  const warnings = [];

  for (const t of norm) {
    if ((t.type !== 'buy' && t.type !== 'sell') || !t.symbol || !(t.q > 0)) continue;
    const r = t.fx_rate || fx(t.currency, t.date);
    const k = keyOf(t.symbol);
    if (t.type === 'buy') {
      queue(k).push({ txId: t.id, date: t.date, qty: t.q, costBase: (t.q * t.p + t.fees + t.taxes) * r, pid: t.portfolio_id });
      continue;
    }
    const q = queue(k);
    let left = t.q, costBase = 0;
    const used = [];
    while (left > 1e-9 && q.length) {
      const lot = q[0];
      const take = Math.min(left, lot.qty);
      const f = take / lot.qty;
      const c = lot.costBase * f;
      used.push({ date: lot.date, qty: take, costBase: c });
      costBase += c;
      lot.qty -= take; lot.costBase -= c; left -= take;
      if (lot.qty <= 1e-9) q.shift();
    }
    if (left > 1e-6) warnings.push(`Venta de ${t.symbol} el ${t.date}: se venden ${round(t.q)} títulos pero solo constan ${round(t.q - left)} comprados (el resto se toma con coste 0)`);
    const transmissionBase = t.q * t.p * r;
    const feesBase = (t.fees + t.taxes) * r;
    const proceedsBase = transmissionBase - feesBase;
    sales.push({
      id: t.id, date: t.date, symbol: t.symbol, key: k, portfolioId: t.portfolio_id, type: assets.get(t.symbol)?.type || 'OTHER',
      quantity: t.q, price: t.p, transmissionBase, feesBase, proceedsBase, costBase, gainBase: proceedsBase - costBase,
      lots: used, uncovered: left > 1e-6 ? left : 0,
    });
  }

  const years = {};
  const yr = (y) => (years[y] ||= { year: y, gains: 0, losses: 0, sales: 0, transmission: 0, acquisition: 0 });
  for (const s of sales) {
    const y = yr(s.date.slice(0, 4));
    y.sales++;
    y.transmission += s.proceedsBase;
    y.acquisition += s.costBase;
    if (s.gainBase >= 0) y.gains += s.gainBase; else y.losses += s.gainBase;
  }

  const open = [];
  for (const [key, q] of lots) for (const l of q) if (l.qty > 1e-9) open.push({ key, ...l });

  return {
    method: 'FIFO',
    sales: sales.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id)),
    years: Object.values(years).sort((a, b) => (a.year < b.year ? 1 : -1)),
    openLots: open,
    warnings,
  };
}

const round = (v) => Math.round(v * 1e6) / 1e6;
