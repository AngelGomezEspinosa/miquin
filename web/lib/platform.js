// What differs between the PC server and the mobile app: database, files, environment and HTTP.
// This is the PC (Node) version; the Android version is android/lib/platform.mobile.js (chosen via "#platform" in package.json).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const IS_MOBILE = false;
export const env = (k) => process.env[k];

export const DATA_DIR = process.env.MIQUIN_DATA ? path.resolve(process.env.MIQUIN_DATA) : path.resolve(import.meta.dirname, '..', '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
export const db = new DatabaseSync(path.join(DATA_DIR, 'miquin.db'));

/** GET request with everything read: { ok, status, contentType, setCookie: string[], text, bytes }. */
export async function httpGet(url, { headers = {}, timeout = 15000, binary = false } = {}) {
  const r = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
  const out = { ok: r.ok, status: r.status, contentType: r.headers.get('content-type') || '', setCookie: r.headers.getSetCookie?.() || [], text: null, bytes: null };
  if (binary) out.bytes = new Uint8Array(await r.arrayBuffer()); else out.text = await r.text();
  return out;
}

// Logo cache on disk.
const LOGO_DIR = path.join(DATA_DIR, 'logos');
fs.mkdirSync(LOGO_DIR, { recursive: true });
export const logoStore = {
  async get(name) {
    for (const ext of ['png', 'ico']) {
      const f = path.join(LOGO_DIR, `${name}.${ext}`);
      if (fs.existsSync(f)) return { buf: fs.readFileSync(f), ct: ext === 'png' ? 'image/png' : 'image/x-icon' };
    }
    return null;
  },
  async set(name, ext, bytes) { fs.writeFileSync(path.join(LOGO_DIR, `${name}.${ext}`), bytes); },
};
