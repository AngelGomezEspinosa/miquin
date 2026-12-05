import { api, money, pct, num, cls, esc, ic, loadingHTML, emptyState, toast, modal, colorFor, baseCur } from '../core.js';

/**
 * Picks the block that leaves the portfolio closest to its targets when the whole `amount` goes into it
 * (least sum of squared weight deviations). `values` and `weights` are parallel; weights add up to 1.
 */
export function pickBlock(values, weights, amount) {
  const a = amount > 0 ? amount : 1;
  const total = values.reduce((s, v) => s + v, 0) + a;
  let best = -1, bestErr = Infinity;
  for (let i = 0; i < values.length; i++) {
    if (!(weights[i] > 0)) continue;
    let err = 0;
    for (let j = 0; j < values.length; j++) err += ((values[j] + (j === i ? a : 0)) / total - weights[j]) ** 2;
    if (err < bestErr - 1e-15) { bestErr = err; best = i; }
  }
  return best;
}

/**
 * Best way to split `amount` among the blocks flagged in `allowed` (same criterion as pickBlock).
 * Each block gets max(0, gap - λ), with λ chosen so the parts add up to `amount`. Returns null if no block can take a part.
 */
export function splitAmount(values, weights, amount, allowed) {
  const total = values.reduce((s, v) => s + v, 0) + amount;
  const idx = values.map((_, i) => i).filter((i) => allowed[i] && weights[i] > 0);
  if (!idx.length || !(amount > 0)) return null;
  const gap = idx.map((i) => weights[i] * total - values[i]);
  const sorted = [...gap].sort((a, b) => b - a);
  let cum = 0, lambda = 0;
  for (let k = 0; k < sorted.length; k++) {
    cum += sorted[k];
    lambda = (cum - amount) / (k + 1);
    if (k === sorted.length - 1 || sorted[k + 1] <= lambda) break;
  }
  const parts = values.map(() => 0);
  idx.forEach((i, k) => { parts[i] = Math.max(0, gap[k] - lambda); });
  return roundParts(parts, amount);
}

/** Rounds to cents keeping the exact total (the remainder goes to the largest part). */
function roundParts(parts, amount) {
  const r = parts.map((x) => Math.round(x * 100) / 100);
  const big = r.indexOf(Math.max(...r));
  r[big] = Math.round((r[big] + amount - r.reduce((s, x) => s + x, 0)) * 100) / 100;
  return r;
}

const deviation = (values, weights, parts) => {
  const total = values.reduce((s, v, i) => s + v + parts[i], 0);
  return values.reduce((s, v, i) => s + ((v + parts[i]) / total - weights[i]) ** 2, 0);
};

/** Amount per block for the next contribution: all in one block, or split among the splittable ones if that fits better. */
export function allocate(values, weights, amount, allowed) {
  const k = pickBlock(values, weights, amount);
  const whole = values.map((_, i) => (i === k ? amount : 0));
  const split = splitAmount(values, weights, amount, allowed);
  if (!split || split.filter((x) => x > 0).length < 2) return whole;
  return deviation(values, weights, split) < deviation(values, weights, whole) - 1e-15 ? split : whole;
}

export default async function dca(el, params, stale) {
  el.innerHTML = loadingHTML();
  // Always the whole portfolio: the plan spans every broker, whatever is selected in the dashboard.
  const [o, saved] = await Promise.all([api('/overview'), api('/dca-plan')]);
  if (stale()) return;
  if (!o.holdings.length) { el.innerHTML = emptyState('Sin posiciones', 'Añade posiciones para planificar tus aportaciones.'); return; }
  let plan = { split: [], ...saved };
  const bySym = new Map(o.holdings.map((h) => [h.symbol, h]));

  el.innerHTML = `
    <div class="page-head"><div><h1>Próxima aportación</h1><p>Dónde invertir tu siguiente aportación periódica para acercarte a tu cartera objetivo, sin vender nada</p></div>
      <button class="btn" id="edit">${ic('sliders-horizontal', 'sm')} Editar plan</button></div>
    <div id="body"></div>`;
  const body = el.querySelector('#body');

  const draw = () => {
    const buckets = plan.buckets.filter((b) => b.target > 0);
    if (!buckets.length) {
      body.innerHTML = emptyState('Define tu cartera objetivo', 'Crea los bloques de tu plan (por ejemplo «MSCI World 50%») y asigna a cada uno tus activos.', '<button class="btn primary" id="start">Crear plan</button>');
      body.querySelector('#start').onclick = editPlan;
      return;
    }
    const amount = +localStorage.getItem('miquin.dcaAmount') || 0;
    const tsum = buckets.reduce((s, b) => s + b.target, 0);
    const values = buckets.map((b) => b.symbols.reduce((s, sym) => s + (bySym.get(sym)?.value || 0), 0));
    const weights = buckets.map((b) => b.target / tsum);
    const total = values.reduce((s, v) => s + v, 0);
    const splitSet = new Set(plan.split || []);
    const splitSyms = buckets.map((b) => b.symbols.filter((s) => splitSet.has(s)));
    const allowed = splitSyms.map((l) => l.length > 0);
    const after = total + amount;
    const assigned = new Set(buckets.flatMap((b) => b.symbols));
    const outside = o.holdings.filter((h) => !assigned.has(h.symbol));
    const parts = amount > 0 ? allocate(values, weights, amount, allowed) : values.map(() => 0);
    const isSplit = parts.filter((x) => x > 0).length > 1;
    const win = amount > 0 ? parts.findIndex((x) => x > 0) : pickBlock(values, weights, amount);
    // Following contributions of the same size, at today's prices.
    const sim = [...values], next = [];
    if (amount > 0) for (let i = 0; i < 6; i++) { const p = allocate(sim, weights, amount, allowed); p.forEach((x, j) => { sim[j] += x; }); next.push(p); }
    const w = buckets[win], wAssets = w.symbols.map((s) => bySym.get(s)).filter(Boolean);
    const cur = total ? values[win] / total : 0;
    const assetName = (s) => esc(bySym.get(s)?.name || s);

    const hero = isSplit ? `
        <div class="row" style="align-items:flex-start;gap:28px">
          ${amountField()}
          <div style="flex:1;min-width:260px">
            <div class="small muted">Reparte la aportación entre tus activos que lo admiten</div>
            ${buckets.map((b, i) => (parts[i] > 0 ? `<div class="list-item"><span class="chip" style="flex:1"><span class="dot" style="background:${colorFor(i)}"></span><b>${esc(b.name)}</b>
              <span class="small muted">${splitSyms[i].map(assetName).join(' · ')}${splitSyms[i].length > 1 ? ' — elige tú cuál' : ''}</span></span>
              <b class="mono">${money(parts[i])}</b><span class="mono small muted" style="width:56px;text-align:right">${pct(parts[i] / amount, { sign: false, digits: 0 })}</span></div>` : '')).join('')}
          </div>
        </div>
        <p class="muted" style="margin:16px 0 0">Repartir deja la cartera más cerca de tu objetivo que poner toda la aportación en un solo bloque.</p>` : `
        <div class="row" style="align-items:flex-end;gap:28px">
          ${amountField()}
          <div style="flex:1;min-width:260px">
            <div class="small muted">${amount > 0 ? 'Invierte la aportación íntegra en' : 'El bloque más alejado de su objetivo es'}</div>
            <div style="font-size:26px;font-weight:500;letter-spacing:-.02em;margin:4px 0"><span class="chip"><span class="dot" style="background:${colorFor(win)}"></span>${esc(w.name)}</span></div>
            <div class="small muted">${wAssets.length ? wAssets.map((h) => `${esc(h.name)} <span class="dim">(${money(h.value)})</span>`).join(' · ') : 'Aún no tienes ningún activo en este bloque'}${wAssets.length > 1 ? ' — elige tú cuál dentro del bloque' : ''}</div>
          </div>
        </div>
        <p class="muted" style="margin:16px 0 0">Ahora pesa ${pct(cur, { sign: false, digits: 1 })} frente a un objetivo de ${pct(weights[win], { sign: false, digits: 1 })}${amount > 0 ? `; con esta aportación pasará a ${pct((values[win] + amount) / after, { sign: false, digits: 1 })}` : ''}.
          ${amount > 0 && weights[win] * after - values[win] < amount - 0.5 ? `Solo le faltan ${money(Math.max(0, weights[win] * after - values[win]))} para estar en su objetivo, pero ponerlo todo aquí sigue siendo lo que mejor equilibra la cartera.` : ''}</p>
        ${!splitSet.size ? `<p class="small dim" style="margin:8px 0 0">¿Puedes invertir cualquier importe en algunos activos (fondos indexados, planes de ahorro)? Márcalos como «Admite reparto» en «Editar plan» y la aportación podrá repartirse entre ellos.</p>` : ''}`;

    body.innerHTML = `
      ${Math.abs(tsum - 100) > 0.01 ? `<div class="notice">${ic('info')} Tus objetivos suman ${num(tsum, 2)}%, no 100%. Se reparten en proporción (por ejemplo, ${num(buckets[0].target, 2)}% cuenta como ${pct(weights[0], { sign: false, digits: 1 })}). Ajusta los porcentajes en «Editar plan» si falta algún bloque.</div>` : ''}
      <div class="card">${hero}</div>
      <div class="card" style="margin-top:20px"><div class="card-head"><h3>Tu plan</h3><span class="small muted">Total en el plan: ${money(total)}</span></div>
        <div class="table-wrap"><table><thead><tr><th>Bloque</th><th>Activos</th><th class="r">Valor</th><th class="r">Peso actual</th><th class="r">Objetivo</th><th class="r">Desviación</th><th class="r">Para estar en objetivo</th>${amount > 0 ? '<th class="r">Aportar</th><th class="r">Peso tras aportar</th>' : ''}</tr></thead><tbody>
        ${buckets.map((b, i) => {
          const cw = total ? values[i] / total : 0, gap = weights[i] * after - values[i];
          return `<tr${parts[i] > 0 ? ' style="background:var(--card2)"' : ''}><td><span class="chip"><span class="dot" style="background:${colorFor(i)}"></span><b>${esc(b.name)}</b></span></td>
            <td class="small muted" style="max-width:320px">${b.symbols.map((s) => `${assetName(s)}${splitSet.has(s) ? ' <span class="pill" title="Admite reparto">reparto</span>' : ''}`).join(', ') || '—'}</td>
            <td class="r">${money(values[i])}</td><td class="r">${pct(cw, { sign: false, digits: 1 })}</td><td class="r">${pct(weights[i], { sign: false, digits: 1 })}</td>
            <td class="r ${cls(cw - weights[i])}">${pct(cw - weights[i], { digits: 1 })}</td>
            <td class="r">${Math.abs(gap) < 0.5 ? '<span class="dim">—</span>' : gap > 0 ? `<span class="pos">Faltan ${money(gap)}</span>` : `<span class="muted">Sobran ${money(-gap)}</span>`}</td>
            ${amount > 0 ? `<td class="r">${parts[i] > 0 ? `<b>${money(parts[i])}</b>` : '<span class="dim">—</span>'}</td><td class="r">${pct((values[i] + parts[i]) / after, { sign: false, digits: 1 })}</td>` : ''}</tr>`;
        }).join('')}
        </tbody></table></div>
        ${outside.length ? `<p class="small dim" style="margin-bottom:0">Fuera del plan (no cuentan para los pesos): ${outside.map((h) => `${esc(h.name)} (${money(h.value)})`).join(', ')}${o.summary.cash ? ` · Efectivo (${money(o.summary.cash)})` : ''}.</p>` : ''}
      </div>
      ${next.length ? `<div class="card" style="margin-top:20px"><div class="card-head"><h3>Siguientes aportaciones</h3><span class="small muted">Si sigues aportando ${money(amount)} cada vez y los precios no cambian</span></div>
        <div class="stack" style="gap:8px">${next.map((p, n) => `<div class="row" style="gap:8px 18px"><span class="dim mono">${n + 1}.</span>${p.map((x, k) => (x > 0 ? `<span class="chip"><span class="dot" style="background:${colorFor(k)}"></span>${esc(buckets[k].name)}${p.filter((y) => y > 0).length > 1 ? ` <span class="mono small muted">${money(x)}</span>` : ''}</span>` : '')).join('')}</div>`).join('')}</div>
        <p class="small dim" style="margin-bottom:0">Es orientativo: vuelve a consultarlo antes de cada aportación, porque los precios mueven los pesos.</p></div>` : ''}
      <p class="small dim">Usa los precios actuales convertidos a ${esc(o.base)} y todas tus carteras. No incluye comisiones ni impuestos.</p>`;
    const amt = body.querySelector('#amt');
    amt.onchange = () => { localStorage.setItem('miquin.dcaAmount', Math.max(0, +amt.value || 0)); draw(); };

    function amountField() {
      return `<label class="field" style="max-width:200px">Importe de la aportación (${esc(baseCur())})<input type="number" id="amt" min="0" step="any" placeholder="0" value="${amount || ''}"></label>`;
    }
  };

  function editPlan() {
    const rows = plan.buckets.map((b) => ({ ...b, symbols: [...b.symbols] }));
    if (!rows.length) rows.push({ name: '', target: 0, symbols: [] });
    const split = new Set(plan.split || []);
    modal({
      title: 'Editar plan de aportaciones', wide: true,
      body: '<div id="pl"></div>',
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Guardar plan</button>',
      onMount: (m, close) => {
        const pl = m.querySelector('#pl');
        const render = () => {
          const sum = rows.reduce((s, r) => s + (+r.target || 0), 0);
          const where = (sym) => rows.findIndex((r) => r.symbols.includes(sym));
          pl.innerHTML = `
            <div class="card-head"><h3>Bloques</h3><span class="small">Suma: <b class="${Math.abs(sum - 100) < 0.01 ? 'pos' : 'neg'}">${num(sum, 2)}%</b></span></div>
            <div class="table-wrap"><table><tbody>${rows.map((r, i) => `<tr><td><input data-n="${i}" value="${esc(r.name)}" placeholder="Nombre del bloque (p. ej. MSCI World)"></td>
              <td style="width:130px"><input type="number" min="0" max="100" step="0.1" data-t="${i}" value="${r.target || ''}" placeholder="%" style="text-align:right"></td>
              <td style="width:40px"><button class="x-btn" data-del="${i}" title="Eliminar bloque">${ic('trash-2', 'sm')}</button></td></tr>`).join('')}</tbody></table></div>
            <button class="btn sm" id="add" style="margin:10px 0 22px">${ic('plus', 'sm')} Añadir bloque</button>
            <div class="card-head"><h3>¿A qué bloque pertenece cada activo?</h3></div>
            <p class="small muted" style="margin-top:-6px">Marca «Admite reparto» en los activos en los que puedes invertir cualquier importe (fondos indexados, planes de ahorro…): la aportación podrá dividirse entre ellos. Los demás solo reciben la aportación entera.</p>
            <div class="table-wrap"><table><thead><tr><th>Activo</th><th class="r">Valor</th><th>Bloque</th><th class="r">Admite reparto</th></tr></thead><tbody>${o.holdings.map((h) => `<tr><td>${esc(h.name)} <span class="small dim">${esc(h.symbol)}</span></td><td class="r muted">${money(h.value)}</td>
              <td style="width:240px"><select data-s="${esc(h.symbol)}"><option value="-1">Fuera del plan</option>${rows.map((r, i) => `<option value="${i}" ${where(h.symbol) === i ? 'selected' : ''}>${esc(r.name || `Bloque ${i + 1}`)}</option>`).join('')}</select></td>
              <td class="r" style="width:120px"><input type="checkbox" data-split="${esc(h.symbol)}" ${split.has(h.symbol) ? 'checked' : ''}></td></tr>`).join('')}</tbody></table></div>`;
          pl.querySelectorAll('[data-n]').forEach((x) => x.onchange = () => { rows[+x.dataset.n].name = x.value; render(); });
          pl.querySelectorAll('[data-t]').forEach((x) => x.onchange = () => { rows[+x.dataset.t].target = +x.value || 0; render(); });
          pl.querySelectorAll('[data-del]').forEach((x) => x.onclick = () => { rows.splice(+x.dataset.del, 1); render(); });
          pl.querySelectorAll('[data-s]').forEach((x) => x.onchange = () => {
            for (const r of rows) r.symbols = r.symbols.filter((s) => s !== x.dataset.s);
            if (+x.value >= 0) rows[+x.value].symbols.push(x.dataset.s);
          });
          pl.querySelectorAll('[data-split]').forEach((x) => x.onchange = () => { x.checked ? split.add(x.dataset.split) : split.delete(x.dataset.split); });
          pl.querySelector('#add').onclick = () => { rows.push({ name: '', target: 0, symbols: [] }); render(); };
        };
        render();
        m.querySelector('#ok').onclick = async () => {
          try { plan = await api('/dca-plan', { method: 'PUT', body: { buckets: rows, split: [...split] } }); } catch (e) { return toast(e.message, 'err'); }
          toast('Plan guardado', 'ok'); close(); draw();
        };
      },
    });
  }
  el.querySelector('#edit').onclick = editPlan;
  draw();
}
