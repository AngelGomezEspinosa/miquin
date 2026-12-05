import { state, api, loadOverview, money, pct, num, cls, colored, esc, loadingHTML, lineChart, barChart, downsample, MONTHS, emptyState, assetSearch, invalidate } from '../core.js';
import { sliceRange } from './dashboard.js';

const BENCHMARKS = [
  ['URTH', 'MSCI World'], ['^GSPC', 'S&P 500'], ['VWCE.DE', 'FTSE All-World'], ['^NDX', 'Nasdaq 100'],
  ['^STOXX50E', 'Euro Stoxx 50'], ['^IBEX', 'IBEX 35'], ['^GDAXI', 'DAX'], ['EEM', 'Emergentes'], ['BTC-USD', 'Bitcoin'],
];
const RANGES = [['1A', 365], ['3A', 1095], ['5A', 1825], ['YTD', 'ytd'], ['Máx', 'max']];

export default async function performance(el, params, stale) {
  el.innerHTML = loadingHTML();
  const o = await loadOverview();
  if (stale()) return;
  if (!o.series.dates.length || o.series.dates.length < 2) { el.innerHTML = emptyState('Sin datos', 'Añade transacciones para ver el rendimiento.'); return; }
  const b = o.benchmark;
  const curBench = state.benchmark || state.settings.benchmark;
  const keys = [['1W', '1 semana'], ['1M', '1 mes'], ['3M', '3 meses'], ['6M', '6 meses'], ['YTD', 'Año actual'], ['1Y', '1 año'], ['3Y', '3 años'], ['5Y', '5 años'], ['MAX', 'Desde el inicio']];
  const r = o.risk;

  el.innerHTML = `
    <div class="page-head"><div><h1>Rendimiento</h1><p>Rentabilidad ponderada por tiempo (TWR), por dinero (TIR/MWR) y comparación con índices</p></div>
      <div class="row"><span class="muted small">Comparar con</span>
        <select id="benchSel" style="width:200px">${BENCHMARKS.map(([s, n]) => `<option value="${s}" ${s === curBench ? 'selected' : ''}>${n} (${s})</option>`).join('')}
        ${BENCHMARKS.some(([s]) => s === curBench) ? '' : `<option value="${esc(curBench)}" selected>${esc(b?.name || curBench)}</option>`}<option value="__custom">Otro…</option></select>
        <div class="search-wrap" id="benchCustom" hidden style="width:240px"></div></div></div>

    <div class="grid g4">
      <div class="card kpi"><div class="l">TWR total</div><div class="v ${cls(o.summary.twr)}">${pct(o.summary.twr)}</div><div class="s muted">${b ? `${esc(b.name)}: <span class="${cls(b.performance.MAX)}">${pct(b.performance.MAX)}</span>` : ''}</div></div>
      <div class="card kpi"><div class="l">TIR anualizada (MWR)</div><div class="v ${cls(o.summary.irr)}">${pct(o.summary.irr)}</div><div class="s muted">Tiene en cuenta el momento de tus aportaciones</div></div>
      <div class="card kpi"><div class="l">Volatilidad anual</div><div class="v">${pct(r?.max?.volatility, { sign: false })}</div><div class="s muted">Sharpe ${num(r?.max?.sharpe, 2)} · Sortino ${num(r?.max?.sortino, 2)}</div></div>
      <div class="card kpi"><div class="l">Máx. caída (drawdown)</div><div class="v neg">${pct(r?.maxDrawdown)}</div><div class="s muted">Actual ${pct(r?.currentDrawdown)}</div></div>
    </div>

    <div class="card" style="margin-top:18px">
      <div class="card-head"><h3>Cartera vs ${esc(b?.name || 'índice')}</h3><div class="seg" id="rSeg">${RANGES.map(([l, v]) => `<button data-r="${v}">${l}</button>`).join('')}</div></div>
      <div class="chart-box"><canvas id="cmpChart"></canvas></div>
      ${b ? `<div class="grid g4" style="margin-top:14px">
        <div><div class="muted small">Beta</div><b>${num(b.beta, 2)}</b></div>
        <div><div class="muted small">Alfa anual</div><b class="${cls(b.alpha)}">${pct(b.alpha)}</b></div>
        <div><div class="muted small">Correlación</div><b>${num(b.correlation, 2)}</b></div>
        <div><div class="muted small">Tracking error</div><b>${pct(b.trackingError, { sign: false })}</b></div></div>` : ''}
    </div>

    <div class="grid g2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h3>Rentabilidad por periodo</h3></div>
        <div class="table-wrap"><table><thead><tr><th>Periodo</th><th class="r">TWR</th><th class="r">TIR/MWR</th><th class="r">Ganancia</th>${b ? `<th class="r">${esc(b.symbol)}</th><th class="r">Diferencia</th>` : ''}</tr></thead><tbody>
        ${keys.map(([k, l]) => { const p = o.performance[k]; if (!p) return ''; const bp = b?.performance[k];
          return `<tr><td>${l}${p.annualized ? '' : ''}</td><td class="r ${cls(p.twr)}">${pct(p.twr)}</td><td class="r ${cls(p.irr)}">${pct(p.irr)}${p.annualized ? '<span class="dim small"> /a</span>' : ''}</td>
          <td class="r ${cls(p.gain)}">${money(p.gain, null, { sign: true })}</td>${b ? `<td class="r ${cls(bp)}">${pct(bp)}</td><td class="r ${cls(p.twr - bp)}">${pct(p.twr - bp)}</td>` : ''}</tr>`; }).join('')}
        </tbody></table></div></div>
      <div class="card"><div class="card-head"><h3>Simulación: mismas aportaciones en ${esc(b?.symbol || 'índice')}</h3></div>
        <div class="chart-box sm"><canvas id="simChart"></canvas></div>
        <div class="row" style="margin-top:10px;justify-content:space-between"><span class="muted">Tu cartera <b>${money(o.summary.value)}</b></span>
        ${b ? `<span class="muted">${esc(b.symbol)} <b>${money(b.value[b.value.length - 1])}</b></span><span class="${cls(o.summary.value - b.value[b.value.length - 1])}">${money(o.summary.value - b.value[b.value.length - 1], null, { sign: true })}</span>` : ''}</div>
      </div>
    </div>

    <div class="card" style="margin-top:18px"><div class="card-head"><h3>Rentabilidad mensual</h3></div><div id="heat"></div></div>

    <div class="grid g2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h3>Rentabilidad anual</h3></div><div class="chart-box sm"><canvas id="yearChart"></canvas></div></div>
      <div class="card"><div class="card-head"><h3>Drawdown</h3></div><div class="chart-box sm"><canvas id="ddChart"></canvas></div></div>
    </div>

    <div class="card" style="margin-top:18px"><div class="card-head"><h3>Contribución por activo (retorno total)</h3></div><div class="chart-box" id="contribBox"><canvas id="contribChart"></canvas></div></div>

    <div class="card" style="margin-top:18px"><div class="card-head"><h3>Métricas de riesgo</h3></div>
      <div class="table-wrap"><table><thead><tr><th>Métrica</th><th class="r">Último año</th><th class="r">Desde el inicio</th>${b?.risk ? `<th class="r">${esc(b.symbol)} (inicio)</th>` : ''}</tr></thead><tbody>
      ${[['Rentabilidad anualizada', 'annualReturn', pct], ['Volatilidad', 'volatility', (v) => pct(v, { sign: false })], ['Ratio de Sharpe', 'sharpe', (v) => num(v, 2)], ['Ratio de Sortino', 'sortino', (v) => num(v, 2)],
        ['Mejor día', 'best', pct], ['Peor día', 'worst', pct], ['Días positivos', 'positiveDays', (v) => pct(v, { sign: false, digits: 1 })]]
        .map(([l, k, f]) => `<tr><td>${l}</td><td class="r">${f(r?.y1?.[k])}</td><td class="r">${f(r?.max?.[k])}</td>${b?.risk ? `<td class="r">${f(b.risk.max?.[k])}</td>` : ''}</tr>`).join('')}
      <tr><td>Máx. drawdown</td><td class="r"></td><td class="r neg">${pct(r?.maxDrawdown)}</td>${b?.risk ? `<td class="r neg">${pct(b.risk.maxDrawdown)}</td>` : ''}</tr>
      <tr><td>Ratio de Calmar</td><td class="r"></td><td class="r">${num(r?.calmar, 2)}</td>${b?.risk ? `<td class="r">${num(b.risk.calmar, 2)}</td>` : ''}</tr>
      </tbody></table></div><p class="small dim">Tasa libre de riesgo: ${state.settings.riskFreeRate}% (configurable en Ajustes). Calculado con rendimientos diarios en días laborables.</p></div>`;

  // benchmark selector
  const setBench = (sym) => { state.benchmark = sym; localStorage.setItem('miquin.benchmark', sym); invalidate(); window.dispatchEvent(new Event('hashchange')); };
  el.querySelector('#benchSel').onchange = (e) => {
    if (e.target.value === '__custom') {
      const box = el.querySelector('#benchCustom');
      box.hidden = false;
      assetSearch(box, { placeholder: 'Buscar índice/ETF…', onSelect: (x) => setBench(x.symbol) }).focus();
    } else setBench(e.target.value);
  };

  // comparison chart
  const S = o.series;
  let ch;
  const drawCmp = (rg) => {
    ch?.destroy();
    el.querySelectorAll('#rSeg button').forEach((x) => x.classList.toggle('on', String(x.dataset.r) === String(rg)));
    const i0 = sliceRange(S, rg === 'ytd' || rg === 'max' ? rg : +rg);
    const p0 = S.twr[i0];
    const sets = [S.twr.slice(i0).map((x) => x / p0 - 1)];
    if (b) { const b0 = b.index[i0]; sets.push(b.index.slice(i0).map((x) => x / b0 - 1)); }
    const d = downsample(S.dates.slice(i0), sets);
    const ds = [{ label: 'Cartera', data: d.arrays[0], color: '#5b8def', fill: true }];
    if (b) ds.push({ label: b.name, data: d.arrays[1], color: '#f5b142', width: 1.6 });
    ch = lineChart(el.querySelector('#cmpChart'), { labels: d.dates, datasets: ds, legend: true, yFmt: (v) => pct(v, { digits: 1 }) });
  };
  drawCmp('max');
  el.querySelectorAll('#rSeg button').forEach((x) => x.onclick = () => drawCmp(x.dataset.r));

  // simulation
  {
    const sets = [S.values, S.invested];
    if (b) sets.push(b.value);
    const d = downsample(S.dates, sets);
    const ds = [{ label: 'Tu cartera', data: d.arrays[0], color: '#5b8def' }, { label: 'Invertido', data: d.arrays[1], color: '#8b96b0', dash: [4, 4], width: 1.2 }];
    if (b) ds.push({ label: b.symbol, data: d.arrays[2], color: '#f5b142' });
    lineChart(el.querySelector('#simChart'), { labels: d.dates, datasets: ds, legend: true });
  }

  // monthly heatmap
  const years = [...new Set(Object.keys(o.monthly).map((k) => k.slice(0, 4)))].sort().reverse();
  const heatColor = (v) => {
    if (v == null) return 'transparent';
    const a = Math.min(1, Math.abs(v) / 0.08) * 0.75 + 0.08;
    return v >= 0 ? `rgba(34,197,139,${a})` : `rgba(240,86,107,${a})`;
  };
  el.querySelector('#heat').innerHTML = `<div class="table-wrap"><table class="heat"><thead><tr><th></th>${MONTHS.map((m) => `<th style="text-align:center">${m}</th>`).join('')}<th style="text-align:center">Año</th></tr></thead><tbody>
    ${years.map((y) => `<tr><td><b>${y}</b></td>${MONTHS.map((_, i) => { const v = o.monthly[`${y}-${String(i + 1).padStart(2, '0')}`]; return `<td style="background:${heatColor(v)}">${v == null ? '' : pct(v, { digits: 1 })}</td>`; }).join('')}
    <td style="background:${heatColor(o.yearly[y] / 3)};font-weight:700">${pct(o.yearly[y], { digits: 1 })}</td></tr>`).join('')}</tbody></table></div>`;

  // yearly
  const ys = Object.keys(o.yearly).sort();
  const yds = [{ label: 'Cartera', data: ys.map((y) => o.yearly[y]), backgroundColor: ys.map((y) => (o.yearly[y] >= 0 ? '#22c58b' : '#f0566b')) }];
  barChart(el.querySelector('#yearChart'), { labels: ys, datasets: yds, yFmt: (v) => pct(v, { digits: 1 }) });

  // drawdown
  if (r) {
    const d = downsample(S.dates, [r.drawdown]);
    lineChart(el.querySelector('#ddChart'), { labels: d.dates, datasets: [{ label: 'Drawdown', data: d.arrays[0], color: '#f0566b', fill: true }], yFmt: (v) => pct(v, { digits: 1 }) });
  }

  // contribution
  const contrib = [...o.holdings, ...o.closed].map((h) => ({ n: h.symbol.startsWith('M:') ? h.name : h.symbol, v: h.totalReturnBase })).sort((a, c) => c.v - a.v);
  el.querySelector('#contribBox').style.height = Math.max(200, contrib.length * 26 + 40) + 'px';
  barChart(el.querySelector('#contribChart'), { horizontal: true, labels: contrib.map((c) => c.n), datasets: [{ label: 'Retorno', data: contrib.map((c) => c.v), backgroundColor: contrib.map((c) => (c.v >= 0 ? '#22c58b' : '#f0566b')) }] });
}
