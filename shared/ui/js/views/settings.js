import { state, api, esc, toast, invalidate, modal, confirmDialog, TYPE_LABEL, ASSET_TYPES, TX_LABEL, fdate, num, openTxForm, chartTheme, LANG } from '../core.js';
import { setLang } from '../i18n.js';
import { loadDemo } from './dashboard.js';

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'MXN', 'ARS', 'COP', 'CLP', 'PEN', 'BRL', 'CAD', 'AUD', 'JPY', 'SEK', 'NOK', 'DKK', 'PLN'];

export default async function settings(el, params, stale) {
  const [assets, portfolios, demo] = await Promise.all([api('/assets'), api('/portfolios'), api('/demo')]);
  if (stale()) return;
  const S = state.settings;
  const manual = assets.filter((a) => a.manual);
  const theme = document.documentElement.dataset.theme || 'dark';

  el.innerHTML = `
    <div class="page-head"><div><h1>Ajustes</h1><p>${window.miquinBackend ? 'Todos tus datos se guardan dentro de la app, en este dispositivo' : 'Todos tus datos se guardan localmente en <code>data/miquin.db</code>'}</p></div></div>
    <div class="grid g2">
      <div class="card"><div class="card-head"><h3>General</h3></div>
        <div class="form-grid">
          <label class="field">Divisa base<select id="sCur">${CURRENCIES.map((c) => `<option ${c === S.baseCurrency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
          <label class="field">Idioma / Language<select id="sLang" data-noi18n><option value="es" ${LANG === 'es' ? 'selected' : ''}>Español</option><option value="en" ${LANG === 'en' ? 'selected' : ''}>English</option></select></label>
          <label class="field">Tema<select id="sTheme"><option value="dark" ${theme === 'dark' ? 'selected' : ''}>Oscuro</option><option value="light" ${theme === 'light' ? 'selected' : ''}>Claro</option></select></label>
          <label class="field">Retención por defecto en dividendos (%)<input type="number" step="0.1" id="sWht" value="${S.withholdingTax}"></label>
          <label class="field">Tasa libre de riesgo (%)<input type="number" step="0.1" id="sRf" value="${S.riskFreeRate}"></label>
          <label class="field">Índice de referencia por defecto<input id="sBench" value="${esc(S.benchmark)}" placeholder="URTH, ^GSPC, VWCE.DE…"></label>
          <label class="field">Tu nombre<input id="sName" value="${esc(S.userName || '')}" placeholder="Opcional"></label>
          <label class="check full"><input type="checkbox" id="sAuto" ${S.autoDividends ? 'checked' : ''}> Detectar dividendos automáticamente según mis posiciones</label>
        </div>
        <div class="row" style="margin-top:16px;justify-content:flex-end"><button class="btn primary" id="sSave">Guardar</button></div>
      </div>

      <div class="card"><div class="card-head"><h3>Asistente IA</h3><span class="pill" style="color:${S.hasAiKey ? 'var(--green)' : 'var(--muted)'}">${S.hasAiKey ? 'Conectado' : 'Sin configurar'}</span></div>
        <div class="seg" id="aiProv" style="margin-bottom:12px"><button data-p="anthropic" class="${S.aiProvider === 'anthropic' ? 'on' : ''}">Claude (Anthropic)</button><button data-p="local" class="${S.aiProvider === 'local' ? 'on' : ''}">Modelo local</button></div>
        <div id="aiAnthropic" ${S.aiProvider === 'local' ? 'hidden' : ''}>
          <p class="muted small" style="margin-top:0">Pega tu clave de API de Anthropic; se guarda solo en tu base de datos local y nunca se incluye en las copias de seguridad. Si ya tienes la variable de entorno <code>ANTHROPIC_API_KEY</code>, no hace falta.</p>
          <div class="row"><input type="password" id="aiKey" placeholder="${S.hasAnthropicKey ? '•••••••• (configurada)' : 'sk-ant-…'}" style="flex:1" autocomplete="off">
          <button class="btn primary" id="aiSave">Guardar clave</button>${S.hasAnthropicKey ? '<button class="btn danger" id="aiDel">Quitar</button>' : ''}</div>
          <p class="small dim" style="margin-bottom:0">Consigue una clave en console.anthropic.com. Cada pregunta cuesta normalmente unos céntimos.</p>
        </div>
        <div id="aiLocal" ${S.aiProvider === 'local' ? '' : 'hidden'}>
          <p class="muted small" style="margin-top:0">Usa un modelo que se ejecuta en tu ordenador: tus datos no salen de él y no tiene coste. Funciona con cualquier servidor compatible con la API de OpenAI.</p>
          <div class="form-grid">
            <label class="field full">URL del servidor<input id="laUrl" value="${esc(S.localAiUrl || '')}" placeholder="http://localhost:11434/v1">
              <span class="small"><button type="button" class="link-btn" data-laurl="http://localhost:11434/v1">Ollama</button> · <button type="button" class="link-btn" data-laurl="http://localhost:1234/v1">LM Studio</button> · <button type="button" class="link-btn" data-laurl="http://localhost:8080/v1">llama.cpp</button></span></label>
            <label class="field full">Modelo<div class="row" style="gap:8px"><input id="laModel" list="laModels" value="${esc(S.localAiModel || '')}" placeholder="p. ej. qwen3:8b" style="flex:1"><datalist id="laModels"></datalist><button type="button" class="btn" id="laDetect">Detectar modelos</button></div><span class="small" id="laInfo"></span></label>
            <label class="field full">Clave de API <span class="dim">(opcional, casi nunca hace falta)</span><input type="password" id="laKey" placeholder="${S.hasLocalAiKey ? '•••••••• (configurada)' : ''}" autocomplete="off"></label>
          </div>
          <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn primary" id="laSave">Guardar</button></div>
          <p class="small dim" style="margin-bottom:0">Los modelos pequeños (3-4B) responden rápido pero razonan peor sobre números; con 8B o más los análisis son bastante mejores. El contexto debe admitir tu cartera: en Ollama, sube la longitud de contexto (p. ej. <code>OLLAMA_CONTEXT_LENGTH=16384</code>); en LM Studio, al cargar el modelo.</p>
        </div>
      </div>
      <div class="card"><div class="card-head"><h3>Carteras</h3><button class="btn sm" id="pAdd">+ Nueva cartera</button></div>
        ${portfolios.map((p) => `<div class="list-item"><input type="color" value="${p.color || '#5b8def'}" data-pcolor="${p.id}" style="width:40px">
          <input value="${esc(p.name)}" data-pname="${p.id}" style="flex:1">
          <label class="check small" title="Registra depósitos/retiradas y lleva el saldo de efectivo"><input type="checkbox" data-pcash="${p.id}" ${p.track_cash ? 'checked' : ''}> Efectivo</label>
          <label class="check small" title="Bróker o banco fuera de España: cuenta para el Modelo 720/721"><input type="checkbox" data-pabroad="${p.id}" ${p.abroad ? 'checked' : ''}> Extranjero</label>
          <span class="muted small nowrap">${p.tx_count} mov.</span>
          <button class="x-btn" data-pdel="${p.id}" title="Eliminar">✕</button></div>`).join('')}
        <p class="small dim">Con «Efectivo» activado la rentabilidad se calcula sobre depósitos/retiradas y se incluye el saldo de caja. Sin él, cada compra cuenta como aportación. Marca «Extranjero» si la cartera está en un bróker o banco de fuera de España (p. ej. Trade Republic, DEGIRO, Interactive Brokers): se usa para avisarte del Modelo 720/721.</p>
      </div>
    </div>

    <div class="card" style="margin-top:18px"><div class="card-head"><h3>Activos manuales</h3><button class="btn sm" id="mAdd">+ Nuevo activo manual</button></div>
      <p class="muted small" style="margin-top:-6px">Inmuebles, depósitos, planes de pensiones, crowdlending, startups, coleccionables… cualquier cosa sin cotización pública.</p>
      ${manual.length ? `<div class="table-wrap"><table><thead><tr><th>Nombre</th><th>Tipo</th><th>Divisa</th><th></th></tr></thead><tbody>
        ${manual.map((a) => `<tr class="click" data-m="${esc(a.symbol)}"><td><b>${esc(a.name)}</b></td><td>${esc(TYPE_LABEL[a.type] || a.type)}</td><td>${esc(a.currency)}</td><td class="r"><span class="link-btn">Abrir →</span></td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty small">Ningún activo manual</div>'}
    </div>

    <div class="grid g2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h3>Importar transacciones (CSV)</h3><a class="btn sm" href="#/connect">Conectar Trade Republic / MyInvestor</a></div>
        <p class="muted small">Columnas reconocidas (ES/EN): <code>fecha, tipo, símbolo/ticker, isin, nombre, cantidad, precio, comisión, impuestos, importe, divisa, cartera, nota</code>.
        Tipos: compra, venta, dividendo, depósito, retirada, comisión, impuesto, interés, traspaso entrada, traspaso salida. Si solo hay ISIN se busca el ticker automáticamente.</p>
        <div class="row"><input type="file" id="csvFile" accept=".csv,.txt,text/csv" style="flex:1"><button class="btn" id="csvTpl">Descargar plantilla</button></div>
        <textarea id="csvText" rows="5" placeholder="…o pega aquí el contenido CSV" style="margin-top:10px;font-family:monospace;font-size:12px"></textarea>
        <div class="row" style="margin-top:10px;justify-content:flex-end"><button class="btn primary" id="csvPrev">Previsualizar</button></div>
      </div>
      <div class="card"><div class="card-head"><h3>Copia de seguridad y exportación</h3></div>
        <div class="stack" style="gap:10px">
          <a class="btn" href="/api/export/transactions.csv" download>⬇ Exportar transacciones (CSV)</a>
          <a class="btn" href="/api/backup" download>⬇ Descargar copia de seguridad completa (JSON)</a>
          <label class="btn" style="text-align:center">⬆ Restaurar copia de seguridad<input type="file" id="restore" accept=".json" hidden></label>
          <hr style="border:0;border-top:1px solid var(--border);width:100%">
          ${demo.loaded ? '<button class="btn" id="demoDel">Quitar la cartera de demo</button>' : '<button class="btn" id="demoAdd">Cargar cartera de demo</button>'}
          <button class="btn danger" id="reset">Borrar todos los datos</button>
        </div>
      </div>
    </div>`;

  const $ = (s) => el.querySelector(s);
  $('#sLang').onchange = (e) => setLang(e.target.value);
  $('#sSave').onclick = async () => {
    state.settings = await api('/settings', { method: 'PUT', body: {
      baseCurrency: $('#sCur').value, withholdingTax: $('#sWht').value, riskFreeRate: $('#sRf').value,
      benchmark: $('#sBench').value.trim() || 'URTH', autoDividends: $('#sAuto').checked, userName: $('#sName').value.trim(),
    } });
    document.getElementById('avatarBtn').textContent = (state.settings.userName || 'M').charAt(0).toUpperCase();
    const th = $('#sTheme').value;
    document.documentElement.dataset.theme = th;
    localStorage.setItem('miquin.theme', th);
    chartTheme();
    state.benchmark = null; localStorage.removeItem('miquin.benchmark');
    invalidate();
    toast('Ajustes guardados', 'ok');
  };

  $('#aiSave').onclick = async () => {
    const k = $('#aiKey').value.trim();
    if (!k) return toast('Pega tu clave de API', 'err');
    state.settings = await api('/settings', { method: 'PUT', body: { anthropicKey: k } });
    toast('Clave guardada'); window.dispatchEvent(new Event('hashchange'));
  };
  el.querySelector('#aiDel')?.addEventListener('click', async () => {
    state.settings = await api('/settings', { method: 'PUT', body: { anthropicKey: '' } });
    toast('Clave eliminada'); window.dispatchEvent(new Event('hashchange'));
  });
  // AI provider: Claude or a local OpenAI-compatible model
  el.querySelectorAll('#aiProv button').forEach((b) => b.onclick = async () => {
    el.querySelectorAll('#aiProv button').forEach((x) => x.classList.toggle('on', x === b));
    $('#aiAnthropic').hidden = b.dataset.p !== 'anthropic';
    $('#aiLocal').hidden = b.dataset.p !== 'local';
    state.settings = await api('/settings', { method: 'PUT', body: { aiProvider: b.dataset.p } });
    el.querySelector('.card-head .pill')?.replaceWith(Object.assign(document.createElement('span'), { className: 'pill', textContent: state.settings.hasAiKey ? 'Conectado' : 'Sin configurar', style: `color:${state.settings.hasAiKey ? 'var(--green)' : 'var(--muted)'}` }));
  });
  el.querySelectorAll('[data-laurl]').forEach((b) => b.onclick = () => { $('#laUrl').value = b.dataset.laurl; $('#laInfo').textContent = ''; });
  $('#laDetect').onclick = async () => {
    $('#laInfo').innerHTML = '<span class="dim">Conectando…</span>';
    try {
      const models = await api('/ai/local-models?url=' + encodeURIComponent($('#laUrl').value.trim()));
      $('#laModels').innerHTML = models.map((m) => `<option value="${esc(m)}">`).join('');
      if (models.length && !models.includes($('#laModel').value)) $('#laModel').value = models[0];
      $('#laInfo').innerHTML = models.length ? `<span class="pos">Conectado: ${models.length} modelos disponibles.</span> <span class="dim">Elige uno en el campo «Modelo».</span>` : '<span class="neg">El servidor responde, pero no tiene ningún modelo descargado.</span>';
    } catch (e) { $('#laInfo').innerHTML = `<span class="neg">${esc(e.message)}</span>`; }
  };
  $('#laSave').onclick = async () => {
    const body = { aiProvider: 'local', localAiUrl: $('#laUrl').value.trim(), localAiModel: $('#laModel').value.trim() };
    if (!/^https?:\/\//i.test(body.localAiUrl)) return toast('Indica la URL del servidor, p. ej. http://localhost:11434/v1', 'err');
    if (!body.localAiModel) return toast('Indica el modelo (pulsa «Detectar modelos»)', 'err');
    if ($('#laKey').value) body.localAiKey = $('#laKey').value;
    state.settings = await api('/settings', { method: 'PUT', body });
    toast('Modelo local guardado', 'ok'); window.dispatchEvent(new Event('hashchange'));
  };

  // portfolios
  const updPf = async (id, body) => { await api('/portfolios/' + id, { method: 'PUT', body }); invalidate(); window.dispatchEvent(new Event('data-changed')); };
  el.querySelectorAll('[data-pname]').forEach((i) => i.onchange = () => updPf(i.dataset.pname, { name: i.value }));
  el.querySelectorAll('[data-pcolor]').forEach((i) => i.onchange = () => updPf(i.dataset.pcolor, { color: i.value }));
  el.querySelectorAll('[data-pcash]').forEach((i) => i.onchange = () => updPf(i.dataset.pcash, { track_cash: i.checked }));
  el.querySelectorAll('[data-pabroad]').forEach((i) => i.onchange = () => updPf(i.dataset.pabroad, { abroad: i.checked }));
  el.querySelectorAll('[data-pdel]').forEach((b) => b.onclick = async () => {
    if (!(await confirmDialog('¿Eliminar la cartera y TODAS sus transacciones?'))) return;
    try { await api('/portfolios/' + b.dataset.pdel, { method: 'DELETE' }); invalidate(); window.dispatchEvent(new Event('data-changed')); } catch (e) { toast(e.message, 'err'); }
  });
  $('#pAdd').onclick = () => modal({
    title: 'Nueva cartera',
    body: `<div class="form-grid"><label class="field full">Nombre<input id="nName" placeholder="p. ej. Broker, Cripto, Plan de pensiones"></label>
      <label class="field">Color<input type="color" id="nColor" value="#22c58b"></label>
      <label class="check" style="margin-top:20px"><input type="checkbox" id="nCash"> Llevar saldo de efectivo</label></div>`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="nOk">Crear</button>',
    onMount: (m, close) => {
      m.querySelector('#nName').focus();
      m.querySelector('#nOk').onclick = async () => {
        try {
          await api('/portfolios', { method: 'POST', body: { name: m.querySelector('#nName').value, color: m.querySelector('#nColor').value, track_cash: m.querySelector('#nCash').checked } });
          close(); invalidate(); window.dispatchEvent(new Event('data-changed'));
        } catch (e) { toast(e.message, 'err'); }
      };
    },
  });

  // manual assets
  el.querySelectorAll('[data-m]').forEach((tr) => tr.onclick = () => { location.hash = '#/asset/' + encodeURIComponent(tr.dataset.m); });
  $('#mAdd').onclick = () => modal({
    title: 'Nuevo activo manual',
    body: `<div class="form-grid">
      <label class="field full">Nombre<input id="mName" placeholder="p. ej. Piso Valencia, Depósito 12m, Plan de pensiones"></label>
      <label class="field">Tipo<select id="mType">${ASSET_TYPES.map((t) => `<option value="${t}" ${t === 'REAL_ESTATE' ? 'selected' : ''}>${TYPE_LABEL[t]}</option>`).join('')}</select></label>
      <label class="field">Divisa<input id="mCur" value="${S.baseCurrency}" maxlength="3"></label>
      <label class="field">Valor actual por unidad<input type="number" step="any" id="mPrice" placeholder="p. ej. 250000"></label>
      <label class="field">País (opcional)<input id="mCountry" placeholder="Spain"></label>
      <label class="check full"><input type="checkbox" id="mBuy" checked> Registrar la compra a continuación</label></div>`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="mOk">Crear</button>',
    onMount: (m, close) => {
      m.querySelector('#mOk').onclick = async () => {
        try {
          const a = await api('/assets/manual', { method: 'POST', body: { name: m.querySelector('#mName').value, type: m.querySelector('#mType').value, currency: m.querySelector('#mCur').value, price: m.querySelector('#mPrice').value, country: m.querySelector('#mCountry').value } });
          close(); invalidate();
          if (m.querySelector('#mBuy').checked) openTxForm(null, { symbol: a.symbol, name: a.name, currency: a.currency, quantity: 1 });
          else location.hash = '#/asset/' + encodeURIComponent(a.symbol);
        } catch (e) { toast(e.message, 'err'); }
      };
    },
  });

  // import
  $('#csvFile').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const buf = await f.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf);
    $('#csvText').value = text;
  };
  $('#csvTpl').onclick = () => {
    const tpl = 'fecha;tipo;simbolo;isin;cantidad;precio;comision;impuestos;importe;divisa;cartera;nota\n2024-01-15;compra;AAPL;;10;185,50;1,00;;;USD;Broker;\n2024-02-01;compra;;IE00B4L5Y983;25;80,10;0;;;EUR;Broker;ETF MSCI World\n2024-05-16;dividendo;AAPL;;;;;0,38;2,50;USD;Broker;\n2024-06-01;deposito;;;;;;;1000;EUR;Broker;\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([tpl], { type: 'text/csv' }));
    a.download = 'plantilla-miquin.csv';
    a.click();
  };
  $('#csvPrev').onclick = async () => {
    const text = $('#csvText').value.trim();
    if (!text) return toast('Selecciona un archivo o pega el CSV', 'err');
    $('#csvPrev').disabled = true; $('#csvPrev').textContent = 'Analizando…';
    try { showPreview(await api('/import/preview', { method: 'POST', body: { text } }), portfolios); }
    catch (e) { toast(e.message, 'err'); }
    $('#csvPrev').disabled = false; $('#csvPrev').textContent = 'Previsualizar';
  };

  // backup
  $('#restore').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!(await confirmDialog('Restaurar reemplazará TODAS tus carteras y transacciones actuales. ¿Continuar?', { ok: 'Restaurar' }))) return;
    try {
      const r = await api('/restore', { method: 'POST', body: await f.text() });
      toast(`Restauradas ${r.transactions} transacciones`, 'ok');
      state.settings = await api('/settings');
      invalidate(); window.dispatchEvent(new Event('data-changed'));
    } catch (err) { toast(err.message, 'err'); }
  };
  el.querySelector('#demoAdd')?.addEventListener('click', (e) => loadDemo(e.currentTarget));
  el.querySelector('#demoDel')?.addEventListener('click', async () => {
    if (!(await confirmDialog('Se borrará la cartera de demo y lo que creó (watchlist, objetivos, alerta). Tus datos no se tocan. ¿Continuar?', { ok: 'Quitar demo' }))) return;
    await api('/demo', { method: 'DELETE' });
    state.selected = []; localStorage.removeItem('miquin.selected');
    toast('Demo quitada', 'ok'); invalidate(); window.dispatchEvent(new Event('data-changed'));
  });
  $('#reset').onclick = async () => {
    if (!(await confirmDialog('Se borrarán todas las carteras, transacciones y la lista de seguimiento. Descarga antes una copia de seguridad. ¿Seguro?', { ok: 'Borrar todo' }))) return;
    await api('/reset', { method: 'POST', body: { confirm: 'BORRAR' } });
    state.selected = []; localStorage.removeItem('miquin.selected');
    invalidate(); window.dispatchEvent(new Event('data-changed'));
  };
}

function showPreview(res, portfolios) {
  const rows = res.rows;
  const ok = rows.filter((r) => !r.error).length;
  const hasPf = rows.some((r) => r.portfolio);
  modal({
    title: `Importar ${rows.length} filas`, wide: true,
    body: `<div class="row" style="margin-bottom:12px"><span class="pos">${ok} válidas</span>${rows.length - ok ? `<span class="neg">${rows.length - ok} con errores (se omitirán)</span>` : ''}<div class="spacer"></div>
        <label class="field" style="width:220px">Importar en<select id="iPf">${portfolios.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
        ${hasPf ? '<label class="check" style="margin-top:18px"><input type="checkbox" id="iUseCol" checked> Usar columna «cartera» (crea carteras si no existen)</label>' : ''}</div>
      <div class="table-wrap" style="max-height:55vh;overflow:auto"><table><thead><tr><th>#</th><th>Fecha</th><th>Tipo</th><th>Símbolo</th><th class="r">Cantidad</th><th class="r">Precio</th><th class="r">Importe</th><th class="r">Comis.</th><th>Divisa</th><th>Estado</th></tr></thead><tbody>
      ${rows.map((r) => `<tr style="${r.error ? 'opacity:.55' : ''}"><td class="dim">${r.line}</td><td>${fdate(r.date)}</td><td>${r.type ? `<span class="badge ${r.type}">${TX_LABEL[r.type]}</span>` : '?'}</td>
        <td>${esc(r.symbol || r.isin || '')}${r.name ? `<div class="small muted">${esc(r.name)}</div>` : ''}</td><td class="r">${r.quantity != null ? num(r.quantity, 6) : ''}</td><td class="r">${r.price != null ? num(r.price, 4) : ''}</td>
        <td class="r">${r.amount != null ? num(r.amount, 2) : ''}</td><td class="r">${r.fees ? num(r.fees, 2) : ''}</td><td>${esc(r.currency || '')}</td><td class="${r.error ? 'neg' : 'pos'} small">${r.error ? esc(r.error) : '✓'}</td></tr>`).join('')}
      </tbody></table></div>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="iOk" ${ok ? '' : 'disabled'}>Importar ${ok} transacciones</button>`,
    onMount: (m, close) => {
      m.querySelector('#iOk').onclick = async () => {
        m.querySelector('#iOk').disabled = true;
        try {
          const r = await api('/import/commit', { method: 'POST', body: { rows, portfolioId: +m.querySelector('#iPf').value, usePortfolioColumn: !!m.querySelector('#iUseCol')?.checked } });
          toast(`${r.imported} transacciones importadas. Descargando cotizaciones…`, 'ok');
          close(); invalidate(); window.dispatchEvent(new Event('data-changed'));
        } catch (e) { toast(e.message, 'err'); m.querySelector('#iOk').disabled = false; }
      };
    },
  });
}
