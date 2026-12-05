import {
  state, api, loadOverview, money, bigMoney, pct, num, chg, cls, fdate, fdateLong, esc, ic, loadingHTML, gqLine, barChart, downsample, logo,
  TYPE_LABEL, TYPE_PLURAL, SECTOR_LABEL, TX_LABEL, ASSET_TYPES, openTxForm, openAlertForm, modal, toast, invalidate, confirmDialog, today, seg, bindSeg, moneyPlain, debounce,
} from '../core.js';

const RANGES = [['1D', '1D'], ['1S', '7'], ['1M', '30'], ['YTD', 'ytd'], ['1A', '365'], ['5A', '1825'], ['Máx', 'max']];
const SECTOR_KEY = { realestate: 'Real Estate', consumer_cyclical: 'Consumer Cyclical', basic_materials: 'Basic Materials', consumer_defensive: 'Consumer Defensive', technology: 'Technology', communication_services: 'Communication Services', financial_services: 'Financial Services', utilities: 'Utilities', industrials: 'Industrials', energy: 'Energy', healthcare: 'Healthcare' };
const big = (v, cur) => (v == null ? '—' : money(v, cur, { compact: true }));

export default async function asset(el, [symbol, tabParam], stale) {
  el.innerHTML = loadingHTML('Cargando activo…');
  const [d, o] = await Promise.all([api('/assets/' + encodeURIComponent(symbol)), loadOverview().catch(() => null)]);
  if (stale()) return;
  const a = d.asset;
  const P = d.prices;
  const p = a.profile || {};
  const h = o?.holdings.find((x) => x.symbol === symbol) || o?.closed.find((x) => x.symbol === symbol);
  const last = P[P.length - 1]?.[1], prev = P[P.length - 2]?.[1];
  const dayChg = last && prev ? last / prev - 1 : null;
  const isFund = a.type === 'ETF' || a.type === 'FUND';
  const tabs = [['overview', 'Visión general'], ...(h || d.transactions.length ? [['position', 'Mi posición']] : []), ['dividends', 'Dividendos'], ['notes', 'Notas']];
  let tab = tabs.some(([k]) => k === tabParam) ? tabParam : 'overview';

  el.innerHTML = `
    <div class="crumbs"><a href="#/">Inversiones</a>${ic('chevron-right', 'sm')}<span>${esc(TYPE_PLURAL[a.type] || a.type)}</span>${ic('chevron-right', 'sm')}<b>${esc(a.name)}</b></div>
    <div class="card" style="padding-bottom:0">
      <div class="row" style="align-items:flex-start;justify-content:space-between">
        <div class="row" style="gap:16px;align-items:center">${logo(a.symbol, a.name, 'lg')}
          <div><h1 style="font-size:30px">${esc(a.name)}</h1>
            <div class="row" style="gap:12px;margin-top:4px"><span class="pill">${esc(TYPE_LABEL[a.type] || a.type)}</span>
            ${a.manual ? '<span class="muted small">Activo manual</span>' : `<span class="muted small">Ticker: <span style="color:var(--text)">${esc(a.symbol)}</span></span><button class="icon-btn" id="copySym" style="width:24px;height:24px" title="Copiar">${ic('copy', 'sm')}</button>`}
            ${a.exchange ? `<span class="muted small">${esc(a.exchange)}</span>` : ''}</div></div></div>
        <div class="row">
          ${a.manual ? '' : `<button class="btn sm" id="wl">${ic('star', 'sm')} ${d.inWatchlist ? 'En watchlist' : 'Watchlist'}</button>`}
          <button class="btn sm" id="alert" title="Avisarme cuando el precio llegue a un valor">${ic('bell', 'sm')} Alerta</button>
          <button class="btn sm" id="edit">${ic('pencil', 'sm')} Editar</button>
          <button class="btn sm primary" id="addTx">${ic('plus', 'sm')} Transacción</button>
        </div>
      </div>
      <div class="row" style="margin:16px 0 4px;gap:14px;align-items:baseline">${bigMoney(last, a.currency)} ${chg(dayChg, last && prev ? last - prev : null, { cur: a.currency })}
        <span class="muted small">${ic('calendar', 'sm')} ${P.length ? 'Último precio ' + fdateLong(P[P.length - 1][0]) : 'Sin cotización'}</span></div>
      <div class="tabs" style="margin:10px 0 0;border:0" id="aTabs">${tabs.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div>
    ${d.errors?.length ? `<div class="notice" style="margin-top:16px">${ic('info')} No se pudieron actualizar los datos de mercado (${esc(d.errors.map((e) => e.error).join(', '))}). Se muestran datos guardados.</div>` : ''}
    <div id="tabBody" style="margin-top:24px"></div>`;

  const body = el.querySelector('#tabBody');
  const renderTab = () => {
    el.querySelectorAll('#aTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    if (tab === 'overview') overview(body, d, a, p, h, isFund);
    else if (tab === 'position') position(body, d, a, h, o);
    else if (tab === 'dividends') dividendsTab(body, d, a, p, h);
    else notes(body, d, a);
  };
  el.querySelectorAll('#aTabs button').forEach((b) => b.onclick = () => { tab = b.dataset.t; history.replaceState(null, '', `#/asset/${encodeURIComponent(symbol)}/${tab}`); renderTab(); });
  renderTab();

  el.querySelector('#copySym')?.addEventListener('click', () => { navigator.clipboard?.writeText(a.symbol); toast('Ticker copiado'); });
  el.querySelector('#addTx').onclick = () => openTxForm(null, { symbol: a.symbol, name: a.name, currency: a.quoteCurrency || a.currency });
  el.querySelector('#wl')?.addEventListener('click', async (e) => {
    if (d.inWatchlist) await api('/watchlist/' + encodeURIComponent(symbol), { method: 'DELETE' });
    else await api('/watchlist', { method: 'POST', body: { symbol } });
    d.inWatchlist = !d.inWatchlist;
    e.currentTarget.innerHTML = `${ic('star', 'sm')} ${d.inWatchlist ? 'En watchlist' : 'Watchlist'}`;
    toast(d.inWatchlist ? 'Añadido a tu watchlist' : 'Quitado de tu watchlist');
  });
  el.querySelector('#edit').onclick = () => editAsset(a, d, symbol);
  el.querySelector('#alert').onclick = () => openAlertForm({ symbol, name: a.name, price: last });
}

// ---------------- tabs ----------------
function overview(body, d, a, p, h, isFund) {
  const P = d.prices;
  const last = P[P.length - 1]?.[1];
  const yAgo = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const y = P.filter(([dt]) => dt >= yAgo).map((x) => x[1]);
  const lo52 = a.meta?.low52 ?? (y.length ? Math.min(...y) : null), hi52 = a.meta?.high52 ?? (y.length ? Math.max(...y) : null);
  const posIn = (v, lo, hi) => (lo != null && hi != null && hi > lo ? Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100)) : 50);
  const r = p.ratings;
  const rTot = r ? r.strongBuy + r.buy + r.hold + r.sell + r.strongSell : 0;
  const fc = p.financialCurrency || a.currency;
  body.innerHTML = `<div class="grid g-main">
    <div class="stack">
      <div class="card"><div class="card-head" style="margin-bottom:4px"><h3>Precio</h3></div>
        <div class="row" style="justify-content:space-between;align-items:flex-end">
          <div><div id="pHero"></div><div id="pChg" style="margin-top:6px"></div></div><div id="rSeg">${seg(RANGES, a.manual ? 'max' : '1D')}</div></div>
        <div class="chart-box" style="margin-top:6px"><canvas id="pChart"></canvas></div>
        <div class="chart-foot">GRÁFICO POR <span class="wm">miquin</span><span id="pDate" style="float:right"></span></div></div>
      ${isFund && (p.holdings?.length || p.sectorWeights) ? `<div class="card"><div class="card-head"><h3>Composición del fondo</h3><span class="muted small">${p.stockPosition != null ? `Acciones ${pct(p.stockPosition, { sign: false, digits: 1 })} · Bonos ${pct(p.bondPosition || 0, { sign: false, digits: 1 })}` : ''}</span></div>
        <div class="grid g2"><div>${(p.holdings || []).map((x) => `<div class="list-item">${logo(x.symbol, x.name, 'sm')}<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.name)}</span><b class="mono">${pct(x.weight, { sign: false })}</b></div>`).join('') || '<div class="empty small">Sin datos</div>'}</div>
        <div class="chart-box sm"><canvas id="secChart"></canvas></div></div></div>` : ''}
      ${d.dividends.length ? `<div class="card"><div class="card-head"><h3>Dividendos históricos y previsiones</h3><a class="link" href="#" id="toDiv">Todos los datos sobre dividendos</a></div><div id="divYears"></div></div>` : ''}
      ${p.description ? `<div class="card"><div class="card-head"><h3>Información</h3></div><p class="desc" id="descTxt" style="margin:0">${esc(p.description.length > 420 ? p.description.slice(0, 420) + '…' : p.description)}</p>
        ${p.description.length > 420 ? '<div class="right"><button class="link-btn small" id="moreDesc" style="color:var(--muted)">Ver más</button></div>' : ''}
        <div class="grid g3" style="margin-top:16px;gap:12px">
          ${p.employees ? `<div><div class="muted small">Empleados</div><div style="margin-top:4px">${num(p.employees, 0)}</div></div>` : ''}
          ${a.industry ? `<div><div class="muted small">Industria</div><div style="margin-top:4px">${esc(a.industry)}</div></div>` : ''}
          ${a.sector ? `<div><div class="muted small">Sector</div><div style="margin-top:4px">${esc(SECTOR_LABEL[a.sector] || a.sector)}</div></div>` : ''}
          ${a.country ? `<div><div class="muted small">País</div><div style="margin-top:4px">${esc(a.country)}</div></div>` : ''}
          ${p.family ? `<div><div class="muted small">Gestora</div><div style="margin-top:4px">${esc(p.family)}</div></div>` : ''}
          ${p.category ? `<div><div class="muted small">Categoría</div><div style="margin-top:4px">${esc(p.category)}</div></div>` : ''}
          ${p.website ? `<div><div class="muted small">Web</div><div style="margin-top:4px"><a href="${esc(p.website)}" target="_blank" rel="noopener" style="text-decoration:underline">${esc(p.website.replace(/^https?:\/\/(www\.)?/, ''))}</a></div></div>` : ''}
        </div></div>` : ''}
    </div>
    <div class="stack">
      ${a.manual ? '' : `<div class="card"><div class="card-head"><h3>${isFund ? 'Datos del fondo' : 'Finanzas'}</h3></div><div class="kpi-grid">
        ${isFund ? `
          <div class="k"><div class="l">Patrimonio</div><div class="v">${big(p.totalAssets, a.currency)}</div></div>
          <div class="k"><div class="l">TER</div><div class="v">${p.expenseRatio != null ? pct(p.expenseRatio, { sign: false }) : '—'}</div></div>
          <div class="k"><div class="l">Rent. dividendo</div><div class="v">${p.dividendYield != null ? pct(p.dividendYield, { sign: false }) : '—'}</div></div>
          <div class="k"><div class="l">Beta (3a)</div><div class="v">${num(p.beta, 2)}</div></div>
          ${p.returns && Object.values(p.returns).some((v) => v) ? Object.entries({ ytd: 'YTD', oneYear: '1 año', threeYear: '3 años (anual)', fiveYear: '5 años (anual)' }).filter(([k]) => p.returns[k] != null).map(([k, l]) => `<div class="k"><div class="l">${l}</div><div class="v ${cls(p.returns[k])}">${pct(p.returns[k])}</div></div>`).join('') : ''}`
        : `
          <div class="k"><div class="l">Capitalización</div><div class="v">${big(p.marketCap, a.currency)}</div></div>
          <div class="k"><div class="l">BPA (TTM)</div><div class="v">${p.eps != null ? money(p.eps, fc) : '—'}</div></div>
          <div class="k"><div class="l">Free float</div><div class="v">${p.floatShares ? num(p.floatShares / 1e9, 2) + ' mil M' : '—'}</div></div>
          <div class="k"><div class="l">PER (TTM)</div><div class="v">${num(p.pe, 2)}</div></div>
          <div class="k"><div class="l">Ingresos (TTM)</div><div class="v">${big(p.revenue, fc)}</div></div>
          <div class="k"><div class="l">EBITDA (TTM)</div><div class="v">${big(p.ebitda, fc)}</div></div>
          <div class="k"><div class="l">Flujo de caja libre</div><div class="v">${big(p.freeCashflow, fc)}</div></div>
          <div class="k"><div class="l">Margen neto</div><div class="v">${p.profitMargin != null ? pct(p.profitMargin, { sign: false }) : '—'}</div></div>
          <div class="k"><div class="l">Rent. dividendo</div><div class="v">${p.dividendYield != null ? pct(p.dividendYield, { sign: false }) : '—'}</div></div>
          <div class="k"><div class="l">Beta</div><div class="v">${num(p.beta, 2)}</div></div>`}
      </div></div>
      <div class="card"><div class="card-head"><h3>Precios</h3></div>
        ${P.length > 1 ? `<div class="muted small">Último día</div><div class="row mono" style="justify-content:space-between;margin-top:4px"><span>${money(Math.min(P[P.length - 2][1], last), a.currency)}</span><span>${money(Math.max(P[P.length - 2][1], last), a.currency)}</span></div>
          <div class="range-bar"><i style="left:clamp(30px, ${posIn(last, Math.min(P[P.length - 2][1], last), Math.max(P[P.length - 2][1], last))}%, calc(100% - 30px))"></i></div>` : ''}
        <div class="muted small" style="margin-top:16px">Periodo de 52 semanas</div><div class="row mono" style="justify-content:space-between;margin-top:4px"><span>${money(lo52, a.currency)}</span><span>${money(hi52, a.currency)}</span></div>
        <div class="range-bar"><i style="left:clamp(30px, ${posIn(last, lo52, hi52)}%, calc(100% - 30px))"></i></div>
      </div>`}
      ${rTot ? `<div class="card"><div class="card-head"><h3>Calificación de los analistas</h3></div>
        <p style="margin:0 0 8px">${p.targetPrice ? `El precio objetivo es <b>${money(p.targetPrice, fc)}</b>` : 'Consenso del mercado'}${p.analystCount ? ` y la acción ha sido analizada por <b>${p.analystCount}</b> analistas.` : '.'}</p>
        ${[['Comprar', r.strongBuy + r.buy, 'var(--green)'], ['Mantener', r.hold, 'var(--text)'], ['Vender', r.sell + r.strongSell, 'var(--red)']].map(([l, n, c]) => `<div class="rating-row"><span>${l}</span><div class="bar-track" style="height:6px"><div class="bar-fill" style="width:${(n / rTot) * 100}%;background:${c}"></div></div><span class="right">${n}</span></div>`).join('')}
        ${p.targetPrice && last ? `<div class="small muted" style="margin-top:6px">Potencial: <span class="${cls(p.targetPrice / last - 1)}">${pct(p.targetPrice / last - 1)}</span></div>` : ''}</div>` : ''}
      ${p.exDividendDate || p.earningsDate || p.dividendDate ? `<div class="card"><div class="card-head"><h3>Próximas fechas</h3></div><dl class="kv">
        ${p.exDividendDate ? `<dt>Fecha ex-dividendo</dt><dd>${fdateLong(p.exDividendDate)}</dd>` : ''}
        ${p.dividendDate ? `<dt>Pago de dividendo</dt><dd>${fdateLong(p.dividendDate)}</dd>` : ''}
        ${p.earningsDate ? `<dt>Resultados</dt><dd>${fdateLong(p.earningsDate)}</dd>` : ''}</dl></div>` : ''}
      <div class="card"><div class="card-head"><h3>Identificador</h3></div><dl class="kv">
        ${a.manual ? '' : `<dt>Ticker principal</dt><dd>${esc(a.symbol)}</dd>`}
        ${a.isin ? `<dt>ISIN</dt><dd>${esc(a.isin)}</dd>` : ''}
        <dt>Divisa</dt><dd>${esc(a.quoteCurrency || a.currency)}</dd>
        ${a.exchange ? `<dt>Mercado</dt><dd>${esc(a.exchange)}</dd>` : ''}</dl>
        ${d.splits.length ? `<p class="small muted" style="margin:12px 0 0">Splits: ${d.splits.map(([dt, rr]) => `${fdate(dt)} (${num(rr, 4)}:1)`).join(', ')}</p>` : ''}</div>
    </div></div>`;

  // price chart
  let chart, intraday = null;
  const setHero = (v, base, label) => {
    body.querySelector('#pHero').innerHTML = bigMoney(v, a.currency, { cls: 'md' });
    body.querySelector('#pChg').innerHTML = chg(base ? v / base - 1 : null, base ? v - base : null, { cur: a.currency });
    body.querySelector('#pDate').textContent = label || '';
  };
  const txDates = new Map(d.transactions.filter((t) => t.type === 'buy' || t.type === 'sell').map((t) => [t.date, t.type]));
  const draw = async (rg) => {
    chart?.destroy();
    const canvas = body.querySelector('#pChart');
    if (rg === '1D') {
      if (!intraday) { try { intraday = await api('/intraday/' + encodeURIComponent(a.symbol)); } catch { intraday = { times: [], values: [] }; } }
      const I = intraday;
      if (!I.values.length) { body.querySelector('#rSeg button[data-r="30"]')?.click(); return; }
      const lastV = I.values[I.values.length - 1];
      setHero(lastV, I.prevClose);
      chart = gqLine(canvas, {
        labels: I.times.map((t) => new Date(t).toISOString().slice(0, 16)), values: I.values, baseline: I.prevClose, yFmt: (v) => moneyPlain(v, a.currency),
        onHover: (i) => (i == null ? setHero(lastV, I.prevClose) : setHero(I.values[i], I.prevClose, new Date(I.times[i]).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }))),
      });
      return;
    }
    if (!P.length) return;
    const lastDate = P[P.length - 1][0];
    const from = rg === 'max' ? '0' : rg === 'ytd' ? lastDate.slice(0, 4) + '-01-01' : new Date(Date.parse(lastDate) - +rg * 86400000).toISOString().slice(0, 10);
    let i0 = P.findIndex(([dt]) => dt >= from);
    i0 = Math.max(0, i0 > 0 ? i0 - 1 : 0);
    const pts = P.slice(i0);
    const ds = downsample(pts.map((x) => x[0]), [pts.map((x) => x[1])], 600);
    const base = pts[0][1], lastV = pts[pts.length - 1][1];
    setHero(lastV, base);
    chart = gqLine(canvas, {
      labels: ds.dates, values: ds.arrays[0], baseline: base, yFmt: (v) => moneyPlain(v, a.currency),
      onHover: (i) => (i == null ? setHero(lastV, base) : setHero(ds.arrays[0][i], base, fdateLong(ds.dates[i]) + (txDates.has(ds.dates[i]) ? ' · ' + TX_LABEL[txDates.get(ds.dates[i])] : ''))),
    });
  };
  draw(a.manual ? 'max' : '1D');
  bindSeg(body, '#rSeg', 'r', draw);

  if (body.querySelector('#secChart')) {
    const sw = Object.entries(p.sectorWeights || {}).sort((x, y2) => y2[1] - x[1]);
    barChart(body.querySelector('#secChart'), { horizontal: true, grid: false, labels: sw.map(([k]) => SECTOR_LABEL[SECTOR_KEY[k] || k] || k), datasets: [{ label: 'Peso', data: sw.map(([, v]) => v), color: '#4f72f0' }], yFmt: (v) => pct(v, { sign: false, digits: 0 }) });
  }
  if (body.querySelector('#divYears')) {
    const byY = {};
    for (const [dt, v] of d.dividends) byY[dt.slice(0, 4)] = (byY[dt.slice(0, 4)] || 0) + v;
    const ys = Object.keys(byY).sort().slice(-8);
    const nowY = today().slice(0, 4);
    body.querySelector('#divYears').innerHTML = `<p class="muted small" style="margin:-6px 0 12px">${esc(a.name)} ha distribuido ${money(byY[nowY] || 0, a.currency)} por acción en ${nowY}${p.exDividendDate && p.exDividendDate >= today() ? `. Próxima fecha ex-dividendo: ${fdateLong(p.exDividendDate)}` : ''}.</p>
      <div class="table-wrap"><table><tbody><tr>${ys.map((yy) => `<td class="right" style="border:0"><div class="muted small">${yy}</div></td>`).join('')}</tr>
      <tr>${ys.map((yy) => `<td class="right mono" style="border:0">${money(byY[yy], a.currency, { digits: 3 })}</td>`).join('')}</tr>
      <tr>${ys.map((yy, i) => { const g = i ? byY[yy] / byY[ys[i - 1]] - 1 : null; return `<td class="right mono small ${cls(g)}" style="border:0">${g == null || yy === nowY ? '-' : pct(g, { digits: 1 })}</td>`; }).join('')}</tr></tbody></table></div>`;
    body.querySelector('#toDiv').onclick = (e) => { e.preventDefault(); document.querySelector('#aTabs button[data-t="dividends"]').click(); };
  }
  body.querySelector('#moreDesc')?.addEventListener('click', (e) => { body.querySelector('#descTxt').textContent = p.description; e.target.remove(); });
}

function position(body, d, a, h, o) {
  body.innerHTML = `<div class="grid g-main"><div class="stack">
    ${h ? `<div class="card"><div class="card-head"><h3>Tu posición</h3>${h.portfolios?.length ? `<span class="muted small">${h.portfolios.map((id) => esc(state.portfolios.find((x) => x.id === id)?.name || '')).join(', ')}</span>` : ''}</div>
      <div class="row" style="justify-content:space-between;align-items:flex-end;margin-bottom:18px"><div><div class="muted small">Valor actual</div>${bigMoney(h.value, null, { cls: 'md' })}</div>
        <div class="right"><div class="muted small">Retorno total</div>${chg(h.totalReturnPct, h.totalReturnBase)}</div></div>
      <div class="kpi-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <div class="k"><div class="l">Cantidad</div><div class="v">${num(h.qty, 6)}</div></div>
        <div class="k"><div class="l">Precio medio de compra</div><div class="v">${a.quoteCurrency ? money(h.qty > 0 ? h.costBase / h.qty : null) : money(h.avgPrice, a.currency)}</div></div>
        <div class="k"><div class="l">Peso en la cartera</div><div class="v">${pct(h.weight, { sign: false })}</div></div>
        <div class="k"><div class="l">Coste de adquisición</div><div class="v">${money(h.costBase)}</div></div>
        <div class="k"><div class="l">Plusvalía latente</div><div class="v ${cls(h.unrealizedBase)}">${money(h.unrealizedBase, null, { sign: true })}</div></div>
        <div class="k"><div class="l">Rentabilidad latente</div><div class="v ${cls(h.unrealizedPct)}">${pct(h.unrealizedPct)}</div></div>
        <div class="k"><div class="l">Ganancias realizadas</div><div class="v ${cls(h.realizedBase)}">${money(h.realizedBase, null, { sign: true })}</div></div>
        <div class="k"><div class="l">Dividendos cobrados</div><div class="v">${money(h.dividendsBase)}</div></div>
        <div class="k"><div class="l">Comisiones</div><div class="v">${money(h.feesBase)}</div></div>
        ${h.forwardDividend ? `<div class="k"><div class="l">Dividendo previsto 12m</div><div class="v">${money(h.forwardDividend)}</div></div><div class="k"><div class="l">Rent. sobre coste</div><div class="v">${pct(h.yieldOnCost, { sign: false })}</div></div>` : ''}
        ${h.ter ? `<div class="k"><div class="l">Coste anual (TER)</div><div class="v">${money(h.annualCost)}</div></div>` : ''}
        <div class="k"><div class="l">En cartera desde</div><div class="v">${fdate(h.firstDate)}</div></div>
      </div></div>` : ''}
    <div class="card"><div class="card-head"><h3>Transacciones</h3><button class="btn sm" id="addTx2">${ic('plus', 'sm')} Añadir</button></div>
      ${d.transactions.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Cartera</th><th class="r">Cantidad</th><th class="r">Precio / importe</th><th class="r">Total</th></tr></thead><tbody>
      ${d.transactions.map((t) => { const total = t.type === 'buy' ? t.quantity * t.price + (t.fees || 0) + (t.taxes || 0) : t.type === 'sell' ? t.quantity * t.price - (t.fees || 0) - (t.taxes || 0) : (t.amount || 0) - (t.taxes || 0);
        return `<tr class="click" data-tx="${t.id}"><td>${fdate(t.date)}</td><td><span class="badge ${t.type}">${TX_LABEL[t.type]}</span></td><td class="small muted">${esc(state.portfolios.find((x) => x.id === t.portfolio_id)?.name || '')}</td>
        <td class="r mono">${t.quantity ? num(t.quantity, 6) : ''}</td><td class="r mono">${money(t.price ?? t.amount, t.currency || a.currency)}</td><td class="r mono">${money(total, t.currency || a.currency)}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<div class="empty small">Sin transacciones</div>'}</div>
  </div><div class="stack">
    ${h && o ? `<div class="card"><div class="card-head"><h3>Rendimiento de la posición</h3></div>${['1D', '1W', '1M', 'YTD', '1Y', 'MAX'].map((k) => { const pp = k === 'MAX' ? { pct: h.totalReturnPct, abs: h.totalReturnBase } : h.periods?.[k];
      return `<div class="list-item"><span style="flex:1">${{ '1D': '1 día', '1W': '1 semana', '1M': '1 mes', YTD: 'Año actual', '1Y': '1 año', MAX: 'Desde la compra' }[k]}</span>${pp ? chg(pp.pct, pp.abs) : '—'}</div>`; }).join('')}</div>` : ''}
    ${a.manual ? `<div class="card"><div class="card-head"><h3>Valoraciones</h3></div>
      <div class="row" style="margin-bottom:12px"><input type="date" id="vDate" value="${today()}" style="flex:1"><input type="number" step="any" id="vPrice" placeholder="Valor por unidad" style="flex:1"><button class="btn primary sm" id="vAdd">Añadir</button></div>
      ${[...d.prices].reverse().map(([dt, v]) => `<div class="list-item"><span style="flex:1">${fdateLong(dt)}</span><span class="mono">${money(v, a.currency)}</span><button class="x-btn" data-vdel="${dt}">${ic('trash-2', 'sm')}</button></div>`).join('') || '<div class="muted small">Sin valoraciones: se usa el precio de compra.</div>'}</div>` : ''}
  </div></div>`;
  body.querySelectorAll('[data-tx]').forEach((tr) => tr.onclick = () => openTxForm({ ...d.transactions.find((t) => t.id === +tr.dataset.tx), asset_name: a.name }));
  body.querySelector('#addTx2').onclick = () => openTxForm(null, { symbol: a.symbol, name: a.name, currency: a.quoteCurrency || a.currency });
  body.querySelector('#vAdd')?.addEventListener('click', async () => {
    try {
      await api(`/assets/${encodeURIComponent(a.symbol)}/prices`, { method: 'POST', body: { date: body.querySelector('#vDate').value, price: body.querySelector('#vPrice').value } });
      invalidate(); window.dispatchEvent(new Event('hashchange'));
    } catch (e) { toast(e.message, 'err'); }
  });
  body.querySelectorAll('[data-vdel]').forEach((b) => b.onclick = async () => {
    await api(`/assets/${encodeURIComponent(a.symbol)}/prices/${b.dataset.vdel}`, { method: 'DELETE' });
    invalidate(); window.dispatchEvent(new Event('hashchange'));
  });
}

function dividendsTab(body, d, a, p, h) {
  if (!d.dividends.length) { body.innerHTML = '<div class="card empty"><h3>Sin dividendos</h3><p>Este activo no ha repartido dividendos (o los acumula).</p></div>'; return; }
  const byY = {};
  for (const [dt, v] of d.dividends) byY[dt.slice(0, 4)] = (byY[dt.slice(0, 4)] || 0) + v;
  const ys = Object.keys(byY).sort();
  const full = ys.filter((yy) => yy < today().slice(0, 4));
  const cagr = (n) => (full.length > n && byY[full[full.length - 1 - n]] > 0 ? Math.pow(byY[full[full.length - 1]] / byY[full[full.length - 1 - n]], 1 / n) - 1 : null);
  let streak = 0;
  for (let i = full.length - 1; i > 0 && byY[full[i]] >= byY[full[i - 1]] * 0.999; i--) streak++;
  const freq = d.dividends.filter(([dt]) => dt.startsWith(full[full.length - 1] || '')).length;
  body.innerHTML = `<div class="grid g4">
      <div class="card kpi"><div class="l">Rentabilidad por dividendo</div><div class="v">${p.dividendYield != null ? pct(p.dividendYield, { sign: false }) : '—'}</div><div class="s">Media 5 años ${p.fiveYearAvgYield != null ? num(p.fiveYearAvgYield, 2) + ' %' : '—'}</div></div>
      <div class="card kpi"><div class="l">Dividendo anual por acción</div><div class="v">${money(p.dividendRate ?? byY[full[full.length - 1]], a.currency)}</div><div class="s">${freq ? `${freq} pagos al año` : ''}</div></div>
      <div class="card kpi"><div class="l">Crecimiento (CAGR)</div><div class="v ${cls(cagr(5))}">${cagr(5) != null ? pct(cagr(5)) : '—'}</div><div class="s">3 años ${cagr(3) != null ? pct(cagr(3)) : '—'} · 10 años ${cagr(10) != null ? pct(cagr(10)) : '—'}</div></div>
      <div class="card kpi"><div class="l">Años de crecimiento seguidos</div><div class="v">${streak}</div><div class="s">Payout ${p.payoutRatio != null ? pct(p.payoutRatio, { sign: false }) : '—'}</div></div>
    </div>
    <div class="grid g-main" style="margin-top:24px"><div class="card"><div class="card-head"><h3>Dividendo por acción y año</h3><span class="muted small">${esc(a.currency)}</span></div><div class="chart-box"><canvas id="dvChart"></canvas></div></div>
      <div class="card"><div class="card-head"><h3>Historial de pagos</h3></div><div style="max-height:360px;overflow:auto">${[...d.dividends].reverse().map(([dt, v]) => `<div class="list-item"><span style="flex:1">${fdateLong(dt)}</span><span class="mono">${money(v, a.currency, { digits: 4 })}</span>${h?.qty ? `<span class="mono muted small" style="width:90px;text-align:right">${money(v * h.qty, a.currency)}</span>` : ''}</div>`).join('')}</div></div></div>`;
  const yy = ys.slice(-20);
  barChart(body.querySelector('#dvChart'), { labels: yy, datasets: [{ label: 'Dividendo/acción', data: yy.map((x) => byY[x]), backgroundColor: yy.map((x) => (x === today().slice(0, 4) ? '#2b3f99' : '#4f72f0')) }], yFmt: (v) => num(v, 3) });
}

function notes(body, d, a) {
  body.innerHTML = `<div class="card"><div class="card-head"><h3>Mis notas sobre ${esc(a.name)}</h3><span class="muted small" id="nState">Se guardan automáticamente</span></div>
    <textarea id="notesTxt" rows="14" placeholder="Tesis de inversión, motivos de compra, precios objetivo, ideas…">${esc(d.notes || '')}</textarea></div>`;
  const save = debounce(async (v) => {
    await api(`/assets/${encodeURIComponent(a.symbol)}/notes`, { method: 'PUT', body: { notes: v } });
    body.querySelector('#nState').textContent = 'Guardado';
  }, 600);
  body.querySelector('#notesTxt').oninput = (e) => { body.querySelector('#nState').textContent = 'Guardando…'; d.notes = e.target.value; save(e.target.value); };
}

function editAsset(a, d, symbol) {
  modal({
    title: 'Editar activo',
    body: `<div class="form-grid">
      <label class="field full">Nombre<input id="eName" value="${esc(a.userName || '')}" placeholder="${esc(a.name)}"></label>
      <label class="field">Tipo<select id="eType"><option value="">Automático (${esc(TYPE_LABEL[a.type] || a.type)})</option>${ASSET_TYPES.map((t) => `<option value="${t}" ${a.userType === t ? 'selected' : ''}>${TYPE_LABEL[t]}</option>`).join('')}</select></label>
      <label class="field">ISIN<input id="eIsin" value="${esc(a.isin || '')}"></label>
      <label class="field">Sector<select id="eSector"><option value="">Automático${a.sector && !a.userSector ? ' (' + esc(SECTOR_LABEL[a.sector] || a.sector) + ')' : ''}</option>${Object.entries(SECTOR_LABEL).map(([k, v]) => `<option value="${k}" ${a.userSector === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="field">País<input id="eCountry" value="${esc(a.userCountry || '')}" placeholder="${esc(a.country || 'p. ej. United States, Spain…')}" list="countries"></label>
      ${a.manual ? `<label class="field">Divisa<input id="eCur" value="${esc(a.currency)}" maxlength="3"></label>` : ''}
      <datalist id="countries">${['United States', 'Spain', 'Germany', 'France', 'United Kingdom', 'Netherlands', 'Switzerland', 'Ireland', 'Italy', 'Japan', 'China', 'Canada', 'Australia', 'Mexico', 'Brazil'].map((c) => `<option>${c}</option>`).join('')}</datalist>
    </div>${a.manual && !d.transactions.length ? '<button class="btn danger" id="eDel" style="margin-top:16px">Eliminar activo</button>' : ''}`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="eSave">Guardar</button>',
    onMount: (m, close) => {
      m.querySelector('#eSave').onclick = async () => {
        await api('/assets/' + encodeURIComponent(symbol), { method: 'PUT', body: {
          userName: m.querySelector('#eName').value, userType: m.querySelector('#eType').value, userSector: m.querySelector('#eSector').value,
          userCountry: m.querySelector('#eCountry').value, isin: m.querySelector('#eIsin').value, currency: m.querySelector('#eCur')?.value?.toUpperCase(),
        } });
        close(); invalidate(); toast('Activo actualizado'); window.dispatchEvent(new Event('hashchange'));
      };
      m.querySelector('#eDel')?.addEventListener('click', async () => {
        if (!(await confirmDialog('¿Eliminar este activo manual?'))) return;
        await api('/assets/' + encodeURIComponent(symbol), { method: 'DELETE' });
        close(); location.hash = '#/settings';
      });
    },
  });
}
