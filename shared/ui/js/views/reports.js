import { state, api, money, num, cls, fdate, esc, loadingHTML, assetCell, emptyState, download, barChart, modal } from '../core.js';

export default async function reports(el, params, stale) {
  el.innerHTML = loadingHTML();
  const T = await api('/tax');
  if (stale()) return;
  const fifo = Object.fromEntries(T.years.map((y) => [y.year, y]));
  // Income, fees and taxes per year come from the general analytics; gains and losses from the FIFO lots.
  const Y = T.legacyYears.map((y) => ({ ...y, gains: fifo[y.year]?.gains || 0, losses: fifo[y.year]?.losses || 0 }));
  for (const y of T.years) if (!Y.some((x) => x.year === y.year)) Y.push({ year: y.year, invested: 0, dividendsGross: 0, dividendTaxes: 0, interest: 0, fees: 0, taxes: 0, gains: y.gains, losses: y.losses });
  Y.sort((a, b) => (a.year < b.year ? 1 : -1));
  if (!Y.length) { el.innerHTML = emptyState('Sin datos', 'Añade transacciones para generar informes.'); return; }
  let year = Y.find((y) => y.year === T.today.slice(0, 4)) ? T.today.slice(0, 4) : Y[0].year;
  const names = T.names;
  const pf = Object.fromEntries(state.portfolios.map((p) => [p.id, p.name]));

  el.innerHTML = `
    <div class="page-head"><div><h1>Informes fiscales</h1><p>Ganancias y pérdidas por el método FIFO (las primeras acciones compradas son las primeras vendidas), como exige Hacienda. Se calcula sobre todas tus carteras. Importes en ${T.base}.</p></div>
      <div class="row"><select id="ysel" style="width:120px">${Y.map((y) => `<option ${y.year === year ? 'selected' : ''}>${y.year}</option>`).join('')}</select>
      <button class="btn" id="exp">Exportar CSV del año</button></div></div>
    ${T.warnings.length ? `<div class="card" style="margin-bottom:18px;border-color:var(--amber)"><b>Revisa estos datos</b><ul class="small" style="margin:8px 0 0">${T.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
    <div id="yearBody"></div>
    <div class="card" style="margin-top:18px"><div class="card-head"><h3>Resumen por año</h3></div>
      <div class="table-wrap"><table><thead><tr><th>Año</th><th class="r">Invertido</th><th class="r">Ganancias</th><th class="r">Pérdidas</th><th class="r">Neto realizado</th><th class="r">Dividendos brutos</th><th class="r">Retenciones</th><th class="r">Intereses</th><th class="r">Comisiones</th><th class="r">Impuestos</th></tr></thead><tbody>
      ${Y.map((y) => `<tr><td><b>${y.year}</b></td><td class="r">${money(y.invested)}</td><td class="r pos">${money(y.gains)}</td><td class="r neg">${money(y.losses)}</td><td class="r ${cls(y.gains + y.losses)}"><b>${money(y.gains + y.losses, null, { sign: true })}</b></td>
        <td class="r">${money(y.dividendsGross)}</td><td class="r muted">${money(y.dividendTaxes)}</td><td class="r">${money(y.interest)}</td><td class="r muted">${money(y.fees)}</td><td class="r muted">${money(y.taxes)}</td></tr>`).join('')}
      </tbody></table></div></div>
    <div class="card" style="margin-top:18px"><div class="card-head"><h3>Costes a lo largo del tiempo</h3></div><div class="chart-box sm"><canvas id="feeChart"></canvas></div></div>`;

  const drawYear = () => {
    const y = Y.find((x) => x.year === year);
    const sells = T.sales.filter((e) => e.date.startsWith(year));
    const divs = T.dividends.filter((e) => e.date.startsWith(year));
    el.querySelector('#yearBody').innerHTML = `
      <div class="grid g4">
        <div class="card kpi"><div class="l">Ganancia/pérdida patrimonial neta</div><div class="v ${cls(y.gains + y.losses)}">${money(y.gains + y.losses, null, { sign: true })}</div><div class="s muted">Ganancias ${money(y.gains)} · Pérdidas ${money(y.losses)}</div></div>
        <div class="card kpi"><div class="l">Rendimientos del capital</div><div class="v">${money(y.dividendsGross + y.interest)}</div><div class="s muted">Dividendos ${money(y.dividendsGross)} · Intereses ${money(y.interest)}</div></div>
        <div class="card kpi"><div class="l">Retenciones soportadas</div><div class="v">${money(y.dividendTaxes)}</div><div class="s muted">Útil para la deducción por doble imposición</div></div>
        <div class="card kpi"><div class="l">Comisiones e impuestos</div><div class="v">${money(y.fees + y.taxes)}</div><div class="s muted">Comisiones ${money(y.fees)} · Otros ${money(y.taxes)}</div></div>
      </div>
      <div class="card" style="margin-top:18px"><div class="card-head"><h3>Ventas ${year}</h3><span class="muted small">${sells.length} operaciones · pulsa una para ver los lotes</span></div>
        ${sells.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Activo</th><th>Cartera</th><th class="r">Cantidad</th><th class="r">Valor transmisión</th><th class="r">Valor adquisición</th><th class="r">Gastos</th><th class="r">Resultado</th></tr></thead><tbody>
        ${sells.map((e, i) => `<tr class="click" data-sale="${i}"><td class="nowrap">${fdate(e.date)}</td><td>${assetCell(e.symbol, names[e.symbol] || e.symbol)}</td><td class="small">${esc(pf[e.portfolioId] || '')}</td><td class="r">${num(e.quantity, 6)}</td>
          <td class="r">${money(e.transmissionBase)}</td><td class="r">${money(e.costBase)}</td><td class="r muted">${money(e.feesBase)}</td><td class="r ${cls(e.gainBase)}"><b>${money(e.gainBase, null, { sign: true })}</b>${e.wash ? '<div><span class="badge" title="Regla de los 2 meses">pérdida diferida</span></div>' : ''}${e.deferredApplied > 0.005 ? '<div><span class="badge" title="Incluye una pérdida diferida de una venta anterior">incluye diferida</span></div>' : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty small">Sin ventas este año</div>'}</div>
      ${fifo[year]?.blocked > 0.005 ? `<div class="card" style="margin-top:18px;border-color:var(--amber)"><b>Pérdidas no computables este año: ${money(fifo[year].blocked)}</b>
        <p class="small muted" style="margin:6px 0 0">Recompraste los mismos valores dentro de los 2 meses anteriores o posteriores a venderlos con pérdida (1 año en fondos no cotizados). Esas pérdidas no se pueden declarar ahora: se suman a las acciones recompradas y se computarán cuando las vendas.</p></div>` : ''}
      ${(() => { const trs = T.transfers.filter((x) => x.date.startsWith(year)); return trs.length ? `<div class="card" style="margin-top:18px"><div class="card-head"><h3>Traspasos ${year}</h3><span class="muted small">No tributan: la plusvalía se difiere al fondo de destino</span></div>
        <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Desde</th><th>Hacia</th><th class="r">Valor traspasado</th><th class="r">Coste que se hereda</th><th class="r">Plusvalía diferida</th></tr></thead><tbody>
        ${trs.map((x) => `<tr><td class="nowrap">${fdate(x.date)}</td><td>${assetCell(x.symbol, names[x.symbol] || x.symbol)}</td><td>${x.to.length ? x.to.map((d) => esc(names[d.symbol] || d.symbol)).join(', ') : '<span class="neg small">sin destino</span>'}</td>
          <td class="r">${money(x.valueBase)}</td><td class="r">${money(x.costBase)}</td><td class="r ${cls(x.valueBase - x.costBase)}">${money(x.valueBase - x.costBase, null, { sign: true })}</td></tr>`).join('')}
        </tbody></table></div></div>` : ''; })()}
      <div class="card" style="margin-top:18px"><div class="card-head"><h3>Dividendos ${year}</h3><span class="muted small">${divs.length} pagos</span></div>
        ${divs.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Activo</th><th class="r">Bruto</th><th class="r">Retención</th><th class="r">Neto</th></tr></thead><tbody>
        ${divs.map((e) => `<tr><td>${fdate(e.date)}</td><td>${assetCell(e.symbol, names[e.symbol] || e.symbol)}</td><td class="r">${money(e.grossBase)}</td><td class="r muted">${money(e.taxesBase)}</td><td class="r">${money(e.netBase)}${e.synthetic ? ' <span class="badge">auto</span>' : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty small">Sin dividendos este año</div>'}</div>`;
    el.querySelectorAll('[data-sale]').forEach((tr) => tr.onclick = () => saleDetail(sells[+tr.dataset.sale], names));
  };
  el.querySelector('#ysel').onchange = (e) => { year = e.target.value; drawYear(); };
  el.querySelector('#exp').onclick = () => {
    const rows = [['tipo', 'fecha', 'simbolo', 'nombre', 'cantidad', 'valor_transmision', 'valor_adquisicion', 'gastos', 'resultado', 'fechas_adquisicion', 'bruto', 'retencion', 'neto']];
    for (const e of T.sales.filter((x) => x.date.startsWith(year))) rows.push(['venta', e.date, e.symbol, names[e.symbol] || '', e.quantity, e.transmissionBase.toFixed(2), e.costBase.toFixed(2), e.feesBase.toFixed(2), e.gainBase.toFixed(2), e.lots.map((l) => l.date).join(' '), '', '', '']);
    for (const e of T.dividends.filter((x) => x.date.startsWith(year))) rows.push(['dividendo', e.date, e.symbol, names[e.symbol] || '', '', '', '', '', '', '', e.grossBase.toFixed(2), e.taxesBase.toFixed(2), e.netBase.toFixed(2)]);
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

function saleDetail(s, names) {
  modal({
    title: `Venta de ${esc(names[s.symbol] || s.symbol)} · ${fdate(s.date)}`, wide: true,
    body: `<p class="muted small" style="margin-top:0">Lotes consumidos por orden de compra (FIFO). El valor de adquisición incluye las comisiones de compra; el de transmisión descuenta las de venta.</p>
      <div class="table-wrap"><table><thead><tr><th>Fecha de compra</th><th class="r">Títulos</th><th class="r">Coste de adquisición</th></tr></thead><tbody>
      ${s.lots.map((l) => `<tr><td>${fdate(l.date)}</td><td class="r">${num(l.qty, 6)}</td><td class="r">${money(l.costBase)}</td></tr>`).join('')}
      ${s.uncovered ? `<tr><td class="neg">Sin compra registrada</td><td class="r neg">${num(s.uncovered, 6)}</td><td class="r neg">${money(0)}</td></tr>` : ''}
      </tbody></table></div>
      <div class="stack" style="gap:6px;margin-top:14px">
        <div class="summary-line"><span>Valor de transmisión</span><span class="mono">${money(s.transmissionBase)}</span></div>
        <div class="summary-line"><span>Gastos de venta</span><span class="mono">−${money(s.feesBase)}</span></div>
        <div class="summary-line"><span>Valor de adquisición</span><span class="mono">−${money(s.costBase)}</span></div>
        ${s.deferredApplied > 0.005 ? `<div class="summary-line"><span>Pérdida diferida de ventas anteriores</span><span class="mono">−${money(s.deferredApplied)}</span></div>` : ''}
        ${s.wash ? `<div class="summary-line"><span>Resultado económico</span><span class="mono ${cls(s.rawGainBase)}">${money(s.rawGainBase, null, { sign: true })}</span></div>
        <div class="summary-line"><span>Pérdida no computable (regla de los 2 meses)</span><span class="mono">+${money(s.wash.blockedBase)}</span></div>` : ''}
        <div class="summary-line"><b>Resultado ${s.wash ? 'declarable' : ''}</b><b class="mono ${cls(s.gainBase)}">${money(s.gainBase, null, { sign: true })}</b></div>
      </div>
      ${s.wash ? `<p class="small muted" style="margin-bottom:0">Se bloquea la pérdida de ${num(s.wash.blockedQty, 6)} títulos por las recompras del ${s.wash.by.map((b) => `${fdate(b.date)} (${num(b.qty, 6)})`).join(', ')}. Se computará cuando vendas esas acciones.</p>` : ''}`,
  });
}
