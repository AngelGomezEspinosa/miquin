import { state, api, chartTheme, destroyCharts, esc, invalidate, loadOverview, openTxForm, assetSearch, toast, ic, fdateLong, logo, LANG } from './core.js';
import { startTranslation, setLang } from './i18n.js';
import dashboard from './views/dashboard.js';
import transactions from './views/transactions.js';
import performance from './views/performance.js';
import analysis from './views/analysis.js';
import dividends from './views/dividends.js';
import rebalance from './views/rebalance.js';
import dca from './views/dca.js';
import reports from './views/reports.js';
import watchlist from './views/watchlist.js';
import settings from './views/settings.js';
import asset from './views/asset.js';
import networth from './views/networth.js';
import planning from './views/planning.js';
import ai from './views/ai.js';
import connect from './views/connect.js';

const routes = { '': dashboard, transactions, performance, analysis, dividends, rebalance, dca, reports, watchlist, settings, asset, networth, planning, ai, connect };
const view = document.getElementById('view');
let renderSeq = 0;

async function render() {
  const seq = ++renderSeq;
  const [name, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  const fn = routes[name] || dashboard;
  const active = routes[name] ? name : '';
  document.querySelectorAll('#nav a[data-route], #bottomnav a').forEach((a) => a.classList.toggle('active', a.dataset.route === active));
  closePops();
  destroyCharts();
  window.scrollTo(0, 0);
  try {
    const out = document.createElement('div');
    view.replaceChildren(out);
    await fn(out, rest.map(decodeURIComponent), () => seq !== renderSeq);
  } catch (e) {
    console.error(e);
    if (seq === renderSeq) view.innerHTML = `<div class="card empty"><h3>Algo ha fallado</h3><p>${esc(e.message)}</p><button class="btn" onclick="location.reload()">Reintentar</button></div>`;
  }
}

export async function reloadPortfolios() {
  state.portfolios = await api('/portfolios');
}

// ---------- popovers ----------
let openPop = null;
function closePops() { openPop?.remove(); openPop = null; }
document.addEventListener('click', (e) => { if (openPop && !openPop.contains(e.target)) closePops(); });
function popover(anchor, html, cls = '') {
  closePops();
  const el = document.createElement('div');
  el.className = 'menu-pop ' + cls;
  el.innerHTML = html;
  anchor.parentElement.appendChild(el);
  openPop = el;
  return el;
}

function avatarMenu(btn) {
  const theme = document.documentElement.dataset.theme || 'dark';
  const el = popover(btn, `
    <div style="padding:10px 10px 8px"><b>${esc(state.settings.userName || 'Mi cuenta')}</b><div class="small muted">Datos locales</div></div>
    <div class="sep"></div>
    <a href="#/connect">${ic('wallet')} Conectar bróker</a>
    <a href="#/transactions">${ic('arrow-right-left')} Transacciones</a>
    <a href="#/performance">${ic('trending-up')} Rendimiento</a>
    <a href="#/dca">${ic('piggy-bank')} Próxima aportación</a>
    <a href="#/rebalance">${ic('scale')} Rebalanceo</a>
    <a href="#/reports">${ic('file-text')} Informes fiscales</a>
    <a href="#/watchlist">${ic('star')} Watchlist</a>
    <div class="sep"></div>
    <button id="mPrivacy">${ic(state.settings.privacy ? 'eye' : 'eye-off')} ${state.settings.privacy ? 'Mostrar importes' : 'Ocultar importes'}</button>
    <button id="mTheme">${ic(theme === 'dark' ? 'sun' : 'moon')} Tema ${theme === 'dark' ? 'claro' : 'oscuro'}</button>
    <button id="mRefresh">${ic('refresh-cw')} Actualizar cotizaciones</button>
    ${installPrompt ? `<button id="mInstall">${ic('download')} Instalar como aplicación</button>` : ''}
    <a href="#/settings">${ic('settings')} Ajustes e importación</a>
    <button id="mLang" data-noi18n>${ic('circle-user')} ${LANG === 'en' ? 'Español' : 'English'}</button>`);
  el.querySelector('#mLang').onclick = () => setLang(LANG === 'en' ? 'es' : 'en');
  el.querySelectorAll('a').forEach((a) => a.addEventListener('click', closePops));
  el.querySelector('#mPrivacy').onclick = async () => { await togglePrivacy(); closePops(); };
  el.querySelector('#mTheme').onclick = () => {
    const t = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    localStorage.setItem('miquin.theme', t);
    chartTheme(); closePops(); render();
  };
  el.querySelector('#mInstall')?.addEventListener('click', async () => {
    closePops();
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null;
  });
  el.querySelector('#mRefresh').onclick = async () => {
    closePops();
    toast('Actualizando cotizaciones…');
    try { await loadOverview({ refresh: true }); toast('Cotizaciones actualizadas'); render(); } catch (e) { toast(e.message, 'err'); }
  };
}

const NOTIF_ICON = { alert: 'bell', move: 'trending-up', exdiv: 'calendar', paydiv: 'coins', earnings: 'file-text', dividend: 'coins', watch: 'star' };
async function notifMenu(btn) {
  const el = popover(btn, '<div class="nhead">Notificaciones</div><div class="loading" style="padding:30px"><div class="spinner"></div></div>', 'notif-pop');
  try {
    const list = await api('/notifications');
    localStorage.setItem('miquin.notifSeen', String(list.length ? list[0].date + list.length : ''));
    btn.querySelector('.badge-dot')?.remove();
    el.innerHTML = `<div class="nhead">Notificaciones</div>${list.length ? list.map((n, i) => `
      <div class="notif-item" data-i="${i}">${n.symbol ? logo(n.symbol, n.symbol, 'sm') : `<span class="logo sm">${ic(NOTIF_ICON[n.kind] || 'info', 'sm')}</span>`}
        <div style="flex:1;min-width:0"><div>${esc(n.text)}</div><div class="small muted">${fdateLong(n.date)}</div></div></div>`).join('')
      : '<div class="empty small">Nada nuevo por ahora</div>'}`;
    el.querySelectorAll('.notif-item').forEach((it) => it.onclick = () => {
      const n = list[+it.dataset.i];
      closePops();
      if (n.link) location.hash = n.link;
      else if (n.symbol) location.hash = '#/asset/' + encodeURIComponent(n.symbol);
    });
  } catch (e) { el.innerHTML = `<div class="nhead">Notificaciones</div><div class="empty small">${esc(e.message)}</div>`; }
}
async function checkNotifBadge() {
  try {
    const list = await api('/notifications');
    const key = list.length ? list[0].date + list.length : '';
    if (key && localStorage.getItem('miquin.notifSeen') !== key) document.getElementById('bellBtn').insertAdjacentHTML('beforeend', '<span class="badge-dot"></span>');
  } catch {}
}

async function togglePrivacy() {
  state.settings = await api('/settings', { method: 'PUT', body: { privacy: !state.settings.privacy } });
  document.body.classList.toggle('privacy', !!state.settings.privacy);
  window.dispatchEvent(new Event('privacy-changed'));
}
export { togglePrivacy };

async function init() {
  startTranslation();
  chartTheme();
  try {
    [state.settings, state.portfolios] = await Promise.all([api('/settings'), api('/portfolios')]);
  } catch (e) {
    view.innerHTML = `<div class="card empty"><h3>No se puede conectar con el servidor local</h3><p>${esc(e.message)}</p></div>`;
    return;
  }
  document.body.classList.toggle('privacy', !!state.settings.privacy);
  document.getElementById('avatarBtn').textContent = (state.settings.userName || 'M').trim().charAt(0).toUpperCase();
  assetSearch(document.getElementById('globalSearch'), {
    boxed: true, placeholder: 'Buscar acciones, ETFs, cripto o ISIN',
    onSelect: (r) => { location.hash = '#/asset/' + encodeURIComponent(r.symbol); document.querySelector('#globalSearch input').value = ''; },
  });
  document.getElementById('avatarBtn').onclick = (e) => { e.stopPropagation(); openPop?.parentElement === e.currentTarget.parentElement ? closePops() : avatarMenu(e.currentTarget); };
  document.getElementById('bellBtn').onclick = (e) => { e.stopPropagation(); openPop?.parentElement === e.currentTarget.parentElement ? closePops() : notifMenu(e.currentTarget); };
  window.addEventListener('hashchange', render);
  window.addEventListener('data-changed', async () => { await reloadPortfolios(); render(); });
  window.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement?.tagName)) { e.preventDefault(); document.querySelector('#globalSearch input').focus(); }
  });
  render();
  setTimeout(checkNotifBadge, 2500);
}

// Installable app (PWA). Not inside the mobile app, which has no web server.
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
if (!window.miquinBackend && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

window.miquin = { openTxForm };
init();
