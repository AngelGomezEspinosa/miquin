import { api, loadOverview, money, pct, num, cls, esc, loadingHTML, assetCell, emptyState, toast, TYPE_LABEL, colorFor } from '../core.js';

export default async function rebalance(el, params, stale) {
  el.innerHTML = loadingHTML();
  const [o, targets, alerts] = await Promise.all([loadOverview(), api('/targets'), api('/alerts')]);
  const driftAlert = alerts.find((a) => a.kind === 'drift');
  if (stale()) return;
  if (!o.holdings.length) { el.innerHTML = emptyState('Sin posiciones', 'Añade posiciones para planificar el rebalanceo.'); return; }
  let mode = localStorage.getItem('miquin.rbMode') || 'asset';
  const t = { ...targets };

  el.innerHTML = `
    <div class="page-head"><div><h1>Rebalanceo</h1><p>Define tu asignación objetivo y calcula qué comprar o vender</p></div>
      <div class="row"><div class="seg" id="modeSeg"><button data-m="asset">Por activo</button><button data-m="type">Por tipo</button></div><button class="btn primary" id="save">Guardar objetivos</button></div></div>
    <div class="card">
      <div class="row" style="margin-bottom:16px">
        <label class="field" style="max-width:220px">Nueva aportación a invertir<input type="number" id="cash" min="0" step="any" placeholder="0"></label>
        <label class="check" style="margin-top:18px"><input type="checkbox" id="buyOnly"> Solo compras (sin vender)</label>
        <div class="spacer"></div>
        <div id="sumInfo" class="muted"></div>
        <button class="btn sm" id="eq">Repartir a partes iguales</button><button class="btn sm" id="cur">Usar pesos actuales</button>
      </div>
      <div id="tbl"></div>
      <div class="row" style="margin-top:14px;gap:10px"><span class="small">Avisarme en la campana si algún objetivo se desvía más de</span>
        <input type="number" id="driftTh" min="0.5" step="0.5" style="width:80px" value="${driftAlert?.threshold ?? ''}" placeholder="5"><span class="small">puntos</span>
        <button class="btn sm" id="driftSave">${driftAlert ? 'Actualizar alerta' : 'Crear alerta'}</button>${driftAlert ? '<button class="btn sm danger" id="driftDel">Quitar</button>' : ''}</div>
    </div>`;

  const groups = () => {
    if (mode === 'asset') return o.holdings.map((h) => ({ key: h.symbol, name: h.name, sub: TYPE_LABEL[h.type] || h.type, value: h.value, price: h.priceBase }));
    const m = new Map();
    for (const h of o.holdings) {
      const g = m.get(h.type) || { key: 'type:' + h.type, name: TYPE_LABEL[h.type] || h.type, sub: '', value: 0 };
      g.value += h.value; m.set(h.type, g);
    }
    return [...m.values()].sort((a, b) => b.value - a.value);
  };
  const draw = () => {
    el.querySelectorAll('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
    const rows = groups();
    const cash = +el.querySelector('#cash').value || 0;
    const buyOnly = el.querySelector('#buyOnly').checked;
    const total = rows.reduce((s, r) => s + r.value, 0) + cash;
    const tsum = rows.reduce((s, r) => s + (+t[r.key] || 0), 0);
    el.querySelector('#sumInfo').innerHTML = `Suma objetivos: <b class="${Math.abs(tsum - 100) < 0.01 ? 'pos' : 'neg'}">${num(tsum, 2)}%</b>`;
    // trades
    let trades = rows.map((r) => {
      const tw = (+t[r.key] || 0) / 100;
      return { ...r, tw, cw: r.value / (total - cash || 1), diff: tw * total - r.value };
    });
    if (buyOnly) {
      // Distribute only the new cash, proportionally to how underweight each position is.
      const need = trades.reduce((s, x) => s + Math.max(0, x.diff), 0);
      trades = trades.map((x) => ({ ...x, diff: x.diff > 0 && need > 0 ? (x.diff / need) * cash : 0 }));
    }
    el.querySelector('#tbl').innerHTML = `<div class="table-wrap"><table><thead><tr><th>${mode === 'asset' ? 'Activo' : 'Tipo'}</th><th class="r">Valor actual</th><th class="r">Peso actual</th><th class="r" style="width:120px">Objetivo %</th><th class="r">Desviación</th><th class="r">Operación</th>${mode === 'asset' ? '<th class="r">Unidades aprox.</th>' : ''}</tr></thead><tbody>
      ${trades.map((x, i) => `<tr><td>${mode === 'asset' ? assetCell(x.key, x.name, x.sub) : `<span class="chip"><span class="dot" style="background:${colorFor(i)}"></span>${esc(x.name)}</span>`}</td>
        <td class="r">${money(x.value)}</td><td class="r">${pct(x.cw, { sign: false, digits: 1 })}</td>
        <td class="r"><input type="number" min="0" max="100" step="0.1" data-k="${esc(x.key)}" value="${t[x.key] ?? ''}" placeholder="0" style="text-align:right;padding:6px 8px"></td>
        <td class="r ${cls(x.cw - x.tw)}">${t[x.key] ? pct(x.cw - x.tw, { digits: 1 }) : '—'}</td>
        <td class="r">${Math.abs(x.diff) > 0.5 && (t[x.key] || buyOnly) ? `<b class="${cls(x.diff)}">${x.diff > 0 ? 'Comprar' : 'Vender'} ${money(Math.abs(x.diff))}</b>` : '<span class="dim">—</span>'}</td>
        ${mode === 'asset' ? `<td class="r muted">${x.price && Math.abs(x.diff) > 0.5 ? num(Math.abs(x.diff) / x.price, 4) : ''}</td>` : ''}</tr>`).join('')}
      </tbody></table></div><p class="small dim">El cálculo usa los precios actuales convertidos a ${o.base}. No incluye comisiones ni impuestos.</p>`;
    el.querySelectorAll('[data-k]').forEach((inp) => inp.onchange = () => { t[inp.dataset.k] = inp.value === '' ? undefined : +inp.value; draw(); });
  };
  el.querySelectorAll('#modeSeg button').forEach((b) => b.onclick = () => { mode = b.dataset.m; localStorage.setItem('miquin.rbMode', mode); draw(); });
  el.querySelector('#cash').oninput = draw;
  el.querySelector('#buyOnly').onchange = draw;
  el.querySelector('#eq').onclick = () => { const r = groups(); r.forEach((x) => t[x.key] = +(100 / r.length).toFixed(2)); draw(); };
  el.querySelector('#cur').onclick = () => { const r = groups(); const tot = r.reduce((s, x) => s + x.value, 0); r.forEach((x) => t[x.key] = +((x.value / tot) * 100).toFixed(2)); draw(); };
  el.querySelector('#save').onclick = async () => {
    const clean = Object.fromEntries(Object.entries(t).filter(([, v]) => v > 0));
    await api('/targets', { method: 'PUT', body: clean });
    toast('Objetivos guardados', 'ok');
  };
  el.querySelector('#driftSave').onclick = async () => {
    try {
      await api('/alerts', { method: 'POST', body: { kind: 'drift', threshold: el.querySelector('#driftTh').value || 5 } });
      toast('Alerta de desviación guardada (usa los objetivos guardados)', 'ok');
      window.dispatchEvent(new Event('hashchange'));
    } catch (e) { toast(e.message, 'err'); }
  };
  el.querySelector('#driftDel')?.addEventListener('click', async () => { await api('/alerts/' + driftAlert.id, { method: 'DELETE' }); window.dispatchEvent(new Event('hashchange')); });
  draw();
}
