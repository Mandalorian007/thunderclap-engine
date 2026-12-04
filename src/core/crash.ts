/**
 * The crash screen (#6, E-040; ported from The Last Rune's `crash.ts`): an opt-in guard that
 * shows one calm card, "Something went wrong", for an uncaught error or unhandled rejection
 * from the game's own code, or for a throw while the game boots. The save is flushed first;
 * the card says the progress is saved only when that flush says it reached real storage. It
 * offers Reload, and Keep playing while the game still runs (Reload only for a boot throw).
 *
 * Shown at most once per page; later errors only reach the console. Only an error whose stack
 * (or, for a window `error` event, whose script file) starts in a script under the page's origin
 * counts as the game's. Noise never shows it: stackless and non-object rejection reasons (WebKit's
 * failed `fetch` rejects with a stackless `TypeError: Load failed`), browser extensions and
 * scripts the browser injects (`user-script:`, `web-inspector://`), other origins' scripts (and
 * their cross-origin "Script error."), ResizeObserver loop notices, network failures (`Load
 * failed`, `Failed to fetch`, `NetworkError when attempting to fetch resource.`) and benign
 * `AbortError` / `NotAllowedError` rejections (an aborted fetch, a refused autoplay or
 * fullscreen). `isFatal` overrides that choice. Each error it shows the card for, or ignores, is
 * logged with `console.warn('[crash] …')`, so a device report says which. It defers to the
 * engine's own fatal screens: while an unsupported or device-lost screen is up, it stays hidden.
 *
 * It is the engine's message screen (`showMessageScreen`, `.engine-msg` classes), so a game
 * restyles it with the same CSS as the unsupported screen. `createGame({ crash })` installs it
 * (and reports a boot throw); `installCrashScreen` is the same guard for a game that wants it
 * before `createGame` runs.
 */
import { showMessageScreen } from '../platform';

export interface CrashScreenOptions {
  /** Where the card mounts (the game's root element). */
  root: HTMLElement;
  /** The eyebrow line: the game's name. */
  title?: string;
  /**
   * Write pending progress now, before the card shows. Return true only when it reached real
   * storage: the card then says the progress is saved. A throw counts as not saved.
   */
  flush?: () => boolean;
  /** Reload the page. Default `location.reload()`. */
  reload?: () => void;
  /** The window whose errors are watched. Default `window`. */
  win?: Window;
  /**
   * Whether an uncaught error or unhandled rejection the guard caught should show the card,
   * overriding its own choice (`info.byDefault`: true for the game's own errors, false for noise,
   * network failures and aborts). `reason` is the rejection reason, or the window error's `error`
   * (its message when it has none). Not asked for `report()`, which always shows the card.
   */
  isFatal?: (reason: unknown, info: CrashCheck) => boolean;
}

/** What `CrashScreenOptions.isFatal` is told about an error besides its reason. */
export interface CrashCheck {
  /** A window `error` event, or an `unhandledrejection`. */
  kind: 'error' | 'rejection';
  /** The guard's own choice: true when the error is the game's own and not benign. */
  byDefault: boolean;
}

export interface CrashScreen {
  /**
   * Show the card for `err` (once per page). `fatal`: the game is not running (a boot throw),
   * so the card offers Reload only.
   */
  report(err: unknown, opts?: { fatal?: boolean }): void;
  /** Whether the card has been shown on this page. */
  readonly shown: boolean;
  /** Stop watching the window's errors (a card already up stays). */
  dispose(): void;
}

/** Rejections that are never the game breaking: an aborted or refused request, the network. */
const BENIGN_NAMES = new Set(['AbortError', 'NotAllowedError', 'NetworkError', 'TimeoutError']);
/**
 * What browsers say for a `fetch` that got no answer: WebKit (`Load failed`, with no stack),
 * Chromium (`Failed to fetch`), Firefox (`NetworkError when attempting to fetch resource.`).
 */
const NETWORK_MESSAGE =
  /^(Load failed|Failed to fetch|NetworkError when attempting to fetch resource\.?|The network connection was lost\.?)$/i;
const NOISE = [/ResizeObserver loop/, /^Script error\.?$/];

interface ErrorLike {
  readonly name?: unknown;
  readonly message?: unknown;
  readonly stack?: unknown;
}

/** Network failures and aborts: background work that must never show the card. */
function isBenign(reason: unknown): boolean {
  if (typeof reason !== 'object' || reason === null) return false;
  const r = reason as ErrorLike;
  if (typeof r.name === 'string' && BENIGN_NAMES.has(r.name)) return true;
  return typeof r.message === 'string' && NETWORK_MESSAGE.test(r.message);
}

/**
 * Is this script URL the page's own: under its origin (or `blob:` of it), or a `file:` URL when
 * the page itself is one (origin `"null"`, a desktop shell)? Extensions, other origins and
 * scripts a browser injects (`user-script:`, `web-inspector://`, `safari-web-extension://`) are not.
 */
function ownUrl(url: string, origin: string): boolean {
  if (origin === 'null') return url.startsWith('file://');
  return url.startsWith(`${origin}/`) || url.startsWith(`blob:${origin}/`);
}

/** A frame's location when it names a script URL (`https://…`, `user-script:3:1:2`), else null. */
function frameUrl(loc: string): string | null {
  const url = loc.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : null;
}

/**
 * The script URLs in a stack, top frame first. V8 writes `    at f (url:1:2)` lines after the
 * message; WebKit and Firefox write `f@url:1:2` (or a bare `url:1:2`). Frames without a URL
 * (`<anonymous>`, `[native code]`) are skipped.
 */
function stackUrls(stack: string): string[] {
  const lines = stack.split('\n');
  const v8 = lines.some((l) => /^\s+at /.test(l));
  const urls: string[] = [];
  for (const line of lines) {
    let loc: string | undefined;
    if (v8) {
      const m = line.match(/^\s+at (?:.*\((.*)\)|(.*))$/);
      loc = m?.[1] ?? m?.[2];
    } else {
      const at = line.indexOf('@');
      loc = at >= 0 ? line.slice(at + 1) : line;
    }
    const url = loc === undefined ? null : frameUrl(loc);
    if (url) urls.push(url);
  }
  return urls;
}

/** Does this error's stack start in the page's own scripts? Stackless reasons do not. */
function stackIsOwn(reason: unknown, origin: string): boolean {
  if (typeof reason !== 'object' || reason === null) return false;
  const stack = (reason as ErrorLike).stack;
  if (typeof stack !== 'string') return false;
  // The first script URL in the stack says whose code it was.
  const first = stackUrls(stack)[0];
  return first !== undefined && ownUrl(first, origin);
}

/**
 * Is this window `error` event the page's own: thrown from a script under the page's origin (its
 * `filename`, or with none, its error's stack), and not noise or a network failure?
 */
export function isOwnError(
  ev: Pick<ErrorEvent, 'message' | 'filename'> & { readonly error?: unknown },
  origin: string,
): boolean {
  const msg = ev.message ?? '';
  if (NOISE.some((re) => re.test(msg))) return false;
  if (isBenign(ev.error)) return false;
  const file = ev.filename ?? '';
  return file ? ownUrl(file, origin) : stackIsOwn(ev.error, origin);
}

/**
 * Is this unhandled rejection reason the page's own: an object whose stack starts in a script
 * under the page's origin, and not an abort or a network failure? Stackless and non-object
 * reasons are not (WebKit's failed `fetch` rejects with a stackless `TypeError: Load failed`).
 */
export function isOwnRejection(reason: unknown, origin: string): boolean {
  return !isBenign(reason) && stackIsOwn(reason, origin);
}

/**
 * Watch the window for uncaught errors and unhandled rejections and show the crash card for
 * the game's own. Off until called; `createGame({ crash: true })` calls it for you.
 */
export function installCrashScreen(opts: CrashScreenOptions): CrashScreen {
  const win = opts.win ?? window;
  const origin = win.location.origin;
  let shown = false;

  const report = (err: unknown, r: { fatal?: boolean } = {}): void => {
    if (shown) {
      console.warn('[crash] card already shown; not shown again for:', err);
      return;
    }
    // Another fatal screen (no WebGPU, device lost) already says what to do.
    if (opts.root.querySelector('.engine-msg')) {
      console.warn('[crash] another engine screen is up; no card for:', err);
      return;
    }
    shown = true;
    console.warn('[crash] showing the card for:', err);
    let saved = false;
    try {
      saved = opts.flush?.() === true;
    } catch {
      saved = false;
    }
    const reload = opts.reload ?? (() => win.location.reload());
    const actions = [{ label: 'Reload', onClick: reload }];
    let close = () => {};
    if (!r.fatal) {
      actions.push({
        label: 'Keep playing',
        onClick: () => {
          close();
          opts.root.querySelector('canvas')?.focus();
        },
      });
    }
    close = showMessageScreen(opts.root, {
      eyebrow: opts.title,
      heading: 'Something went wrong',
      body: [
        r.fatal
          ? 'The game hit an unexpected error while starting.'
          : 'The game hit an unexpected error.',
        saved
          ? 'Your progress is saved. Reloading the page picks up where you left off.'
          : 'Reloading the page usually fixes it.',
      ],
      actions,
    });
  };

  const decide = (kind: CrashCheck['kind'], reason: unknown, byDefault: boolean): void => {
    let fatal = byDefault;
    if (opts.isFatal) {
      try {
        fatal = opts.isFatal(reason, { kind, byDefault }) === true;
      } catch (e) {
        console.warn('[crash] isFatal threw; using the default choice:', e);
      }
    }
    if (fatal) report(reason);
    else console.warn(`[crash] ignored ${kind} (not the game's own, or benign):`, reason);
  };
  const onError = (ev: ErrorEvent): void => {
    decide('error', ev.error ?? ev.message, isOwnError(ev, origin));
  };
  const onRejection = (ev: PromiseRejectionEvent): void => {
    decide('rejection', ev.reason, isOwnRejection(ev.reason, origin));
  };
  win.addEventListener('error', onError);
  win.addEventListener('unhandledrejection', onRejection);
  return {
    report,
    get shown() {
      return shown;
    },
    dispose() {
      win.removeEventListener('error', onError);
      win.removeEventListener('unhandledrejection', onRejection);
    },
  };
}
