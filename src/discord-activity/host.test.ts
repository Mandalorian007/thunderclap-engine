// @vitest-environment happy-dom
import type { DiscordSDK } from '@discord/embedded-app-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDiscordActivityHost, type DiscordActivitySdk, inDiscordActivity } from './index';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

// The real SDK's class must satisfy the structural interface the host takes (compile-time only).
const _realSdkFits = (sdk: DiscordSDK): DiscordActivitySdk => sdk;
void _realSdkFits;

type LayoutListener = (data: { layout_mode: number }) => unknown;

/** A stub SDK: records commands, answers them from `answers`, and fires layout events on demand. */
function stubSdk(
  over: {
    platform?: string;
    ready?: () => Promise<void>;
    authorize?: (args: unknown) => Promise<{ code: string }>;
    openExternalLink?: (args: { url: string }) => Promise<{ opened: boolean | null }>;
    encourage?: () => Promise<{ enabled: boolean }>;
    subscribeFails?: boolean;
  } = {},
) {
  const calls: { cmd: string; args?: unknown }[] = [];
  const listeners = new Set<LayoutListener>();
  const sdk: DiscordActivitySdk = {
    clientId: '1234567890',
    instanceId: 'i-1',
    platform: over.platform ?? 'desktop',
    ready: over.ready ?? (async () => {}),
    subscribe: async (event, fn) => {
      calls.push({ cmd: 'SUBSCRIBE', args: event });
      if (over.subscribeFails) throw { code: 4004, message: 'Invalid event' };
      listeners.add(fn);
    },
    unsubscribe: async (event, fn) => {
      calls.push({ cmd: 'UNSUBSCRIBE', args: event });
      listeners.delete(fn);
    },
    close: (code, message) => calls.push({ cmd: 'CLOSE', args: { code, message } }),
    commands: {
      authorize: async (args) => {
        calls.push({ cmd: 'AUTHORIZE', args });
        return over.authorize ? over.authorize(args) : { code: 'c0de' };
      },
      openExternalLink: async (args) => {
        calls.push({ cmd: 'OPEN_EXTERNAL_LINK', args });
        return over.openExternalLink ? over.openExternalLink(args) : { opened: true };
      },
      encourageHardwareAcceleration: async () => {
        calls.push({ cmd: 'ENCOURAGE_HW_ACCELERATION' });
        return over.encourage ? over.encourage() : { enabled: true };
      },
    },
  };
  const layout = (mode: number) => {
    for (const fn of [...listeners]) fn({ layout_mode: mode });
  };
  return { sdk, calls, listeners, layout };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('inDiscordActivity', () => {
  const at = (href: string) => ({ location: new URL(href) as unknown as Location });
  it('is true on a discordsays.com host with a frame_id', () => {
    expect(inDiscordActivity(at('https://123.discordsays.com/?frame_id=f&instance_id=i'))).toBe(
      true,
    );
    expect(inDiscordActivity(at('https://discordsays.com/?frame_id=f'))).toBe(true);
  });
  it('is false elsewhere or without the launch query', () => {
    expect(inDiscordActivity(at('https://123.discordsays.com/'))).toBe(false);
    expect(inDiscordActivity(at('https://game.example/?frame_id=f'))).toBe(false);
    expect(inDiscordActivity(at('https://evildiscordsays.com/?frame_id=f'))).toBe(false);
    expect(inDiscordActivity()).toBe(false);
  });
});

describe('createDiscordActivityHost', () => {
  it('waits for ready, then is the discord-activity kind with the facet', async () => {
    let ready!: () => void;
    const { sdk, calls } = stubSdk({ ready: () => new Promise<void>((r) => (ready = r)) });
    let done = false;
    const p = createDiscordActivityHost({ sdk }).then((h) => {
      done = true;
      return h;
    });
    await flush();
    expect(done).toBe(false);
    ready();
    const host = await p;
    expect(host.kind).toBe('discord-activity');
    expect(host.discord.instanceId).toBe('i-1');
    expect(host.discord.platform).toBe('desktop');
    expect(host.discord.layout).toBe('focused');
    expect(host.storage.kind).toBe('discord-partitioned');
    expect(host.storage.open()).not.toBeNull();
    expect(host.fullscreen.available()).toBe(false);
    expect(await host.fullscreen.toggle()).toBe(false);
    expect(host.window).toBeUndefined();
    expect(calls).toEqual([{ cmd: 'SUBSCRIBE', args: 'ACTIVITY_LAYOUT_MODE_UPDATE' }]);
  });

  it('rejects when Discord never answers the handshake', async () => {
    vi.useFakeTimers();
    const { sdk } = stubSdk({ ready: () => new Promise<void>(() => {}) });
    const p = createDiscordActivityHost({ sdk, readyTimeoutMs: 500 });
    const caught = p.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(500);
    expect(await caught).toMatch(/no READY/);
  });

  it('authorizeCode asks for identify with this client id; prompt and PKCE pass through', async () => {
    const { sdk, calls } = stubSdk();
    const host = await createDiscordActivityHost({ sdk });
    expect(await host.discord.authorizeCode()).toBe('c0de');
    await host.discord.authorizeCode({ prompt: 'none', codeChallenge: 'ch' });
    const asks = calls.filter((c) => c.cmd === 'AUTHORIZE').map((c) => c.args);
    expect(asks).toEqual([
      { client_id: '1234567890', scope: ['identify'], response_type: 'code' },
      {
        client_id: '1234567890',
        scope: ['identify'],
        response_type: 'code',
        prompt: 'none',
        code_challenge: 'ch',
        code_challenge_method: 'S256',
      },
    ]);
  });

  it('authorizeCode rejects with what Discord answered when the player declines', async () => {
    const refusal = { code: 5000, message: 'User cancelled' };
    const { sdk } = stubSdk({ authorize: () => Promise.reject(refusal) });
    const host = await createDiscordActivityHost({ sdk });
    await expect(host.discord.authorizeCode()).rejects.toBe(refusal);
  });

  it('openExternal goes through openExternalLink and reports a later refusal', async () => {
    const failed: unknown[] = [];
    const { sdk, calls } = stubSdk({ openExternalLink: async () => ({ opened: false }) });
    const host = await createDiscordActivityHost({
      sdk,
      onOpenFailed: (url, why) => failed.push([url, why]),
    });
    const open = vi.spyOn(window, 'open');
    expect(host.openExternal('https://example.com/a', { activation: 'pointer' })).toBe('opened');
    expect(host.openExternal('javascript:alert(1)', { activation: 'pointer' })).toBe('invalid');
    await flush();
    expect(calls.filter((c) => c.cmd === 'OPEN_EXTERNAL_LINK')).toEqual([
      { cmd: 'OPEN_EXTERNAL_LINK', args: { url: 'https://example.com/a' } },
    ]);
    expect(failed).toEqual([['https://example.com/a', 'declined']]);
    expect(open).not.toHaveBeenCalled();
  });

  it('follows the layout; picture-in-picture is background for the lifecycle', async () => {
    const { sdk, layout } = stubSdk();
    const host = await createDiscordActivityHost({ sdk });
    const layouts: string[] = [];
    const states: string[] = [];
    host.discord.onLayout((l) => layouts.push(l));
    const off = host.lifecycle.watch((s) => states.push(s));
    expect(host.lifecycle.state).toBe('active');
    layout(1);
    expect(host.discord.layout).toBe('pip');
    expect(host.lifecycle.state).toBe('background');
    layout(1);
    layout(2);
    layout(0);
    layout(-1);
    expect(layouts).toEqual(['pip', 'grid', 'focused']);
    expect(states).toEqual(['background', 'active']);
    off();
    layout(1);
    expect(states).toEqual(['background', 'active']);
  });

  it('keeps working when the client has no layout event', async () => {
    const { sdk } = stubSdk({ subscribeFails: true });
    const host = await createDiscordActivityHost({ sdk });
    expect(host.discord.layout).toBe('focused');
    host.discord.dispose();
  });

  it('dispose unsubscribes from the layout once', async () => {
    const { sdk, calls, listeners } = stubSdk();
    const host = await createDiscordActivityHost({ sdk });
    host.discord.dispose();
    host.discord.dispose();
    await flush();
    expect(calls.filter((c) => c.cmd === 'UNSUBSCRIBE')).toHaveLength(1);
    expect(listeners.size).toBe(0);
  });

  it('asks for hardware acceleration on desktop only', async () => {
    const desk = await createDiscordActivityHost({ sdk: stubSdk().sdk });
    expect(await desk.discord.askForHardwareAcceleration()).toBe('enabled');
    const no = stubSdk({ encourage: async () => ({ enabled: false }) });
    expect(
      await (await createDiscordActivityHost({ sdk: no.sdk })).discord.askForHardwareAcceleration(),
    ).toBe('declined');
    const broken = stubSdk({ encourage: () => Promise.reject({ code: 4002 }) });
    expect(
      await (
        await createDiscordActivityHost({ sdk: broken.sdk })
      ).discord.askForHardwareAcceleration(),
    ).toBe('unavailable');
    const phone = stubSdk({ platform: 'mobile' });
    const mobile = await createDiscordActivityHost({ sdk: phone.sdk });
    expect(mobile.discord.platform).toBe('mobile');
    expect(await mobile.discord.askForHardwareAcceleration()).toBe('unavailable');
    expect(phone.calls.some((c) => c.cmd === 'ENCOURAGE_HW_ACCELERATION')).toBe(false);
  });

  it('close ends the Activity normally', async () => {
    const { sdk, calls } = stubSdk();
    const host = await createDiscordActivityHost({ sdk });
    host.discord.close('bye');
    expect(calls.at(-1)).toEqual({ cmd: 'CLOSE', args: { code: 1000, message: 'bye' } });
  });

  it("reads Discord's safe-area variables before env()", async () => {
    const host = await createDiscordActivityHost({ sdk: stubSdk().sdk });
    // happy-dom does not resolve var() in padding, so check what the probe asks for instead.
    const append = vi.spyOn(document.body, 'append');
    host.safeArea.insets();
    const probe = append.mock.calls[0]?.[0] as HTMLElement;
    expect(probe.style.cssText).toContain('--discord-safe-area-inset-top');
    expect(probe.style.cssText.indexOf('--discord-safe-area-inset-top')).toBeLessThan(
      probe.style.cssText.indexOf('env(safe-area-inset-top'),
    );
  });
});
