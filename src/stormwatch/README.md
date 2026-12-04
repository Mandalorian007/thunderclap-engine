# stormwatch

`@thunderclap-engine/engine/stormwatch`: the client for a Stormwatch hub. It is the HTTP transport
that delivers [`@thunderclap-engine/engine/events`](../events/README.md) batches to
`POST /v1/events`, and the Discord sign-in, session and reads around it. The engine core opens no
connection (VISION rule 4); this entry is where the `fetch` lives, no other entry imports it, and it
calls nothing until the game creates it and calls a method. The hub URL is always the game's (no URL
is built in). No runtime dependencies.

## Install

It ships inside the engine since 2.2.0 (E-046); there is nothing extra to add:

```sh
pnpm add @thunderclap-engine/engine
```

Before 2.2.0 it was planned as a separate package, `@thunderclap-engine/stormwatch`, which was never
published. The names are unchanged; only the import path moved.

## Quick use

<!-- snippet:check -->
```ts
import { createEvents } from '@thunderclap-engine/engine/events';
import { createStormwatch, type Grant } from '@thunderclap-engine/engine/stormwatch';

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

On the desktop shell, a Capacitor app or an installed PWA the redirect can't come back, so ask
`signInMethod()` (a `SignInMethod`: `'redirect'`, `'browser'` or `'activity'`) first and use the
browser sign-in there, or the Activity sign-in inside a Discord Activity (see below).

## Layout

| Path | What it is |
| --- | --- |
| `src/stormwatch/index.ts` | Exports |
| `src/stormwatch/transport.ts` | `stormwatchTransport({ hubUrl, fetch?, playerKey? })` (`StormwatchTransportOptions`): the `EventsTransport` |
| `src/stormwatch/client.ts` | `createStormwatch(opts)`, `discordSignInUrl`, `startDiscordSignIn`, `readSessionToken` |
| `src/stormwatch/http.ts` | `StormwatchError`, `FetchLike`, the hub URL and error-body helpers |
| `src/stormwatch/types.ts` | The hub's wire types: `Grant`, `StormwatchMe`, `StormwatchAccount`, `StormwatchSession` |

## The transport

`stormwatchTransport({ hubUrl, fetch?, playerKey? })` returns an `EventsTransport<Grant>` that posts
`{ events }` to `<hubUrl>/v1/events` with the device's `playerKey` in `X-Player-Key`. The hub
requires the key: it registers it the first time it sees the player and refuses a batch whose key
doesn't match (403 `bad_player_key`, dead-lettered). Pass `identity.playerKey` from the events
client's identity; `createStormwatch` does this for you.

| Answer | What the events client sees |
| --- | --- |
| 2xx with `results` | the per-event results and `grants` (accepted and duplicate leave the outbox; rejected is dead-lettered) |
| 2xx without `results` | `EventsTransportError`, retryable |
| 429, 5xx | `EventsTransportError`, retryable, `retryAfterMs` from `Retry-After` |
| any other status | `EventsTransportError`, not retryable, `code` the hub's `error` (or `http_<status>`): the batch is dead-lettered |
| no answer (offline, CORS) | the `fetch` error as-is: retried with backoff |

`hubUrl` must be `https://`, or relative (a proxy path such as `/.proxy/stormwatch` inside a
Discord Activity); any other absolute URL, and a scheme-relative `//host`, throws. A trailing slash
is dropped. `allowLoopbackHttp: true` also accepts `http://` to `127.0.0.1`, `localhost` or
`[::1]`, for tests and local development only.

## The client

`createStormwatch(opts: StormwatchOptions): Stormwatch`. Options: `hubUrl`, `gameId`, and
optionally `identity` (default `loadPlayerIdentity` on the same storage and namespace, so it is the
events client's player), `storage` or `host` (default `defaultHost().storage`), `namespace`
(`thunderclap`), `fetch`, `page` (a `StormwatchPage`: `location` and `history`, and optionally
`document`, a `SignInDocument` (for `startDiscordSignIn`), `matchMedia` and `navigator`; default `window`), `clock`, `pollMs` (browser sign-in, default
2000) and `allowLoopbackHttp` (default false; tests and local development only: accept `http://`
to this machine for the hub URL and the browser sign-in's `url`, which otherwise must be
`https://`). `host` also lends the browser sign-in its `openExternal`, `closeExternal`,
`lifecycle` and `kind`.

| Member | What it does |
| --- | --- |
| `transport` | `stormwatchTransport` for this hub and fetch, sending `identity.playerKey` |
| `startDiscordSignIn(returnTo?)` | submits a hidden top-level form `POST <hub>/v1/link/discord/start` (`application/x-www-form-urlencoded`: `game_id`, `player_id`, `player_key`, `return_to`), which leaves the page. The browser sends the page's Origin, which the hub checks against the game's manifest, and the player key stays out of the URL. `returnTo` defaults to this page without its hash and must be an origin in the game's hub manifest. Needs `page.document` |
| `signInUrl(returnTo?)` | **Deprecated.** The legacy GET `<hub>/v1/link/discord/start?game_id&player_id&player_key&return_to`: it puts the player key in the URL (and so in logs), and the hub accepts it only with the game's Referer. Use `startDiscordSignIn` |
| `completeSignIn()` | reads `#sw_session` or `#sw_error`, stores the session, removes them with `history.replaceState`; returns a `SignInResult`: `signed-in`, `error` or `none`. A session for another `player_id` than this device's (a crafted link) is refused as `error: "wrong_player"` and not stored |
| `getSession()` | the stored `StormwatchSession` (`token`, `accountId`, `playerId`, `gameId`, `expiresAt`), or null when absent or expired |
| `signOut()` | forgets the session on this device (the hub link stays) |
| `unlink()` | `POST /v1/unlink` with `Authorization: Bearer`, then forgets the session (also on a 401, before rethrowing) |
| `me()` | `GET /v1/me` as a `StormwatchMe` (`account`, `member`, `wardrobe`, `xp?`, `level?`, `game_xp?`); null when signed out; a 401 forgets the session and answers null |
| `pending()` | `GET /v1/players/{player_id}/pending` with `X-Player-Key`: the unclaimed `Grant`s ("sign in to claim") |
| `linkWithCode(code, opts?)` | `POST /v1/link/discord/code` for a flow that already holds a Discord code; stores the session and returns it with the `StormwatchAccount`. `opts` is the `redirect_uri` (a string) or `LinkWithCodeOptions` (`redirectUri`, `flow: 'activity'`, `codeVerifier`). A session for another player is refused (`wrong_player`) |
| `signInWithActivity(activity, opts?)` | the Discord Activity sign-in (below): `activity.authorizeCode()` (an `ActivityAuthorizer`), then `linkWithCode(code, { flow: 'activity' })` |
| `signInMethod()` | `'activity'` inside a Discord Activity (host `kind` `discord-activity`); `'browser'` on the Electron shell or Capacitor (host `kind`), a page that is not http(s), or an installed PWA (display-mode standalone, iOS `navigator.standalone`); `'redirect'` otherwise |
| `beginBrowserSignIn()` | `POST /v1/link/discord/begin`; returns a `BrowserSignIn` without opening anything (below) |
| `resumeBrowserSignIn()` | the browser sign-in this device began and has not finished, or null; call at boot and `wait()` |

The calls other than the transport throw `StormwatchError` (`status`, `code`) when the hub refuses;
`status` 0 with `code` `unreachable` means no answer. `startDiscordSignIn(opts: DiscordSignInOptions,
page?: { document })` is the same sign-in without a client; `discordSignInUrl(opts)` (deprecated,
the legacy GET URL) goes with `signInUrl`.
`readSessionToken(token)` reads a token's claims (`{ acc, pid, gid, exp }`); it does not check the
signature, which is the hub's job.

The session is stored at `<namespace>:stormwatch:session`. With no storage it lasts for the page.

### Activity sign-in (a Discord Activity)

Inside a Discord Activity there is no redirect and no browser: Discord's own `authorize` command
asks for consent in a modal and hands the page an OAuth code, which the hub exchanges with the
game's Activity app credentials. `signInWithActivity(activity, opts?: ActivitySignInOptions)` does
both steps; `activity` is anything with `authorizeCode(opts?)`, such as `host.discord` from
[`@thunderclap-engine/engine/discord-activity`](../discord-activity/README.md).

The request is `POST <hub>/v1/link/discord/code` with
`{ game_id, player_id, player_key, code, flow: "activity" }`, plus `code_verifier` with `pkce`.
There is never a `redirect_uri` (`linkWithCode` throws `bad_request` for one with `flow:
'activity'`), no `state`, and nothing to strip from the URL. Options:

| Option | What it does |
| --- | --- |
| `silent` | `prompt: 'none'`: no consent modal, so Discord answers only when the player authorized the app before. For a re-link at boot, and only after the player once linked by a tap. Default false |
| `pkce` | sends a PKCE S256 `code_challenge` to `authorize` and its `code_verifier` (43 base64url characters) to the hub. Default false |

It never rejects. It answers `signed-in` with the stored session, or `error` with:
`access_denied` (Discord said no: the player declined, or a `silent` sign-in found no earlier
consent; the hub was not called), or the hub's code: `discord_denied` (Discord refused the code),
`hub_misconfigured` (the hub has no Activity credentials for this game), `bad_player_key`,
`already_linked`, `rate_limited`, `unknown_game`, `bad_request`, `wrong_player`, `bad_reply`, or
`unreachable` (no answer).

### Browser sign-in (desktop, store apps, installed PWAs)

The redirect needs the game's page to be an `https` origin in its hub manifest and to be where the
browser comes back. That is not true in the Electron shell (`app://bundle`), a Capacitor app, or an
installed PWA (the redirect would finish in a browser tab, which on iOS does not even share storage
with the app). There the game opens Discord in the system browser and asks the hub for the outcome:

<!-- snippet:check -->
```ts
import { createStormwatch } from '@thunderclap-engine/engine/stormwatch';

const sw = createStormwatch({ hubUrl: 'https://hub.example', gameId: 'mygame' });

// At boot: pick up a sign-in the OS interrupted (the app was stopped while the browser was up).
sw.resumeBrowserSignIn()?.wait().then((r) => console.log('sign-in:', r.status));

async function onSignInButton(): Promise<void> {
  if (sw.signInMethod() === 'redirect') return sw.startDiscordSignIn();
  const signIn = await sw.beginBrowserSignIn(); // throws StormwatchError if the hub refuses
  // A web page (installed PWA) may block an open that is not inside the tap; show the link then.
  if (signIn.open('pointer') === 'blocked') console.log('Open this link to sign in:', signIn.url);
  const r = await signIn.wait();
  if (r.status === 'signed-in') console.log('signed in as', r.session.accountId);
  else if (r.status === 'error' && r.error !== 'access_denied') console.warn(r.error);
}
void onSignInButton;
```

`BrowserSignIn` has `url` (the hub's `go` page, which sends the browser on to Discord; no player
key, claim or token in it),
`expiresAt`, `closesBrowser` (below), `open(activation)` (the host's `openExternal`, then starts waiting), `wait()` (one
promise for the outcome: `signed-in` with the stored session, or `error` with the hub's code such
as `access_denied` when the player cancelled, `state_expired`, `bad_state` (finished in another
browser), `already_linked`, `bad_player_key`, plus `wrong_player`, `cancelled` and `expired`), `check()` (ask now) and `cancel()`. While waiting, the client asks
`POST /v1/link/claim` every `pollMs` and again when the host's lifecycle turns `active` (the player
came back from the browser), backing off up to 30 s on 429, 5xx or no answer. The hub keeps a begun
sign-in 10 minutes. After a successful claim the client calls the host's `closeExternal()` when it
has one, which closes Capacitor's in-app Browser sheet on iOS.

Everywhere else the browser stays open on the hub's "You're signed in" page, which tells the
player to go back to the game: the system browser on the desktop shell and installed PWAs, and
on Android the Chrome Custom Tab that `@capacitor/browser` opens there, which no app can close
(host-capacitor has no `closeExternal` on Android). `closesBrowser` is `true` only when the client
will close it. When it is `false`, say so before opening, in the panel the game shows while it
waits:

<!-- snippet:check -->
```ts
import type { BrowserSignIn } from '@thunderclap-engine/engine/stormwatch';

function waitingCopy(signIn: BrowserSignIn): string {
  return signIn.closesBrowser
    ? 'Sign in with Discord. You will come back here when it is done.'
    : "Sign in with Discord. When it says you're signed in, close the browser to come back.";
}
void waitingCopy;
```

Tested end to end twice: `src/signin.e2e.test.ts` runs the flow over a real socket against an
in-process `node:http` hub (with `allowLoopbackHttp`), and host-electron's `e2e/hub.spec.ts` runs it
in the built Electron shell against a local HTTPS stub hub, from `app://bundle`.

How it is safe: the hub returns a random claim secret only to the app (in the begin reply) and
stores only its hash; the browser carries the hub's OAuth `state`, which is useless without the
secret and the player key. The `go` page works once and binds the sign-in to the browser that opens
it (a cookie, as the web flow's `start` sets), so a Discord link someone else opened can't finish it.
The claim works once and is bound to the player id; a wrong player key does not use it up, and a
session for another player is refused (`wrong_player`). The pending sign-in is stored at `<namespace>:stormwatch:browser-signin` until
it finishes.

Each build's page origin must be allowed by the hub for CORS (`app://bundle`, `capacitor://localhost`
and `https://localhost` are, for every game), and the Electron shell must be told it may reach the
hub: `thunderclap.desktop.connect` in the game's package.json (host-electron README).

## Secrets

`player_key` goes only to the hub's link, claim and pending endpoints, never in an event or a
browser URL other than the web redirect's own start link. The browser sign-in's claim secret goes
only to `POST /v1/link/claim`. The session
token goes only in `Authorization`. Neither is logged. A game should call `completeSignIn()` early,
before analytics or error reporting read `location.href`, so the token leaves the address bar
first.
