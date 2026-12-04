import { defineConfig, devices } from '@playwright/test';
import type { HarnessOptions } from './e2e/fixtures';
import {
  HARNESS_PORT,
  HARNESS_URL,
  TEMPLATE_PORTS,
  type TemplateName,
  templateUrl,
  WRAPPER_PORT,
  WRAPPER_URL,
} from './e2e/ports';

// Engine e2e (D-041 addendum 2): verifies the engine's platform capability once for every game,
// on the noun-free harness page (harness/). Run with `pnpm test:e2e`. The game's own e2e (tests/e2e) tests product only.
//
// Every spec runs on every entry of the matrix below: desktop, iPad and the four phones from
// the game's mobile specs, plus the harness inside an itch-style cross-origin iframe.

const isCI = !!process.env.CI;

/**
 * Chromium flags that give a WebGPU adapter in headless mode. These are the same as the game's
 * playwright.config.ts (see docs/research/itch-webgpu.md): Metal on macOS, SwiftShader on Linux.
 * Override with E2E_CHROMIUM_ARGS="--flag1 --flag2".
 */
function webgpuArgs(): string[] {
  const override = process.env.E2E_CHROMIUM_ARGS;
  if (override) return override.split(/\s+/).filter(Boolean);
  const base = ['--enable-unsafe-webgpu'];
  if (process.platform === 'darwin') return [...base, '--use-angle=metal'];
  if (process.platform === 'linux') {
    return [
      ...base,
      '--use-angle=swiftshader',
      '--enable-features=Vulkan',
      '--use-webgpu-adapter=swiftshader',
    ];
  }
  return base;
}

interface MatrixEntry {
  name: string;
  width: number;
  height: number;
  /** Touch device: isMobile + hasTouch + DPR 2. */
  touch?: boolean;
  wrapper?: HarnessOptions['wrapper'];
  /** Run only these specs on this row (rows added for one capability). */
  testMatch?: RegExp;
}

/**
 * The phones match the game's mobile specs (tests/e2e/mobile*.spec.ts, landscape CSS px). Their
 * safe-area insets (iphone 47, promax 59) are emulated by e2e/layout.spec.ts through CDP
 * (`Emulation.setSafeAreaInsetsOverride`), so `env(safe-area-inset-*)` is real there.
 */
const MATRIX: MatrixEntry[] = [
  { name: 'desktop-1280', width: 1280, height: 720 },
  { name: 'desktop-1920', width: 1920, height: 1080 },
  { name: 'ipad', width: 1180, height: 820, touch: true },
  { name: 'phone-se', width: 667, height: 320, touch: true },
  { name: 'phone-iphone', width: 844, height: 340, touch: true },
  { name: 'phone-promax', width: 932, height: 380, touch: true },
  { name: 'phone-android', width: 915, height: 360, touch: true },
  { name: 'itch-iframe', width: 1280, height: 720, wrapper: 'itch-iframe' },
  // Upright rows for the layout regions (ws/layout): the portrait form factors.
  { name: 'phone-port', width: 390, height: 844, touch: true, testMatch: /layout\.spec\.ts/ },
  { name: 'tablet-port', width: 820, height: 1180, touch: true, testMatch: /layout\.spec\.ts/ },
];

/**
 * The WebKit row (D2 §2 R1, ws/rails): the engine's iPad target, Playwright's WebKit on the
 * iPad Pro 11 landscape profile (touch, DPR 2). It runs only the specs below, which prove WebGPU
 * boot, the draw paths, input and layout; the rest of the matrix stays Chromium. It runs on macOS,
 * where Playwright's WebKit has WebGPU (`E2E_WEBKIT=0` drops it, `E2E_WEBKIT=1` forces it
 * elsewhere). A test that fails only here for a reason outside the engine is
 * `test.fixme(browserName === 'webkit', '<reason>')` in its spec, and docs/releasing.md lists it.
 */
export const WEBKIT_SPECS = [
  'smoke',
  'core',
  'kit',
  'intents-quality',
  'models',
  'actors',
  'mesh',
  'views',
  'stream',
  'bench',
  'ui',
  'ui-spec',
  'ui-world',
  'ui-fit',
  'net',
  'input',
  'layout',
  'lights',
  'look',
  'voxel',
  'voxel-world',
  'render4',
  'post2',
  'fx-core',
  'decals-core',
  'fx-reversed',
  'cull',
  'sky',
  'weather',
  'water',
  'demos/voxel',
  'demos/showroom',
  'stereo',
  'xr',
  'pass-cost',
  'audio4',
  'crash',
];
const webkitMatch = new RegExp(`(^|/)e2e/(${WEBKIT_SPECS.join('|')})\\.spec\\.ts$`);
/**
 * Frame-rate checks are tagged `@perf` and run on their own rows after everything else, one test
 * at a time (`workers: 1`, `dependencies` on every other row). In the parallel matrix five
 * browsers share one GPU, and a desktop demo dipping under 20 fps there measured the run, not
 * the engine (E-045). The other rows skip `@perf`. `--project desktop-1280-perf --no-deps` runs
 * them alone.
 */
const PERF = /@perf/;
const PERF_ROWS = ['desktop-1280', 'desktop-1920'] as const;

/**
 * The SwiftShader smoke suite (`E2E_SUITE=smoke`, `pnpm test:e2e:smoke`): CI's `e2e` job (E-045).
 * GitHub's Linux runners have no GPU, so WebGPU is SwiftShader. There, pixel readbacks come back
 * blank and shader compiles report "Instance dropped" on every run, whatever the flags, so the
 * render specs are not meaningful. These are the specs that passed, all of them, in the Playwright
 * Linux container (docs/releasing.md has the evidence): boot, host, lifecycle, save, net, UI,
 * layout, input, navigation, audio and animation. They run on one desktop row, one touch phone
 * and the itch iframe. The one retry is only for SwiftShader dropping the WebGPU instance (the
 * dawnInstanceDrop fixture), and a WebGPU page whose boot saw that drop is opened again
 * (bootFrames, e2e/fixtures.ts); nothing else is retried. The full matrix is the Mac release gate.
 */
export const SMOKE_SPECS = [
  'smoke',
  'host',
  'lifecycle',
  'client',
  'net',
  'save',
  'surface',
  'cull',
  'i18n',
  'ui',
  'ui-fit',
  'ui-spec',
  'widgets',
  'layout',
  'input5',
  'gestures',
  'intents-quality',
  'inventory',
  'rays',
  'nav',
  'nav4',
  'nav5',
  'audio4',
  'music',
  'anim4',
  'ik',
  'retarget',
  'tween',
];
const SMOKE_ROWS = ['desktop-1280', 'phone-iphone', 'itch-iframe'];
const smoke = process.env.E2E_SUITE === 'smoke';
const smokeMatch = new RegExp(`(^|/)e2e/(${SMOKE_SPECS.join('|')})\\.spec\\.ts$`);

const webkitOn =
  !smoke &&
  (process.env.E2E_WEBKIT === '1' ||
    (process.env.E2E_WEBKIT !== '0' && process.platform === 'darwin'));

export default defineConfig<HarnessOptions>({
  testDir: 'e2e',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  // In the Linux CI container WebGPU is SwiftShader (CPU), where the render specs fail (blank
  // readback, lost devices), so CI runs the smoke suite (SMOKE_SPECS). The Mac default is 5 workers.
  // The smoke suite measured clean with 2 workers in the container (GitHub's runners have 4 vCPUs).
  workers: smoke ? 2 : isCI ? 1 : undefined,
  forbidOnly: isCI,
  // The smoke suite retries a failed test once, but the dawnInstanceDrop fixture (e2e/fixtures.ts)
  // fails that retry at once unless the failed attempt saw SwiftShader drop the WebGPU instance.
  // Every other smoke failure is a failure (E-045).
  retries: isCI || smoke ? 1 : 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    ...MATRIX.filter((m) => !smoke || SMOKE_ROWS.includes(m.name)).map((m) => ({
      name: m.name,
      ...(smoke ? { testMatch: smokeMatch } : m.testMatch ? { testMatch: m.testMatch } : {}),
      grepInvert: PERF,
      use: {
        browserName: 'chromium' as const,
        launchOptions: { args: webgpuArgs() },
        viewport: { width: m.width, height: m.height },
        ...(m.touch
          ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
          : { isMobile: false, hasTouch: false, deviceScaleFactor: 1 }),
        wrapper: m.wrapper ?? ('top' as const),
      },
    })),
    ...(webkitOn
      ? [
          {
            name: 'webkit-ipad',
            testMatch: webkitMatch,
            grepInvert: PERF,
            use: {
              ...devices['iPad Pro 11 landscape'],
              browserName: 'webkit' as const,
              wrapper: 'top' as const,
            },
          },
        ]
      : []),
    ...(smoke ? [] : PERF_ROWS).map((row, i) => {
      const m = MATRIX.find((e) => e.name === row);
      if (!m) throw new Error(`no matrix row ${row}`);
      return {
        name: `${row}-perf`,
        grep: PERF,
        workers: 1,
        // After the whole matrix (and the previous perf row), so nothing else shares the GPU.
        dependencies: [
          ...MATRIX.map((e) => e.name),
          ...(webkitOn ? ['webkit-ipad'] : []),
          ...(i > 0 ? [`${PERF_ROWS[i - 1]}-perf`] : []),
        ],
        use: {
          browserName: 'chromium' as const,
          launchOptions: { args: webgpuArgs() },
          viewport: { width: m.width, height: m.height },
          isMobile: false,
          hasTouch: false,
          deviceScaleFactor: 1,
          wrapper: 'top' as const,
        },
      };
    }),
  ],
  webServer: [
    {
      command: `pnpm exec vite --config vite.harness.config.ts --port ${HARNESS_PORT} --strictPort --host 127.0.0.1`,
      url: HARNESS_URL,
      reuseExistingServer: !isCI,
      timeout: 60_000,
    },
    {
      command: `node e2e/wrapper.mjs --port ${WRAPPER_PORT} --target ${HARNESS_URL}`,
      url: WRAPPER_URL,
      reuseExistingServer: !isCI,
      timeout: 30_000,
    },
    // One Vite dev server per template for e2e/templates.spec.ts (the template's own `pnpm dev`
    // on a fixed port): cheaper than a build and the same code path a developer runs.
    ...(smoke ? [] : (Object.keys(TEMPLATE_PORTS) as TemplateName[])).map((name) => ({
      command: `pnpm --filter @thunderclap-engine/template-${name} exec vite --port ${TEMPLATE_PORTS[name]} --strictPort --host 127.0.0.1`,
      url: templateUrl(name),
      reuseExistingServer: !isCI,
      timeout: 60_000,
    })),
  ],
});
