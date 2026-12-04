/**
 * `createStormwatch`: the hub client a game makes when it wants Stormwatch. It holds the hub URL,
 * the game id, the player identity and the stored session, and offers the web Discord sign-in
 * (a form `POST /v1/link/discord/start`, then `#sw_session` / `#sw_error` on the way back), the
 * session reads (`/v1/me`, `/v1/unlink`), the "sign in to claim" read (`/v1/players/{id}/pending`) and
 * the code link (`/v1/link/discord/code`, which a Discord Activity's `signInWithActivity` uses), and the browser
 * sign-in for desktop, store-app and installed-PWA builds (`/v1/link/discord/begin`, then
 * `/v1/link/claim`; browser-signin.ts). Nothing is fetched, opened or navigated until the game
 * calls a method.
 */

import { type EventsTransport, loadPlayerIdentity, type PlayerIdentity } from '../events/index';
import { defaultHost, type Host } from '../host/index';
import type { StorageLike } from '../save/index';
import {
  type BrowserSignIn,
  browserSignIn,
  type ClaimAnswer,
  type PendingBrowserSignIn,
  readPending,
  type SignInMethod,
} from './browser-signin';
import {
  errorBody,
  type FetchLike,
  hubBase,
  pickFetch,
  readJson,
  retryAfterMs,
  StormwatchError,
  secureUrl,
} from './http';
import { stormwatchTransport } from './transport';
import type { Grant, StormwatchAccount, StormwatchMe, StormwatchSession } from './types';

/** The page parts sign-in touches. Default: `window`. */
export interface StormwatchPage {
  readonly location: Pick<Location, 'href' | 'hash' | 'assign'>;
  readonly history: Pick<History, 'replaceState' | 'state'>;
  /** For `signInMethod`: `(display-mode: standalone)` means an installed PWA. */
  readonly matchMedia?: (query: string) => { readonly matches: boolean };
  /** For `signInMethod`: iOS Safari's `navigator.standalone` (read when present). */
  readonly navigator?: object;
  /** For `startDiscordSignIn`, which submits a hidden form from it. */
  readonly document?: SignInDocument;
}

/** The document parts `startDiscordSignIn` touches: it appends a hidden form and submits it. */
export type SignInDocument = Pick<Document, 'createElement' | 'body'>;

export interface StormwatchOptions {
  /**
   * The hub's base URL: `https://hub.example`, or a relative proxy path inside a Discord
   * Activity. Any other absolute URL throws (`http://` only with `allowLoopbackHttp`).
   */
  hubUrl: string;
  /** The game's id in the hub's manifests (`game_id`). */
  gameId: string;
  /** The player. Pass `events.identity` so both share one; default `loadPlayerIdentity`. */
  identity?: PlayerIdentity;
  /** Where the session is kept. Default: `(host ?? defaultHost()).storage.open()`. */
  storage?: StorageLike | null;
  /**
   * The game's host. Its `storage` keeps the session; the browser sign-in opens the system
   * browser with its `openExternal`, checks again on its `lifecycle` coming back `active`,
   * and on success calls its `closeExternal` when it has one (Capacitor's in-app sheet), and
   * `signInMethod` reads its `kind`. Default `defaultHost()`; a host without `openExternal`
   * falls back to the default host's.
   */
  host?: Pick<Host, 'storage'> &
    Partial<Pick<Host, 'kind' | 'openExternal' | 'closeExternal' | 'lifecycle'>>;
  /** Storage key prefix, as the events client's. Default `thunderclap`. */
  namespace?: string;
  /** Default: the page's `fetch`. */
  fetch?: FetchLike;
  /** Default: `window`. */
  page?: StormwatchPage;
  /** Wall clock, ms (session expiry). Default `Date.now`. */
  clock?: () => number;
  /** How often a browser sign-in asks the hub, ms. Default 2000. */
  pollMs?: number;
  /**
   * Tests and local development only: accept `http://` to this machine (`127.0.0.1`,
   * `localhost`, `[::1]`) where the client otherwise requires `https://`: the hub URL and the
   * browser sign-in's `url`. Never set it in a build players get. Default false.
   */
  allowLoopbackHttp?: boolean;
}

/** The second argument of `linkWithCode`. */
export interface LinkWithCodeOptions {
  /** The `redirect_uri` the code was issued for (a web OAuth flow). Not with `flow: 'activity'`. */
  redirectUri?: string;
  /**
   * `activity`: the code came from a Discord Activity's `authorize` (the Embedded App SDK), so the
   * hub exchanges it with the game's Activity app credentials and no `redirect_uri`.
   */
  flow?: 'activity';
  /** The PKCE verifier whose S256 challenge went to `authorize` (`code_verifier` to the hub). */
  codeVerifier?: string;
}

/**
 * What `signInWithActivity` needs: something that gets a Discord OAuth code from the Activity's
 * `authorize`. The `discord` facet of `createDiscordActivityHost`
 * (`@thunderclap-engine/engine/discord-activity`) is one.
 */
export interface ActivityAuthorizer {
  authorizeCode(opts?: { prompt?: 'none'; codeChallenge?: string }): Promise<string>;
}

export interface ActivitySignInOptions {
  /**
   * Ask Discord with `prompt: 'none'`: no consent modal, so it only succeeds when the player
   * authorized this app before. For a re-link at boot, and only after the player once linked by
   * a tap (sign-in is never automatic the first time). Default false.
   */
  silent?: boolean;
  /**
   * Send a PKCE S256 challenge with `authorize` and its verifier to the hub. Needs
   * `crypto.subtle` (a secure context, which an Activity is). Default false.
   */
  pkce?: boolean;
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
  /** The events transport for this hub (`stormwatchTransport({ hubUrl, fetch, playerKey })`, the key from `identity`). */
  readonly transport: EventsTransport<Grant>;
  /**
   * The legacy GET URL that starts the Discord sign-in. `returnTo` (default: this page without
   * its hash) must be an origin the hub's manifest for this game lists. Carries the player key.
   * @deprecated The GET start puts the player key in the URL (and so in logs) and only works
   * when the request carries the game's Referer. Use `startDiscordSignIn`, which POSTs.
   */
  signInUrl(returnTo?: string): string;
  /**
   * Starts the Discord sign-in: submits a hidden top-level form `POST <hub>/v1/link/discord/start`
   * (`game_id`, `player_id`, `player_key`, `return_to`) from this page, which leaves it. `returnTo`
   * defaults to this page without its hash and must be an origin in the game's hub manifest.
   * Needs the page's `document`.
   */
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
  /**
   * `POST /v1/link/discord/code` for a flow that already holds a Discord code; stores the session.
   * The second argument is the `redirect_uri` (a string, as before 2.3) or `LinkWithCodeOptions`;
   * `{ flow: 'activity' }` for a code from a Discord Activity. Throws `StormwatchError` with the
   * hub's code on a refusal, and `wrong_player` for a session that is not this device's player.
   */
  linkWithCode(
    code: string,
    opts?: string | LinkWithCodeOptions,
  ): Promise<{ session: StormwatchSession; account: StormwatchAccount }>;
  /**
   * The Discord Activity sign-in: `activity.authorizeCode()` (Discord's consent modal the first
   * time), then `linkWithCode(code, { flow: 'activity' })`; stores the session. Never rejects:
   * `signed-in`, or `error` with `access_denied` (Discord answered no: the player declined, or a
   * `silent` sign-in found no earlier consent) or the hub's code (`discord_denied`,
   * `hub_misconfigured`, `bad_player_key`, `rate_limited`, `unreachable`, ...).
   */
  signInWithActivity(
    activity: ActivityAuthorizer,
    opts?: ActivitySignInOptions,
  ): Promise<Exclude<SignInResult, { status: 'none' }>>;
  /**
   * Which sign-in this page can use: `activity` inside a Discord Activity (the host's `kind` is
   * `discord-activity`); `browser` in the Electron shell or a Capacitor app (by the host's
   * `kind`), on a page that is not `http(s)`, or in an installed PWA (display-mode standalone,
   * where a redirect would come back in the system browser, not the app); `redirect` otherwise.
   */
  signInMethod(): SignInMethod;
  /**
   * `POST /v1/link/discord/begin`: starts a browser sign-in and returns it, without opening
   * anything. Then `open(activation)` from the tap and `wait()` for the session. Throws
   * `StormwatchError` when the hub refuses (`bad_player_key`, `rate_limited`, ...). The pending
   * sign-in is kept in storage so `resumeBrowserSignIn` can pick it up after a restart.
   */
  beginBrowserSignIn(): Promise<BrowserSignIn>;
  /**
   * The browser sign-in this device began and has not finished, if it is still live: call at
   * boot and `wait()` on it (a phone may stop the app while the player is in the browser).
   * Null when there is none.
   */
  resumeBrowserSignIn(): BrowserSignIn | null;
}

export interface DiscordSignInOptions {
  hubUrl: string;
  gameId: string;
  identity: PlayerIdentity;
  /** Where the hub sends the player back; its origin must be in the game's manifest. */
  returnTo: string;
  /** As `StormwatchOptions.allowLoopbackHttp`: tests and local development only. */
  allowLoopbackHttp?: boolean;
}

/**
 * `<hub>/v1/link/discord/start?game_id&player_id&player_key&return_to`. Carries the player key.
 * @deprecated The legacy GET start: the player key ends up in the URL (and so in logs), and the
 * hub accepts it only with the game's Referer. Use `startDiscordSignIn`, which POSTs.
 */
export function discordSignInUrl(opts: DiscordSignInOptions): string {
  return legacySignInUrl(opts);
}

/** `discordSignInUrl`'s body, kept out of the deprecated name for the client and tests. Internal. */
export function legacySignInUrl(opts: DiscordSignInOptions): string {
  const q = new URLSearchParams({
    game_id: opts.gameId,
    player_id: opts.identity.playerId,
    player_key: opts.identity.playerKey,
    return_to: opts.returnTo,
  });
  return `${hubBase(opts.hubUrl, opts.allowLoopbackHttp)}/v1/link/discord/start?${q}`;
}

/**
 * Starts the Discord sign-in: appends a hidden form to `page.document` and submits it, a top-level
 * `POST <hub>/v1/link/discord/start` (`application/x-www-form-urlencoded`: `game_id`,
 * `player_id`, `player_key`, `return_to`). The browser sends the page's Origin, which the hub
 * checks against the game's manifest; the player key stays out of the URL. Pass `page` outside a
 * browser.
 */
export function startDiscordSignIn(
  opts: DiscordSignInOptions,
  page: { readonly document: SignInDocument } = window,
): void {
  const doc = page.document;
  const form = doc.createElement('form');
  form.method = 'POST';
  form.action = `${hubBase(opts.hubUrl, opts.allowLoopbackHttp)}/v1/link/discord/start`;
  form.style.display = 'none';
  const fields = {
    game_id: opts.gameId,
    player_id: opts.identity.playerId,
    player_key: opts.identity.playerKey,
    return_to: opts.returnTo,
  };
  for (const [name, value] of Object.entries(fields)) {
    const input = doc.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  doc.body.append(form);
  form.submit();
}

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A PKCE code verifier: 32 random bytes, base64url (43 characters, RFC 7636). Internal. */
export function pkceVerifier(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}

/** The PKCE S256 challenge for `verifier`: base64url(SHA-256(verifier)). Internal. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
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
  const loopback = opts.allowLoopbackHttp === true;
  const hub = hubBase(opts.hubUrl, loopback);
  const gameId = opts.gameId;
  const ns = opts.namespace ?? 'thunderclap';
  const clock = opts.clock ?? Date.now;
  const doFetch = pickFetch(opts.fetch);
  const storage =
    opts.storage !== undefined ? opts.storage : (opts.host ?? defaultHost()).storage.open();
  const identity = opts.identity ?? loadPlayerIdentity({ storage, namespace: ns });
  const sessionKey = `${ns}:stormwatch:session`;
  const pendingKey = `${ns}:stormwatch:browser-signin`;
  // Resolved lazily: a test or a worker may have no window until a host method is needed.
  let lazyHost: StormwatchOptions['host'] | undefined = opts.host;
  const host = (): NonNullable<StormwatchOptions['host']> => {
    lazyHost ??= defaultHost();
    return lazyHost;
  };
  const pollMs = opts.pollMs ?? 2000;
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

  let memoryPending: string | null = null;
  const readStored = (key: string, fallback: string | null): string | null => {
    try {
      return storage ? storage.getItem(key) : fallback;
    } catch {
      return fallback;
    }
  };
  const writePending = (p: PendingBrowserSignIn | null) => {
    memoryPending = p ? JSON.stringify(p) : null;
    try {
      if (p === null) storage?.removeItem(pendingKey);
      else storage?.setItem(pendingKey, memoryPending as string);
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

  const signInOptions = (returnTo?: string): DiscordSignInOptions => ({
    hubUrl: hub,
    gameId,
    identity,
    returnTo: returnTo ?? page().location.href.replace(/#.*$/, ''),
    allowLoopbackHttp: loopback,
  });

  const claim = async (secret: string): Promise<ClaimAnswer> => {
    const { status, body } = await request(
      'POST',
      '/v1/link/claim',
      {},
      { player_id: identity.playerId, player_key: identity.playerKey, claim: secret },
    );
    const b = body as { status?: unknown; session?: unknown; account?: StormwatchAccount };
    if (status === 202 || b?.status === 'pending') return { status: 'pending' };
    const session = typeof b?.session === 'string' ? readSessionToken(b.session) : null;
    if (b?.status !== 'linked' || !session || !b.account) {
      throw new StormwatchError('stormwatch: malformed /v1/link/claim reply', status, 'bad_reply');
    }
    // As in completeSignIn: only ever adopt a session for this device's player.
    if (session.playerId !== identity.playerId) {
      throw new StormwatchError(
        'stormwatch: session is for another player',
        status,
        'wrong_player',
      );
    }
    return { status: 'linked', session, account: b.account };
  };

  const track = (pending: PendingBrowserSignIn): BrowserSignIn =>
    browserSignIn({
      pending,
      claim,
      openExternal: (url, o) => (host().openExternal ?? defaultHost().openExternal)(url, o),
      onSession: (s) => writeToken(s.token),
      // Only the host the game passed (or the default) can close what it opened; a host that
      // can't (Android's Custom Tab, the system browser) has none, and `closesBrowser` says so.
      ...(host().closeExternal ? { closeExternal: () => host().closeExternal?.() } : {}),
      onDone: () => {
        // Only forget the stored sign-in if it is still this one (a newer begin replaces it).
        const now = readPending(readStored(pendingKey, memoryPending), 0);
        if (!now || now.claim === pending.claim) writePending(null);
      },
      lifecycle: host().lifecycle,
      clock,
      pollMs,
    });

  const linkWithCode = async (
    code: string,
    o?: string | LinkWithCodeOptions,
  ): Promise<{ session: StormwatchSession; account: StormwatchAccount }> => {
    const lo: LinkWithCodeOptions = typeof o === 'string' ? { redirectUri: o } : (o ?? {});
    if (lo.flow === 'activity' && lo.redirectUri !== undefined) {
      throw new StormwatchError(
        'stormwatch: flow "activity" takes no redirect_uri',
        0,
        'bad_request',
      );
    }
    const { body } = await request(
      'POST',
      '/v1/link/discord/code',
      {},
      {
        game_id: gameId,
        player_id: identity.playerId,
        player_key: identity.playerKey,
        code,
        ...(lo.redirectUri !== undefined ? { redirect_uri: lo.redirectUri } : {}),
        ...(lo.flow !== undefined ? { flow: lo.flow } : {}),
        ...(lo.codeVerifier !== undefined ? { code_verifier: lo.codeVerifier } : {}),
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
    // As in completeSignIn: only ever adopt a session for this device's player.
    if (session.playerId !== identity.playerId) {
      throw new StormwatchError('stormwatch: session is for another player', 200, 'wrong_player');
    }
    writeToken(session.token);
    return { session, account: b.account };
  };

  const signInMethod = (): SignInMethod => {
    const kind = opts.host
      ? opts.host.kind
      : typeof window === 'undefined'
        ? undefined
        : host().kind;
    if (kind === 'discord-activity') return 'activity';
    if (kind === 'electron' || kind === 'capacitor') return 'browser';
    let p: StormwatchPage;
    try {
      p = page();
    } catch {
      return 'browser';
    }
    if (!/^https?:/i.test(p.location.href)) return 'browser';
    try {
      if (p.matchMedia?.('(display-mode: standalone)').matches) return 'browser';
    } catch {
      /* no media queries here */
    }
    const nav = p.navigator as { standalone?: unknown } | undefined;
    return nav?.standalone === true ? 'browser' : 'redirect';
  };

  return {
    hubUrl: hub,
    gameId,
    identity,
    transport: stormwatchTransport({
      hubUrl: hub,
      fetch: doFetch,
      playerKey: identity.playerKey,
      allowLoopbackHttp: loopback,
    }),
    signInUrl: (returnTo) => legacySignInUrl(signInOptions(returnTo)),
    startDiscordSignIn: (returnTo) => {
      const p = page();
      const document = p.document;
      if (!document) throw new Error('stormwatch: startDiscordSignIn needs `page.document`');
      startDiscordSignIn(signInOptions(returnTo), { document });
    },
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
    linkWithCode,
    signInWithActivity: async (activity, o = {}) => {
      let code: string;
      let verifier: string | undefined;
      try {
        let challenge: string | undefined;
        if (o.pkce) {
          verifier = pkceVerifier();
          challenge = await pkceChallenge(verifier);
        }
        code = await activity.authorizeCode({
          ...(o.silent ? { prompt: 'none' as const } : {}),
          ...(challenge ? { codeChallenge: challenge } : {}),
        });
      } catch {
        return { status: 'error', error: 'access_denied' };
      }
      try {
        const { session } = await linkWithCode(code, {
          flow: 'activity',
          ...(verifier ? { codeVerifier: verifier } : {}),
        });
        return { status: 'signed-in', session };
      } catch (e) {
        return {
          status: 'error',
          error: (e instanceof StormwatchError && e.code) || 'unknown',
        };
      }
    },
    signInMethod,
    beginBrowserSignIn: async () => {
      const { body } = await request(
        'POST',
        '/v1/link/discord/begin',
        {},
        { game_id: gameId, player_id: identity.playerId, player_key: identity.playerKey },
      );
      const b = body as { url?: unknown; claim?: unknown; expires_at?: unknown } | undefined;
      if (
        typeof b?.url !== 'string' ||
        !secureUrl(b.url, loopback) ||
        typeof b.claim !== 'string' ||
        typeof b.expires_at !== 'number'
      ) {
        throw new StormwatchError(
          'stormwatch: malformed /v1/link/discord/begin reply',
          200,
          'bad_reply',
        );
      }
      const pending = { url: b.url, claim: b.claim, expiresAt: b.expires_at };
      writePending(pending);
      return track(pending);
    },
    resumeBrowserSignIn: () => {
      const pending = readPending(readStored(pendingKey, memoryPending), clock());
      return pending ? track(pending) : null;
    },
  };
}
