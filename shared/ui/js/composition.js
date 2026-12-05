// Portfolio composition explorer: several chart types, per-category toggles and per-asset inclusion filter.
import { money, pct, esc, ic, label, colorFor, makeChart, cssVar, moneyPlain, logo, TYPE_PLURAL, displaySymbol } from './core.js';

const DIMS = [
  ['type', 'Tipo de activo'], ['asset', 'Activos'], ['sector', 'Sector'], ['region', 'Región'],
  ['country', 'País'], ['currency', 'Divisa'], ['portfolio', 'Cartera'], ['company', 'Empresas (look-through)'],
];
const VIEWS = [['donut', 'chart-pie', 'Donut'], ['bars', 'list', 'Barras'], ['treemap', 'layout-dashboard', 'Mapa'], ['rings', 'target', 'Anillos'], ['table', 'file-text', 'Tabla']];
const COLOR_BY = [['category', 'Categoría'], ['1D', 'Hoy'], ['1M', '1 mes'], ['YTD', 'Año'], ['MAX', 'Total']];

const load = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

/**
 * Renders the composition explorer into `el`.
 * opts: { compact, storageKey, dims (subset of DIM keys), title, link }
 */
export function compositionWidget(el, o, opts = {}) {
  const A = o.allocation;
  if (!A?.parts?.length) { el.innerHTML = '<div class="empty small">Sin posiciones</div>'; return; }
  const key = 'miquin.comp.' + (opts.storageKey || 'main');
  const dims = DIMS.filter(([k]) => !opts.dims || opts.dims.includes(k));
  const st = { dim: dims[0][0], view: 'donut', colorBy: 'category', excluded: [], hidden: {}, ...(load(key) || {}) };
  if (!dims.some(([k]) => k === st.dim)) st.dim = dims[0][0];
  const persist = () => save(key, st);
  const holdingBy = Object.fromEntries(o.holdings.map((h) => [h.symbol, h]));
  const nameOf = (dim, k) => (dim === 'asset' ? (holdingBy[k]?.name || k) : dim === 'company' ? (A.companies?.[k]?.name || k) : label(dim, k));
  const parts = A.parts;
  const totalAll = parts.reduce((s, p) => s + p.value, 0);

  el.innerHTML = `
    <div class="comp-head">
      <div class="tabs ${opts.compact ? 'sm' : ''}" data-r="dims" style="margin-bottom:12px">${dims.map(([k, l]) => `<button data-d="${k}">${opts.compact && k === 'type' ? 'Activos' : opts.compact && k === 'asset' ? 'Posiciones' : l}</button>`).join('')}</div>
      <div class="row" style="justify-content:space-between;margin-bottom:12px;gap:8px">
        <div class="seg" data-r="views">${VIEWS.filter(([v]) => !opts.compact || v !== 'table').map(([v, icon, l]) => `<button data-v="${v}" title="${l}">${ic(icon, 'sm')}${opts.compact ? '' : ' ' + l}</button>`).join('')}</div>
        <div class="row" style="gap:6px">
          <select data-r="colorBy" style="width:auto;padding:6px 8px;font-size:12.5px" title="Color del mapa">${COLOR_BY.map(([v, l]) => `<option value="${v}">Color: ${l}</option>`).join('')}</select>
          <div style="position:relative"><button class="btn sm" data-r="assetsBtn">${ic('sliders-horizontal', 'sm')} <span></span></button></div>
        </div>
      </div>
    </div>
    <div data-r="body"></div>
    <div class="row small muted" data-r="foot" style="justify-content:space-between;margin-top:12px"></div>`;
  const $ = (r) => el.querySelector(`[data-r="${r}"]`);
  let chart = null;

  const included = () => parts.filter((p) => !st.excluded.includes(p.symbol));
  /** Aggregates the chosen dimension over the included assets. */
  const aggregate = (dim) => {
    const m = new Map();
    for (const p of included()) for (const [k, v] of Object.entries(p.dims[dim] || {})) {
      const e = m.get(k) || { key: k, value: 0, assets: [] };
      e.value += v; e.assets.push({ symbol: p.symbol, name: p.name, value: v });
      m.set(k, e);
    }
    return [...m.values()].filter((x) => x.value > 1e-6).sort((a, b) => b.value - a.value);
  };
  // Stable colors per category regardless of filters.
  const colorMap = {};
  const colorOf = (dim, k) => {
    colorMap[dim] ||= Object.fromEntries((A[dim] || aggregateAll(dim)).map((x, i) => [x.key, colorFor(i)]));
    return colorMap[dim][k] || '#94a3b8';
  };
  const aggregateAll = (dim) => {
    const m = new Map();
    for (const p of parts) for (const [k, v] of Object.entries(p.dims[dim] || {})) m.set(k, (m.get(k) || 0) + v);
    return [...m].map(([key, value]) => ({ key, value })).sort((a, b) => b.value - a.value);
  };
  const retColor = (r) => {
    if (r == null || !Number.isFinite(r)) return '#3a3a3c';
    const a = Math.min(1, Math.abs(r) / (st.colorBy === '1D' ? 0.03 : st.colorBy === '1M' ? 0.08 : 0.3));
    return r >= 0 ? `rgba(60,207,127,${0.25 + a * 0.75})` : `rgba(242,70,61,${0.25 + a * 0.75})`;
  };
  const assetReturn = (sym) => {
    const h = holdingBy[sym];
    if (!h) return null;
    return st.colorBy === 'MAX' ? h.totalReturnPct : h.periods?.[st.colorBy]?.pct;
  };

  const draw = () => {
    chart?.destroy(); chart = null;
    el.querySelectorAll('[data-r="dims"] button').forEach((b) => b.classList.toggle('on', b.dataset.d === st.dim));
    el.querySelectorAll('[data-r="views"] button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.view));
    $('colorBy').value = st.colorBy;
    $('colorBy').hidden = st.view !== 'treemap' || !['asset', 'company'].includes(st.dim);
    const inc = included();
    $('assetsBtn').querySelector('span').textContent = st.excluded.length ? `${inc.length} de ${parts.length} activos` : 'Todos los activos';
    $('assetsBtn').classList.toggle('primary', st.excluded.length > 0);

    const all = aggregate(st.dim);
    const hidden = new Set(st.hidden[st.dim] || []);
    const shown = all.filter((x) => !hidden.has(x.key));
    const shownTotal = shown.reduce((s, x) => s + x.value, 0);
    const body = $('body');
    const legend = (compactList) => `<div class="legend comp-legend">${all.map((x) => {
      const off = hidden.has(x.key);
      return `<label class="li" style="cursor:pointer;${off ? 'opacity:.45' : ''}"><input type="checkbox" data-k="${esc(x.key)}" ${off ? '' : 'checked'}>
        <span class="dot" style="background:${colorOf(st.dim, x.key)}"></span>
        ${st.dim === 'asset' ? logo(x.key === 'Efectivo' ? 'M:cash' : x.key, nameOf(st.dim, x.key), 'sm') : ''}
        <span class="k">${esc(nameOf(st.dim, x.key))}</span>
        ${compactList ? '' : `<span class="muted mono small">${money(x.value)}</span>`}
        <span style="width:62px;text-align:right" class="mono">${off ? '—' : pct(x.value / (shownTotal || 1), { sign: false, digits: 1 })}</span></label>`;
    }).join('')}</div>
      ${all.length > 1 ? `<div class="row small" style="gap:12px;margin-top:6px"><button class="link-btn" data-r="catAll">Mostrar todas</button><button class="link-btn" data-r="catNone">Ocultar todas</button></div>` : ''}`;

    if (!all.length) body.innerHTML = '<div class="empty small">No hay datos para esta vista con los activos seleccionados.</div>';
    else if (st.view === 'table') body.innerHTML = tableView(all, hidden, shownTotal);
    else {
      const chartBox = st.view === 'treemap' ? `<div class="treemap" data-r="tm" style="height:${opts.compact ? 300 : 420}px"></div>`
        : st.view === 'bars' ? `<div class="chart-box" style="height:${Math.max(180, shown.length * 30 + 30)}px"><canvas data-r="cv"></canvas></div>`
        : `<div class="donut-center" style="height:${opts.compact ? 270 : 320}px"><canvas data-r="cv"></canvas><div class="center"><div><div class="l">${st.excluded.length || hidden.size ? 'Selección' : 'Valor de la cartera'}</div><div class="v">${money(shownTotal)}</div></div></div></div>`;
      body.innerHTML = opts.compact || st.view === 'treemap' || st.view === 'bars'
        ? `${chartBox}<div style="margin-top:14px">${legend(opts.compact)}</div>`
        : `<div class="donut-wrap" style="grid-template-columns:340px minmax(0,1fr)">${chartBox}<div>${legend(false)}</div></div>`;
      if (st.view === 'donut') chart = donut($('cv'), shown);
      else if (st.view === 'bars') chart = bars($('cv'), shown, shownTotal);
      else if (st.view === 'rings') chart = rings($('cv'), shown);
      else treemap($('tm'), shown, shownTotal);
    }
    $('foot').innerHTML = `<span>Mostrando <b style="color:var(--text)" class="money">${money(shownTotal)}</b> · ${pct(shownTotal / (totalAll || 1), { sign: false, digits: 1 })} del total de tu cartera</span>
      ${opts.link ? `<a class="link" href="${opts.link}" style="color:var(--text)">Ver más</a>` : ''}`;
    // events
    body.querySelectorAll('[data-k]').forEach((cb) => cb.onchange = () => {
      const set = new Set(st.hidden[st.dim] || []);
      cb.checked ? set.delete(cb.dataset.k) : set.add(cb.dataset.k);
      st.hidden[st.dim] = [...set]; persist(); draw();
    });
    body.querySelector('[data-r="catAll"]')?.addEventListener('click', () => { st.hidden[st.dim] = []; persist(); draw(); });
    body.querySelector('[data-r="catNone"]')?.addEventListener('click', () => { st.hidden[st.dim] = all.map((x) => x.key); persist(); draw(); });
    body.querySelectorAll('[data-open]').forEach((r) => r.onclick = () => { const d = body.querySelector(`[data-detail="${r.dataset.open}"]`); if (d) d.hidden = !d.hidden; });
    body.querySelectorAll('[data-asset]').forEach((r) => r.onclick = (e) => { e.stopPropagation(); if (r.dataset.asset !== '__cash') location.hash = '#/asset/' + encodeURIComponent(r.dataset.asset); });
  };

  // ---------- views ----------
  const donut = (canvas, items) => makeChart(canvas, {
    type: 'doughnut',
    data: { labels: items.map((x) => nameOf(st.dim, x.key)), datasets: [{ data: items.map((x) => x.value), backgroundColor: items.map((x) => colorOf(st.dim, x.key)), borderColor: cssVar('--card'), borderWidth: 3, hoverOffset: 4 }] },
    options: { responsive: true, maintainAspectRatio: false, cutout: '78%', onClick: (e, els) => drill(items[els[0]?.index]),
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (it) => ` ${moneyPlain(it.raw)} (${pct(it.raw / items.reduce((s, x) => s + x.value, 0), { sign: false, digits: 1 })})` } } } },
  });
  const bars = (canvas, items, total) => makeChart(canvas, {
    type: 'bar',
    data: { labels: items.map((x) => nameOf(st.dim, x.key)), datasets: [{ label: 'Peso', data: items.map((x) => x.value / (total || 1)), backgroundColor: items.map((x) => colorOf(st.dim, x.key)), borderRadius: 2, maxBarThickness: 22 }] },
    options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, onClick: (e, els) => drill(items[els[0]?.index]),
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (it) => ` ${pct(it.raw, { sign: false, digits: 1 })} · ${moneyPlain(items[it.dataIndex].value)}` } } },
      scales: { x: { grid: { color: cssVar('--border') }, border: { display: false }, ticks: { callback: (v) => pct(v, { sign: false, digits: 0 }) } }, y: { grid: { display: false }, ticks: { color: cssVar('--text'), autoSkip: false } } } },
  });
  /** Two rings: categories inside, the assets that make them up outside. */
  const rings = (canvas, items) => {
    const outer = [], outerColors = [], outerLabels = [];
    for (const x of items) {
      const base = colorOf(st.dim, x.key);
      x.assets.sort((a, b) => b.value - a.value).forEach((a, i) => {
        outer.push(a.value); outerLabels.push(`${nameOf(st.dim, x.key)} › ${a.name}`);
        outerColors.push(shade(base, 0.15 + (i % 4) * 0.12));
      });
    }
    const total = items.reduce((s, x) => s + x.value, 0);
    return makeChart(canvas, {
      type: 'doughnut',
      data: { datasets: [
        { data: outer, backgroundColor: outerColors, borderColor: cssVar('--card'), borderWidth: 1.5, labels: outerLabels },
        { data: items.map((x) => x.value), backgroundColor: items.map((x) => colorOf(st.dim, x.key)), borderColor: cssVar('--card'), borderWidth: 2, labels: items.map((x) => nameOf(st.dim, x.key)) },
      ] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '45%',
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (it) => ` ${it.dataset.labels[it.dataIndex]}: ${moneyPlain(it.raw)} (${pct(it.raw / total, { sign: false, digits: 1 })})` } } } },
    });
  };
  const treemap = (box, items, total) => {
    const W = box.clientWidth || 600, H = box.clientHeight || 400;
    const rects = squarify(items.map((x) => ({ ...x, v: x.value })), 0, 0, W, H);
    box.innerHTML = rects.map((r) => {
      const isAsset = st.dim === 'asset' || st.dim === 'company';
      const sym = st.dim === 'company' ? A.companies?.[r.key]?.symbol : r.key;
      const ret = isAsset && st.colorBy !== 'category' ? assetReturn(sym) : null;
      const bg = isAsset && st.colorBy !== 'category' ? retColor(ret) : colorOf(st.dim, r.key);
      const big = r.w > 70 && r.h > 38;
      return `<div class="tm-cell" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;background:${bg}" title="${esc(nameOf(st.dim, r.key))}: ${moneyPlain(r.value)} (${pct(r.value / total, { sign: false, digits: 1 })})"
        ${st.dim === 'asset' ? `data-asset="${esc(r.key)}"` : ''}>${big ? `<b>${esc(st.dim === 'asset' ? displaySymbol(r.key) === 'Manual' ? nameOf('asset', r.key) : r.key : nameOf(st.dim, r.key))}</b>
        <span>${pct(r.value / total, { sign: false, digits: 1 })}${ret != null ? ` · ${pct(ret, { digits: 1 })}` : ''}</span>${r.h > 64 && r.w > 110 ? `<span class="money">${moneyPlain(r.value)}</span>` : ''}` : ''}</div>`;
    }).join('');
  };
  const tableView = (all, hidden, shownTotal) => `<div class="table-wrap"><table><thead><tr><th></th><th>${DIMS.find(([k]) => k === st.dim)[1]}</th><th class="r">Valor</th><th class="r">% selección</th><th class="r">% cartera</th><th class="r">Activos</th><th style="width:22%"></th></tr></thead><tbody>
    ${all.map((x, i) => {
      const off = hidden.has(x.key);
      return `<tr class="click" data-open="${i}" style="${off ? 'opacity:.45' : ''}"><td style="width:28px"><input type="checkbox" data-k="${esc(x.key)}" ${off ? '' : 'checked'} onclick="event.stopPropagation()"></td>
        <td><span class="chip"><span class="dot" style="background:${colorOf(st.dim, x.key)}"></span>${esc(nameOf(st.dim, x.key))}</span></td>
        <td class="r mono">${money(x.value)}</td><td class="r mono">${off ? '—' : pct(x.value / (shownTotal || 1), { sign: false, digits: 1 })}</td>
        <td class="r mono muted">${pct(x.value / (totalAll || 1), { sign: false, digits: 1 })}</td><td class="r muted">${x.assets.length} ${ic('chevron-down', 'sm')}</td>
        <td><div class="bar-track"><div class="bar-fill" style="width:${(x.value / all[0].value) * 100}%;background:${colorOf(st.dim, x.key)}"></div></div></td></tr>
        <tr data-detail="${i}" hidden><td></td><td colspan="6" style="padding-top:0">${x.assets.sort((a, b) => b.value - a.value).map((a) => `<div class="list-item" data-asset="${esc(a.symbol)}" style="cursor:pointer;padding:6px 0">${a.symbol === '__cash' ? '' : logo(a.symbol, a.name, 'sm')}<span style="flex:1">${esc(a.name)}</span><span class="mono small">${money(a.value)}</span><span class="mono small muted" style="width:70px;text-align:right">${pct(a.value / x.value, { sign: false, digits: 1 })}</span></div>`).join('')}</td></tr>`;
    }).join('')}</tbody></table></div>`;

  /** Clicking a category in the chart shows which assets make it up. */
  const drill = (item) => {
    if (!item || st.dim === 'asset') { if (item && st.dim === 'asset' && item.key !== 'Efectivo') location.hash = '#/asset/' + encodeURIComponent(item.key); return; }
    st.view = 'table'; persist(); draw();
    const i = aggregate(st.dim).findIndex((x) => x.key === item.key);
    const d = el.querySelector(`[data-detail="${i}"]`); if (d) d.hidden = false;
  };

  // ---------- asset filter panel ----------
  const openAssets = (btn) => {
    document.querySelectorAll('.comp-assets').forEach((x) => x.remove());
    const pop = document.createElement('div');
    pop.className = 'menu-pop comp-assets';
    pop.style.cssText = 'width:340px;max-height:460px;overflow:auto;padding:10px';
    const groups = {};
    for (const p of parts) (groups[p.type] ||= []).push(p);
    const render = () => {
      pop.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:8px"><b>Activos incluidos</b><span class="small muted">${parts.length - st.excluded.length}/${parts.length}</span></div>
        <div class="row small" style="gap:12px;margin-bottom:8px"><button class="link-btn" data-a="all">Todos</button><button class="link-btn" data-a="none">Ninguno</button><button class="link-btn" data-a="liquid">Solo cotizados</button></div>
        ${Object.entries(groups).map(([t, list]) => `<div class="group-head" style="padding:10px 2px 4px"><label class="check"><input type="checkbox" data-g="${t}" ${list.every((p) => !st.excluded.includes(p.symbol)) ? 'checked' : ''}> ${esc(TYPE_PLURAL[t] || t)}</label><span class="mono">${money(list.reduce((s, p) => s + p.value, 0))}</span></div>
          ${list.map((p) => `<label class="check" style="padding:6px 2px;justify-content:space-between"><span class="chip"><input type="checkbox" data-s="${esc(p.symbol)}" ${st.excluded.includes(p.symbol) ? '' : 'checked'}>
            ${p.symbol === '__cash' ? '' : logo(p.symbol, p.name, 'sm')}<span style="max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.name)}</span></span><span class="mono small muted">${pct(p.value / totalAll, { sign: false, digits: 1 })}</span></label>`).join('')}`).join('')}`;
      const set = (fn) => { fn(); persist(); render(); draw(); };
      pop.querySelectorAll('[data-s]').forEach((cb) => cb.onchange = () => set(() => { st.excluded = cb.checked ? st.excluded.filter((x) => x !== cb.dataset.s) : [...st.excluded, cb.dataset.s]; }));
      pop.querySelectorAll('[data-g]').forEach((cb) => cb.onchange = () => set(() => {
        const syms = groups[cb.dataset.g].map((p) => p.symbol);
        st.excluded = cb.checked ? st.excluded.filter((x) => !syms.includes(x)) : [...new Set([...st.excluded, ...syms])];
      }));
      pop.querySelector('[data-a="all"]').onclick = () => set(() => { st.excluded = []; });
      pop.querySelector('[data-a="none"]').onclick = () => set(() => { st.excluded = parts.map((p) => p.symbol); });
      pop.querySelector('[data-a="liquid"]').onclick = () => set(() => { st.excluded = parts.filter((p) => !holdingBy[p.symbol] || holdingBy[p.symbol].manual).map((p) => p.symbol); });
    };
    render();
    btn.parentElement.appendChild(pop);
    setTimeout(() => {
      const close = (e) => { if (!pop.contains(e.target) && e.target !== btn) { pop.remove(); document.removeEventListener('mousedown', close); } };
      document.addEventListener('mousedown', close);
    });
  };

  el.querySelectorAll('[data-r="dims"] button').forEach((b) => b.onclick = () => { st.dim = b.dataset.d; persist(); draw(); });
  el.querySelectorAll('[data-r="views"] button').forEach((b) => b.onclick = () => { st.view = b.dataset.v; persist(); draw(); });
  $('colorBy').onchange = (e) => { st.colorBy = e.target.value; persist(); draw(); };
  $('assetsBtn').onclick = (e) => { e.stopPropagation(); openAssets(e.currentTarget); };
  draw();
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1, 7), 16);
  const mix = (c) => Math.round(c + (255 - c) * amt);
  return `rgb(${mix(n >> 16)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}

/** Squarified treemap layout (Bruls et al.). items: [{v}] sorted desc. */
function squarify(items, x, y, w, h) {
  const total = items.reduce((s, i) => s + i.v, 0);
  if (!total || !items.length) return [];
  const scale = (w * h) / total;
  const nodes = items.map((i) => ({ ...i, area: i.v * scale }));
  const out = [];
  let rect = { x, y, w, h };
  const worst = (row, side) => {
    const s = row.reduce((a, n) => a + n.area, 0);
    const max = Math.max(...row.map((n) => n.area)), min = Math.min(...row.map((n) => n.area));
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  const layoutRow = (row) => {
    const s = row.reduce((a, n) => a + n.area, 0);
    if (rect.w >= rect.h) {
      const cw = s / rect.h; let cy = rect.y;
      for (const n of row) { const ch = n.area / cw; out.push({ ...n, x: rect.x, y: cy, w: cw, h: ch }); cy += ch; }
      rect = { x: rect.x + cw, y: rect.y, w: rect.w - cw, h: rect.h };
    } else {
      const ch = s / rect.w; let cx = rect.x;
      for (const n of row) { const cw = n.area / ch; out.push({ ...n, x: cx, y: rect.y, w: cw, h: ch }); cx += cw; }
      rect = { x: rect.x, y: rect.y + ch, w: rect.w, h: rect.h - ch };
    }
  };
  let row = [];
  for (const n of nodes) {
    const side = Math.min(rect.w, rect.h);
    if (!row.length || worst([...row, n], side) <= worst(row, side)) row.push(n);
    else { layoutRow(row); row = [n]; }
  }
  if (row.length) layoutRow(row);
  return out;
}
