import {
  state, api, money, bigMoney, pct, chg, cls, esc, ic, loadingHTML, gqLine, downsample, donutBlock, barChart, modal, toast, confirmDialog,
  seg, bindSeg, fdateLong, MONTHS, moneyPlain, today, invalidate,
} from '../core.js';
import { sliceRange } from './dashboard.js';

const LIAB_TYPES = { mortgage: 'Hipoteca', loan: 'Préstamo', car: 'Préstamo de coche', student: 'Préstamo de estudios', card: 'Tarjeta de crédito', other: 'Otra deuda' };
const INCOME_CATS = ['Nómina', 'Freelance', 'Alquileres', 'Pensión', 'Otros ingresos'];
const EXPENSE_CATS = ['Vivienda', 'Alimentación', 'Transporte', 'Suministros', 'Ocio', 'Salud', 'Educación', 'Seguros', 'Viajes', 'Compras', 'Otros gastos'];

export default async function networth(el, params, stale) {
  el.innerHTML = loadingHTML('Calculando tu patrimonio…');
  const [nw, budget] = await Promise.all([api('/networth'), api('/budget')]);
  if (stale()) return;
  let range = localStorage.getItem('miquin.nwRange') || '365';

  // ---- cash flow (last 12 months) ----
  const months = [];
  const d0 = new Date(today());
  for (let i = 11; i >= 0; i--) months.push(new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  const cfMap = Object.fromEntries(nw.cashflow.map((c) => [c.month, c]));
  const bud = (m, kind) => budget.filter((b) => b.month === m && b.kind === kind).reduce((s, b) => s + b.amount, 0);
  const rows = months.map((m) => {
    const c = cfMap[m] || {};
    return {
      m, income: bud(m, 'income'), expense: bud(m, 'expense'),
      passive: (c.dividends || 0) + (c.interest || 0),
      invested: (c.buys || 0) - (c.sells || 0),
    };
  });
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const inc = sum('income'), exp = sum('expense');
  const savingsRate = inc ? (inc - exp) / inc : null;
  const monthsWithExp = rows.filter((r) => r.expense).length;
  const avgExp = monthsWithExp ? exp / monthsWithExp : 0;
  const passiveCover = avgExp ? (nw.forwardIncome / 12) / avgExp : null;

  el.innerHTML = `
    <div class="page-head"><div><h1>Patrimonio</h1><p>Todo lo que tienes menos lo que debes, y cómo fluye tu dinero cada mes.</p></div></div>
    <div class="grid g-main">
      <div class="stack">
        <div class="card"><div class="card-head" style="margin-bottom:4px"><h3>Patrimonio neto</h3></div>
          <div class="row" style="justify-content:space-between;align-items:flex-end">
            <div><div id="nwHero">${bigMoney(nw.netWorth, null, { cls: 'xl', live: true })}</div><div id="nwChg" style="margin-top:6px"></div></div>
            <div id="rSeg">${seg([['1M', '30'], ['YTD', 'ytd'], ['1A', '365'], ['3A', '1095'], ['Máx', 'max']], range)}</div></div>
          <div class="chart-box" style="margin-top:8px"><canvas id="nwChart"></canvas></div>
          <div class="grid g3" style="margin-top:16px;gap:12px">
            <div><div class="muted small">Activos</div><div class="mono" style="font-size:17px;margin-top:4px">${money(nw.assets)}</div></div>
            <div><div class="muted small">Deudas</div><div class="mono neg" style="font-size:17px;margin-top:4px">${money(-nw.totalLiabilities)}</div></div>
            <div><div class="muted small">Ratio de endeudamiento</div><div class="mono" style="font-size:17px;margin-top:4px">${nw.assets ? pct(nw.totalLiabilities / nw.assets, { sign: false }) : '—'}</div></div>
          </div>
          <p class="small dim" style="margin:12px 0 0">El historial descuenta el saldo actual de las deudas.</p></div>
        <div class="card"><div class="card-head"><h3>Flujo de caja · últimos 12 meses</h3><div class="row"><button class="btn sm" id="addInc">${ic('plus', 'sm')} Ingreso</button><button class="btn sm" id="addExp">${ic('plus', 'sm')} Gasto</button></div></div>
          <div class="grid g4" style="gap:14px;margin-bottom:16px">
            <div class="kpi"><div class="l">Ingresos</div><div class="v mono" style="font-size:18px">${money(inc)}</div></div>
            <div class="kpi"><div class="l">Gastos</div><div class="v mono" style="font-size:18px">${money(exp)}</div></div>
            <div class="kpi"><div class="l">Tasa de ahorro</div><div class="v mono ${cls(savingsRate)}" style="font-size:18px">${savingsRate != null ? pct(savingsRate, { sign: false }) : '—'}</div></div>
            <div class="kpi"><div class="l">Ingresos pasivos</div><div class="v mono" style="font-size:18px">${money(sum('passive'))}</div></div>
          </div>
          <div class="chart-box"><canvas id="cfChart"></canvas></div>
          <div class="small muted" style="margin-top:10px">${passiveCover != null ? `Tus dividendos previstos cubren el <b style="color:var(--text)">${pct(passiveCover, { sign: false, digits: 1 })}</b> de tus gastos mensuales medios.` : 'Registra tus ingresos y gastos mensuales para calcular tu tasa de ahorro y cuánto cubren tus ingresos pasivos.'}</div>
          <div id="budgetList" style="margin-top:14px"></div>
        </div>
      </div>
      <div class="stack">
        <div class="card"><div class="card-head"><h3>Composición</h3></div><div id="compo"></div></div>
        <div class="card"><div class="card-head"><h3>Deudas</h3><button class="btn sm" id="addLiab">${ic('plus', 'sm')} Añadir</button></div><div id="liabs"></div></div>
        <div class="card"><div class="card-head"><h3>Por cartera</h3></div>${nw.byPortfolio.map((p) => `<div class="list-item"><span style="flex:1">${esc(p.key)}</span><span class="mono money">${money(p.value)}</span></div>`).join('') || '<div class="muted small">—</div>'}</div>
      </div>
    </div>`;

  // chart
  let chart;
  const S = nw.series;
  const draw = () => {
    chart?.destroy();
    if (!S.dates.length) return;
    const i0 = sliceRange(S, range === 'ytd' || range === 'max' ? range : +range);
    const ds = downsample(S.dates.slice(i0), [S.values.slice(i0)], 600);
    const base = S.values[i0], last = S.values[S.values.length - 1];
    const set = (v, lbl) => { el.querySelector('#nwChg').innerHTML = chg(base ? (v - base) / Math.abs(base) : null, v - base) + (lbl ? ` <span class="muted small">${lbl}</span>` : ''); };
    set(last);
    chart = gqLine(el.querySelector('#nwChart'), {
      labels: ds.dates, values: ds.arrays[0], baseline: base,
      onHover: (i) => {
        el.querySelector('#nwHero').innerHTML = bigMoney(i == null ? last : ds.arrays[0][i], null, { cls: 'xl', live: i == null });
        set(i == null ? last : ds.arrays[0][i], i == null ? '' : fdateLong(ds.dates[i]));
      },
    });
  };
  draw();
  bindSeg(el, '#rSeg', 'r', (r) => { range = r; localStorage.setItem('miquin.nwRange', r); draw(); });

  // composition
  const items = [...nw.byType];
  const d = donutBlock(items, 'type', { max: 8, layout: 'stack', centerLabel: 'Activos totales' });
  el.querySelector('#compo').innerHTML = d.html;
  d.mount();

  // liabilities
  el.querySelector('#liabs').innerHTML = nw.liabilities.length ? nw.liabilities.map((l) => `
    <div class="pos-row" data-l="${l.id}"><span class="logo sm">${ic(l.type === 'mortgage' ? 'building-2' : l.type === 'card' ? 'credit-card' : 'landmark', 'sm')}</span>
      <div class="mid"><div style="font-weight:600">${esc(l.name)}</div><div class="small muted">${LIAB_TYPES[l.type] || l.type}${l.interest_rate ? ` · ${l.interest_rate} % TIN` : ''}${l.monthly_payment ? ` · ${money(l.monthly_payment, l.currency)}/mes` : ''}</div></div>
      <div class="val"><b class="neg money">${money(-l.balanceBase)}</b>${l.monthly_payment && l.balance ? `<div class="small muted">~${Math.ceil(monthsToPay(l.balance, l.interest_rate || 0, l.monthly_payment))} meses</div>` : ''}</div></div>`).join('')
    : '<div class="empty small" style="padding:20px">Sin deudas registradas. Añade hipotecas o préstamos para ver tu patrimonio neto real.</div>';
  el.querySelectorAll('[data-l]').forEach((r) => r.onclick = () => liabForm(nw.liabilities.find((l) => l.id === +r.dataset.l)));
  el.querySelector('#addLiab').onclick = () => liabForm();

  // cash flow chart
  barChart(el.querySelector('#cfChart'), {
    labels: rows.map((r) => MONTHS[+r.m.slice(5) - 1] + ' ' + r.m.slice(2, 4)), legend: true,
    datasets: [
      { label: 'Ingresos', data: rows.map((r) => r.income), color: '#3ccf7f' },
      { label: 'Gastos', data: rows.map((r) => -r.expense), color: '#f2463d' },
      { label: 'Ingresos pasivos', data: rows.map((r) => r.passive), color: '#f5b142' },
      { label: 'Inversión neta', data: rows.map((r) => r.invested), color: '#4f72f0' },
    ],
  });
  const recent = budget.filter((b) => b.month >= months[0]).sort((a, b) => (a.month < b.month ? 1 : -1));
  el.querySelector('#budgetList').innerHTML = recent.length ? `<div class="muted small" style="margin-bottom:4px">Movimientos registrados</div>${recent.slice(0, 12).map((b) => `
    <div class="list-item"><span class="badge ${b.kind === 'income' ? 'buy' : 'sell'}">${b.kind === 'income' ? 'Ingreso' : 'Gasto'}</span><span style="flex:1">${esc(b.category)}${b.note ? ` <span class="muted small">· ${esc(b.note)}</span>` : ''}</span>
    <span class="muted small">${MONTHS[+b.month.slice(5) - 1]} ${b.month.slice(0, 4)}</span><span class="mono money ${b.kind === 'income' ? 'pos' : 'neg'}" style="width:110px;text-align:right">${money(b.kind === 'income' ? b.amount : -b.amount)}</span>
    <button class="x-btn" data-bdel="${b.id}">${ic('trash-2', 'sm')}</button></div>`).join('')}` : '';
  el.querySelectorAll('[data-bdel]').forEach((b) => b.onclick = async () => { await api('/budget/' + b.dataset.bdel, { method: 'DELETE' }); window.dispatchEvent(new Event('hashchange')); });
  el.querySelector('#addInc').onclick = () => budgetForm('income');
  el.querySelector('#addExp').onclick = () => budgetForm('expense');
}

function monthsToPay(balance, rate, payment) {
  const r = rate / 100 / 12;
  if (!r) return balance / payment;
  const x = 1 - (balance * r) / payment;
  return x > 0 ? -Math.log(x) / Math.log(1 + r) : Infinity;
}

function liabForm(l = null) {
  modal({
    title: l ? 'Editar deuda' : 'Añadir deuda',
    body: `<div class="form-grid">
      <label class="field full">Nombre<input id="lName" value="${esc(l?.name || '')}" placeholder="p. ej. Hipoteca piso"></label>
      <label class="field">Tipo<select id="lType">${Object.entries(LIAB_TYPES).map(([k, v]) => `<option value="${k}" ${l?.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="field">Saldo pendiente<input type="number" step="any" id="lBal" value="${l?.balance ?? ''}"></label>
      <label class="field">Divisa<input id="lCur" value="${esc(l?.currency || state.settings.baseCurrency)}" maxlength="3"></label>
      <label class="field">Interés anual (%)<input type="number" step="any" id="lRate" value="${l?.interest_rate ?? ''}"></label>
      <label class="field">Cuota mensual<input type="number" step="any" id="lPay" value="${l?.monthly_payment ?? ''}"></label>
    </div>`,
    foot: `${l ? '<button class="btn danger" id="lDel" style="margin-right:auto">Eliminar</button>' : ''}<button class="btn" data-close>Cancelar</button><button class="btn primary" id="lSave">Guardar</button>`,
    onMount: (m, close) => {
      const v = (id) => m.querySelector(id).value;
      m.querySelector('#lSave').onclick = async () => {
        const body = { name: v('#lName'), type: v('#lType'), balance: +v('#lBal') || 0, currency: v('#lCur').toUpperCase(), interest_rate: v('#lRate') === '' ? null : +v('#lRate'), monthly_payment: v('#lPay') === '' ? null : +v('#lPay'), updated_at: today() };
        try {
          await api('/liabilities' + (l ? '/' + l.id : ''), { method: l ? 'PUT' : 'POST', body });
          close(); window.dispatchEvent(new Event('hashchange'));
        } catch (e) { toast(e.message, 'err'); }
      };
      m.querySelector('#lDel')?.addEventListener('click', async () => {
        if (!(await confirmDialog('¿Eliminar esta deuda?'))) return;
        await api('/liabilities/' + l.id, { method: 'DELETE' }); close(); window.dispatchEvent(new Event('hashchange'));
      });
    },
  });
}

function budgetForm(kind) {
  const cats = kind === 'income' ? INCOME_CATS : EXPENSE_CATS;
  modal({
    title: kind === 'income' ? 'Añadir ingreso' : 'Añadir gasto',
    body: `<div class="form-grid">
      <label class="field">Mes<input type="month" id="bMonth" value="${today().slice(0, 7)}"></label>
      <label class="field">Importe (${state.settings.baseCurrency})<input type="number" step="any" min="0" id="bAmt"></label>
      <label class="field">Categoría<select id="bCat">${cats.map((c) => `<option>${c}</option>`).join('')}</select></label>
      <label class="field">Nota<input id="bNote" placeholder="Opcional"></label>
      <label class="check full"><input type="checkbox" id="bRepeat"> Repetir en los 11 meses anteriores (gasto/ingreso fijo)</label></div>`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="bSave">Guardar</button>',
    onMount: (m, close) => {
      m.querySelector('#bSave').onclick = async () => {
        const amount = +m.querySelector('#bAmt').value;
        if (!(amount > 0)) return toast('Importe inválido', 'err');
        const month = m.querySelector('#bMonth').value;
        const list = [month];
        if (m.querySelector('#bRepeat').checked) for (let i = 1; i < 12; i++) { const d = new Date(month + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - i); list.push(d.toISOString().slice(0, 7)); }
        for (const mo of list) await api('/budget', { method: 'POST', body: { month: mo, kind, category: m.querySelector('#bCat').value, amount, note: m.querySelector('#bNote').value } });
        close(); window.dispatchEvent(new Event('hashchange'));
      };
    },
  });
}
