import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostKind, HostLifecycle, HostLifecycleState } from '../host/index';
import { MemoryStorage } from '../save/index';
import { createStormwatch, type FetchLike, type StormwatchPage } from './index';

const HUB = 'https://hub.example';
const identity = { playerId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', playerKey: 'k'.repeat(43) };
const CLAIM = 'c'.repeat(43);
const DISCORD = 'https://hub.example/v1/link/discord/go?state=s';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

function token(claims: Record<string, unknown>): string {
  const b = btoa(JSON.stringify(claims)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b}.c2ln`;
}

const account = { id: 'a1', name: 'Nimbus', avatar: null };
const session = token({ acc: 'a1', pid: identity.playerId, gid: 'g', exp: 4_000_000_000_000 });

/** A hub whose claim answers come from `claims` in order (the last one repeats). */
function fakeHub(claims: Array<() => Response>, now = () => Date.now()) {
  const paths: string[] = [];
  const bodies: unknown[] = [];
  let i = 0;
  const fetch: FetchLike = async (url, init) => {
    const path = url.slice(HUB.length);
    paths.push(path);
    bodies.push(init?.body ? JSON.parse(String(init.body)) : undefined);
    if (path === '/v1/link/discord/begin') {
      return json(200, { url: DISCORD, claim: CLAIM, expires_at: now() + 600_000 });
    }
    if (path === '/v1/link/claim') {
      const answer = claims[Math.min(i, claims.length - 1)]!;
      i++;
      return answer();
    }
    return json(404, { error: 'not_found' });
  };
  return {
    fetch,
    paths,
    bodies,
    claimCount: () => paths.filter((p) => p === '/v1/link/claim').length,
  };
}

const pending = () => json(202, { status: 'pending' });
const linked = () => json(200, { status: 'linked', session, account });

function fakeLifecycle() {
  const watchers = new Set<(s: HostLifecycleState) => void>();
  const lifecycle: HostLifecycle = {
    state: 'active',
    watch: (fn) => {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
  };
  return {
    lifecycle,
    emit: (s: HostLifecycleState) => {
      for (const w of watchers) w(s);
    },
    watchers,
  };
}

function makeHost(opened: string[], kind: HostKind = 'electron') {
  return {
    kind,
    storage: { open: () => null, persist: async () => false },
    openExternal: (url: string) => {
      opened.push(url);
      return 'opened' as const;
    },
  };
}

describe('browser sign-in', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('begins with identity, opens the URL, polls until linked and stores the session', async () => {
    const hub = fakeHub([pending, pending, linked]);
    const opened: string[] = [];
    const storage = new MemoryStorage();
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage,
      fetch: hub.fetch,
      host: makeHost(opened) as never,
    });
    const s = await sw.beginBrowserSignIn();
    expect(hub.bodies[0]).toEqual({
      game_id: 'g',
      player_id: identity.playerId,
      player_key: identity.playerKey,
    });
    expect(s.url).toBe(DISCORD);
    expect(s.url).not.toContain(identity.playerKey);
    expect(s.url).not.toContain(CLAIM);
    expect(s.open('pointer')).toBe('opened');
    expect(opened).toEqual([DISCORD]);
    await vi.advanceTimersByTimeAsync(2000 * 3);
    const r = await s.wait();
    expect(r).toMatchObject({ status: 'signed-in' });
    expect(hub.bodies[1]).toEqual({
      player_id: identity.playerId,
      player_key: identity.playerKey,
      claim: CLAIM,
    });
    expect(sw.getSession()?.accountId).toBe('a1');
    expect(sw.resumeBrowserSignIn()).toBeNull();
    expect(hub.claimCount()).toBe(3);
  });

  it('closes the browser through the host after a successful claim, not after a refusal', async () => {
    const closed: string[] = [];
    const run = async (answers: Array<() => Response>) => {
      const hub = fakeHub(answers);
      const sw = createStormwatch({
        hubUrl: HUB,
        gameId: 'g',
        identity,
        storage: null,
        fetch: hub.fetch,
        host: { ...makeHost([], 'capacitor'), closeExternal: () => closed.push('close') } as never,
      });
      const s = await sw.beginBrowserSignIn();
      expect(s.closesBrowser).toBe(true);
      s.open('pointer');
      await vi.advanceTimersByTimeAsync(2000 * 2);
      return s.wait();
    };
    expect(await run([pending, linked])).toMatchObject({ status: 'signed-in' });
    expect(closed).toEqual(['close']);
    expect(await run([() => json(400, { error: 'access_denied' })])).toMatchObject({
      status: 'error',
    });
    expect(closed).toEqual(['close']);
  });

  it('a host without closeExternal, or one that throws, still signs in', async () => {
    const hub = fakeHub([linked]);
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      fetch: hub.fetch,
      host: {
        ...makeHost([]),
        closeExternal: () => {
          throw new Error('no sheet');
        },
      } as never,
    });
    const s = await sw.beginBrowserSignIn();
    s.open('pointer');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await s.wait()).toMatchObject({ status: 'signed-in' });
  });

  it('closesBrowser is false for a host without closeExternal (Android, desktop), and it still signs in', async () => {
    const hub = fakeHub([pending, linked]);
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      fetch: hub.fetch,
      host: makeHost([], 'capacitor') as never,
    });
    const s = await sw.beginBrowserSignIn();
    expect(s.closesBrowser).toBe(false);
    s.open('pointer');
    await vi.advanceTimersByTimeAsync(2000 * 2);
    expect(await s.wait()).toMatchObject({ status: 'signed-in' });
  });

  it('refuses a begin url that is not https unless allowLoopbackHttp', async () => {
    const httpGo = 'http://127.0.0.1:9/v1/link/discord/go?state=s';
    const fetch: FetchLike = async () =>
      json(200, { url: httpGo, claim: CLAIM, expires_at: Date.now() + 600_000 });
    const make = (allowLoopbackHttp?: boolean) =>
      createStormwatch({
        hubUrl: HUB,
        gameId: 'g',
        identity,
        storage: null,
        fetch,
        host: makeHost([]) as never,
        ...(allowLoopbackHttp ? { allowLoopbackHttp } : {}),
      });
    await expect(make().beginBrowserSignIn()).rejects.toMatchObject({ code: 'bad_reply' });
    expect((await make(true).beginBrowserSignIn()).url).toBe(httpGo);
  });

  it('reports the hub refusal (access_denied) and stops', async () => {
    const hub = fakeHub([pending, () => json(400, { error: 'access_denied', message: 'x' })]);
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      fetch: hub.fetch,
      host: makeHost([]) as never,
    });
    const s = await sw.beginBrowserSignIn();
    s.open('pointer');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await s.wait()).toEqual({ status: 'error', error: 'access_denied' });
    expect(hub.claimCount()).toBe(2);
    expect(sw.getSession()).toBeNull();
  });

  it('backs off on 429, 5xx and no answer, then still links', async () => {
    let n = 0;
    const hub = fakeHub([
      () => json(503, { error: 'unavailable' }),
      () => json(429, { error: 'rate_limited' }, { 'retry-after': '20' }),
      () => {
        n++;
        throw new TypeError('offline');
      },
      linked,
    ]);
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      fetch: hub.fetch,
      host: makeHost([]) as never,
    });
    const s = await sw.beginBrowserSignIn();
    s.open('pointer');
    await vi.advanceTimersByTimeAsync(2000); // 503
    expect(hub.claimCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(3999);
    expect(hub.claimCount()).toBe(1); // backoff 4s
    await vi.advanceTimersByTimeAsync(1); // 429, Retry-After 20s
    expect(hub.claimCount()).toBe(2);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(hub.claimCount()).toBe(2);
    await vi.advanceTimersByTimeAsync(1000); // offline
    expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await s.wait()).toMatchObject({ status: 'signed-in' });
  });

  it('checks again when the app comes back to the front', async () => {
    const hub = fakeHub([linked]);
    const lc = fakeLifecycle();
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      fetch: hub.fetch,
      host: { ...makeHost([]), lifecycle: lc.lifecycle } as never,
      pollMs: 60_000,
    });
    const s = await sw.beginBrowserSignIn();
    s.open('pointer');
    expect(hub.claimCount()).toBe(0);
    lc.emit('background');
    expect(hub.claimCount()).toBe(0);
    lc.emit('active');
    await vi.advanceTimersByTimeAsync(0);
    expect(hub.claimCount()).toBe(1);
    expect(await s.wait()).toMatchObject({ status: 'signed-in' });
    expect(lc.watchers.size).toBe(0);
  });

  it('cancel() stops polling and forgets the pending sign-in', async () => {
    const hub = fakeHub([pending]);
    const storage = new MemoryStorage();
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage,
      fetch: hub.fetch,
      host: makeHost([]) as never,
    });
    const s = await sw.beginBrowserSignIn();
    s.open('pointer');
    await vi.advanceTimersByTimeAsync(2000);
    s.cancel();
    expect(await s.wait()).toEqual({ status: 'error', error: 'cancelled' });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(hub.claimCount()).toBe(1);
    expect(sw.resumeBrowserSignIn()).toBeNull();
  });

  it('gives up as expired when the hub never answers past expiresAt', async () => {
    const hub = fakeHub([() => json(503, {})]);
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      fetch: hub.fetch,
      host: makeHost([]) as never,
    });
    const s = await sw.beginBrowserSignIn();
    s.open('pointer');
    await vi.advanceTimersByTimeAsync(700_000);
    expect(await s.wait()).toEqual({ status: 'error', error: 'expired' });
  });

  it('resumes a pending sign-in after a restart, without opening anything', async () => {
    const storage = new MemoryStorage();
    const hub = fakeHub([pending, linked]);
    const first = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage,
      fetch: hub.fetch,
      host: makeHost([]) as never,
    });
    await first.beginBrowserSignIn();
    const opened: string[] = [];
    const again = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage,
      fetch: hub.fetch,
      host: makeHost(opened) as never,
    });
    const s = again.resumeBrowserSignIn();
    expect(s?.url).toBe(DISCORD);
    const r = s!.wait();
    await vi.advanceTimersByTimeAsync(4000);
    expect(await r).toMatchObject({ status: 'signed-in' });
    expect(opened).toEqual([]);
    expect(again.getSession()?.accountId).toBe('a1');
  });

  it('refuses a session for another player (wrong_player) and stores nothing', async () => {
    const other = token({
      acc: 'a1',
      pid: '0190a1b2-0000-7e5f-8a9b-0c1d2e3f4a5b',
      gid: 'g',
      exp: 4_000_000_000_000,
    });
    const hub = fakeHub([() => json(200, { status: 'linked', session: other, account })]);
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      fetch: hub.fetch,
      host: makeHost([]) as never,
    });
    const s = await sw.beginBrowserSignIn();
    s.open('pointer');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await s.wait()).toEqual({ status: 'error', error: 'wrong_player' });
    expect(sw.getSession()).toBeNull();
  });

  it('refuses a malformed begin reply and surfaces hub refusals', async () => {
    const bad: FetchLike = async () =>
      json(200, { url: 'http://evil.example', claim: CLAIM, expires_at: 1 });
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      fetch: bad,
      host: makeHost([]) as never,
    });
    expect(await sw.beginBrowserSignIn().catch((e) => e)).toMatchObject({ code: 'bad_reply' });
    const refuse: FetchLike = async () => json(403, { error: 'bad_player_key', message: 'no' });
    const sw2 = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      fetch: refuse,
      host: makeHost([]) as never,
    });
    expect(await sw2.beginBrowserSignIn().catch((e) => e)).toMatchObject({
      status: 403,
      code: 'bad_player_key',
    });
  });
});

describe('signInMethod', () => {
  const page = (href: string, standalone = false, iosStandalone?: boolean): StormwatchPage => ({
    location: { href, hash: '', assign: () => {} },
    history: { state: null, replaceState: () => {} },
    matchMedia: (q) => ({ matches: standalone && q === '(display-mode: standalone)' }),
    navigator: iosStandalone === undefined ? {} : { standalone: iosStandalone },
  });
  const method = (kind: HostKind, p: StormwatchPage) =>
    createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      page: p,
      host: makeHost([], kind) as never,
    }).signInMethod();

  it('is activity inside a Discord Activity', () => {
    expect(method('discord-activity', page('https://123.discordsays.com/?frame_id=f'))).toBe(
      'activity',
    );
  });
  it('is browser for the Electron shell and Capacitor apps', () => {
    expect(method('electron', page('app://bundle/index.html'))).toBe('browser');
    expect(method('capacitor', page('https://localhost/'))).toBe('browser');
  });
  it('is browser for a non-http page or an installed PWA, redirect for a web tab', () => {
    expect(method('web', page('file:///game/index.html'))).toBe('browser');
    expect(method('web', page('https://game.example/', true))).toBe('browser');
    expect(method('web', page('https://game.example/', false, true))).toBe('browser');
    expect(method('web', page('https://game.example/'))).toBe('redirect');
  });
});
