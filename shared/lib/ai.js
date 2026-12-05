// AI financial assistant with the user's portfolio as context: Claude (Anthropic API) or a local model
// served with an OpenAI-compatible API (Ollama, LM Studio, llama.cpp, vLLM…).
import Anthropic from '@anthropic-ai/sdk';
import { getSecret, getSettings } from './db.js';

const MODEL = 'claude-opus-5-5';

const SYSTEM = `Eres el asistente financiero integrado en miQuin, una aplicación local de seguimiento de inversiones.
Respondes en español, de forma clara y concreta, usando los datos reales de la cartera del usuario que se adjuntan.
- Cita cifras de la cartera cuando sean relevantes (pesos, rentabilidades, dividendos, concentración, costes).
- Puedes analizar diversificación, riesgo, costes, dividendos, rebalanceo y escenarios, y proponer ideas.
- No inventes datos que no estén en el contexto; si falta información, dilo.
- Recuerda brevemente cuando proceda que no es asesoramiento financiero personalizado, sin repetirlo en cada respuesta.
- Formato: Markdown sencillo (títulos cortos, listas, negritas). Sin tablas enormes.`;

function client() {
  const key = getSecret('anthropicKey');
  // Without a stored key the SDK falls back to ANTHROPIC_API_KEY / an `ant auth login` profile.
  return key ? new Anthropic({ apiKey: key }) : new Anthropic();
}

export function portfolioContext(o, extra = {}) {
  const r = (v, d = 2) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));
  const pctv = (v) => (v == null || !Number.isFinite(v) ? null : +(v * 100).toFixed(2));
  return JSON.stringify({
    divisa_base: o.base,
    fecha: o.today,
    resumen: {
      valor: r(o.summary.value), invertido_neto: r(o.summary.netInvested), ganancia_total: r(o.summary.totalGain),
      plusvalia_latente: r(o.summary.unrealized), realizado: r(o.summary.realized), dividendos_cobrados: r(o.summary.dividends),
      comisiones: r(o.summary.fees), efectivo: r(o.summary.cash), twr_pct: pctv(o.summary.twr), tir_anual_pct: pctv(o.summary.irr),
      cagr_pct: pctv(o.summary.cagr), coste_anual_etf_ter: r(o.summary.annualCost), inicio: o.summary.firstDate,
    },
    rendimiento_por_periodo_pct: Object.fromEntries(Object.entries(o.performance).filter(([, p]) => p).map(([k, p]) => [k, { twr: pctv(p.twr), ganancia: r(p.gain) }])),
    benchmark: o.benchmark ? { simbolo: o.benchmark.symbol, rentab_pct: Object.fromEntries(Object.entries(o.benchmark.performance).map(([k, v]) => [k, pctv(v)])), beta: r(o.benchmark.beta), alfa_pct: pctv(o.benchmark.alpha) } : null,
    riesgo: o.risk ? { volatilidad_pct: pctv(o.risk.max?.volatility), sharpe: r(o.risk.max?.sharpe), max_drawdown_pct: pctv(o.risk.maxDrawdown), volatilidad_1a_pct: pctv(o.risk.y1?.volatility) } : null,
    posiciones: o.holdings.slice(0, 60).map((h) => ({
      simbolo: h.symbol.startsWith('M:') ? 'manual' : h.symbol, nombre: h.name, tipo: h.type, sector: h.sector, pais: h.country, divisa: h.currency,
      valor: r(h.value), peso_pct: pctv(h.weight), plusvalia_pct: pctv(h.unrealizedPct), retorno_total: r(h.totalReturnBase),
      rentab_dividendo_pct: pctv(h.dividendYield), ter_pct: pctv(h.ter), desde: h.firstDate,
    })),
    asignacion: Object.fromEntries(['type', 'sector', 'region', 'currency'].map((k) => [k, o.allocation[k].slice(0, 12).map((x) => [x.key, pctv(x.value / (o.summary.value || 1))])])),
    exposicion_real_top: o.allocation.exposure.slice(0, 12).map((e) => [e.name, r(e.value)]),
    dividendos: { prevision_12m: r(o.dividends.forwardAnnual), rentab_pct: pctv(o.dividends.forwardYield), yoc_pct: pctv(o.dividends.yieldOnCost), ultimos_12m: r(o.dividends.last12m), crecimiento_5a_pct: pctv(o.dividends.growth5y) },
    ...extra,
  });
}

const systemText = (lang) => (lang === 'en' ? `${SYSTEM}
- The user has the app in English: answer in English (the portfolio data keys are in Spanish).` : SYSTEM);

export async function chat(messages, context, lang = 'es') {
  if (getSettings().aiProvider === 'local') return chatLocal(messages, context, lang);
  const c = client();
  const resp = await c.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium' },
    system: [
      { type: 'text', text: systemText(lang) },
      { type: 'text', text: `Datos actuales de la cartera del usuario (JSON):\n${context}`, cache_control: { type: 'ephemeral' } },
    ],
    messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) })),
  });
  if (resp.stop_reason === 'refusal') {
    return { text: 'No puedo responder a esa petición. Prueba a reformularla.', refusal: true };
  }
  const text = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  return { text: text || '(sin respuesta)', model: resp.model, truncated: resp.stop_reason === 'max_tokens' };
}

// ---------------- local model (OpenAI-compatible API) ----------------
class LocalAiError extends Error {}
const localHeaders = () => {
  const key = getSecret('localAiKey');
  return { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) };
};
async function localFetch(url, init, timeoutMs) {
  let r;
  try {
    r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    if (e.name === 'TimeoutError') throw new LocalAiError('El modelo local tarda demasiado en responder. Prueba con un modelo más pequeño.');
    throw new LocalAiError(`No se pudo conectar con el servidor local (${new URL(url).origin}). ¿Está arrancado Ollama o LM Studio, con su servidor activado?`);
  }
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    let msg = body;
    try { msg = JSON.parse(body).error?.message || JSON.parse(body).error || body; } catch {}
    throw new LocalAiError(`El servidor local respondió ${r.status}: ${String(msg).slice(0, 300)}`);
  }
  return r.json();
}

/** Ids of the models a local server offers. */
export async function localModels(base) {
  if (!/^https?:\/\//i.test(base || '')) throw new LocalAiError('Indica la URL del servidor, p. ej. http://localhost:11434/v1');
  const j = await localFetch(`${base.replace(/[/]+$/, '')}/models`, { headers: localHeaders() }, 15000);
  return (j.data || j.models || []).map((m) => m.id || m.name).filter(Boolean);
}

async function chatLocal(messages, context, lang) {
  const s = getSettings();
  if (!s.localAiModel) throw new LocalAiError('Elige el modelo local en Ajustes → Asistente IA.');
  const j = await localFetch(`${s.localAiUrl.replace(/[/]+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: localHeaders(),
    body: JSON.stringify({
      model: s.localAiModel,
      temperature: 0.3,
      stream: false,
      messages: [
        { role: 'system', content: `${systemText(lang)}

Datos actuales de la cartera del usuario (JSON):
${context}` },
        ...messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) })),
      ],
    }),
  }, 10 * 60 * 1000);
  const choice = j.choices?.[0];
  // Reasoning models (Qwen3, DeepSeek-R1…) may include their thinking inline: keep only the answer.
  const text = String(choice?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*<\/think>/, '').trim();
  return { text: text || '(sin respuesta)', model: j.model || s.localAiModel, truncated: choice?.finish_reason === 'length' };
}

export function describeError(e) {
  if (e instanceof LocalAiError) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return 'Clave de API de Anthropic no válida. Revísala en Ajustes.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'La clave de API no tiene permiso para usar este modelo.';
  if (e instanceof Anthropic.RateLimitError) return 'Límite de peticiones alcanzado. Espera un momento y reintenta.';
  if (e instanceof Anthropic.APIConnectionError) return 'No se pudo conectar con la API de Anthropic. Revisa tu conexión.';
  if (e instanceof Anthropic.APIError) return `Error de la API (${e.status}): ${e.message}`;
  if (/api key|apiKey|credentials/i.test(e?.message || '')) return 'Configura tu clave de API de Anthropic en Ajustes para usar el asistente.';
  return e?.message || 'Error desconocido';
}
