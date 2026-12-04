/**
 * Engine e2e fixtures. `harness` is the frame that runs the harness page: the page itself, or
 * the cross-origin iframe inside the itch-style wrapper. Specs read `window.__harness` through
 * `readHarness` and drive it the same way in both cases.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, type ConsoleMessage, expect, type Frame, type Page } from '@playwright/test';
import type { HarnessGameState } from '../harness/game-state';
import type { HarnessState } from '../harness/state';
import { HARNESS_PORT, HARNESS_URL, WRAPPER_URL } from './ports';

export interface HarnessOptions {
  /** `top`: the harness is the page. `itch-iframe`: it is embedded cross-site, as on itch.io. */
  wrapper: 'top' | 'itch-iframe';
}

interface HarnessFixtures {
  harness: Frame;
  dawnInstanceDrop: undefined;
}

/**
 * The console warning Chromium's Dawn prints when SwiftShader drops the WebGPU instance under the
 * page. On GitHub's Linux runners the GPU process sometimes fails to allocate a WebGPU swap-chain
 * shared image ("Unable to create shared image" in Chromium's log), loses its command buffer and
 * takes the instance with it; the device is then lost ("unknown") and frames stop. It is an
 * environment fault, not the engine's, and it is the only failure the smoke suite retries.
 */
export const DAWN_INSTANCE_DROP = 'A valid external Instance reference no longer exists';

const smokeSuite = process.env.E2E_SUITE === 'smoke';

/**
 * Opens the harness for `wrapper` and returns the frame it runs in. `query` goes on the wrapper
 * URL (e.g. `?launch=1`). Specs that stub browser APIs with `page.addInitScript` call this after
 * installing the stubs; the `harness` fixture calls it for everyone else.
 */
export async function openHarness(
  page: Page,
  wrapper: HarnessOptions['wrapper'],
  query = '',
): Promise<Frame> {
  if (wrapper === 'top') {
    await page.goto(HARNESS_URL);
    return page.mainFrame();
  }
  await page.goto(`${WRAPPER_URL}${query}`);
  return harnessFrame(page);
}

/**
 * Opens the createGame harness page (harness/game.html) for `wrapper`, waits until it has drawn
 * `frames` frames and returns the frame it runs in. `query` goes on the page (`?mode=client`).
 */
export async function openGameHarness(
  page: Page,
  wrapper: HarnessOptions['wrapper'],
  frames = 3,
  query = '',
): Promise<Frame> {
  return bootFrames(
    page,
    async () => {
      if (wrapper === 'top') {
        await page.goto(`${HARNESS_URL}game.html${query}`);
        return page.mainFrame();
      }
      await page.goto(`${WRAPPER_URL}?page=${encodeURIComponent(`game.html${query}`)}`);
      return harnessFrame(page);
    },
    (frame) => readGame(frame),
    frames,
  );
}

/** Callbacks `bootFrames` runs when it throws a boot away and opens the page again. */
const rebootListeners = new WeakMap<Page, Array<() => void>>();

/** Runs `fn` each time `bootFrames` throws away a boot of `page` (smoke suite only). */
export function onReboot(page: Page, fn: () => void): void {
  rebootListeners.set(page, [...(rebootListeners.get(page) ?? []), fn]);
}

/**
 * Page errors and console errors, to assert none happened. What a boot that `bootFrames` threw
 * away logged (the Dawn drop's "[gpu] device lost") is forgotten with it.
 */
export function trackProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`);
  });
  onReboot(page, () => {
    problems.length = 0;
  });
  return problems;
}

/** What `bootFrames` reads from a harness page's state. */
export interface BootState {
  ready: boolean;
  gpu: string;
  frames: number;
}

/**
 * Frames a page must draw before the smoke suite treats its WebGPU boot as done. On GitHub's
 * runners SwiftShader drops the WebGPU instance (DAWN_INSTANCE_DROP) while Chromium allocates the
 * first swap-chain images, and every drop in CI's traces came by the 3rd frame (2026-12-03: 21
 * failed attempts on cf22d97 and afecaa2, frames stuck at 2 or 3, ~1 s after load). Past this
 * count the boot is through that window.
 */
const SMOKE_BOOT_FRAMES = 10;

/** Boots the smoke suite tries before it lets a Dawn instance drop fail the test. */
const SMOKE_BOOTS = 3;

/**
 * Opens a page with `open`, then waits until `read` reports it ready with WebGPU up and at least
 * `frames` frames drawn, and returns the frame `open` gave.
 *
 * In the smoke suite (E-045) the wait is at least SMOKE_BOOT_FRAMES, and a boot during which
 * SwiftShader dropped the WebGPU instance is thrown away: the page is opened again, up to
 * SMOKE_BOOTS times, and the reboot is noted on the test (`dawn-instance-drop-reboot`). Frames
 * stop for good after that drop (the device is lost and the reload screen covers the canvas), so
 * a test that went on would fail on a frame count or a click for a reason that is not the
 * engine's. Any other boot failure (no frames, a WebGPU error) fails as before. A drop after boot
 * is left to the dawnInstanceDrop retry.
 */
export async function bootFrames(
  page: Page,
  open: () => Promise<Frame>,
  read: (frame: Frame) => Promise<BootState>,
  frames = 3,
): Promise<Frame> {
  const target = smokeSuite ? Math.max(frames, SMOKE_BOOT_FRAMES) : frames;
  const boots = smokeSuite ? SMOKE_BOOTS : 1;
  for (let boot = 1; ; boot++) {
    let dropped = false;
    const onConsole = (msg: ConsoleMessage) => {
      if (msg.text().includes(DAWN_INSTANCE_DROP)) dropped = true;
    };
    page.context().on('console', onConsole);
    try {
      const frame = await open();
      const reboot = boot < boots;
      // A hand-rolled expect.poll (same 10 s budget) that stops at once on a drop it can retry.
      const deadline = Date.now() + 10_000;
      let drawn = -1;
      while (!(dropped && reboot) && drawn < target && Date.now() < deadline) {
        const s = await read(frame).catch(() => null);
        if (s?.ready && s.gpu !== 'ok') throw new Error(`createGame: ${s.gpu}`);
        drawn = s?.ready ? s.frames : -1;
        if (drawn < target) await page.waitForTimeout(100);
      }
      if (!(dropped && reboot)) {
        expect(drawn, `frames drawn after boot ${boot}`).toBeGreaterThanOrEqual(target);
        return frame;
      }
      for (const fn of rebootListeners.get(page) ?? []) fn();
      test.info().annotations.push({
        type: 'dawn-instance-drop-reboot',
        description: `SwiftShader dropped the WebGPU instance during boot ${boot} (${drawn} frames); opened the page again (E-045)`,
      });
    } finally {
      page.context().off('console', onConsole);
    }
  }
}

export function readGame(frame: Frame): Promise<HarnessGameState> {
  return frame.evaluate(() => {
    const g = window.__harnessGame;
    if (!g) throw new Error('window.__harnessGame missing');
    return JSON.parse(JSON.stringify(g.state())) as HarnessGameState;
  });
}

/** The harness iframe inside the wrapper page, once it exists. */
export async function harnessFrame(page: Page): Promise<Frame> {
  await expect
    .poll(() => page.frames().some((f) => f.url().includes(`:${HARNESS_PORT}/`)))
    .toBe(true);
  const frame = page.frames().find((f) => f.url().includes(`:${HARNESS_PORT}/`));
  if (!frame) throw new Error('harness iframe not found');
  return frame;
}

export const test = base.extend<HarnessFixtures & HarnessOptions>({
  wrapper: ['top', { option: true }],
  // Smoke suite only (E-045): a failed test is retried once, and only when the failing attempt saw
  // Dawn drop the WebGPU instance. A retry whose first attempt did not see that fails at once, so
  // every other failure stays a failure. The retry shows as "flaky" in the report.
  dawnInstanceDrop: [
    async ({ context }, use, testInfo) => {
      if (!smokeSuite) return use(undefined);
      const markers = join(testInfo.project.outputDir, '.dawn-instance-drops');
      const marker = (retry: number) =>
        join(markers, `${testInfo.testId}-${testInfo.project.name}-${retry}`.replace(/\W/g, '_'));
      if (testInfo.retry > 0 && !existsSync(marker(testInfo.retry - 1))) {
        throw new Error(
          'not retried: the failed attempt saw no Dawn instance drop, and the smoke suite retries only that SwiftShader fault (E-045)',
        );
      }
      let dropped = false;
      context.on('console', (msg) => {
        if (msg.text().includes(DAWN_INSTANCE_DROP)) dropped = true;
      });
      await use(undefined);
      if (dropped && testInfo.status !== testInfo.expectedStatus) {
        testInfo.annotations.push({
          type: 'dawn-instance-drop',
          description: 'SwiftShader dropped the WebGPU instance during this attempt (E-045)',
        });
        mkdirSync(markers, { recursive: true });
        writeFileSync(marker(testInfo.retry), '');
      }
    },
    { auto: true },
  ],
  // The smoke suite boots the harness through bootFrames, which opens it again if SwiftShader
  // drops the WebGPU instance during boot; elsewhere the spec waits for the boot itself.
  harness: async ({ page, wrapper }, use) => {
    await use(
      smokeSuite
        ? await bootFrames(page, () => openHarness(page, wrapper), readHarness)
        : await openHarness(page, wrapper),
    );
  },
});

export { expect };

export function readHarness(frame: Frame): Promise<HarnessState> {
  return frame.evaluate(() => {
    const s = window.__harness;
    if (!s) throw new Error('window.__harness missing');
    return JSON.parse(JSON.stringify(s)) as HarnessState;
  });
}

/** Wait until boot is done and at least `frames` frames have been presented. */
export async function waitForFrames(frame: Frame, frames = 3): Promise<HarnessState> {
  await expect
    .poll(async () => {
      const s = await readHarness(frame).catch(() => null);
      return s?.ready ? s.frames : -1;
    })
    .toBeGreaterThanOrEqual(frames);
  return readHarness(frame);
}
