# Release 2.1.0 record

2.1.0 shipped game events (E-043), native sign-in (E-044), the release-gate work (E-045) and the fixes once marked 2.0.5 (never tagged). It was cut with `pnpm release 2.1.0 --tag` and pushed; the tag's `publish.yml` run (47205284834) published:

| Package | Version |
| --- | --- |
| `@thunderclap-engine/engine` | 2.1.0 |
| `@thunderclap-engine/host-electron` | 0.4.0 (`thunderclap.desktop.connect`) |
| `@thunderclap-engine/host-capacitor` | 0.2.0 (`closeExternal()`; `platform` option) |
| `@thunderclap-engine/host-pwa` | 0.1.3 (README only) |

The run then failed with npm `E404` on the fifth package, the Stormwatch client, which had been planned as its own package and needed a first publish by hand before the trusted publisher could take it. That never happened, so the install-from-npm and GitHub Release steps did not run, and v2.1.0 has no GitHub Release.

That package no longer exists. The Stormwatch client is part of the engine from 2.2.0, as the entry `@thunderclap-engine/engine/stormwatch` (E-046), and publishes with the engine through the tag. Nothing is ever published by hand. The routine is in [releasing.md](releasing.md).
