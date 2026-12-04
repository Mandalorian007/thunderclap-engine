/**
 * The Discord Activity host (`@thunderclap-engine/engine/discord-activity`, E-047) with the real
 * `@discord/embedded-app-sdk`, against harness/discord-activity.html: a fake Discord client that
 * frames the Activity page and speaks the SDK's postMessage protocol (handshake, READY, command
 * replies, layout dispatches). No WebGPU. Runs on top-level rows only: a Discord Activity is
 * never inside an itch-style wrapper.
 */
import type { Frame, Page } from '@playwright/test';
import type { HarnessActivityState, HarnessDiscordState } from '../harness/discord-activity-state';
import { expect, test } from './fixtures';
import { HARNESS_URL } from './ports';

let page: Page;
let activity: Frame;

test.beforeEach(async ({ page: p, wrapper }) => {
  test.skip(wrapper !== 'top', 'a Discord Activity runs in Discord, not in an itch wrapper');
  page = p;
  await page.goto(`${HARNESS_URL}discord-activity.html`);
  const handle = await page.locator('#activity').elementHandle();
  const f = await handle?.contentFrame();
  if (!f) throw new Error('the Activity frame is missing');
  activity = f;
  await expect.poll(() => act().then((s) => s.ready || s.error)).toBe(true);
});

function act(): Promise<HarnessActivityState> {
  return activity.evaluate(() => {
    const s = window.__harnessActivity?.state;
    if (!s) throw new Error('window.__harnessActivity missing');
    return JSON.parse(JSON.stringify(s)) as HarnessActivityState;
  });
}

function discord(): Promise<HarnessDiscordState> {
  return page.evaluate(() => {
    const s = window.__harnessDiscord?.state;
    if (!s) throw new Error('window.__harnessDiscord missing');
    return JSON.parse(JSON.stringify(s)) as HarnessDiscordState;
  });
}

test('the SDK handshake gives a discord-activity host that subscribes to the layout', async () => {
  const s = await act();
  expect(s.error).toBeNull();
  expect(s).toMatchObject({
    kind: 'discord-activity',
    instanceId: 'harness-instance',
    platform: 'desktop',
    storageKind: 'discord-partitioned',
    layout: 'focused',
    method: 'activity',
  });
  const d = await discord();
  expect(d.handshake).toMatchObject({ v: 1, client_id: '1234567890', frame_id: 'harness-frame' });
  expect(d.commands).toContainEqual({
    cmd: 'SUBSCRIBE',
    args: null,
    evt: 'ACTIVITY_LAYOUT_MODE_UPDATE',
  });
  await expect(activity.locator('#status')).toContainText('host discord-activity');
});

test('picture-in-picture is background and flushes the events outbox at once', async () => {
  await activity.locator('#emit').click();
  // The live window is a minute: nothing is sent until the Activity leaves the foreground.
  await page.waitForTimeout(300);
  expect((await act()).received).toEqual([]);

  await page.locator('#pip').click();
  await expect.poll(() => act().then((s) => s.received)).toEqual(['harness.run_completed']);
  let s = await act();
  expect(s.layout).toBe('pip');
  expect(s.lifecycle).toEqual(['background']);

  await page.locator('#focused').click();
  await expect.poll(() => act().then((x) => x.lifecycle)).toEqual(['background', 'active']);
  s = await act();
  expect(s.layouts).toEqual(['pip', 'focused']);
});

test('Link Discord authorizes in the frame with PKCE and links the code as an activity flow', async () => {
  await activity.locator('#link').click();
  await expect.poll(() => act().then((s) => s.signIn)).toBe('signed-in');

  const ask = (await discord()).commands.find((c) => c.cmd === 'AUTHORIZE');
  expect(ask?.args).toMatchObject({
    client_id: '1234567890',
    scope: ['identify'],
    response_type: 'code',
    code_challenge_method: 'S256',
  });
  const challenge = (ask?.args as { code_challenge?: string } | undefined)?.code_challenge;
  expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);

  const [body] = (await act()).linkBodies;
  expect(body).toMatchObject({ game_id: 'harness', code: 'code-for-1234567890', flow: 'activity' });
  expect(body).not.toHaveProperty('redirect_uri');
  const verifier = (body as { code_verifier: string }).code_verifier;
  expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  // The challenge Discord got is the S256 of the verifier the hub got.
  const derived = await activity.evaluate(async (v) => {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
    return btoa(String.fromCharCode(...new Uint8Array(d)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  }, verifier);
  expect(derived).toBe(challenge);
  await expect(activity.locator('#status')).toContainText('signed-in');
});

test('declining in Discord is access_denied and reaches no hub', async () => {
  await page.locator('#decline').click();
  await activity.locator('#link').click();
  await expect.poll(() => act().then((s) => s.signIn)).toBe('error:access_denied');
  expect((await act()).linkBodies).toEqual([]);
});

test('an external link goes to Discord, not window.open', async () => {
  await activity.locator('#open').click();
  await expect
    .poll(() => discord().then((d) => d.commands.filter((c) => c.cmd === 'OPEN_EXTERNAL_LINK')))
    .toEqual([{ cmd: 'OPEN_EXTERNAL_LINK', args: { url: 'https://example.com/thunderclap' } }]);
  expect((await act()).opened).toBe('opened');
  expect(page.context().pages()).toHaveLength(1);
});
