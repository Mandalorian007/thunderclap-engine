/**
 * The shell's security rules as pure functions (unit-tested in policy.test.ts):
 * which links may leave the app, which files the `app://` protocol may serve, and which
 * requests may leave the renderer. src/main/main.ts applies them.
 */
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';

/** The privileged scheme the shell serves the page from. One fixed origin keeps saves put. */
export const APP_SCHEME = 'app';
export const APP_HOST = 'bundle';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/**
 * The main process's copy of the engine's `safeExternalUrl` (platform/links.ts): the URL when
 * it is a plain absolute `https:` link with no credentials and no whitespace, else null. It is
 * checked again here because the bridge can be called with anything.
 */
export function safeExternalHttps(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const t = url.trim();
  if (!t || /\s/.test(t) || !/^https:\/\//i.test(t)) return null;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
  return t;
}

/**
 * The file under `root` that `app://bundle/<path>` names, or null when the path leaves `root`
 * (`..`, encoded or not) or is malformed. `/` and paths without an extension serve index.html,
 * so a single-page app's routes resolve.
 */
export function bundleFile(root: string, requestUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(requestUrl);
  } catch {
    return null;
  }
  if (u.protocol !== `${APP_SCHEME}:` || u.host !== APP_HOST) return null;
  let path: string;
  try {
    path = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  if (path.includes('\0')) return null;
  if (path === '/' || path === '' || !extname(path)) path = '/index.html';
  const base = resolve(root);
  const file = resolve(base, `.${path}`);
  const rel = relative(base, file);
  if (!rel || rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) return null;
  return file;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wgsl': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.webmanifest': 'application/manifest+json',
};

export function mimeType(file: string): string {
  return MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * The origin of an exact `https://host[:port]` entry (no path, query, hash or credentials;
 * a trailing `/` is allowed), else null. Used for the game's `thunderclap.desktop.connect` list.
 */
export function connectOrigin(entry: unknown): string | null {
  if (typeof entry !== 'string' || /\s/.test(entry) || !/^https:\/\//i.test(entry)) return null;
  let u: URL;
  try {
    u = new URL(entry);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) return null;
  if (!/^([a-z0-9-]+\.)*[a-z0-9-]+$|^\[[0-9a-f:.]+\]$/.test(u.hostname)) return null;
  if (entry.replace(/\/$/, '').toLowerCase() !== u.origin.toLowerCase()) return null;
  return u.origin;
}

/**
 * The game's connect list (E-044): the `https` origins the page may `fetch`, from the staged
 * package.json (`thunderclap.connect`) or, unpackaged, `TC_CONNECT` (comma-separated). Invalid
 * entries are dropped, so a bad list fails closed.
 */
export function connectList(raw: unknown): string[] {
  const items = typeof raw === 'string' ? raw.split(',').map((x) => x.trim()) : raw;
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  for (const it of items) {
    const o = connectOrigin(it);
    if (o && !out.includes(o)) out.push(o);
  }
  return out;
}

/**
 * The Content-Security-Policy on every `app://` response. Same-origin only, plus the game's
 * declared `connect` origins for `fetch` (E-044; none by default, so no request leaves the
 * machine), and no inline script runs. Inline styles are allowed because engine widgets set them.
 */
export function cspFor(connect: readonly string[] = []): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    ["connect-src 'self'", ...connect].join(' '),
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** The CSP with no connect origins. */
export const CSP = cspFor();

/**
 * The dev server URL from `TC_RENDERER_URL`, when it is http(s) on this machine
 * (`localhost`, `127.0.0.1` or `[::1]`), else null.
 */
export function localDevUrl(url: string | undefined): URL | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return null;
  return u;
}

/**
 * Whether the renderer may make this request. Only the page's own origin (`app://bundle`, or
 * the local dev server and its HMR socket), in-memory URLs and `https` requests to the game's
 * declared `connect` origins (E-044); everything else that would reach the network is cancelled.
 */
export function requestAllowed(
  url: string,
  dev: URL | null,
  connect: readonly string[] = [],
): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  switch (u.protocol) {
    case `${APP_SCHEME}:`:
      return u.host === APP_HOST;
    case 'data:':
    case 'blob:':
    case 'devtools:':
      return true;
    case 'https:':
      if (connect.includes(u.origin)) return true;
      return !!dev && u.hostname === dev.hostname && u.port === dev.port;
    case 'http:':
    case 'ws:':
    case 'wss:':
      return !!dev && u.hostname === dev.hostname && u.port === dev.port;
    default:
      return false;
  }
}

/**
 * Whether a top-level navigation to `url` stays on the page's own origin. Compared by scheme
 * and host because `URL.origin` is the string "null" for every custom scheme such as `app:`.
 */
export function navigationAllowed(url: string, start: string): boolean {
  try {
    const a = new URL(url);
    const b = new URL(start);
    return a.protocol === b.protocol && a.host === b.host && !!a.host;
  } catch {
    return false;
  }
}
