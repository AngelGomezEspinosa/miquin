import {
  state, api, money, bigMoney, pct, num, cls, esc, ic, loadingHTML, lineChart, modal, toast, confirmDialog, fdateLong, today, ring, moneyPlain, colorFor,
} from '../core.js';

// Future value with monthly compounding and monthly contributions.
const fv = (pv, monthly, ratePct, months) => {
  const r = ratePct / 100 / 12;
  if (!r) return pv + monthly * months;
  const g = Math.pow(1 + r, months);
  return pv * g + monthly * ((g - 1) / r);
};
const requiredMonthly = (pv, target, ratePct, months) => {
  if (months <= 0) return Infinity;
  const r = ratePct / 100 / 12;
  const g = Math.pow(1 + r, months);
  const need = target - pv * g;
  if (need <= 0) return 0;
  return r ? (need * r) / (g - 1) : need / months;
};
const monthsBetween = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / (30.4375 * 86400000)));

export default async function planning(el, params, stale) {
  el.innerHTML = loadingHTML('Cargando tu plan…');
  const [goals, nw] = await Promise.all([api('/goals'), api('/networth?offline=1')]);
  if (stale()) return;
  let tab = params[0] || localStorage.getItem('miquin.planTab') || 'goals';
  el.innerHTML = `
    <div class="page-head"><div><h1>Planificación financiera</h1><p>Define tus metas, planifica tu jubilación y simula escenarios con tu patrimonio real.</p></div></div>
    <div class="tabs" id="pTabs"><button data-t="goals">${ic('target', 'sm')} Objetivos</button><button data-t="retirement">${ic('piggy-bank', 'sm')} Jubilación</button><button data-t="sim">${ic('trending-up', 'sm')} Simulador</button></div>
    <div id="pBody"></div>`;
  const body = el.querySelector('#pBody');
  const show = () => {
    el.querySelectorAll('#pTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    if (tab === 'goals') goalsTab(body, goals.filter((g) => g.kind === 'goal'), nw);
    else if (tab === 'retirement') retirementTab(body, goals.find((g) => g.kind === 'retirement'), nw);
    else simTab(body, nw);
  };
  el.querySelectorAll('#pTabs button').forEach((b) => b.onclick = () => { tab = b.dataset.t; localStorage.setItem('miquin.planTab', tab); show(); });
  show();
}

function goalsTab(body, goals, nw) {
  const now = today();
  const cards = goals.map((g, i) => {
    const cur = g.linked ? nw.netWorth : g.initial || 0;
    const months = g.target_date ? monthsBetween(now, g.target_date) : 120;
    const proj = fv(cur, g.monthly || 0, g.expected_return || 0, months);
    const need = requiredMonthly(cur, g.target, g.expected_return || 0, months);
    const onTrack = proj >= g.target;
    const progress = g.target ? cur / g.target : 0;
    return `<div class="card" data-g="${g.id}" style="cursor:pointer">
      <div class="row" style="gap:16px;align-items:flex-start">${ring(Math.min(1, progress), { size: 70, color: colorFor(i) })}
        <div style="flex:1;min-width:0"><div class="row" style="justify-content:space-between"><h3>${esc(g.name)}</h3><span class="pill" style="color:${onTrack ? 'var(--green)' : 'var(--amber)'}">${onTrack ? 'En camino' : 'Por debajo'}</span></div>
          <div class="small muted" style="margin-top:4px">${g.target_date ? 'Fecha objetivo ' + fdateLong(g.target_date) : 'Sin fecha'} · ${g.linked ? 'vinculado a tu patrimonio neto' : 'ahorro independiente'}</div>
          <div class="kpi-grid" style="grid-template-columns:repeat(4,minmax(0,1fr));margin-top:14px">
            <div class="k"><div class="l">Actual</div><div class="v">${money(cur)}</div></div>
            <div class="k"><div class="l">Objetivo</div><div class="v">${money(g.target)}</div></div>
            <div class="k"><div class="l">Proyección</div><div class="v ${onTrack ? 'pos' : ''}">${money(proj)}</div></div>
            <div class="k"><div class="l">Ahorro mensual necesario</div><div class="v">${Number.isFinite(need) ? money(need) : '—'}</div></div>
          </div></div></div></div>`;
  }).join('');
  body.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:16px"><span class="muted">${goals.length} objetivos</span><button class="btn primary" id="newGoal">${ic('plus', 'sm')} Nuevo objetivo</button></div>
    ${goals.length ? `<div class="stack">${cards}</div><div class="card" style="margin-top:24px"><div class="card-head"><h3>Proyección de objetivos</h3></div><div class="chart-box"><canvas id="gChart"></canvas></div></div>`
      : `<div class="card empty"><h3>Crea tu primer objetivo</h3><p>Por ejemplo: entrada de una vivienda, fondo de emergencia, independencia financiera, estudios de tus hijos…</p></div>`}`;
  body.querySelector('#newGoal').onclick = () => goalForm();
  body.querySelectorAll('[data-g]').forEach((c) => c.onclick = () => goalForm(goals.find((g) => g.id === +c.dataset.g)));
  if (goals.length) {
    const horizon = Math.max(12, ...goals.map((g) => (g.target_date ? monthsBetween(now, g.target_date) : 120)));
    const step = Math.max(1, Math.round(horizon / 60));
    const labels = [];
    for (let mth = 0; mth <= horizon; mth += step) { const d = new Date(now + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + mth); labels.push(d.toISOString().slice(0, 10)); }
    lineChart(body.querySelector('#gChart'), {
      labels, legend: true,
      datasets: goals.flatMap((g, i) => {
        const cur = g.linked ? nw.netWorth : g.initial || 0;
        return [
          { label: g.name, data: labels.map((_, k) => fv(cur, g.monthly || 0, g.expected_return || 0, k * step)), color: colorFor(i) },
          { label: `Meta ${g.name}`, data: labels.map(() => g.target), color: colorFor(i), dash: [4, 4], width: 1 },
        ];
      }),
    });
  }
}

function goalForm(g = null) {
  modal({
    title: g ? 'Editar objetivo' : 'Nuevo objetivo',
    body: `<div class="form-grid">
      <label class="field full">Nombre<input id="gName" value="${esc(g?.name || '')}" placeholder="p. ej. Entrada de la casa"></label>
      <label class="field">Importe objetivo<input type="number" step="any" id="gTarget" value="${g?.target ?? ''}"></label>
      <label class="field">Fecha objetivo<input type="date" id="gDate" value="${g?.target_date || ''}" min="${today()}"></label>
      <label class="field">Aportación mensual<input type="number" step="any" id="gMonthly" value="${g?.monthly ?? 0}"></label>
      <label class="field">Rentabilidad anual esperada (%)<input type="number" step="0.1" id="gRet" value="${g?.expected_return ?? 6}"></label>
      <label class="check full"><input type="checkbox" id="gLinked" ${g ? (g.linked ? 'checked' : '') : 'checked'}> Usar mi patrimonio neto actual como punto de partida</label>
      <label class="field" id="gInitWrap">Ahorro actual para este objetivo<input type="number" step="any" id="gInit" value="${g?.initial ?? 0}"></label>
    </div>`,
    foot: `${g ? '<button class="btn danger" id="gDel" style="margin-right:auto">Eliminar</button>' : ''}<button class="btn" data-close>Cancelar</button><button class="btn primary" id="gSave">Guardar</button>`,
    onMount: (m, close) => {
      const sync = () => { m.querySelector('#gInitWrap').hidden = m.querySelector('#gLinked').checked; };
      m.querySelector('#gLinked').onchange = sync; sync();
      m.querySelector('#gSave').onclick = async () => {
        const v = (id) => m.querySelector(id).value;
        const body = { name: v('#gName'), kind: 'goal', target: +v('#gTarget') || 0, target_date: v('#gDate') || null, monthly: +v('#gMonthly') || 0, expected_return: +v('#gRet') || 0, linked: m.querySelector('#gLinked').checked, initial: +v('#gInit') || 0, color: null, params: null };
        if (!body.name || !body.target) return toast('Indica nombre e importe', 'err');
        await api('/goals' + (g ? '/' + g.id : ''), { method: g ? 'PUT' : 'POST', body });
        close(); window.dispatchEvent(new Event('hashchange'));
      };
      m.querySelector('#gDel')?.addEventListener('click', async () => {
        if (!(await confirmDialog('¿Eliminar este objetivo?'))) return;
        await api('/goals/' + g.id, { method: 'DELETE' }); close(); window.dispatchEvent(new Event('hashchange'));
      });
    },
  });
}

const RET_DEFAULTS = { age: 35, retireAge: 65, lifeExpectancy: 90, monthlyExpenses: 2000, pension: 900, inflation: 2.5, returnPre: 6, returnPost: 4, monthlySavings: 500, useNetWorth: true, currentSavings: 0, savingsGrowth: 2, volPre: 15, volPost: 8 };

// Small seeded PRNG so the Monte Carlo result does not jump around while editing the inputs.
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/**
 * Monte Carlo of the retirement plan: yearly returns are lognormal with the given mean and volatility,
 * in today's money. Returns the success rate and the 10/50/90 percentiles of capital by age.
 */
export function monteCarlo(p, current, runs = 1000) {
  const rand = rng(12345);
  const normal = () => { let u = 0; while (!u) u = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand()); };
  const draw = (mean, vol) => {
    const s = Math.log(1 + (vol / 100) ** 2 / (1 + mean / 100) ** 2); // variance of log-returns matching the volatility
    return Math.exp(Math.log(1 + mean / 100) - s / 2 + Math.sqrt(s) * normal()) / (1 + p.inflation / 100) - 1;
  };
  const need = Math.max(0, (p.monthlyExpenses - p.pension) * 12);
  const years = [];
  for (let a = p.age; a <= p.lifeExpectancy; a++) years.push(a);
  const paths = years.map(() => new Float64Array(runs));
  let ok = 0;
  const depletion = [];
  for (let k = 0; k < runs; k++) {
    let c = current, saving = p.monthlySavings * 12, broke = null;
    years.forEach((age, i) => {
      paths[i][k] = Math.max(0, c);
      if (age < p.retireAge) { c = c * (1 + draw(p.returnPre, p.volPre)) + saving; saving *= 1 + (p.savingsGrowth || 0) / 100; }
      else { c = c * (1 + draw(p.returnPost, p.volPost)) - need; if (c <= 0 && broke == null) broke = age + 1; }
      if (c < 0) c = 0;
    });
    if (broke == null || broke > p.lifeExpectancy) ok++; else depletion.push(broke);
  }
  const q = (arr, f) => { const s = Array.from(arr).sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(f * s.length))]; };
  const iRet = years.indexOf(p.retireAge);
  depletion.sort((a, b) => a - b);
  return {
    years, success: ok / runs,
    p10: paths.map((x) => q(x, 0.1)), p50: paths.map((x) => q(x, 0.5)), p90: paths.map((x) => q(x, 0.9)),
    atRetire: iRet >= 0 ? { p10: q(paths[iRet], 0.1), p50: q(paths[iRet], 0.5), p90: q(paths[iRet], 0.9) } : null,
    // Age at which the money runs out in the worst 10 % of scenarios (null if it lasts in at least 90 %).
    worstDepletion: depletion.length > Math.floor(runs * 0.1) ? depletion[Math.floor(runs * 0.1)] : null,
  };
}

function simulateRetirement(p, current, shift = 0) {
  // Everything in today's money (real returns), yearly steps.
  const realPre = (1 + (p.returnPre + shift) / 100) / (1 + p.inflation / 100) - 1;
  const realPost = (1 + (p.returnPost + shift) / 100) / (1 + p.inflation / 100) - 1;
  const years = [], capital = [];
  let c = current, saving = p.monthlySavings * 12, fiAge = null;
  const need = Math.max(0, (p.monthlyExpenses - p.pension) * 12);
  for (let age = p.age; age <= p.lifeExpectancy; age++) {
    years.push(age); capital.push(Math.max(0, c));
    if (fiAge == null && need > 0 && c * 0.04 >= p.monthlyExpenses * 12) fiAge = age;
    if (age < p.retireAge) { c = c * (1 + realPre) + saving; saving *= 1 + (p.savingsGrowth || 0) / 100; }
    else c = c * (1 + realPost) - need;
  }
  const atRetire = capital[years.indexOf(p.retireAge)] ?? 0;
  const n = p.lifeExpectancy - p.retireAge;
  const required = realPost ? need * (1 - Math.pow(1 + realPost, -n)) / realPost : need * n;
  const runsOut = years.find((a, i) => a >= p.retireAge && capital[i] <= 0) ?? null;
  return { years, capital, atRetire, required, runsOut, fiAge };
}

function retirementTab(body, row, nw) {
  const p = { ...RET_DEFAULTS, ...(row?.params ? JSON.parse(row.params) : {}) };
  const fields = [
    ['age', 'Edad actual', 1], ['retireAge', 'Edad de jubilación', 1], ['lifeExpectancy', 'Esperanza de vida', 1],
    ['monthlyExpenses', 'Gasto mensual deseado (hoy)', 50], ['pension', 'Pensión pública estimada / mes', 50], ['monthlySavings', 'Ahorro mensual', 50],
    ['savingsGrowth', 'Aumento anual del ahorro (%)', 0.5], ['returnPre', 'Rentabilidad antes de jubilarte (%)', 0.1], ['returnPost', 'Rentabilidad tras jubilarte (%)', 0.1], ['inflation', 'Inflación (%)', 0.1],
    ['volPre', 'Volatilidad antes de jubilarte (%)', 0.5], ['volPost', 'Volatilidad tras jubilarte (%)', 0.5],
  ];
  body.innerHTML = `<div class="grid g-main">
    <div class="stack"><div class="card"><div class="card-head"><h3>Tu plan de jubilación</h3><span class="muted small">Importes en euros de hoy (ajustados por inflación)</span></div>
      <div class="grid g3" id="rKpis" style="gap:16px"></div>
      <div class="chart-box lg" style="margin-top:18px"><canvas id="rChart"></canvas></div>
      <div id="rMsg" style="margin-top:14px"></div></div>
      <div class="card"><div class="card-head"><h3>Simulación Monte Carlo</h3><span class="muted small">1000 escenarios con rentabilidades aleatorias</span></div>
        <div class="grid g3" id="mcKpis" style="gap:16px"></div>
        <div class="chart-box lg" style="margin-top:18px"><canvas id="mcChart"></canvas></div>
        <p class="small dim" style="margin-bottom:0">Cada año la rentabilidad se sortea con la media y la volatilidad indicadas (distribución lognormal, en euros de hoy). La banda muestra entre el 10 % peor y el 10 % mejor de los escenarios. No es una predicción: sirve para ver cuánto riesgo asume tu plan.</p></div></div>
    <div class="stack"><div class="card"><div class="card-head"><h3>Parámetros</h3><button class="btn sm primary" id="rSave">Guardar</button></div>
      <label class="check" style="margin-bottom:12px"><input type="checkbox" id="useNw" ${p.useNetWorth ? 'checked' : ''}> Partir de mi patrimonio neto (${money(nw.netWorth)})</label>
      <label class="field" id="curWrap" style="margin-bottom:12px">Ahorro actual para la jubilación<input type="number" step="any" id="f_currentSavings" value="${p.currentSavings}"></label>
      <div class="form-grid">${fields.map(([k, l, st]) => `<label class="field">${l}<input type="number" step="${st}" id="f_${k}" value="${p[k]}"></label>`).join('')}</div>
      <p class="small dim" style="margin-bottom:0">Simulación determinista anual con rentabilidades reales. Los escenarios pesimista/optimista restan/suman 2 puntos a la rentabilidad. La volatilidad solo se usa en la simulación Monte Carlo (15 % es habitual en renta variable global; 5-8 % en una cartera conservadora).</p></div></div></div>`;
  let chart, mcChart;
  const calc = () => {
    for (const [k] of fields) p[k] = +body.querySelector('#f_' + k).value || 0;
    p.useNetWorth = body.querySelector('#useNw').checked;
    p.currentSavings = +body.querySelector('#f_currentSavings').value || 0;
    body.querySelector('#curWrap').hidden = p.useNetWorth;
    if (p.retireAge <= p.age || p.lifeExpectancy <= p.retireAge) return;
    const current = p.useNetWorth ? Math.max(0, nw.netWorth) : p.currentSavings;
    const base = simulateRetirement(p, current), pes = simulateRetirement(p, current, -2), opt = simulateRetirement(p, current, 2);
    const gap = base.atRetire - base.required;
    // Monthly savings needed to close the gap (binary search).
    let lo = 0, hi = 50000;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; const s = simulateRetirement({ ...p, monthlySavings: mid }, current); if (s.atRetire >= s.required) hi = mid; else lo = mid; }
    body.querySelector('#rKpis').innerHTML = `
      <div class="kpi"><div class="l">Capital al jubilarte (${p.retireAge})</div><div class="v mono">${money(base.atRetire)}</div><div class="s">Pesimista ${money(pes.atRetire, null, { compact: true })} · Optimista ${money(opt.atRetire, null, { compact: true })}</div></div>
      <div class="kpi"><div class="l">Capital necesario</div><div class="v mono">${money(base.required)}</div><div class="s">${money(Math.max(0, p.monthlyExpenses - p.pension))}/mes durante ${p.lifeExpectancy - p.retireAge} años</div></div>
      <div class="kpi"><div class="l">${gap >= 0 ? 'Excedente' : 'Déficit'}</div><div class="v mono ${cls(gap)}">${money(gap, null, { sign: true })}</div><div class="s">Ahorro mensual necesario: <b style="color:var(--text)">${money(hi)}</b></div></div>`;
    body.querySelector('#rMsg').innerHTML = `<div class="notice" style="margin:0">${ic(gap >= 0 ? 'check' : 'info')} ${gap >= 0
      ? `Vas por buen camino. ${base.fiAge ? `Según la regla del 4 %, podrías alcanzar la independencia financiera a los <b style="color:var(--text)">${base.fiAge}</b> años.` : ''}`
      : `Con el plan actual el dinero se agotaría a los <b style="color:var(--text)">${base.runsOut ?? '—'}</b> años. Necesitas ahorrar ${money(hi)} al mes, jubilarte más tarde o reducir gastos.`}</div>`;
    chart?.destroy();
    chart = lineChart(body.querySelector('#rChart'), {
      labels: base.years.map(String), legend: true,
      datasets: [
        { label: 'Escenario base', data: base.capital, color: '#4f72f0', fill: true },
        { label: 'Pesimista', data: pes.capital, color: '#f2463d', width: 1.2, dash: [4, 4] },
        { label: 'Optimista', data: opt.capital, color: '#3ccf7f', width: 1.2, dash: [4, 4] },
      ],
    });
    const mc = monteCarlo(p, current);
    const sc = mc.success;
    body.querySelector('#mcKpis').innerHTML = `
      <div class="kpi"><div class="l">Probabilidad de que el dinero dure hasta los ${p.lifeExpectancy}</div><div class="row" style="gap:12px;align-items:center">${ring(sc, { size: 58 })}<div class="v mono ${sc >= 0.85 ? 'pos' : sc >= 0.6 ? '' : 'neg'}">${pct(sc, { sign: false, digits: 0 })}</div></div></div>
      <div class="kpi"><div class="l">Capital al jubilarte (mediana)</div><div class="v mono">${money(mc.atRetire?.p50)}</div><div class="s">10 % peor ${money(mc.atRetire?.p10, null, { compact: true })} · 10 % mejor ${money(mc.atRetire?.p90, null, { compact: true })}</div></div>
      <div class="kpi"><div class="l">En el 10 % de escenarios peores</div><div class="v mono">${mc.worstDepletion ? `se agota a los ${mc.worstDepletion}` : 'dura toda la vida'}</div><div class="s">${sc >= 0.85 ? 'Plan robusto frente a malos años de mercado' : sc >= 0.6 ? 'Plan ajustado: conviene un margen de seguridad' : 'Plan frágil: aumenta el ahorro o reduce el gasto'}</div></div>`;
    mcChart?.destroy();
    mcChart = lineChart(body.querySelector('#mcChart'), {
      labels: mc.years.map(String), legend: true,
      datasets: [
        { label: '10 % mejor', data: mc.p90, color: '#3ccf7f', width: 1, fill: '+2', fillTarget: '+2' },
        { label: 'Mediana', data: mc.p50, color: '#4f72f0', width: 2 },
        { label: '10 % peor', data: mc.p10, color: '#f2463d', width: 1 },
      ],
    });
  };
  body.querySelectorAll('input').forEach((i) => i.addEventListener('input', calc));
  calc();
  body.querySelector('#rSave').onclick = async () => {
    const payload = { name: 'Jubilación', kind: 'retirement', target: 0, target_date: null, initial: 0, monthly: p.monthlySavings, expected_return: p.returnPre, linked: p.useNetWorth, params: p, color: null };
    await api('/goals' + (row ? '/' + row.id : ''), { method: row ? 'PUT' : 'POST', body: payload });
    toast('Plan de jubilación guardado');
    if (!row) window.dispatchEvent(new Event('hashchange'));
  };
}

function simTab(body, nw) {
  body.innerHTML = `<div class="grid g-main">
    <div class="card"><div class="card-head"><h3>Interés compuesto</h3></div><div id="sKpis" class="grid g3" style="gap:16px"></div><div class="chart-box lg" style="margin-top:18px"><canvas id="sChart"></canvas></div></div>
    <div class="card"><div class="card-head"><h3>Parámetros</h3></div><div class="form-grid">
      <label class="field full">Capital inicial<input type="number" id="sInit" value="${Math.round(Math.max(0, nw.netWorth))}"></label>
      <label class="field">Aportación mensual<input type="number" id="sMonthly" value="500"></label>
      <label class="field">Años<input type="number" id="sYears" value="25"></label>
      <label class="field">Rentabilidad anual (%)<input type="number" step="0.1" id="sRet" value="7"></label>
      <label class="field">Inflación (%)<input type="number" step="0.1" id="sInf" value="2.5"></label>
      <label class="field full">Comisión anual (TER, %)<input type="number" step="0.01" id="sTer" value="0.2"></label></div></div></div>`;
  let chart;
  const calc = () => {
    const v = (id) => +body.querySelector(id).value || 0;
    const init = v('#sInit'), m = v('#sMonthly'), yrs = Math.min(80, Math.max(1, v('#sYears'))), ret = v('#sRet') - v('#sTer'), inf = v('#sInf');
    const labels = [], total = [], contrib = [], real = [];
    for (let y = 0; y <= yrs; y++) {
      labels.push(String(new Date().getFullYear() + y));
      const t = fv(init, m, ret, y * 12);
      total.push(t); contrib.push(init + m * 12 * y); real.push(t / Math.pow(1 + inf / 100, y));
    }
    const end = total[total.length - 1], c = contrib[contrib.length - 1];
    body.querySelector('#sKpis').innerHTML = `
      <div class="kpi"><div class="l">Valor final</div><div class="v mono">${money(end)}</div><div class="s">${money(real[real.length - 1])} en euros de hoy</div></div>
      <div class="kpi"><div class="l">Aportado</div><div class="v mono">${money(c)}</div></div>
      <div class="kpi"><div class="l">Intereses generados</div><div class="v mono pos">${money(end - c, null, { sign: true })}</div><div class="s">Renta del 4 %: ${money(end * 0.04 / 12)}/mes</div></div>`;
    chart?.destroy();
    chart = lineChart(body.querySelector('#sChart'), {
      labels, legend: true,
      datasets: [
        { label: 'Valor', data: total, color: '#4f72f0', fill: true },
        { label: 'Aportado', data: contrib, color: '#999999', dash: [4, 4], width: 1.2 },
        { label: 'Valor real (hoy)', data: real, color: '#5fc6b4', width: 1.3 },
      ],
    });
  };
  body.querySelectorAll('input').forEach((i) => i.addEventListener('input', calc));
  calc();
}
