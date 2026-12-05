// Interface language. The views are written in Spanish; for English, visible text is translated at runtime
// with a phrase dictionary: whole text first, then known phrases inside longer texts.
import { EN, EN_PATTERNS } from './i18n-en.js';

export const LANG = localStorage.getItem('miquin.lang') === 'en' ? 'en' : 'es';
export const LOCALE = LANG === 'en' ? 'en-GB' : 'es-ES';
export function setLang(l) {
  localStorage.setItem('miquin.lang', l === 'en' ? 'en' : 'es');
  location.reload();
}

const DICT = new Map(Object.entries(EN));
const LETTERS = /[A-Za-zÁÉÍÓÚáéíóúñÑ]{2}/;
// Phrases inside longer texts, longest first, matched as whole words.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const FRAGMENTS = [...DICT.keys()].filter((k) => k.length >= 3).sort((a, b) => b.length - a.length);
const FRAG_RE = new RegExp(`(?<![\\p{L}\\d])(?:${FRAGMENTS.map(escapeRe).join('|')})(?![\\p{L}\\d])`, 'gu');

/** Translates one visible string (no-op in Spanish). */
export function tr(s) {
  if (LANG === 'es' || s == null || typeof s !== 'string' || !LETTERS.test(s)) return s;
  const lead = s.match(/^\s*/)[0], trail = s.match(/\s*$/)[0];
  const core = s.trim();
  const exact = DICT.get(core);
  if (exact != null) return lead + exact + trail;
  let out = core;
  for (const [re, rep] of EN_PATTERNS) if (re.test(out)) { out = out.replace(re, rep); break; }
  out = out.replace(FRAG_RE, (m) => DICT.get(m) ?? m);
  return lead + out + trail;
}

// Text that belongs to the user or to the assistant is left as is.
const SKIP = 'script,style,code,textarea,.msg,.asset-cell .n,[data-noi18n]';
const ATTRS = ['placeholder', 'title', 'aria-label'];

function translateTree(root) {
  if (root.nodeType === 3) { translateText(root); return; }
  if (root.nodeType !== 1) return;
  if (root.closest?.(SKIP)) { if (root.tagName === 'TEXTAREA') translateAttrs(root); return; }
  translateAttrs(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => {
      if (n.nodeType !== 1 || !n.matches(SKIP)) return NodeFilter.FILTER_ACCEPT;
      if (n.tagName === 'TEXTAREA') translateAttrs(n); // its placeholder is interface text, its content is not
      return NodeFilter.FILTER_REJECT;
    },
  });
  let n;
  while ((n = walker.nextNode())) {
    if (n.nodeType === 3) translateText(n);
    else translateAttrs(n);
  }
}
function translateAttrs(el) {
  for (const a of ATTRS) if (el.hasAttribute(a)) { const v = el.getAttribute(a), t = tr(v); if (t !== v) el.setAttribute(a, t); }
}
const done = new WeakMap(); // text node -> value we wrote, so our own changes are not processed again
function translateText(node) {
  const v = node.nodeValue;
  if (!v || done.get(node) === v || !LETTERS.test(v) || node.parentElement?.closest(SKIP)) return;
  const t = tr(v);
  if (t !== v) { done.set(node, t); node.nodeValue = t; }
}

export function startTranslation() {
  if (LANG === 'es') return;
  document.documentElement.lang = 'en';
  document.title = 'miquin';
  translateTree(document.body);
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'characterData') translateText(m.target);
      else if (m.type === 'attributes') { const v = m.target.getAttribute(m.attributeName), t = tr(v); if (t !== v) m.target.setAttribute(m.attributeName, t); }
      else for (const n of m.addedNodes) translateTree(n);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
