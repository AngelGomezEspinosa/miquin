// Broker import logic shared by the PC server and the mobile app: sessions, ISIN lookup and the parsers.
import { search } from './market.js';

// ---------------- sessions ----------------
const sessions = new Map();
function newSession(provider) {
  const id = crypto.randomUUID();
  const s = { id, provider, status: 'starting', message: 'Iniciando…', progress: null, rows: null, info: {}, error: null, created: Date.now() };
  sessions.set(id, s);
  // Forget finished sessions after an hour.
  for (const [k, v] of sessions) if (Date.now() - v.created > 3600e3) { v.cleanup?.(); sessions.delete(k); }
  return s;
}
export function getSession(id) {
  const s = sessions.get(id);
  if (!s) return null;
  const { proc, browser, cleanup, captures, authHeaders, page, ...pub } = s;
  return pub;
}
export function cancelSession(id) {
  const s = sessions.get(id);
  if (!s) return;
  s.cleanup?.();
  s.status = 'cancelled';
}
const fail = (s, message) => { s.status = 'error'; s.error = message; s.message = message; s.cleanup?.(); };
export { sessions, newSession, fail, resolveSymbols, walk };

const isinCache = new Map();
/** ISIN -> Yahoo symbol. Prefers listings that trade in `currency`. */
export async function resolveIsin(isin, currency = 'EUR') {
  if (!isin) return null;
  const key = `${isin}|${currency}`;
  if (isinCache.has(key)) return isinCache.get(key);
  // Trade Republic uses pseudo-ISINs for crypto, e.g. XF000BTC0017.
  const crypto = isin.match(/^XF000([A-Z]{2,5})\d+$/);
  if (crypto) { const s = { symbol: `${crypto[1]}-${currency}`, name: crypto[1], type: 'CRYPTO' }; isinCache.set(key, s); return s; }
  let res = [];
  try { res = await search(isin); } catch { /* offline */ }
  const SUFFIX = { EUR: ['.DE', '.F', '.AS', '.PA', '.MI', '.MC', '.BR', '.LS', '.VI', '.HE', '.IR'], GBP: ['.L'], USD: [''] };
  const suf = SUFFIX[currency] || [];
  const hit = res.find((x) => suf.some((sx) => (sx ? x.symbol.endsWith(sx) : !x.symbol.includes('.')))) || res[0];
  const out = hit ? { symbol: hit.symbol, name: hit.name, type: hit.type } : null;
  isinCache.set(key, out);
  return out;
}

// ---------------- Trade Republic ----------------
const TR_SKIP = { SPLIT: 'Split (se ajusta automáticamente)', SWAP: 'Canje de valores', SPINOFF: 'Escisión (spin-off)', TRANSFER_OUT: 'Traspaso saliente' };
export async function mapTradeRepublic(raw) {
  const rows = [];
  for (const r of raw) {
    const v = Math.abs(Number(r.value) || 0), fees = Math.abs(Number(r.fees) || 0), taxes = Math.abs(Number(r.taxes) || 0), sh = Math.abs(Number(r.shares) || 0);
    const row = { line: rows.length + 1, ext_id: r.id, date: String(r.date).slice(0, 10), type: null, isin: r.isin || null, symbol: null, name: r.title || r.note || null,
      quantity: null, price: null, amount: null, fees: 0, taxes: 0, currency: 'EUR', note: r.note || r.title || null, error: null, source: r.type };
    switch (r.type) {
      case 'BUY': Object.assign(row, { type: 'buy', quantity: sh, price: sh ? (v - fees - taxes) / sh : null, fees, taxes }); break;
      case 'SELL': Object.assign(row, { type: 'sell', quantity: sh, price: sh ? (v + fees + taxes) / sh : null, fees, taxes }); break;
      case 'DIVIDEND': Object.assign(row, { type: r.isin ? 'dividend' : 'interest', amount: v + taxes, taxes }); break;
      case 'INTEREST': Object.assign(row, { type: 'interest', amount: v + taxes, taxes }); break;
      case 'DEPOSIT': case 'TRANSFER_IN_CASH': Object.assign(row, { type: 'deposit', amount: v }); break;
      case 'REMOVAL': Object.assign(row, { type: 'withdrawal', amount: v }); break;
      case 'TAXES': Object.assign(row, { type: 'tax', amount: v }); break;
      case 'TAX_REFUND': Object.assign(row, { type: 'tax', amount: -v, note: 'Devolución de impuestos' }); break;
      case 'FEES': case 'INTEREST_CHARGE': Object.assign(row, { type: 'fee', amount: v }); break;
      case 'FEES_REFUND': Object.assign(row, { type: 'fee', amount: -v, note: 'Devolución de comisiones' }); break;
      case 'TRANSFER_IN': Object.assign(row, { type: 'buy', quantity: sh, price: null, needsPrice: true, note: 'Traspaso entrante (valorado a precio de mercado)' }); break;
      default: row.skip = true; row.error = TR_SKIP[r.type] || `Tipo no soportado: ${r.type || 'desconocido'}`;
    }
    if ((row.type === 'buy' || row.type === 'sell') && !(row.quantity > 0)) row.error = 'Sin número de títulos';
    rows.push(row);
  }
  await resolveSymbols(rows, 'EUR');
  return rows;
}

/** Resolves ISINs to Yahoo symbols; unresolvable assets are imported as manual assets. */
async function resolveSymbols(rows, currency) {
  const isins = [...new Set(rows.filter((r) => r.isin && !r.symbol && !r.skip).map((r) => r.isin))];
  for (const isin of isins) {
    const hit = await resolveIsin(isin, currency);
    for (const r of rows.filter((x) => x.isin === isin)) {
      if (hit) { r.symbol = hit.symbol; r.assetName = hit.name; }
      else if (['buy', 'sell', 'dividend'].includes(r.type)) { r.createManual = true; r.warning = 'Sin cotización pública: se creará como activo manual'; }
    }
  }
}

// ---------------- MyInvestor ----------------
function walk(nodes, fn, depth = 0) {
  if (depth > 12) return;
  for (const n of nodes) {
    if (Array.isArray(n)) walk(n, fn, depth + 1);
    else if (n && typeof n === 'object') { fn(n); walk(Object.values(n), fn, depth + 1); }
  }
}
const norm = (k) => k.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
const pick = (o, tests) => { for (const [k, v] of Object.entries(o)) if (v != null && v !== '' && tests.some((t) => t(norm(k)))) return v; return null; };
const toNum = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return null;
  let s = v.replace(/[^\d,.\-]/g, '');
  if (s.includes(',') && s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const toDate = (v) => {
  if (v == null) return null;
  if (typeof v === 'number') return new Date(v > 1e11 ? v : v * 1000).toISOString().slice(0, 10);
  const s = String(v);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
};

const MI_SELL = /reimbursement|refund|redemption|sell|sale|reembolso|venta|rescate|salida|vender/i;
const MI_DEAD = /cancel|anul|reject|rechaz|devuel|pend|progress|error|expired|retries|paused/i;
const miCur = (c) => (typeof c === 'string' && /^[A-Z]{3}$/.test(c) ? c : 'EUR');

/** Parser for MyInvestor JSON: finds fund/stock orders and current positions. */
export function parseMyInvestor(captures) {
  const orders = new Map(), positions = new Map(), listed = new Map(), detailed = new Set();
  const add = (ref, n, f) => {
    const row = { ext_id: `mi:${ref}${n ? ':' + n : ''}`, symbol: null, amount: null, fees: 0, taxes: 0, error: null, ...f, name: f.name || f.isin, note: f.source || null };
    if (!(row.quantity > 0)) row.error = 'La orden no indica participaciones (¿aún no liquidada?)';
    else if (!(row.price > 0)) row.error = 'Sin precio ni importe';
    orders.set(row.ext_id, row);
  };
  walk(captures.map((c) => c.body), (o) => {
    // --- current web API (api.myinvestor.es) ---
    if (o.investmentName && ISIN_RE.test(o.isin || '') && toNum(o.shares) > 0) {
      positions.set(o.isin, { isin: o.isin, name: o.investmentName, quantity: toNum(o.shares), invested: toNum(o.initialInvestment) || toNum(o.addedValueInvestmentAmount), value: toNum(o.marketValue), currency: 'EUR' });
      return;
    }
    if (o.orderReference && Array.isArray(o.relatedOperations) && ISIN_RE.test(o.isin || '')) {
      // Fund order detail: one row per executed operation (periodic orders have several).
      detailed.add(String(o.orderReference));
      const cur = miCur(o.currency), type = MI_SELL.test(o.operationType || '') ? 'sell' : 'buy';
      let n = 0;
      for (const op of o.relatedOperations) {
        const qty = Math.abs(toNum(op?.executedShares) || 0);
        const date = toDate(op?.executionDate) || toDate(o.orderDate);
        if (!qty || !date) continue;
        const vl = toNum(op.liquidationValue), eur = Math.abs(toNum(op.netAmountEUR) || 0);
        const inEur = cur !== 'EUR' && eur > 0;
        add(o.orderReference, n++, { date, type, isin: o.isin, name: o.fundName, quantity: qty, currency: inEur ? 'EUR' : cur,
          price: inEur ? eur / qty : vl > 0 ? vl : eur / qty, source: o.operationType || 'orden' });
      }
      return;
    }
    if (o.reference && o.orderDate && 'operationType' in o && ISIN_RE.test(o.isin || '')) { listed.set(String(o.reference), o); return; }
    if (o.orderReference && ISIN_RE.test(o.instrumentIsin || '')) {
      // Stock/ETF order detail.
      if (MI_DEAD.test(o.orderStatus || '')) return;
      const qty = Math.abs(toNum(o.executedShares) || 0), date = toDate(Array.isArray(o.executionDate) ? o.executionDate.at(-1) : o.executionDate) || toDate(o.orderDate);
      if (!qty || !date) return;
      const cur = miCur(o.currency), icur = miCur(o.instrumentCurrency || o.currency);
      const fees = Math.abs(toNum(o.tradeCommissions) || 0) + Math.abs(toNum(o.otherCommissions) || 0);
      const kind = o.orderOperationTypeEnum || o.orderOperationType || o.operationType || '';
      const price = toNum(o.priceCurrency) || Math.abs(toNum(o.grossAmountCurrency) || 0) / qty;
      const net = Math.abs(toNum(o.netAmountAccountCurrency) || 0);
      // Foreign listings: use what actually left the account, with the commissions already inside.
      add(o.orderReference, 0, icur === cur || !net
        ? { date, type: MI_SELL.test(kind) ? 'sell' : 'buy', isin: o.instrumentIsin, name: o.instrumentName, quantity: qty, price, fees, currency: icur, source: kind || 'orden' }
        : { date, type: MI_SELL.test(kind) ? 'sell' : 'buy', isin: o.instrumentIsin, name: o.instrumentName, quantity: qty, price: net / qty, currency: cur, source: kind || 'orden' });
      return;
    }
    // --- generic fallback for unknown shapes ---
    const isin = pick(o, [(k) => k === 'isin' || k === 'codisin' || k === 'codigoisin' || k.endsWith('isin')]);
    if (typeof isin !== 'string' || !ISIN_RE.test(isin)) return;
    const name = pick(o, [(k) => /^nombre(fondo|inversion|producto|valor|activo)?$/.test(k), (k) => k.includes('nombre') && !k.includes('gestora') && !k.includes('cuenta')]);
    const units = toNum(pick(o, [(k) => k === 'participaciones' || k === 'titulos' || k === 'numparticipaciones' || k === 'numeroparticipaciones' || k === 'numtitulos' || k === 'cantidad' || k === 'acciones']));
    const date = toDate(pick(o, [(k) => k === 'fechaorden' || k === 'fechaejecucion' || k === 'fechaoperacion' || k === 'fechavalor' || k === 'fechaliquidacion', (k) => k.startsWith('fecha') && !k.includes('actualizacion') && !k.includes('posicion')]));
    const status = String(pick(o, [(k) => k === 'estado' || k === 'codigoestado' || k.startsWith('estado')]) ?? '');
    const kind = String(pick(o, [(k) => k === 'nombretipooperacion' || k === 'tipooperacion' || k === 'tipoorden' || k === 'sentido' || k === 'operacion']) ?? '');
    const cash = toNum(pick(o, [(k) => k === 'efectivo' || k === 'importeefectivo' || k === 'importeneto' || k === 'importe' || k === 'importeorden' || k === 'importeestimado' || k === 'importebruto']));
    const price = toNum(pick(o, [(k) => k === 'precio' || k === 'valorliquidativo' || k === 'precioejecucion' || k === 'cambio']));
    if (date && (kind || status || o.referencia || o.referenciaOrden)) {
      // Order
      const st = norm(status);
      if (/cancel|anul|rechaz|devuel|pendiente|error/.test(st)) return;
      const k = norm(kind);
      const sell = /reembolso|venta|rescate|salida|vender/.test(k);
      const qty = units != null ? Math.abs(units) : null;
      const amount = cash != null ? Math.abs(cash) : null;
      const unit = price ?? (qty && amount ? amount / qty : null);
      const ref = o.referencia || o.referenciaOrden || o.id || `${date}|${isin}|${qty}|${amount}`;
      const row = { ext_id: `mi:${ref}`, date, type: sell ? 'sell' : 'buy', isin, symbol: null, name: name || isin, quantity: qty, price: unit, amount: null, fees: 0, taxes: 0,
        currency: o.divisa && /^[A-Z]{3}$/.test(o.divisa) ? o.divisa : 'EUR', note: kind || null, error: null, source: kind || 'orden' };
      if (!(qty > 0)) row.error = 'La orden no indica participaciones (¿aún no liquidada?)';
      else if (!(unit > 0)) row.error = 'Sin precio ni importe';
      orders.set(row.ext_id, row);
    } else if (units != null && units > 0) {
      // Position
      const invested = toNum(pick(o, [(k) => k === 'importeinicial' || k === 'totalinvertido' || k === 'importeinvertido' || k === 'costetotal' || k === 'importecompra']));
      const value = toNum(pick(o, [(k) => k === 'valormercado' || k === 'valoractual' || k === 'importeactual' || k === 'saldo']));
      positions.set(isin, { isin, name: name || isin, quantity: units, invested, value, currency: 'EUR' });
    }
  });
  // Orders seen only in the list (no detail available): use the list's own shares and cash.
  for (const [ref, o] of listed) {
    if (detailed.has(ref) || MI_DEAD.test(o.status || '')) continue;
    const qty = Math.abs(toNum(o.shares) || 0), cash = Math.abs(toNum(o.cash) || 0);
    add(ref, 0, { date: toDate(o.orderDate), type: MI_SELL.test(o.operationType || '') ? 'sell' : 'buy', isin: o.isin, quantity: qty, price: qty ? cash / qty : null, currency: miCur(o.currency), source: o.operationType || 'orden' });
  }
  for (const r of orders.values()) if (r.name === r.isin && positions.has(r.isin)) r.name = positions.get(r.isin).name;
  const list = [...orders.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).map((r, i) => ({ ...r, line: i + 1 }));
  return { orders: list, positions: [...positions.values()] };
}

/** Turns current positions into opening "buy" rows when no order history is available. */
export function positionsAsRows(positions, date) {
  return positions.map((p, i) => ({
    line: i + 1, ext_id: `mi-pos:${p.isin}:${date}`, date, type: 'buy', isin: p.isin, symbol: p.symbol || null, createManual: p.createManual, name: p.name,
    quantity: p.quantity, price: p.invested && p.quantity ? p.invested / p.quantity : p.value && p.quantity ? p.value / p.quantity : null, amount: null, fees: 0, taxes: 0,
    currency: 'EUR', note: 'Posición inicial importada de MyInvestor', error: null, source: 'posición',
  })).map((r) => ({ ...r, error: r.price > 0 ? null : 'Sin precio de compra' }));
}

export function sessionPositions(id) {
  return sessions.get(id)?.positions || [];
}
