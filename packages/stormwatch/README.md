# @thunderclap-engine/stormwatch

The client for a Stormwatch hub: the HTTP transport that delivers
[`@thunderclap-engine/engine/events`](../../src/events/README.md) batches to `POST /v1/events`, and
the Discord sign-in, session and reads around it. The engine opens no connection; this package is
where the `fetch` lives, and it calls nothing until the game creates it and calls a method. The hub
URL is always the game's (no URL is built in). No runtime dependencies.

## Install

```sh
pnpm add @thunderclap-engine/stormwatch @thunderclap-engine/engine
```

## Quick use

<!-- snippet:check -->
```ts
import { createEvents } from '@thunderclap-engine/engine/events';
import { createStormwatch, type Grant } from '@thunderclap-engine/stormwatch';

type MyEvents = { 'mygame.run_completed': { level: number } };

const sw = createStormwatch({ hubUrl: 'https://hub.example', gameId: 'mygame' });
const signIn = sw.completeSignIn(); // at boot: picks up #sw_session / #sw_error after Discord
if (signIn.status === 'error') console.warn('sign-in failed:', signIn.error);

const events = createEvents<MyEvents, Grant>({
  gameId: 'mygame',
  identity: sw.identity, // one player for events and sign-in
  transport: sw.transport,
  onGrants: (grants) => {
    for (const g of grants) console.log(g.claimed ? g.title : `${g.title} (sign in to claim)`);
  },
});
events.emit('mygame.run_completed', { level: 3 });

// Later, from a "Sign in with Discord" button:
if (!sw.getSession()) sw.startDiscordSignIn();
```

## Layout

| Path | What it is |
| --- | --- |
| `src/index.ts` | Exports |
| `src/transport.ts` | `stormwatchTransport({ hubUrl, fetch? })`: the `EventsTransport` |
| `src/client.ts` | `createStormwatch(opts)`, `discordSignInUrl`, `startDiscordSignIn`, `readSessionToken` |
| `src/http.ts` | `StormwatchError`, `FetchLike`, the hub URL and error-body helpers |
| `src/types.ts` | The hub's wire types: `Grant`, `StormwatchMe`, `StormwatchAccount`, `StormwatchSession` |

## The transport

`stormwatchTransport({ hubUrl, fetch? })` returns an `EventsTransport<Grant>` that posts
`{ events }` to `<hubUrl>/v1/events`:

| Answer | What the events client sees |
| --- | --- |
| 2xx with `results` | the per-event results and `grants` (accepted and duplicate leave the outbox; rejected is dead-lettered) |
| 2xx without `results` | `EventsTransportError`, retryable |
| 429, 5xx | `EventsTransportError`, retryable, `retryAfterMs` from `Retry-After` |
| any other status | `EventsTransportError`, not retryable, `code` the hub's `error` (or `http_<status>`): the batch is dead-lettered |
| no answer (offline, CORS) | the `fetch` error as-is: retried with backoff |

`hubUrl` may be relative (a proxy path such as `/.proxy/stormwatch` inside a Discord Activity).
A trailing slash is dropped.

## The client

`createStormwatch(opts: StormwatchOptions): Stormwatch`. Options: `hubUrl`, `gameId`, and
optionally `identity` (default `loadPlayerIdentity` on the same storage and namespace, so it is the
events client's player), `storage` or `host` (default `defaultHost().storage`), `namespace`
(`thunderclap`), `fetch`, `page` (a `StormwatchPage`: `location` and `history`, default `window`)
and `clock`.

| Member | What it does |
| --- | --- |
| `transport` | `stormwatchTransport` for this hub and fetch |
| `signInUrl(returnTo?)` | `<hub>/v1/link/discord/start?game_id&player_id&player_key&return_to`; `returnTo` defaults to this page without its hash and must be an origin in the game's hub manifest |
| `startDiscordSignIn(returnTo?)` | navigates to `signInUrl` (in a cross-origin frame, open the URL top-level yourself) |
| `completeSignIn()` | reads `#sw_session` or `#sw_error`, stores the session, removes them with `history.replaceState`; returns a `SignInResult`: `signed-in`, `error` or `none`. A session for another `player_id` than this device's (a crafted link) is refused as `error: "wrong_player"` and not stored |
| `getSession()` | the stored `StormwatchSession` (`token`, `accountId`, `playerId`, `gameId`, `expiresAt`), or null when absent or expired |
| `signOut()` | forgets the session on this device (the hub link stays) |
| `unlink()` | `POST /v1/unlink` with `Authorization: Bearer`, then forgets the session (also on a 401, before rethrowing) |
| `me()` | `GET /v1/me` as a `StormwatchMe` (`account`, `member`, `wardrobe`, `xp?`, `level?`, `game_xp?`); null when signed out; a 401 forgets the session and answers null |
| `pending()` | `GET /v1/players/{player_id}/pending` with `X-Player-Key`: the unclaimed `Grant`s ("sign in to claim") |
| `linkWithCode(code, redirectUri?)` | `POST /v1/link/discord/code` for a flow that already holds a Discord code (a future Activity); stores the session and returns it with the `StormwatchAccount` |

The calls other than the transport throw `StormwatchError` (`status`, `code`) when the hub refuses;
`status` 0 with `code` `unreachable` means no answer. `discordSignInUrl(opts: DiscordSignInOptions)`
and `startDiscordSignIn(opts, page?)` are the same sign-in without a client.
`readSessionToken(token)` reads a token's claims (`{ acc, pid, gid, exp }`); it does not check the
signature, which is the hub's job.

The session is stored at `<namespace>:stormwatch:session`. With no storage it lasts for the page.

## Secrets

`player_key` goes only to the hub's link and pending endpoints, never in an event. The session
token goes only in `Authorization`. Neither is logged. A game should call `completeSignIn()` early,
before analytics or error reporting read `location.href`, so the token leaves the address bar
first.
