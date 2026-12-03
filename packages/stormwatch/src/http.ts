/**
 * The HTTP pieces shared by the transport and the client: the hub URL, the fetch to use, and the
 * hub's error shape (`{ error, message }`).
 */

/** The `fetch` the package calls. Default: the page's. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** A hub answer that was not a success. */
export class StormwatchError extends Error {
  /** HTTP status; 0 when the request never got an answer. */
  readonly status: number;
  /** The hub's `error` code, when it sent one. */
  readonly code?: string;
  /** How long the hub asked the caller to wait (its `Retry-After`), on a 429 or 5xx. */
  readonly retryAfterMs?: number;

  constructor(message: string, status: number, code?: string, retryAfterMs?: number) {
    super(message);
    this.name = 'StormwatchError';
    this.status = status;
    if (code !== undefined) this.code = code;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

/** The hub URL without a trailing slash. A relative URL (a proxy path) is kept as given. */
export function hubBase(hubUrl: string): string {
  if (!hubUrl) throw new Error('stormwatch: hubUrl is required');
  return hubUrl.replace(/\/+$/, '');
}

export function pickFetch(f?: FetchLike): FetchLike {
  if (f) return f;
  const g = (globalThis as { fetch?: typeof fetch }).fetch;
  if (!g) throw new Error('stormwatch: no fetch; pass one in the options');
  return (input, init) => g(input, init);
}

/** The body as JSON, or undefined when it is not JSON. */
export async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

/** `{ error, message }` from a failed response, as far as it goes. */
export function errorBody(body: unknown): { code?: string; message?: string } {
  const b = body as { error?: unknown; message?: unknown } | null | undefined;
  const out: { code?: string; message?: string } = {};
  if (typeof b?.error === 'string') out.code = b.error;
  if (typeof b?.message === 'string') out.message = b.message;
  return out;
}

/** `Retry-After` (seconds or an HTTP date) in ms, or undefined. */
export function retryAfterMs(res: Response, now: number = Date.now()): number | undefined {
  const v = res.headers.get('retry-after');
  if (!v) return undefined;
  const s = Number(v);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}
