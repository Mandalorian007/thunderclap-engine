# Discord Activities Phase 0 probe: runbook

This is the user's checklist for Phase 0 of [discord-activities.md](discord-activities.md). The probe is a throwaway page in `harness/discord-probe/`. It is not in any npm package (`pnpm check:pack` proves it), and it is never deployed automatically. You create the Discord application, host the built page, open it on each Discord client, and paste the results back to the PM.

What it reports on each client:

- **WebGPU**: `navigator.gpu`, `requestAdapter()` and the adapter's info, `requestDevice()`, a tiny render read back from the GPU (an orange triangle on blue), and the engine's own `initGpu()` result.
- **Storage**: a `localStorage` write and read, and whether the timestamp from an earlier run is still there, with how long ago that run was.
- **Discord SDK**: whether `ready()` resolves, the platform the SDK reports (`desktop` or `mobile`), the SDK and mobile app versions, and whether `authorize()` returns a code. The probe does no token exchange. It shows only that a code arrived and how long it is, and it never displays, stores or sends the code.
- **Environment**: the user agent, origin, frame facts, viewport, and the `platform` query parameter Discord passes.

The big banner at the top reads **PASS** when WebGPU, storage and the SDK all work, or **FAIL: …** with the parts that failed.

## 1. Create the Discord application (portal, about 5 minutes)

Use a new application made only for this probe, not the Stormwatch bot (PM decision 1 in discord-activities.md).

1. Open https://discord.com/developers/applications and click **New Application**. Name it something like `ThunderClap Probe`, accept the terms, and click **Create**.
2. **General Information**: copy the **Application ID**. This is the client ID.
3. **OAuth2 → Redirects**: add `https://127.0.0.1` and click **Save Changes**. The probe never uses this address, but `authorize()` fails without some redirect on file.
4. **Activities → Settings**: turn on **Enable Activities**. Under **Supported Platforms**, tick Web, iOS and Android as well as Desktop, so the probe can run on every client. Save. (Turn off the ones that fail after Phase 0.)
5. **Activities → URL Mappings**: set the **Root Mapping** (`/`) target to where you host the page in step 2. Use no `https://` and no trailing file name, only a directory. For example:
   - GitHub Pages: `mandalorian007.github.io/thunderclap-discord-probe`
   - a tunnel: `random-words-1234.trycloudflare.com`

   Save. Change this mapping whenever the host changes, such as a new tunnel URL.
6. **Installation**: make sure **Guild Install** is ticked, then open the install link and add the application to a test server you own. While the application is in development, only you (the owner) and members of the app's team can launch it. Add any tester to **App Testers** if someone else runs a client.

Setting the client ID in the page: you don't need to. The page reads it from its own address (`<client_id>.discordsays.com`). To bake it in anyway, build with `VITE_DISCORD_CLIENT_ID=<application id> pnpm discord-probe:build`.

## 2. Build and host the page

From the engine repo, on this branch:

```sh
pnpm install
pnpm discord-probe:build        # writes harness/discord-probe/dist/ (index.html + one JS file)
```

The build uses relative URLs, so it works under any directory mapping. It loads nothing from a CDN, because the SDK is bundled. Pick one way to host it.

### Option A: GitHub Pages in a throwaway repo (stable URL, best for phones and repeat runs)

The storage check only means something if the URL stays the same between runs, so use this option for the "earlier session" checks.

```sh
gh repo create thunderclap-discord-probe --public
cd "$(mktemp -d)"
cp -R ~/repos/thunderclap-engine/harness/discord-probe/dist/. .   # or this worktree's path
touch .nojekyll
git init -b main && git add . && git commit -m "Discord probe build"
git remote add origin https://github.com/Mandalorian007/thunderclap-discord-probe.git
git push -u origin main
gh api -X POST repos/Mandalorian007/thunderclap-discord-probe/pages -f "source[branch]=main" -f "source[path]=/"
```

After a minute the page is live at `https://mandalorian007.github.io/thunderclap-discord-probe/`. Set the root mapping to `mandalorian007.github.io/thunderclap-discord-probe`. Delete the repo when Phase 0 is done. This keeps the probe away from the Last Rune and engine Pages sites.

### Option B: a local tunnel (fastest, for a desktop-only first look)

```sh
pnpm discord-probe:build && pnpm discord-probe:preview    # serves dist/ on http://127.0.0.1:5180
cloudflared tunnel --url http://127.0.0.1:5180            # second terminal; prints https://<words>.trycloudflare.com
```

(`brew install cloudflared` if needed; `ngrok http 5180` also works.) Set the root mapping to the printed host without `https://`. The URL changes every time you restart the tunnel. Discord treats each URL as a separate origin, so an earlier session's storage is lost when the URL changes. Don't judge storage durability with this option.

Before you go to Discord, open the hosted URL in a normal browser. You should see WebGPU and storage pass, and **FAIL: Discord SDK** ("frame_id query param is not defined"). That failure is expected outside Discord.

## 3. Launch it on each client

On each client: join a voice channel in the test server (or open a DM), click the **Activities** (rocket) button, and choose **ThunderClap Probe**. On phones, start it from the voice channel's Activities button. On the first launch Discord asks you to authorize the app. Click **Authorize**, then wait until the banner stops saying "Running checks…" (up to about 10 s).

Clients to run, and the storage runs for each:

| Client | Run 1 | Run 2: close the Activity, relaunch it | Run 3: fully quit Discord, reopen it, relaunch |
|---|---|---|---|
| Windows desktop app | ✓ | ✓ | ✓ |
| macOS desktop app | ✓ | ✓ | ✓ |
| Web (discord.com/app in Chrome; Safari too if you can) | ✓ | ✓ | ✓ (quit the browser) |
| iOS app | ✓ | ✓ | ✓ (swipe the app away) |
| Android app | ✓ | ✓ | ✓ (swipe the app away) |
| Linux desktop app (optional) | ✓ | ✓ | ✓ |

On runs 2 and 3, the Storage section's **Earlier session data** row should say `found: last run … (N min ago)`. If it says `none`, storage was wiped between the runs. That is the key mobile finding. On run 3, a day later is even better: the design doc cites a team that lost all mobile data overnight.

## 4. Paste the results back

On each run, tap **Copy results** and paste the text into the chat with the PM, along with which client and which run it was (for example, "iOS, run 3, after quitting Discord"). If the copy button reports that it was blocked, which can happen inside the Discord frame, select the text box at the bottom of the page and copy it by hand, or take a screenshot of the page. The PM turns the results into the per-client table in discord-activities.md and decides go or no-go. **Go/no-go:** desktop Windows and macOS must pass WebGPU.

## What the probe does not cover yet

The design doc also wants the `Origin` and IP headers that reach a backend through Discord's proxy. That needs a small mapped echo endpoint (a second URL mapping), which this static page can't provide. It matters only for the hub changes, so it can wait until Phase 1.
