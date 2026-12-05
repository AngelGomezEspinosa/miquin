// CSV parsing / generation with tolerant header & number detection (ES/EN/DE brokers).

export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/)[0] || '';
  const delim = [';', ',', '\t', '|'].map((d) => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

export function toCSV(rows) {
  const esc = (v) => {
    if (v == null) return '';
    const s = String(v);
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(esc).join(',')).join('\n');
}

const HEADERS = {
  date: ['date', 'fecha', 'datum', 'fecha operación', 'fecha operacion', 'trade date', 'fecha valor'],
  type: ['type', 'tipo', 'operation', 'operación', 'operacion', 'transaction type', 'typ', 'action', 'acción'],
  symbol: ['symbol', 'ticker', 'símbolo', 'simbolo', 'yahoo symbol'],
  isin: ['isin'],
  name: ['name', 'nombre', 'producto', 'product', 'asset', 'activo', 'valor nombre'],
  quantity: ['quantity', 'cantidad', 'shares', 'acciones', 'títulos', 'titulos', 'participaciones', 'units', 'stück', 'anzahl', 'número', 'numero'],
  price: ['price', 'precio', 'precio unitario', 'kurs', 'unit price', 'price per share'],
  fees: ['fees', 'fee', 'comisión', 'comision', 'comisiones', 'commission', 'gastos', 'gebühren'],
  taxes: ['taxes', 'tax', 'impuestos', 'retención', 'retencion', 'steuern', 'withholding tax'],
  amount: ['amount', 'importe', 'total', 'betrag', 'value', 'importe total'],
  currency: ['currency', 'moneda', 'divisa', 'währung'],
  portfolio: ['portfolio', 'cartera', 'depot', 'account', 'cuenta'],
  note: ['note', 'nota', 'notas', 'notes', 'comentario', 'description', 'descripción'],
  status: ['estado', 'status', 'estado de la orden'],
  transfer: ['transfer', 'traspaso'],
};

const TYPES = {
  buy: ['buy', 'compra', 'kauf', 'purchase', 'comprar', 'b', 'savings plan', 'plan de ahorro', 'sparplan', 'suscripcion', 'suscripción', 'aportacion periodica', 'traspaso entrada', 'traspaso de entrada'],
  sell: ['sell', 'venta', 'verkauf', 'vender', 's', 'sale', 'reembolso', 'traspaso salida', 'traspaso de salida', 'rescate'],
  dividend: ['dividend', 'dividendo', 'dividende', 'dividendos', 'ausschüttung', 'distribution', 'distribución'],
  deposit: ['deposit', 'depósito', 'deposito', 'ingreso', 'einzahlung', 'transfer in', 'aportación', 'aportacion'],
  withdrawal: ['withdrawal', 'retirada', 'retiro', 'auszahlung', 'transfer out', 'reintegro'],
  fee: ['fee', 'comisión', 'comision', 'gebühr', 'custody fee'],
  tax: ['tax', 'impuesto', 'steuer'],
  interest: ['interest', 'interés', 'interes', 'intereses', 'zinsen'],
  adjustment: ['adjustment', 'ajuste', 'ajuste de efectivo', 'ajuste de saldo'],
};

export function parseNumber(s) {
  if (s == null) return null;
  s = String(s).trim().replace(/[^\d,.\-+eE]/g, '');
  if (!s) return null;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc > -1 && ld > -1) {
    s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lc > -1) {
    // "1,234" with 3 decimals is ambiguous; treat comma as decimal separator unless there are several.
    s = (s.match(/,/g).length > 1) ? s.replace(/,/g, '') : s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function parseDateStr(s) {
  if (!s) return null;
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  const d = new Date(s);
  return isNaN(d) ? null : d.toISOString().slice(0, 10);
}

export function mapTransactions(rows) {
  if (rows.length < 2) return { rows: [], columns: {} };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const columns = {};
  for (const [k, syn] of Object.entries(HEADERS)) {
    const i = head.findIndex((h) => syn.includes(h));
    if (i > -1) columns[k] = i;
  }
  for (const [k, syn] of Object.entries(HEADERS)) {
    if (columns[k] != null) continue;
    const i = head.findIndex((h, j) => !Object.values(columns).includes(j) && syn.some((s) => s.length > 3 && h.includes(s)));
    if (i > -1) columns[k] = i;
  }
  const get = (r, k) => (columns[k] != null ? (r[columns[k]] ?? '').trim() : '');
  const out = rows.slice(1).map((r, idx) => {
    const rawType = get(r, 'type').toLowerCase();
    let type = Object.entries(TYPES).find(([, syn]) => syn.includes(rawType))?.[0]
      || Object.entries(TYPES).find(([, syn]) => syn.some((s) => s.length > 2 && rawType.includes(s)))?.[0] || null;
    let quantity = parseNumber(get(r, 'quantity'));
    const amount = parseNumber(get(r, 'amount'));
    if (!type && quantity != null) type = quantity < 0 ? 'sell' : 'buy';
    if (quantity != null) quantity = Math.abs(quantity);
    let price = parseNumber(get(r, 'price'));
    if (price != null) price = Math.abs(price);
    if ((type === 'buy' || type === 'sell') && !price && amount && quantity) price = Math.abs(amount) / quantity;
    const row = {
      line: idx + 2,
      date: parseDateStr(get(r, 'date')),
      type,
      symbol: get(r, 'symbol').toUpperCase() || null,
      isin: get(r, 'isin').toUpperCase() || null,
      name: get(r, 'name') || null,
      quantity,
      price,
      amount: amount != null ? (type === 'adjustment' ? amount : Math.abs(amount)) : null,
      fees: Math.abs(parseNumber(get(r, 'fees')) || 0),
      taxes: Math.abs(parseNumber(get(r, 'taxes')) || 0),
      currency: get(r, 'currency').toUpperCase() || null,
      portfolio: get(r, 'portfolio') || null,
      note: get(r, 'note') || null,
      // Fund transfers (traspasos): from the type text ("traspaso salida") or a transfer column (in/out).
      transfer: (type === 'buy' || type === 'sell') && (/traspaso/.test(rawType) || /^(in|out|entrada|salida|s[ií]|yes|true|1)$/i.test(get(r, 'transfer'))) ? (type === 'sell' ? 'out' : 'in') : null,
    };
    const errs = [];
    if (!row.date) errs.push('fecha');
    if (!row.type) errs.push('tipo');
    if ((type === 'buy' || type === 'sell') && (!row.quantity || row.price == null)) errs.push('cantidad/precio');
    if ((type === 'buy' || type === 'sell' || type === 'dividend') && !row.symbol && !row.isin) errs.push('símbolo/ISIN');
    if (['dividend', 'deposit', 'withdrawal', 'fee', 'tax', 'interest', 'adjustment'].includes(type) && row.amount == null) errs.push('importe');
    row.error = errs.length ? `Falta: ${errs.join(', ')}` : null;
    // Broker exports (e.g. MyInvestor fund orders) include cancelled or pending orders.
    const st = get(r, 'status').toLowerCase();
    if (st && /cancel|anulad|rechaz|pendiente|en curso|devuelt/.test(st)) row.error = `Orden no ejecutada (${get(r, 'status')})`;
    return row;
  });
  return { rows: out, columns, headers: rows[0] };
}
