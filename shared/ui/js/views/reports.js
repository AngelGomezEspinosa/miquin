import { state, loadOverview, money, num, cls, fdate, esc, loadingHTML, assetCell, emptyState, download, barChart, moneyPlain } from '../core.js';

export default async function reports(el, params, stale) {
  el.innerHTML = loadingHTML();
  const o = await loadOverview();
  if (stale()) return;
  const Y = o.realized.years;
  if (!Y.length) { el.innerHTML = emptyState('Sin datos', 'Añade transacciones para generar informes.'); return; }
  let year = Y.find((y) => y.year === o.today.slice(0, 4)) ? o.today.slice(0, 4) : Y[0].year;
  const names = Object.fromEntries(o.holdings.concat(o.closed).map((h) => [h.symbol, h.name]));
  const pf = Object.fromEntries(state.portfolios.map((p) => [p.id, p.name]));

  el.innerHTML = `
    <div class="page-head"><div><h1>Informes fiscales</h1><p>Ganancias y pérdidas realizadas (método de coste medio), dividendos, intereses, comisiones e impuestos por año. Importes en ${o.base}.</p></div>
      <div class="row"><select id="ysel" style="width:120px">${Y.map((y) => `<option ${y.year === year ? 'selected' : ''}>${y.year}</option>`).join('')}</select>
      <button class="btn" id="exp">Exportar CSV del año</button></div></div>
    <div id="yearBody"></div>
    <div class="card" style="margin-top:18px"><div class="card-head"><h3>Resumen por año</h3></div>
      <div class="table-wrap"><table><thead><tr><th>Año</th><th class="r">Invertido</th><th class="r">Ganancias</th><th class="r">Pérdidas</th><th class="r">Neto realizado</th><th class="r">Dividendos brutos</th><th class="r">Retenciones</th><th class="r">Intereses</th><th class="r">Comisiones</th><th class="r">Impuestos</th></tr></thead><tbody>
      ${Y.map((y) => `<tr><td><b>${y.year}</b></td><td class="r">${money(y.invested)}</td><td class="r pos">${money(y.gains)}</td><td class="r neg">${money(y.losses)}</td><td class="r ${cls(y.gains + y.losses)}"><b>${money(y.gains + y.losses, null, { sign: true })}</b></td>
        <td class="r">${money(y.dividendsGross)}</td><td class="r muted">${money(y.dividendTaxes)}</td><td class="r">${money(y.interest)}</td><td class="r muted">${money(y.fees)}</td><td class="r muted">${money(y.taxes)}</td></tr>`).join('')}
      </tbody></table></div></div>
    <div class="card" style="margin-top:18px"><div class="card-head"><h3>Costes a lo largo del tiempo</h3></div><div class="chart-box sm"><canvas id="feeChart"></canvas></div></div>`;

  const drawYear = () => {
    const y = Y.find((x) => x.year === year);
    const sells = o.realized.events.filter((e) => e.date.startsWith(year));
    const divs = o.dividends.events.filter((e) => e.date.startsWith(year));
    el.querySelector('#yearBody').innerHTML = `
      <div class="grid g4">
        <div class="card kpi"><div class="l">Ganancia/pérdida patrimonial neta</div><div class="v ${cls(y.gains + y.losses)}">${money(y.gains + y.losses, null, { sign: true })}</div><div class="s muted">Ganancias ${money(y.gains)} · Pérdidas ${money(y.losses)}</div></div>
        <div class="card kpi"><div class="l">Rendimientos del capital</div><div class="v">${money(y.dividendsGross + y.interest)}</div><div class="s muted">Dividendos ${money(y.dividendsGross)} · Intereses ${money(y.interest)}</div></div>
        <div class="card kpi"><div class="l">Retenciones soportadas</div><div class="v">${money(y.dividendTaxes)}</div><div class="s muted">Útil para la deducción por doble imposición</div></div>
        <div class="card kpi"><div class="l">Comisiones e impuestos</div><div class="v">${money(y.fees + y.taxes)}</div><div class="s muted">Comisiones ${money(y.fees)} · Otros ${money(y.taxes)}</div></div>
      </div>
      <div class="card" style="margin-top:18px"><div class="card-head"><h3>Ventas ${year}</h3><span class="muted small">${sells.length} operaciones</span></div>
        ${sells.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Activo</th><th>Cartera</th><th class="r">Cantidad</th><th class="r">Valor transmisión</th><th class="r">Valor adquisición</th><th class="r">Gastos</th><th class="r">Resultado</th></tr></thead><tbody>
        ${sells.map((e) => `<tr><td class="nowrap">${fdate(e.date)}</td><td>${assetCell(e.symbol, names[e.symbol] || e.symbol)}</td><td class="small">${esc(pf[e.portfolioId] || '')}</td><td class="r">${num(e.quantity, 6)}</td>
          <td class="r">${money(e.proceedsBase + e.feesBase)}</td><td class="r">${money(e.costBase)}</td><td class="r muted">${money(e.feesBase)}</td><td class="r ${cls(e.gainBase)}"><b>${money(e.gainBase, null, { sign: true })}</b></td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty small">Sin ventas este año</div>'}</div>
      <div class="card" style="margin-top:18px"><div class="card-head"><h3>Dividendos ${year}</h3><span class="muted small">${divs.length} pagos</span></div>
        ${divs.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Activo</th><th class="r">Bruto</th><th class="r">Retención</th><th class="r">Neto</th></tr></thead><tbody>
        ${divs.map((e) => `<tr><td>${fdate(e.date)}</td><td>${assetCell(e.symbol, names[e.symbol] || e.symbol)}</td><td class="r">${money(e.grossBase)}</td><td class="r muted">${money(e.taxesBase)}</td><td class="r">${money(e.netBase)}${e.synthetic ? ' <span class="badge">auto</span>' : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty small">Sin dividendos este año</div>'}</div>`;
  };
  el.querySelector('#ysel').onchange = (e) => { year = e.target.value; drawYear(); };
  el.querySelector('#exp').onclick = () => {
    const rows = [['tipo', 'fecha', 'simbolo', 'nombre', 'cantidad', 'valor_transmision', 'valor_adquisicion', 'gastos', 'resultado', 'bruto', 'retencion', 'neto']];
    for (const e of o.realized.events.filter((x) => x.date.startsWith(year))) rows.push(['venta', e.date, e.symbol, names[e.symbol] || '', e.quantity, (e.proceedsBase + e.feesBase).toFixed(2), e.costBase.toFixed(2), e.feesBase.toFixed(2), e.gainBase.toFixed(2), '', '', '']);
    for (const e of o.dividends.events.filter((x) => x.date.startsWith(year))) rows.push(['dividendo', e.date, e.symbol, names[e.symbol] || '', '', '', '', '', '', e.grossBase.toFixed(2), e.taxesBase.toFixed(2), e.netBase.toFixed(2)]);
    download(`informe-fiscal-${year}.csv`, rows.map((r) => r.map((v) => (/[",;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(';')).join('\n'), 'text/csv');
  };
  drawYear();
  const ys = [...Y].reverse();
  barChart(el.querySelector('#feeChart'), { labels: ys.map((y) => y.year), stacked: true, legend: true, datasets: [
    { label: 'Comisiones', data: ys.map((y) => y.fees), color: '#f5b142' },
    { label: 'Impuestos', data: ys.map((y) => y.taxes), color: '#a77bff' },
    { label: 'Retenciones', data: ys.map((y) => y.dividendTaxes), color: '#f0566b' },
  ] });
}
