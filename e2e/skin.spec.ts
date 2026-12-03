/**
 * The skinning demo (harness/skin.html) on every matrix row:
 *
 * - the page boots WebGPU, draws two skinned tubes from one palette next to a lit, shadowed
 *   scene, and logs no error;
 * - the tubes move: the tip probe (a point under the top of the first tube, placed by the same
 *   joint matrices the GPU reads) travels across the screen, and the pixel where the tip was
 *   changes colour one second later, while the foot of the tube, held by joint 0, stays put.
 */
import type { Frame, Page } from '@playwright/test';
import type { HarnessSkinState, SkinProbe } from '../harness/skin-state';
import { expect, harnessFrame, test } from './fixtures';
import { HARNESS_URL, WRAPPER_URL } from './ports';

interface Pt {
  x: number;
  y: number;
}
type Rgb = [number, number, number];

let frame: Frame;
const errors: string[] = [];

async function open(page: Page, wrapper: string): Promise<void> {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  if (wrapper === 'top') {
    await page.goto(`${HARNESS_URL}skin.html`);
    frame = page.mainFrame();
  } else {
    await page.goto(`${WRAPPER_URL}?page=${encodeURIComponent('skin.html')}`);
    frame = await harnessFrame(page);
  }
  await expect
    .poll(async () => {
      const s = await read().catch(() => null);
      if (s?.ready && s.gpu !== 'ok') throw new Error(`skin demo: ${s.gpu}`);
      return s?.ready ? s.frames : -1;
    })
    .toBeGreaterThanOrEqual(5);
}

function read(): Promise<HarnessSkinState> {
  return frame.evaluate(() => {
    const s = window.__harnessSkin?.state;
    if (!s) throw new Error('window.__harnessSkin missing');
    return JSON.parse(JSON.stringify(s)) as HarnessSkinState;
  });
}

/** The canvas box in page CSS px. */
async function canvasBox(): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await frame.locator('canvas').first().boundingBox();
  if (!box) throw new Error('no canvas');
  return box;
}

/** Logical canvas px to page CSS px. */
async function toPage(p: SkinProbe): Promise<Pt> {
  const box = await canvasBox();
  const { logical } = await read();
  return {
    x: box.x + (p.x / logical.width) * box.width,
    y: box.y + (p.y / logical.height) * box.height,
  };
}

/**
 * Hold the tubes at animation time `t`, wait until two frames at that pose have been presented,
 * and take a screenshot. The pose cannot move during the screenshot, so the pixels and the
 * read's probes are one pose however slow a loaded machine is (the old version raced the live
 * sway against the screenshot and timed out under a parallel run).
 */
async function snapshot(page: Page, t: number): Promise<{ png: string; s: HarnessSkinState }> {
  const start = (await read()).frames;
  await frame.evaluate((at) => window.__harnessSkin?.hold(at), t);
  await expect
    .poll(async () => {
      const s = await read();
      return s.time === t ? s.frames - start : -1;
    })
    .toBeGreaterThanOrEqual(2);
  const before = await read();
  const png = (await page.screenshot({ scale: 'css', animations: 'disabled' })).toString('base64');
  const s = await read();
  expect(s.time).toBe(t);
  expect(s.probes.tip).toEqual(before.probes.tip);
  return { png, s };
}

/** Average colour of the 3×3 CSS px around each page point of a `snapshot`'s screenshot. */
async function pixels(page: Page, png: string, points: Pt[]): Promise<Rgb[]> {
  return page.evaluate(
    async ([b64, pts]) => {
      const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d');
      if (!g) throw new Error('no 2d context');
      g.drawImage(bmp, 0, 0);
      return pts.map((p) => {
        const d = g.getImageData(Math.round(p.x) - 1, Math.round(p.y) - 1, 3, 3).data;
        const out: [number, number, number] = [0, 0, 0];
        for (let i = 0; i < d.length; i += 4) {
          out[0] += d[i]! / 9;
          out[1] += d[i + 1]! / 9;
          out[2] += d[i + 2]! / 9;
        }
        return out;
      });
    },
    [png, points] as const,
  );
}

const dist = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('boots two skinned tubes from one palette in a lit, shadowed scene', async ({
  page,
  wrapper,
}) => {
  await open(page, wrapper);
  // Full bend: sin(2π · 0.125 · 2) = 1.
  const { png, s } = await snapshot(page, 2);
  expect(s.sway).toBeCloseTo(1, 3);
  expect(s.gpuErrors).toBe(0);
  // Ground, a shadow-casting block and two tubes (one skinned material, one palette).
  expect(s.stats.instances).toBe(4);
  expect(s.skin).toEqual({ joints: 3, instances: 2, tubes: 2 });
  expect(s.shadow).toEqual({ enabled: true, size: 2048 });
  const [tip, ground] = await pixels(page, png, [
    await toPage(s.probes.tip),
    await toPage(s.probes.ground),
  ]);
  // The first tube is orange: the tip probe, placed by the CPU copy of the joint matrices,
  // lands on the GPU-skinned tube (red well above blue; not the dark blue sky).
  expect(tip![0], `tip ${tip}`).toBeGreaterThan(tip![2] + 60);
  expect(tip![0]).toBeGreaterThan(100);
  // The lit ground is neither the sky nor a tube.
  expect(ground![1], `ground ${ground}`).toBeGreaterThan(ground![2]);
  expect(ground![0] + ground![1] + ground![2]).toBeGreaterThan(120);
  expect(errors).toEqual([]);
});

test('the joints sway the tube: the tip probe moves and its old pixel changes colour after one second', async ({
  page,
  wrapper,
}) => {
  await open(page, wrapper);
  // The live loop animates: animation time and the sway advance on their own.
  const live = await read();
  await expect.poll(async () => (await read()).time).toBeGreaterThan(live.time + 0.2);
  expect((await read()).sway).not.toBe(live.sway);
  // Then two held poses one second of animation apart: upright (sway 0) and an eighth of a
  // cycle later (sway sin(π/4)). Held, so a slow screenshot cannot blur the comparison.
  const { png: pngA, s: a } = await snapshot(page, 8);
  const tipA = await toPage(a.probes.tip);
  const [colourA] = await pixels(page, pngA, [tipA]);
  const { png: pngB, s: b } = await snapshot(page, 9);
  expect(b.frames).toBeGreaterThan(a.frames);
  expect(Math.abs(b.sway), `sway ${a.sway} -> ${b.sway}`).toBeGreaterThan(0.4);
  // The tip travelled (logical px) and its world position changed; the foot stayed.
  const moved = Math.hypot(b.probes.tip.x - a.probes.tip.x, b.probes.tip.y - a.probes.tip.y);
  expect(
    moved,
    `tip ${JSON.stringify(a.probes.tip)} -> ${JSON.stringify(b.probes.tip)}`,
  ).toBeGreaterThan(60);
  expect(b.tipWorld).not.toEqual(a.tipWorld);
  expect(Math.abs(b.probes.base.x - a.probes.base.x)).toBeLessThan(2);
  expect(Math.abs(b.probes.base.y - a.probes.base.y)).toBeLessThan(2);
  // Where the tip was is now something else (sky, ground or the tube's side), and where the
  // tip is now is orange again.
  const [colourOld, colourNew] = await pixels(page, pngB, [tipA, await toPage(b.probes.tip)]);
  expect(dist(colourOld!, colourA!), `then ${colourA} now ${colourOld}`).toBeGreaterThan(40);
  expect(colourNew![0], `new tip ${colourNew}`).toBeGreaterThan(colourNew![2] + 60);
  expect(b.gpuErrors).toBe(0);
  expect(errors).toEqual([]);
});
