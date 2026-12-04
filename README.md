# ThunderClap Engine

A WebGPU game engine for the browser, written in TypeScript. It renders 2D and 3D with raw WebGPU, runs on desktop, tablet, phone and VR headsets, and has no runtime dependencies.

<p align="center">
  <img src="docs/media/last-rune.gif" alt="The Last Rune running on ThunderClap: title screen, the machine hall, then gems placed in a stone altar carry a lightning bolt to the gauge at exactly full charge." width="640" />
  <br />
  <sub><a href="https://mandalorian007.github.io/last-rune/">The Last Rune</a>, the first game built on ThunderClap</sub>
</p>

## Contents

- [What it is](#what-it-is)
- [Quick start](#quick-start)
- [Your first game](#your-first-game)
- [Guides](#guides)
- [Modules](#modules)
- [Testing](#testing)
- [Status](#status)

## What it is

`@thunderclap-engine/engine` knows nothing about any game. A game supplies its scenes, rules and art; the engine supplies the canvas, the frame loop, rendering, post-processing, input, UI, audio, saves and the page lifecycle. [docs/VISION.md](docs/VISION.md) says what ThunderClap is for and where it is going.

### Features

Each line names where to start and links its guide or reference. [docs/OFFERING.md](docs/OFFERING.md) has the longer list.

**Start and run**

- **One boot call.** Canvas, renderer, post, particles (opt-in), input, overlay, audio, save, host and a fixed 60 Hz loop in one ctx: `createGame(opts)` ([Getting started](docs/guide/getting-started.md#the-shape-of-a-game)).
- **Client mode** for a server-authoritative game: no save, the loop runs once per rendered frame: `createGame({ sim: false })`, `ctx.hooks.frame` ([Getting started](docs/guide/getting-started.md)).
- **Every page it runs in.** A top-level tab, a cross-origin iframe (itch.io), Electron, Capacitor and an installable PWA: `Host`, `createWebHost`, `@thunderclap-engine/host-electron`, `@thunderclap-engine/host-capacitor`, `@thunderclap-engine/host-pwa` ([Ship it](docs/guide/getting-started.md#ship-it), [host](src/host/README.md)).
- **Page lifecycle.** Hiding stops the loop and flushes the save; device loss shows a reload screen: `ctx.hooks.hide`, `ctx.hooks.deviceLost` ([platform](src/platform/README.md)).

**Render**

- **2D and 3D on one renderer.** HDR colour and emissive targets, instanced sprites and meshes, one instance format: `frame.sprite`, `frame.mesh`, `Transform` ([2D guide](docs/guide/2d-game.md), [3D guide](docs/guide/3d-game.md)).
- **Cameras.** `Camera.ortho2d` by default, `Camera.perspective` with depth, split views and stereo: `renderer.render(frame, camera, target)` ([render](src/render/README.md)).
- **Materials in your own WGSL.** A prelude gives you the lights, shadow and fog: `renderer.createMaterial({ label, wgsl })`, `materialPrelude` ([2D guide](docs/guide/2d-game.md#write-your-own-shader)).
- **Lights, shadows and fog.** Ambient, a sun with a shadow map, 16 point and 8 spot lights, layer masks: `frame.lights` ([3D guide](docs/guide/3d-game.md#add-lights)).
- **PBR.** The glTF metallic-roughness material, with normal maps and skinning: `createStandardMaterial` ([3D guide](docs/guide/3d-game.md#use-pbr-materials)).
- **Skinning.** GPU skinning in the scene and shadow passes: `VERTEX_LAYOUT_SKINNED`, `SkinPalette`, `skinPose` ([Characters](docs/guide/characters.md)).
- **LOD and culling.** Per-mesh bounds, frustum culling and level selection by screen size: `mesh.bounds`, `MeshLod`, `selectLod`, `InstanceList` ([3D guide](docs/guide/3d-game.md#keep-it-fast-with-lod)).
- **2D kit.** Tile layers, flipbooks, parallax and a follow camera: `createTileLayer`, `Flipbook`, `createParallax`, `createFollow2D` ([2D guide](docs/guide/2d-game.md#build-a-tile-map)).
- **Textures.** Images, texture arrays with GPU mips, KTX2: `loadTexture`, `loadTextureArray`, `uploadKtx2` ([render](src/render/README.md)).

**Post and FX**

- **Post stack.** Bloom, tone map, grade, vignette, god rays, mist, AO, depth of field, TAA, SSR, motion blur, auto exposure and finishing passes, with quality tiers: `ctx.post` (`PostStack`), `postQualityFor` ([Style and post](docs/guide/style-and-post.md)).
- **GPU particles.** 2D or world space, soft, lit, with sprite sheets, forces, collision and effect files: `ParticleSystem`, `createEffect` ([2D guide](docs/guide/2d-game.md#particles), [fx](src/fx/README.md)).
- **World FX.** Sky, water, trails, decals, billboards and debug lines: `Sky`, `Water`, `Trail`, `Decals`, `createBillboards`, `createDebugDraw` ([Style and post](docs/guide/style-and-post.md#sky-and-water)).

**Content**

- **glTF 2.0.** Meshes, materials, skins, animations, morph targets and common extensions: `parseGltf`, `loadGltf` ([3D guide](docs/guide/3d-game.md#load-a-gltf-model), [assets](src/assets/README.md)).
- **Typed asset loading.** A manifest, a progress bar and a cache: `defineManifest`, `createBundle`, `createAssetCache`, `packAtlas` ([assets](src/assets/README.md)).
- **Part models.** Machines, creatures and props built from a part tree and a material table, animated by state channels in the shader: `compileModel`, `createModelScene` in `@thunderclap-engine/engine/models` ([models](src/models/README.md)).
- **Procedural geometry.** Boxes, spheres, capsules, heightfields and more: `box`, `sphere`, `createHeightfield` in `@thunderclap-engine/engine/geom` ([geom](src/geom/README.md)).
- **Collision.** A static collider and capsule or circle sliding: `createStaticCollider`, `slide`, `slide2` ([geom](src/geom/README.md)).
- **Voxel worlds.** Streamed sections meshed in Workers with AO, sky and block light, drawn as GPU-culled core sets, with a block-picking ray: `createVoxelGrid`, `createVoxelWorld`, `feedVoxelGrid`, `raycastVoxels` ([3D guide](docs/guide/3d-game.md#voxel-worlds), [voxel](src/voxel/README.md)).
- **Navigation.** Grids, navmeshes, A*, flow fields and crowds: `createNavGrid`, `findPath`, `bakeNavMesh`, `createCrowd` ([nav](src/nav/README.md)).
- **Animation.** Clips, a mixer, an animation graph, IK, retargeting and springs: `AnimationMixer`, `createAnimGraph`, `twoBoneIk`, `retargetPose` ([Characters](docs/guide/characters.md), [anim](src/anim/README.md)).
- **Sockets.** A transform that follows a joint, for hats and swords: `attachTransform` ([Characters](docs/guide/characters.md#attach-a-sword-to-the-hand)).
- **Tweens.** Easing, sequences and springs: `createTweens` ([tween](src/tween/README.md)).

**Input**

- **One action map** over keyboard, mouse, touch, pen and gamepad: `createGame({ input: { bindings } })`, `ctx.input.pressed` ([Input](docs/guide/input.md)).
- **Gestures.** Tap, double tap, long press, pan, drag and pinch, and a loupe for small targets: `ctx.gestures`, `input.magnify` ([Input](docs/guide/input.md#gestures)).
- **Picking.** Every pointer is a ray; test it against planes, boxes or meshes: `ctx.pointers`, `meshTester` ([Input](docs/guide/input.md#pick-things-with-pointer-rays)).
- **First and third person.** Pointer lock, touch zones, sticks and a follow camera: `createLook`, `Follow`, `createTouchZones` ([Input](docs/guide/input.md#first-person-look), [Characters](docs/guide/characters.md#follow-the-character-with-the-camera)).
- **Record and replay.** Record a session and run it back tick for tick: `createGame({ input: { record, replay } })`, `ctx.replay(rec)` mid-session, `createInputPlayback` ([Input](docs/guide/input.md#record-and-replay-a-session)).
- **WebXR.** Enter VR, render each eye through the post stack, controllers and hands as rays: `createGame({ xr })`, `ctx.xr.enter()` ([VR](docs/guide/xr.md)).

**UI, audio and plumbing**

- **DOM overlay in layout regions** for phone, tablet and desktop, with safe areas and text scale: `ctx.ui`, `ctx.ui.layout`, `LayoutSpec` ([UI and HUD](docs/guide/ui-and-hud.md)).
- **HUD widgets.** Meters, orbs, rings, a compass, a minimap, a reticle, slots and floating numbers: `ui.meter`, `createOrbMeter`, `ui.minimap`, `ui.floats` ([UI and HUD](docs/guide/ui-and-hud.md#hud-widgets)).
- **World UI.** DOM anchored to world points and panels in 3D or VR: `ui.anchors(() => camera)`, `createWorldPanel` ([UI and HUD](docs/guide/ui-and-hud.md#pin-dom-to-the-world)).
- **Audio.** Buses, a synth, sound recipes, music stems, spatial voices and zones: `ctx.audio`, `createMusic` ([audio](src/audio/README.md)).
- **Saves.** Versioned, schema-checked slots with migrations: `createSaveStore`, `s`, `createSlotManager` ([Testing your game](docs/guide/testing-your-game.md#test-the-save-schema), [save](src/save/README.md)).
- **Analytics.** Typed, batched events to a sink you supply: `createAnalytics` ([analytics](src/analytics/README.md)).
- **Game events.** Events that must arrive exactly once (rewards, progress), kept in an outbox across reloads and offline play and sent through a transport you supply: `createEvents` ([events](src/events/README.md)); `@thunderclap-engine/engine/stormwatch` is the Stormwatch transport and sign-in ([README](src/stormwatch/README.md), [guide](docs/guide/game-events.md)).
- **Discord Activities.** The same web build inside Discord: `createDiscordActivityHost({ sdk })` from `@thunderclap-engine/engine/discord-activity` wraps the game's own Embedded App SDK instance as a `Host`, and Stormwatch signs in with the code Discord gives in the frame ([README](src/discord-activity/README.md)).
- **Networking.** Sessions, live queries, prediction and interpolation over a transport you supply: `createNet` ([net](src/net/README.md)).
- **i18n.** String tables, plurals through `Intl`, a runtime locale swap: `createI18n` ([i18n](src/i18n/README.md)).
- **Test kit.** A fake host, a fixed clock and a fake GPU for a game's unit tests: `@thunderclap-engine/engine/testing` ([Testing your game](docs/guide/testing-your-game.md), [testing](src/testing/README.md)).

### Requirements

- A WebGPU browser: Chrome or Edge 113+, or Safari 26+ (including iOS and iPadOS).
- To develop: Node 22 or newer and pnpm (the version is pinned in `package.json`).

### Design rules

1. **No game nouns.** Code joins the engine only if a shipped game uses it, the next game plausibly would, and its API names nothing from that game.
2. **One direction.** Games import the engine; the engine never imports a game.
3. **No runtime dependencies.** WebGPU is the only renderer.
4. **Browser-only storage.** Saves go through `Host.storage`, which is `localStorage` on the web. The engine makes no network calls.
5. **Seams, not speculation.** Each capability arrives with the game that needs it (VISION rule 6). 3D and XR came through seams the 2D engine already had (`Surface`, `Camera`, the frame loop, `Host`, `PointerSource`): `XrSurface`, an XR host and `createGame({ xr })` plug into them, and the 2D path stays pixel-identical.

## Quick start

### Install

The engine is on npm. Add it to any Vite (or other ESM bundler) project:

```sh
pnpm add @thunderclap-engine/engine
```

It ships ESM JavaScript and `.d.ts` files with no runtime dependencies. The hosts are separate packages: `pnpm add @thunderclap-engine/host-electron`, `@thunderclap-engine/host-capacitor` or `@thunderclap-engine/host-pwa`. The type declarations use the browser's WebGPU types (`GPUDevice`, `GPUTexture`). TypeScript 7's DOM lib has them. If your TypeScript reports `Cannot find name 'GPUDevice'`, run `pnpm add -D @webgpu/types` and add `"@webgpu/types"` to `compilerOptions.types`.

### Start from a template

`pnpm create-game` copies a template into a folder of its own, with the engine linked to your clone of this repo:

```sh
git clone https://github.com/Mandalorian007/thunderclap-engine.git
cd thunderclap-engine
pnpm install
pnpm create-game ../my-game          # the puzzle template; --list shows all five
cd ../my-game && pnpm install && pnpm dev
```

Open `http://127.0.0.1:5173`. This is the puzzle template running:

<p align="center">
  <img src="docs/media/quick-start-puzzle.png" alt="The puzzle template in a desktop browser: a 4×4 board of face-down tiles under a glowing cursor, a moves and pairs counter at the top and a New game button." width="640" />
</p>

Pick another template with `--template <name>`:

| Template | Start here if you want |
| --- | --- |
| `puzzle` | a 2D board game: one scene, pure rules with tests, a versioned save, a HUD laid out on every screen |
| `platformer` | a 2D action game: tile maps, a flipbook player, parallax, a follow camera, touch zones, a pause menu, sounds |
| `first-person` | a 3D world you walk through: `Look`, Worker-built chunks, a sun with shadows, fog, weather, world labels |
| `third-person` | a 3D character game: a skinned, animated hero, a follow camera, sockets, foot IK, PBR, enemies with health bars |

The new folder is a standalone project with `@thunderclap-engine/engine` as a dependency. Each template ships a `CLAUDE.md` that names the engine concepts it uses. `--engine <spec>` points it at another copy of the engine (`"github:Mandalorian007/thunderclap-engine"`, `link:../engine`), `--dry-run` prints the plan, and a non-empty folder needs `--force`. [Getting started](docs/guide/getting-started.md) walks through the rest.

The npm package ships compiled ESM (`pnpm build` makes it; [Releasing](docs/releasing.md) covers how a version is published). Inside this repo the workspace links to the TypeScript source instead, which Vite compiles. Import only from the public entry points listed under [Modules](#modules). Anything not re-exported from a module's `index.ts` is internal.

## Your first game

`pnpm example` (in the engine clone) serves `examples/hello` at `http://127.0.0.1:5173`: a glowing square; click or press Space to flare it. This is the whole game (`examples/hello/main.ts`):

```ts
import { createGame } from '@thunderclap-engine/engine';
import type { Scene } from '@thunderclap-engine/engine/core';
import { type DrawParams, type Frame, hex } from '@thunderclap-engine/engine/render';
import { createSaveStore, s } from '@thunderclap-engine/engine/save';

const ctx = await createGame({
  root: document.getElementById('app')!,
  title: 'Hello ThunderClap',
  save: (host) =>
    createSaveStore({
      game: 'hello',
      slot: 'main',
      version: 1,
      defaults: () => ({ flares: 0 }),
      schema: s.object({ flares: s.number() }),
      host,
    }),
  input: { bindings: { flare: [{ mouse: 0 }, { key: 'Space' }] } },
});

if (ctx) {
  // null means no WebGPU: the unsupported screen is already showing.
  const square: DrawParams = { x: 960, y: 540, w: 240, h: 240, rotation: 0, emissive: 1 };
  let glow = 1;

  const hello: Scene<typeof ctx, Frame> = {
    update(dt) {
      square.rotation = (square.rotation ?? 0) + dt;
      if (ctx.input.pressed('flare')) {
        glow = 4;
        ctx.save.update((d) => ({ flares: d.flares + 1 }));
      }
      glow += (1 - glow) * Math.min(1, dt * 3);
    },
    render(frame) {
      frame.clear(0.02, 0.02, 0.04);
      square.tint = hex('#3fe0ff', glow); // HDR tint above 1 blooms
      frame.sprite(null, square);
    },
  };

  ctx.stack.push(hello);
  ctx.loop.start();
}
```

The world is a 1920×1080 logical space by default (origin top-left, y down), scaled to fit any screen. `createGame` returns `null` when the browser has no WebGPU. A game usually widens `ctx` with its own nouns (`Object.assign(ctx, { ... })`) so every scene gets one typed ctx.

### How a frame runs

```
createGame()
  └─ GameLoop  (fixed 60 Hz update, variable-rate render; frames from the host: rAF, Electron, or an XRSession)
       update(dt):  input → pad nav → hooks.update → particles → scene stack
       render:      hooks.beforeRender → renderer.beginFrame → scene stack → endFrame → hooks.afterRender

renderer.endFrame()
  1. upload globals and all instance data (one writeBuffer each)
  2. pre-passes and drawable.prepare() (compute, uploads), on the first render() of the frame
  3. per render(frame, camera, target): frustum cull, sort, a sun shadow pass when lights.sun.shadow is set,
     then the scene pass → HDR colour + emissive targets (+ depth)
  4. post stack (bloom, god rays, mist, vignette, grade) → swapchain (in VR: per eye, into the
     session's layer, via renderer.resolve)
  5. submit
```

`renderer.render(frame, camera, target)` runs the recorded draw lists through a camera into a target, any number of times per frame; `endFrame` calls it with `renderer.camera` when nothing did. With the default `ortho2d` camera draw order is submission order (then `order`) and there is no depth attachment; a camera with depth sorts by view-space depth and tests depth. Consecutive draws with the same material and mesh batch into one instanced call.

## Guides

Short, task-shaped walkthroughs. Each opens with what you'll build and ends with where to go next. Every TypeScript block in them is typechecked against the engine by `pnpm check`, and fails it if it uses a deprecated name.

1. [Getting started](docs/guide/getting-started.md): scaffold, run, the shape of a game, and shipping to itch.io, Electron or a PWA.
2. [A 2D game](docs/guide/2d-game.md): sprites, the camera, your own WGSL, particles and layout regions.
3. [A 3D game](docs/guide/3d-game.md): perspective, meshes, glTF, lights, shadows, PBR, LOD and culling.
4. [Characters](docs/guide/characters.md): a skinned glTF, the animation mixer, sockets and the follow camera.
5. [Input](docs/guide/input.md): actions, gestures, pointer rays, `Look`, pads, touch zones, record and replay.
6. [UI and HUD](docs/guide/ui-and-hud.md): the overlay, regions, widgets, world anchors and panels, theme and text scale.
7. [Style and post](docs/guide/style-and-post.md): the post stack, quality tiers, FX, sky, water and weather.
8. [VR](docs/guide/xr.md): entering VR, controllers and hands, per-eye post, panels.
9. [Testing your game](docs/guide/testing-your-game.md): the `./testing` kit (fake host, fixed clock, fake GPU), replay tests, the harness pattern and `expect.poll`.
10. [Report game events and link Discord](docs/guide/game-events.md): typed events, offline outbox, grants (live and catch-up), optional Discord sign-in, privacy and a fake transport.
11. [Write a server game](docs/guide/server-game.md): a Rust server on `tc-sim` and `tc-net`, commands and inputs, queries and the entity stream, prediction, reconnects.
12. [Migrating to v1](docs/guide/migrating-to-v1.md): every 0.x name removed in 1.0.0, its v1 replacement and its module.

The module READMEs under `src/<module>/` are the full reference.

## Modules

| Import | What it holds |
| --- | --- |
| `@thunderclap-engine/engine` | `createGame(opts: CreateGameOptions)` (with `aux` for the renderer's aux targets), `EngineCtx`, `GameHooks` (with `HideReason`, `ShowReason`), `SimOption`, `FlushableSave`, `GameReplay` and `ReplayOptions` (`ctx.replay`, with `onEnd`), `XrOptions` and `XrControl` (`ctx.xr`), `ParticleService` and `KitParticleFields` (`particles: withParticles(opts)` from `./kit` adds `ctx.particles`; since ws/size-pass), the opt-in crash screen (`crash` with `CrashOptions`, or `installCrashScreen(opts: CrashScreenOptions): CrashScreen` on its own, with `CrashCheck` for its `isFatal` hook; see [core](src/core/README.md#crash-screen)): the top layer a game touches |
| `@thunderclap-engine/engine/core` | `GameLoop` (fixed step, fps cap, pause, `setFrames` to swap the frame source), `Scene` and `SceneStack`, `Emitter`, `mat4`, timing ([README](src/core/README.md)) |
| `@thunderclap-engine/engine/platform` | WebGPU boot, `Surface` (canvas, DPR, letterbox fit), `XrSurface` (a target and camera per eye), page lifecycle, device detection, the unsupported and reload screens ([README](src/platform/README.md)) |
| `@thunderclap-engine/engine/render` | `Renderer`, `Frame`, `Camera` (`ortho2d`, `perspective`, frustum culling), `render(frame, camera, target)`, `SceneTarget`, `Lights` (sun shadow map, fog), materials and custom WGSL, meshes with bounds and streaming updates, transforms, textures and texture arrays with GPU mips, colour helpers ([README](src/render/README.md)) |
| `@thunderclap-engine/engine/post` | `PostStack`: bloom, god rays, mist, vignette, grade, AO, DoF, finishing passes, TAA, SSR, auto exposure, white balance, motion blur, lens dirt, quality tiers ([README](src/post/README.md)) |
| `@thunderclap-engine/engine/fx` | GPU particles (2D or world space), ribbon trails, debug line drawing, billboards with a text atlas, projected decals, sky, flicker and pulse ([README](src/fx/README.md)) |
| `@thunderclap-engine/engine/anim` | Keyframe clips (glTF sampler semantics), `Pose`, `Skeleton`, `AnimationMixer` (layers, weights, crossfade, events), `poseToWorld`, `skinMatrices`, `twoBoneIk`, `lookAt`, root motion; pure, no GPU ([README](src/anim/README.md)) |
| `@thunderclap-engine/engine/actors` | `createActorSystem`: crowds of rigid (part-model) and skinned actors as plain records, posed, culled and LOD-picked in one compute pass and drawn in a fixed number of indirect draws on the retained core; `defineRig`, `poseCpu` ([README](src/actors/README.md)) |
| `@thunderclap-engine/engine/tween` | `createTweens()`: easing table (`ease.*`, `steps`, `cubicBezier`, `spring`), property and value tweens, sequences and parallel groups, loops, yoyo, delays, `Tweens.update(dt)`; pure, no GPU ([README](src/tween/README.md)) |
| `@thunderclap-engine/engine/input` | `Input` action map, `Gestures`, pointer router and rays (`XrPointerSource` for controllers and hands), `createIntents` (tap, hold, aim from every scheme), `Look` (pointer lock, touch zones, sticks), magnify/loupe, `snapToGrid` ([README](src/input/README.md)) |
| `@thunderclap-engine/engine/quality` | `detectTier` (a starting quality tier from the device), `createGovernor` (one frame governor that sheds and restores work through registered knobs), `dynamicResolutionKnob`, `stepKnob`, `toggleKnob` ([README](src/quality/README.md)) |
| `@thunderclap-engine/engine/nav` | `createNavGrid` (edge costs, 4 or 8 neighbours), `findPath` (A*) and `smoothPath`, `createFlowField` (multi-goal, in-place update), `reachable`, `followPath`, `steer`: grid navigation over XZ, pure CPU ([README](src/nav/README.md)) |
| `@thunderclap-engine/engine/kit` | `composeGame`: the engine as parts, the core plus only the services a game passes (`withOverlay`, `withInput`, `withAudio`, `withPost`, `withParticles`, `withXr`); client mode (`ctx.frame(now)`); the root `createGame` is the default kit ([README](src/kit/README.md)) |
| `@thunderclap-engine/engine/net` | `createNet`: a session over a transport the game supplies (handshake with a schema hash, liveness, reconnect, commands, live queries, interest), `defineSchema`, the entity stream, `SnapshotBuffer`, `Predictor`, `Optimistic`, in-page transports `inPagePair` / `inPageHub` ([README](src/net/README.md)) |
| `@thunderclap-engine/engine/ui` | Overlay, panels and widgets, toasts, captions, pad navigation, layout regions (`ui.layout`), world anchors (`ui.anchors`) ([README](src/ui/README.md)) |
| `@thunderclap-engine/engine/audio` | WebAudio buses, synth, sound recipes, mixer persistence, spatial voices (`audio.listener`, `AudioPlayOptions.at`) ([README](src/audio/README.md)) |
| `@thunderclap-engine/engine/save` | `createSaveStore`, schemas (`s`, with typed arrays), migrations, `createSlotManager`, `createSettingsStore` with `bind`, `createJournal` ([README](src/save/README.md)) |
| `@thunderclap-engine/engine/assets` | `parseGltf` and `loadGltf` (glTF 2.0 to meshes, transforms, textures and materials), `defineManifest` and `createBundle` (typed asset loading from the game's `read`), `packAtlas` ([README](src/assets/README.md)) |
| `@thunderclap-engine/engine/analytics` | `createAnalytics`: typed, batched events to a game-supplied sink; no network code ([README](src/analytics/README.md)) |
| `@thunderclap-engine/engine/events` | `createEvents`: durable game events with a player identity, an outbox in `Host.storage`, batching, retry and dead letters over a transport the game hands in; no network code ([README](src/events/README.md)) |
| `@thunderclap-engine/engine/i18n` | `createI18n`: string tables per locale, ICU-style plurals and select through `Intl`, fallback chain, runtime locale swap with `subscribe`, `negotiateLocale` ([README](src/i18n/README.md)) |
| `@thunderclap-engine/engine/host` | `Host` interface, `createWebHost()` (top-level page or iframe), `createXrHost(session, base)` (frames from an `XRSession`): links, clipboard, fullscreen, storage ([README](src/host/README.md)) |
| `@thunderclap-engine/engine/voxel` | `createVoxelGrid`, `defineVoxelFormat`, `createVoxelWorld` (streamed sections on the retained core), `feedVoxelGrid`, `installSectionMesherWorker`, `raycastVoxels` ([README](src/voxel/README.md)) |
| `@thunderclap-engine/engine/testing` | Test doubles for unit tests (`src/testing/index.ts`): the fake GPU, a fake host and a fixed clock |
| `@thunderclap-engine/engine/geom` | Procedural geometry: `box`, `plane`, `sphere`, `icosphere`, `capsule`, `cylinder`, `torus`, heightfields (`heightAt`, `normalAt`, `raycastHeightfield`, `heightfieldGeometry`), `mergeGeometry`, `transformGeometry`; pure, a `Geometry` is a `MeshDesc` ([README](src/geom/README.md)) |
| `@thunderclap-engine/engine/models` | Procedural part models: `PartModel` part trees (box, cylinder, gear, ring, prism, frustum, wedge, any `Geometry`; turn, move, repeat), `compileModel` against the game's `MaterialCodeTable`, channel-driven motion and glow evaluated in the shader, `createModelScene` (a `Drawable`, one draw per unit), `ModelInstances` packing, `evaluateUnit` CPU twin ([README](src/models/README.md)) |

**Templates.** Copyable games under `templates/`, each with a `CLAUDE.md` that names the engine concepts for an agent extending it: `puzzle`, `platformer`, `first-person` and `third-person` (see [Quick start](#quick-start)), and `arena-2d-server`, real-time tag on a Rust server ([Write a server game](docs/guide/server-game.md)). `pnpm template:<name>` runs one inside this repo. `pnpm check` runs each one's typecheck and tests and scaffolds one into a temp dir (`check:create-game`); `pnpm test:e2e` boots each on the device matrix (`e2e/templates.spec.ts`).

**Demos.** Playable showcases under `demos/` (E-021), each a page on the public API with no network assets, exposing `window.__demo` for its spec under `e2e/demos/`. `pnpm demo <name>` serves one (`pnpm demo` lists them); the harness server also serves them at `/demos/<name>/`, so the matrix runs them. [demos/README.md](demos/README.md) has the table.

**Packages.** `packages/host-electron` (`@thunderclap-engine/host-electron`) is the Electron desktop host: a sandboxed shell, a preload bridge and `createElectronHost()`. All three hosts live in this repo as pnpm workspace packages, publish to npm beside the engine, and are never imported by it. A game gets its desktop dev loop and installers from the package's `thunderclap-desktop dev` and `thunderclap-desktop package` commands, naming itself in a `thunderclap.desktop` field of its `package.json`. In this repo, run `pnpm desktop:dev`, `pnpm desktop:build` or `pnpm test:e2e:desktop` ([README](packages/host-electron/README.md)). `packages/host-capacitor` (`@thunderclap-engine/host-capacitor`) is the Capacitor mobile host: `createCapacitorHost()` fills `Host` from the Capacitor plugins an iOS or Android app hands in (links, clipboard, orientation lock, Preferences-backed saves, app lifecycle, haptics, the Android back button); it imports none of them, so it checks and tests in this repo without Capacitor installed (`check:host-capacitor`, [README](packages/host-capacitor/README.md)). `packages/host-pwa` (`@thunderclap-engine/host-pwa`) is the installable web shell: `createPwaHost()` adds install, update and offline state to the web host, and `pwaPlugin` (`@thunderclap-engine/host-pwa/vite`) emits the manifest and service worker at build time, with no dependencies. Run `pnpm pwa:dev` or `pnpm pwa:build` ([README](packages/host-pwa/README.md)).

[ARCHITECTURE.md](ARCHITECTURE.md) has the contracts for each one: what exists today and what is planned.

### Baking

A navmesh or a static collider is a pure function of its level geometry, so bake it once at build time and ship the bytes:

```sh
pnpm bake bake.config.json             # writes <out>/<name>.navm, <out>/<name>.coll and bake-manifest.json
pnpm bake bake.config.json --check     # exit 1 when any input changed since the last bake (CI)
pnpm bake bake.config.json --watch     # rebake on change; --verbose prints sizes and times
pnpm bake:nav level.glb level.navm --options nav.json   # one source to one navmesh, no config or manifest
```

`bake.config.json` (paths relative to the file; `out` defaults to `public/baked`):

```json
{
  "out": "public/baked",
  "nav": [{ "name": "level", "sources": ["assets/level.glb"], "options": { "cellSize": 0.3, "agentHeight": 1.8, "agentRadius": 0.4 } }],
  "colliders": [{ "name": "level", "sources": ["assets/level.glb", "assets/props.json"], "options": { "leafSize": 4 } }]
}
```

A source is a `.glb`, a `.gltf` or a geometry JSON (`{ "positions": [...], "indices": [...] }`). `options` are the `NavBakeOptions` (`nav`) or `StaticColliderOptions` (`geom`) the runtime takes; a navmesh needs only `cellSize` and a bad value fails with a `NavBakeError` naming the option. The game loads the bytes with `fetch` or a `bytes` bundle entry and calls `importNavMesh` or `importCollider` (`loadNavMesh` for a `bake:nav` file). From a game's folder the script is `node node_modules/@thunderclap-engine/engine/scripts/bake.mjs bake.config.json` (the third-person template's `pnpm bake`); it runs the engine's TypeScript through Node's type stripping, needs no build step, and its output is byte-identical between runs. The [nav reference](src/nav/README.md) has the option table.

## Testing

```sh
pnpm check       # typecheck + Biome lint + import boundaries + README coverage (check:docs) + snippet and deprecation check (check:snippets) + API snapshots and the v1 freeze rule (check:api) + Vitest unit tests (2456 tests in 228 files) + the host-electron, host-capacitor, host-pwa, template, create-game and bake checks
pnpm test:e2e    # Playwright e2e against the harness pages, on a device matrix
pnpm harness     # serve the harness pages yourself
```

The e2e specs run against small harness pages that don't contain any game (`harness/`). Every spec runs on the same matrix:

- desktop at 1280×720 and 1920×1080;
- an iPad;
- four landscape phones with touch and safe-area insets;
- the harness inside a cross-origin iframe.

The layout spec also runs on upright phone and tablet rows. The pages: `index.html` (2D renderer), `game.html` (`createGame`), `ui.html` (the overlay, text scale, menus and panels, no WebGPU), `layout.html` (layout regions and safe areas on every form factor, no WebGPU), `gestures.html` (gestures and the magnify loupe, no WebGPU), `widgets.html` (the second widget set: reticle, bar, segmented, select, key prompt, stepper and cooldown on the HUD layer, no WebGPU), `rays.html` (pointer router and rays), `mesh.html` (perspective camera, depth, a shadowing sun, fog and a lit mesh orbiting under pointer and pad input; `?still` parks the lamp and the spinning blocks for pixel probes), `lights.html` (a sweeping spot light and a point light masked to one of two cubes on different layers), `zones.html` (audio zones: the camera orbits through a sphere room and a box corridor while `audio.update` drives weights, ambient gains and reverb sends, and a voice follows an orbiting cube), `pbr.html` (the standard PBR material: a metallic × roughness sphere grid and a normal-mapped tile under sun, shadow and fog), `skin.html` (skinned tubes swung by a joint palette, lit and beside a shadow caster), `views.html` (the mesh scene drawn twice per frame through two eyes, the stereo seam), `weather.html` (world-space rain, snow and lit dust over the mesh scene), `fx3.html` (the extended particle kernel over the same scene, one mode per load: `?sheet` a procedural sprite sheet and a parked spinning sprite walking its tiles, `?forces` an attractor and vortex shadowed on the CPU, `?collide` rain staying on a floating slab through depth collision, `?sub` fireworks whose children outlive their parents, `?effect` the bundled aura attached to a moving point; `?still` parks the motion), `fx4.html` (seeded effects and decals on the depth hook, one mode per load: `?seed=N` a two-system effect seeded with N, stepped 120 fixed steps, frozen and hashed from a readback, the same on every load; `?decalLag` a cube sliding under a box decal that reads this frame's depth, no decal pixel off the cube; `&copy` the previous-frame fallback, where the decal trails), `sky.html` (a procedural `Sky` over the mesh scene's ground and blocks: the sun arcing through a day, stars at night, `?still` parks it at noon), `water.html` (a `Water` surface in a basin of boxes with a ramp running into it under a `Sky`: depth fade, foam, the sun's highlight; `?still` parks the sun), `decals.html` (projected decals stamped onto a floor and two blocks by click or api; `?mode=box|quad`), `trails.html` (ribbon trails behind a swinging arm and an orbiting emitter), `tween.html` (a grid of easing curves, each with a sprite `Tweens.to` moves along it, the spring included), `anim-graph.html` (a three-joint figure of boxes driven by `createAnimGraph`: an idle/walk/run blend space on `speed` with phase sync, a `jump` state on a boolean), `look.html` (a first-person walk on `Look`: pointer lock, touch zones, sticks, WASD), `follow.html` (a third-person `Follow` camera over `Look`: orbit, shoulder, walls swinging it in, `V` for first person), `stream.html` (chunk meshes rebuilt in a Worker and uploaded without a copy, textured from a texture array and frustum-culled), `voxel.html` (a 4×2×4-chunk block world through `@thunderclap-engine/engine/voxel`: meshed with baked AO in a Worker, culled by chunk, picked by the centre ray, a click breaks and the secondary button places, edits rewriting the chunk mesh in place; `?still` parks the sun), `anchors.html` (DOM labels and a clamped marker following cubes through `ctx.ui.anchors`), `hud.html` (the overlay's reticle, meters, slot strip and heading over the mesh scene), `gltf.html` (a GLB built in the page parsed and drawn through `@thunderclap-engine/engine/assets`), `gltf3.html` (ws/assets-3: glTF extensions on built GLBs, a quantized cube beside its float twin with `?quant`, a meshopt rock with `?meshopt`, a scene lit by its own punctual lights through its own camera with `?lights`, material variants cycling with `?variants`, ten assets through a small `createAssetCache` budget with `?cache`; `?still` parks), `morph.html` (a generated `.gltf` sphere with squash and bulge morph targets driven by its `weights` clip through `sampleWeights` and `scene.morph(node).apply()`), `xr.html` (`createGame({ xr })` with an "Enter VR" button; on the matrix it proves the page path with `supported() === false`, on a headset it enters an immersive session), `pick.html` (six spinning meshes picked through `meshTester`: click or tap tints the hit one), `retarget.html` (two stick figures, no WebGPU: a wave clip on one rig drives a longer-limbed rig with other joint names and rotated rest frames through `retargetPose`), `sockets.html` (a mixer-driven three-joint arm with cubes attached to its joints by index and by name through `attachTransform`), `geom.html` (every `@thunderclap-engine/engine/geom` builder turning, lit, over a heightfield ground from a sine bump map), `geom3.html` (ws/geom-3: `?lod` a rock at four distances drawn at the LOD level `selectLod` picks, `?hull` a torus beside its convex hull, `?slice` a cube cut and capped by a sweeping plane, `?tiles` a box riding a moving platform through `slideTiles`; `?still` parks), `i18n.html` (a locale switcher over `en`, `ru` and a lazily loaded `ar`, a plural counter and an RTL sample, no WebGPU), `ik.html` (a two-bone arm following an orbiting target and a head looking at it, through `twoBoneIk` and `lookAt`, no WebGPU), `save.html` (three save slots listed from their meta sidecars, a volume slider bound to a settings store, a 64×64 `Uint8Array` tilemap with undo and redo, no WebGPU), `music.html` (synth stems on a 120 bpm beat grid through `createMusic`, an intensity slider crossfading two drum stems, a footstep button on `createVariations`, a reverb send and a spoken line that ducks the music, no WebGPU), `depth-post.html` (the mesh scene, still, under screen-space ambient occlusion and depth of field; `?ao=0`, `?dof=0`), `post2.html` (a tilted flat-shaded cube over a gradient, still, with one finishing pass on: `?pass=fxaa|lut|grain|aberration|sharpen|outline`), `post3.html` (a lit mirror floor, a grey block and a bright sky patch over a dark backdrop under the post-3 passes: `?taa ?ssr ?autoexp ?wb=3200 ?mblur ?dirt`, `?still` parks the orbit), `post4.html` (the post stack on the render-4 inputs, each feature read back against a reference stack: `?taa` jittered convergence and a sliding bar's trail, `?ssr` a rough and a smooth metal floor half, `?blur` a cube swinging under a still camera, `?ortho` the AO term at two ortho zooms, `?still`), `nav.html` (a grid with a gapped wall, no WebGPU: a click sets the goal, 32 agents flow to it, a probe path is drawn after string pulling), `navmesh.html` (a level of `geom` boxes and a ramp baked into a `NavMesh` on the page and drawn with `createDebugDraw`: a click sets the goal, a path climbs the ramp or takes an off-mesh "jump down" link when it is cheaper, `?crowd=24` adds an ORCA crowd converging on the pointer), `nav4.html` (a floor and two pillars baked on the page, no WebGPU: 48 crowd agents on corridors, `&carve` dropping an obstacle between the pillars that replans them, `?queue` taking 200 requests a second through a path queue, `?areas` pricing mud, `?flow3` walking a mesh flow field; `?still`), `net.html` (ws/net, no WebGPU: two clients and an in-page authoritative host over `inPageHub` playing a 2D co-op game, each predicting its own dot and drawing the other through its snapshot buffer, with latency, jitter and loss sliders and a Drop button that both clients recover from), `nav5.html` (ws/nav-5, no WebGPU: a unit's movement range on a tactics board of tiles with blocks and mud, `reachable(mesh, …)` filling the polygons in range and `reachableOutline` stroking its boundary loops, recomputed every step; `?range`, `?still`), `debug.html` (every `DebugDraw` shape in one line-list draw: axes over a grid, a spinning wire box and sphere, an arrow riding a sine path and a `path` from a static array), `billboards.html` (six capsules with name plates, health bars and rising damage numbers from one `Billboards` batch), `collide.html` (a level from the geom builders with a capsule walked by WASD or the stick through `slide`, the collider's triangles or BVH leaves as a wireframe; `?grid` a 2D corridor with a circle on `slide2`; `?still`), `tiles.html` (a 32×18 `TileLayer` from a generated checker atlas drawn as one call, with a `Flipbook` sprite walking across), `replay.html` (a sprite on WASD, arrows and the pad: a scripted 3 s session is recorded through `createInputRecorder`, replayed through `createInputPlayback` and compared tick by tick), `assets.html` (a 12-entry manifest of every kind loaded through `createBundle` from an in-memory `read`, a progress bar and the packed atlas drawn as sprites; `?slow`, `?fail=one`, `?cancel`), `inventory.html` (two item grids, a slot strip drop target, cards on focus and hover, a radial through `?radial` or a long press on the canvas and a context list on the secondary button, no WebGPU), `anim4.html` (ws/anim-4, no WebGPU: a stick figure under a 2D blend space, an aim offset, foot placement over a step, a spring cape and pose-matched cuts; `?blend2d`, `?aim`, `?foot`, `?spring`, `?match`), `audio4.html` (ws/audio-4: an occluded emitter behind a wall the listener orbits with `?occlude`, a passing Doppler emitter with `?doppler`, sprite clips of one buffer with `?sprites`, a streamed synthesised track with `?stream`, `&still` parks; no WebGPU), `input5.html` (ws/input-5: action contexts with `?contexts`, the input buffer with `?buffer`, the three stick shapes with `?stick`, gyro aim from a fake rotation rate with `?gyro`, `Look.onTap` with `?tap`, a two-thumb session recorded and replayed with `?replay`, `&still` parks; no WebGPU), `core2.html` (ws/core-2: two forked `createRandom` streams scattering 2000 points with `?random`, an fbm field of `createNoise` with `?noise`, `createScheduler` blinks and a cooldown bar with `?timer`, a scene push with a 1 s `preload` under `ui.loading` with `?preload`, `?still` parks), `fx-core.html` (ws/core-effects: water, a particle fountain and weather on the render core in both eyes of a stereo pair, `?weather=dust|snow|rain|off`), `decals-core.html` (ws/core-decals: decals on the render core in both eyes of a stereo pair, folded over a pillar's corner), `world-panel.html` (ws/ui-world-panel: two wall panels in a `geom` room and one head-locked, every world widget, pressed by mouse and touch rays, a pad cursor with `?pad`; the panels ride the input tick through `attach(ctx.input)`), `ui4.html` (ws/ui-4, one mode per query over four lit blocks: `?floats` float numbers from the pooled `ui.floats`, `?ring` a filling `ui.ring`, `?compass` a `ui.compass` following an orbiting camera, `?minimap` a rotating `ui.minimap` with markers clamped to the rim, `?modal` a world cursor and `PadNav` handing the pad to a modal through `ui.padOwner`; `?still` parks the clock), `ui5.html` (ws/ui-5, one mode per query over the same blocks: `?orb` two orb meters draining with a damage trail, `?floats` floating text from a ring of points with crits and a label behind the camera culled, `?minimap` a round player-up canvas minimap over a painted background with 20 markers and click-to-pick; `?still` parks the clock), `render4.html` (ws/render-4: `?jitter` a quad under a two-sample camera jitter through a post processor that wants it, `?aux` a roughness gradient and a sliding cube into rough-metal and velocity targets read back through a debug blit, `?ranges` one mesh drawn through three index ranges, `?depth-test-off` a panel with `depthTest: false` inside a cube; `pbr.html?tangents` adds a tangent-layout tile), `render5.html` (ws/render-5: `?ktx2` a BC1 KTX2 file built in the page uploaded with its mips through `uploadKtx2` on a device created with the compression features, or the typed error without them, `?lod` 200 rocks of one `MeshLod` drawn one call per level, `?dissolve` a dissolving sphere whose shadow loses the same pixels; `?still` parks), `render7.html` (ws/render-7: `?lod-keys` 16 keyed rocks of one `MeshLod` swapped between slots every frame without a level change, `?instanced-velocity` a sliding and a standing row of rocks in one keyed list writing per-instance velocity, `&unkeyed` drops the keys, `?still` parks), `core.html` (ws/core-retained: the retained render core on its own, `?sets=N` boxes, default 1500, each its own 8-byte-vertex mesh in one static GPU-culled draw set under a circling camera, a held frame the same GPU calls at any N; `?still` parks), `render10.html` (ws/render-10: sky, water, decals, particles, billboards and debug lines through `createGame({ aux })`, `?aux=velocity|all|none`, reporting no GPU error), `cover.html` (cover fit: a 16:9 game keeping its middle band on a phone, `belowScale` covering phones and letterboxing larger screens, a tap on the right logical point), `kit.html` (ws/kit: a 2D toy on `composeGame` with no services, `?client` owning the frames in client mode), `intents.html` (ws/intents-quality: `createIntents` over an `Input` on a letterboxed stage, aim, use, hold and the move stick by mouse, keys and touch, no WebGPU), `quality.html` (ws/intents-quality: `detectTier` and a `createGovernor` stepping resolution and a toggle under a synthetic GPU load, no WebGPU), `models.html` (part models: a toon windmill and a walking machine compiled against the page's own materials and animated by state channels), `actors.html` (ws/actors: `?n=N` actors, default 1000, toy robots and skinned figures under one pose pass and one bundle of indirect draws), `runs.html` (ws/core-immediate: `?n=N` distinct column meshes merged into one run on the mesh pool, `?split` the per-mesh path, `?still`), `voxel-world.html` (ws/voxel-draw: a streamed block world of hills, sea, trees and caves on the retained core through `createVoxelWorld`), `ui-spec.html` (ws/ui-spec: a small RPG HUD written as data and drawn by the DOM presenter, no WebGPU), `ui-world.html` (ws/ui-world: one spec panel drawn by the DOM presenter and by the world presenter on a quad, a HUD and a modal on the head-following screen; `?stereo`), `stereo.html` (ws/xr-merge: a game in an emulated headset drawn by the render core, both eyes one cull group, the layer mirrored onto a canvas), the reference scenes `ref-board.html`, `ref-arena.html`, `ref-characters.html`, `ref-voxel.html`, `ref-hud.html` and `ref-stereo.html` (E-041 A4: one page, `harness/ref-run.ts`, builds the scene its name names at `?size=` and measures it as `pnpm bench` measures a rung), `host.html` (the web host's facets at top level and inside the cross-origin iframe: detection, links and copy, fullscreen and save storage), `input.html` (orbit look, rebinding through `listen`, hold and chord triggers, device tracking and prompt glyphs) and `bench.html` (the `pnpm bench` scene ladder, below). That is 91 pages in `harness/`. The engine tests what the platform can do; a game built on it tests only its own product. `fx-reversed.html` (ws/fx-fit: every core effect and a hooked sky on a reversed-Z core, `?standard` for the same scene standard) makes 92. `cull.html` (ws/cull-fix: a GPU-culled and a CPU-culled core drawing the same streamed reversed-Z, camera-relative scene of id-coloured sections, off-axis and through the near plane, read back and compared; `?mirror=0` drops the never-drawn mirror set) makes 93.

Headless Chromium gets a WebGPU adapter with `--enable-unsafe-webgpu`. On macOS that's Metal; on Linux it's SwiftShader. `playwright.config.ts` sets the flags.

**Snapshot gate.** "2D harness pixel-identical" is a command: `pnpm snap` captures every 2D harness page (`index.html` as `smoke`, `game.html`, `ui.html`, `layout.html`, `gestures.html`) on the `desktop-1280` row at a fixed frame into `e2e/golden/<page>.png` (committed), and `pnpm snap:check` captures them again and compares, failing on any pixel whose channel delta exceeds 1/255 (the E-008 tolerance) and writing a diff PNG to `screens/diff/<page>.png` (red beyond tolerance, yellow within it); the capture itself lands in `screens/golden/`. The same comparison runs inside `pnpm test:e2e` as `e2e/golden.spec.ts`, on that row only. `scripts/snap.mjs` holds the comparison (the PNG codec is the one Playwright bundles; the engine gains nothing) and also compares two files offline: `node scripts/snap.mjs compare a.png b.png [diff.png]`. A page can be golden-tested when its picture is a function of its frame count alone: the spec installs Playwright's fake clock before navigation (frozen `Date`, timers and `requestAnimationFrame`; `performance.now` quantised to the 16 ms frame grid), waits for `ready`, runs exactly 12 animation frames and screenshots, so a page must not read the wall clock outside its frame loop, use unseeded `Math.random` in anything it draws, or hold a perspective camera. Excluded, and why: `views.html` (two `Camera.perspective` eyes, spinning cubes) and the 3D pages `mesh`, `weather`, `trails`, `anim-graph`, `look`, `stream`, `voxel`, `anchors`, `hud`, `rays`, `gltf`, `gltf3`, `morph`, `xr` (perspective cameras, pointer-driven motion; each carries pixel probes in its own spec and is outside the E-008 invariant). When a brief changes what a 2D page draws, run `pnpm snap` and commit the new goldens with the change.

**Bench.** `pnpm bench` (`scripts/bench.mjs`) runs `harness/bench.html` in headless Chromium at the `desktop-1280` size through a fixed scene ladder (cube instances 1k/10k/50k with culling on and off, 0/8/16 point lights, the sun shadow on and off, 10k/50k sprites, 10k/100k world particles), holds each rung for 140 frames and records the median CPU ms (`performance.now()` around the render callback) and GPU ms (`renderer.gpuTimer`, `n/a` without `timestamp-query`) with `renderer.stats`. It prints the table and rewrites [`docs/BENCH.md`](docs/BENCH.md) with the machine line (user agent, adapter) and date; `--rung <id,id>` runs part of the ladder without writing. The numbers are what that machine measured at that moment, not a ceiling. `e2e/bench.spec.ts` runs one tiny rung on `desktop-1280` only.

## Status

Version **1.1.0**, published to npm as `@thunderclap-engine/engine` (the hosts are at 0.1.0). Everything under [Features](#features) is on `main` and tested on the device matrix. The public surface in `api/*.api.txt` grew from the frozen `engine-v1.0.0` surface by additions only: the 0.x deprecated aliases are removed, and [Migrating to v1](docs/guide/migrating-to-v1.md) maps each old name to its replacement. Any later change to that surface needs a CHANGELOG entry. Read [CHANGELOG.md](CHANGELOG.md) before you upgrade.
Two games set the range it must cover: The Last Rune (2D) and Forgewilds (3D voxel), and each new capability arrives with a game that needs it ([VISION](docs/VISION.md)).
`@thunderclap-engine/engine` and the three hosts publish to npm from a `v*` tag ([Releasing](docs/releasing.md)). Current branches are on [docs/STATUS.md](docs/STATUS.md), the decisions behind the engine in [docs/DECISIONS.md](docs/DECISIONS.md).
The engine was extracted from [The Last Rune](https://github.com/Mandalorian007/last-rune) with its history, so `D-0xx` numbers and some `docs/` paths in comments point at that repo.

### Built with ThunderClap

#### The Last Rune

[**Play free in your browser →**](https://mandalorian007.github.io/last-rune/) · [Source](https://github.com/Mandalorian007/last-rune)

The Last Rune is the game that started ThunderClap, and the first one built on it.

Runes are gemstones that carry lightning. In a forgotten facility you set them into carved stone altars so a captured bolt flows from the storm cell to a dead machine and arrives at exactly full charge: not a spark short, not a spark over. There are sixteen machines and six kinds of gem, each with its own rule. Your guide is FUSE, a forty-year-old foreman robot who has been waiting a long time for someone to show up. It takes about an hour.

Everything on screen and every sound is procedural, generated in code with no asset files. The engine came out of building it. The renderer, bloom and god rays, the gem glow, the phone layout, the touch loupe for small sockets and the save system all began as Last Rune code, and moved into the engine once they no longer named anything from the game.

*Made a game with ThunderClap? Open a pull request and add it here.*

### License

MIT. See [LICENSE](LICENSE).
