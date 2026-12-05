// Shared state, API client, formatting, charts and UI helpers.
import { LOCALE, LANG, tr } from './i18n.js';
export { LANG, tr };

export const state = {
  settings: null,
  portfolios: [],
  selected: JSON.parse(localStorage.getItem('miquin.selected') || '[]'),
  overview: null,
  overviewKey: null,
  benchmark: localStorage.getItem('miquin.benchmark') || null,
};

// Inside the mobile app there is no server: the same API runs in-process (see android/src/backend.js).
const backend = () => window.miquinBackend;
export const isMobileApp = () => !!backend();

export async function api(path, opts = {}) {
  if (backend()) return backend().call(opts.method || 'GET', '/api' + path, opts.body);
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.body !== undefined) {
    init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    init.headers['Content-Type'] = 'application/json';
  }
  const r = await fetch('/api' + path, init);
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(data?.error || `Error ${r.status}`);
  return data;
}

export const selectedIds = () => state.selected.filter((id) => state.portfolios.some((p) => p.id === id));

export async function loadOverview({ refresh = false, force = false } = {}) {
  const ids = selectedIds();
  const bench = state.benchmark ?? state.settings.benchmark ?? '';
  const key = `${ids.join(',')}|${bench}`;
  if (!force && !refresh && state.overview && state.overviewKey === key) return state.overview;
  const q = new URLSearchParams();
  if (ids.length) q.set('p', ids.join(','));
  if (bench) q.set('benchmark', bench);
  if (refresh) q.set('refresh', '1');
  state.overview = await api('/overview?' + q);
  state.overviewKey = key;
  if (state.overview.marketErrors?.length) {
    const syms = state.overview.marketErrors.map((e) => e.symbol).filter(Boolean);
    if (syms.length) toast(`Sin datos de mercado para: ${syms.slice(0, 5).join(', ')}${syms.length > 5 ? '…' : ''}`, 'err');
  }
  return state.overview;
}
export const invalidate = () => { state.overview = null; };

// ---------- formatting ----------
const nfCache = new Map();
const nf = (opts) => {
  const k = JSON.stringify(opts);
  if (!nfCache.has(k)) nfCache.set(k, new Intl.NumberFormat(LOCALE, opts));
  return nfCache.get(k);
};
export const baseCur = () => state.settings?.baseCurrency || 'EUR';
export function money(v, cur, { sign = false, compact = false, digits } = {}) {
  cur ||= baseCur();
  if (v == null || !Number.isFinite(v)) return '<span class="dim">—</span>';
  let s;
  try {
    s = nf({ style: 'currency', currency: cur, notation: compact ? 'compact' : 'standard', maximumFractionDigits: digits ?? (compact ? 2 : Math.abs(v) < 1 && v !== 0 ? 4 : 2), minimumFractionDigits: compact ? 0 : Math.min(2, digits ?? 2) }).format(v);
  } catch {
    s = nf({ maximumFractionDigits: 2 }).format(v) + ' ' + cur;
  }
  if (sign && v > 0) s = '+' + s;
  return `<span class="money">${s}</span>`;
}
export const moneyPlain = (v, cur, o) => money(v, cur, o).replace(/<[^>]+>/g, '');
/** Big amount: large integer part, small decimals and currency. */
export function bigMoney(v, cur, { cls = '', live = false } = {}) {
  cur ||= baseCur();
  if (v == null || !Number.isFinite(v)) return '<div class="bigval">—</div>';
  const parts = nf({ style: 'currency', currency: cur, minimumFractionDigits: 2, maximumFractionDigits: 2 }).formatToParts(v);
  let int = '', dec = '', sym = '', after = false;
  for (const p of parts) {
    if (p.type === 'currency') sym = p.value;
    else if (p.type === 'decimal') { after = true; dec += p.value; }
    else if (p.type === 'fraction') dec += p.value;
    else if (p.type === 'literal') continue;
    else if (!after) int += p.value;
  }
  return `<div class="bigval money ${cls}">${live ? '<span class="live-dot"></span>' : ''}<span class="int">${int}</span><span class="dec">${dec}</span><span class="cur">${sym}</span></div>`;
}
export function pct(v, { sign = true, digits = 2 } = {}) {
  if (v == null || !Number.isFinite(v)) return '—';
  const s = nf({ style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  return sign && v > 0 ? '+' + s : s;
}
export const num = (v, d = 4) => (v == null || !Number.isFinite(v) ? '—' : nf({ maximumFractionDigits: d }).format(v));
export const cls = (v) => (v > 1e-9 ? 'pos' : v < -1e-9 ? 'neg' : '');
export const colored = (v, html) => `<span class="${cls(v)}">${html}</span>`;
export const ic = (name, c = '') => `<svg class="ic ${c}"><use href="/vendor/icons.svg#${name}"/></svg>`;
/** "↗ 1,04 % (+566,86 €)" in mono, colored. */
export function chg(p, abs, { cur, onlyPct = false } = {}) {
  if (p == null || !Number.isFinite(p)) return '<span class="chg dim">—</span>';
  const arrow = p > 1e-9 ? 'arrow-up-right' : p < -1e-9 ? 'arrow-down-right' : null;
  const pctTxt = nf({ style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(p));
  return `<span class="chg ${cls(p)}">${arrow ? ic(arrow) : ''}${pctTxt}${!onlyPct && abs != null ? `&nbsp;(${money(abs, cur, { sign: true })})` : ''}</span>`;
}
export const fdate = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '—');
export const fdateLong = (s) => (s ? new Date(s + 'T12:00:00').toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export const TYPE_LABEL = {
  STOCK: 'Acción', ETF: 'ETF', FUND: 'Fondo', CRYPTO: 'Cripto', BOND: 'Bono', CASH: 'Efectivo', REAL_ESTATE: 'Inmobiliario',
  COMMODITY: 'Materias primas', OTHER: 'Otro', INDEX: 'Índice', CURRENCY: 'Divisa', P2P: 'Crowdlending', PRIVATE: 'Capital privado',
  PENSION: 'Plan de pensiones', VEHICLE: 'Vehículo', COLLECTIBLE: 'Coleccionable',
};
export const TYPE_PLURAL = {
  STOCK: 'Acciones', ETF: 'ETFs', FUND: 'Fondos', CRYPTO: 'Criptomonedas', BOND: 'Bonos', CASH: 'Efectivo', REAL_ESTATE: 'Inmobiliario',
  COMMODITY: 'Materias primas', OTHER: 'Otros', P2P: 'Crowdlending', PRIVATE: 'Capital privado', PENSION: 'Planes de pensiones', VEHICLE: 'Vehículos', COLLECTIBLE: 'Coleccionables',
};
export const ASSET_TYPES = ['STOCK', 'ETF', 'FUND', 'CRYPTO', 'BOND', 'REAL_ESTATE', 'COMMODITY', 'CASH', 'P2P', 'PRIVATE', 'PENSION', 'VEHICLE', 'COLLECTIBLE', 'OTHER'];
export const SECTOR_LABEL = {
  Technology: 'Tecnología', 'Financial Services': 'Servicios financieros', Healthcare: 'Salud', 'Consumer Cyclical': 'Consumo cíclico',
  'Consumer Defensive': 'Consumo defensivo', 'Communication Services': 'Comunicaciones', Industrials: 'Industria', Energy: 'Energía',
  Utilities: 'Servicios públicos', 'Real Estate': 'Inmobiliario', 'Basic Materials': 'Materiales básicos', Bonds: 'Bonos', Other: 'Otros',
  Cash: 'Efectivo', Crypto: 'Cripto',
};
export const TX_LABEL = { buy: 'Compra', sell: 'Venta', dividend: 'Dividendo', deposit: 'Depósito', withdrawal: 'Retirada', fee: 'Comisión', tax: 'Impuesto', interest: 'Interés', adjustment: 'Ajuste de efectivo' };
export const label = (dim, k) => (dim === 'type' ? TYPE_PLURAL[k] || TYPE_LABEL[k] || k : dim === 'sector' ? SECTOR_LABEL[k] || k : k);

// Blues & teals
export const PALETTE = ['#2541d8', '#4f72f0', '#5fc6b4', '#8aa4ff', '#1a2c9c', '#3aa3c2', '#9ee0cf', '#6b5cf0', '#c3d0ff', '#2d7f9c', '#f5b142', '#e86bd0', '#8fd14f', '#f2463d', '#94a3b8'];
export const colorFor = (i) => PALETTE[i % PALETTE.length];
export function hashColor(s) {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(h) % 360} 35% 32%)`;
}
export const displaySymbol = (s) => (s?.startsWith('M:') ? 'Manual' : s);
export function logo(symbol, name, size = '') {
  const t = (symbol?.startsWith('M:') ? name : symbol || name || '?').replace(/^M:/, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase();
  const img = !symbol || symbol.startsWith('M:') ? '' : backend() ? `<img data-logo="${esc(symbol)}" alt="" hidden>`
    : `<img src="/api/logo/${encodeURIComponent(symbol)}" alt="" loading="lazy" onerror="this.remove()">`;
  return `<span class="logo ${size}" style="background:${hashColor(symbol || name)}">${esc(t)}${img}</span>`;
}
export const avatar = (symbol, name) => logo(symbol, name);
if (backend()) {
  // No server to serve /api/logo or file downloads: logos are filled in as they appear, downloads go through the app.
  const fill = (img) => backend().logoUrl(img.dataset.logo).then((url) => { if (url) { img.src = url; img.hidden = false; } else img.remove(); });
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) (n.matches('img[data-logo]') ? [n] : n.querySelectorAll('img[data-logo]')).forEach(fill);
  }).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[download][href^="/api/"]');
    if (!a) return;
    e.preventDefault();
    backend().call('GET', a.getAttribute('href')).then((out) => download(out.file, out.__raw, out.type)).catch((err) => toast(err.message, 'err'));
  });
}
export const assetCell = (symbol, name, sub, size = '') => `<div class="asset-cell">${logo(symbol, name, size)}<div style="min-width:0"><div class="n">${esc(name || symbol)}</div><div class="s">${sub ?? esc(displaySymbol(symbol))}</div></div></div>`;

// ---------- charts ----------
const charts = new Set();
export function destroyCharts() { for (const c of charts) { try { c.destroy(); } catch {} } charts.clear(); }
export const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
export function chartTheme() {
  Chart.defaults.color = cssVar('--muted');
  Chart.defaults.borderColor = cssVar('--border');
  Chart.defaults.font.family = 'Inter, "Helvetica Neue", Arial, sans-serif';
  Chart.defaults.font.size = 11.5;
  const tt = Chart.defaults.plugins.tooltip;
  tt.backgroundColor = cssVar('--card2'); tt.borderColor = cssVar('--border2'); tt.borderWidth = 1;
  tt.titleColor = cssVar('--text'); tt.bodyColor = cssVar('--text'); tt.padding = 10; tt.cornerRadius = 4;
  tt.titleFont = { weight: '600' }; tt.bodyFont = { family: '"DM Mono", monospace' };
  Chart.defaults.animation = false;
}
export function makeChart(canvas, config) {
  // Charts draw on a canvas, outside the page text that is translated automatically.
  if (LANG !== 'es') {
    const d = config.data || {};
    if (Array.isArray(d.labels)) d.labels = d.labels.map((l) => (typeof l === 'string' ? tr(l) : l));
    for (const ds of d.datasets || []) if (typeof ds.label === 'string') ds.label = tr(ds.label);
  }
  const c = new Chart(canvas, config);
  charts.add(c);
  return c;
}
export function downsample(dates, arrays, max = 500) {
  const n = dates.length;
  if (n <= max) return { dates, arrays };
  const step = n / max;
  const idx = [];
  for (let i = 0; i < max; i++) idx.push(Math.floor(i * step));
  if (idx[idx.length - 1] !== n - 1) idx.push(n - 1);
  return { dates: idx.map((i) => dates[i]), arrays: arrays.map((a) => idx.map((i) => a[i])) };
}
export const fmtLabel = (l) => (l?.length === 10 ? fdate(l) : l?.length === 16 ? l.slice(11) : l);

// Draws the dotted baseline, a crosshair and the "Live" marker.
const gqPlugin = {
  id: 'gq',
  afterDatasetsDraw(chart, args, opts) {
    const { ctx, chartArea: a, scales } = chart;
    ctx.save();
    if (opts.baseline != null && Number.isFinite(opts.baseline)) {
      const y = scales.y.getPixelForValue(opts.baseline);
      if (y >= a.top && y <= a.bottom) {
        ctx.setLineDash([2, 4]); ctx.strokeStyle = cssVar('--dim'); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(a.left, y); ctx.lineTo(a.right, y); ctx.stroke(); ctx.setLineDash([]);
      }
    }
    const meta = chart.getDatasetMeta(0);
    const act = chart.tooltip?.getActiveElements?.() || [];
    if (act.length) {
      const x = act[0].element.x;
      ctx.strokeStyle = cssVar('--border2'); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, a.top); ctx.lineTo(x, a.bottom); ctx.stroke();
    } else if (opts.live && meta.data.length) {
      const pt = meta.data[meta.data.length - 1];
      ctx.strokeStyle = cssVar('--border2'); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pt.x, a.top + 14); ctx.lineTo(pt.x, a.bottom); ctx.stroke();
      ctx.fillStyle = cssVar('--muted'); ctx.font = '11px Inter, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(opts.liveLabel || 'Live', Math.min(pt.x, a.right - 14), a.top + 4);
      ctx.fillStyle = meta.dataset.options.borderColor;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  },
};
/** Minimal performance line. onHover(index|null) lets the page update its headline. */
export function gqLine(canvas, { labels, values, compare, compareLabel, baseline, live = true, yFmt = (v) => moneyPlain(v), color, onHover, axis = false }) {
  const up = values.length ? values[values.length - 1] >= (baseline ?? values[0]) : true;
  const col = color || (up ? cssVar('--green') : cssVar('--red'));
  const datasets = [{ label: 'Cartera', data: values, borderColor: col, borderWidth: 1.6, pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: col, tension: 0.1, fill: false }];
  if (compare) datasets.push({ label: compareLabel || 'Benchmark', data: compare, borderColor: cssVar('--accent-soft'), borderWidth: 1.3, pointRadius: 0, pointHoverRadius: 3, tension: 0.1, fill: false });
  const c = makeChart(canvas, {
    type: 'line',
    data: { labels, datasets },
    plugins: [gqPlugin],
    options: {
      responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 18, right: 6 } },
      onHover: (e, els) => onHover?.(els.length ? els[0].index : null),
      plugins: {
        gq: { baseline, live },
        legend: { display: false },
        tooltip: { enabled: !onHover || !!compare, displayColors: !!compare, callbacks: { title: (it) => fmtLabel(it[0].label), label: (it) => ` ${it.dataset.label}: ${yFmt(it.raw)}` } },
      },
      scales: {
        x: { display: axis, grid: { display: false }, ticks: { maxTicksLimit: 6, maxRotation: 0, callback(v) { return fmtLabel(this.getLabelForValue(v)); } } },
        y: { display: axis, position: 'right', grid: { display: false }, border: { display: false }, ticks: { maxTicksLimit: 5, callback: (v) => yFmt(v) } },
      },
    },
  });
  canvas.addEventListener('mouseleave', () => onHover?.(null));
  return c;
}
export function lineChart(canvas, { labels, datasets, yFmt = (v) => moneyPlain(v), tooltipFmt, stacked = false, legend = false }) {
  return makeChart(canvas, {
    type: 'line',
    data: { labels, datasets: datasets.map((d, i) => ({
      borderColor: d.color || colorFor(i), backgroundColor: d.fill ? gradient(canvas, d.color || colorFor(i)) : 'transparent',
      borderWidth: d.width || 1.8, pointRadius: 0, pointHoverRadius: 4, tension: 0.1, fill: d.fill ? (d.fillTarget || 'origin') : false,
      borderDash: d.dash || [], ...d,
    })) },
    options: {
      responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: legend, labels: { boxWidth: 8, boxHeight: 8, usePointStyle: true, color: cssVar('--text') } },
        tooltip: { callbacks: { title: (it) => fmtLabel(it[0].label), label: (it) => ` ${it.dataset.label}: ${(tooltipFmt || yFmt)(it.raw)}` } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 7, maxRotation: 0, callback(v) { const l = this.getLabelForValue(v); return l?.length === 10 ? fdate(l).slice(3) : l; } } },
        y: { stacked, position: 'right', grid: { color: cssVar('--border') }, border: { display: false }, ticks: { maxTicksLimit: 6, callback: (v) => yFmt(v) } },
      },
    },
  });
}
function gradient(canvas, color) {
  const ctx = canvas.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, canvas.parentElement?.clientHeight || 300);
  const rgb = toRgb(color);
  g.addColorStop(0, `rgba(${rgb},0.22)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  return g;
}
function toRgb(c) {
  if (c.startsWith('#')) { const n = parseInt(c.slice(1, 7), 16); return `${n >> 16},${(n >> 8) & 255},${n & 255}`; }
  return '45,79,224';
}
export function barChart(canvas, { labels, datasets, yFmt = (v) => moneyPlain(v), stacked = false, legend = false, horizontal = false, onClick, grid = true }) {
  return makeChart(canvas, {
    type: 'bar',
    data: { labels, datasets: datasets.map((d, i) => ({ backgroundColor: d.color || colorFor(i), borderRadius: 2, maxBarThickness: 28, ...d })) },
    options: {
      indexAxis: horizontal ? 'y' : 'x', responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: legend, labels: { boxWidth: 8, boxHeight: 8, usePointStyle: true, color: cssVar('--text') } }, tooltip: { callbacks: { label: (it) => ` ${it.dataset.label}: ${yFmt(it.raw)}` } } },
      onClick,
      scales: {
        x: { stacked, grid: { display: horizontal && grid, color: cssVar('--border') }, border: { display: false }, ticks: horizontal ? { callback: (v) => yFmt(v), maxTicksLimit: 6 } : { maxRotation: 0, autoSkip: true } },
        y: { stacked, grid: { display: !horizontal && grid, color: cssVar('--border') }, border: { display: false }, ticks: horizontal ? { autoSkip: false, color: cssVar('--text') } : { callback: (v) => yFmt(v), maxTicksLimit: 6 } },
      },
    },
  });
}
export function donutChart(canvas, { labels, values, colors, cutout = '80%' }) {
  return makeChart(canvas, {
    type: 'doughnut',
    data: { labels, datasets: [{ data: values, backgroundColor: colors || labels.map((_, i) => colorFor(i)), borderColor: cssVar('--card'), borderWidth: 3, hoverOffset: 4 }] },
    options: {
      responsive: true, maintainAspectRatio: false, cutout,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (it) => { const t = it.dataset.data.reduce((s, x) => s + x, 0); return ` ${moneyPlain(it.raw)} (${pct(it.raw / t, { sign: false, digits: 1 })})`; } } } },
    },
  });
}
/** Donut with "Valor de la cartera" in the middle + legend list. */
export function donutBlock(items, dim, { max = 10, centerLabel = 'Valor de la cartera', layout = 'side' } = {}) {
  const total = items.reduce((s, x) => s + Math.max(0, x.value), 0);
  let list = items.filter((x) => x.value > 0);
  if (list.length > max) {
    const rest = list.slice(max - 1).reduce((s, x) => s + x.value, 0);
    list = [...list.slice(0, max - 1), { key: 'Otros', value: rest }];
  }
  const id = 'd' + Math.random().toString(36).slice(2);
  const donut = `<div class="donut-center"><canvas id="${id}"></canvas><div class="center"><div><div class="l">${centerLabel}</div><div class="v">${money(total)}</div></div></div></div>`;
  const legend = `<div class="legend">${list.map((x, i) => `
    <div class="li"><span class="dot" style="background:${colorFor(i)}"></span><span class="k">${esc(label(dim, x.key))}</span><span class="muted mono small">${money(x.value)}</span><span style="width:62px;text-align:right" class="mono">${pct(x.value / total, { sign: false, digits: 1 })}</span></div>`).join('')}</div>`;
  const html = layout === 'side' ? `<div class="donut-wrap">${donut}${legend}</div>` : `${donut}<div style="margin-top:14px">${legend}</div>`;
  const mount = () => {
    const c = document.getElementById(id);
    if (c) donutChart(c, { labels: list.map((x) => label(dim, x.key)), values: list.map((x) => x.value) });
  };
  return { html, mount };
}
export function sparkline(values, { w = 100, h = 30 } = {}) {
  if (!values?.length) return '';
  const min = Math.min(...values), max = Math.max(...values), r = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1 || 1)) * w},${h - ((v - min) / r) * (h - 2) - 1}`).join(' ');
  const c = values[values.length - 1] >= values[0] ? 'var(--green)' : 'var(--red)';
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="${c}" stroke-width="1.4"/></svg>`;
}
export function ring(value, { size = 54, color } = {}) {
  const v = Math.max(0, Math.min(1, value || 0)), r = size / 2 - 4, c = 2 * Math.PI * r;
  const col = color || (v >= 0.7 ? 'var(--green)' : v >= 0.45 ? 'var(--amber)' : 'var(--red)');
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--card2)" stroke-width="5"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${col}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${c * v} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" fill="var(--text)" font-size="${size / 3.4}" font-family="DM Mono, monospace">${Math.round(v * 100)}</text></svg>`;
}

// ---------- UI helpers ----------
export function toast(msg, kind = 'info') {
  const el = document.createElement('div');
  el.className = 'toast ' + (kind === 'err' ? 'err' : '');
  el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' ? 6000 : 3000);
}
export function modal({ title, body, foot = '', wide = false, onMount }) {
  const root = document.getElementById('modalRoot');
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}"><div class="modal-head"><h2>${title}</h2><button class="x-btn" data-close>${ic('x')}</button></div>
    <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  back.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  root.appendChild(back);
  onMount?.(back.querySelector('.modal'), close);
  return close;
}
export function confirmDialog(text, { ok = 'Eliminar', danger = true } = {}) {
  return new Promise((resolve) => {
    const close = modal({
      title: 'Confirmar', body: `<p style="margin:0">${text}</p>`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cfOk">${ok}</button>`,
      onMount: (m) => {
        m.querySelector('#cfOk').onclick = () => { resolve(true); close(); };
        m.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => resolve(false)));
      },
    });
  });
}
export const loadingHTML = (t = 'Cargando…') => `<div class="loading"><div class="spinner"></div>${t}</div>`;
export function download(name, content, type = 'text/plain') {
  if (backend()) return backend().saveFile(name, content, type);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export function seg(items, active, attr = 'r') {
  return `<div class="seg">${items.map(([l, v]) => `<button data-${attr}="${v}" class="${String(v) === String(active) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}
export function bindSeg(root, sel, attr, fn) {
  root.querySelectorAll(`${sel} button`).forEach((b) => b.addEventListener('click', () => {
    root.querySelectorAll(`${sel} button`).forEach((x) => x.classList.toggle('on', x === b));
    fn(b.dataset[attr]);
  }));
}

/** Sortable table: columns [{key, label, r?, sort?:fn(row), render(row)}] */
export function sortableTable(el, { columns, rows, sortKey, sortDir = -1, onRow, rowAttrs, footer }) {
  let key = sortKey, dir = sortDir;
  const draw = () => {
    const col = columns.find((c) => c.key === key);
    const sorted = col ? [...rows].sort((a, b) => {
      const va = col.sort ? col.sort(a) : a[key], vb = col.sort ? col.sort(b) : b[key];
      return (typeof va === 'string' ? va.localeCompare(vb) : (va ?? -Infinity) - (vb ?? -Infinity)) * dir;
    }) : rows;
    el.innerHTML = `<div class="table-wrap"><table><thead><tr>${columns.map((c) => `<th class="${c.r ? 'r' : ''} ${c.nosort ? '' : 'sortable'}" data-k="${c.key}">${c.label}${c.key === key ? (dir > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr></thead>
      <tbody>${sorted.map((r) => `<tr class="${onRow ? 'click' : ''}" data-i="${rows.indexOf(r)}" ${rowAttrs ? rowAttrs(r) : ''}>${columns.map((c) => `<td class="${c.r ? 'r' : ''} ${c.cls || ''}">${c.render ? c.render(r) : esc(r[c.key])}</td>`).join('')}</tr>`).join('')}</tbody>
      ${footer ? `<tfoot>${footer}</tfoot>` : ''}</table></div>`;
    el.querySelectorAll('th.sortable').forEach((th) => th.onclick = () => {
      if (key === th.dataset.k) dir = -dir; else { key = th.dataset.k; dir = -1; }
      draw();
    });
    if (onRow) el.querySelectorAll('tbody tr').forEach((tr) => tr.onclick = (e) => { if (!e.target.closest('button,input,a')) onRow(rows[tr.dataset.i], e); });
  };
  draw();
}

// ---------- asset search ----------
export function assetSearch(container, { placeholder = 'Buscar acciones, ETFs, cripto, ISIN…', onSelect, value = '', boxed = false }) {
  container.innerHTML = `${boxed ? `<div class="search-box">${ic('search', 'sm')}` : ''}<input type="text" placeholder="${placeholder}" value="${esc(value)}" autocomplete="off">${boxed ? '</div>' : ''}<div class="dropdown" hidden></div>`;
  const input = container.querySelector('input');
  const dd = container.querySelector('.dropdown');
  let results = [], hl = -1, seq = 0;
  const render = () => {
    dd.hidden = !results.length;
    dd.innerHTML = results.map((r, i) => `<div class="opt ${i === hl ? 'hl' : ''}" data-i="${i}">${logo(r.symbol, r.name, 'sm')}<div style="min-width:0;flex:1"><div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.name)}</div>
      <div class="small muted">${esc(displaySymbol(r.symbol))} · ${esc(TYPE_LABEL[r.type] || r.type || '')}${r.exchange ? ' · ' + esc(r.exchange) : ''}${r.local ? ' · <span style="color:var(--text)">en cartera</span>' : ''}</div></div></div>`).join('');
    dd.querySelectorAll('.opt').forEach((o) => o.onmousedown = (e) => { e.preventDefault(); pick(results[o.dataset.i]); });
  };
  const pick = (r) => {
    input.value = r.name + (r.symbol.startsWith('M:') ? '' : ` (${r.symbol})`);
    results = []; render();
    onSelect(r);
  };
  const doSearch = debounce(async () => {
    const q = input.value.trim();
    if (q.length < 1) { results = []; return render(); }
    const my = ++seq;
    try {
      const r = await api('/search?q=' + encodeURIComponent(q));
      if (my !== seq) return;
      results = r; hl = 0; render();
    } catch { results = []; render(); }
  }, 220);
  input.addEventListener('input', doSearch);
  input.addEventListener('keydown', (e) => {
    if (dd.hidden) return;
    if (e.key === 'ArrowDown') { hl = Math.min(results.length - 1, hl + 1); render(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { hl = Math.max(0, hl - 1); render(); e.preventDefault(); }
    if (e.key === 'Enter' && results[hl]) { pick(results[hl]); e.preventDefault(); }
    if (e.key === 'Escape') { results = []; render(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { results = []; render(); }, 150));
  return input;
}

// ---------- transaction form ----------
const CASH_TYPES = ['deposit', 'withdrawal', 'fee', 'tax', 'interest', 'adjustment'];
export function openTxForm(existing = null, preset = {}) {
  const t = existing ? { ...existing } : { type: 'buy', date: today(), portfolio_id: selectedIds()[0] || state.portfolios[0]?.id, ...preset };
  let asset = t.symbol ? { symbol: t.symbol, name: t.asset_name || preset.name || t.symbol, currency: t.currency } : null;
  let priceHistory = null;
  const pfOpts = state.portfolios.map((p) => `<option value="${p.id}" ${p.id === t.portfolio_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const body = `
    <div class="type-grid" id="txType">${Object.entries(TX_LABEL).map(([k, v]) => `<button type="button" data-t="${k}" class="${k === t.type ? 'on' : ''}">${v}</button>`).join('')}</div>
    <div class="form-grid" style="margin-top:16px">
      <label class="field full" data-show="asset">Activo<div class="search-wrap" id="txAsset" style="width:auto"></div><span class="small" id="txAssetInfo"></span></label>
      <label class="field">Cartera<select id="txPf">${pfOpts}</select></label>
      <label class="field">Fecha<input type="date" id="txDate" value="${t.date}" max="${today()}"></label>
      <label class="field" data-show="trade">Cantidad<input type="number" step="any" min="0" id="txQty" value="${t.quantity ?? ''}" placeholder="0"></label>
      <label class="field" data-show="trade">Precio por unidad <span id="txPriceHint" class="dim"></span><input type="number" step="any" min="0" id="txPrice" value="${t.price ?? ''}" placeholder="0,00"></label>
      <label class="field" data-show="amount"><span id="txAmountLabel">Importe</span><input type="number" step="any" min="0" id="txAmount" value="${t.amount ?? ''}" placeholder="0,00"></label>
      <label class="field" data-show="fees">Comisiones<input type="number" step="any" min="0" id="txFees" value="${t.fees || ''}" placeholder="0,00"></label>
      <label class="field" data-show="taxes">Impuestos / retención<input type="number" step="any" min="0" id="txTaxes" value="${t.taxes || ''}" placeholder="0,00"></label>
      <label class="field">Divisa<input id="txCur" value="${esc(t.currency || '')}" placeholder="${baseCur()}" maxlength="3" style="text-transform:uppercase"></label>
      <label class="field">Tipo de cambio a ${baseCur()} <span class="dim">(opcional)</span><input type="number" step="any" id="txFx" value="${t.fx_rate ?? ''}" placeholder="automático"></label>
      <label class="field full">Nota<input id="txNote" value="${esc(t.note || '')}" placeholder="Opcional"></label>
      <label class="check full" data-show="trade" title="Entre fondos de inversión el traspaso no tributa: el fondo de destino hereda el coste y la antigüedad"><input type="checkbox" id="txTransfer" ${t.transfer ? 'checked' : ''}> <span id="txTransferLbl">Traspaso entre fondos (no tributa)</span></label>
    </div>
    <div class="summary-line" style="margin-top:16px"><span>Total</span><span id="txTotal" class="mono">—</span></div>
    <div id="txTax" class="small" style="margin-top:12px" hidden></div>`;
  modal({
    title: existing ? 'Editar transacción' : 'Añadir transacción', body,
    foot: `${existing ? '<button class="btn danger" id="txDel" style="margin-right:auto">Eliminar</button>' : ''}<button class="btn" data-close>Cancelar</button><button class="btn primary" id="txSave">Guardar</button>`,
    onMount: (m, close) => {
      const $ = (s) => m.querySelector(s);
      const show = () => {
        const ty = t.type;
        const trade = ty === 'buy' || ty === 'sell';
        m.querySelectorAll('[data-show]').forEach((el) => {
          const k = el.dataset.show;
          el.hidden = !(k === 'asset' ? trade || ty === 'dividend' : k === 'trade' ? trade : k === 'amount' ? !trade : k === 'fees' ? trade : k === 'taxes' ? !['deposit', 'withdrawal', 'fee', 'tax', 'adjustment'].includes(ty) : true);
        });
        $('#txTransferLbl').textContent = ty === 'sell' ? 'Traspaso saliente a otro fondo (no tributa)' : 'Traspaso entrante desde otro fondo (hereda coste y antigüedad)';
        $('#txAmountLabel').textContent = ty === 'dividend' ? 'Dividendo bruto total' : ty === 'interest' ? 'Interés bruto' : ty === 'adjustment' ? 'Importe (negativo para restar)' : 'Importe';
        if (ty === 'adjustment') $('#txAmount').removeAttribute('min'); else $('#txAmount').min = '0';
        calc();
      };
      const calc = () => {
        const q = +$('#txQty').value || 0, p = +$('#txPrice').value || 0, f = +$('#txFees').value || 0, tx = +$('#txTaxes').value || 0, a = +$('#txAmount').value || 0;
        const cur = $('#txCur').value.toUpperCase() || baseCur();
        let total;
        if (t.type === 'buy') total = q * p + f + tx;
        else if (t.type === 'sell') total = q * p - f - tx;
        else if (t.type === 'dividend' || t.type === 'interest') total = a - tx;
        else total = a;
        $('#txTotal').innerHTML = money(total, cur);
        taxPreview();
      };
      // New sales: FIFO gain and the two-month rule before saving.
      let taxSeq = 0;
      const taxPreview = debounce(async () => {
        const box = $('#txTax');
        const q = +$('#txQty').value, p = $('#txPrice').value;
        if (existing || t.type !== 'sell' || !asset || !(q > 0) || p === '') { box.hidden = true; return; }
        if ($('#txTransfer').checked) { box.innerHTML = '<b>Traspaso:</b> no genera ganancia ni pérdida; el coste y las fechas de compra pasan al fondo de destino.'; box.hidden = false; return; }
        const my = ++taxSeq;
        try {
          const r = await api('/tax/simulate-sale', { method: 'POST', body: { symbol: asset.symbol, quantity: q, price: p, date: $('#txDate').value, fees: $('#txFees').value, currency: ($('#txCur').value || '').toUpperCase() || null, fx_rate: $('#txFx').value } });
          if (my !== taxSeq) return;
          let html = `<b>Impacto fiscal (FIFO):</b> coste de adquisición ${money(r.costBase)} · resultado <b class="${cls(r.gainBase)}">${money(r.gainBase, null, { sign: true })}</b>`;
          if (r.wash) html += `<div class="neg" style="margin-top:4px">${money(r.wash.blockedBase)} de la pérdida no se podrán compensar: compraste estos valores en los ${r.washMonths === 12 ? '12 meses' : '2 meses'} anteriores.</div>`;
          else if (r.rawGainBase < 0 && r.washMonths) html += `<div style="margin-top:4px;color:var(--amber)">Si vuelves a comprar este valor antes del ${fdate(r.washUntil)}, la pérdida no se podrá compensar (regla de los ${r.washMonths === 12 ? '12 meses' : '2 meses'}).</div>`;
          if (r.uncovered) html += `<div class="neg" style="margin-top:4px">Solo constan ${num(r.quantity - r.uncovered, 6)} títulos comprados.</div>`;
          box.innerHTML = html; box.hidden = false;
        } catch { box.hidden = true; }
      }, 350);
      const suggestPrice = () => {
        if (!priceHistory?.length) return;
        const d = $('#txDate').value;
        let p = null;
        for (const [pd, c] of priceHistory) { if (pd <= d) p = c; else break; }
        if (p != null) {
          $('#txPriceHint').innerHTML = `· cierre: <button class="link-btn" type="button" id="usePx">${num(p, 4)}</button>`;
          $('#usePx').onclick = () => { $('#txPrice').value = +p.toFixed(4); calc(); };
          if (!$('#txPrice').value) { $('#txPrice').value = +p.toFixed(4); calc(); }
        }
      };
      const loadAsset = async (sym) => {
        $('#txAssetInfo').innerHTML = '<span class="dim">Cargando cotización…</span>';
        try {
          const d = await api('/assets/' + encodeURIComponent(sym));
          priceHistory = d.prices;
          asset = { ...asset, ...d.asset };
          if (!existing || !$('#txCur').value) $('#txCur').value = d.asset.currency || '';
          const last = d.prices[d.prices.length - 1];
          $('#txAssetInfo').innerHTML = `<span class="dim">${esc(TYPE_LABEL[d.asset.type] || d.asset.type || '')} · ${esc(d.asset.currency || '')} ${last ? '· último: ' + num(last[1], 4) : ''}</span>`;
          suggestPrice();
        } catch (e) { $('#txAssetInfo').innerHTML = `<span class="neg">${esc(e.message)}</span>`; }
      };
      assetSearch($('#txAsset'), {
        value: asset ? asset.name + (asset.symbol.startsWith('M:') ? '' : ` (${asset.symbol})`) : '',
        onSelect: (r) => { asset = r; $('#txPrice').value = ''; loadAsset(r.symbol); },
      });
      if (asset) loadAsset(asset.symbol);
      $('#txType').querySelectorAll('button').forEach((b) => b.onclick = () => {
        t.type = b.dataset.t;
        $('#txType').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        if (CASH_TYPES.includes(t.type) && !$('#txCur').value) $('#txCur').value = baseCur();
        show();
      });
      m.querySelectorAll('input').forEach((i) => i.addEventListener('input', calc));
      $('#txTransfer').addEventListener('change', calc);
      $('#txDate').addEventListener('change', () => { suggestPrice(); calc(); });
      show();
      $('#txSave').onclick = async () => {
        const needsAsset = ['buy', 'sell', 'dividend'].includes(t.type);
        if (needsAsset && !asset) return toast('Selecciona un activo', 'err');
        const payload = {
          type: t.type, portfolio_id: +$('#txPf').value, date: $('#txDate').value,
          symbol: needsAsset ? asset.symbol : null,
          quantity: $('#txQty').value, price: $('#txPrice').value, amount: $('#txAmount').value,
          fees: $('#txFees').value, taxes: $('#txTaxes').value,
          currency: ($('#txCur').value || (needsAsset ? asset.currency : baseCur()) || '').toUpperCase() || null,
          fx_rate: $('#txFx').value, note: $('#txNote').value,
          transfer: (t.type === 'buy' || t.type === 'sell') && $('#txTransfer').checked ? (t.type === 'sell' ? 'out' : 'in') : null,
          asset: needsAsset ? { name: asset.name, type: asset.type, exchange: asset.exchange, sector: asset.sector, industry: asset.industry } : undefined,
        };
        if (t.type === 'buy' || t.type === 'sell') payload.amount = null; else { payload.quantity = null; payload.price = null; }
        $('#txSave').disabled = true;
        try {
          if (existing) await api('/transactions/' + existing.id, { method: 'PUT', body: payload });
          else await api('/transactions', { method: 'POST', body: payload });
          toast('Transacción guardada');
          close();
          invalidate();
          window.dispatchEvent(new Event('data-changed'));
        } catch (e) { toast(e.message, 'err'); $('#txSave').disabled = false; }
      };
      if (existing) $('#txDel').onclick = async () => {
        if (!(await confirmDialog('¿Eliminar esta transacción?'))) return;
        await api('/transactions/' + existing.id, { method: 'DELETE' });
        close(); invalidate(); window.dispatchEvent(new Event('data-changed'));
      };
    },
  });
}

// ---------- price alerts ----------
export function openAlertForm({ symbol, name, price }) {
  modal({
    title: `Alerta de precio · ${esc(name || symbol)}`,
    body: `<div class="form-grid">
      <label class="field">Avisarme cuando el precio<select id="alKind"><option value="above">suba hasta</option><option value="below">baje hasta</option></select></label>
      <label class="field">Precio (${baseCur()})<input type="number" step="any" min="0" id="alPx" value="${price ? +price.toFixed(4) : ''}"></label>
      <label class="field full">Nota <span class="dim">(opcional)</span><input id="alNote" placeholder="p. ej. comprar más"></label></div>
      <p class="small muted" style="margin-bottom:0">El aviso aparece en la campana de notificaciones mientras se cumpla la condición.</p>
      <div id="alList" style="margin-top:14px"></div>`,
    foot: '<button class="btn" data-close>Cerrar</button><button class="btn primary" id="alOk">Crear alerta</button>',
    onMount: (m, close) => {
      const list = async () => {
        const all = (await api('/alerts/status')).filter((a) => a.symbol === symbol);
        m.querySelector('#alList').innerHTML = all.length ? `<b class="small">Alertas de este activo</b>${all.map((a) => `<div class="list-item small"><span style="flex:1">${a.kind === 'above' ? 'Sube hasta' : 'Baja hasta'} ${money(a.threshold)}${a.note ? ` · ${esc(a.note)}` : ''}</span>${a.met ? '<span class="badge">cumplida</span>' : ''}<button class="x-btn" data-aldel="${a.id}" title="Eliminar">✕</button></div>`).join('')}` : '';
        m.querySelectorAll('[data-aldel]').forEach((b) => b.onclick = async () => { await api('/alerts/' + b.dataset.aldel, { method: 'DELETE' }); list(); });
      };
      list();
      if (price) m.querySelector('#alKind').onchange = (e) => { m.querySelector('#alPx').value = +(price * (e.target.value === 'above' ? 1.1 : 0.9)).toFixed(4); };
      m.querySelector('#alKind').onchange?.({ target: m.querySelector('#alKind') });
      m.querySelector('#alOk').onclick = async () => {
        try {
          await api('/alerts', { method: 'POST', body: { kind: m.querySelector('#alKind').value, symbol, threshold: m.querySelector('#alPx').value, note: m.querySelector('#alNote').value.trim() } });
          toast('Alerta creada', 'ok'); list();
        } catch (e) { toast(e.message, 'err'); }
      };
    },
  });
}

export function emptyState(title, text, action = '') {
  return `<div class="card empty"><h3>${title}</h3><p>${text}</p>${action}</div>`;
}

/** Tiny, safe Markdown renderer (input is escaped first) for AI answers. */
export function markdown(src) {
  const lines = esc(src).split('\n');
  let html = '', list = null;
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const raw of lines) {
    const l = raw.trimEnd();
    let m;
    if ((m = l.match(/^(#{1,4})\s+(.*)/))) { closeList(); html += `<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`; }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
    else if (!l.trim()) closeList();
    else if (/^\|/.test(l)) { closeList(); if (!/^\|[\s:|-]+\|$/.test(l)) html += `<p class="mono small">${inline(l)}</p>`; }
    else { closeList(); html += `<p>${inline(l)}</p>`; }
  }
  closeList();
  return html;
}
