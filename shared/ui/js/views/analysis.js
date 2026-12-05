import { loadOverview, money, pct, num, esc, loadingHTML, donutBlock, label, colorFor, emptyState, assetCell, barChart, logo, ring } from '../core.js';
import { portfolioScores } from './dashboard.js';
import { compositionWidget } from '../composition.js';

export default async function analysis(el, params, stale) {
  el.innerHTML = loadingHTML();
  const o = await loadOverview();
  if (stale()) return;
  if (!o.holdings.length) { el.innerHTML = emptyState('Sin posiciones abiertas', 'Añade transacciones para analizar tu cartera.'); return; }
  const A = o.allocation;
  const total = o.summary.value;

  el.innerHTML = `
    <div class="page-head"><div><h1>Análisis</h1><p>Distribución de tu patrimonio, exposición real a través de ETFs y diversificación</p></div></div>
    <div class="card"><div class="card-head" style="margin-bottom:6px"><h2>Composición de la cartera</h2><span class="small muted">Elige la dimensión y el tipo de gráfico; marca o desmarca categorías y activos</span></div>
      <div id="comp"></div>
    </div>
    <div class="grid g2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h3>Exposición real (look-through)</h3><span class="small muted">Acciones directas + top posiciones de tus ETFs</span></div><div id="expo"></div></div>
      <div class="card"><div class="card-head"><h3>Concentración</h3></div><div id="conc"></div></div>
    </div>
    <div class="grid g2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h3>Costes de tus fondos y ETFs</h3><span class="muted small">Gastos corrientes estimados (TER)</span></div><div id="costs"></div></div>
      <div class="card"><div class="card-head"><h3>Puntuación de la cartera</h3><a class="link" href="#/ai">Analizar con IA</a></div><div id="score"></div></div>
    </div>
    <div class="card" style="margin-top:18px"><div class="card-head"><h3>Matriz de correlación (1 año)</h3><span class="small muted">Correlación de rendimientos diarios entre tus mayores posiciones</span></div><div id="corr"></div></div>`;

  compositionWidget(el.querySelector('#comp'), o, { storageKey: 'analysis' });

  // ETF costs
  const funds = o.holdings.filter((h) => h.type === 'ETF' || h.type === 'FUND');
  el.querySelector('#costs').innerHTML = funds.length ? `<div class="row" style="gap:28px;margin-bottom:12px"><div><div class="muted small">Coste anual estimado</div><div class="mono" style="font-size:20px">${money(o.summary.annualCost)}</div></div>
      <div><div class="muted small">TER medio ponderado</div><div class="mono" style="font-size:20px">${pct(o.summary.weightedTer, { sign: false })}</div></div><div><div class="muted small">En 10 años (aprox.)</div><div class="mono" style="font-size:20px">${money(o.summary.annualCost * 10)}</div></div></div>
    ${funds.map((h) => `<div class="list-item">${logo(h.symbol, h.name, 'sm')}<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(h.name)}</span><span class="mono muted">${h.ter != null ? pct(h.ter, { sign: false }) : 's/d'}</span><span class="mono" style="width:90px;text-align:right">${money(h.annualCost)}</span></div>`).join('')}`
    : '<div class="empty small">No tienes fondos ni ETFs</div>';
  const sc = portfolioScores(o);
  el.querySelector('#score').innerHTML = `<div class="row" style="gap:16px;margin-bottom:6px">${ring(sc.total, { size: 74 })}<div class="small muted">Puntuación global (0-100). Pide al asistente IA un análisis detallado con recomendaciones.</div></div>
    ${sc.items.map(([l, v, d]) => `<div class="score">${ring(v)}<div><b>${l}</b><div class="small muted">${d}</div></div></div>`).join('')}`;

  // exposure
  el.querySelector('#expo').innerHTML = A.exposure.length ? `<div class="table-wrap"><table><thead><tr><th>Empresa</th><th class="r">Exposición</th><th class="r">% cartera</th></tr></thead><tbody>
    ${A.exposure.slice(0, 20).map((e) => `<tr><td>${assetCell(e.symbol || e.name, e.name, `${e.symbol || ''} · vía ${[...new Set(e.via)].join(', ')}`)}</td><td class="r">${money(e.value)}</td><td class="r">${pct(e.value / total, { sign: false })}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty small">Sin datos de composición</div>';

  // concentration
  const w = o.holdings.map((h) => h.weight).sort((a, b) => b - a);
  const hhi = w.reduce((s, x) => s + x * x, 0);
  const top = (n) => w.slice(0, n).reduce((s, x) => s + x, 0);
  el.querySelector('#conc').innerHTML = `
    <dl class="kv">
      <dt>Número de posiciones</dt><dd>${o.holdings.length}</dd>
      <dt>Mayor posición</dt><dd>${pct(top(1), { sign: false })} · ${esc(o.holdings[0].name)}</dd>
      <dt>Top 3</dt><dd>${pct(top(3), { sign: false })}</dd>
      <dt>Top 5</dt><dd>${pct(top(5), { sign: false })}</dd>
      <dt>Top 10</dt><dd>${pct(top(10), { sign: false })}</dd>
      <dt>Índice Herfindahl (HHI)</dt><dd>${num(hhi * 10000, 0)}</dd>
      <dt>Posiciones efectivas</dt><dd>${num(1 / hhi, 1)}</dd>
      <dt>Diversificación</dt><dd>${hhi < 0.1 ? '<span class="pos">Alta</span>' : hhi < 0.25 ? '<span style="color:var(--amber)">Media</span>' : '<span class="neg">Baja</span>'}</dd>
    </dl>
    <div class="chart-box xs" style="margin-top:14px"><canvas id="concChart"></canvas></div>`;
  const hs = o.holdings.slice(0, 15);
  barChart(el.querySelector('#concChart'), { labels: hs.map((h) => (h.symbol.startsWith('M:') ? h.name.slice(0, 10) : h.symbol)), datasets: [{ label: 'Peso', data: hs.map((h) => h.weight) }], yFmt: (v) => pct(v, { sign: false, digits: 0 }) });

  // correlation
  const c = o.correlation;
  if (!c) { el.querySelector('#corr').innerHTML = '<div class="empty small">Se necesitan al menos 2 activos cotizados</div>'; return; }
  const col = (v) => v >= 0 ? `rgba(240,86,107,${Math.abs(v) * 0.8})` : `rgba(91,141,239,${Math.abs(v) * 0.8})`;
  const short = (s) => (s.startsWith('M:') ? 'Manual' : s.length > 9 ? s.slice(0, 9) : s);
  el.querySelector('#corr').innerHTML = `<div class="table-wrap"><table class="heat"><thead><tr><th></th>${c.symbols.map((s) => `<th style="text-align:center">${esc(short(s))}</th>`).join('')}</tr></thead><tbody>
    ${c.matrix.map((row, i) => `<tr><td><b>${esc(short(c.symbols[i]))}</b></td>${row.map((v) => `<td style="background:${col(v)}">${num(v, 2)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="small dim">Rojo: se mueven juntos (menos diversificación). Azul: correlación negativa (cobertura).</p>`;
}
