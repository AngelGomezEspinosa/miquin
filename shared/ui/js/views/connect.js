import { state, api, esc, ic, money, num, fdate, fdateLong, modal, toast, confirmDialog, invalidate, TX_LABEL, loadingHTML, today, isMobileApp } from '../core.js';

const BROKERS = {
  traderepublic: { name: 'Trade Republic', color: '#000', text: '#fff', mark: 'TR', desc: 'Acciones, ETFs, cripto, planes de ahorro, intereses, dividendos y movimientos de efectivo.' },
  myinvestor: { name: 'MyInvestor', color: '#00a19a', text: '#fff', mark: 'MI', desc: 'Órdenes de fondos indexados y posiciones actuales de tu cuenta de valores.' },
};

export default async function connect(el, params, stale) {
  el.innerHTML = loadingHTML();
  const conns = await api('/connections');
  if (stale()) return;
  const pf = (id) => state.portfolios.find((p) => p.id === id);
  el.innerHTML = `
    <div class="page-head"><div><h1>Conectar bróker</h1><p>Importa automáticamente tu historial de operaciones. Todo ocurre en tu ${isMobileApp() ? 'móvil' : 'ordenador'}: tus datos de acceso no se envían a ningún sitio salvo al propio bróker.</p></div></div>
    <div class="grid g2">${Object.entries(BROKERS).map(([k, b]) => {
      const c = conns[k];
      return `<div class="card"><div class="row" style="gap:14px;align-items:flex-start">
        <span class="logo lg" style="background:${b.color};color:${b.text};font-size:20px;border:1px solid var(--border2)">${b.mark}</span>
        <div style="flex:1;min-width:0"><div class="row" style="justify-content:space-between"><h2>${b.name}</h2>${c ? `<span class="pill" style="color:var(--green)">${ic('check', 'sm')} Conectado</span>` : ''}</div>
          <p class="muted small" style="margin:6px 0 12px">${b.desc}</p>
          ${c ? `<div class="small muted">Cartera: <b style="color:var(--text)">${esc(pf(c.portfolioId)?.name || '—')}</b>${c.lastSync ? ` · Última sincronización ${fdateLong(c.lastSync.slice(0, 10))}` : ''}${c.phone ? ` · ${esc(c.phone.slice(0, 4))}••••${esc(c.phone.slice(-2))}` : ''}</div>` : ''}
          <div class="row" style="margin-top:14px">${c ? `<button class="btn primary" data-sync="${k}">${ic('refresh-cw', 'sm')} Sincronizar</button><button class="btn danger" data-off="${k}">Desconectar</button>`
            : `<button class="btn primary" data-connect="${k}">${ic('plus', 'sm')} Conectar</button>`}</div></div></div></div>`;
    }).join('')}</div>
    <div class="card" style="margin-top:24px"><div class="card-head"><h3>¿Cómo funciona?</h3></div>
      ${isMobileApp() ? `<ul class="muted small" style="padding-left:18px;line-height:1.7">
          <li>Se abre la web oficial del bróker dentro de la app e inicias sesión tú mismo allí, como en su web.</li>
          <li>En cuanto entras, miquin lee con esa sesión tu historial (Trade Republic) o tus órdenes y posiciones (MyInvestor) y cierra la ventana.</li>
          <li>Tu usuario, PIN y contraseñas se escriben en la web del bróker: miquin no los ve ni los guarda.</li></ul>` : `<div class="grid g2" style="gap:24px">
        <div><b>Trade Republic</b><ul class="muted small" style="padding-left:18px;line-height:1.7">
          <li>Introduces tu número de móvil y tu PIN; confirmas el acceso en la app de Trade Republic, igual que al entrar en su web.</li>
          <li>Se descarga todo tu historial y se convierte en transacciones (compras, ventas, dividendos, intereses, depósitos, saveback, planes de ahorro…).</li>
          <li>El PIN no se guarda. Se conserva la sesión en tu equipo para que la próxima sincronización no pida confirmación mientras siga activa.</li>
          <li>Usa la librería de código abierto <a href="https://github.com/pytr-org/pytr" target="_blank" rel="noopener" style="text-decoration:underline">pytr</a> (la primera vez se instala automáticamente; requiere Python).</li></ul></div>
        <div><b>MyInvestor</b><ul class="muted small" style="padding-left:18px;line-height:1.7">
          <li>MyInvestor bloquea el acceso automatizado, así que se abre una ventana de Chrome/Edge con su web oficial.</li>
          <li>Inicias sesión tú mismo allí (con tu SMS). La app lee las respuestas de esa sesión: tus inversiones y órdenes.</li>
          <li>Tu usuario y contraseña nunca pasan por miquin.</li>
          <li>Si no aparecen órdenes, puedes importar tus posiciones actuales o el CSV de órdenes de cada fondo desde Ajustes.</li></ul></div>
      </div>`}
      <p class="small dim" style="margin-bottom:0">Ambas conexiones usan interfaces no oficiales de los brókers: pueden dejar de funcionar si el bróker cambia su web. Siempre puedes revisar los movimientos antes de importarlos. Las sincronizaciones repetidas no duplican operaciones.</p>
    </div>
    <p class="muted small" style="margin-top:18px">¿Otro bróker? <a href="#/settings" style="text-decoration:underline">Importa un CSV</a> (DEGIRO, Interactive Brokers, Revolut, Indexa…).</p>`;
  el.querySelectorAll('[data-connect],[data-sync]').forEach((b) => b.onclick = () => (b.dataset.connect || b.dataset.sync) === 'traderepublic' ? trFlow(conns.traderepublic) : miFlow(conns.myinvestor));
  el.querySelectorAll('[data-off]').forEach((b) => b.onclick = async () => {
    if (!(await confirmDialog('¿Desconectar? Las transacciones ya importadas se mantienen.', { ok: 'Desconectar' }))) return;
    await api('/connections/' + b.dataset.off, { method: 'DELETE' });
    window.dispatchEvent(new Event('hashchange'));
  });
}

function portfolioPicker(defName, conn) {
  const opts = state.portfolios.map((p) => `<option value="${p.id}" ${conn?.portfolioId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  return `<label class="field">Importar en la cartera<select id="cPf"><option value="new" ${conn ? '' : 'selected'}>+ Nueva cartera «${defName}»</option>${opts}</select></label>`;
}
async function resolvePortfolio(m, defName, trackCash) {
  const v = m.querySelector('#cPf').value;
  if (v !== 'new') return +v;
  const r = await api('/portfolios', { method: 'POST', body: { name: defName, track_cash: trackCash, color: trackCash ? '#2541d8' : '#5fc6b4' } });
  state.portfolios = await api('/portfolios');
  return r.id;
}

// ---------------- Trade Republic ----------------
function trFlow(conn) {
  if (isMobileApp()) return trFlowMobile(conn);
  modal({
    title: `${conn ? 'Sincronizar' : 'Conectar'} Trade Republic`, wide: true,
    body: `<div id="step">
      <div class="form-grid">
        <label class="field">Número de móvil<input id="trPhone" value="${esc(conn?.phone || '+34')}" placeholder="+34600123456" autocomplete="off"></label>
        <label class="field">PIN de Trade Republic${conn ? ' <span class="dim">(solo si la sesión ha caducado)</span>' : ''}<input id="trPin" type="password" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off"></label>
        ${portfolioPicker('Trade Republic', conn)}
        <label class="field">Periodo<select id="trSince">${conn?.lastSync ? '<option value="last">Desde la última sincronización</option>' : ''}<option value="all">Todo el historial</option><option value="date">Desde una fecha…</option></select></label>
        <label class="field" id="trDateWrap" hidden>Desde<input type="date" id="trDate" max="${today()}"></label>
      </div>
      <div class="notice" style="margin-top:16px">${ic('info')} Tu PIN solo se usa para iniciar sesión y no se guarda. Recibirás una solicitud de confirmación en la app de Trade Republic.</div>
    </div>`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="go">Conectar</button>',
    onMount: (m, close) => {
      const $ = (s) => m.querySelector(s);
      $('#trSince').onchange = () => { $('#trDateWrap').hidden = $('#trSince').value !== 'date'; };
      $('#go').onclick = async () => {
        const phone = $('#trPhone').value.replace(/\s/g, '');
        const pin = $('#trPin').value.trim();
        if (!/^\+\d{8,15}$/.test(phone)) return toast('Número no válido. Formato: +34600123456', 'err');
        if (!conn && !/^\d{4}$/.test(pin)) return toast('El PIN tiene 4 dígitos', 'err');
        const since = $('#trSince').value === 'date' ? $('#trDate').value : $('#trSince').value;
        $('#go').disabled = true;
        let pid;
        try { pid = await resolvePortfolio(m, 'Trade Republic', true); } catch (e) { toast(e.message, 'err'); $('#go').disabled = false; return; }
        let start;
        try { start = await api('/connect/traderepublic/start', { method: 'POST', body: { phone, pin, since } }); }
        catch (e) { toast(e.message, 'err'); $('#go').disabled = false; return; }
        $('#go').remove();
        pollSession(m, close, start.id, { provider: 'traderepublic', portfolioId: pid, phone });
      };
    },
  });
}

/** In the app there is no phone/PIN form: the user logs in on Trade Republic's own page. */
function trFlowMobile(conn) {
  modal({
    title: `${conn ? 'Sincronizar' : 'Conectar'} Trade Republic`, wide: true,
    body: `<div id="step">
      <ol style="padding-left:20px;line-height:1.8;margin-top:0">
        <li>Se abrirá la web oficial de Trade Republic (<b>app.traderepublic.com</b>) dentro de la app.</li>
        <li>Inicia sesión con tu móvil y tu PIN, y confirma el acceso como te pida.</li>
        <li>Al entrar, la descarga de tu historial empieza sola y la ventana se cierra al terminar.</li>
      </ol>
      <div class="form-grid">${portfolioPicker('Trade Republic', conn)}
        <label class="field">Periodo<select id="trSince">${conn?.lastSync ? '<option value="last">Desde la última sincronización</option>' : ''}<option value="all">Todo el historial</option><option value="date">Desde una fecha…</option></select></label>
        <label class="field" id="trDateWrap" hidden>Desde<input type="date" id="trDate" max="${today()}"></label>
      </div>
    </div>`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="go">Abrir Trade Republic</button>',
    onMount: (m, close) => {
      const $ = (s) => m.querySelector(s);
      $('#trSince').onchange = () => { $('#trDateWrap').hidden = $('#trSince').value !== 'date'; };
      $('#go').onclick = async () => {
        const since = $('#trSince').value === 'date' ? $('#trDate').value : $('#trSince').value;
        $('#go').disabled = true;
        let start;
        try {
          const pid = await resolvePortfolio(m, 'Trade Republic', true);
          start = await api('/connect/traderepublic/start', { method: 'POST', body: { since } });
          $('#go').remove();
          pollSession(m, close, start.id, { provider: 'traderepublic', portfolioId: pid });
        } catch (e) { toast(e.message, 'err'); $('#go').disabled = false; }
      };
    },
  });
}

// ---------------- MyInvestor ----------------
function miFlow(conn) {
  modal({
    title: `${conn ? 'Sincronizar' : 'Conectar'} MyInvestor`, wide: true,
    body: `<div id="step">
      <ol style="padding-left:20px;line-height:1.8;margin-top:0">
        <li>Al pulsar «Abrir MyInvestor» se abrirá ${isMobileApp() ? 'dentro de la app' : 'una ventana del navegador con'} la web oficial (<b>newapp.myinvestor.es</b>).</li>
        <li>Inicia sesión con tu usuario, contraseña y el código SMS, y espera a ver tu posición global.</li>
        <li>${isMobileApp() ? 'Al entrar, la lectura de tus posiciones y órdenes empieza sola y la ventana se cierra al terminar.' : 'Vuelve aquí y pulsa «Leer datos». Se descargan tus posiciones y órdenes, y la ventana se cierra sola.'}</li>
      </ol>
      <div class="form-grid">${portfolioPicker('MyInvestor', conn)}</div>
      <div class="notice" style="margin-top:16px">${ic('info')} Tus credenciales se escriben directamente en la web de MyInvestor; miquin no las ve ni las guarda.</div>
    </div>`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="go">Abrir MyInvestor</button>',
    onMount: (m, close) => {
      m.querySelector('#go').onclick = async () => {
        m.querySelector('#go').disabled = true;
        let pid;
        try { pid = await resolvePortfolio(m, 'MyInvestor', false); } catch (e) { toast(e.message, 'err'); return; }
        const { id } = await api('/connect/myinvestor/start', { method: 'POST' });
        m.querySelector('#go').remove();
        pollSession(m, close, id, { provider: 'myinvestor', portfolioId: pid });
      };
    },
  });
}

// ---------------- shared: status polling + preview ----------------
function pollSession(m, close, id, ctx) {
  const step = m.querySelector('#step');
  const foot = m.querySelector('.modal-foot');
  let timer = null, finished = false;
  const stop = () => { clearInterval(timer); finished = true; };
  // Cancel the background session if the modal is closed early.
  const observer = new MutationObserver(() => { if (!document.body.contains(m)) { observer.disconnect(); if (!finished) { stop(); api(`/connect/${id}/cancel`, { method: 'POST' }).catch(() => {}); } } });
  observer.observe(document.getElementById('modalRoot'), { childList: true });
  const tick = async () => {
    let s;
    try { s = await api(`/connect/${id}?portfolio=${ctx.portfolioId}`); } catch (e) { stop(); step.innerHTML = `<div class="empty"><h3>Error</h3><p>${esc(e.message)}</p></div>`; return; }
    if (s.status === 'error') { stop(); step.innerHTML = `<div class="empty"><h3>No se pudo completar la conexión</h3><p>${esc(s.error)}</p></div>`; return; }
    if (s.status === 'done') { stop(); return showResult(m, close, id, s, ctx); }
    const big = (icon, title, text, extra = '') => `<div class="empty" style="padding:30px 10px"><div class="spinner"></div><h3>${title}</h3><p>${text}</p>${extra}</div>`;
    if (s.status === 'need_confirm') step.innerHTML = big('', 'Confirma en tu móvil', 'Abre la app de Trade Republic y aprueba el inicio de sesión.', s.info?.countdown ? `<p class="small dim">Tienes unos ${s.info.countdown} segundos.</p>` : '');
    else if (s.status === 'need_code') {
      if (!step.querySelector('#code')) {
        step.innerHTML = `<div class="empty" style="padding:30px 10px"><h3>Código de verificación</h3><p>Introduce el código de 6 dígitos de tu app de autenticación.</p>
          <div class="row" style="justify-content:center"><input id="code" inputmode="numeric" maxlength="8" style="width:160px;text-align:center;font-size:20px" class="mono"><button class="btn primary" id="sendCode">Verificar</button></div></div>`;
        step.querySelector('#sendCode').onclick = async () => { await api(`/connect/${id}/code`, { method: 'POST', body: { code: step.querySelector('#code').value.trim() } }); step.innerHTML = big('', 'Verificando…', ''); };
      }
    } else if (s.provider === 'myinvestor' && !isMobileApp() && (s.status === 'waiting_login' || s.status === 'capturing')) {
      step.innerHTML = `<div class="empty" style="padding:24px 10px"><h3>${s.status === 'waiting_login' ? 'Inicia sesión en la ventana de MyInvestor' : 'Sesión detectada'}</h3><p>${esc(s.message)}</p>
        <div class="row" style="justify-content:center;gap:28px;margin:10px 0 18px"><div><div class="mono" style="font-size:22px">${s.info?.responses || 0}</div><div class="small muted">respuestas leídas</div></div>
        <div><div class="mono" style="font-size:22px">${s.info?.orders || 0}</div><div class="small muted">órdenes</div></div><div><div class="mono" style="font-size:22px">${s.info?.positions || 0}</div><div class="small muted">posiciones</div></div></div>
        <button class="btn primary" id="read" ${s.status === 'waiting_login' ? 'disabled' : ''}>Leer datos</button></div>`;
      step.querySelector('#read').onclick = async () => { await api(`/connect/${id}/finish`, { method: 'POST' }); step.innerHTML = big('', 'Leyendo datos…', 'Consultando tus inversiones y órdenes.'); };
    } else step.innerHTML = big('', esc(s.message || 'Trabajando…'), s.progress?.total ? `<div class="progress" style="max-width:320px;margin:10px auto"><i style="width:${(s.progress.done / s.progress.total) * 100}%"></i></div>` : '');
  };
  if (foot) foot.innerHTML = '<button class="btn" data-close>Cerrar</button>';
  foot?.querySelector('[data-close]').addEventListener('click', close);
  tick();
  timer = setInterval(tick, 1500);
}

async function showResult(m, close, id, s, ctx) {
  const step = m.querySelector('#step');
  let rows = s.rows || [];
  if (!rows.length && s.positions?.length) {
    step.innerHTML = `<div class="empty" style="padding:24px 10px"><h3>No se encontraron órdenes</h3><p>Sí hemos leído ${s.positions.length} posiciones actuales. Puedes importarlas como compras iniciales (con su coste medio) en una fecha:</p>
      <div class="row" style="justify-content:center"><input type="date" id="posDate" value="${today()}" style="width:180px"><button class="btn primary" id="usePos">Importar posiciones</button></div>
      <p class="small dim">Para tener el historial completo, descarga desde MyInvestor el CSV de órdenes de cada fondo e impórtalo en Ajustes.</p></div>`;
    step.querySelector('#usePos').onclick = async () => { rows = await api(`/connect/${id}/positions?portfolio=${ctx.portfolioId}&date=${step.querySelector('#posDate').value}`); renderPreview(m, close, rows, ctx, s); };
    return;
  }
  if (!rows.length) {
    step.innerHTML = `<div class="empty"><h3>No se encontraron datos</h3><p>${s.provider === 'myinvestor' ? `No se pudieron reconocer órdenes ni posiciones en las respuestas de MyInvestor. Puede que su web haya cambiado. ${isMobileApp() ? '' : 'Se ha guardado una copia local de lo leído en <code>data/connectors/</code> para poder ajustar el lector. '}Mientras tanto, importa el CSV de órdenes desde Ajustes.` : 'No hay movimientos en el periodo elegido.'}</p></div>`;
    return;
  }
  renderPreview(m, close, rows, ctx, s);
}

function renderPreview(m, close, rows, ctx, s) {
  const step = m.querySelector('#step');
  for (const r of rows) r.include = !r.error && !r.skip && !r.dup;
  const counts = {};
  for (const r of rows.filter((x) => x.include)) counts[r.type] = (counts[r.type] || 0) + 1;
  const skipped = rows.filter((r) => r.skip || r.error);
  const dups = rows.filter((r) => r.dup === 'exact').length;
  const probable = rows.filter((r) => r.dup === 'probable').length;
  step.innerHTML = `
    <div class="row" style="gap:10px;margin-bottom:12px">${Object.entries(counts).map(([t, n]) => `<span class="badge ${t}">${n} × ${TX_LABEL[t] || t}</span>`).join('')}
      ${dups ? `<span class="badge">${dups} ya importados</span>` : ''}${probable ? `<span class="badge" style="color:var(--amber)">${probable} posibles duplicados</span>` : ''}${skipped.length ? `<span class="badge">${skipped.length} omitidos</span>` : ''}</div>
    ${s.info?.unmapped && Object.keys(s.info.unmapped).length ? `<div class="notice">${ic('info')} Eventos sin equivalente contable (no se importan): ${esc(Object.entries(s.info.unmapped).map(([k, v]) => `${k} (${v})`).join(', '))}</div>` : ''}
    ${probable ? `<div class="notice">${ic('info')} ${probable} movimientos se parecen a otros que ya tienes en esta cartera (p. ej. importados antes por CSV). Se han desmarcado; márcalos si de verdad son nuevos.</div>` : ''}
    <div class="table-wrap" style="max-height:52vh;overflow:auto"><table><thead><tr><th><input type="checkbox" id="all" checked></th><th>Fecha</th><th>Tipo</th><th>Activo</th><th class="r">Cantidad</th><th class="r">Precio</th><th class="r">Importe</th><th>Estado</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr style="${r.include ? '' : 'opacity:.5'}"><td>${r.error || r.skip || r.dup === 'exact' ? '' : `<input type="checkbox" data-i="${i}" ${r.include ? 'checked' : ''}>`}</td>
      <td class="nowrap">${fdate(r.date)}</td><td>${r.type ? `<span class="badge ${r.type}">${TX_LABEL[r.type]}</span>` : `<span class="small muted">${esc(r.source || '')}</span>`}</td>
      <td style="max-width:280px"><div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.assetName || r.name || '')}</div><div class="small muted">${esc(r.symbol || '')}${r.isin ? ' · ' + esc(r.isin) : ''}</div></td>
      <td class="r mono">${r.quantity != null ? num(r.quantity, 6) : ''}</td><td class="r mono">${r.price != null ? money(r.price, r.currency) : r.needsPrice ? '<span class="small muted">mercado</span>' : ''}</td>
      <td class="r mono">${r.amount != null ? money(r.amount, r.currency) : ''}</td>
      <td class="small">${r.dup === 'exact' ? '<span class="muted">Ya importado</span>' : r.dup === 'probable' ? '<span style="color:var(--amber)">Posible duplicado</span>' : r.error ? `<span class="neg">${esc(r.error)}</span>` : r.warning ? `<span style="color:var(--amber)">${esc(r.warning)}</span>` : '<span class="pos">✓</span>'}</td></tr>`).join('')}
    </tbody></table></div>`;
  const foot = m.querySelector('.modal-foot');
  const upd = () => { foot.querySelector('#imp').textContent = `Importar ${rows.filter((r) => r.include).length} movimientos`; };
  foot.innerHTML = '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="imp"></button>';
  foot.querySelector('[data-close]').onclick = close;
  upd();
  step.querySelectorAll('[data-i]').forEach((cb) => cb.onchange = () => { rows[+cb.dataset.i].include = cb.checked; cb.closest('tr').style.opacity = cb.checked ? '' : '.5'; upd(); });
  step.querySelector('#all').onchange = (e) => { step.querySelectorAll('[data-i]').forEach((cb) => { cb.checked = e.target.checked; rows[+cb.dataset.i].include = e.target.checked && rows[+cb.dataset.i].dup !== 'exact'; }); upd(); };
  foot.querySelector('#imp').onclick = async () => {
    const chosen = rows.filter((r) => r.include);
    if (!chosen.length) return toast('No hay movimientos seleccionados', 'err');
    foot.querySelector('#imp').disabled = true; foot.querySelector('#imp').textContent = 'Importando…';
    try {
      const r = await api('/import/commit', { method: 'POST', body: { rows: chosen, portfolioId: ctx.portfolioId, connection: { provider: ctx.provider, phone: ctx.phone } } });
      toast(`${r.imported} movimientos importados${r.duplicates ? ` (${r.duplicates} duplicados omitidos)` : ''}. Descargando cotizaciones…`);
      close(); invalidate();
      state.selected = []; localStorage.setItem('miquin.selected', '[]');
      location.hash = '#/';
      window.dispatchEvent(new Event('data-changed'));
    } catch (e) { toast(e.message, 'err'); foot.querySelector('#imp').disabled = false; upd(); }
  };
}
