/**
 * `createStormwatch`: the hub client a game makes when it wants Stormwatch. It holds the hub URL,
 * the game id, the player identity and the stored session, and offers the web Discord sign-in
 * (`/v1/link/discord/start`, then `#sw_session` / `#sw_error` on the way back), the session
 * reads (`/v1/me`, `/v1/unlink`), the "sign in to claim" read (`/v1/players/{id}/pending`) and
 * the code link (`/v1/link/discord/code`) a future Discord Activity will use. Nothing is fetched
 * or navigated until the game calls a method.
 */

import {
  type EventsTransport,
  loadPlayerIdentity,
  type PlayerIdentity,
} from '@thunderclap-engine/engine/events';
import { defaultHost, type Host } from '@thunderclap-engine/engine/host';
import type { StorageLike } from '@thunderclap-engine/engine/save';
import {
  errorBody,
  type FetchLike,
  hubBase,
  pickFetch,
  readJson,
  retryAfterMs,
  StormwatchError,
} from './http';
import { stormwatchTransport } from './transport';
import type { Grant, StormwatchAccount, StormwatchMe, StormwatchSession } from './types';

/** The page parts sign-in touches. Default: `window`. */
export interface StormwatchPage {
  readonly location: Pick<Location, 'href' | 'hash' | 'assign'>;
  readonly history: Pick<History, 'replaceState' | 'state'>;
}

export interface StormwatchOptions {
  /** The hub's base URL (`https://hub.example`, or a proxy path inside a Discord Activity). */
  hubUrl: string;
  /** The game's id in the hub's manifests (`game_id`). */
  gameId: string;
  /** The player. Pass `events.identity` so both share one; default `loadPlayerIdentity`. */
  identity?: PlayerIdentity;
  /** Where the session is kept. Default: `(host ?? defaultHost()).storage.open()`. */
  storage?: StorageLike | null;
  host?: Pick<Host, 'storage'>;
  /** Storage key prefix, as the events client's. Default `thunderclap`. */
  namespace?: string;
  /** Default: the page's `fetch`. */
  fetch?: FetchLike;
  /** Default: `window`. */
  page?: StormwatchPage;
  /** Wall clock, ms (session expiry). Default `Date.now`. */
  clock?: () => number;
}

/** What `completeSignIn` found in the URL. */
export type SignInResult =
  | { readonly status: 'signed-in'; readonly session: StormwatchSession }
  | { readonly status: 'error'; readonly error: string }
  | { readonly status: 'none' };

export interface Stormwatch {
  readonly hubUrl: string;
  readonly gameId: string;
  readonly identity: PlayerIdentity;
  /** The events transport for this hub (`stormwatchTransport({ hubUrl, fetch })`). */
  readonly transport: EventsTransport<Grant>;
  /**
   * The URL that starts the Discord sign-in. `returnTo` (default: this page without its hash)
   * must be an origin the hub's manifest for this game lists. Carries the player key.
   */
  signInUrl(returnTo?: string): string;
  /** Navigates this page to `signInUrl(returnTo)`. In a cross-origin frame, open the URL top-level instead. */
  startDiscordSignIn(returnTo?: string): void;
  /**
   * Reads `#sw_session` or `#sw_error` from the URL after the hub sends the player back, stores
   * the session, and removes them from the address bar. Call once at boot. A session for another
   * player than this device's is refused (`wrong_player`) and not stored.
   */
  completeSignIn(): SignInResult;
  /** The stored session, or null (none, unreadable or expired). */
  getSession(): StormwatchSession | null;
  /** Forgets the session on this device. The link stays on the hub. */
  signOut(): void;
  /** `POST /v1/unlink`, then forgets the session. */
  unlink(): Promise<void>;
  /** `GET /v1/me`; null when signed out. A 401 forgets the session and answers null. */
  me(): Promise<StormwatchMe | null>;
  /** `GET /v1/players/{player_id}/pending` with `X-Player-Key`: grants waiting for a sign-in. */
  pending(): Promise<readonly Grant[]>;
  /** `POST /v1/link/discord/code` for a flow that already holds a Discord code; stores the session. */
  linkWithCode(
    code: string,
    redirectUri?: string,
  ): Promise<{ session: StormwatchSession; account: StormwatchAccount }>;
}

export interface DiscordSignInOptions {
  hubUrl: string;
  gameId: string;
  identity: PlayerIdentity;
  /** Where the hub sends the player back; its origin must be in the game's manifest. */
  returnTo: string;
}

/** `<hub>/v1/link/discord/start?game_id&player_id&player_key&return_to`. Carries the player key. */
export function discordSignInUrl(opts: DiscordSignInOptions): string {
  const q = new URLSearchParams({
    game_id: opts.gameId,
    player_id: opts.identity.playerId,
    player_key: opts.identity.playerKey,
    return_to: opts.returnTo,
  });
  return `${hubBase(opts.hubUrl)}/v1/link/discord/start?${q}`;
}

/** Navigates the page to `discordSignInUrl(opts)`. Pass `page` outside a browser. */
export function startDiscordSignIn(
  opts: DiscordSignInOptions,
  page: Pick<StormwatchPage, 'location'> = window,
): void {
  page.location.assign(discordSignInUrl(opts));
}

function b64urlDecode(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Reads what a session token says about itself (`base64url(json).signature`, json
 * `{ acc, pid, gid, exp }`). The signature is the hub's to check; this only reads. Null when it
 * is not that shape.
 */
export function readSessionToken(token: string): StormwatchSession | null {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;
  let claims: { acc?: unknown; pid?: unknown; gid?: unknown; exp?: unknown };
  try {
    claims = JSON.parse(b64urlDecode(token.slice(0, dot)));
  } catch {
    return null;
  }
  if (!claims || typeof claims !== 'object') return null;
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  const exp = typeof claims.exp === 'number' && Number.isFinite(claims.exp) ? claims.exp : null;
  return {
    token,
    accountId: str(claims.acc),
    playerId: str(claims.pid),
    gameId: str(claims.gid),
    // Seconds or ms: a value under 1e12 is seconds (1e12 ms is 2001).
    expiresAt: exp === null ? null : exp < 1e12 ? exp * 1000 : exp,
  };
}

export function createStormwatch(opts: StormwatchOptions): Stormwatch {
  const hub = hubBase(opts.hubUrl);
  const gameId = opts.gameId;
  const ns = opts.namespace ?? 'thunderclap';
  const clock = opts.clock ?? Date.now;
  const doFetch = pickFetch(opts.fetch);
  const storage =
    opts.storage !== undefined ? opts.storage : (opts.host ?? defaultHost()).storage.open();
  const identity = opts.identity ?? loadPlayerIdentity({ storage, namespace: ns });
  const sessionKey = `${ns}:stormwatch:session`;
  const page = (): StormwatchPage => {
    if (opts.page) return opts.page;
    if (typeof window === 'undefined') throw new Error('stormwatch: no window; pass `page`');
    return window;
  };
  let memorySession: string | null = null;

  const readToken = (): string | null => {
    try {
      return storage ? storage.getItem(sessionKey) : memorySession;
    } catch {
      return memorySession;
    }
  };
  const writeToken = (token: string | null) => {
    memorySession = token;
    try {
      if (token === null) storage?.removeItem(sessionKey);
      else storage?.setItem(sessionKey, token);
    } catch {
      /* kept in memory for this page */
    }
  };

  const getSession = (): StormwatchSession | null => {
    const token = readToken();
    if (!token) return null;
    const s = readSessionToken(token);
    if (!s || (s.expiresAt !== null && s.expiresAt <= clock())) return null;
    return s;
  };

  const request = async (
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<{ status: number; body: unknown }> => {
    const init: RequestInit = { method, headers: { ...headers } };
    if (body !== undefined) {
      (init.headers as Record<string, string>)['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await doFetch(`${hub}${path}`, init);
    } catch (e) {
      throw new StormwatchError(`stormwatch: ${path} unreachable: ${String(e)}`, 0, 'unreachable');
    }
    const data = await readJson(res);
    if (!res.ok) {
      const { code, message } = errorBody(data);
      throw new StormwatchError(
        message ?? `stormwatch: ${path} answered ${res.status}`,
        res.status,
        code ?? `http_${res.status}`,
        res.status === 429 || res.status >= 500 ? retryAfterMs(res) : undefined,
      );
    }
    return { status: res.status, body: data };
  };

  const bearer = (): Record<string, string> | null => {
    const s = getSession();
    return s ? { authorization: `Bearer ${s.token}` } : null;
  };

  const signInUrl = (returnTo?: string): string =>
    discordSignInUrl({
      hubUrl: hub,
      gameId,
      identity,
      returnTo: returnTo ?? page().location.href.replace(/#.*$/, ''),
    });

  return {
    hubUrl: hub,
    gameId,
    identity,
    transport: stormwatchTransport({ hubUrl: hub, fetch: doFetch }),
    signInUrl,
    startDiscordSignIn: (returnTo) => page().location.assign(signInUrl(returnTo)),
    completeSignIn: (): SignInResult => {
      const p = page();
      const hash = p.location.hash.replace(/^#/, '');
      if (!hash) return { status: 'none' };
      const params = new URLSearchParams(hash);
      const token = params.get('sw_session');
      const error = params.get('sw_error');
      if (token === null && error === null) return { status: 'none' };
      params.delete('sw_session');
      params.delete('sw_error');
      const rest = params.toString();
      const url = p.location.href.replace(/#.*$/, '') + (rest ? `#${rest}` : '');
      try {
        p.history.replaceState(p.history.state, '', url);
      } catch {
        /* the token stays visible; nothing else breaks */
      }
      if (token !== null) {
        const session = readSessionToken(token);
        if (!session) return { status: 'error', error: 'bad_session' };
        // The hub signs the player that started the sign-in. A token for another player is a
        // link someone else crafted (`#sw_session=<their token>`): never adopt it.
        if (session.playerId !== identity.playerId)
          return { status: 'error', error: 'wrong_player' };
        writeToken(token);
        return { status: 'signed-in', session };
      }
      return { status: 'error', error: error || 'unknown' };
    },
    getSession,
    signOut: () => writeToken(null),
    unlink: async () => {
      const auth = bearer();
      try {
        if (auth) await request('POST', '/v1/unlink', auth, {});
      } catch (e) {
        // A dead session (401) is already unlinked as far as this device cares: forget it.
        if (e instanceof StormwatchError && e.status === 401) writeToken(null);
        throw e;
      }
      writeToken(null);
    },
    me: async () => {
      const auth = bearer();
      if (!auth) return null;
      try {
        return (await request('GET', '/v1/me', auth)).body as StormwatchMe;
      } catch (e) {
        if (e instanceof StormwatchError && e.status === 401) {
          writeToken(null);
          return null;
        }
        throw e;
      }
    },
    pending: async () => {
      const path = `/v1/players/${encodeURIComponent(identity.playerId)}/pending`;
      const { body } = await request('GET', path, { 'x-player-key': identity.playerKey });
      const grants = (body as { grants?: unknown } | undefined)?.grants;
      return Array.isArray(grants) ? (grants as Grant[]) : [];
    },
    linkWithCode: async (code, redirectUri) => {
      const { body } = await request(
        'POST',
        '/v1/link/discord/code',
        {},
        {
          game_id: gameId,
          player_id: identity.playerId,
          player_key: identity.playerKey,
          code,
          ...(redirectUri !== undefined ? { redirect_uri: redirectUri } : {}),
        },
      );
      const b = body as { session?: unknown; account?: StormwatchAccount } | undefined;
      const session = typeof b?.session === 'string' ? readSessionToken(b.session) : null;
      if (!session || !b?.account) {
        throw new StormwatchError(
          'stormwatch: malformed /v1/link/discord/code reply',
          200,
          'bad_reply',
        );
      }
      writeToken(session.token);
      return { session, account: b.account };
    },
  };
}
