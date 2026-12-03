/**
 * Engine e2e fixtures. `harness` is the frame that runs the harness page: the page itself, or
 * the cross-origin iframe inside the itch-style wrapper. Specs read `window.__harness` through
 * `readHarness` and drive it the same way in both cases.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, expect, type Frame, type Page } from '@playwright/test';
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
  let frame: Frame;
  if (wrapper === 'top') {
    await page.goto(`${HARNESS_URL}game.html${query}`);
    frame = page.mainFrame();
  } else {
    await page.goto(`${WRAPPER_URL}?page=${encodeURIComponent(`game.html${query}`)}`);
    frame = await harnessFrame(page);
  }
  await expect
    .poll(async () => {
      const s = await readGame(frame).catch(() => null);
      if (s?.ready && s.gpu !== 'ok') throw new Error(`createGame: ${s.gpu}`);
      return s?.ready ? s.frames : -1;
    })
    .toBeGreaterThanOrEqual(frames);
  return frame;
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
  harness: async ({ page, wrapper }, use) => {
    await use(await openHarness(page, wrapper));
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
