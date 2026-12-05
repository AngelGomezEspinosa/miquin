import { state, api, money, num, fdate, esc, TX_LABEL, assetCell, openTxForm, confirmDialog, invalidate, toast, selectedIds, emptyState, loadingHTML, debounce } from '../core.js';

export default async function transactions(el, params, stale) {
  el.innerHTML = loadingHTML('Cargando transacciones…');
  const ids = selectedIds();
  const rows = await api('/transactions' + (ids.length ? '?p=' + ids.join(',') : ''));
  if (stale()) return;
  const pfName = Object.fromEntries(state.portfolios.map((p) => [p.id, p]));
  const filter = { type: '', q: '', year: '' };
  const years = [...new Set(rows.map((r) => r.date.slice(0, 4)))].sort().reverse();
  const selected = new Set();

  el.innerHTML = `
    <div class="page-head"><div><h1>Transacciones</h1><p>${rows.length} movimientos registrados</p></div>
      <div class="row"><button class="btn danger" id="bulkDel" hidden>Eliminar seleccionadas</button><button class="btn primary" id="addTx">+ Añadir</button></div></div>
    <div class="card">
      <div class="row" style="margin-bottom:14px">
        <input id="fq" placeholder="Buscar por activo o nota…" style="max-width:280px">
        <select id="ft" style="max-width:180px"><option value="">Todos los tipos</option>${Object.entries(TX_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        <select id="fy" style="max-width:130px"><option value="">Todos los años</option>${years.map((y) => `<option>${y}</option>`).join('')}</select>
        <div class="spacer"></div><span class="muted small" id="fcount"></span>
      </div>
      <div id="txList"></div>
    </div>`;
  if (!rows.length) {
    el.querySelector('#txList').innerHTML = emptyState('Sin transacciones', 'Registra compras, ventas, dividendos, depósitos…');
  }
  const draw = () => {
    const q = filter.q.toLowerCase();
    const list = rows.filter((r) => (!filter.type || r.type === filter.type) && (!filter.year || r.date.startsWith(filter.year))
      && (!q || (r.symbol || '').toLowerCase().includes(q) || (r.asset_name || '').toLowerCase().includes(q) || (r.note || '').toLowerCase().includes(q)));
    el.querySelector('#fcount').textContent = `${list.length} resultados`;
    if (!rows.length) return;
    el.querySelector('#txList').innerHTML = `<div class="table-wrap"><table><thead><tr><th style="width:28px"><input type="checkbox" id="selAll"></th><th>Fecha</th><th>Tipo</th><th>Activo</th><th>Cartera</th><th class="r">Cantidad</th><th class="r">Precio</th><th class="r">Comis./Imp.</th><th class="r">Total</th></tr></thead><tbody>
      ${list.slice(0, 1000).map((r) => {
        const trade = r.type === 'buy' || r.type === 'sell';
        const total = r.type === 'buy' ? r.quantity * r.price + r.fees + r.taxes : r.type === 'sell' ? r.quantity * r.price - r.fees - r.taxes : (r.amount || 0) - (['dividend', 'interest'].includes(r.type) ? r.taxes || 0 : 0);
        const pf = pfName[r.portfolio_id];
        return `<tr class="click" data-id="${r.id}"><td><input type="checkbox" data-sel="${r.id}" ${selected.has(r.id) ? 'checked' : ''}></td>
          <td class="nowrap">${fdate(r.date)}</td><td><span class="badge ${r.type}">${TX_LABEL[r.type]}</span>${r.transfer ? ' <span class="badge" title="Traspaso entre fondos">traspaso</span>' : ''}</td>
          <td>${r.symbol ? assetCell(r.symbol, r.asset_name || r.symbol) : `<span class="muted">${esc(r.note || '—')}</span>`}</td>
          <td><span class="chip small"><span class="dot" style="background:${pf?.color}"></span>${esc(pf?.name || '')}</span></td>
          <td class="r">${trade ? num(r.quantity, 6) : ''}</td><td class="r">${trade ? money(r.price, r.currency) : ''}</td>
          <td class="r muted">${r.fees || r.taxes ? money((r.fees || 0) + (r.taxes || 0), r.currency) : ''}</td>
          <td class="r"><b>${money(total, r.currency)}</b></td></tr>`;
      }).join('')}</tbody></table></div>${list.length > 1000 ? '<p class="muted small">Mostrando las primeras 1000. Usa los filtros.</p>' : ''}`;
    el.querySelectorAll('tbody tr').forEach((tr) => tr.onclick = (e) => {
      if (e.target.matches('input')) return;
      openTxForm(rows.find((r) => r.id === +tr.dataset.id));
    });
    el.querySelectorAll('[data-sel]').forEach((cb) => cb.onchange = () => { cb.checked ? selected.add(+cb.dataset.sel) : selected.delete(+cb.dataset.sel); updBulk(); });
    el.querySelector('#selAll').onchange = (e) => { list.forEach((r) => e.target.checked ? selected.add(r.id) : selected.delete(r.id)); draw(); updBulk(); };
  };
  const updBulk = () => { const b = el.querySelector('#bulkDel'); b.hidden = !selected.size; b.textContent = `Eliminar ${selected.size} seleccionadas`; };
  el.querySelector('#fq').oninput = debounce((e) => { filter.q = e.target.value; draw(); }, 150);
  el.querySelector('#ft').onchange = (e) => { filter.type = e.target.value; draw(); };
  el.querySelector('#fy').onchange = (e) => { filter.year = e.target.value; draw(); };
  el.querySelector('#addTx').onclick = () => openTxForm();
  el.querySelector('#bulkDel').onclick = async () => {
    if (!(await confirmDialog(`¿Eliminar ${selected.size} transacciones?`))) return;
    await api('/transactions/bulk-delete', { method: 'POST', body: { ids: [...selected] } });
    toast('Eliminadas', 'ok'); invalidate(); window.dispatchEvent(new Event('data-changed'));
  };
  draw();
}
