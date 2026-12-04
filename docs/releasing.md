# Releasing

This repo publishes four packages to the public npm registry (E-037):

| Package | Version line | Folder |
| --- | --- | --- |
| `@thunderclap-engine/engine` | `1.x`; `2.0.0-next.*` prereleases (E-041) | the repo root |
| `@thunderclap-engine/host-electron` | `0.x` | `packages/host-electron` |
| `@thunderclap-engine/host-capacitor` | `0.x` | `packages/host-capacitor` |
| `@thunderclap-engine/host-pwa` | `0.x` | `packages/host-pwa` |

Every release after the first is published by `.github/workflows/publish.yml` when a `v*` tag is pushed. It uses npm trusted publishing: npm trusts that workflow file through GitHub's OIDC token, so no npm token is stored anywhere, and every version carries a provenance statement.

## How a package is built and packed

- `pnpm build` compiles each package with `tsc` to `dist/` (ESM JavaScript and `.d.ts`). host-electron also builds its shell into `out/`.
- In the workspace, every `exports` entry points at `./src/*.ts`, so the harness, templates and tests use the source. `publishConfig` holds the published `exports` (pointing at `dist/`). `pnpm pack` swaps them in and turns `workspace:` ranges into versions.
- So publish a **tarball made by `pnpm pack`**. Never run `npm publish` in a package folder: npm ignores pnpm's `publishConfig` overrides, and that package would point at `src/` files it does not contain.
- The manifests enforce that. Each package's `prepublishOnly` script (`scripts/refuse-publish.mjs`) fails with a pointer to this page. npm runs `prepublishOnly` when it publishes a folder but never when it publishes a tarball, so `npm publish <file>.tgz` is unaffected. `pnpm publish` in a folder is refused too. `--ignore-scripts` skips the guard, so don't pass it.
- `pnpm check:pack` packs all four packages, checks every tarball holds only its `files`, proves the guard (`npm publish --dry-run` is refused in each folder and accepted for each tarball, against a dead local registry), checks `CHANGELOG.md` has a section for the root version, installs the tarballs into a fresh project outside the workspace, typechecks it and builds it with Vite, then runs host-electron's installed `thunderclap-desktop` bin (`--help`, and `package --dry-run`, which stages that Vite build with the shell). Last it typechecks the consumer again with `@types/webxr` installed (`skipLibCheck` off, Bundler and NodeNext), passing `@types/webxr`'s `XRSession`, `XRFrame` and `XRReferenceSpace` to the engine's XR entry points: the engine declares no WebXR globals (E-039). `@types/webxr` comes from a pinned tarball, `scripts/fixtures/types-webxr-0.5.24.tgz`, so the whole check runs offline. CI runs it on every push.
- `node scripts/pack-smoke.mjs --from-npm [--wait <seconds>]` runs the same consumer check against the registry: it installs each package at its `package.json` version from npm, after polling until every version is listed when `--wait` is given.

## One-time setup (the user)

npm attaches a trusted publisher only to a package that already exists, so the first version of each package is published by hand.

1. Log in: `npm login`, as an owner of the `thunderclap-engine` org.
2. From a clean, up-to-date `main`, build, check and pack:

   ```sh
   git switch main && git pull && git status    # clean
   pnpm install --frozen-lockfile
   pnpm build && pnpm check:pack
   mkdir -p /tmp/tc-release
   pnpm pack --pack-destination /tmp/tc-release
   (cd packages/host-capacitor && pnpm pack --pack-destination /tmp/tc-release)
   (cd packages/host-electron && pnpm pack --pack-destination /tmp/tc-release)
   (cd packages/host-pwa && pnpm pack --pack-destination /tmp/tc-release)
   ```

3. Publish each tarball. `--provenance=false` is needed only here: provenance needs a CI identity, and the manifests ask for it.

   ```sh
   for t in /tmp/tc-release/*.tgz; do npm publish "$t" --access public --provenance=false; done
   ```

   Run it with `--dry-run` first to see each tarball's file list.
4. On npmjs.com, for each of the four packages: *Settings*, then *Trusted publishing*, then add a GitHub Actions publisher with:
   - organization or user: `Mandalorian007`
   - repository: `thunderclap-engine`
   - workflow filename: `publish.yml`
   - environment: leave empty
5. On the same page, under *Publishing access*, choose **Require two-factor authentication and disallow tokens**. Trusted publishing keeps working, and nothing else can publish.

A package added later goes through the same steps, for that package alone, before the first tag that would publish it; otherwise publish.yml's OIDC publish of it fails. Prefer a new engine entry (`@thunderclap-engine/engine/<name>`) to a new package: it publishes through the engine's existing trusted publisher, with nothing by hand. The Stormwatch client became the entry `./stormwatch` this way (E-046) after its planned package, `@thunderclap-engine/stormwatch`, failed v2.1.0's publish with a 404 because it had never been published by hand.

## Routine release

```sh
pnpm release 1.1.0 --tag            # checks, bumps package.json, dates the CHANGELOG, commits, tags v1.1.0
git push origin main v1.1.0         # the command release prints
```

Run it on `main`, or on a detached HEAD at `main`'s commit, which is how an integrator's worktree cuts a release without checking out `main` (`git switch --detach main`; E-039). From a detached HEAD the release commit does not move the local `main`, so the printed command is `git push origin HEAD:main v1.1.0`. Any other branch, or a detached HEAD off `main`, is refused. The release commit ends with the project's attribution line.

Pushing the tag runs `publish.yml`. It:

1. fails unless the tag is `v` plus the root `package.json` version;
2. takes that version's `CHANGELOG.md` section as the release notes (`scripts/publish-notes.mjs`, with repo-relative links made absolute at the tag), failing before anything is published if the section is missing or empty (`pnpm release` runs the same check before it commits or tags, so an empty section is refused locally);
3. runs `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm build` and `pnpm check:pack`;
4. packs each of the four packages and publishes it with provenance, skipping any whose exact version is already on npm;
5. installs from npm: polls the registry every 10 seconds, for up to 10 minutes, until all four `package.json` versions are listed, then installs them into a fresh project, typechecks it, builds it with Vite and loads every entry (`pack-smoke.mjs --from-npm --wait 600`). A broken publish fails the run here, not for a user;
6. creates the GitHub Release for the tag, titled with the tag, with the notes from step 2 (a tag with a `-` suffix is marked a pre-release). If the release already exists, as on a re-run, it is updated instead. This step needs the workflow's `contents: write` permission.

So a release that changes only the engine publishes only the engine. Watch the run under *Actions*; the packages appear on npm a minute later, and the release under *Releases*.

If a run fails after step 4, re-run the failed job: the publish loop skips versions already on npm, and the install check and release steps run again.

## Prereleases

The 2.0 line ships as prereleases first (E-041): the root `package.json` is `2.0.0-next.0` on `main`, and the CHANGELOG's open section is headed `## 2.0.0-next.0 (unreleased)` (it is the `## Unreleased` that `check:api` and `pnpm release` read, and it lets `check:pack` find a section for the version).

```sh
pnpm release 2.0.0-next.0 --tag     # same checks and commit as any release; tags v2.0.0-next.0
git push origin main v2.0.0-next.0
```

- `pnpm release` accepts any `<major>.<minor>.<patch>-<id>` version (`2.0.0-next.1`, `2.0.0-rc.0`) and prints the npm dist-tag it will get.
- `publish.yml` publishes a package whose version has a `-` with `npm publish --tag next`, never `latest`, so `npm install @thunderclap-engine/engine` keeps giving the last stable `1.x`; a game opts in with `@thunderclap-engine/engine@next` or an exact version. Each package's own version decides: a host still on a plain `0.x` version publishes to `latest`. The GitHub Release is marked a pre-release.
- `scripts/release.test.mjs` holds both rules (the version pattern and the dist-tag lines of publish.yml).
- A host's `peerDependencies` range must admit the prerelease (`^1.0.0 || >=2.0.0-next.0 <3`); semver ranges skip prereleases unless the range names one.
- The stable `2.0.0` is a plain `pnpm release 2.0.0 --tag`, which publishes to `latest`.

## The release gate on WebKit

`pnpm release` runs `pnpm test:e2e`, which on macOS includes the `webkit-ipad` project (Playwright WebKit on the iPad Pro 11 landscape profile; `playwright.config.ts` lists its specs in `WEBKIT_SPECS`). So every tag is cut with the subset green on WebKit, the engine's iPad target. Tests marked `test.fixme` for WebKit (CDP touch, which is Chromium-only, and the modal Tab trap, an engine bug in `src/ui/stack.ts`) are skipped there. CI runs the project only by hand (`e2e-webkit`, a non-blocking macOS job on `workflow_dispatch`).

The full run is meant to be green on its own, so a tag never needs `--skip-checks` (E-045):

- **Frame-rate checks run last and alone.** Each "holds above 20 fps" check is a test tagged `@perf`. The matrix rows skip it; `desktop-1280-perf` and `desktop-1920-perf` run those tests one at a time after every other row. If any matrix test fails, the perf rows don't run (the gate is red anyway). To run them by hand: `pnpm exec playwright test --project desktop-1280-perf --no-deps`.
- **Workers stay at Playwright's default** (5 on a 10-core Mac). With the perf checks moved out, two consecutive full runs at that count were clean (0 failed, 3595 passed, 343 skipped; 26.8 and 29.2 min, the second with a Linux container running beside it).
- **A test that compares two moments holds the clock** (the skin harness's `hold(t)`), rather than racing a live animation against a screenshot that can take most of a second on a loaded machine.
- **A linked git worktree gets its own ports** (`e2e/ports.ts`), so a second checkout never reuses the first one's Vite server. The offset starts at a hash of the worktree path (500 slots) and moves to the next slot while any of its ports is taken, so a server left running by another checkout cannot break this run's start. `E2E_PORT_OFFSET` overrides it and is used as given.

## The e2e job on GitHub (SwiftShader)

GitHub's Linux runners have no GPU, so WebGPU comes from SwiftShader. Most render specs cannot pass there. Pixel readbacks come back blank (255,255,255) and shader compiles report "Instance dropped error in getCompilationInfo" on every run. Nothing changed that: one worker, `--enable-unsafe-swiftshader`, and Chromium's new headless mode all failed the same way. Measured in `mcr.microsoft.com/playwright:v1.64.1-noble` (4 CPUs, CI=true), the whole desktop-1280 row gave 167 passed and 282 failed, and the failures are deterministic, not load. These are not engine bugs; the Mac run is the render gate.

So the `e2e` job runs the **smoke suite** on every push and pull request: `pnpm test:e2e:smoke` (`E2E_SUITE=smoke`). It runs the specs in `SMOKE_SPECS` (`playwright.config.ts`), each of which passed every test on SwiftShader in that row measurement: boot (`smoke`), `host`, `lifecycle`, `client`, `net`, `save`, `surface`, `cull`, `i18n`, the UI specs (`ui`, `ui-fit`, `ui-spec`, `widgets`, `layout`), input (`input5`, `gestures`, `intents-quality`), `inventory`, `rays`, navigation (`nav`, `nav4`, `nav5`), audio (`audio4`, `music`) and animation (`anim4`, `ik`, `retarget`, `tween`). They run on three rows: `desktop-1280`, `phone-iphone` (touch) and `itch-iframe`. The suite uses 2 workers and no `@perf` rows, and retries a failed test only when SwiftShader dropped the WebGPU instance (below).

Evidence in the container: a measuring run (357 passed, 72 skipped, 0 failed, 3.0 min), then six runs of `pnpm test:e2e:smoke` exactly as CI runs it. Runs 1, 2, 4, 5 and 6 were clean (357 passed, 72 skipped, 0 failed, 2.9 to 3.1 min each; 4 to 6 were consecutive). Run 3 had one failure: in `smoke.spec.ts` on `phone-iphone`, the engine's full-screen message (`.engine-msg`, which after a good boot means the device-lost or crash screen) covered the canvas before the tap. It did not come back in 40 repeats of that test or in the next three runs, so it is most likely SwiftShader's random device loss, about once in 2,500 test runs. If it shows up in CI, the report's screenshot says which screen it was. A spec that starts failing there is a real regression, or a sign it reads pixels and belongs to the Mac gate; it is not retried (only the Dawn instance drop below is).

### SwiftShader drops the WebGPU instance (the one retry)

On GitHub's runners the smoke suite still failed now and then (2026-12-02: 7 and then 6 failures on the docs-only merge 79f1b2c, after green runs on 31ebe59 and 26e3046), in the specs that count frames: `client`, `host`, `lifecycle`, `surface`, `smoke`. Every failing test's trace has Dawn's console warning "A valid external Instance reference no longer exists." followed by `[gpu] device lost: unknown`, so the reload screen comes up and frames stop. Chromium's own log (`--enable-logging=stderr`) shows the cause in the GPU process. Each createGame boot fails to allocate the WebGPU swap-chain shared image (`Could not find SharedImageBackingFactory ... debug_label: WebGPUSwapBufferProvider`, then `SharedImageStub: Unable to create shared image`; 80 times per run, once per boot, at 1280x720, 1208x680 and 960x540). Usually nothing follows. Sometimes the command buffer is lost (`GPU state invalid after WaitForGetOffsetInRange`) and Dawn drops the instance. It is not ports, the web servers or the engine. How often it happens varies by runner: 2 to 29 drops per 357-test run, more on slower runners.

What was measured on GitHub (diagnostic workflow, 6 jobs per run):

| Setup | Drops per run | Failures per run | Duration |
| --- | --- | --- | --- |
| 2 workers, the CI flags | 2 to 12 | 0 to 2 | 5.3 to 6.0 min |
| 1 worker, the CI flags | 4 to 8 | 0 to 2 | 7.2 to 8.7 min |
| no `--enable-features=Vulkan` | 24 to 29 | 7 to 9 | 8.0 min |
| `--use-angle=vulkan --use-vulkan=swiftshader --disable-vulkan-surface` | 10 | 1 | 3.7 min |
| CI flags plus `--use-vulkan=swiftshader` | 0 (no shared-image failure) | 4 to 5 | 12.2 to 12.5 min |

The last row is the only setup with no drops, but the whole GPU process then runs on software Vulkan. Frame-counting tests drop to about 1 fps and fail on time (`surface` 43 and 218 every run), and the job nears its 15-minute limit. One worker is slower and still drops.

So the suite keeps the CI flags and 2 workers. A failed test is retried once, **only if the failed attempt saw the Dawn instance drop**. The `dawnInstanceDrop` fixture (`e2e/fixtures.ts`, smoke suite only) watches the console. When an attempt fails after the drop, it annotates the test (`dawn-instance-drop`) and leaves a marker. A retry without a marker fails at once with "not retried: the failed attempt saw no Dawn instance drop", so any other failure is still a failure. A retried test shows as "flaky" in the report. Anything that fails twice, or fails without the drop, is a real failure.

One retry was not enough on some runners. On 2026-12-03 the smoke job failed on cf22d97 (run 47209005560, passed on a rerun) and on afecaa2 (run 47242294385, 6 failed and 5 flaky). The failures looked like frame-timing flakes in `host` (hidden-document resume), `lifecycle`, `surface`, `client` and `smoke`, but they were not slow frames. The traces of all 21 failed attempts, retries included, show the Dawn instance drop about 1 s after load, with the frame count stuck at 2 or 3 for the rest of the test. After the drop rAF stops and the reload screen covers the canvas, so clicks time out too. A longer timeout would not have helped. Since the drop comes during boot, while Chromium allocates the first swap-chain images, the smoke suite boots the WebGPU harness pages through `bootFrames` (`e2e/fixtures.ts`). It is used by `openGameHarness`, `host.spec`'s `openFacets` and the `harness` fixture. In the smoke suite it waits for 10 frames rather than 3, which is past that window. A boot that saw the drop is opened again, up to 3 boots, and the test is annotated `dawn-instance-drop-reboot`. Console and page errors from a boot that was thrown away are forgotten with it (`trackProblems`, `onReboot`). A boot that fails any other way (no frames, a WebGPU error) fails as before. A drop after boot is still left to the one retry. Outside the smoke suite, `bootFrames` waits for the spec's own frame count and never reopens the page.

The same drop surfaced one engine bug. `getCompilationInfo()` rejects ("Instance dropped error in getCompilationInfo") when the instance goes during a compile, and `src/render/wgsl.ts` left that rejection unhandled, so the device-loss spec failed on page errors. The rejection is now caught; the device-lost path already reports the loss.

The full matrix on SwiftShader is `e2e-full`, run by hand (`workflow_dispatch`) and non-blocking, as a diagnostic.

To reproduce a Linux symptom locally (colima or Docker), copy the repo into the Playwright image (colima mounts only `$HOME`), then run `npm i -g pnpm@<packageManager version> && pnpm install --frozen-lockfile && CI=true pnpm test:e2e:smoke` (or `CI=true pnpm exec playwright test <spec> --project desktop-1280`).

## Bumping a host package

Hosts version on their own `0.x` line, independent of the engine.

1. In the same branch as the host change, set `version` in `packages/host-<name>/package.json` (for example `0.1.0` to `0.2.0`), and describe the change in the root `CHANGELOG.md` under `## Unreleased`.
2. If the host needs a newer engine, raise its `peerDependencies["@thunderclap-engine/engine"]` range too, and the matching `peer` and `floor` in `scripts/pack-smoke.mjs`'s package list, which `check:pack` holds each manifest to. Until the release that meets the new floor, `check:pack` installs the local tarballs with `--legacy-peer-deps` and says so; `--from-npm` fails instead.
3. Cut a normal release (`pnpm release <next engine version> --tag`) and push the tag. The workflow publishes the host at its new version and skips every package whose version did not change. The tag always follows the engine's version, so a host-only change still needs an engine patch release.
