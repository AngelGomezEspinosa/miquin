import { api, money, pct, cls, esc, loadingHTML, assetCell, assetSearch, sparkline, toast, TYPE_LABEL } from '../core.js';

export default async function watchlist(el, params, stale) {
  el.innerHTML = `
    <div class="page-head"><div><h1>Lista de seguimiento</h1><p>Vigila activos que te interesan sin tenerlos en cartera</p></div></div>
    <div class="card"><div class="row" style="margin-bottom:14px"><div class="search-wrap" id="wlAdd" style="max-width:420px"></div></div><div id="wl">${loadingHTML()}</div></div>`;
  assetSearch(el.querySelector('#wlAdd'), {
    placeholder: '+ Añadir activo a seguimiento…',
    onSelect: async (r) => {
      await api('/watchlist', { method: 'POST', body: { symbol: r.symbol, asset: { name: r.name, type: r.type, exchange: r.exchange } } });
      toast(`${r.symbol} añadido`, 'ok');
      el.querySelector('#wlAdd input').value = '';
      load();
    },
  });
  const load = async () => {
    const list = await api('/watchlist');
    if (stale()) return;
    const box = el.querySelector('#wl');
    if (!list.length) { box.innerHTML = '<div class="empty">Tu lista está vacía. Busca un activo arriba para añadirlo.</div>'; return; }
    box.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Activo</th><th class="r">Precio</th><th class="r">Hoy</th><th class="r">1 año</th><th>Rango 52 sem.</th><th class="r">Rent. div.</th><th>3 meses</th><th></th></tr></thead><tbody>
      ${list.map((w) => {
        const pos = w.high52 && w.low52 && w.price ? ((w.price - w.low52) / (w.high52 - w.low52 || 1)) * 100 : null;
        return `<tr class="click" data-s="${esc(w.symbol)}"><td>${assetCell(w.symbol, w.name, `${w.symbol} · ${TYPE_LABEL[w.type] || w.type || ''}`)}</td>
        <td class="r"><b>${money(w.price, w.currency)}</b></td><td class="r ${cls(w.change)}">${pct(w.change)}</td><td class="r ${cls(w.change1y)}">${pct(w.change1y)}</td>
        <td>${pos != null ? `<div class="small muted row" style="gap:6px;flex-wrap:nowrap">${money(w.low52, w.currency, { compact: true })}<div class="range52"><i style="left:${Math.max(0, Math.min(100, pos))}%"></i></div>${money(w.high52, w.currency, { compact: true })}</div>` : ''}</td>
        <td class="r">${w.dividendYield ? pct(w.dividendYield, { sign: false }) : '—'}</td>
        <td>${sparkline(w.spark)}</td><td class="r"><button class="x-btn" data-del="${esc(w.symbol)}" title="Quitar">✕</button></td></tr>`;
      }).join('')}</tbody></table></div>`;
    box.querySelectorAll('tr[data-s]').forEach((tr) => tr.onclick = (e) => { if (!e.target.closest('button')) location.hash = '#/asset/' + encodeURIComponent(tr.dataset.s); });
    box.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => { await api('/watchlist/' + encodeURIComponent(b.dataset.del), { method: 'DELETE' }); load(); });
  };
  load();
}
