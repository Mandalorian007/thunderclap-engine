/**
 * The browser sign-in: Discord sign-in for builds whose page can't be a `return_to` (the
 * Electron shell's `app://bundle`, a Capacitor app, an installed PWA whose redirect would land in
 * the system browser instead of the app). The hub hands the app a Discord URL and a claim secret
 * (`POST /v1/link/discord/begin`); the app opens the URL in the system browser through
 * `Host.openExternal`, and asks `POST /v1/link/claim` with the secret and its player key until the
 * player has finished on Discord. The URL (the hub's `go` page, which binds the sign-in to the
 * browser that opens it and sends it on to Discord) holds no player key, claim or token; the claim and the
 * key never leave the app. No platform API is needed beyond `openExternal`, and no listener: the
 * app polls, and checks again when it comes back to the front.
 */

import type { HostLifecycle } from '../host/index';
import type { LinkActivation, OpenResult } from '../platform/index';
import type { SignInResult } from './client';
import { StormwatchError } from './http';
import type { StormwatchAccount, StormwatchSession } from './types';

/**
 * How a page should sign in: `redirect` (the web flow), `browser` (this one) or `activity`
 * (inside a Discord Activity: `signInWithActivity`, no browser at all).
 */
export type SignInMethod = 'redirect' | 'browser' | 'activity';

/** A browser sign-in in progress. */
export interface BrowserSignIn {
  /**
   * The hub URL to open in the system browser (it sends the browser on to Discord). It holds no
   * player key, claim or token, and works once, in the browser that opens it first; a game may
   * show it for copying when the open is `blocked`.
   */
  readonly url: string;
  /** When the hub forgets this sign-in, unix ms. */
  readonly expiresAt: number;
  /**
   * True when the client closes the browser for the player after a successful sign-in (the host
   * has `closeExternal`: Capacitor's sheet on iOS). False on Android (a Custom Tab no app can
   * close), the desktop shell and installed PWAs: the hub's page then says the player is signed
   * in, and the game should tell them beforehand to close the browser and come back, for example
   * "When Discord says you're signed in, close the browser to return".
   */
  readonly closesBrowser: boolean;
  /**
   * Opens `url` with the host's `openExternal` and starts waiting. Call it inside the tap: a web
   * page (an installed PWA) may come back `blocked` otherwise. Desktop and store-app hosts open
   * for every activation.
   */
  open(activation: LinkActivation): OpenResult;
  /**
   * Waits for the outcome (and starts asking the hub, if `open` has not): `signed-in` with the
   * stored session, or `error` with the hub's code (`access_denied` when the player cancelled,
   * `state_expired`, `bad_state` (finished in another browser), `already_linked`,
   * `bad_player_key`, `wrong_player`, ...), `cancelled` or `expired` (no
   * answer from the hub before `expiresAt`). Every call returns the same promise.
   */
  wait(): Promise<SignInResult>;
  /** Asks the hub now rather than at the next poll (the client also does this when the app comes back to the front). */
  check(): void;
  /** Stops waiting and forgets the sign-in on this device; `wait()` answers `error` `cancelled`. */
  cancel(): void;
}

/** What `POST /v1/link/claim` answered. */
export type ClaimAnswer =
  | { readonly status: 'pending' }
  | {
      readonly status: 'linked';
      readonly session: StormwatchSession;
      readonly account: StormwatchAccount;
    };

/** A begun sign-in as kept in storage, so an app the OS stopped while the browser was up picks it up again. */
export interface PendingBrowserSignIn {
  readonly url: string;
  readonly claim: string;
  readonly expiresAt: number;
}

export interface BrowserSignInDeps {
  readonly pending: PendingBrowserSignIn;
  /** One `POST /v1/link/claim`. Throws `StormwatchError` on a refusal or no answer. */
  claim(secret: string): Promise<ClaimAnswer>;
  openExternal(url: string, opts: { activation: LinkActivation }): OpenResult;
  /** Stores the session; called before `wait()` resolves `signed-in`. */
  onSession(session: StormwatchSession): void;
  /** Closes the browser the sign-in opened, when the host can (after `signed-in`). */
  closeExternal?(): void;
  /** Forgets the stored pending sign-in (on any outcome). */
  onDone(): void;
  readonly lifecycle?: HostLifecycle | undefined;
  readonly clock: () => number;
  readonly pollMs: number;
}

/** After `expiresAt`, how long to keep asking a hub that did not answer before giving up. */
const EXPIRY_GRACE_MS = 30_000;
/** The longest wait between asks after failures (offline, 429, 5xx). */
const MAX_BACKOFF_MS = 30_000;

export function browserSignIn(d: BrowserSignInDeps): BrowserSignIn {
  const { url, claim: secret, expiresAt } = d.pending;
  let resolve!: (r: SignInResult) => void;
  const result = new Promise<SignInResult>((r) => {
    resolve = r;
  });
  let started = false;
  let done = false;
  let inFlight = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unwatch: (() => void) | undefined;

  const finish = (r: SignInResult) => {
    if (done) return;
    done = true;
    if (timer !== undefined) clearTimeout(timer);
    unwatch?.();
    d.onDone();
    resolve(r);
  };

  const schedule = (ms: number) => {
    if (done) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void ask(), ms);
  };

  const ask = async (): Promise<void> => {
    if (done || inFlight) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (d.clock() > expiresAt + EXPIRY_GRACE_MS) {
      finish({ status: 'error', error: 'expired' });
      return;
    }
    inFlight = true;
    try {
      const answer = await d.claim(secret);
      if (done) return;
      if (answer.status === 'linked') {
        d.onSession(answer.session);
        try {
          d.closeExternal?.();
        } catch {
          /* the sheet stays up; the sign-in still succeeded */
        }
        finish({ status: 'signed-in', session: answer.session });
        return;
      }
      failures = 0;
      schedule(d.pollMs);
    } catch (e) {
      if (done) return;
      const err = e instanceof StormwatchError ? e : null;
      const transient = !err || err.status === 0 || err.status === 429 || err.status >= 500;
      if (!transient) {
        finish({ status: 'error', error: err.code ?? `http_${err.status}` });
        return;
      }
      failures++;
      const backoff = Math.min(MAX_BACKOFF_MS, d.pollMs * 2 ** failures);
      schedule(Math.max(backoff, err?.retryAfterMs ?? 0));
    } finally {
      inFlight = false;
    }
  };

  const start = () => {
    if (started || done) return;
    started = true;
    unwatch = d.lifecycle?.watch((s) => {
      if (s === 'active') void ask();
    });
    schedule(d.pollMs);
  };

  return {
    url,
    expiresAt,
    closesBrowser: d.closeExternal !== undefined,
    open(activation) {
      const opened = d.openExternal(url, { activation });
      start();
      return opened;
    },
    wait() {
      start();
      return result;
    },
    check() {
      start();
      void ask();
    },
    cancel() {
      finish({ status: 'error', error: 'cancelled' });
    },
  };
}

/** Reads a stored pending sign-in, or null when absent, malformed or past its life. */
export function readPending(raw: string | null, now: number): PendingBrowserSignIn | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<PendingBrowserSignIn>;
    if (typeof p.url !== 'string' || typeof p.claim !== 'string' || typeof p.expiresAt !== 'number')
      return null;
    if (p.expiresAt <= now) return null;
    return { url: p.url, claim: p.claim, expiresAt: p.expiresAt };
  } catch {
    return null;
  }
}
