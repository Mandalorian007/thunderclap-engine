/**
 * The Discord Activity host (E-047, E-048): the game's page inside a Discord Activity's frame.
 * The game makes the Embedded App SDK instance (`new DiscordSDK(clientId)` from
 * `@discord/embedded-app-sdk`) and hands it in; the engine has no runtime dependency on the
 * SDK and only calls the few members `DiscordActivitySdk` names. Everything else is the web
 * host's, with the Activity's differences:
 *
 * - `openExternal` goes through `sdk.commands.openExternalLink` (a plain `window.open` is blocked
 *   by the frame; Discord shows its own "leaving Discord" confirm);
 * - `fullscreen.available()` is false (Discord owns the frame's size);
 * - `storage.kind` is `discord-partitioned` (`localStorage` under the Activity's own origin,
 *   which a client may clear);
 * - `lifecycle` is the page's, plus `background` while the Activity is shrunk to
 *   picture-in-picture;
 * - `safeArea` reads `--discord-safe-area-inset-*` before `env(safe-area-inset-*)`.
 *
 * No `patchUrlMappings`: it rewrites global `fetch`, `WebSocket` and DOM `src`. A game reaches
 * its own mapped prefixes by relative URL (the Stormwatch hub as `hubUrl: '/.proxy/stormwatch'`).
 */

import type {
  Host,
  HostHaptics,
  HostLifecycle,
  HostLifecycleState,
  HostSafeArea,
} from '../host/types';
import { createProbedSafeArea, createWebHost, createWebLifecycle } from '../host/web';
import { safeExternalUrl } from '../platform/links';
import { probeStorage } from '../save/storage';

/**
 * The parts of the Embedded App SDK's `DiscordSDK` this host calls. A real `DiscordSDK` satisfies
 * it; tests pass a stub.
 */
export interface DiscordActivitySdk {
  /** The Activity application's id (public). */
  readonly clientId: string;
  /** Shared by everyone in this Activity session. */
  readonly instanceId: string;
  /** `desktop` (the desktop client or Discord in a browser) or `mobile`. */
  readonly platform: string;
  /** Resolves once Discord answered the handshake (`READY`). */
  ready(): Promise<void>;
  subscribe(
    event: 'ACTIVITY_LAYOUT_MODE_UPDATE',
    listener: (data: { layout_mode: number }) => unknown,
  ): Promise<unknown>;
  unsubscribe(
    event: 'ACTIVITY_LAYOUT_MODE_UPDATE',
    listener: (data: { layout_mode: number }) => unknown,
  ): Promise<unknown>;
  /** Ends the Activity for this player. `code` 1000 is a normal close. */
  close(code: number, message: string): void;
  readonly commands: {
    authorize(args: {
      client_id: string;
      scope: ('identify' | 'guilds' | 'email' | (string & {}))[];
      response_type?: 'code';
      prompt?: 'none';
      state?: string;
      code_challenge?: string;
      code_challenge_method?: 'S256';
    }): Promise<{ code: string }>;
    openExternalLink(args: { url: string }): Promise<{ opened: boolean | null }>;
    encourageHardwareAcceleration(): Promise<{ enabled: boolean }>;
  };
}

/** How Discord shows the Activity: the main view, picture-in-picture, or a tile in the grid. */
export type DiscordLayout = 'focused' | 'pip' | 'grid';

/** What asking for hardware acceleration came to. `unavailable`: mobile, or Discord refused the command. */
export type HardwareAccelerationAnswer = 'enabled' | 'declined' | 'unavailable';

export interface DiscordAuthorizeOptions {
  /**
   * `none` asks Discord not to show its consent modal: it answers with a code only when the
   * player already authorized this app, and fails otherwise. Use it for a silent re-link at
   * boot, and only after the player linked once by a tap (E-047, O2).
   */
  prompt?: 'none';
  /** OAuth scopes. Default `['identify']`, what the Stormwatch hub needs. */
  scope?: readonly string[];
  /** A PKCE S256 challenge (base64url of the verifier's SHA-256); the verifier goes to the hub. */
  codeChallenge?: string;
  /** Echoed back by nothing in an Activity, but passed through when given. */
  state?: string;
}

/** The Activity facet: what a Discord Activity offers beyond the `Host` interface. */
export interface DiscordActivity {
  /** The SDK instance the game passed: an escape hatch for game-specific commands. */
  readonly sdk: DiscordActivitySdk;
  readonly clientId: string;
  readonly instanceId: string;
  readonly platform: 'desktop' | 'mobile';
  /** The layout now (a getter). `focused` until Discord says otherwise. */
  readonly layout: DiscordLayout;
  /** Calls `fn` when the layout changes. Returns unsubscribe. */
  onLayout(fn: (layout: DiscordLayout) => void): () => void;
  /**
   * `sdk.commands.authorize` for this app, resolving to the OAuth code (a modal on first consent
   * unless `prompt: 'none'`). Rejects with what Discord answered when the player declines or a
   * silent authorize finds no earlier consent. Pass the code to Stormwatch's `linkWithCode` with
   * `flow: 'activity'`, or use `signInWithActivity`, which does both.
   */
  authorizeCode(opts?: DiscordAuthorizeOptions): Promise<string>;
  /**
   * Asks the player to turn on hardware acceleration (Discord's own prompt), for a game that
   * found no WebGPU adapter. `unavailable` on mobile or when Discord refuses the command.
   */
  askForHardwareAcceleration(): Promise<HardwareAccelerationAnswer>;
  /** Ends the Activity for this player (`sdk.close(1000, message)`). */
  close(message?: string): void;
  /** Stops listening for layout changes. The host keeps working otherwise. */
  dispose(): void;
}

/** A `Host` for a Discord Activity, with the `discord` facet and every optional facet present. */
export interface DiscordActivityHost extends Host {
  readonly kind: 'discord-activity';
  readonly discord: DiscordActivity;
  readonly lifecycle: HostLifecycle;
  readonly haptics: HostHaptics;
  readonly safeArea: HostSafeArea;
}

export interface DiscordActivityHostOptions {
  /** The game's `DiscordSDK` instance (`new DiscordSDK(clientId)`), made at boot. */
  sdk: DiscordActivitySdk;
  /** The window to act on. Default: the global `window`. Tests pass a stub. */
  win?: Window;
  /**
   * How long to wait for `sdk.ready()`, ms. Outside Discord the handshake never answers, so the
   * promise rejects after this. Default 10000.
   */
  readyTimeoutMs?: number;
  /**
   * Where a later `openExternalLink` failure is reported (the `Host` call has already answered
   * `opened`). Default: `console.warn`.
   */
  onOpenFailed?: (url: string, reason: unknown) => void;
}

/** `ACTIVITY_LAYOUT_MODE_UPDATE`'s `layout_mode`: 0 focused, 1 picture-in-picture, 2 grid. */
function layoutOf(mode: number): DiscordLayout {
  return mode === 1 ? 'pip' : mode === 2 ? 'grid' : 'focused';
}

/**
 * True inside a Discord Activity frame: a `*.discordsays.com` host name with the launch's
 * `frame_id` query. Cheap and synchronous, so a game can pick its host (and decide whether to
 * load the SDK at all) at boot.
 */
export function inDiscordActivity(win: Pick<Window, 'location'> = window): boolean {
  try {
    const { hostname, search } = win.location;
    const host = hostname.toLowerCase();
    if (host !== 'discordsays.com' && !host.endsWith('.discordsays.com')) return false;
    return new URLSearchParams(search).has('frame_id');
  } catch {
    return false;
  }
}

/**
 * Waits for `sdk.ready()` (rejecting after `readyTimeoutMs`), starts following the layout, and
 * returns the Activity host. Make it once at boot, before `createGame`, and pass it as the
 * game's host (and to `createEvents` and `createStormwatch`).
 */
export async function createDiscordActivityHost(
  opts: DiscordActivityHostOptions,
): Promise<DiscordActivityHost> {
  const { sdk } = opts;
  const win = opts.win ?? window;
  const timeoutMs = opts.readyTimeoutMs ?? 10_000;
  const onOpenFailed =
    opts.onOpenFailed ??
    ((url: string, reason: unknown) =>
      console.warn(`discord-activity: openExternalLink(${url}) did not open`, reason));

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      sdk.ready(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`discord-activity: no READY from Discord in ${timeoutMs} ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }

  const web = createWebHost({ win });
  const platform = sdk.platform === 'mobile' ? 'mobile' : 'desktop';

  // ---- layout ----
  let layout: DiscordLayout = 'focused';
  const layoutWatchers = new Set<(l: DiscordLayout) => void>();
  const onLayoutUpdate = (data: { layout_mode: number }) => {
    const next = layoutOf(Number(data?.layout_mode));
    if (next === layout) return;
    layout = next;
    for (const fn of [...layoutWatchers]) fn(next);
  };
  let subscribed = false;
  try {
    await sdk.subscribe('ACTIVITY_LAYOUT_MODE_UPDATE', onLayoutUpdate);
    subscribed = true;
  } catch {
    // An older client without the event: the layout stays `focused`.
  }

  // ---- lifecycle: the page's, plus background while picture-in-picture ----
  const page = createWebLifecycle(win);
  const lifeState = (): HostLifecycleState =>
    page.state === 'background' || layout === 'pip' ? 'background' : 'active';
  const lifecycle: HostLifecycle = {
    get state() {
      return lifeState();
    },
    watch(fn) {
      let last = lifeState();
      const emit = () => {
        const s = lifeState();
        if (s === last) return;
        last = s;
        fn(s);
      };
      const offPage = page.watch(emit);
      layoutWatchers.add(emit);
      return () => {
        offPage();
        layoutWatchers.delete(emit);
      };
    },
  };

  const discord: DiscordActivity = {
    sdk,
    clientId: sdk.clientId,
    instanceId: sdk.instanceId,
    platform,
    get layout() {
      return layout;
    },
    onLayout(fn) {
      layoutWatchers.add(fn);
      return () => {
        layoutWatchers.delete(fn);
      };
    },
    async authorizeCode(o = {}) {
      const { code } = await sdk.commands.authorize({
        client_id: sdk.clientId,
        scope: [...(o.scope ?? ['identify'])],
        response_type: 'code',
        ...(o.prompt ? { prompt: o.prompt } : {}),
        ...(o.state !== undefined ? { state: o.state } : {}),
        ...(o.codeChallenge
          ? { code_challenge: o.codeChallenge, code_challenge_method: 'S256' as const }
          : {}),
      });
      if (typeof code !== 'string' || !code) {
        throw new Error('discord-activity: authorize answered without a code');
      }
      return code;
    },
    async askForHardwareAcceleration() {
      if (platform === 'mobile') return 'unavailable';
      try {
        const { enabled } = await sdk.commands.encourageHardwareAcceleration();
        return enabled ? 'enabled' : 'declined';
      } catch {
        return 'unavailable';
      }
    },
    close(message = 'closed by the game') {
      sdk.close(1000, message);
    },
    dispose() {
      if (!subscribed) return;
      subscribed = false;
      sdk.unsubscribe('ACTIVITY_LAYOUT_MODE_UPDATE', onLayoutUpdate).catch(() => {});
    },
  };

  return {
    kind: 'discord-activity',
    requestFrame: web.requestFrame,
    cancelFrame: web.cancelFrame,
    get embed() {
      return web.embed;
    },
    openExternal(url) {
      const href = safeExternalUrl(url);
      if (!href) return 'invalid';
      // The SDK call is async and the Host's is not: answer `opened` and report a refusal later.
      sdk.commands.openExternalLink({ url: href }).then(
        (r) => {
          if (r?.opened === false) onOpenFailed(href, 'declined');
        },
        (e) => onOpenFailed(href, e),
      );
      return 'opened';
    },
    copyText: web.copyText,
    clipboardWriteAllowed: web.clipboardWriteAllowed,
    fullscreen: {
      available: () => false,
      get active() {
        return false;
      },
      toggle: async () => false,
      watch: () => () => {},
    },
    storage: {
      kind: 'discord-partitioned',
      open: () => probeStorage(() => win.localStorage),
    },
    lifecycle,
    haptics: web.haptics as HostHaptics,
    safeArea: createProbedSafeArea(win, '--discord-safe-area-inset-'),
    discord,
  };
}
