# discord-activity

`@thunderclap-engine/engine/discord-activity` (E-047): the host for a game that runs as a
[Discord Activity](https://discord.com/developers/docs/activities/overview), the same web build
loaded in a frame inside Discord. The game makes the Embedded App SDK instance and hands it in; the
engine has **no runtime dependency** on `@discord/embedded-app-sdk` and only calls the members
`DiscordActivitySdk` names. A leaf entry: nothing else in the engine imports it, so a game that
never imports it ships none of it.

The game adds the SDK itself:

```sh
pnpm add @discord/embedded-app-sdk
```

## Quick use

<!-- snippet:check -->
```ts
import { DiscordSDK } from '@discord/embedded-app-sdk';
import {
  createDiscordActivityHost,
  inDiscordActivity,
} from '@thunderclap-engine/engine/discord-activity';
import { createEvents } from '@thunderclap-engine/engine/events';
import { setDefaultHost } from '@thunderclap-engine/engine/host';
import { createStormwatch, type Grant } from '@thunderclap-engine/engine/stormwatch';

if (inDiscordActivity()) {
  // The Activity application's id (public). Load the SDK only here: web builds never need it.
  const host = await createDiscordActivityHost({ sdk: new DiscordSDK('1234567890') });
  setDefaultHost(host);

  // The hub through the Activity's URL mapping (`/stormwatch` -> the hub), by relative URL.
  const sw = createStormwatch({ hubUrl: '/.proxy/stormwatch', gameId: 'mygame', host });
  const events = createEvents<{ 'mygame.opened': undefined }, Grant>({
    gameId: 'mygame',
    identity: sw.identity,
    transport: sw.transport,
    host, // flushes the outbox when the Activity goes to picture-in-picture or is hidden
  });
  events.emit('mygame.opened');

  // From the player's tap on "Link Discord" (sw.signInMethod() is 'activity' here):
  const r = await sw.signInWithActivity(host.discord);
  if (r.status === 'error') console.warn('link failed:', r.error);
}
```

## Layout

| Path | What it is |
| --- | --- |
| `src/discord-activity/index.ts` | Exports |
| `src/discord-activity/host.ts` | `createDiscordActivityHost`, `inDiscordActivity` and the types |

## `inDiscordActivity(win?)`

True inside an Activity frame: a `*.discordsays.com` host name with the launch's `frame_id`
query. Synchronous and cheap, so a game can choose its host, and whether to load the SDK at all, at
boot.

## `createDiscordActivityHost(opts)`

`createDiscordActivityHost(opts: DiscordActivityHostOptions): Promise<DiscordActivityHost>`. Options:
`sdk` (the game's `DiscordSDK`, typed structurally as `DiscordActivitySdk`), `win` (default
`window`), `readyTimeoutMs` (default 10000: outside Discord the handshake never answers, so the
promise rejects) and `onOpenFailed(url, reason)` (default `console.warn`). It waits for
`sdk.ready()`, subscribes to `ACTIVITY_LAYOUT_MODE_UPDATE`, and returns a `Host` with
`kind: 'discord-activity'` (E-048):

| `Host` member | In an Activity |
| --- | --- |
| `embed`, `requestFrame`, `copyText`, `clipboardWriteAllowed`, `haptics` | the web host's |
| `openExternal(url, opts)` | `sdk.commands.openExternalLink({ url })` (Discord shows its own "leaving Discord" confirm). The SDK call is async and the `Host` call is not, so it answers `opened` once the URL passes `safeExternalUrl` (`invalid` otherwise) and reports a later refusal to `onOpenFailed` |
| `fullscreen` | `available()` is false: Discord owns the frame's size |
| `storage` | `localStorage` with `kind: 'discord-partitioned'`: the Activity's own origin, which a client may clear |
| `lifecycle` | the page's (`visibilitychange`, `pagehide`), plus `background` while the layout is `pip`, so `createGame` pauses and flushes the save and `createEvents({ host })` flushes the outbox |
| `safeArea` | reads `--discord-safe-area-inset-*` before `env(safe-area-inset-*)` |
| `window` | none |

`host.discord` is the `DiscordActivity` facet:

| Member | What it does |
| --- | --- |
| `sdk` | the SDK instance, for game-specific commands |
| `clientId`, `instanceId`, `platform` | from the SDK; `instanceId` is shared by everyone in this Activity session; `platform` is `desktop` or `mobile` |
| `layout`, `onLayout(fn)` | a `DiscordLayout`: `focused`, `pip` or `grid` (a getter, `focused` until Discord says otherwise); `onLayout` returns unsubscribe |
| `authorizeCode(opts?)` | `sdk.commands.authorize` for this app (`DiscordAuthorizeOptions`: `scope`, default `['identify']`; `prompt: 'none'`; `codeChallenge` for PKCE S256; `state`), resolving to the OAuth code. Rejects with Discord's answer when the player declines |
| `askForHardwareAcceleration()` | Discord's "turn on hardware acceleration" prompt, for a game that found no WebGPU adapter: a `HardwareAccelerationAnswer`, `enabled`, `declined` or `unavailable` (mobile, or Discord refused) |
| `close(message?)` | ends the Activity for this player (`sdk.close(1000, message)`) |
| `dispose()` | stops following the layout |

## Signing in

`signInMethod()` in `@thunderclap-engine/engine/stormwatch` answers `'activity'` for this host,
and `sw.signInWithActivity(host.discord, { silent?, pkce? })` runs `authorizeCode`, then
`linkWithCode(code, { flow: 'activity' })`. It never rejects: `signed-in`, or `error` with
`access_denied` (Discord said no) or the hub's code. The first link is the player's tap (sign-in is
never automatic); after that a game may re-link silently at boot with `silent: true`
(`prompt: 'none'`, no modal) when it kept a "linked before" flag.

## What it does not do

No `patchUrlMappings`: that SDK helper rewrites the global `fetch`, `WebSocket` and DOM `src`. A
game reaches its mapped prefixes by relative URL (`/.proxy/<prefix>`). No mock of Discord: the
harness page `harness/discord-activity.html` fakes the parent frame for the e2e spec.
