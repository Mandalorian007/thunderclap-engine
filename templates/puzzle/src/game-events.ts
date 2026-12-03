/**
 * Game events: facts about play sent to a rewards backend (a Stormwatch hub), which decides what
 * they earn. The engine keeps them in a durable outbox (`@thunderclap-engine/engine/events`) and
 * sends them through a transport the game hands in; it makes no network call itself.
 *
 * Off by default. `HUB_URL` is `null`, so `connectEvents` returns `null`: no client, no player
 * identity, no storage writes, no network. To turn it on, see "Game events" in CLAUDE.md: add
 * `@thunderclap-engine/stormwatch`, set `HUB_URL`, and uncomment the block in `connectEvents`.
 * The template does not depend on that package (like `@thunderclap-engine/host-pwa`), so a game
 * that never wants a hub never installs it.
 *
 * Events are facts, never rewards: `pairs.board_cleared` says a board was cleared, in how many
 * moves and how long; the hub's rules turn that into XP or items. Names are `<game_id>.<event>`.
 * Changing a payload's shape bumps its entry in `VERSIONS`.
 */
import {
  createEvents,
  type Events,
  type EventsTransport,
  type FlushMode,
  type PlayerIdentity,
} from '@thunderclap-engine/engine/events';
import type { Host } from '@thunderclap-engine/engine/host';
import type { StorageLike } from '@thunderclap-engine/engine/save';
// import { createStormwatch, type Grant } from '@thunderclap-engine/stormwatch';

/** The game's id in the hub's manifests; every event name starts with it. */
export const GAME_ID = 'pairs';

/** The hub's base URL; `null` means no events at all. */
export const HUB_URL: string | null = null;

/** Every event the game emits, with its payload. Small, flat facts (the hub caps a payload at 4 KiB). */
export type GameEvents = {
  /** A board was cleared: its size (`'4x4'`), the moves it took, ms since the deal. */
  'pairs.board_cleared': { size: string; moves: number; ms: number };
};

/** `schema_version` per event; bump one when its payload changes shape. */
export const VERSIONS: { readonly [K in keyof GameEvents]: number } = {
  'pairs.board_cleared': 1,
};

export interface GameEventsOptions<G> {
  /** Delivers a batch: Stormwatch's `sw.transport`, or a fake in tests. */
  transport: EventsTransport<G>;
  /** Share one player with sign-in: pass `sw.identity`. */
  identity?: PlayerIdentity;
  /** Where the outbox lives: the engine ctx's `host` in the game, a `MemoryStorage` in tests. */
  host?: Pick<Host, 'storage'>;
  storage?: StorageLike;
  /** Whatever the hub granted for a batch, with whether it was live play or a catch-up. */
  onGrants?: (grants: readonly G[], mode: FlushMode) => void;
  /** Default false: events start sending at once. Tests pass true and call `flush()`. */
  paused?: boolean;
}

/** The events client for this game. A failed send is retried quietly; the player never sees it. */
export function createGameEvents<G>(opts: GameEventsOptions<G>): Events<GameEvents> {
  const { onGrants } = opts;
  return createEvents<GameEvents, G>({
    gameId: GAME_ID,
    transport: opts.transport,
    versions: VERSIONS,
    ...(opts.identity ? { identity: opts.identity } : {}),
    ...(opts.host ? { host: opts.host } : {}),
    ...(opts.storage ? { storage: opts.storage } : {}),
    ...(onGrants ? { onGrants: (grants, info) => onGrants(grants, info.mode) } : {}),
    ...(opts.paused ? { start: false, win: null } : {}),
  });
}

/**
 * The toast for some grants: during play, one line per batch naming them; on a catch-up (events
 * stored while offline, sent now), one summary line, so a returning player is not buried in ten
 * toasts. `claimed: false` grants wait for a sign-in. Null when there is nothing to show.
 */
export function grantMessage(
  grants: readonly { readonly title: string; readonly claimed: boolean }[],
  mode: FlushMode,
): string | null {
  if (!grants.length) return null;
  const unclaimed = grants.some((g) => !g.claimed);
  const tail = unclaimed ? ' (sign in to claim)' : '';
  if (mode === 'catchup' && grants.length > 1) return `${grants.length} rewards earned${tail}`;
  return `${grants.map((g) => g.title).join(', ')}${tail}`;
}

/**
 * The game's events, or null while `HUB_URL` is unset. `toast` shows a line to the player. Call
 * once at boot, early: sign-in returns to the page with the session in the URL hash, and
 * `completeSignIn()` takes it out of the address bar.
 */
export function connectEvents(
  host: Pick<Host, 'storage'>,
  toast: (text: string) => void,
): Events<GameEvents> | null {
  if (HUB_URL === null) return null;
  void host;
  void toast;
  // With `@thunderclap-engine/stormwatch` added, replace the two lines below with:
  //
  // const sw = createStormwatch({ hubUrl: HUB_URL, gameId: GAME_ID, host });
  // const signIn = sw.completeSignIn();
  // if (signIn.status === 'signed-in') toast('Discord linked. Rewards will follow you.');
  // if (signIn.status === 'error') toast('Discord sign-in did not finish. Play on; try again later.');
  // return createGameEvents<Grant>({
  //   transport: sw.transport,
  //   identity: sw.identity,
  //   host,
  //   onGrants: (grants, mode) => {
  //     const text = grantMessage(grants, mode);
  //     if (text) toast(text);
  //   },
  // });
  console.warn('game events: HUB_URL is set but no transport is wired (see CLAUDE.md)');
  return null;
}
