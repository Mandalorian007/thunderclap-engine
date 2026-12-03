/**
 * Game events (`@thunderclap-engine/engine/events`) on every matrix row, against
 * harness/events.html (no WebGPU; an in-page fake hub as the transport; `MemoryStorage`, so rows
 * share nothing): a live send with its grant, offline play kept and caught up after a reload
 * with one `catchup` grant batch, a rejected batch in the dead letters, and `stats()` reflecting
 * each step. On the itch-iframe row the page runs inside the cross-site wrapper.
 */
import type { Frame } from '@playwright/test';
import type { HarnessEventsState } from '../harness/events-state';
import { expect, harnessFrame, test } from './fixtures';
import { HARNESS_URL, WRAPPER_URL } from './ports';

let frame: Frame;

test.beforeEach(async ({ page, wrapper }) => {
  if (wrapper === 'top') {
    await page.goto(`${HARNESS_URL}events.html`);
    frame = page.mainFrame();
  } else {
    await page.goto(`${WRAPPER_URL}?page=${encodeURIComponent('events.html')}`);
    frame = await harnessFrame(page);
  }
  await expect.poll(() => read().then((s) => s.ready)).toBe(true);
});

function read(): Promise<HarnessEventsState> {
  return frame.evaluate(() => {
    const s = window.__harnessEvents?.state;
    if (!s) throw new Error('window.__harnessEvents missing');
    return JSON.parse(JSON.stringify(s)) as HarnessEventsState;
  });
}

test('a live event reaches the hub and its grant comes back as live', async () => {
  const fresh = await read();
  expect(fresh.player).toMatch(/^[0-9a-f]{8}$/);
  expect(fresh.stats).toMatchObject({ pending: 0, last: null, deadLetters: 0 });

  await frame.locator('#emit').click();
  await expect.poll(() => read().then((s) => s.received)).toEqual(['harness.run_completed']);
  await expect
    .poll(() => read().then((s) => s.grants))
    .toEqual([{ mode: 'live', titles: ['+10 XP'] }]);
  const s = await read();
  expect(s.stats).toMatchObject({ pending: 0, failures: 0, retryAt: null });
  expect(s.stats?.last).toMatchObject({ mode: 'live', events: 1, accepted: 1, grants: 1 });
  await expect(frame.locator('#grants li')).toHaveText(['live: +10 XP (sign in to claim)']);
  await expect(frame.locator('#stats')).toContainText('live: 1 accepted');
});

test('offline play is kept, then sent as one catch-up after a reload', async () => {
  await frame.locator('#online').click();
  expect((await read()).online).toBe(false);
  await frame.locator('#emit').click();
  await frame.locator('#emit').click();
  await frame.locator('#emit').click();
  // The live window passes, the send fails, and the events stay with a retry scheduled.
  await expect.poll(() => read().then((s) => s.stats?.failures)).toBe(1);
  let s = await read();
  expect(s.stats?.pending).toBe(3);
  expect(s.stats?.retryAt).not.toBeNull();
  expect(s.stats?.last?.error).toContain('offline');
  expect(s.received).toEqual([]);
  await expect(frame.locator('#stats')).toContainText('failed');

  // Back online in a fresh client on the same storage: the backlog goes as catch-up.
  await frame.evaluate(() => {
    window.__harnessEvents?.setOnline(true);
    window.__harnessEvents?.reload();
  });
  await expect.poll(() => read().then((s) => s.received.length)).toBe(3);
  await expect
    .poll(() => read().then((s) => s.grants))
    .toEqual([{ mode: 'catchup', titles: ['+10 XP', '+10 XP', '+10 XP'] }]);
  s = await read();
  expect(s.clients).toBe(2);
  expect(s.stats).toMatchObject({ pending: 0, failures: 0, retryAt: null });
});

test('a rejected batch lands in the dead letters and is not retried', async () => {
  await frame.locator('#reject').click();
  await frame.locator('#emit').click();
  await expect.poll(() => read().then((s) => s.stats?.deadLetters)).toBe(1);
  const s = await read();
  expect(s.stats).toMatchObject({ pending: 0, failures: 0 });
  expect(s.stats?.last).toMatchObject({ rejected: 1, accepted: 0 });
  expect(s.received).toEqual([]);
  expect(s.grants).toEqual([]);
  await expect(frame.locator('#dead li')).toHaveText(['harness.run_completed #1: bad_payload']);

  // The next batch is accepted as usual.
  await frame.locator('#flush').click();
  await frame.locator('#emit').click();
  await expect.poll(() => read().then((st) => st.received)).toEqual(['harness.run_completed']);
});
