# Release 2.1.0 checklist

2.1.0 ships game events (E-043), the new `@thunderclap-engine/stormwatch` 0.1.0, native sign-in (E-044), the release-gate work (E-045) and the fixes once marked 2.0.5 (never tagged). The versions are:

| Package | Version | Engine peer |
| --- | --- | --- |
| `@thunderclap-engine/engine` | 2.1.0 (set by `pnpm release`) | — |
| `@thunderclap-engine/stormwatch` | 0.1.0, first publish, **by hand** | `>=2.1.0 <3` |
| `@thunderclap-engine/host-electron` | 0.4.0 (`thunderclap.desktop.connect`) | `^1.0.0 \|\| >=2.0.0-next.0 <3` |
| `@thunderclap-engine/host-capacitor` | 0.2.0 (`closeExternal()` over `Browser.close`, absent on Android; `platform` option) | unchanged |
| `@thunderclap-engine/host-pwa` | 0.1.3 (README only) | unchanged |

host-electron 0.4.0 is required: The Last Rune's `ws/stormwatch-real` depends on `@thunderclap-engine/host-electron` `^0.4.0`, and the `thunderclap.desktop.connect` allowlist landed after 0.3.1 was published. It goes out through the tag, like the engine.

host-capacitor 0.2.0 is a minor bump for its new `closeExternal()` (test/native-signin-verify, merged at `26e3046`); fix/android-signin-close then left it out on Android, where a Custom Tab cannot be closed, and added `CapacitorHostOptions.platform`, still within 0.2.0. It also goes out through the tag.

Order: (1) merge, (2) stormwatch 0.1.0 by hand, (3) its trusted publisher, (4) `pnpm release 2.1.0 --tag`, (5) push. The push publishes engine 2.1.0, host-electron 0.4.0, host-capacitor and host-pwa.

npm attaches a trusted publisher only to a package that already exists, so stormwatch 0.1.0 goes up by hand first (docs/releasing.md, "One-time setup"). The tag's `publish.yml` run then skips it (that version is already on npm) and publishes the other four.

Do the steps in this order. Publish stormwatch from `main` **after** `chore/release-2.1.0` is merged: before that merge, stormwatch's peer range is the old `^1.0.0 || >=2.0.0-next.0 <3`, and a published version can't be changed.

## 0. Merge the prep branch (PM)

`feat/stormwatch-form-post` (stormwatch's web `startDiscordSignIn` as a form POST, for the hub's L-4 fix) merges to `main` first. Then `chore/release-2.1.0` is rebased onto that `main`, its CHANGELOG entry is folded into the 2.1.0 section, and the gate (`pnpm check`, `pnpm build`, `pnpm check:pack`) is re-run. The branch is merged and pushed, with CI green on that push. Every step below runs from that latest `main`. Never pack stormwatch or tag from an older checkout, because the stormwatch tarball must contain the form-POST sign-in.

## 1. Pack stormwatch from a clean `main`

From the main checkout (`~/repos/thunderclap-engine`):

```sh
git switch main && git pull && git status        # clean, at the merge
pnpm install --frozen-lockfile
pnpm build && pnpm check:pack                     # prints "installing with --legacy-peer-deps" for stormwatch; expected until 2.1.0
rm -rf /tmp/tc-release && mkdir -p /tmp/tc-release
(cd packages/stormwatch && pnpm pack --pack-destination /tmp/tc-release)
ls /tmp/tc-release                                # thunderclap-engine-stormwatch-0.1.0.tgz
tar -xzOf /tmp/tc-release/thunderclap-engine-stormwatch-0.1.0.tgz package/package.json | grep -A2 peerDependencies
#   "@thunderclap-engine/engine": ">=2.1.0 <3"   (stop if it shows anything else)
```

Use `pnpm pack`, never `npm publish` in the folder (the folder's `prepublishOnly` refuses it).

## 2. Publish it by hand

```sh
npm whoami                                        # an owner of the thunderclap-engine org; else `npm login`
npm publish /tmp/tc-release/thunderclap-engine-stormwatch-0.1.0.tgz --access public --provenance=false --dry-run
#   check the file list: package.json, README.md, LICENSE, dist/*.js and dist/*.d.ts only
npm publish /tmp/tc-release/thunderclap-engine-stormwatch-0.1.0.tgz --access public --provenance=false
npm view @thunderclap-engine/stormwatch version   # 0.1.0
```

`--provenance=false` is needed only for this first, local publish (the manifest asks for provenance, which needs CI). npm will ask for a 2FA code. The package's `latest` dist-tag is 0.1.0.

## 3. Add the trusted publisher

On npmjs.com, open `@thunderclap-engine/stormwatch`, then *Settings*, then *Trusted publishing*, and add a **GitHub Actions** publisher:

- Organization or user: `Mandalorian007`
- Repository: `thunderclap-engine`
- Workflow filename: `publish.yml`
- Environment: leave empty

Then, on the same page, under *Publishing access*, choose **Require two-factor authentication and disallow tokens**.

The other four packages already have their trusted publishers; nothing to do there.

## 4. Cut the release

From the main checkout, on `main` at the merge (no other commits since step 1):

```sh
git switch main && git pull && git status         # clean
pnpm release 2.1.0 --tag
```

This runs `pnpm check` and the full Mac e2e (`pnpm test:e2e`, about 30 minutes, default workers; close other heavy GPU work first), then sets `package.json` to 2.1.0, turns `## Unreleased` into `## 2.1.0 (<today>)` under a fresh `## Unreleased`, commits, and tags `v2.1.0`. Don't pass `--skip-checks`. If a test fails, re-run it alone; if it passes alone and on a second full run, cut again.

## 5. Push

```sh
git push origin main v2.1.0                       # the command `pnpm release` prints
```

(From a detached HEAD at `main`, as an integrator worktree does, it is `git push origin HEAD:main v2.1.0`.)

## 6. Watch the publish

Under *Actions*, the `publish` run for `v2.1.0` should:

1. check the tag matches `package.json` (2.1.0) and take the `2.1.0` CHANGELOG section as notes;
2. run `pnpm check`, `pnpm build`, `pnpm check:pack` (strict peer resolution now: the engine is 2.1.0);
3. publish engine 2.1.0, host-capacitor 0.2.0, host-electron 0.4.0 and host-pwa 0.1.3 with provenance, and print `@thunderclap-engine/stormwatch@0.1.0 is already on npm; skipping`;
4. install all five from npm, typecheck and build (`check:pack --from-npm --wait 600`);
5. create the GitHub Release `v2.1.0`.

Then:

```sh
npm view @thunderclap-engine/engine dist-tags      # latest: 2.1.0
npm view @thunderclap-engine/host-electron version # 0.4.0
```

If the run fails after the publish step, re-run the failed job; versions already on npm are skipped.

## If something goes wrong

- **Step 2 published a stormwatch tarball with the wrong peer or files:** don't unpublish (npm blocks re-using the version). Fix it on `main`, bump stormwatch to 0.1.1, describe it under `## Unreleased`, and let the tag publish 0.1.1 through the trusted publisher.
- **The tag run fails at "publish" for stormwatch with an OIDC or 404 error:** step 2 or 3 was missed. Do them, then re-run the job.
- **`check:pack --from-npm` fails with "needs engine >=2.1.0, but the engine is …":** the tagged commit isn't the release commit. Stop and check `git show v2.1.0:package.json`.
