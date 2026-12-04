# Discord Activities: can a ThunderClap game run as one?

Design spike, 2026-12-02 (branch `docs/discord-activities`). No code, and no Discord application settings were changed. It follows E-043 ("Activities are deferred, not blocked") and E-044 (browser sign-in), and it checks Stormwatch's `docs/game-events.md` `/v1/link/discord/code` route against what an Activity really sends. The user ranks this work last, so it is a plan to pick up later, not a request for work now.

## Verdict

**Feasible, with one hard unknown and two product gaps.**

1. **WebGPU in the Activity frame is unproven (the hard gate).** No Discord source says yes or no. The evidence suggests desktop (Windows, macOS) and Chromium or Safari 26 browsers will work. iOS and Android depend on the system web view and are uncertain. A one-day probe Activity settles it (Phase 0). The engine is WebGPU-only and has no fallback, so any client that fails the probe gets the engine's "no WebGPU" screen, or we turn that platform off in the portal.
2. **Saves and identity don't survive on mobile.** One team measured that the Discord mobile app discards an Activity's `localStorage` (and its cookies) when the app is quit. 0 of 40 mobile devices came back with their data on a second day. Third-party storage in Safari is partitioned and ephemeral by design. `localStorage` exists and works in a session, but it is not durable everywhere. Last Rune's progress and the Stormwatch `player_id`/`player_key` both live there. This needs a PM/user decision (see "Storage").
3. **The hub needs a few small changes, not a new flow.** `/v1/link/discord/code` already fits the Activity code (no `redirect_uri` is right, and the hub already omits it). The gaps are the Discord app's credentials, the `discordsays.com` origin, and per-IP rate limits behind Discord's proxy (see "Hub changes").

Hosting is not a blocker. The GitHub Pages build can be the Activity's root URL mapping, as is.

## 1. Hosting: frame, URL mappings, proxy, CSP

**How it runs.** An Activity is "a web application hosted in an iframe" on desktop, web and mobile. It talks to the Discord client by `postMessage`, which the Embedded App SDK wraps [D1]. The frame's origin is `https://<client_id>.discordsays.com`. Discord's proxy, on Cloudflare Workers, serves every request [D2]. Discord does not host files: the portal's **URL Mappings** say where each path prefix goes. The app's HTML is the `/` mapping [D3].

**Mapping rules [D3].** The target has no protocol (`example.com`, not `https://example.com`). "Targets must point to a directory" (not a file). Longer prefixes go before shorter ones. `{param}` captures subdomains. Discord's own sample calls its backend at `/.proxy/api/token` for an `/api` mapping [D1]. So mapped backends are reached under `/.proxy/<prefix>`, while the root app is served at `/`. Phase 0 confirms the exact form.

**CSP, measured.** The proxy sets the CSP. On 2026-12-02 a third-party Activity origin (`1011683823555199066.discordsays.com`) returned:

```
default-src 'self'; script-src 'self' 'unsafe-eval' 'nonce-…' blob:; style-src 'self' 'unsafe-inline' blob:;
img-src 'self' blob: data: https://cdn.discordapp.com …; font-src 'self' data:;
connect-src https://<id>.discordsays.com/ wss://<id>.discordsays.com/ https://discord.com … data: blob:;
worker-src https://<id>.discordsays.com/ … blob:;
```

What this means for us:
- **No inline `<script>`.** Last Rune's built `index.html` has one external module script and an inline `<style>`, both of which are allowed. `'unsafe-eval'` would also allow WebAssembly if a game used it.
- **`connect-src` is the app's own proxy origin plus a few Discord hosts.** Any call to the Stormwatch hub must go through a mapping: `fetch('/.proxy/stormwatch/v1/events')`, not `https://<deployment>.convex.site`. A direct call fails with `blocked:csp` [D2].
- The documented CSP exceptions are only Discord's API and CDN paths [D3].
- WebSockets work through the proxy. WebTransport and WebRTC do not [D2].
- Cookies must be `SameSite=None; Partitioned` on the app's `discordsays.com` domain [D2]. Nothing here needs cookies.

**Can it load the GitHub Pages build?** Yes. Map `/` to `mandalorian007.github.io/last-rune` (a directory, so it fits the rule). The Vite build uses `base: './'`, so every asset URL is relative and resolves under the proxy. Two cautions:
- "Discord caches aggressively" [D5]. Vite already hashes asset names. GitHub Pages serves `index.html` with a 10-minute cache, so a deploy can take a few minutes to show.
- One build serves both. The game detects the Activity at run time and lazy-loads the SDK, so the Pages build pays nothing for it (the same pattern as `bootHost()` for Electron).

No separate host is needed. If Pages caching becomes a problem, Cloudflare Pages or any static host is a drop-in change to the `/` mapping.

## 2. WebGPU in the Activity frame (the hard gate)

No Discord document, SDK issue or forum post we found says whether `navigator.gpu` works in an Activity. The closest public data point is an engine (anomalyco/rune) that targets Activities with WebGPU and a WebGL2 fallback. It notes that some environments expose `navigator.gpu` but give no adapter [W1]. That source is indirect.

| Client | What renders the Activity | Evidence | Expectation |
|---|---|---|---|
| Desktop, Windows/macOS | Discord's Electron, moved to **Electron 42** in Aug 2026 [W2] | Chromium enables WebGPU by default on Windows, macOS and ChromeOS since 113 [W3]. Electron inherits Chromium. | **Likely yes.** It fails if the player turned hardware acceleration off. The SDK's `encourageHardwareAcceleration()` (web/desktop only) asks them to turn it on [D4]. |
| Desktop, Linux | Electron | Chromium's ship intent: Linux is the one Blink platform without WebGPU on by default [W4]. | **Likely no** on most Linux setups. |
| Discord in a browser | The player's browser | Chrome/Edge 113+, Safari 26, Firefox on Windows | Same as the engine's browser support today. |
| iOS app | WKWebView | WebGPU is on by default in iOS 26 Safari [W5]. Apple engineers said WKWebView gets it once it is on by default, but that was said during the beta, and no release note confirms it [W6]. One engine dev called Safari 26.2 WebGPU unusable for their engine [W5]. | **Unknown.** Assume no until probed. iOS < 26: no. |
| Android app | Android System WebView | WebGPU shipped in Chrome 121 for Android 12+ on Adreno/Mali GPUs. The intent does not exclude WebView, but does not confirm it either [W4]. | **Unknown.** Assume no until probed. |

There is also a structural risk. Discord has said the desktop client will be rebuilt without Electron (no date given) [W7]. If the new shell uses a system web view (WebView2 or WKWebView), desktop support changes too, so the probe should be re-run when it ships.

**Phase 0 probe (settles this).** A throwaway Activity whose page reports:
- `!!navigator.gpu`
- whether `requestAdapter()` and `requestDevice()` succeed, and the adapter's `info`
- the engine's `initGpu` result (`GpuFailureReason`)
- `localStorage` round-trip results, and whether values survive a relaunch and a full app restart
- whether `document.featurePolicy`/`permissionsPolicy` allows WebGPU (if the browser exposes it)

The probe page is `harness/discord-probe/` (in no package), and the user's steps are in [discord-probe-runbook.md](discord-probe-runbook.md). Run it once per client: Windows, macOS, Linux, browser, iOS, Android. The user or PM creates the probe application in the portal; this spike changed no settings. Then turn on only the platforms that pass, using Activities → Settings → Supported Platforms [D6].

## 3. Auth: SDK `authorize` → code → hub

**The Activity flow [D1][D4].** After `ready()`, the game calls:

```ts
sdk.commands.authorize({ client_id, response_type: 'code', scope: ['identify'], prompt: 'none', state })
```

The call returns `{ code }`. The game posts `code` to its server, and the server exchanges it with `client_id`, `client_secret`, `grant_type=authorization_code` and the `code`. **Discord's sample sends no `redirect_uri`** [D7]. The portal still needs a placeholder redirect (`https://127.0.0.1`) under OAuth2 → Redirects, or `authorize` fails [D7]. `AuthorizeRequest` also accepts PKCE (`code_challenge`, `code_challenge_method: 'S256'`) [D4]. `authenticate({ access_token })` is only needed for SDK commands that require scopes. Stormwatch needs only the Discord user, so the game can skip it and never hold an access token.

**Fit with `/v1/link/discord/code`.** The route takes `{ game_id, player_id, player_key, code, redirect_uri? }`. With `redirect_uri` omitted, `exchangeCode` sends none, which is what an Activity code needs (the comment in `convex/lib/discord.ts` already says "omit it for flows that use none (Activities)"). `@thunderclap-engine/engine/stormwatch` `linkWithCode(code)` already calls it. **The shape fits.** Three things do not fit yet:

1. **Client credentials.** A code is bound to the application that asked for it. The hub exchanges with its own `DISCORD_CLIENT_ID`/`SECRET`, which belong to the Stormwatch application. An application has one Activity. A Last Rune Activity therefore either lives on the Stormwatch application, which puts a "Launch" entry-point command and the Activity branding on the bot, or on its own application, in which case the hub needs that application's secret. Recommendation: **its own application**, with hub credentials per game (below).
2. **Origin.** Requests from the frame carry `Origin: https://<client_id>.discordsays.com`. Behind the proxy they are same-origin, but the hub's `api()` wrapper still refuses an unknown `Origin` with `origin_not_allowed`. That origin must be allowed for CORS only, never as a `return_to`.
3. **L-10's rules change shape.** The code arrives over the SDK's `postMessage`, not in a URL, so "strip it from the URL" and the Referer rules do not apply. `AuthorizeResponse` is only `{ code }` and returns no `state` [D4], so the "check `state`" rule cannot be followed either. The protection is that only the Discord client can post to the frame. Keep "redeem immediately, never log or store". Optional hardening: send a PKCE `code_challenge` and pass `code_verifier` through the hub.

**Silent sign-in.** After the first consent, `prompt: 'none'` returns a code with no modal. Signing in can therefore happen on every launch, which also answers the storage problem for identity (below).

## 4. Storage

- **It exists.** The frame is a normal origin, and the CSP does not touch storage. `Host.storage.open()` returns `localStorage`.
- **It is partitioned.** The frame is third-party inside `discord.com` (web) or the client shell. Chromium keys its storage to the top-level site, so it is separate from Last Rune's Pages saves. Progress made on the web does not carry into Discord.
- **It is not durable on mobile.** Production data from another Activity showed that the Discord mobile app drops `localStorage` and cookies when the app is quit (closing only the Activity keeps them). 0 of 40 mobile devices came back with their data on a second day [W8]. In Safari (Discord in a browser on a Mac or iPhone), partitioned third-party `localStorage` is "partitioned … and also made ephemeral", deleted when the browser quits [W9]. Desktop Electron and Chromium browsers appear to persist, but Phase 0 must confirm it.

**Consequences.**
- *Stormwatch identity:* a fresh `player_id`/`player_key` on each cold launch. That is harmless if the Activity signs in silently at every launch: each new `player_id` links to the same Discord account (many-to-one is allowed), and grants follow the account. Unsent events in the outbox are lost on quit, so the host should flush on `background`.
- *Game progress:* Last Rune's save would reset on every mobile cold launch. The fixes all need a decision:
  - **(a) Ship desktop/web only**, with mobile off in the portal. No new storage. Recommended first.
  - **(b) A hub-side save slot keyed by the Discord account** (`GET/PUT /v1/save`, session auth, size cap). This changes "storage is `localStorage` only" and adds the first server-held game state, so it needs a DECISIONS entry from the PM and user.
  - **(c) Accept the reset** and tell the player. A clean UI can't hide a lost save, so this conflicts with D-027.

## 5. `@thunderclap-engine/host-discord-activity` (sketch)

A sixth npm package, in the same mould as `host-pwa`: it wraps `createWebHost()` and adds a facet. It has one runtime dependency, `@discord/embedded-app-sdk` (MIT, 2.5.0 at the time of writing; its deps are zod, uuid, eventemitter3 and a few small libs), and the engine as a peer. It stays a dynamic import, so web builds don't load it.

```ts
/** True inside a Discord Activity frame: a *.discordsays.com origin with the launch's frame_id query. */
export function inDiscordActivity(win?: Window): boolean;

export interface DiscordActivityHostOptions {
  clientId: string;               // the Activity application's id (public)
  /** Mapping prefix for the Stormwatch hub, e.g. '/.proxy/stormwatch'. Given to createStormwatch as hubUrl. */
  hubPrefix?: string;
}

export interface DiscordActivity {
  readonly sdk: DiscordSDK;       // escape hatch for game-specific commands
  readonly instanceId: string;    // sdk.instanceId: shared by everyone in this Activity session
  readonly platform: 'desktop' | 'mobile';
  /** authorize({ prompt: 'none', scope: ['identify'] }) → code; a modal only on first consent. */
  authorizeCode(): Promise<string>;
  /** encourageHardwareAcceleration() on desktop/web; 'unavailable' on mobile. Call after a no-adapter failure. */
  askForHardwareAcceleration(): Promise<'enabled' | 'declined' | 'unavailable'>;
  /** Layout (focused / PIP / grid) and orientation, from ACTIVITY_LAYOUT_MODE_UPDATE / ORIENTATION_UPDATE. */
  readonly layout: 'focused' | 'pip' | 'grid';
  onLayout(fn: (l: 'focused' | 'pip' | 'grid') => void): () => void;
  /** sdk.close(CLOSE_NORMAL) */
  close(): void;
}

/** Waits for sdk.ready() (rejects after a timeout outside Discord), then returns the host. */
export function createDiscordActivityHost(o: DiscordActivityHostOptions): Promise<Host & { discord: DiscordActivity }>;
```

What each `Host` member does:

| `Host` member | Activity behaviour |
|---|---|
| `kind` | **Proposed `'discord-activity'`** (an engine type change, so it needs a DECISIONS entry). `@thunderclap-engine/engine/stormwatch`'s `signInMethod()` reads `kind`, and an Activity needs a third method, `'activity'`, not `redirect` or `browser`. The alternative is `kind: 'web'` plus the facet, as `host-pwa` does, with `signInMethod` checking `host.discord`. That keeps the engine type unchanged but makes the stormwatch package know about the facet. |
| `embed` | `cross-origin-frame` (from the web host). |
| `openExternal(url, {activation})` | `sdk.commands.openExternalLink({ url })` [D4]. Discord shows its own "leaving Discord" confirm. The call is async (`opened: boolean \| null`), but the `Host` signature is sync, so it returns `'opened'` once `safeExternalUrl` passes and logs a later `opened:false`. A plain `window.open` would be blocked by the frame. |
| `copyText` / `clipboardWriteAllowed` | The web host's. Clipboard access in the frame needs a Phase 0 check, and `manual` is the fallback as on itch. |
| `fullscreen` | `available()` is false: the Discord client owns the frame's size, and PIP/grid layouts shrink it. |
| `storage` | `localStorage` with `kind: 'discord-partitioned'`, so games and Stormwatch can tell that it may not persist (see Storage). |
| `lifecycle` | The web host's `visibilitychange`, plus `background` when the layout turns PIP (the game pauses and flushes). The SDK has no explicit "suspend" event. |
| `safeArea` | Reads `--discord-safe-area-inset-*` first, then `env(...)` [D6]. |
| `haptics` | The web host's (`navigator.vibrate`, usually absent). |
| `window` | none. |

**Network prefix.** The game passes `hubUrl: '/.proxy/stormwatch'` to `createStormwatch`. The portal mapping is `/stormwatch` → `<deployment>.convex.site`. E-043 already allows a relative `hubUrl`, and `hubBase()` only trims slashes. **No `patchUrlMappings`:** it monkey-patches global `fetch`, `WebSocket`, XHR and DOM `src` [D2], which is exactly the global side effect an engine package must not have.

**Stormwatch helper (in `@thunderclap-engine/engine/stormwatch`, not the host).**

```ts
signInWithActivity(host.discord)  // authorizeCode() → linkWithCode(code) → session
```

Call it at boot and keep the result in memory. Re-run it whenever a stored session is missing.

**Tests the package can own.**
- Unit tests with a stub SDK covering `ready`, `authorize`, `openExternalLink` and the layout events.
- A Playwright harness page that fakes the Discord parent frame's `postMessage` handshake. The SDK supports a mock mode for local development, which the Chips of Fury team also rebuilt by hand [D5].
- No real-Discord test can run in CI. Phase 0 and Phase 3 are manual on devices, as with the phone checks (D-027).

## 6. Hub changes (Stormwatch)

All of these are small and stay inside `convex/http.ts` and the manifests:

1. **Activity credentials per game.** The manifest gains `activity?: { client_id: string }`. The secret goes in a Convex env var `DISCORD_ACTIVITY_SECRET_<GAME_ID>`, and the client id is public. `/v1/link/discord/code` takes an optional `flow: "activity"`. With it, the hub exchanges using that game's Activity app credentials and refuses a `redirect_uri`. Without it, today's behaviour is unchanged. The Discord user id is global across applications, so accounts, links and grants need no change.
2. **Origin.** For a game with `activity`, add `https://<client_id>.discordsays.com` to the CORS-only list, alongside `NATIVE_ORIGINS`. Never accept it as a `return_to`. Phase 0 must check which `Origin` reaches Convex through the proxy (the browser's, or one the Worker rewrites).
3. **Per-IP rate limits behind the proxy.** The proxy exists "to hide the users' IP addresses" [D3], so Convex sees Discord or Cloudflare egress addresses, and every Activity player may share a few IP buckets. Neither Discord's docs nor public sources say whether the proxy forwards a client IP header (they suggest it does not). For requests from the Activity origin, key per-IP limits on `player_id` and Discord account instead, or raise them. The `player_key` and per-player limits already carry the trust model, and grants are cosmetic.
4. **(Only with storage option b)** `GET/PUT /v1/save` keyed by account, with session auth, a cap of about 64 KiB and last-writer-wins plus a revision number. This is a product decision, not part of the minimum.
5. **Docs.** `docs/game-events.md` should gain an "Activity flow" subsection: no `state` echo, no URL to strip, `flow: "activity"`, the mapping prefix and the CORS-only origin.

## 7. Phased plan

| Phase | What | Who | Exit |
|---|---|---|---|
| **0. Probe** (1 day) | A dedicated test application (not the Stormwatch bot). The `/` mapping points to a static probe page (WebGPU, storage across relaunch and restart, clipboard, `Origin` and IP headers echoed by a tiny mapped endpoint). Run it on Windows, macOS, Linux, browser, iOS and Android. | The PM or user creates the app; one engineer writes the page | A table per client in this doc. **Go/no-go:** desktop Windows/macOS must pass WebGPU. |
| **1. Host package** | `@thunderclap-engine/host-discord-activity` as sketched, plus a DECISIONS entry for the `HostKind`, unit tests and a fake-parent harness. Add `signInWithActivity` to `@thunderclap-engine/engine/stormwatch`. | Engine workstream | `pnpm check` and the harness are green. |
| **2. Hub** | Changes 1–3 and 5 above, behind the manifest's `activity` field (absent means unchanged). | Stormwatch workstream | Hub tests cover `flow: "activity"`, the CORS-only origin and rate-limit keying. |
| **3. Last Rune in Discord** | `bootHost()` adds `inDiscordActivity()` and a dynamic import. The Stormwatch hub URL becomes `/.proxy/stormwatch` in the Activity. A layout check covers PIP and grid at the frame's real sizes (a first-time-player screenshot pass per D-027). Supported platforms are set from the Phase 0 table, mobile off unless storage option (b) is decided. | Game workstream + PM | Playable in a voice channel on desktop. Events and grants arrive. |
| **4. Mobile** (optional) | Only if Phase 0 shows WebGPU on iOS/Android *and* a storage decision is made. | PM decides | — |
| **5. Discovery** | App Directory listing and Discord review, if the user wants public reach. | User | — |

**Decisions this would need (for the PM):** (1) a dedicated Discord application for Last Rune vs. the Stormwatch app; (2) `HostKind` `'discord-activity'` vs. a facet on `'web'`; (3) the storage option for mobile (a/b/c). Recommended: dedicated app, new `HostKind`, option (a).

## PM decisions (2026-12-02)

The PM took all three recommendations and set the order:

1. **A dedicated Discord application for Last Rune's Activity**, not the Stormwatch app, so the hub holds credentials per game.
2. **A new `HostKind` `'discord-activity'`**, not a facet on `'web'`.
3. **Mobile storage: option (a).** The Activity ships on desktop and web only. Mobile waits until a probe proves both WebGPU and saves that persist there.
4. **Phase 0 waits for the user.** The throwaway WebGPU probe Activity starts once the user creates the Discord application. No implementation phase (1 onward) starts before the probe passes.
5. **Activities stay last priority** (Last Rune D-055).

## Sources

Discord docs (fetched 2026-12-02 from `docs.discord.com`; `discord.com/developers/docs/…` now redirects there):
- [D1] How Activities Work: https://docs.discord.com/developers/activities/how-activities-work
- [D2] Networking (proxy, `patchUrlMappings`, cookies, WebSocket only): https://docs.discord.com/developers/activities/development-guides/networking
- [D3] Local development (URL mapping rules, CSP exceptions): https://docs.discord.com/developers/activities/development-guides/local-development
- [D4] Embedded App SDK reference (`authorize`, `openExternalLink`, `encourageHardwareAcceleration`, layout events, close codes): https://docs.discord.com/developers/developer-tools/embedded-app-sdk. SDK source for `patchUrlMappings`: https://github.com/discord/embedded-app-sdk/blob/main/src/utils/patchUrlMappings.ts
- [D6] Mobile (supported platforms, safe-area variables): https://docs.discord.com/developers/activities/development-guides/mobile
- [D7] Building an Activity (token exchange without `redirect_uri`, `https://127.0.0.1` placeholder redirect): https://docs.discord.com/developers/activities/building-an-activity
- CSP measured with `curl -sI https://1011683823555199066.discordsays.com/` on 2026-12-02 (header quoted above).

Other:
- [D5] Chips of Fury, "How We Brought Our Game to Discord" (2026-01-22): CSP, caching and the mock SDK: https://chipsoffury.com/blog/discord-activity/
- [W1] anomalyco/rune issue #116 (WebGPU/WebGL2 fallback in a Discord Activity; adapter-less `navigator.gpu`): https://github.com/anomalyco/rune/issues/116
- [W2] Discord patch notes, 2026-08-04 (desktop on Electron 42): https://discord.com/blog/discord-patch-notes-august-4-2026
- [W3] Chrome, WebGPU troubleshooting (113+ desktop, 121+ Android): https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips
- [W4] blink-dev, Intent to Ship: WebGPU on Android (Android 12+, Adreno/Mali; Linux the only platform not on by default): https://groups.google.com/a/chromium.org/g/blink-dev/c/YFWuDlCKTP4
- [W5] gpuweb Implementation Status (iOS 26 on by default): https://github.com/gpuweb/gpuweb/wiki/Implementation-Status. web.dev, WebGPU in major browsers: https://web.dev/blog/webgpu-supported-major-browsers. WebKit bug 299237 (Safari 26.2 issues): https://bugs.webkit.org/show_bug.cgi?id=299237
- [W6] Apple Developer Forums, WebGPU in WKWebView: https://developer.apple.com/forums/thread/770862 and https://developer.apple.com/forums/thread/781602
- [W7] Windows Central, "Discord is ditching Electron": https://www.windowscentral.com/microsoft/microsoft-teams/discord-is-ditching-electron-and-the-result-is-a-faster-app-that-uses-less-ram
- [W8] JacobPoteet/LunchSpecial PR #261 (mobile app drops Activity `localStorage` on quit; 0/40 devices returned) and issue #251: https://github.com/JacobPoteet/LunchSpecial/pull/261, https://github.com/JacobPoteet/LunchSpecial/issues/251
- [W9] WebKit, Tracking Prevention (third-party storage partitioned and ephemeral): https://webkit.org/tracking-prevention/

Local: engine `docs/DECISIONS.md` E-043, E-044; `src/host/types.ts`; `packages/host-pwa/src/host.ts`; `src/stormwatch/client.ts`. Stormwatch `docs/game-events.md`, `convex/http.ts` (`/v1/link/discord/code`, `api()`, `ipKey`), `convex/lib/discord.ts` (`exchangeCode`), `src/features/games/lastrune.ts` (origins). Last Rune `games/last-rune/boot-host.ts`, `vite.config.ts` (`base: './'`), `dist/index.html`.
