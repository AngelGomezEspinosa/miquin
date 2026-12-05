// Third-party files the frontend loads from /vendor (used by the PC server and by the Android build). Node only.
import fs from 'node:fs';
import path from 'node:path';

const NM = path.resolve(import.meta.dirname, '..', '..', 'node_modules');
/** URL path -> file on disk. */
export const VENDOR = {
  '/vendor/chart.js': path.join(NM, 'chart.js', 'dist', 'chart.umd.min.js'),
  ...Object.fromEntries(['400', '500', '600', '700'].map((w) => [`/vendor/fonts/inter-${w}.woff2`, path.join(NM, '@fontsource', 'inter', 'files', `inter-latin-${w}-normal.woff2`)])),
  ...Object.fromEntries(['400', '500'].map((w) => [`/vendor/fonts/dmmono-${w}.woff2`, path.join(NM, '@fontsource', 'dm-mono', 'files', `dm-mono-latin-${w}-normal.woff2`)])),
};

// SVG sprite with the Lucide icons the UI uses (ISC licence).
const ICONS = ['house', 'chart-pie', 'chart-line', 'star', 'bell', 'search', 'settings', 'plus', 'eye', 'eye-off', 'refresh-cw', 'upload', 'download',
  'arrow-up-right', 'arrow-down-right', 'arrow-left', 'chevron-down', 'chevron-right', 'x', 'check', 'trash-2', 'pencil', 'copy', 'wallet', 'landmark',
  'target', 'sparkles', 'coins', 'calendar', 'list', 'scale', 'file-text', 'sliders-horizontal', 'send', 'info', 'trending-up', 'trending-down',
  'piggy-bank', 'building-2', 'credit-card', 'layout-dashboard', 'arrow-right-left', 'circle-user', 'grip-vertical', 'percent', 'flag', 'menu', 'sun', 'moon', 'share-2'];
let sprite = null;
export function iconSprite() {
  if (sprite) return sprite;
  const parts = ICONS.map((n) => {
    const f = path.join(NM, 'lucide-static', 'icons', `${n}.svg`);
    if (!fs.existsSync(f)) return '';
    const inner = fs.readFileSync(f, 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    return `<symbol id="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</symbol>`;
  });
  return (sprite = `<svg xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`);
}
