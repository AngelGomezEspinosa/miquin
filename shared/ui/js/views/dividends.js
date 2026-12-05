import { state, api, loadOverview, money, pct, num, cls, fdate, esc, loadingHTML, barChart, sortableTable, assetCell, MONTHS, emptyState, openTxForm, invalidate, toast } from '../core.js';

export default async function dividends(el, params, stale) {
  el.innerHTML = loadingHTML();
  const o = await loadOverview();
  if (stale()) return;
  const D = o.dividends;
  const ev = D.events;
  if (!ev.length && !D.forecast.length) {
    el.innerHTML = emptyState('Sin dividendos todavía', 'Los dividendos de tus acciones y ETFs se detectan automáticamente según tus posiciones. También puedes registrarlos manualmente.');
    return;
  }
  const byYear = {};
  for (const e of ev) byYear[e.date.slice(0, 4)] = (byYear[e.date.slice(0, 4)] || 0) + e.netBase;
  const years = Object.keys(byYear).sort();
  const thisY = o.today.slice(0, 4);
  const lastY = String(+thisY - 1);
  const growth = byYear[lastY] && byYear[String(+lastY - 1)] ? byYear[lastY] / byYear[String(+lastY - 1)] - 1 : null;
  const synthCount = ev.filter((e) => e.synthetic).length;

  el.innerHTML = `
    <div class="page-head"><div><h1>Dividendos</h1><p>Ingresos pasivos recibidos, previsión y calendario</p></div>
      <button class="btn" id="addDiv">+ Registrar dividendo</button></div>
    ${synthCount ? `<div class="notice" style="color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,transparent)">${synthCount} dividendos detectados automáticamente según tus posiciones (marcados como «auto»). Al registrar uno manual cerca de la misma fecha, el automático se sustituye. Puedes desactivarlo en Ajustes.</div>` : ''}
    <div class="grid g4">
      <div class="card kpi"><div class="l">Total recibido (neto)</div><div class="v">${money(o.summary.dividends)}</div><div class="s muted">Retenciones ${money(o.summary.dividendTaxes)}</div></div>
      <div class="card kpi"><div class="l">Últimos 12 meses</div><div class="v">${money(D.last12m)}</div><div class="s muted">${money(D.last12m / 12)} / mes de media</div></div>
      <div class="card kpi"><div class="l">Previsión 12 meses (bruto)</div><div class="v">${money(D.forwardAnnual)}</div><div class="s muted">${money(D.forwardAnnual / 12)} / mes</div></div>
      <div class="card kpi"><div class="l">Rentabilidad por dividendo</div><div class="v">${pct(D.forwardYield, { sign: false })}</div><div class="s muted">Sobre coste (YoC) ${pct(D.yieldOnCost, { sign: false })}${growth != null ? ` · Crec. ${lastY} <span class="${cls(growth)}">${pct(growth)}</span>` : ''}</div></div>
    </div>
    <div class="grid g2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h3>Recibidos</h3><div class="seg" id="recSeg"><button data-v="m">Mensual</button><button data-v="y">Anual</button></div></div><div class="chart-box"><canvas id="recChart"></canvas></div></div>
      <div class="card"><div class="card-head"><h3>Previsión próximos 12 meses</h3></div><div class="chart-box"><canvas id="fcChart"></canvas></div></div>
    </div>
    <div class="grid g2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h3>Calendario de dividendos</h3><span class="small muted">Fechas ex-dividendo estimadas</span></div><div id="cal" style="max-height:520px;overflow:auto"></div></div>
      <div class="card"><div class="card-head"><h3>Por posición</h3></div><div id="perHolding"></div></div>
    </div>
    <div class="card" style="margin-top:24px"><div class="card-head"><h3>Proyección de dividendos a largo plazo</h3><span class="muted small">Crecimiento histórico de tus dividendos: ${D.growth5y != null ? pct(D.growth5y) + ' anual (5 años)' : 'sin datos'}</span></div>
      <div class="row" style="gap:14px;margin-bottom:14px;align-items:flex-end">
        <label class="field" style="width:150px">Años<input type="number" id="pjYears" value="30" min="1" max="40"></label>
        <label class="field" style="width:170px">Crecimiento anual (%)<input type="number" step="0.1" id="pjGrowth" value="${D.growth5y != null ? (Math.max(-5, Math.min(15, D.growth5y * 100))).toFixed(1) : '5'}"></label>
        <label class="field" style="width:170px">Aportación mensual<input type="number" id="pjMonthly" value="0"></label>
        <label class="field" style="width:190px">Revalorización precio (%)<input type="number" step="0.1" id="pjPrice" value="4"></label>
        <label class="check" style="margin-bottom:10px"><input type="checkbox" id="pjReinvest" checked> Reinvertir dividendos</label>
      </div>
      <div class="grid g3" id="pjKpis" style="gap:16px;margin-bottom:12px"></div>
      <div class="chart-box"><canvas id="pjChart"></canvas></div></div>
    <div class="card" style="margin-top:18px"><div class="card-head"><h3>Historial</h3><span class="small muted">${ev.length} pagos</span></div><div id="hist"></div></div>`;

  el.querySelector('#addDiv').onclick = () => openTxForm(null, { type: 'dividend' });

  // long-term projection
  let pjChart;
  const project = () => {
    const v = (id) => +el.querySelector(id).value || 0;
    const years = Math.min(40, Math.max(1, v('#pjYears'))), g = v('#pjGrowth') / 100, pg = v('#pjPrice') / 100, monthly = v('#pjMonthly');
    const reinvest = el.querySelector('#pjReinvest').checked;
    const wht = state.settings.withholdingTax / 100;
    let value = o.summary.value, yieldNow = D.forwardYield || 0, income = D.forwardAnnual;
    const labels = [], data = [], cum = [];
    let total = 0;
    const y0 = new Date().getFullYear();
    for (let y = 1; y <= years; y++) {
      // Dividend per unit of capital grows at g while the price grows at pg, so the yield drifts by (1+g)/(1+pg).
      income = value * yieldNow;
      total += income * (1 - wht);
      labels.push(String(y0 + y)); data.push(income); cum.push(total);
      value = value * (1 + pg) + monthly * 12 + (reinvest ? income * (1 - wht) : 0);
      yieldNow = yieldNow * (1 + g) / (1 + pg);
    }
    el.querySelector('#pjKpis').innerHTML = `
      <div class="kpi"><div class="l">Dividendos en ${labels[labels.length - 1]}</div><div class="v mono">${money(data[data.length - 1])}</div><div class="s">${money(data[data.length - 1] / 12)} al mes (bruto)</div></div>
      <div class="kpi"><div class="l">Total cobrado (neto)</div><div class="v mono">${money(total)}</div><div class="s">en ${years} años</div></div>
      <div class="kpi"><div class="l">Rentabilidad sobre coste final</div><div class="v mono">${o.summary.costBasis ? pct(data[data.length - 1] / o.summary.costBasis, { sign: false }) : '—'}</div><div class="s">sobre tu coste actual</div></div>`;
    pjChart?.destroy();
    pjChart = barChart(el.querySelector('#pjChart'), { labels, datasets: [{ label: 'Dividendos anuales', data, color: '#4f72f0' }] });
  };
  el.querySelectorAll('#pjYears,#pjGrowth,#pjMonthly,#pjPrice,#pjReinvest').forEach((i) => i.addEventListener('input', project));
  project();

  // received chart
  let rc;
  const drawRec = (v) => {
    rc?.destroy();
    el.querySelectorAll('#recSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    if (v === 'y') {
      rc = barChart(el.querySelector('#recChart'), { labels: years, datasets: [{ label: 'Dividendos netos', data: years.map((y) => byYear[y]), color: '#22c58b' }] });
    } else {
      const months = [];
      const d = new Date(o.today);
      for (let i = 23; i >= 0; i--) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)); months.push(x.toISOString().slice(0, 7)); }
      const net = months.map((m) => ev.filter((e) => e.date.startsWith(m)).reduce((s, e) => s + e.netBase, 0));
      const tax = months.map((m) => ev.filter((e) => e.date.startsWith(m)).reduce((s, e) => s + e.taxesBase, 0));
      rc = barChart(el.querySelector('#recChart'), { labels: months.map((m) => MONTHS[+m.slice(5) - 1] + ' ' + m.slice(2, 4)), stacked: true, legend: true,
        datasets: [{ label: 'Neto', data: net, color: '#22c58b' }, { label: 'Retención', data: tax, color: '#f0566b80' }] });
    }
  };
  drawRec('m');
  el.querySelectorAll('#recSeg button').forEach((b) => b.onclick = () => drawRec(b.dataset.v));

  // forecast chart by month
  const fm = [];
  const d0 = new Date(o.today);
  for (let i = 0; i < 12; i++) { const x = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + i, 1)); fm.push(x.toISOString().slice(0, 7)); }
  const syms = [...new Set(D.forecast.map((f) => f.symbol))];
  barChart(el.querySelector('#fcChart'), {
    labels: fm.map((m) => MONTHS[+m.slice(5) - 1] + ' ' + m.slice(2, 4)), stacked: true, legend: syms.length <= 8,
    datasets: syms.map((s) => ({ label: s, data: fm.map((m) => D.forecast.filter((f) => f.symbol === s && f.date.startsWith(m)).reduce((a, f) => a + f.netBase, 0)) })),
  });

  // calendar
  const byMonth = {};
  for (const f of D.forecast) (byMonth[f.date.slice(0, 7)] ||= []).push(f);
  el.querySelector('#cal').innerHTML = Object.keys(byMonth).length ? Object.entries(byMonth).map(([m, list]) => `
    <div style="margin-bottom:14px"><div class="row" style="justify-content:space-between;margin-bottom:4px"><b>${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}</b><span class="muted">${money(list.reduce((s, f) => s + f.netBase, 0))}</span></div>
    ${list.map((f) => `<div class="list-item">${assetCell(f.symbol, f.name, fdate(f.date))}<div class="spacer"></div><div class="right"><b>${money(f.netBase)}</b><div class="small muted">${num(f.perShare, 4)} ${esc(f.currency)}</div></div></div>`).join('')}</div>`).join('')
    : '<div class="empty small">Sin previsiones</div>';

  // per holding
  const ph = o.holdings.filter((h) => h.forwardDividend > 0 || h.dividendsBase > 0);
  sortableTable(el.querySelector('#perHolding'), {
    rows: ph, sortKey: 'forwardDividend',
    columns: [
      { key: 'name', label: 'Activo', sort: (r) => r.name, render: (r) => assetCell(r.symbol, r.name) },
      { key: 'dividendYield', label: 'Rent.', r: true, render: (r) => pct(r.dividendYield, { sign: false }) },
      { key: 'yieldOnCost', label: 'YoC', r: true, render: (r) => pct(r.yieldOnCost, { sign: false }) },
      { key: 'forwardDividend', label: 'Prev. 12m', r: true, render: (r) => money(r.forwardDividend) },
      { key: 'dividendsBase', label: 'Recibido', r: true, render: (r) => money(r.dividendsBase) },
    ],
    onRow: (r) => { location.hash = '#/asset/' + encodeURIComponent(r.symbol); },
  });

  // history
  const pf = Object.fromEntries(state.portfolios.map((p) => [p.id, p.name]));
  const drawHist = (limit) => {
  el.querySelector('#hist').innerHTML = `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Activo</th><th>Cartera</th><th class="r">Bruto</th><th class="r">Retención</th><th class="r">Neto</th><th></th></tr></thead><tbody>
    ${ev.slice(0, limit).map((e, i) => `<tr><td class="nowrap">${fdate(e.date)}</td><td>${e.symbol ? assetCell(e.symbol, o.holdings.concat(o.closed).find((h) => h.symbol === e.symbol)?.name || e.symbol) : '—'}</td>
      <td class="small">${esc(pf[e.portfolioId] || '')}</td><td class="r">${money(e.grossBase)}</td><td class="r muted">${money(e.taxesBase)}</td><td class="r"><b>${money(e.netBase)}</b></td>
      <td class="r">${e.synthetic ? `<span class="badge" title="Detectado automáticamente: ${num(e.quantity, 4)} × ${num(e.perShare, 4)} ${esc(e.currency)}">auto</span> <button class="btn sm" data-fix="${i}" title="Registrar como dividendo manual para ajustar importe/retención">Ajustar</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>${ev.length > limit ? `<div class="row" style="justify-content:center;margin-top:10px"><button class="btn sm" id="histMore">Mostrar los ${ev.length}</button></div>` : ''}`;
  el.querySelector('#histMore')?.addEventListener('click', () => drawHist(ev.length));
  el.querySelectorAll('[data-fix]').forEach((b) => b.onclick = () => {
    const e = ev[+b.dataset.fix];
    openTxForm(null, { type: 'dividend', symbol: e.symbol, date: e.date, amount: +e.gross.toFixed(4), currency: e.currency, portfolio_id: e.portfolioId, taxes: +(e.gross * (state.settings.withholdingTax / 100)).toFixed(4), name: o.holdings.concat(o.closed).find((h) => h.symbol === e.symbol)?.name });
  });
  };
  drawHist(25);
}
