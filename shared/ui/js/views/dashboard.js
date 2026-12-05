import {
  state, api, loadOverview, money, bigMoney, pct, num, chg, cls, fdate, fdateLong, esc, ic, loadingHTML, gqLine, downsample, donutBlock,
  logo, TYPE_LABEL, TYPE_PLURAL, emptyState, openTxForm, invalidate, toast, modal, selectedIds, seg, bindSeg, assetSearch, barChart, MONTHS, ring, fmtLabel, moneyPlain,
} from '../core.js';
import { togglePrivacy } from '../app.js';
import { compositionWidget } from '../composition.js';

const RANGES = [['1D', '1D'], ['1S', '7'], ['1M', '30'], ['YTD', 'ytd'], ['1A', '365'], ['Máx', 'max']];
const POS_FRAMES = [['1D', '1D'], ['1S', '1W'], ['1M', '1M'], ['YTD', 'YTD'], ['1A', '1Y'], ['Máx', 'MAX']];
const WIDGETS = {
  portfolio: { col: 'L', label: 'Carteras y gráfico' },
  positions: { col: 'L', label: 'Posiciones' },
  closed: { col: 'L', label: 'Posiciones cerradas' },
  allocation: { col: 'R', label: 'Distribución' },
  performance: { col: 'R', label: 'Rendimiento' },
  dividends: { col: 'R', label: 'Dividendos' },
  score: { col: 'R', label: 'Puntuación de la cartera' },
  events: { col: 'R', label: 'Próximos eventos' },
  goals: { col: 'R', label: 'Objetivos' },
};
const DEFAULT_LAYOUT = { L: ['portfolio', 'positions', 'closed'], R: ['allocation', 'performance', 'dividends', 'score', 'events', 'goals'], hidden: [] };

export function sliceRange(series, range) {
  const { dates } = series;
  let i0 = 0;
  if (range === 'ytd') i0 = Math.max(0, dates.findIndex((d) => d >= dates[dates.length - 1].slice(0, 4) + '-01-01') - 1);
  else if (range !== 'max') {
    const from = new Date(Date.parse(dates[dates.length - 1]) - range * 86400000).toISOString().slice(0, 10);
    i0 = Math.max(0, dates.findIndex((d) => d >= from) - 1);
  }
  return Math.max(0, i0);
}

function layoutOf() {
  const l = state.settings.homeLayout;
  if (!l?.L || !l?.R) return DEFAULT_LAYOUT;
  const known = new Set([...l.L, ...l.R]);
  // Keep new widgets visible after upgrades.
  for (const [k, w] of Object.entries(WIDGETS)) if (!known.has(k)) (w.col === 'L' ? l.L : l.R).push(k);
  return { L: l.L, R: l.R, hidden: l.hidden || [] };
}

export async function loadDemo(btn) {
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Descargando cotizaciones…';
  try {
    const r = await api('/demo', { method: 'POST' });
    toast(`Demo cargada: ${r.transactions} movimientos`, 'ok');
    state.selected = []; localStorage.removeItem('miquin.selected');
    invalidate(); window.dispatchEvent(new Event('data-changed'));
  } catch (e) { toast(e.message, 'err'); btn.disabled = false; btn.textContent = label; }
}

export default async function dashboard(el, params, stale) {
  el.innerHTML = loadingHTML('Cargando tu cartera…');
  const o = await loadOverview();
  if (stale()) return;
  const s = o.summary;
  if (!o.series.dates.length || (!o.holdings.length && !o.closed.length && !s.cash && !s.dividends)) {
    el.innerHTML = `<div class="card empty" style="padding:70px 20px">
      <h2 style="margin-bottom:10px">Empieza a seguir tu patrimonio</h2>
      <p style="max-width:520px;margin:0 auto 22px">Añade tus compras o importa el historial de tu bróker. Calculamos rentabilidad, dividendos, distribución y mucho más automáticamente.</p>
      <div class="row" style="justify-content:center"><button class="btn primary" id="e1">${ic('plus')} Añadir transacción</button><a class="btn" href="#/connect">${ic('wallet')} Conectar Trade Republic / MyInvestor</a><a class="btn" href="#/settings">${ic('upload')} Importar CSV</a></div>
      <p class="small muted" style="margin:22px 0 0">¿Solo quieres echar un vistazo? <button class="link-btn" id="demo">Carga una cartera de demo</button> con datos reales de mercado; luego la quitas desde Ajustes.</p></div>`;
    el.querySelector('#e1').onclick = () => openTxForm();
    el.querySelector('#demo').onclick = (e) => loadDemo(e.currentTarget);
    return;
  }
  const L = layoutOf();
  const visible = (k) => !L.hidden.includes(k);
  el.innerHTML = `
    ${o.warnings.length ? `<div class="notice">${ic('info')} ${o.warnings.map(esc).join(' · ')}</div>` : ''}
    <div class="grid g-main">
      <div class="stack">${L.L.filter(visible).map((k) => `<div id="w-${k}"></div>`).join('')}</div>
      <div class="stack">${L.R.filter(visible).map((k) => `<div id="w-${k}"></div>`).join('')}</div>
    </div>
    <div class="row" style="justify-content:center;margin-top:28px"><button class="tool-btn muted" id="customize">${ic('sliders-horizontal', 'sm')} Personalizar página de inicio</button></div>`;
  const W = { portfolio: wPortfolio, positions: wPositions, closed: wClosed, allocation: wAllocation, performance: wPerformance, dividends: wDividends, score: wScore, events: wEvents, goals: wGoals };
  for (const k of [...L.L, ...L.R]) {
    const box = el.querySelector('#w-' + k);
    if (box) W[k](box, o, stale);
  }
  el.querySelector('#customize').onclick = () => customize(L);
}

// ---------------- widgets ----------------
function wPortfolio(box, o) {
  const ids = state.selected.filter((id) => state.portfolios.some((p) => p.id === id));
  const activeTab = ids.length === 1 ? ids[0] : 'all';
  let range = localStorage.getItem('miquin.range2') || '1D';
  let absolute = state.settings.chartAbsolute !== false && localStorage.getItem('miquin.abs') !== '0';
  const bench = state.benchmark ?? state.settings.benchmark;
  const showBench = localStorage.getItem('miquin.showBench') === '1' && o.benchmark;
  box.innerHTML = `<div class="card">
    <div class="card-head" style="margin-bottom:6px"><h2>Carteras</h2>
      <div class="card-tools"><a class="icon-btn" href="#/settings" title="Gestionar carteras">${ic('settings')}</a><a class="icon-btn" href="/api/export/transactions.csv" download title="Exportar">${ic('share-2')}</a></div></div>
    <div class="tabs sm" id="pfTabs">
      <button data-p="all" class="${activeTab === 'all' ? 'on' : ''}">Agregado</button>
      ${state.portfolios.map((p) => `<button data-p="${p.id}" class="${activeTab === p.id ? 'on' : ''}">${esc(p.name)}</button>`).join('')}
      <button data-p="new" class="muted">${ic('plus', 'sm')} Añadir cartera</button>
    </div>
    <div class="row" style="justify-content:space-between;margin:-4px 0 6px">
      <div class="row" style="gap:2px">
        <button class="tool-btn" id="hideBtn">${ic(state.settings.privacy ? 'eye-off' : 'eye', 'sm')} ${state.settings.privacy ? 'Mostrar' : 'Ocultar'}</button>
        <button class="tool-btn" id="absBtn">${ic('refresh-cw', 'sm')} <span>${absolute ? 'Absoluto' : 'Porcentaje'}</span></button>
      </div>
      <div class="row" style="gap:2px" id="benchCtl">${showBench ? `<span class="pill" style="color:var(--accent-soft)"><span class="dot" style="background:var(--accent-soft)"></span>${esc(o.benchmark.name)}<button class="x-btn" id="benchOff" title="Quitar">${ic('x', 'sm')}</button></span>` : `<button class="tool-btn" id="benchAdd">${ic('plus', 'sm')} Añadir benchmark</button>`}</div>
    </div>
    <div class="row" style="justify-content:space-between;align-items:flex-end;gap:16px">
      <div><div id="heroVal"></div><div id="heroChg" style="margin-top:6px"></div></div>
      <div id="rSeg">${seg(RANGES, range)}</div>
    </div>
    <div class="chart-box lg" style="margin-top:8px"><canvas id="pfChart"></canvas></div>
    <div class="chart-foot">GRÁFICO POR <span class="wm">miquin</span> <span id="heroDate" style="float:right"></span></div>
  </div>`;
  const S = o.series;
  let chart, intraday = null;
  const setHero = (value, change, changePct, date) => {
    box.querySelector('#heroVal').innerHTML = bigMoney(value, null, { live: !date });
    box.querySelector('#heroChg').innerHTML = absolute || range === '1D' ? chg(changePct, change) : chg(changePct, null, { onlyPct: true });
    box.querySelector('#heroDate').textContent = date || '';
  };
  const draw = async () => {
    chart?.destroy();
    const canvas = box.querySelector('#pfChart');
    if (range === '1D') {
      if (!intraday) {
        try {
          intraday = await api('/intraday' + (ids.length ? '?p=' + ids.join(',') : ''));
        } catch { intraday = { times: [], values: [], prevClose: o.summary.value - o.summary.dayChange }; }
      }
      const I = intraday;
      const vals = I.values.length ? I.values : [I.prevClose, o.summary.value];
      const labels = I.times.length ? I.times.map((t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ')) : ['Cierre', 'Ahora'];
      const localLbl = (i) => (I.times[i] ? new Date(I.times[i]).toLocaleString('es-ES', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '');
      const last = vals[vals.length - 1];
      setHero(last, last - I.prevClose, I.prevClose ? last / I.prevClose - 1 : 0);
      chart = gqLine(canvas, {
        labels, values: vals, baseline: I.prevClose,
        onHover: (i) => i == null ? setHero(last, last - I.prevClose, last / I.prevClose - 1) : setHero(vals[i], vals[i] - I.prevClose, vals[i] / I.prevClose - 1, localLbl(i)),
      });
      return;
    }
    const i0 = sliceRange(S, range === 'ytd' || range === 'max' ? range : +range);
    const dates = S.dates.slice(i0);
    const v0 = S.values[i0], f0 = S.invested[i0], t0 = S.twr[i0];
    const gainAt = (i) => S.values[i] - v0 - (S.invested[i] - f0);
    const twrAt = (i) => S.twr[i] / t0 - 1;
    const n = S.dates.length - 1;
    const restHero = () => setHero(absolute ? S.values[n] : S.values[n], gainAt(n), twrAt(n));
    restHero();
    const idxs = downsample(dates.map((_, k) => k + i0), [], 600).dates;
    const labels = idxs.map((i) => S.dates[i]);
    let values, compare, baseline, yFmt;
    if (absolute) {
      values = idxs.map((i) => S.values[i]);
      baseline = v0;
      if (showBench) compare = idxs.map((i) => o.benchmark.value[i]);
      yFmt = (v) => moneyPlain(v);
    } else {
      values = idxs.map(twrAt);
      baseline = 0;
      if (showBench) { const b0 = o.benchmark.index[i0]; compare = idxs.map((i) => o.benchmark.index[i] / b0 - 1); }
      yFmt = (v) => pct(v, { digits: 1 });
    }
    chart = gqLine(canvas, {
      labels, values, compare, compareLabel: o.benchmark?.name, baseline, yFmt, live: true,
      onHover: (k) => {
        if (k == null) return restHero();
        const i = idxs[k];
        setHero(S.values[i], gainAt(i), twrAt(i), fdateLong(S.dates[i]));
      },
    });
  };
  draw();
  bindSeg(box, '#rSeg', 'r', (r) => { range = r; localStorage.setItem('miquin.range2', r); draw(); });
  box.querySelector('#absBtn').onclick = () => { absolute = !absolute; localStorage.setItem('miquin.abs', absolute ? '1' : '0'); box.querySelector('#absBtn span').textContent = absolute ? 'Absoluto' : 'Porcentaje'; draw(); };
  box.querySelector('#hideBtn').onclick = async () => { await togglePrivacy(); box.querySelector('#hideBtn').innerHTML = `${ic(state.settings.privacy ? 'eye-off' : 'eye', 'sm')} ${state.settings.privacy ? 'Mostrar' : 'Ocultar'}`; };
  box.querySelectorAll('#pfTabs button').forEach((b) => b.onclick = () => {
    if (b.dataset.p === 'new') { location.hash = '#/connect'; return; }
    state.selected = b.dataset.p === 'all' ? [] : [+b.dataset.p];
    localStorage.setItem('miquin.selected', JSON.stringify(state.selected));
    invalidate();
    window.dispatchEvent(new Event('hashchange'));
  });
  box.querySelector('#benchOff')?.addEventListener('click', () => { localStorage.setItem('miquin.showBench', '0'); window.dispatchEvent(new Event('hashchange')); });
  box.querySelector('#benchAdd')?.addEventListener('click', () => pickBenchmark());
}

const BENCHMARKS = [['URTH', 'MSCI World'], ['^GSPC', 'S&P 500'], ['VWCE.DE', 'FTSE All-World'], ['^NDX', 'Nasdaq 100'], ['^STOXX50E', 'Euro Stoxx 50'], ['^IBEX', 'IBEX 35'], ['^GDAXI', 'DAX'], ['EEM', 'Mercados emergentes'], ['BTC-USD', 'Bitcoin']];
export function pickBenchmark() {
  modal({
    title: 'Añadir benchmark',
    body: `<p class="muted" style="margin-top:0">Compara tu cartera con un índice, ETF o acción. En modo absoluto verás cuánto tendrías si hubieras invertido las mismas aportaciones en él.</p>
      <div class="search-wrap" id="bSearch" style="width:auto;margin-bottom:14px"></div>
      ${BENCHMARKS.map(([s, n]) => `<div class="pos-row" data-s="${s}">${logo(s, n, 'sm')}<div class="mid"><b>${n}</b><div class="small muted">${s}</div></div>${ic('chevron-right', 'sm')}</div>`).join('')}`,
    onMount: (m, close) => {
      const pick = (sym) => {
        state.benchmark = sym; localStorage.setItem('miquin.benchmark', sym); localStorage.setItem('miquin.showBench', '1');
        invalidate(); close(); window.dispatchEvent(new Event('hashchange'));
      };
      m.querySelectorAll('[data-s]').forEach((r) => r.onclick = () => pick(r.dataset.s));
      assetSearch(m.querySelector('#bSearch'), { boxed: true, placeholder: 'Buscar otro índice, ETF o acción…', onSelect: (r) => pick(r.symbol) });
    },
  });
}

function cashAdjustModal(pfs) {
  modal({
    title: 'Ajustar saldo de efectivo',
    body: `<p class="muted" style="margin-top:0">Escribe el saldo real. Se registra un «Ajuste de efectivo» por la diferencia que no cuenta como aportación: se refleja como ganancia o pérdida.</p>
      <div class="form-grid">
        <label class="field">Cartera<select id="caPf">${pfs.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
        <label class="field">Saldo real<input type="number" step="any" id="caBal" placeholder="0,00"></label>
      </div>
      <div class="summary-line" style="margin-top:16px"><span>Saldo actual</span><span id="caCur" class="mono">—</span></div>
      <div class="summary-line"><span>Ajuste</span><span id="caDiff" class="mono">—</span></div>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="caSave" disabled>Guardar</button>`,
    onMount: (m, close) => {
      const $ = (s) => m.querySelector(s);
      let cur = null;
      const calc = () => {
        const v = $('#caBal').value;
        $('#caDiff').innerHTML = cur == null || v === '' ? '—' : money(+v - cur);
        $('#caSave').disabled = cur == null || v === '';
      };
      const load = async () => {
        cur = null; $('#caCur').textContent = '…'; calc();
        try {
          cur = (await api(`/portfolios/${$('#caPf').value}/cash`)).cash;
          $('#caCur').innerHTML = money(cur);
          if ($('#caBal').value === '') $('#caBal').value = +cur.toFixed(2);
        } catch (e) { $('#caCur').innerHTML = `<span class="neg">${esc(e.message)}</span>`; }
        calc();
      };
      $('#caPf').onchange = load;
      $('#caBal').oninput = calc;
      $('#caSave').onclick = async () => {
        $('#caSave').disabled = true;
        try {
          const r = await api(`/portfolios/${$('#caPf').value}/cash-adjust`, { method: 'POST', body: { balance: $('#caBal').value } });
          toast(r.diff ? `Saldo ajustado (${moneyPlain(r.diff)})` : 'El saldo ya coincidía');
          close(); invalidate(); window.dispatchEvent(new Event('data-changed'));
        } catch (e) { toast(e.message, 'err'); $('#caSave').disabled = false; }
      };
      load();
    },
  });
}

function wPositions(box, o) {
  let frame = localStorage.getItem('miquin.posFrame') || '1D';
  let grouped = localStorage.getItem('miquin.posGroup') !== '0';
  let sortBy = localStorage.getItem('miquin.posSort') || 'value';
  box.innerHTML = `<div class="card">
    <div class="card-head"><h2>Posiciones</h2><button class="btn sm" id="addTx">${ic('plus', 'sm')} Añadir transacción</button></div>
    <div class="row" style="justify-content:space-between;margin-bottom:6px">
      <div id="fSeg">${seg(POS_FRAMES, frame, 'f')}</div>
      <div class="row" style="gap:6px">
        <select id="sortSel" style="width:auto;padding:6px 8px;font-size:12.5px">
          <option value="value">Valor</option><option value="change">Rendimiento</option><option value="changePct">Rendimiento %</option><option value="name">Nombre</option></select>
        <button class="tool-btn" id="grpBtn">${ic('list', 'sm')} <span>${grouped ? 'Por tipo' : 'Lista'}</span></button>
      </div>
    </div>
    <div id="posList"></div></div>`;
  box.querySelector('#sortSel').value = sortBy;
  const per = (h) => (frame === 'MAX' ? { abs: h.totalReturnBase, pct: h.totalReturnPct } : h.periods?.[frame]);
  const row = (h) => {
    const p = per(h);
    return `<div class="pos-row" data-s="${esc(h.symbol)}">${logo(h.symbol, h.name)}
      <div class="mid"><div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(h.name)}</div>
      <div class="small muted mono">${num(h.qty, 4)} × ${h.manual ? money(h.price, h.currency) : money(h.priceBase)}</div></div>
      <div class="val"><b class="money">${money(h.value)}</b>${p ? chg(p.pct, p.abs) : '<span class="dim">—</span>'}</div></div>`;
  };
  const draw = () => {
    const sorter = {
      value: (a, b) => b.value - a.value,
      change: (a, b) => (per(b)?.abs ?? -1e18) - (per(a)?.abs ?? -1e18),
      changePct: (a, b) => (per(b)?.pct ?? -1e18) - (per(a)?.pct ?? -1e18),
      name: (a, b) => a.name.localeCompare(b.name),
    }[sortBy];
    const hs = [...o.holdings].sort(sorter);
    let html = '';
    if (grouped) {
      const groups = new Map();
      for (const h of hs) { if (!groups.has(h.type)) groups.set(h.type, []); groups.get(h.type).push(h); }
      for (const [t, list] of [...groups].sort((a, b) => b[1].reduce((s, h) => s + h.value, 0) - a[1].reduce((s, h) => s + h.value, 0))) {
        const tot = list.reduce((s, h) => s + h.value, 0);
        html += `<div class="group-head"><span>${esc(TYPE_PLURAL[t] || t)} · ${list.length}</span><span class="mono">${money(tot)}</span></div>${list.map(row).join('')}`;
      }
    } else html = hs.map(row).join('');
    const ids = selectedIds();
    const cashPfs = state.portfolios.filter((p) => p.track_cash && (!ids.length || ids.includes(p.id)));
    if (o.summary.cash || cashPfs.length) html += `<div class="group-head"><span>Efectivo${cashPfs.length ? ' · <button class="link-btn" id="cashAdj">Ajustar</button>' : ''}</span><span class="mono">${money(o.summary.cash)}</span></div>`;
    box.querySelector('#posList').innerHTML = html;
    box.querySelectorAll('.pos-row').forEach((r) => r.onclick = () => { location.hash = '#/asset/' + encodeURIComponent(r.dataset.s); });
    const adj = box.querySelector('#cashAdj');
    if (adj) adj.onclick = () => cashAdjustModal(cashPfs);
  };
  draw();
  bindSeg(box, '#fSeg', 'f', (f) => { frame = f; localStorage.setItem('miquin.posFrame', f); draw(); });
  box.querySelector('#sortSel').onchange = (e) => { sortBy = e.target.value; localStorage.setItem('miquin.posSort', sortBy); draw(); };
  box.querySelector('#grpBtn').onclick = () => { grouped = !grouped; localStorage.setItem('miquin.posGroup', grouped ? '1' : '0'); box.querySelector('#grpBtn span').textContent = grouped ? 'Por tipo' : 'Lista'; draw(); };
  box.querySelector('#addTx').onclick = () => openTxForm();
}

function wClosed(box, o) {
  if (!o.closed.length) { box.remove(); return; }
  box.innerHTML = `<div class="card"><div class="card-head"><h3>Posiciones cerradas</h3><span class="muted small">${o.closed.length}</span></div>
    ${o.closed.map((h) => `<div class="pos-row" data-s="${esc(h.symbol)}">${logo(h.symbol, h.name)}<div class="mid"><div style="font-weight:600">${esc(h.name)}</div><div class="small muted">Dividendos ${money(h.dividendsBase)}</div></div>
      <div class="val"><span class="chg ${cls(h.realizedBase)}">${money(h.realizedBase, null, { sign: true })}</span><div class="small muted">realizado</div></div></div>`).join('')}</div>`;
  box.querySelectorAll('.pos-row').forEach((r) => r.onclick = () => { location.hash = '#/asset/' + encodeURIComponent(r.dataset.s); });
}

function wAllocation(box, o) {
  box.innerHTML = `<div class="card"><div class="card-head" style="margin-bottom:6px"><h2>Distribución</h2><a class="link" href="#/analysis">Ver más</a></div><div id="compHome"></div></div>`;
  compositionWidget(box.querySelector('#compHome'), o, { compact: true, storageKey: 'home', dims: ['type', 'region', 'sector', 'asset'] });
}

function wPerformance(box, o) {
  const P = [['1M', '1M'], ['YTD', 'YTD'], ['1A', '1Y'], ['3A', '3Y'], ['Máx', 'MAX']];
  let k = localStorage.getItem('miquin.perfK') || 'MAX';
  box.innerHTML = `<div class="card"><div class="card-head"><h2>Rendimiento</h2><a class="link" href="#/performance">Ver más</a></div>
    <div id="pSeg" style="margin-bottom:14px">${seg(P, k, 'k')}</div><div id="pBody"></div></div>`;
  const draw = () => {
    const p = o.performance[k] || o.performance.MAX;
    const b = o.benchmark?.performance?.[k];
    const s = o.summary;
    box.querySelector('#pBody').innerHTML = `<div class="kpi-grid">
      <div class="k"><div class="l">Ganancia</div><div class="v ${cls(p?.gain)}">${money(p?.gain, null, { sign: true })}</div></div>
      <div class="k"><div class="l">Rentabilidad (TTWROR)</div><div class="v ${cls(p?.twr)}">${pct(p?.twr)}</div></div>
      <div class="k"><div class="l">TIR${p?.annualized ? ' anual' : ''}</div><div class="v ${cls(p?.irr)}">${pct(p?.irr)}</div></div>
      <div class="k"><div class="l">CAGR</div><div class="v ${cls(p?.cagr)}">${p?.cagr != null ? pct(p.cagr) : '—'}</div></div>
      ${b != null ? `<div class="k"><div class="l">${esc(o.benchmark.symbol)}</div><div class="v ${cls(b)}">${pct(b)}</div></div><div class="k"><div class="l">Diferencia</div><div class="v ${cls(p.twr - b)}">${pct(p.twr - b)}</div></div>` : ''}
    </div><hr class="sep"><div class="kpi-grid">
      <div class="k"><div class="l">Plusvalía latente</div><div class="v ${cls(s.unrealized)}">${money(s.unrealized, null, { sign: true })}</div></div>
      <div class="k"><div class="l">Ganancias realizadas</div><div class="v ${cls(s.realized)}">${money(s.realized, null, { sign: true })}</div></div>
      <div class="k"><div class="l">Dividendos</div><div class="v">${money(s.dividends)}</div></div>
      <div class="k"><div class="l">Comisiones e impuestos</div><div class="v">${money(s.fees + s.taxes)}</div></div>
    </div>`;
  };
  draw();
  bindSeg(box, '#pSeg', 'k', (x) => { k = x; localStorage.setItem('miquin.perfK', x); draw(); });
}

function wDividends(box, o) {
  const D = o.dividends;
  const months = [];
  const d0 = new Date(o.today);
  for (let i = 0; i < 12; i++) months.push(new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + i, 1)).toISOString().slice(0, 7));
  box.innerHTML = `<div class="card"><div class="card-head"><h2>Dividendos</h2><a class="link" href="#/dividends">Ver más</a></div>
    <div class="muted small">Previsión próximos 12 meses</div>${bigMoney(D.forwardAnnual, null, { cls: 'md' })}
    <div class="kpi-grid" style="margin-top:16px">
      <div class="k"><div class="l">Rentabilidad</div><div class="v">${pct(D.forwardYield, { sign: false })}</div></div>
      <div class="k"><div class="l">Rentabilidad s/ coste</div><div class="v">${pct(D.yieldOnCost, { sign: false })}</div></div>
      <div class="k"><div class="l">Últimos 12 meses</div><div class="v">${money(D.last12m)}</div></div>
      <div class="k"><div class="l">Media mensual</div><div class="v">${money(D.forwardAnnual / 12)}</div></div>
    </div>
    <div class="chart-box xs" style="margin-top:16px"><canvas id="dChart"></canvas></div></div>`;
  barChart(box.querySelector('#dChart'), {
    labels: months.map((m) => MONTHS[+m.slice(5) - 1]), grid: false,
    datasets: [{ label: 'Previsión', data: months.map((m) => D.forecast.filter((f) => f.date.startsWith(m)).reduce((s, f) => s + f.netBase, 0)), color: '#4f72f0' }],
  });
}

export function portfolioScores(o) {
  const w = o.holdings.map((h) => h.weight);
  const hhi = w.reduce((s, x) => s + x * x, 0) || 1;
  // Look-through diversification: funds count as many positions.
  const effective = o.holdings.reduce((s, h) => s + ((h.type === 'ETF' || h.type === 'FUND') ? h.weight * 200 : 0), 0) + 1 / hhi;
  const diversification = Math.min(1, Math.log10(Math.max(1, effective)) / 2);
  const vol = o.risk?.y1?.volatility ?? o.risk?.max?.volatility;
  const risk = vol == null ? 0.5 : Math.max(0, Math.min(1, 1 - (vol - 0.08) / 0.3));
  const ter = o.summary.weightedTer || 0;
  const funds = o.holdings.filter((h) => h.ter).length;
  const costs = funds ? Math.max(0, Math.min(1, 1 - (ter - 0.001) / 0.012)) : 0.9;
  const income = Math.max(0, Math.min(1, 0.25 + (o.dividends.forwardYield || 0) / 0.04));
  const alpha = o.benchmark ? (o.performance['1Y']?.twr ?? 0) - (o.benchmark.performance['1Y'] ?? 0) : 0;
  const perf = Math.max(0, Math.min(1, 0.5 + alpha * 3));
  const items = [
    ['Diversificación', diversification, `${num(effective, 0)} posiciones efectivas (incluyendo ETFs)`],
    ['Riesgo', risk, vol != null ? `Volatilidad anual ${pct(vol, { sign: false })}` : 'Sin datos suficientes'],
    ['Costes', costs, funds ? `TER medio ponderado ${pct(ter, { sign: false })} · ${money(o.summary.annualCost)}/año` : 'Sin fondos con comisiones de gestión'],
    ['Ingresos', income, `Rentabilidad por dividendo ${pct(o.dividends.forwardYield, { sign: false })}`],
    ['Rendimiento', perf, o.benchmark ? `${pct(alpha)} vs ${o.benchmark.symbol} en 1 año` : 'Añade un benchmark'],
  ];
  return { total: items.reduce((s, x) => s + x[1], 0) / items.length, items };
}

function wScore(box, o) {
  const sc = portfolioScores(o);
  box.innerHTML = `<div class="card"><div class="card-head"><h2>Puntuación de la cartera</h2><a class="link" href="#/ai">${ic('sparkles', 'sm')} Analizar con IA</a></div>
    <div class="row" style="gap:16px;margin-bottom:8px">${ring(sc.total, { size: 74 })}<div><b>${sc.total >= 0.7 ? 'Cartera sólida' : sc.total >= 0.45 ? 'Margen de mejora' : 'Revisa tu cartera'}</b><div class="small muted">Puntuación global de 0 a 100 según diversificación, riesgo, costes, ingresos y rendimiento.</div></div></div>
    ${sc.items.map(([l, v, d]) => `<div class="score">${ring(v)}<div><b>${l}</b><div class="small muted">${d}</div></div></div>`).join('')}</div>`;
}

async function wEvents(box, o) {
  box.innerHTML = `<div class="card"><div class="card-head"><h2>Próximos eventos</h2><a class="link" href="#/dividends">Calendario</a></div><div id="evList">${loadingHTML('')}</div></div>`;
  let notifs = [];
  try { notifs = await api('/notifications'); } catch {}
  const items = [
    ...notifs.filter((n) => ['exdiv', 'paydiv', 'earnings'].includes(n.kind)).map((n) => ({ date: n.date, symbol: n.symbol, text: n.text })),
    ...o.dividends.forecast.slice(0, 6).map((f) => ({ date: f.date, symbol: f.symbol, text: `Dividendo estimado de ${f.name}`, value: f.netBase })),
  ].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(0, 7);
  box.querySelector('#evList').innerHTML = items.length ? items.map((e) => `<div class="pos-row" data-s="${esc(e.symbol)}">${logo(e.symbol, e.symbol, 'sm')}
    <div class="mid"><div>${esc(e.text)}</div><div class="small muted">${fdateLong(e.date)}</div></div>${e.value ? `<div class="val mono money">${money(e.value)}</div>` : ''}</div>`).join('') : '<div class="empty small">Sin eventos próximos</div>';
  box.querySelectorAll('.pos-row').forEach((r) => r.onclick = () => { location.hash = '#/asset/' + encodeURIComponent(r.dataset.s); });
}

async function wGoals(box, o) {
  let goals = [];
  try { goals = (await api('/goals')).filter((g) => g.kind === 'goal'); } catch {}
  box.innerHTML = `<div class="card"><div class="card-head"><h2>Objetivos</h2><a class="link" href="#/planning">Planificación</a></div>
    ${goals.length ? goals.slice(0, 4).map((g) => {
      const cur = g.linked ? o.summary.value : g.initial || 0;
      const p = g.target ? cur / g.target : 0;
      return `<div style="padding:10px 0;border-bottom:1px solid var(--border)"><div class="row" style="justify-content:space-between"><b>${esc(g.name)}</b><span class="mono small">${pct(Math.min(1, p), { sign: false, digits: 0 })}</span></div>
        <div class="progress" style="margin:8px 0 4px"><i style="width:${Math.min(100, p * 100)}%"></i></div><div class="small muted">${money(cur)} de ${money(g.target)}${g.target_date ? ' · ' + fdateLong(g.target_date) : ''}</div></div>`;
    }).join('') : `<div class="empty small" style="padding:20px">Define metas (entrada de una casa, independencia financiera…) y sigue tu progreso.<div style="margin-top:12px"><a class="btn sm" href="#/planning">${ic('target', 'sm')} Crear objetivo</a></div></div>`}</div>`;
}

function customize(L) {
  const lay = { L: [...L.L], R: [...L.R], hidden: [...L.hidden] };
  const draw = (m) => {
    const col = (c, title) => `<div><div class="muted small" style="margin:6px 0 8px">${title}</div>${lay[c].map((k, i) => `
      <div class="layout-item"><label class="switch"><input type="checkbox" data-k="${k}" ${lay.hidden.includes(k) ? '' : 'checked'}><span></span></label>
      <span style="flex:1">${WIDGETS[k].label}</span>
      <button class="icon-btn" data-up="${c}:${i}" ${i === 0 ? 'disabled' : ''}>↑</button><button class="icon-btn" data-down="${c}:${i}" ${i === lay[c].length - 1 ? 'disabled' : ''}>↓</button>
      <button class="icon-btn" data-move="${c}:${i}" title="Mover a la otra columna">⇄</button></div>`).join('')}</div>`;
    m.querySelector('#lay').innerHTML = `<div class="grid g2">${col('L', 'Columna principal')}${col('R', 'Columna lateral')}</div>`;
    m.querySelectorAll('[data-k]').forEach((cb) => cb.onchange = () => { lay.hidden = cb.checked ? lay.hidden.filter((x) => x !== cb.dataset.k) : [...lay.hidden, cb.dataset.k]; });
    const mv = (attr, fn) => m.querySelectorAll(`[data-${attr}]`).forEach((b) => b.onclick = () => { const [c, i] = b.dataset[attr].split(':'); fn(c, +i); draw(m); });
    mv('up', (c, i) => { [lay[c][i - 1], lay[c][i]] = [lay[c][i], lay[c][i - 1]]; });
    mv('down', (c, i) => { [lay[c][i + 1], lay[c][i]] = [lay[c][i], lay[c][i + 1]]; });
    mv('move', (c, i) => { const [k] = lay[c].splice(i, 1); lay[c === 'L' ? 'R' : 'L'].push(k); });
  };
  modal({
    title: 'Personalizar página de inicio', wide: true, body: '<div id="lay"></div>',
    foot: '<button class="btn" id="lReset" style="margin-right:auto">Restablecer</button><button class="btn" data-close>Cancelar</button><button class="btn primary" id="lSave">Guardar</button>',
    onMount: (m, close) => {
      draw(m);
      m.querySelector('#lReset').onclick = () => { Object.assign(lay, JSON.parse(JSON.stringify(DEFAULT_LAYOUT))); draw(m); };
      m.querySelector('#lSave').onclick = async () => {
        state.settings = await api('/settings', { method: 'PUT', body: { homeLayout: lay } });
        close(); toast('Página de inicio guardada'); window.dispatchEvent(new Event('hashchange'));
      };
    },
  });
}
