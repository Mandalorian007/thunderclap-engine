# Report game events and link Discord

## What you'll build

In this guide you make a game report what the player did to a rewards backend, and let the player link a Discord account so the rewards follow them. You declare typed events, emit them from gameplay, show the grants the backend sends back, add an optional "Link Discord" button, and test it all with a fake transport.

Two pieces do the work:

- **`@thunderclap-engine/engine/events`** keeps a stable player identity, stores every event in an outbox before sending it, and batches, retries and dead-letters. It opens no connection: you hand it a transport ([events reference](../../src/events/README.md)).
- **`@thunderclap-engine/engine/stormwatch`** is that transport for a Stormwatch hub, plus the Discord sign-in ([stormwatch reference](../../src/stormwatch/README.md)). It is its own entry, which nothing else in the engine imports: a game that never imports it ships none of it (E-046).

The puzzle template ships this wiring switched off (`templates/puzzle/src/game-events.ts`, "Game events" in its `CLAUDE.md`). Read this guide, then switch it on there or copy it into your game.

Both come with `@thunderclap-engine/engine` 2.2.0 or later; there is nothing else to install.

## Keep it off until you have a hub

Put the hub URL in one constant and build nothing while it is `null`. No client means no player identity written, no outbox, no network and no Stormwatch buttons. This is how the template and The Last Rune ship.

```ts
import { createEvents, type Events } from '@thunderclap-engine/engine/events';
import { createStormwatch, type Grant } from '@thunderclap-engine/engine/stormwatch';

/** The hub's base URL; `null` means no events at all. */
const HUB_URL: string | null = null;

type GameEvents = {
  'mygame.run_completed': { level: number; ms: number; deaths: number };
};

function connect(hubUrl: string) {
  const sw = createStormwatch({ hubUrl, gameId: 'mygame' });
  const events = createEvents<GameEvents, Grant>({
    gameId: 'mygame',
    identity: sw.identity, // one player for events and sign-in
    transport: sw.transport,
  });
  return { sw, events };
}

const hub = HUB_URL === null ? null : connect(HUB_URL);
const events: Events<GameEvents> | null = hub?.events ?? null;
events?.emit('mygame.run_completed', { level: 3, ms: 41_000, deaths: 2 });
```

Pass the engine ctx's `host` as `host` to both `createStormwatch` and `createEvents` when you use a desktop or mobile host, so events live where saves live. On the web the default (`localStorage`) is the same place.

## When to emit

Emit when something happens that a reward rule could care about and that you would still want counted if the player closed the tab a second later: a run finished, a level cleared, a boss beaten, a first launch. `emit` writes the event to storage before it returns, so it is safe to call right before a page change.

Do not emit per frame, per input or per score tick. That is telemetry: use [`engine/analytics`](../../src/analytics/README.md), which batches and forgets. An event here is kept until the hub acknowledges it, and the outbox holds at most 2000 of them.

## Name events and shape payloads

- **Names are `<game_id>.<event>`**, lower snake case, past tense: `mygame.run_completed`, `mygame.boss_defeated`. The hub routes on the prefix.
- **Facts, not rewards.** Send what happened (`{ level: 3, deaths: 2 }`), never what it earns (`{ xp: 50 }`). The hub's rules decide rewards, so you can change them without shipping the game, and a modified client cannot grant itself anything.
- **Small and flat.** Numbers, short strings, booleans. A payload over 4 KiB is dead-lettered at `emit` (the hub would refuse it). Never put names, chat or anything personal in one.
- **Versioned.** Every event carries `schema_version`, 1 by default. When a payload changes shape, bump it in `versions` so the hub can read old and new events side by side. Old events still in a player's outbox keep the version they were stored with.

```ts
import { createEvents, type EventsTransport } from '@thunderclap-engine/engine/events';

declare const transport: EventsTransport;

type GameEvents = {
  // v2 added `deaths`; v1 events still in outboxes do not have it.
  'mygame.run_completed': { level: number; ms: number; deaths: number };
  // No payload: sent as {}.
  'mygame.first_launch': undefined;
};

const events = createEvents<GameEvents>({
  gameId: 'mygame',
  transport,
  versions: { 'mygame.run_completed': 2 },
});
events.emit('mygame.first_launch');
events.emit('mygame.run_completed', { level: 3, ms: 41_000, deaths: 2 });
```

## Offline and failures

The player never needs to be online, and never sees a send fail.

- **Offline play** fills the outbox. It is sent on the next page load, when the browser fires `online`, when the page is shown again (`pageshow`), or when you call `events.flush()`.
- **Failures** (no network, a timeout, HTTP 429 or 5xx) keep the batch and retry with exponential backoff, from 2 seconds up to 5 minutes, honouring `Retry-After`.
- **Refusals** (another 4xx, or a per-event `rejected`) move the events to the dead-letter list (`events.deadLetters()`), capped at 100. These are bugs in your payloads; look at them during development.
- **Duplicates** cannot double-count: each event's `event_id` is made once at `emit`, and the hub answers `duplicate` to a resend.

Do not show the player a toast or an error for any of this. Route `onError` to your dev console if you want it.

## Show grants

The hub answers each batch with the grants its rules made. `onGrants` receives them with a `mode`:

- **`'live'`**: every event in the batch was emitted by this page. The player just did the thing; name the reward.
- **`'catchup'`**: the batch held events stored earlier (offline play, a closed tab). The player did not just do anything; show one summary line, not ten toasts.

A grant with `claimed: false` belongs to a player who has not linked Discord yet. It is held for them; say so.

```ts
import { createEvents, type FlushMode } from '@thunderclap-engine/engine/events';
import { createStormwatch, type Grant } from '@thunderclap-engine/engine/stormwatch';

declare function toast(text: string): void;

function grantMessage(grants: readonly Grant[], mode: FlushMode): string | null {
  if (!grants.length) return null;
  const tail = grants.some((g) => !g.claimed) ? ' (sign in to claim)' : '';
  if (mode === 'catchup' && grants.length > 1) return `${grants.length} rewards earned${tail}`;
  return grants.map((g) => g.title).join(', ') + tail;
}

const sw = createStormwatch({ hubUrl: 'https://hub.example', gameId: 'mygame' });
const events = createEvents<{ 'mygame.run_completed': { level: number } }, Grant>({
  gameId: 'mygame',
  identity: sw.identity,
  transport: sw.transport,
  onGrants: (grants, { mode }) => {
    const text = grantMessage(grants, mode);
    if (text) toast(text);
  },
});
```

The template's `grantMessage` in `src/game-events.ts` is this function.

## Link Discord

Linking ties the device's anonymous player to a Discord account, so rewards show up in the Discord server and follow the player to another device. The expectations:

- **Optional, never a gate.** The game is fully playable signed out. Grants made before linking are held and claimed on link. Never prompt on launch, never block a menu behind it.
- **Visible only when it can work.** Show "Link Discord" only when a hub is configured (`HUB_URL` set). A button that cannot work is worse than none.
- **It is a redirect.** `startDiscordSignIn()` submits a hidden form (`POST /v1/link/discord/start`) that leaves the page for the hub and Discord, which send the player back to the same URL. Flush the save first. The player key goes in the form body, not the URL.
- **`completeSignIn()` at boot, early.** It reads `#sw_session` or `#sw_error` from the URL, stores the session and removes them from the address bar. Call it before analytics or error reporting read `location.href`, so the token is gone first.
- **Errors are quiet.** A failed or cancelled sign-in gets one short toast ("Discord sign-in did not finish") and the game goes on.

```ts
import { createStormwatch } from '@thunderclap-engine/engine/stormwatch';

declare function toast(text: string): void;
declare function flushSave(): void;
declare const linkButton: HTMLButtonElement;

const sw = createStormwatch({ hubUrl: 'https://hub.example', gameId: 'mygame' });

// At boot, before anything reads location.href.
const signIn = sw.completeSignIn();
if (signIn.status === 'signed-in') toast('Discord linked. Your rewards will follow you.');
if (signIn.status === 'error') toast('Discord sign-in did not finish. Play on and try later.');

// The settings or end-of-run card.
async function refreshLink() {
  if (sw.getSession()) {
    const me = await sw.me().catch(() => null);
    linkButton.textContent = me ? `Linked as ${me.account.name}` : 'Linked';
    return;
  }
  const waiting = await sw.pending().catch(() => []);
  linkButton.textContent = waiting.length
    ? `Link Discord to claim ${waiting.length} rewards`
    : 'Link Discord';
}
linkButton.addEventListener('click', () => {
  if (sw.getSession()) return;
  flushSave(); // the page is about to go away
  sw.startDiscordSignIn();
});
void refreshLink();
```

`sw.signOut()` forgets the session on this device; `sw.unlink()` also removes the link on the hub. Rewards already granted stay. The return URL must be an origin listed in your game's hub manifest; the hub also checks the form's Origin against it. Inside a cross-origin iframe (itch.io) the form would post inside the frame, where Discord will not load. Until there is a supported way out of the frame, the deprecated `sw.signInUrl()` (the legacy GET start, which puts the player key in the URL) opened top-level still works while the hub keeps it. This is a known limitation, deferred for now: no ThunderClap game ships in an iframe today.

### Desktop and store apps: the browser sign-in

The redirect can't come back to the Electron shell, a Capacitor app or an installed PWA, so there `sw.signInMethod()` answers `'browser'`: `beginBrowserSignIn()` opens Discord in a browser and the game waits for the hub to say the player finished (the [stormwatch reference](../../src/stormwatch/README.md#browser-sign-in-desktop-store-apps-installed-pwas) has the code). The player ends on the hub's "You're signed in" page, and what happens to that page depends on the platform:

- **iOS (Capacitor):** the client closes the in-app browser sheet and the game is back in front.
- **Android (Capacitor):** the sign-in opens in a Chrome Custom Tab, which no app can close. The player closes it with the tab's close button or Back, and the game is already signed in when it reappears.
- **Desktop shell, installed PWA:** the system browser keeps the page; the player switches back to the game.

Tell the player before the browser opens, whenever `signIn.closesBrowser` is `false`: "When Discord says you're signed in, close the browser to come back." A player left looking at the hub's page with no idea the game has already finished is the confusing case to avoid.

## Privacy

What the device stores, under the `thunderclap` namespace in the host's storage:

| Key | What |
| --- | --- |
| `thunderclap:player` | the player identity: `playerId` (a random UUIDv7) and `playerKey` (32 random bytes) |
| `thunderclap:seq:<player_id>` | the last event sequence number |
| `thunderclap:events:<game_id>:e:<event_id>` | one queued event, until the hub acknowledges it |
| `thunderclap:events:<game_id>:dead` | up to 100 refused events |
| `thunderclap:stormwatch:session` | the hub session token, once the player links Discord |

What leaves the device, and only to the hub URL you configured:

- **Events** carry `player_id`, never the key, and only the payload fields you wrote.
- **The player key** proves the device owns its `player_id`. It goes to the hub only: as the `X-Player-Key` header on every events batch and on the pending-rewards read, and in the sign-in start URL, a top-level navigation to the hub. It is never put in an event body, never logged and never sent anywhere else. Treat it like a password in your own code: do not show it, log it or send it to analytics.
- **The session token** goes only in `Authorization` headers to the hub.

Nothing about the player is collected before they act: the identity is random and the game decides what events say. Mention the hub in your privacy note if you ship with one, and link it from the Link Discord button's area.

## Test it with a fake transport

A transport is a function, so a test hands in one that answers from memory. Create the client with `start: false` and `win: null` so nothing sends until the test calls `flush()`, and a `MemoryStorage` so tests share nothing.

```ts
import { createEvents, type EventsTransport, type GameEvent } from '@thunderclap-engine/engine/events';
import { MemoryStorage } from '@thunderclap-engine/engine/save';
import { expect, it } from 'vitest';

type GameEvents = { 'mygame.run_completed': { level: number } };
interface FakeGrant {
  title: string;
  claimed: boolean;
}

it('sends a run and shows the grant', async () => {
  const received: GameEvent[] = [];
  let online = false;
  const transport: EventsTransport<FakeGrant> = async (batch) => {
    if (!online) throw new TypeError('offline'); // retried, never dead-lettered
    received.push(...batch);
    return {
      results: batch.map((e) => ({ event_id: e.event_id, status: 'accepted' as const })),
      grants: [{ title: '+10 XP', claimed: false }],
    };
  };
  const grants: FakeGrant[] = [];
  const events = createEvents<GameEvents, FakeGrant>({
    gameId: 'mygame',
    transport,
    storage: new MemoryStorage(),
    start: false,
    win: null,
    onGrants: (g) => grants.push(...g),
  });

  events.emit('mygame.run_completed', { level: 3 });
  await events.flush(); // offline: kept
  expect(events.pending).toBe(1);

  online = true;
  await events.flush();
  expect(received.map((e) => e.type)).toEqual(['mygame.run_completed']);
  expect(grants).toEqual([{ title: '+10 XP', claimed: false }]);
  expect(events.stats().last).toMatchObject({ accepted: 1, grants: 1 });
  events.dispose();
});
```

To test the live window and backoff timing, pass `timers` (`{ setTimeout, clearTimeout }`) and `clock` of your own and advance them by hand. To test a Stormwatch client without a hub, pass `createStormwatch` a `fetch` that answers from memory and a `page` with a fake `location` and `history`.

## A debug view

`events.stats()` returns a snapshot for a dev panel: `pending`, `sending`, `failures` (in a row), `retryAt` (the next retry while backing off), `deadLetters` and `last`, the last batch's counts (`accepted`, `duplicate`, `rejected`, `grants`) or its `error`. Show the player id truncated if you show it at all, and never the key.

```ts
import type { Events } from '@thunderclap-engine/engine/events';

function debugLine(events: Events): string {
  const s = events.stats();
  const last = s.last
    ? s.last.error
      ? `last: failed (${s.last.error})`
      : `last: ${s.last.accepted} ok, ${s.last.duplicate} dup, ${s.last.rejected} rejected`
    : 'last: none';
  const retry = s.retryAt === null ? '' : `, retry in ${Math.ceil((s.retryAt - Date.now()) / 1000)} s`;
  return `player ${events.identity.playerId.slice(0, 8)}… · ${s.pending} queued${retry} · ${last} · ${s.deadLetters} dead`;
}
```

The engine harness has a page that does this against an in-page fake hub: `pnpm harness`, then open `/events.html`.

## Next

- [Events reference](../../src/events/README.md): the envelope, storage layout, caps, batching and every option
- [Stormwatch reference](../../src/stormwatch/README.md): the transport's status mapping, the client's calls and the session
- [Analytics reference](../../src/analytics/README.md): fire-and-forget telemetry, for everything that is not a reward fact
- [Testing your game](testing-your-game.md): the fake host and fixed clock
- [Getting started](getting-started.md): where the templates are
