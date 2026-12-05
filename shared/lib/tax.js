// Spanish tax view of the transactions: capital gains with FIFO lots (art. 37.2 LIRPF), shared by every
// portfolio because the rule applies per taxpayer, not per account.
//
// Two-month rule (art. 33.5.f/g LIRPF): a loss is not computable when homogeneous securities were bought
// within two months before or after the sale (one year for unlisted ones such as mutual funds). The blocked
// loss moves to the repurchased shares and is computed when those are sold.
//
// Fund transfers (traspasos, art. 94 LIRPF): moving money between mutual funds does not realize the gain.
// The lots leaving the source fund (with their purchase dates and costs) become the lots of the destination.

/** Window of the anti-wash rule by asset type, in months; null when it does not apply (crypto, other assets). */
export const washMonths = (type) => (type === 'FUND' ? 12 : ['STOCK', 'ETF', 'BOND'].includes(type) ? 2 : null);

export function addMonths(d, n) {
  const y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + n, day = +d.slice(8, 10);
  const ny = y + Math.floor(m / 12), nm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

/**
 * norm: normalized transactions from analytics.compute (sorted; buys/sells carry q, p in the asset currency).
 * fx(cur, date) -> rate to base. assets: Map symbol -> asset.
 */
export function computeTax({ norm, fx, assets }) {
  const keyOf = (sym) => assets.get(sym)?.isin || sym; // homogeneous securities: same ISIN across listings
  const typeOf = (sym) => assets.get(sym)?.type || 'OTHER';
  const lots = new Map(); // key -> [{ txId, date, qty, costBase, deferredBase, pid }]
  const queue = (k) => (lots.has(k) ? lots.get(k) : lots.set(k, []).get(k));
  const sales = [];
  const warnings = [];

  // Every buy, so a loss can look at repurchases made after it. washLeft: shares not yet used to block a loss.
  const buys = new Map();
  for (const t of norm) if (t.type === 'buy' && t.symbol && t.q > 0) {
    const k = keyOf(t.symbol);
    if (!buys.has(k)) buys.set(k, []);
    buys.get(k).push({ id: t.id, date: t.date, washLeft: t.q });
  }
  const buyById = new Map([...buys.values()].flat().map((b) => [b.id, b]));
  const pendingDeferred = new Map(); // buy id -> loss to attach when that lot is created
  // Lots that left a fund in a transfer and wait for the destination purchase, oldest first.
  const pool = []; // { date, costBase, deferredBase, value, out }
  const transfers = []; // one per outgoing transfer

  for (const t of norm) {
    if ((t.type !== 'buy' && t.type !== 'sell') || !t.symbol || !(t.q > 0)) continue;
    const r = t.fx_rate || fx(t.currency, t.date);
    const k = keyOf(t.symbol);
    if (t.type === 'buy') {
      const totalBase = (t.q * t.p + t.fees + t.taxes) * r;
      if (t.transfer === 'in') { receiveTransfer(t, k, totalBase, queue(k), pool, warnings); continue; }
      queue(k).push({ txId: t.id, date: t.date, qty: t.q, costBase: totalBase, deferredBase: pendingDeferred.get(t.id) || 0, pid: t.portfolio_id });
      continue;
    }
    const q = queue(k);
    let left = t.q, costBase = 0, deferredApplied = 0;
    const used = [];
    while (left > 1e-9 && q.length) {
      const lot = q[0];
      const take = Math.min(left, lot.qty);
      const f = take / lot.qty;
      const c = lot.costBase * f, dfr = lot.deferredBase * f;
      used.push({ date: lot.date, qty: take, costBase: c, deferredBase: dfr });
      costBase += c; deferredApplied += dfr;
      lot.qty -= take; lot.costBase -= c; lot.deferredBase -= dfr; left -= take;
      if (lot.qty <= 1e-9) q.shift();
    }
    if (left > 1e-6) warnings.push(`Venta de ${t.symbol} el ${t.date}: se venden ${round(t.q)} títulos pero solo constan ${round(t.q - left)} comprados (el resto se toma con coste 0)`);
    const transmissionBase = t.q * t.p * r;
    const feesBase = (t.fees + t.taxes) * r;
    const proceedsBase = transmissionBase - feesBase;
    if (t.transfer === 'out') {
      const tr = { id: t.id, date: t.date, symbol: t.symbol, portfolioId: t.portfolio_id, quantity: t.q, valueBase: proceedsBase, costBase, pendingValue: proceedsBase, to: [] };
      for (const u of used) pool.push({ date: u.date, costBase: u.costBase, deferredBase: u.deferredBase, value: proceedsBase * (u.qty / t.q), out: tr });
      transfers.push(tr);
      if (typeOf(t.symbol) !== 'FUND') warnings.push(`Traspaso de ${t.symbol} el ${t.date}: solo los fondos de inversión (no ETFs ni acciones) pueden traspasarse sin tributar`);
      continue;
    }
    // Losses deferred by earlier sales are computed now, with these shares.
    const rawGain = proceedsBase - costBase - deferredApplied;
    const sale = {
      id: t.id, date: t.date, symbol: t.symbol, key: k, portfolioId: t.portfolio_id, type: typeOf(t.symbol),
      quantity: t.q, price: t.p, transmissionBase, feesBase, proceedsBase, costBase, deferredApplied,
      rawGainBase: rawGain, gainBase: rawGain, lots: used, uncovered: left > 1e-6 ? left : 0, wash: null,
    };
    const months = washMonths(sale.type);
    if (rawGain < -1e-9 && months) sale.wash = applyWash(sale, months, q, buys.get(k) || [], buyById, pendingDeferred);
    sales.push(sale);
  }

  const years = {};
  const yr = (y) => (years[y] ||= { year: y, gains: 0, losses: 0, blocked: 0, sales: 0, transmission: 0, acquisition: 0 });
  for (const s of sales) {
    const y = yr(s.date.slice(0, 4));
    y.sales++;
    y.transmission += s.proceedsBase;
    y.acquisition += s.costBase;
    if (s.gainBase >= 0) y.gains += s.gainBase; else y.losses += s.gainBase;
    if (s.wash) y.blocked += s.wash.blockedBase;
  }

  const open = [];
  for (const [key, q] of lots) for (const l of q) if (l.qty > 1e-9) open.push({ key, ...l });
  for (const tr of transfers) if (tr.pendingValue > 0.01) warnings.push(`Traspaso saliente de ${tr.symbol} el ${tr.date} sin traspaso entrante que lo reciba (marca la compra del fondo de destino como traspaso)`);

  return {
    method: 'FIFO',
    sales: sales.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id)),
    years: Object.values(years).sort((a, b) => (a.year < b.year ? 1 : -1)),
    openLots: open,
    pendingBlocked: open.reduce((s, l) => s + l.deferredBase, 0),
    transfers: transfers.sort((a, b) => (a.date < b.date ? 1 : -1)),
    warnings,
  };
}

/** Destination purchase of a transfer: takes lots from the pool up to its value, keeping their dates and costs. */
function receiveTransfer(t, key, totalBase, queue, pool, warnings) {
  let need = totalBase;
  const add = (date, value, costBase, deferredBase, from) => {
    queue.push({ txId: t.id, date, qty: t.q * (value / totalBase), costBase, deferredBase, pid: t.portfolio_id, transferredFrom: from });
  };
  while (need > 1e-6 && pool.length) {
    const piece = pool[0];
    const use = Math.min(need, piece.value);
    const f = use / piece.value;
    add(piece.date, use, piece.costBase * f, piece.deferredBase * f, piece.out.symbol);
    const link = piece.out.to.find((x) => x.id === t.id);
    if (link) link.valueBase += use; else piece.out.to.push({ id: t.id, date: t.date, symbol: t.symbol, valueBase: use });
    piece.out.pendingValue -= use;
    piece.value -= use; piece.costBase -= piece.costBase * f; piece.deferredBase -= piece.deferredBase * f;
    need -= use;
    if (piece.value <= 1e-6) pool.shift();
  }
  // Any amount above what was transferred is new money, bought on this date.
  if (need > 1e-6) {
    if (need > totalBase - 1e-6) warnings.push(`Traspaso entrante a ${t.symbol} el ${t.date} sin traspaso saliente previo: se trata como una compra normal`);
    add(t.date, need, need, 0, null);
  }
}

/** Blocks the part of a loss covered by repurchases inside the window; returns what was blocked. */
function applyWash(sale, months, queue, keyBuys, buyById, pendingDeferred) {
  const lo = addMonths(sale.date, -months), hi = addMonths(sale.date, months);
  const cands = [];
  // Bought before (or the same day) and still held after this sale.
  for (const lot of queue) {
    if (lot.date < lo || lot.date > sale.date) continue;
    const b = buyById.get(lot.txId);
    const avail = Math.min(lot.qty, b?.washLeft ?? 0);
    if (avail > 1e-9) cands.push({ buy: b, lot, avail });
  }
  // Bought after the sale.
  for (const b of keyBuys) if (b.date > sale.date && b.date <= hi && b.washLeft > 1e-9) cands.push({ buy: b, lot: null, avail: b.washLeft });
  let need = sale.quantity, blockedQty = 0;
  const by = [];
  for (const c of cands) {
    if (need <= 1e-9) break;
    const n = Math.min(need, c.avail);
    c.buy.washLeft -= n; need -= n; blockedQty += n;
    by.push({ ...c, n });
  }
  if (!blockedQty) return null;
  const blockedBase = -sale.rawGainBase * (blockedQty / sale.quantity);
  for (const c of by) {
    const amt = blockedBase * (c.n / blockedQty);
    if (c.lot) c.lot.deferredBase += amt;
    else pendingDeferred.set(c.buy.id, (pendingDeferred.get(c.buy.id) || 0) + amt);
  }
  sale.gainBase = sale.rawGainBase + blockedBase;
  return { blockedBase, blockedQty, by: by.map((c) => ({ date: c.buy.date, qty: c.n })), until: hi };
}

const round = (v) => Math.round(v * 1e6) / 1e6;
