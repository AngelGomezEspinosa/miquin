import { state, api, esc, ic, markdown, toast, LANG, tr } from '../core.js';

const SUGGESTIONS = [
  'Analiza mi cartera y dame una puntuación con puntos fuertes y débiles',
  '¿Estoy bien diversificado por sectores, regiones y divisas?',
  '¿Cómo puedo reducir los costes de mi cartera?',
  '¿Cómo aumentar mis ingresos por dividendos sin asumir demasiado riesgo?',
  '¿Qué posiciones concentran más riesgo?',
  'Compara mi rentabilidad con el índice de referencia',
];
const KEY = 'miquin.chat';
const loadChat = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const saveChat = (m) => { try { localStorage.setItem(KEY, JSON.stringify(m.slice(-40))); } catch {} };

export default async function ai(el) {
  const messages = loadChat();
  el.innerHTML = `
    <div class="page-head"><div><h1>${ic('sparkles', 'lg')} Asistente IA</h1><p>Pregunta lo que quieras sobre tu cartera. Usa tus datos reales: posiciones, rentabilidad, dividendos, riesgo, objetivos y deudas.${state.settings.aiProvider === 'local' && state.settings.localAiModel ? ` <span class="pill" data-noi18n>${esc(state.settings.localAiModel)} · local</span>` : ''}</p></div>
      <button class="btn sm" id="clear">${ic('trash-2', 'sm')} Nueva conversación</button></div>
    ${state.settings.hasAiKey ? '' : `<div class="card" style="margin-bottom:18px"><div class="row" style="gap:14px"><span class="ai-avatar">${ic('sparkles', 'sm')}</span>
      <div style="flex:1;min-width:240px"><b>${state.settings.aiProvider === 'local' ? 'Elige tu modelo local' : 'Conecta tu clave de API de Anthropic'}</b><div class="small muted">${state.settings.aiProvider === 'local' ? 'Indica en Ajustes la URL de tu servidor local (Ollama, LM Studio…) y el modelo que quieres usar.' : 'El asistente usa Claude. Añade tu clave en Ajustes (se guarda solo en tu equipo). El uso se factura en tu cuenta de Anthropic, normalmente unos céntimos por pregunta. También puedes usar un modelo local gratuito.'}</div></div>
      <a class="btn primary" href="#/settings">Configurar</a></div></div>`}
    <div class="chat">
      <div class="chat-log" id="log"></div>
      <div class="chat-input"><textarea id="q" rows="1" placeholder="Pregunta sobre tu cartera…"></textarea><button class="btn primary" id="send">${ic('send', 'sm')}</button></div>
      <div class="xs dim" style="margin-top:8px;text-align:center">Las respuestas pueden contener errores y no constituyen asesoramiento financiero.</div>
    </div>`;
  const log = el.querySelector('#log');
  const q = el.querySelector('#q');
  const draw = (pending = false) => {
    log.innerHTML = messages.length ? messages.map((m) => m.role === 'user'
      ? `<div class="msg user">${esc(m.content)}</div>`
      : `<div class="msg assistant"><span class="ai-avatar">${ic('sparkles', 'sm')}</span><div class="body">${markdown(m.content)}</div></div>`).join('')
      : `<div style="margin:auto;text-align:center;max-width:640px"><span class="ai-avatar" style="width:52px;height:52px;margin:0 auto 14px">${ic('sparkles', 'lg')}</span>
          <h2 style="margin-bottom:6px">¿En qué te ayudo hoy?</h2><p class="muted" style="margin-top:0">Elige una sugerencia o escribe tu pregunta.</p>
          <div class="suggest" style="justify-content:center">${SUGGESTIONS.map((s, i) => `<button data-s="${i}">${esc(s)}</button>`).join('')}</div></div>`;
    if (pending) log.insertAdjacentHTML('beforeend', `<div class="msg assistant"><span class="ai-avatar">${ic('sparkles', 'sm')}</span><div class="body muted"><span class="spin">${ic('refresh-cw', 'sm')}</span> Analizando tu cartera…</div></div>`);
    log.querySelectorAll('[data-s]').forEach((b) => b.onclick = () => send(tr(SUGGESTIONS[+b.dataset.s])));
    log.scrollTop = log.scrollHeight;
  };
  let busy = false;
  const send = async (text) => {
    text = (text ?? q.value).trim();
    if (!text || busy) return;
    busy = true;
    q.value = ''; q.style.height = '';
    messages.push({ role: 'user', content: text });
    draw(true);
    try {
      const r = await api('/ai/chat', { method: 'POST', body: { messages, lang: LANG } });
      messages.push({ role: 'assistant', content: r.text + (r.truncated ? '\n\n_(respuesta truncada)_' : '') });
      saveChat(messages);
    } catch (e) {
      messages.pop();
      toast(e.message, 'err');
      q.value = text;
    }
    busy = false;
    draw();
  };
  el.querySelector('#send').onclick = () => send();
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  q.addEventListener('input', () => { q.style.height = 'auto'; q.style.height = Math.min(200, q.scrollHeight) + 'px'; });
  el.querySelector('#clear').onclick = () => { messages.length = 0; saveChat(messages); draw(); };
  draw();
  q.focus();
}
