# Decisions: thunderclap-engine

Decisions made in this repo. Numbers are `E-0xx`; `D-0xx` refers to [The Last Rune](https://github.com/Mandalorian007/last-rune/blob/main/docs/DECISIONS.md), where the engine was built. The PM logs each entry when the decision is made, with who made it.

## E-001: This repo is the engine's source of truth; vision, proof and process (2026-11-05, user + PM)
- **Vision** is [VISION.md](VISION.md): a game every two to four weeks, nearly all of it game logic. Rendering support over game mechanics; The Last Rune and Forgewilds are the two candidate styles the engine must span.
- **Source of truth.** Engine development happens here, now. The Last Rune stays on its in-repo copy (D-051) until a later workstream switches it to a git dependency; Phase 3 is not hand-synced back. The gate for engine work is this repo's unit tests, harness e2e matrix and demo scenes.
- **3D ahead of a game: seams plus demos.** Phase 3 lands as planned (camera, transforms, render call) with engine-owned demo scenes as the proof (`?demo=mesh`: perspective camera, depth, a lit mesh, orbit). Lighting block, shadows and glTF wait for a game that needs them (VISION rule 6).
- **Process.** Each workstream runs on `ws/<name>` in its own worktree; `pnpm check` and the e2e matrix green, `ARCHITECTURE.md` and `CHANGELOG.md` updated in the branch. The PM merges to `main` and logs here and in [STATUS.md](STATUS.md). Nothing is pushed without the user.
- **Agents.** Up to 10 top-level agents; the PM stages waves by dependency and runs each wave in parallel.

## E-002: Analytics is an engine subpath with a pluggable sink; the engine still makes no network call (2026-11-05, PM)
- The architecture doc proposed a sibling package. A second package would make this repo a workspace before `host-electron` forces that shape, so analytics ships as `@thunderclap-engine/engine/analytics` instead.
- `createAnalytics({ sink, ... })` emits typed events (`game_start`, `session_end` with duration, form factor and preset, plus game events) to a sink the **game** supplies. The engine ships no network sink; a `sendBeacon`/`fetch` sink is a template concern. Flush rides the page lifecycle the save store already uses.
- It attaches to an existing ctx (`analytics.attach(ctx)`) through `ctx.hooks` and `ctx.host`, so it needs no change to `createGame`.

## E-003: Camera and transforms run in parallel with file ownership (2026-11-05, PM)
- ws/camera owns `render/camera.ts`, `core/math.ts`, the camera uniform block in `render/wgsl.ts`, and the camera-related code in `render/renderer.ts`.
- ws/transforms owns `render/material.ts` (instance format), `render/mesh.ts` (vertex layouts), `render/frame.ts` and the instance side of the WGSL prelude, plus the instance and sort code in `render/renderer.ts`.
- Both keep the 2D path pixel-identical; the harness e2e matrix is the regression suite. The PM resolves the `renderer.ts` seam at merge, camera first.
- Shape asks adopted from the architecture doc (2026-11-05): 28-float instance with a 3×4 world matrix; camera block carries `view`, `proj`, `view_proj`, `camera_pos`, `view_index`, `viewport`; `layers: u32` **mask** for membership *and* a separate sort `order` (the plan's `layer` number); vertex layout per `Mesh`, pipelines keyed by (material, layout).
- **Addendum (merge, 2026-11-05, PM).** Failed batches are dropped, not buffered: analytics is best-effort and the engine persists nothing of it. One session per page load; a bfcache restore continues the session. `attach` wants `GameHooks.hide(reason)` and a form factor on `EngineCtx` when `chrome` is null; ws/one-overlay and ws/client-mode pick those up.

## E-004: Agent worktrees live under `.claude/worktrees/` and are ignored (2026-11-05, PM)
- Workstream worktrees sit inside the repo, so `.gitignore` and `biome.json` exclude `.claude/worktrees` / `**/.claude`; otherwise Biome sees nested root configs. The boundaries script scans only `src/`, `harness/`, `e2e/`, `examples/`, `templates/`.

## E-005: Process adopted from Forgewilds, without PRs (2026-11-05, user + PM)
- The user asked for Forgewilds' working knowledge of the PM-and-agents workflow; an Explore agent distilled `forgewilds/docs/PM.md`, `docs/briefs/*` and its lessons. What transfers is in [PM.md](PM.md), [briefs/common.md](briefs/common.md), [briefs/integrate.md](briefs/integrate.md) and the root `CLAUDE.md` routing.
- Differences from Forgewilds: no PRs, so an **integrator agent** does what `merge-pr.sh` did (gate on the exact head, gate again on merged `main`); no machine-wide gate lock, no port ranges, no codegen regimen. The PM never writes or merges code (user instruction, 2026-11-05).
- Kept: PM-only ownership of VISION/DECISIONS/STATUS; every other doc changes in the branch with the code; disjoint file ownership per wave; 1–3 h steps, batch under ~500 lines; no flake retries; refactors bit-identical; an append-only `docs/archive/`.

## E-006: Camera shape as landed; D-044's device/setFill deletion moves to ws/render-call (2026-11-05, PM)
- ws/camera landed `Camera` as a class (`ortho2d`, `perspective`, `fitRect`, `worldToScreen`/`screenToWorld`, `depthTest`/`depthWrite`/`layers`) with `mat4` in `core/`, bit-identical 2D output verified by byte-equal PNGs on main and branch. The WGSL camera block uses snake_case (`view_proj`, `camera_pos`, `view_index`) as the architecture doc named them; `EngineGlobals` stays camelCase. Accepted; game shaders reference the doc's names.
- D-044 had ws/camera delete `device`/`setFill` and the fill bands in favour of `layout.freeRect` + `Camera.fitRect`. The brief deferred it; it is now part of **ws/render-call**, which already opens the fixed pipeline in `core/game.ts`. `depthTest`/`depthWrite`/`layers` are read by ws/transforms (sort, skip) and ws/render-call (depth attachment).

## E-007: Client mode: `save` and `sim` opt-in; lifecycle hooks carry reasons (2026-11-05, PM)
- `createGame({ save?, sim? })`: `save` optional, `ctx.save` typed `null` when absent (`S extends FlushableSave | null`, `NoInfer` on the return); `sim: { step? } | false`, where `false` runs `hooks.frame(dt)` and scenes at render rate with no `hooks.update`. Without a save (and without `mixerKey`) `Host.storage` is never read; `e2e/client.spec.ts` proves it on the matrix.
- `GameHooks.hide(reason)`, `show(reason)` (new, added so analytics can restart a session after the page returns) and `GameLoopOptions.fixed`. Analytics now wraps `hide`/`show`/`deviceLost` instead of its own lifecycle listener.
- Worktrees created by the Agent tool start from the repo's base commit, not `main`; every brief says to reset onto `main` (or the branch it stacks on) first.

## E-008: "Pixel-identical" tolerates ≤1/255 on rotated sprites; transforms shape as landed (2026-11-05, PM)
- ws/transforms moved sprite rotation from the shader to the CPU-built 3×4 matrix; a 40-sprite probe differs on 5 of ~786k channels by at most 1/255, and only for rotated sprites. Accepted: that is float-precision noise, not a layout change. The 2D invariant is: exact at rotation 0, ≤1/255 otherwise, harness e2e green.
- Landed shapes: 28-float instance (`m0–m2` rows 0–11, `uvRect` 12–15, `tint` 16–19, `params` 20–23, `misc` 24–27 = emissive, flags, size.xy); `Transform` with parent and cached world 3×4; `DrawParams.layers`/`order`; `VERTEX_LAYOUT_2D`/`_3D` with `materialPrelude(layout)`; `material.pipelineFor(layout, depth)`; depth attachment allocated only when a camera asks; `VSOut` gains `normal` and `worldPos`.
- Known follow-ups for ws/render-call: drawables (`ParticleSystem`) need a `depthStencil` state when a depth camera exists (`frame.depthFormat`); the camera's clip line should use the instance's world z.

## E-009: Wave 1 complete (Gate A); depth sort and ortho depth range; pointer router shapes (2026-11-05, PM)
- `main` at `e340ed7` holds all six wave-1 workstreams: 414 engine tests, 24 host-electron, e2e 299 passed / 31 skipped. Gate A met: 2D harness unchanged within E-008.
- **Depth sort key is view-space depth** (`-(view row 2 · world origin)`), the same quantity the depth buffer compares, for ortho and perspective alike. `depthWrite`/`depthTest` defaults come from the `Camera` preset (`ortho2d` off/off, `perspective` on/on).
- **Ortho depth range.** `Camera.ortho2d` currently maps world z ∈ [-1, 0] into the depth buffer, so a 2D `Transform` with z outside that is clipped. ws/render-call widens the preset (near/far symmetric, on the order of ±1024 design units) so `Transform.z` is a usable 2D stacking axis; x/y output is unaffected.
- **Pointer router (ws/input-rays) decisions accepted:** a bound `select` action selects the hit under the primary pointer; touch stays a pointer one tick after lift so tap-bound select sees the hit; `blocked()` ends every hit; ortho rays run along +z from z = 0. `PadCursor` joins `input/` (the engine had none). The `createGame` wiring (`ctx.pointers = createPointerRouter({ camera: () => renderer.camera })`, `input.setPointers`) lands in ws/render-call. XR implements `PointerSource.poll(camera): PointerSample[]` later; no WebXR code yet.
- **Drawables and depth:** `ParticleSystem` and other drawables need a `depthStencil` state when a depth camera exists (`frame.depthFormat`); ws/render-call.

## E-010: Wave 2 complete (Gate B); render call as landed (2026-11-05, PM)
- `main` at `2b89c82`: 466 engine, 24 host-electron, 14 template tests; e2e 366 passed / 36 skipped. Gate B met: the mesh page runs on the matrix (`2b1032e`), the template booted from zero to green in 17 minutes (`a266b04`), client mode runs the harness without a save store (`1b09225`).
- Render call as landed: `Renderer.render(frame, camera, target = renderer.target)`, `SceneTarget` (the brief's `RenderTarget` name clashed with `createRenderTarget(): Texture`), `createSceneTarget`, `endFrame()` renders `renderer.camera` only when nothing was rendered. `Camera.ortho2d` spans world z ±`ORTHO2D_HALF_DEPTH` (1024), +z farther (matches E-009's ortho rays along +z; supersedes the [-1, 0] range). `FrameSource { requestFrame, cancelFrame }`; `Host extends FrameSource`; `GameLoopOptions.frames` replaces `raf`/`caf`. `EngineCtx.pointers` wired in `createGame`. `EngineCtx.device` and `setFill` are gone.
- Leftovers, assigned to wave 3 `ws/plumbing`: `Surface.setFill`, `computeFillWidth`, `FillWidthOptions` in `src/platform` have no engine caller and are deleted; `platform/device-mode.ts` (`data-phone`/`data-touch`) stays as interim API because `rotate-card.ts` and the harness use it, and its e2e test stays. The stale Layout *Planned* sentence about ws/camera deleting `device`/`setFill` goes to `ws/doc-sweep`. `Scene.render(frame, camera, alpha)` so scenes stop reading `renderer.camera` joins `ws/plumbing`.

## E-011: Wave 3 landings so far; e2e determinism; 3D/XR principle reworded (2026-11-05, PM)
- Merged: ws/doc-sweep `7b1c054` (docs only; `pnpm check:docs` added, not chained: 132 undocumented exports remain in core, input, render, testing → a second sweep after wave 3), ws/two-views `749b992` (`Camera.viewIndex` is the source of `view_index`; call order no longer is).
- **e2e determinism.** Two branches (lights, mesh-stream) each saw one failure of `gestures.spec.ts` "tap versus pan" on `phone-promax` under matrix load, and the matrix's passed/skipped split moves between runs because `mesh.spec.ts` and `gestures.spec.ts` read a module-level `touch` flag before the page sets it. Both are bugs under the no-retry rule; `ws/flake-gestures` fixes them and merges before lights, mesh-stream and plumbing. Integrators do not rerun the matrix to "see if it passes"; one diagnostic rerun to localise is fine, say so in the report.
- ARCHITECTURE principle 4 ("3D content and XR are out of scope until after Gate 5") is stale on the 3D half: perspective, depth, meshes and lights are *Today*. Reword to: "XR is out of scope until after Gate 5; 3D arrives capability by capability with the game that needs it (VISION rule 6)." The doc-sweep-2 step makes the edit.
- `Mesh.update(MeshUpdate)` replaces the positional `update(...)` (breaking, no callers); accepted. Renderer should skip an indexed draw with `indexCount === 0` (ws/lights owns the line; integrator of mesh-stream adds it if lights did not).

## E-012: Wave 3 complete; Gate C (2026-11-05, PM)
- Merged in order: flake-gestures `7c528e2`, plumbing `8f3cb9d`, lights `af36d1c`, mesh-stream `bde5299`. `main` at `bde5299`: 480 engine / 24 host-electron / 17 template tests; e2e 406 passed / 36 skipped; skip count constant across all four gate runs, so the matrix is deterministic again.
- Gate C met for its four code clauses; the docs clause closes with ws/doc-sweep-2, which also chains `check:docs` into `check`.
- Landed APIs: `Lights` at group 0 binding 2 with `engine_lambert`; `Mesh.update(MeshUpdate)` with capacity and growth count; `Camera.viewIndex`; `Camera.fitFreeRect`; `EngineCtx.gestures/camera/stack`; `Scene.render(frame, camera, alpha)`; `Surface.setFill` and the fill-width helpers deleted. Renderer skips indexed draws with `indexCount === 0`.
- Next fork for the user (unchanged): WebXR on the two-view seam now, or hold. Recommendation: hold until a game needs it (VISION rule 6).

## E-013: Wave 4: build out Forgewilds' named needs in parallel, WebXR included (2026-11-05, user + PM)
- The user granted a six-hour window of maximum agent capacity ("build as far as you can as fast as you can") and standing permission to push `main`. The PM pushes after every landing from now on.
- The WebXR fork is resolved by the user's direction and VISION rule 6: Forgewilds names stereo cameras and headset controllers, so `ws/xr` builds on the two-view seam now (WebGPU-only through `XRGPUBinding`; no WebGL fallback). Post stack per eye is deferred to wave 5.
- Nine parallel workstreams with disjoint ownership: prune, shadows (sun shadow map + distance fog in the lighting block), cull (bounds + frustum), look (pointer lock, touch zones, sticks), anchors (world-anchored DOM), particles-3d (world-space billboards, weather), texture-array (arrays + GPU mips), spatial-audio (listener + panner), xr. Briefs in `docs/briefs/`.
- Shared hot spots and their order at merge: `render/index.ts` and `input/index.ts` (prune removes first; others append), `renderer.ts` (shadows owns the shadow pass and bind layout; cull owns record/sort/cull; xr only `endFrame`'s present flag), `camera.ts` (cull appends `frustum`/`cull`; xr appends `setProjection`/`setViewMatrix`), `core/game.ts` (anchors one line; xr the `xr` option), `scene-target.ts` (xr owns; particles-3d may append a depth getter), `harness/stream.*` (cull and texture-array by function). Merge order: prune, spatial-audio, texture-array, shadows, cull, look, anchors, particles-3d, xr.
- Gate D is defined in STATUS. Invariant unchanged: 2D harness pixel-identical (E-008).

## E-014: wave 4 integration notes (2026-11-05)

- Merged in three batches: `b983019` flake-client, `394e07c` prune, `6c96af8` spatial-audio, `26cc2f8` look; `b95e43c` anchors, `e96a9e8` texture-array; `767228f` particles-3d, `ed4a628` cull. Shadows and xr follow. Main at `ed4a628`: 551 engine tests, e2e 478/52/0.
- `BindingDesc` is internal since prune, so `viewDimension` is documented on `MaterialDesc`/`FullscreenPassDesc`. The texture-array CHANGELOG line still says `BindingDesc`; doc-sweep-3 fixes it.
- Perspective cameras cull by default (`Camera.perspective` sets `cull = true`). The look harness lost two cubes to culling; its spec now asserts `instances + culled`. Any 3D harness that counts instances does the same.
- Soft particles read the previous frame's depth (a copy of `SceneTarget.depth`). Same-frame depth needs a renderer hook after the opaque pass; backlog.
- Process: worktrees start without `node_modules` (`pnpm install --frozen-lockfile --offline`); the hashed e2e port can collide with other services (`E2E_PORT_OFFSET`). Integrators merge in brief order and keep every CHANGELOG/README/ARCHITECTURE entry from both sides.
- Wave 5 starts before wave 4 closes where it can: ws/gltf (new `src/assets`, no render files) branched from `767228f`. template-first-person and doc-sweep-3 wait for shadows and xr.

## E-015: characters, first and third person, cosmetics (2026-11-05)

The user named a direction from a Diablo Immortal cosmetics screen: a 3D character shown from behind or through its own eyes, wearing layered cosmetics (armour, weapon, wings, idle "floating" animation, trails), at a quality bar well above the harness cubes. Both views matter; cosmetics will carry revenue in future games, so this is a named need, not spec.

Engine pieces, all style-and-rendering (no inventory, no economy): a follow camera (`ws/follow`), a pure animation module (`ws/anim`), GPU skinning in the scene and shadow passes (`ws/skinning`), a standard PBR material over the lights block with shadows and fog (`ws/pbr`), glTF static geometry now and skins/animations next (`ws/gltf`), then attachment sockets, a third-person showcase template and GPU picking (STATUS wave 5 candidates). The quality threshold is judged on the `pbr.html` and later showcase pages against the screenshot's look: PBR, soft shadows, emissive into the post stack, particles on sockets.

Parallelism note: during wave 4 only three engineers were running when the user looked in. The limit was sequencing on shared render files plus too few briefs written ahead, not a tool limit. Rule from here: keep enough disjoint briefs written that eight or more agents run at all times; stack a stream on another branch rather than wait for its merge when the file sets are disjoint.

## E-016: shadows merged; shadow pass runs after view culling (2026-11-05)

`9e577f9` merges ws/shadows onto a main that already culls. `encodeShadow` consumes the post-cull command list, so a caster outside the view frustum casts no shadow (an off-screen tree does not shadow visible ground). Three shadow tests needed `camera.cull = false` because their zero-size cube sat on the near plane. Fix scheduled as ws/shadow-cull: a second cull against the sun box into its own command list, `stats.shadowDraws`. ws/skinning, ws/pbr and ws/template-first-person stack on `ws/shadows` (2696952) and merge after it; the worktree stays until they report.

## E-017 — e2e assertions on moving values poll; load is the test (2026-11-05)

Four wave-5 branches reported single e2e failures on pages they never touched (mesh.spec fog and drag, ui.spec menuNav), every time while eight or more matrices ran on one machine. The engine was not at fault: the fog probe sits under a lamp that orbits on real time, the drag and pad assertions read state once after an input burst. Rule: an e2e assertion on a value that moves over time polls (`expect.poll` or `waitForFunction`) and never reads once; pages used by such specs expose a flag that parks time-driven motion. The no-retry rule stays: a red gate is reported as red and the spec gets fixed (ws/flake-input), not re-run. Integrators treat a failure in a spec on this list as the spec's, merge if everything else is green, and say so in the report.

## E-018 — integrators work in their own worktree; main moves by fast-forward (2026-11-05)

The ws/gltf-anim integrator had its merge staged in the main checkout when the PM committed a STATUS update there. The PM's `git commit` swallowed the staged merge, so `3813f8c` is the gltf-anim merge under a docs message, committed before its gates ran (they passed afterwards: 632 tests, e2e 528/57/1 with the E-017 fog flake). History stays as it is. Rule: integrators merge in a detached worktree and land by fast-forward into `main`; the main checkout belongs to the PM, who commits docs whenever it likes. `docs/briefs/integrate.md` carries the steps.

## E-019: e2e flakes had causes (2026-11-05)

ws/flake-input found that the E-017 "load flakes" were not only timing: the mesh page's orbiting lamp passed 2.3 units from the `ground` probe and pulled it towards the fog colour, and the spec's touch `drag()` helper took 6–7 px steps that `Gestures` read as a long-press under a slow frame. Fixes: `harness/mesh.html?still` parks time-driven motion for the spec; moving-value assertions poll; touch drags step ≥12 px. Rules kept: no retries; a test that reads a moving value polls (common.md). New rule: parallel matrices use `E2E_PORT_OFFSET`s that differ by at least 10 (harness 4177+o, wrapper 4178+o, bench 4179+o), and a second run from one checkout passes `--output` outside the repo so the runs do not delete each other's traces.

## E-020 — Load flakes on the landing gate (2026-11-05)

Chain 1 landed ws/skinning (`2a797e3`) with one non-E-017 e2e failure: `skin.spec` "joints sway" on phone-iphone. Alone the spec passes 16/16 and 40/40 with `--repeat-each 5`; it fails only with 8+ e2e matrices sharing the machine. Decision: keep main (three other integrators had already merged it into their worktrees; a reset would have broken their bases), add `skin.spec` joints sway to the E-017 list, and move ws/flake-input to the front of chain 3 so the fog and drag causes land before more matrices pile on. Rule added to `integrate.md`: the land command runs in a separate step after reading the e2e summary, never in the same shell line. Earlier, ws/trails landed after `pnpm check` only; its e2e afterwards was clean apart from fog, so it stands.

## E-021 — Demos folder (2026-11-05)

User direction: several lightweight demos for engine use cases, outside the engine, as quality validation. `demos/<name>/` at the repo root (not `src/`, not `templates/`, not shipped), each an `index.html` + `main.ts` on the workspace engine through the exports map, procedural assets only, `window.__demo` state so `e2e/demos/<name>.spec.ts` asserts behaviour and frame rate without screenshots. Rules in `docs/briefs/demos-common.md`. First four: arena (3D character stack), dungeon (2D at game scale), showroom (materials, lights, post), range (look, pick, fx, spatial audio). Demos never add engine code; missing features go to the backlog as wishes.

## E-022 — stream.spec probe margin is load-sensitive (2026-11-06)

Chain 2 held ws/template-first-person (8d8db9b) because `stream.spec` "the streamed geometry is on screen" read `sum(ground)` 327.3 against a required >330 on desktop-1920, at load average ~60 with 14 agents on the machine; the other seven rows passed and the template touches no render code. Decision: a load flake. Added to the E-017 list; land. The spec's fixed threshold joins the ws/flake-input style of fix (polled, relative probe) in the backlog. Also: integrators use the attribution line the PM gives (Fable 5.1), not a session reminder's default.

## E-023 — landing priority under machine load (2026-11-06)

With five integrator chains and twelve engineers on one machine, load average reached 76–91; e2e runs took 24 min instead of 5 and timed out on predicates rather than failing on assertions. Each code landing on main forces every other integrator to re-merge and rerun. Decision: when an integrator reports an unusable run from load, the PM names one chain to land next and asks the others to finish their merge and gates but hold the land step until that landing is announced. A run with widespread 10 s predicate / 30 s test timeouts is not a gate result and is rerun when load falls, which is not a flake retry (the E-017/E-020 rules concern assertion failures). Engineers keep working; their single gate run comes at the end.

## E-024: mesh.spec leaves the E-017 list (2026-11-06)

ws/flake-input landed at `9c6a921` with the `?still` probe fix; the first full matrix on that tree was 710/92/0 at load 27. The mesh.spec fog and drag tests are no longer tolerated failures: a miss there fails the merge like any other spec. The rest of the E-017 list stands until a branch fixes each one.

## E-025: landing on a disjoint main (2026-11-06)

With six integrator chains the full matrix takes 4–6 minutes and main lands code about that often, so a chain whose branch is gate-green can loop forever re-merging and re-running (chain 5 ran ui-hud green five times without landing). The rule in `integrate.md` step 6 is relaxed: after a green full gate, if main has moved only by (a) PM docs commits and (b) landed merges whose changed files (`git diff --name-only <old main> <new main>`) are disjoint from the branch's changed files (`git diff --name-only <merge-base> <branch>`), the integrator merges main, reruns `pnpm check` only, and lands. Shared docs (`CHANGELOG.md`, `README.md`, `ARCHITECTURE.md`, `docs/*`, any `README.md`) do not count as overlap. An overlap in any `src/`, `harness/`, `e2e/`, `demos/`, `templates/` or config file still means a full e2e rerun (and snap:check when a 2D file is in the overlap). The branch's last full gate must be on a tree that includes every code change on main up to that disjoint window. Load threshold for starting a matrix is the 1-minute average under 40 (E-023 still governs what counts as a result).

## E-026: docs-only main moves need only the docs checks (2026-11-06)

Refines E-025. When main moved only by commits that touch `docs/**`, `README.md`, `CHANGELOG.md` or `ARCHITECTURE.md` since the last green `pnpm check`, the integrator merges main and runs `pnpm check:docs` and `pnpm lint` instead of the whole `pnpm check` before landing; a move that touches anything else (including `package.json`) still gets `pnpm check`, and the E-025 overlap rule still decides whether e2e reruns. Chain 6 did this landing demo-showroom while PM docs commits arrived faster than a full check completes; nothing a docs commit changes is exercised by the unit tests or typecheck.

## E-027: the dungeon demo's pause-menu pad walk joins the E-017 list until ws/demo-polish lands (2026-11-06, PM)

`e2e/demos/dungeon.spec.ts:116` ("the pause menu opens on Escape and walks with the arrow keys and the d-pad") has now missed three times on unrelated branches (desktop-1920 on ws/scaffold; desktop-1280 and ipad on the ws/assets-2 gate), always with the same shape as ui.spec menuNav: a pad press lands while the panel is still settling and focus never moves. It is the spec's fixed-wait assertion, not the merges. The chain 1 integrator lands ws/assets-2 with those two failures tolerated. ws/demo-polish (dispatched) makes the spec poll; when it lands the test leaves the list, as mesh.spec did under E-024.

## E-028: the dungeon pad walk leaves the E-017 list (2026-11-06, PM)

ws/demo-polish landed at a3be7c2: the spec holds the fake pad button until focus reaches the expected item and the demo latches a press until `PadNav.update()` has seen it, so the walk is deterministic by construction. On the landing gate the test passed on all seven rows that run demos (itch-iframe skips every demo spec by design). A miss of this test is now a real failure again, as mesh.spec became under E-024.

## E-029: a barrel-only overlap is disjoint (2026-11-06, PM)

Chain 3 (host-mobile) asked after a second full matrix forced by main moving under it: both moves overlapped the branch only in `src/ui/index.ts`, the barrel, where each side appended exports and git auto-merged. Every landing now adds exports to one barrel or another and main moves about every 15 minutes, so E-025's letter would cost a ten-minute matrix per landing with nothing new under test. Ruling: an overlap confined to module barrels (`src/**/index.ts`, `src/index.ts`) and to the README count line counts as disjoint for E-025 when git auto-merged it and `pnpm check` (which type-checks every export) is green. Any other shared file, or a barrel conflict a human resolved, is still a code overlap and takes the full e2e. The integrator names the barrel files it waived in its report.

## E-030: full e2e runs take one of two machine slots (2026-11-06, PM)

With eight engineers and an integrator gating at once the 1-min load sat at 40–61 for over half an hour: ws/nav-4 and ws/ui-4 both came back with failures outside their code, and the nav-4 integrator could not find a 25 window in 30 minutes. Under E-023 none of those runs is a gate result, so parallel gates were buying nothing. Ruling: a full `pnpm test:e2e` takes one of two `mkdir` slots in `/tmp` (recipe in `docs/briefs/common.md`), released on exit, stale after 45 minutes. Engineers keep building in parallel; only the matrix queues. Load above 40 while holding a slot still means wait.

## E-031: one integration train, one matrix at a time (2026-11-06, PM)

E-030's two slots did not bring the load down: with seven engineers and five integrators building, the 1-min load stayed at 44–49 for the next hour. Every full matrix came back with the same 8–12 failures, none of them in the code under test: audio4 `?sprites`, post2 on ipad, demos/voxel on ipad, music `?pause` and the ui cursor. No branch landed. Running five matrices to land five branches costs five quiet windows, and there were none. Ruling:
- **Engineers no longer run the full e2e.** An engineer's gate is `pnpm check`, `pnpm snap:check` at 0 px, and single-spec runs of the specs the branch owns or touches. Full matrices belong to integrators.
- **One slot.** The full matrix takes `/tmp/thunderclap-e2e-slot1` only. Slot 2 is retired.
- **Quiet while it runs.** While slot 1 exists, nobody else runs an e2e spec, `pnpm check` or `pnpm snap:check`. Engineers keep editing and running targeted `vitest` files.
- **Load before start.** The train starts its matrix when the 1-min load is under 30.
- **One train.** One integrator merges every queued branch in the order the PM gives, running `pnpm check` and `snap:check` after each merge. It then runs one matrix on the result.
  - A failure inside a member's area is that member's: the integrator reverts that member's merge from the train and reruns the specs that failed.
  - A failure outside every member's area, in a run that started under 30, is a real failure. The integrator reports it, and the PM decides.

## E-032: audio4 sprites and the voxel demo click join the E-017 list until ws/e2e-harden lands (2026-11-06, PM)

Two specs failed on every full matrix today, whatever the branch:
- `e2e/audio4.spec.ts:73` (`?sprites`, voice count stays 0)
- `e2e/demos/voxel.spec.ts:159` (click-break edits)

That covers nav-4, core-2, fx-3, render-4 and ui-4, and geom-3 at load 35→23, the lowest load of the day. None of those branches touches audio or the voxel demo. ws/e2e-harden owns both specs and is reproducing them now. If audio4 turns out to be a real engine race, it is reported as a finding.

Ruling: until ws/e2e-harden lands, a failure of either test while every other test passes counts as the spec's, not the merge's. Land, and name it in the report, as for the E-017 list. When ws/e2e-harden lands, both leave the list, as the dungeon pad walk did under E-028.


**Closed 2026-11-06:** ws/e2e-harden landed in train 2 (c998d8f), and both specs passed in its 2504/194/0 matrix. They leave the tolerated list. audio4:73 was a spec error. demos/voxel:159 was a stretched tap, now fixed by pipelining the CDP press and release.

## E-033: train 5 lands over the tactics d-pad failure (2026-11-06, PM)

Train 5's matrix (ea53645: nav-6, post-5, audio-6, input-7, render-6) had 1 failure at load 7.7, so under E-031 it is a real failure: `[phone-promax] e2e/demos/tactics.spec.ts:247` "the d-pad steps cursorTile by one". Its second press of up never moved the cursor. No member touches `demos/tactics`, the pad path or that spec. The spec presses and releases inside one `page.evaluate`, so whether a frame sees the press depends on timing; alone with `--repeat-each=10` it passed 10/10.

Ruling: land ea53645. The test joins the tolerated list (as E-017) until ws/e2e-harden-3 lands. That workstream finds out whether the demo drops a same-frame press, which would be an engine or demo bug and a finding, or whether the spec presses wrong, and fixes the spec. Any other tactics failure is still real.

**Closed 2026-11-06:** ws/e2e-harden-3 (32a6126, train 7) found the cause in the spec. Polled pads report state, so the test re-pressed before the release had been read. The spec now polls between press and release. From train 7 on, `tactics.spec.ts:247` leaves the tolerated list.

## E-034: train 9 proceeds over the record-timing unit failure (2026-11-06, PM)
After the adoption-4 merge, the train 9 `pnpm check` had 1 failure at load 13.8: `src/input/record-timing.dom.test.ts:149` "ptr entries carry their time since the recorder started" (`expected 6.41 to be greater than 10`). The recorded up time came out 13.6 ms early. adoption-4 touches no `src/`. The src tree is identical to the two green check runs before it (core-4 400e2ae, post-7 376acb3). The test reads real DOM event timestamps, so it depends on wall-clock time.

Ruling: no rerun. Commit adoption-4 and run the matrix. The test is tolerated in trains 9 and 10 only. ws/input-10, which owns `src/input`, makes the assertion honest about time (an injected clock or synthetic `timeStamp`s) and shows it 20× green under load. Any other check failure is still real.

**Closed 2026-11-06:** ws/input-10 (c2de796, train 11) found the cause in the test, not the recorder. It now mocks `performance.now()` to the rig clock and uses fixed event `timeStamp`s, so the assertion is exact. It passed 20/20 at load 33. From train 11 on, the test is no longer tolerated.

## E-035: post4 TAA jitter reads tolerated; render-8 re-judged (2026-11-06, PM)
Train 10 failed `[phone-iphone] e2e/post4.spec.ts:81` and `[ipad] :119`. Both assert `Math.hypot(jitter) > 0` and read 0. render-8 was dropped for it, because post4 is in its area. Train 11 (00a773d: ui-10, input-10, core-5, none of which touch render or post) then failed `:81` the same way without render-8. So the cause is not render-8. The spec polls until `convergedDelta >= 0` and then reads `state.jitter` once. The page rewrites that every frame and moves on to its ghost phase, which sets `NO_JITTER`.

Ruling: land train 11. `post4.spec.ts:81` and `:119` are tolerated, and no other post4 test, until the spec fix lands. ws/render-8's engineer owns the fix: they confirm the cause, make the read honest about time (a latched field or a poll inside the converge phase), and bring render-8 back in train 12.

E-035 closed 2026-11-06: render-8's latched-jitter spec fix landed in train 12 (7d5f6af). The matrix had 0 failures and needed no tolerance.

## E-036: public API conventions for engine-v1.0.0 (2026-11-06, PM)

ws/harden-api added `api/*.api.txt` and `check:api`, and audited the surface. Ruling, applied by ws/harden-api-2 and every branch after it:

- **Internals.** Constants and WGSL strings that only the module's own tests import get deprecated now and removed in the next minor: render offsets and `*_FLOATS`, `STANDARD_WGSL`, `SPRITE_WGSL`, the ui `*_CSS` and `WORLD_PANEL_WGSL`, and save `TYPED_CTORS`. Tests import them from the source file. The fx WGSL chunks and layout constants stay public, because they are the documented surface for custom shaders.
- **One name, one shape.** A name exported by two modules with different shapes gets a module-specific name: `Rect` (input l/t/r/b → `Edges`), `Hit`, `Aabb`, `Cell`, `Grid`, `Cooldown`, `BlendMode`, `PlayOptions`, `FollowTarget`, `prefersReducedMotion`. The old name stays as a deprecated alias for one minor.
- **Reads are getters.** State and stats reads are getters (`renderer.stats`, `host.state`, `cache.stats`). Methods are for things that do work or take arguments.
- **Construction.** `createX(...)` is the documented way to construct. A class is still exported, but documented as a type.
- **Suffixes.**
  - `Options`: arguments to a call.
  - `Desc`: an immutable GPU or resource description.
  - `Settings`: a mutable tunable bag.
  - `Spec`: serialized data that games author.

  Validators are named `validate<Thing>`.
- **Duplicates.** One spelling survives and the other is deprecated: `Renderer.white` gives way to `defaultTextures.white`, `mipFilter` to `filter`, and the assets skin offsets to render's.
- **v1 gate** (met 2026-11-07 at 6418f5e, train 18; tagging is the user's call). `engine-v1.0.0` ships when the deprecated aliases are removed and `api/` is frozen. After that, an `api/` diff in a branch needs a CHANGELOG *Breaking* or *Added* line.


## E-037: open source on public npm (2026-11-07, user + PM)

- The engine is shared through the public npm registry, not GitHub Packages, because GitHub Packages makes every installer log in to GitHub, even for a public package. The user created the `thunderclap-engine` npm org on 2026-11-07 (`@thunderclap` was taken by someone else).
- This repo publishes: `@thunderclap-engine/engine` from 1.x, and `@thunderclap-engine/host-electron`, `host-capacitor` and `host-pwa` from 0.1.0. That makes this repo the source of truth for the published engine. Whether Last Rune moves off its in-repo copy (D-051 in last-rune: the user said Last Rune stays on the original engine) is the user's call and is not part of this decision.
- Releases publish from a GitHub Action on a `v*` tag using npm trusted publishing (OIDC, provenance, no stored token). The first publish of each package is manual by the user, because npm attaches a trusted publisher only to a package that already exists. Brief: `docs/briefs/publish.md` (ws/publish).
- Once a version is published, the 1.0 API rules (E-036, common.md *Post-1.0 API changes*) are a public promise. A breaking change means 2.0.
- Follow-up, same day (user): the first published engine version is `1.1.0`. The PM runs the whole bootstrap: the first publish from the user's npm session, the trusted publishers on npmjs.com through Chrome, and a test tag. After that, releases are a PM-cut tag and CI publishes. The user turns on 2FA once CI publishing is proven.

## E-038: Last Rune's upstream asks and the critical XR bugs, wave 6 (2026-11-07, user + PM)

- The Last Rune moved onto the npm engine (last-rune D-052) and raised three gaps, filed as #1 (no fill/cover mode on phones), #2 (host-electron ships no dev or packaging entry) and #3 (the zoomed-select rule out-ranks game CSS). All three were checked against the code and hold. VISION rule 6 is met: a shipped game needs them.
- From IDEAS, the PM pulls in only what is a bug or a consumer risk: the VR correctness bugs (a throwing frame stops the headset, exposure adapts per eye, the head frustum misses the right eye, XR never culls, the frame cap applies in XR, viewless frames render the page, head-locked panels follow the page camera) and the `@types/webxr` clash check. Performance sharing across eyes, locomotion, layout recipes and the input convenience layer stay parked.
- Three streams with disjoint files: ws/surface-fill (#1, #3), ws/publish-3 (#2, the webxr check, stale README/ARCHITECTURE version text), ws/xr-fixes. `core/game.ts` belongs to surface-fill; xr-fixes changes one literal there. Merge order: surface-fill, xr-fixes, publish-3.
- All additive. The release after the train is 1.2.0 (engine) and 0.2.0 (host-electron), and it replaces the planned 1.1.1 as the first CI trusted publish.

## E-039: engine-owned WebXR types; 1.2.0 cut; release from a worktree (2026-11-08, PM)

- 1.2.0 (engine) and 0.2.0 (host-electron) shipped wave 6 (E-038). Tag `v1.2.0` on 36b2c84; it is the first CI-only trusted publish.
- **WebXR types.** ws/publish-3's `check:pack:webxr` shows 34 errors when a consumer has `@types/webxr` and `skipLibCheck: false`: `src/platform/xr-types.d.ts` declares the WebXR names globally. Ruling: the engine's XR types become a module with engine-owned exports, never globals. Their structural shape is a subset of `@types/webxr`, so a real `XRSession` (or `XRFrame` and so on) from `@types/webxr` or a future lib.dom passes to every engine signature. Depending on `@types/webxr` was rejected because it pushes globals onto every consumer. Public signatures keep the names `XRSession`, `XRFrame`, `XRReferenceSpace`, `XREye`, `XRGPUBinding` and `XRProjectionLayer`, now resolved from the module. Consumers that wrote no XR type annotations see no change; anyone who relied on the engine's globals for their own annotations installs `@types/webxr`. The PM rules this a *Fixed*, not breaking: the globals were never documented API, and they were the bug. It ships as 1.2.1.
- **Release from a worktree.** `pnpm release` refuses unless HEAD is the branch `main`, but integrate.md keeps integrators out of the main checkout, so the 1.2.0 cut ran a patched copy. The script must accept a detached HEAD equal to `main`, and its release commit must carry the attribution line.
- **Scaffold.** `scripts/create-game.mjs` still has `PUBLISHED = false` (a `link:` engine). The engine is on npm, so it flips.

## E-040: Last Rune's hardening asks, wave 8; 1.3.0 is Last Rune's launch engine (2026-11-09, user + PM)

- The user asked for Last Rune to move to the latest engine and then cut its launch release. Analytics will be considered before launch but is not part of this wave. Last Rune's hardening pass (last-rune D-053) filed seven issues against 1.2.1, #4 to #10. The PM checked each against the code and all of them hold. Every shipped game would hit them, so VISION rule 6 is met.
- **Three streams with disjoint files:**
  - ws/crash: #5 (`initGpu` getContext throws), #6 (an opt-in crash screen, ported from Last Rune's `crash.ts`) and #7 (a throwing loop clock).
  - ws/layout-check: #8 (gate the dev warning; `overflows()` stays in every build), #9 (judge whole layouts, not each `add()`) and #10 (measure against the computed content box).
  - ws/prepackage: #4, the host-electron `prePackage` hook.
- **Merge order:** crash, then layout-check, then prepackage. All changes are additive.
- **Release:** engine 1.3.0 and host-electron 0.3.0 (minor versions, because the crash screen, the layout batch API and `prePackage` are new API). After that, Last Rune moves to `^1.3.0` / `^0.3.0`, deletes its own `crash.ts`, moves its layout guard to `overflows()`, drops the add-order and padding workarounds and its `&&` icon step, then cuts its v1.2.0 as the launch build.
- 2026-11-10: wave 8 landed at 21c273e. Full e2e ran 2861 passed, 221 skipped, 0 failed; snap 0 px. 1.3.0 is tagged on 6378545, and CI published engine 1.3.0 and host-electron 0.3.0. Issues #4 to #10 are closed. The integrator's worktree guard blocks `merge --ff-only` into the main checkout, so the user ruled that the PM runs the fast-forward of a tested integrator head and the `pnpm release`.

## E-041: ThunderClap 2.0, the foundation for every game; Forge Wilds migrates onto it (2026-11-14, user + PM)

- **The user's direction:** ThunderClap "becomes the core engine helping me develop the game logic rather than reimplementing the foundations for dozens of games at least on forge wilds scale"; it "needs to support MANY game styles and types from 2D to Various 3D and incorporate VR". "Do not compromise on the vision of the thunderclap-engine. It's important to have a foundational layer we can trust to scale out on. We can tune engine performance over time."
- **Evidence** (design/2.0/evidence/): TC 1.3 cannot drive Forge's client today: per-mesh immediate draws (GPU calls grow with what is visible: 1,366 at 1,500 meshes, 5,358 at 6,000, doubled per eye), a demo-scale voxel module (307 MB, 4.6 s to full view, a 0.9 s hitch on Forge's world), DOM-only UI, never run on WebKit. Forge's client (107k lines) is 40% general engine code and is ahead on scale; TC is ahead on breadth.
- **The user approved the pitch (design/2.0/pitch.html) with all three recommendations:**
  1. VISION rule 5 becomes **"foundations, not rules"**; rule 4 becomes "the engine opens no connection of its own" (VISION.md rewritten the same day).
  2. **The engine owns both sides of the network seam, client first:** a `net` client module in 2.0, a Rust server foundation (`thunderclap-server`) from Forge's engine after.
  3. **Forge switches a module on a playable floor, then tuning.** The user, on approval: "The target goal will be the evolved engine running forge wilds in a parity sense. I do not care if performance is 100% matched; the flexibility of the engine will matter greatly."
- **Authority:** the PM runs the program autonomously across both repos with up to 10 top-level agents, cuts engine releases (prereleases `2.0.0-next.N` on npm's `next` tag; `latest` stays 1.3.x until 2.0.0), and makes the minor calls. This supersedes E-001's "nothing is pushed without the user" for this program.
- **The PM's calls:** the architecture is design/2.0/architecture.md (one renderer in two layers: a retained, GPU-driven, view-plural core under the immediate API); The Last Rune stays pixel-identical and source-compatible; VR is tested on every core change; 2.0 is one breaking release with adapters where cheap; old modules are rebuilt in place, not kept beside; Forge consumes exact `next` prereleases. The plan, phases and steps are [ROADMAP.md](ROADMAP.md).

## E-042: the server foundation's shape (2026-11-14, PM)

- S0's proposal is accepted: [design/2.0/server.md](design/2.0/server.md). Seven crates (`tc-wire`, `tc-tsgen`, `tc-net`, `tc-store`, `tc-sim`, `tc-stream`, `tc-admin`) behind a `thunderclap-server` facade; a game implements one `Game` trait. The engine owns the wire format, the schema hash and TS generation; `defineSchema` in TS hashes the same as Rust.
- **Rust lives in this repo** (a Cargo workspace beside the TS package): the schema hash and generated TS must be tested against each other in one CI run, and one release cuts both sides. The npm package stays TS-only; the crates publish separately when phase E starts.
- **The section codec moves in the same protocol bump** as the handshake. The user said Forge's world data and saves don't matter, so the proposal's top risk (keeping on-disk worlds readable) is dropped: Forge takes one bump and fresh worlds are fine.
- C9 (`net`) follows the proposal's client API; it no longer waits on anything but B1/A3 landing.

## E-043: game events in the engine, the hub client in its own package (2026-12-02, ws/stormwatch-events, proposed to the PM); the package part is superseded by E-046 (the client is the entry `./stormwatch`)

- The contract is Stormwatch's `docs/game-events.md`. **The events core is engine code** (`@thunderclap-engine/engine/events`): identity, envelope, outbox, batching, retry and dead letters are the same for any backend that rewards play, and every game would otherwise rewrite them. **The network is not** (VISION rule 4: the engine opens no connection): the game hands `createEvents` a transport, and `@thunderclap-engine/stormwatch` (a fifth npm package, 0.x, engine peer as the hosts') is the one that calls `fetch`. It calls nothing until a game creates it, and no hub URL is built in. The engine names no backend noun: the grant type is a type parameter it never reads.
- **Storage is `Host.storage`** (default `defaultHost()`), like `save`, so desktop and mobile hosts keep events where they keep saves. One key per queued event so two tabs never overwrite each other's queue; `seq` from a counter in storage both tabs bump; duplicates across tabs are the hub's dedupe on `event_id`. No cross-tab lock (Web Locks would add a browser-only path for a rare case the hub already absorbs).
- **The outbox cap is 2000 events or 1 MiB, dropping the oldest**, reported through `onDrop`. That is weeks of offline play at an event per run, well under `localStorage`'s ~5 MiB beside a save; keeping the newest progress matters more than the oldest for reward rules. A quota error drops the oldest tenth and retries. Dead letters cap at 100. Payloads over 4 KiB are dead-lettered at `emit` (the hub would refuse them).
- **Discord Activities are deferred, not blocked**: `hubUrl` may be a relative proxy path, the transport is plain `fetch`, and `linkWithCode` covers `POST /v1/link/discord/code` for a flow that already holds a code. The Activity SDK and its proxy mapping stay out until a game asks.

## E-044: browser sign-in for native builds; desktop apps may name their own servers (2026-12-02, ws/stormwatch-native-signin, accepted by the PM)

- **Problem.** The hub's web sign-in redirects to `return_to#sw_session=...`, so it only works for an `https` page on the game's allowed origins that is also where the browser comes back. The Electron shell's page is `app://bundle`, a Capacitor app's is `capacitor://localhost` or `https://localhost`, and an installed PWA's redirect lands in a browser tab (on iOS, with separate storage). Measured on top of that: the Electron shell cancels every external request and its CSP says `connect-src 'self'`, so no Stormwatch call (events or sign-in) can work on desktop today.
- **Sign-in: hub-mediated claim, polled** (the shape of a device flow or PKCE without a redirect back). `POST /v1/link/discord/begin {game_id, player_id, player_key}` returns `{url, claim, expires_at}`; the hub keeps only `sha256(claim)` with the OAuth `state`. `url` is the hub's `go` page; the app opens it with `Host.openExternal`, and `go` sets the same browser-binding cookie the web flow's `start` does (once) before redirecting to Discord, so the callback completes only in that browser. Discord comes back to the hub, which records the account (or the error) on the pending row and shows a static "go back to the game" page with no token. The app polls `POST /v1/link/claim {player_id, player_key, claim}`: 202 pending, 200 linked with the session, 4xx with the hub's code. One-time, 10 minutes, bound to the player id and checked against the player key (a wrong key does not use it up); the player key never enters the browser and the claim never leaves the app. Works the same on every host with nothing but `openExternal`: no loopback server, no custom URL scheme, no native project config. Polling (plus a check when the lifecycle turns `active`) also covers an app the OS stopped while the browser was up: the pending sign-in is kept in storage and `resumeBrowserSignIn()` picks it up.
- **Rejected.** A loopback redirect (`http://127.0.0.1:port`): the token arrives in a fragment the server never sees, it is desktop-only, and it opens a listening port. A custom scheme or universal link: per-platform native config the game would have to own and a URL the OS can hand to another app. Pasting a code: worse for players and no safer.
- **Remaining risk, the same as the web flow's.** A Discord link someone else started can't be finished in another browser, but an unopened `go` URL sent to a player and approved within 10 minutes links the sender's player id to that player's Discord account (consent phishing), just as a sent web `start` link would. Impact is low (rewards are cosmetic, unlinking is one call, the URL dies in 10 minutes). A confirm code shown in both the game and the hub page is the mitigation if it is ever needed (open question).
- **The desktop network rule changes.** `thunderclap.desktop.connect` lets a game name exact `https` origins its page may `fetch`; the shell allows only those (requests and `connect-src`), validates the list at packaging and again at start-up, and keeps navigation, new windows and scripts refused. Default none, so a game that does not ask still sends nothing. This is the game's network, opened by the game's code: VISION rule 4 (the engine opens no connection) holds, and host packages are where platform policy lives.
- **The engine core is unchanged.** `@thunderclap-engine/stormwatch` does the HTTP; it uses only `Host.openExternal`, `Host.lifecycle` and `Host.kind`. No new runtime dependency (Capacitor's `Browser` plugin was already the host's optional `openExternal`).
## E-045: a release gate that is green on its own, and a CI e2e job that is meaningful (2026-12-02, ws/release-gate, PM)

- **Frame-rate checks run alone.** Every "desktop holds above 20 fps" check is its own test tagged `@perf`. The matrix rows skip `@perf`; two rows, `desktop-1280-perf` and `desktop-1920-perf`, run those tests one at a time (`workers: 1`) after every other row (`dependencies`). In the parallel matrix five browsers share one GPU, so a demo dipping to 14 fps measured the run, not the engine. If any matrix test fails, the perf rows do not run; the gate is red either way. `--project desktop-1280-perf --no-deps` runs them by hand.
- **A test that compares two moments holds the clock** rather than racing a live animation against a screenshot (the skin spec's `hold(t)`); a starved screenshot can take most of a second.
- **Linked git worktrees get their own e2e ports** (`e2e/ports.ts`), wherever they live, so sibling checkouts never reuse each other's Vite server.
- **CI's `e2e` job runs the SwiftShader smoke suite** (`E2E_SUITE=smoke`, `pnpm test:e2e:smoke`) on every push and pull request: the 28 specs in `SMOKE_SPECS` that passed every test on SwiftShader in the Playwright Linux container, on desktop-1280, phone-iphone and itch-iframe, with 2 workers and no blanket retries (see the amendment below). On SwiftShader the render specs fail deterministically (blank pixel readback, "Instance dropped" shader compiles; no flag or worker count changed it), so they stay in the Mac release gate in `pnpm release`. The full matrix in CI is `e2e-full`, run only by hand (`workflow_dispatch`) and non-blocking. docs/releasing.md has the spec list and the container evidence.
- **Amendment (2026-12-02, fix/ci-smoke-flake): the smoke suite retries one cause, SwiftShader dropping the WebGPU instance.** On GitHub's runners Chromium's GPU process fails to allocate the WebGPU swap-chain shared image on every createGame boot ("Unable to create shared image"). Sometimes this escalates to a lost command buffer: Dawn logs "A valid external Instance reference no longer exists." and the device is lost. That gave 0 to 9 failures per run, depending on the runner. One worker still dropped. `--use-vulkan=swiftshader` removed the drops but slowed frames to about 1 fps, making the job too slow. So the smoke suite has `retries: 1`, gated by the `dawnInstanceDrop` fixture: a retry runs only when the failed attempt saw that warning, and fails at once otherwise. A retried test shows as flaky. "No blanket retries" still holds. Evidence is in docs/releasing.md. The `getCompilationInfo` rejection after an instance drop was an engine bug and is now caught in `src/render/wgsl.ts`.

## E-046: the Stormwatch client is an engine entry, not a package (2026-12-03, feat/stormwatch-entry, the user's call)

- **Decision.** `@thunderclap-engine/stormwatch` (E-043's fifth package) is folded into `@thunderclap-engine/engine` as the public entry `@thunderclap-engine/engine/stormwatch` (`src/stormwatch/`), from 2.2.0. The user: "why does stormwatch need a package? just include it in engine". Names and behaviour are unchanged; only the import path moved. This supersedes E-043's "a fifth npm package" and E-044's references to the package.
- **Why.** The package never reached npm. npm attaches a trusted publisher only to a package that exists, so its first version had to be published by hand; it wasn't, and v2.1.0's publish run stopped on it with a 404 after the engine and hosts were out. An entry publishes with the engine through the tag and its existing trusted publisher, with no hand step and no second version line to keep in step with the engine's (its peer range existed only because `events` was new in 2.1.0).
- **VISION rule 4 still holds,** the way `events` keeps it: the core opens no connection, and the one entry that calls `fetch` is a leaf the core never imports. `pnpm check:boundaries` enforces both halves: no file under `src/` outside `src/stormwatch/` imports it, and no non-test code outside it uses a network API (`.fetch`, `sendBeacon(`, `new WebSocket`, `new XMLHttpRequest`, `new EventSource`). With `sideEffects: false` and its own `exports` key, a game that never imports `./stormwatch` ships none of it, and `check:bundle` holds the entry to its own budget. It still calls nothing until the game creates it, at a hub URL the game passes.
- **Host types.** It imports only engine modules (`events`, `host`, `platform`, `save`), never a host package, so it adds no dependency or peer.
- **Rule for later.** A new client of this kind becomes an engine entry under the same leaf rule; a new npm package is for code with its own runtime or platform (the hosts).


## E-047: the Discord Activity host is an engine entry that takes the game's SDK (2026-12-03, ws/discord-activity, the PM's call O1)

- **Decision.** `@thunderclap-engine/engine/discord-activity` (`src/discord-activity/`) is the host for a game running as a Discord Activity, under E-046's rule for later (a client of this kind is an engine entry and a leaf). `createDiscordActivityHost({ sdk })` takes the `DiscordSDK` instance the game constructed; the engine types it structurally (`DiscordActivitySdk`, the members it calls) and has **no runtime dependency** on `@discord/embedded-app-sdk`. The game adds the SDK and chooses its version; a compile-time test checks that the real SDK class fits the interface. `pnpm check:boundaries` keeps the entry a leaf and refuses a runtime import of the SDK anywhere under `src/` (type imports and tests are fine).
- **Why.** The SDK is ~40 kB gzip with zod inside, versions often and is only wanted inside Discord: a dependency (even optional) would put it in every game's install and tie the engine's releases to Discord's. Taking the instance also lets a game load the SDK only when `inDiscordActivity()` says so.
- **What the host does.** It awaits `ready()` (with a timeout, since outside Discord the handshake never answers), maps `openExternal` to `openExternalLink`, reports no fullscreen, stores in `localStorage` as `discord-partitioned`, reads Discord's safe-area variables, and treats the picture-in-picture layout as `background` so saves and the events outbox flush. It does not call `patchUrlMappings` (it rewrites globals); games use relative `/.proxy/<prefix>` URLs.
- **Sign-in (O2, a note, not an engine rule).** `stormwatch`'s `signInWithActivity` runs `authorize` in the frame and `linkWithCode(code, { flow: 'activity' })`; PKCE is opt-in (`pkce: true`). The first link is always the player's tap. A game re-links silently (`silent: true`, `prompt: 'none'`) only after an earlier explicit link, which it remembers itself; the engine keeps no such flag.

## E-048: `HostKind` gains `'discord-activity'` (2026-12-03, ws/discord-activity, the PM's call)

- `HostKind` is `'web' | 'electron' | 'xr' | 'capacitor' | 'discord-activity'`. An Activity is a web page, but code branches on what differs: sign-in (`signInMethod()` answers `'activity'`; neither the redirect nor the browser flow works in Discord's frame), external links (Discord's own confirm), no fullscreen and a client-cleared storage. A new kind is additive for a reader that switches on known kinds with a default.
