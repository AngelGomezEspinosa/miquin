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
      ${rentaCard(T.renta.find((r) => r.year === year), year === T.today.slice(0, 4), pf, names)}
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

const SECTION_LABEL = { acciones: 'Acciones cotizadas', iic: 'Fondos de inversión y ETFs (IIC)', cripto: 'Criptomonedas (otros elementos patrimoniales)', otros: 'Otros elementos patrimoniales' };
const BLOCK_LABEL = { cuentas: 'Cuentas en el extranjero', valores: 'Valores, fondos y ETFs', inmuebles: 'Inmuebles', cripto: 'Criptomonedas (Modelo 721)' };

function rentaCard(R, current, pf, names) {
  if (!R) return '';
  const line = (l, v, opts = {}) => `<div class="summary-line"><span>${l}</span><span class="mono ${opts.cls || ''}">${opts.raw ?? money(v, null, opts)}</span></div>`;
  const rc = R.rcm;
  const sections = Object.entries(R.gains).filter(([, g]) => g.count);
  const m = R.m720;
  return `<div class="card" style="margin-top:18px"><div class="card-head"><h3>Borrador para la Renta ${R.year}${current ? ' <span class="badge">año en curso, provisional</span>' : ''}</h3></div>
    <p class="small muted" style="margin-top:-6px">Orientativo, para ayudarte a revisar el borrador de Hacienda. Comprueba siempre las cifras con tus documentos fiscales y, si tienes dudas, con un asesor.</p>
    <div class="grid g2">
      <div>
        <h4 style="margin:6px 0 8px">Rendimientos del capital mobiliario</h4>
        ${line('Dividendos de empresas españolas', rc.dividendsES)}
        ${line('Dividendos extranjeros (bruto)', rc.dividendsForeign)}
        ${line('Intereses', rc.interest)}
        ${rc.custodyFees ? line('Gastos de administración y custodia', -rc.custodyFees) : ''}
        ${line('<b>Rendimiento neto</b>', R.rcmNet, { cls: cls(R.rcmNet) })}
        ${line('Retenciones en España', rc.withholdingES)}
        ${line('Retenciones en origen extranjeras', rc.withholdingForeign)}
        ${line('Deducción por doble imposición internacional', R.ddi)}
        ${rc.withholdingForeign > rc.ddi + 0.5 ? `<p class="small muted" style="margin:4px 0 0">${money(rc.withholdingForeign - rc.ddi)} retenidos por encima del 15 % del convenio no se deducen en España; puedes reclamarlos al país de origen.</p>` : ''}
      </div>
      <div>
        <h4 style="margin:6px 0 8px">Ganancias y pérdidas patrimoniales</h4>
        ${sections.length ? sections.map(([k, g]) => `<div style="margin-bottom:8px"><div class="small"><b>${SECTION_LABEL[k]}</b> <span class="muted">(${g.count} ${g.count === 1 ? 'venta' : 'ventas'})</span></div>
          ${line('Valor de transmisión', g.transmission)}${line('Valor de adquisición', g.acquisition)}${line('Resultado', g.result, { sign: true, cls: cls(g.result) })}</div>`).join('') : '<p class="muted small">Sin ventas este año.</p>'}
      </div>
    </div>
    <h4 style="margin:16px 0 8px">Base del ahorro y cuota estimada</h4>
    <div class="grid g2"><div>
      ${line('Saldo de ganancias y pérdidas', R.gainsNet, { sign: true, cls: cls(R.gainsNet) })}
      ${line('Saldo de rendimientos', R.rcmNet, { sign: true, cls: cls(R.rcmNet) })}
      ${R.applied.map((a) => line(`Compensa: ${esc(a.from)} → ${a.to}`, -a.amount)).join('')}
      ${line('<b>Base liquidable del ahorro</b>', R.base)}
    </div><div>
      ${line('Cuota íntegra del ahorro', R.quota)}
      ${line('− Deducción doble imposición', R.ddi)}
      ${line('− Retenciones ya pagadas', R.rcm.withholdingES)}
      ${line(`<b>${R.result >= 0 ? 'A pagar' : 'A devolver'} por esta parte</b>`, Math.abs(R.result), { cls: R.result >= 0 ? 'neg' : 'pos' })}
      ${R.carryForward.length ? `<p class="small muted" style="margin:6px 0 0">Saldos negativos pendientes para años siguientes: ${R.carryForward.map((c) => `${money(c.amount)} de ${c.kind} de ${c.year} (hasta ${c.expires})`).join('; ')}.</p>` : ''}
    </div></div>
    ${m ? `<h4 style="margin:16px 0 8px">Bienes en el extranjero a 31/12 (Modelo 720/721)</h4>
      ${Object.entries(m.blocks).filter(([, v]) => v > 0).map(([k, v]) => line(BLOCK_LABEL[k], v)).join('') || '<p class="small muted">Ninguna cartera marcada como «Extranjero» en Ajustes → Carteras.</p>'}
      ${m.required720.length || m.required721 ? `<p class="neg small" style="margin:6px 0 0"><b>Superas 50.000 € en: ${[...m.required720.map((k) => BLOCK_LABEL[k]), ...(m.required721 ? [BLOCK_LABEL.cripto] : [])].join(', ')}.</b> Debes presentar el Modelo ${m.required720.length ? '720' : ''}${m.required720.length && m.required721 ? ' y el ' : ''}${m.required721 ? '721' : ''} antes del 31 de marzo de ${+R.year + 1}, salvo que ya lo presentaras y ningún bloque haya subido más de 20.000 €.</p>`
        : Object.values(m.blocks).some((v) => v > 0) ? '<p class="small muted" style="margin:6px 0 0">Ningún bloque supera 50.000 €: no hace falta presentar el Modelo 720/721 por estos bienes.</p>' : ''}
      <p class="small dim" style="margin:6px 0 0">Para las cuentas se usa el saldo a 31/12; Hacienda pide también el saldo medio del último trimestre.</p>` : ''}
  </div>`;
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
