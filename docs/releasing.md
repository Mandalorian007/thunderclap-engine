# Releasing

This repo publishes five packages to the public npm registry (E-037):

| Package | Version line | Folder |
| --- | --- | --- |
| `@thunderclap-engine/engine` | `1.x`; `2.0.0-next.*` prereleases (E-041) | the repo root |
| `@thunderclap-engine/host-electron` | `0.x` | `packages/host-electron` |
| `@thunderclap-engine/host-capacitor` | `0.x` | `packages/host-capacitor` |
| `@thunderclap-engine/host-pwa` | `0.x` | `packages/host-pwa` |
| `@thunderclap-engine/stormwatch` | `0.x` | `packages/stormwatch` |

Every release after the first is published by `.github/workflows/publish.yml` when a `v*` tag is pushed. It uses npm trusted publishing: npm trusts that workflow file through GitHub's OIDC token, so no npm token is stored anywhere, and every version carries a provenance statement.

## How a package is built and packed

- `pnpm build` compiles each package with `tsc` to `dist/` (ESM JavaScript and `.d.ts`). host-electron also builds its shell into `out/`.
- In the workspace, every `exports` entry points at `./src/*.ts`, so the harness, templates and tests use the source. `publishConfig` holds the published `exports` (pointing at `dist/`). `pnpm pack` swaps them in and turns `workspace:` ranges into versions.
- So publish a **tarball made by `pnpm pack`**. Never run `npm publish` in a package folder: npm ignores pnpm's `publishConfig` overrides, and that package would point at `src/` files it does not contain.
- The manifests enforce that. Each package's `prepublishOnly` script (`scripts/refuse-publish.mjs`) fails with a pointer to this page. npm runs `prepublishOnly` when it publishes a folder but never when it publishes a tarball, so `npm publish <file>.tgz` is unaffected. `pnpm publish` in a folder is refused too. `--ignore-scripts` skips the guard, so don't pass it.
- `pnpm check:pack` packs all five packages, checks every tarball holds only its `files`, proves the guard (`npm publish --dry-run` is refused in each folder and accepted for each tarball, against a dead local registry), checks `CHANGELOG.md` has a section for the root version, installs the tarballs into a fresh project outside the workspace, typechecks it and builds it with Vite, then runs host-electron's installed `thunderclap-desktop` bin (`--help`, and `package --dry-run`, which stages that Vite build with the shell). Last it typechecks the consumer again with `@types/webxr` installed (`skipLibCheck` off, Bundler and NodeNext), passing `@types/webxr`'s `XRSession`, `XRFrame` and `XRReferenceSpace` to the engine's XR entry points: the engine declares no WebXR globals (E-039). `@types/webxr` comes from a pinned tarball, `scripts/fixtures/types-webxr-0.5.24.tgz`, so the whole check runs offline. CI runs it on every push.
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
   (cd packages/stormwatch && pnpm pack --pack-destination /tmp/tc-release)
   ```

3. Publish each tarball. `--provenance=false` is needed only here: provenance needs a CI identity, and the manifests ask for it.

   ```sh
   for t in /tmp/tc-release/*.tgz; do npm publish "$t" --access public --provenance=false; done
   ```

   Run it with `--dry-run` first to see each tarball's file list.
4. On npmjs.com, for each of the five packages: *Settings*, then *Trusted publishing*, then add a GitHub Actions publisher with:
   - organization or user: `Mandalorian007`
   - repository: `thunderclap-engine`
   - workflow filename: `publish.yml`
   - environment: leave empty
5. On the same page, under *Publishing access*, choose **Require two-factor authentication and disallow tokens**. Trusted publishing keeps working, and nothing else can publish.

A package added later goes through the same steps, for that package alone, before the first tag that would publish it; otherwise publish.yml's OIDC publish of it fails. `@thunderclap-engine/stormwatch` 0.1.0 is the first such package.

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
4. packs each of the five packages and publishes it with provenance, skipping any whose exact version is already on npm;
5. installs from npm: polls the registry every 10 seconds, for up to 10 minutes, until all five `package.json` versions are listed, then installs them into a fresh project, typechecks it, builds it with Vite and loads every entry (`pack-smoke.mjs --from-npm --wait 600`). A broken publish fails the run here, not for a user;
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

So the `e2e` job runs the **smoke suite** on every push and pull request: `pnpm test:e2e:smoke` (`E2E_SUITE=smoke`). It runs the specs in `SMOKE_SPECS` (`playwright.config.ts`), each of which passed every test on SwiftShader in that row measurement: boot (`smoke`), `host`, `lifecycle`, `client`, `net`, `save`, `surface`, `cull`, `i18n`, the UI specs (`ui`, `ui-fit`, `ui-spec`, `widgets`, `layout`), input (`input5`, `gestures`, `intents-quality`), `inventory`, `rays`, navigation (`nav`, `nav4`, `nav5`), audio (`audio4`, `music`) and animation (`anim4`, `ik`, `retarget`, `tween`). They run on three rows: `desktop-1280`, `phone-iphone` (touch) and `itch-iframe`. The suite uses 2 workers, no retries and no `@perf` rows.

Evidence in the container: a measuring run (357 passed, 72 skipped, 0 failed, 3.0 min), then six runs of `pnpm test:e2e:smoke` exactly as CI runs it. Runs 1, 2, 4, 5 and 6 were clean (357 passed, 72 skipped, 0 failed, 2.9 to 3.1 min each; 4 to 6 were consecutive). Run 3 had one failure: in `smoke.spec.ts` on `phone-iphone`, the engine's full-screen message (`.engine-msg`, which after a good boot means the device-lost or crash screen) covered the canvas before the tap. It did not come back in 40 repeats of that test or in the next three runs, so it is most likely SwiftShader's random device loss, about once in 2,500 test runs. If it shows up in CI, the report's screenshot says which screen it was. A spec that starts failing there is a real regression, or a sign it reads pixels and belongs to the Mac gate; it is not retried.

The full matrix on SwiftShader is `e2e-full`, run by hand (`workflow_dispatch`) and non-blocking, as a diagnostic.

To reproduce a Linux symptom locally (colima or Docker), copy the repo into the Playwright image (colima mounts only `$HOME`), then run `npm i -g pnpm@<packageManager version> && pnpm install --frozen-lockfile && CI=true pnpm test:e2e:smoke` (or `CI=true pnpm exec playwright test <spec> --project desktop-1280`).

## Bumping a host package

Hosts version on their own `0.x` line, independent of the engine.

1. In the same branch as the host change, set `version` in `packages/host-<name>/package.json` (for example `0.1.0` to `0.2.0`), and describe the change in the root `CHANGELOG.md` under `## Unreleased`.
2. If the host needs a newer engine, raise its `peerDependencies["@thunderclap-engine/engine"]` range too.
3. Cut a normal release (`pnpm release <next engine version> --tag`) and push the tag. The workflow publishes the host at its new version and skips every package whose version did not change. The tag always follows the engine's version, so a host-only change still needs an engine patch release.
