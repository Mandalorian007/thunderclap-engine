import { describe, expect, it, vi } from 'vitest';
import { FakeTimers } from '../net/fake-timers.test-util';
import { MemoryStorage } from '../save/storage';
import {
  base64url,
  createEvents,
  type EventResult,
  type EventsOptions,
  type EventsReply,
  EventsTransportError,
  type GameEvent,
  loadPlayerIdentity,
  uuidv7,
} from './index';

type Ev = {
  'g.run_completed': { score: number };
  'g.opened': undefined;
};

/** A seeded byte source (xorshift), so ids and jitter are reproducible. */
function seeded(seed = 1) {
  let s = seed >>> 0 || 1;
  return (b: Uint8Array) => {
    for (let i = 0; i < b.length; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      b[i] = s & 255;
    }
  };
}

type Handler = (batch: readonly GameEvent[]) => Promise<EventsReply<string>>;

const acceptAll: Handler = async (batch) => ({
  results: batch.map((e) => ({ event_id: e.event_id, status: 'accepted' as const })),
  grants: [],
});

function setup(
  opts: Partial<EventsOptions<Ev, string>> & { handler?: Handler; storage?: MemoryStorage } = {},
) {
  const timers = new FakeTimers();
  const storage = opts.storage ?? new MemoryStorage();
  const calls: GameEvent[][] = [];
  let handler: Handler = opts.handler ?? acceptAll;
  let t = 1_700_000_000_000;
  const ev = createEvents<Ev, string>({
    gameId: 'g',
    storage,
    timers,
    clock: () => (t += 1),
    random: seeded(7),
    win: null,
    start: false,
    ...opts,
    transport: (batch) => {
      calls.push([...batch]);
      return handler(batch);
    },
  });
  return {
    ev,
    timers,
    storage,
    calls,
    setHandler: (h: Handler) => {
      handler = h;
    },
  };
}

describe('ids', () => {
  it('uuidv7 has the version, the variant and the timestamp', () => {
    const id = uuidv7(0x0189_abcd_ef01, seeded(3));
    expect(id).toMatch(/^0189abcd-ef01-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuidv7(1, seeded(3)) < uuidv7(2, seeded(3))).toBe(true);
  });

  it('base64url', () => {
    expect(base64url(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
    expect(base64url(new TextEncoder().encode('hello'))).toBe('aGVsbG8');
    expect(base64url(new Uint8Array(32)).length).toBe(43);
  });
});

describe('identity', () => {
  it('is made once and stable across reloads', () => {
    const storage = new MemoryStorage();
    const a = loadPlayerIdentity({ storage, random: seeded(1) });
    const b = loadPlayerIdentity({ storage, random: seeded(2) });
    expect(b).toEqual(a);
    expect(a.playerId).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.playerKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.parse(storage.getItem('thunderclap:player')!)).toEqual({
      id: a.playerId,
      key: a.playerKey,
    });
  });

  it('replaces a corrupt record and survives no storage', () => {
    const storage = new MemoryStorage();
    storage.setItem('thunderclap:player', '{bad');
    const a = loadPlayerIdentity({ storage });
    expect(loadPlayerIdentity({ storage })).toEqual(a);
    expect(loadPlayerIdentity({ storage: null }).playerKey).toHaveLength(43);
  });
});

describe('events', () => {
  it('builds the envelope and stores it before sending', async () => {
    const { ev, storage, calls, timers } = setup();
    const e = ev.emit('g.run_completed', { score: 3 })!;
    expect(e).toMatchObject({
      game_id: 'g',
      player_id: ev.identity.playerId,
      type: 'g.run_completed',
      seq: 1,
      schema_version: 1,
      payload: { score: 3 },
    });
    expect(storage.getItem(`thunderclap:events:g:e:${e.event_id}`)).toBe(JSON.stringify(e));
    expect(JSON.stringify(e)).not.toContain(ev.identity.playerKey);
    expect(ev.pending).toBe(1);
    expect(calls.length).toBe(0);
    await timers.advance(1499);
    expect(calls.length).toBe(0);
    await timers.advance(1);
    expect(calls.length).toBe(1);
    expect(ev.pending).toBe(0);
    expect(storage.getItem(`thunderclap:events:g:e:${e.event_id}`)).toBeNull();
  });

  it('uses schema versions per type and typed payloads', () => {
    const { ev } = setup({ versions: { 'g.opened': 3 } });
    expect(ev.emit('g.opened')!.schema_version).toBe(3);
    // @ts-expect-error wrong payload
    ev.emit('g.run_completed', { score: 'x' });
    // @ts-expect-error unknown type
    ev.emit('g.nope');
  });

  it('live batches hold at most 50; seq is monotonic and drained in order', async () => {
    const { ev, calls, timers } = setup();
    for (let i = 0; i < 120; i++) ev.emit('g.run_completed', { score: i });
    await timers.advance(1500);
    expect(calls.map((c) => c.length)).toEqual([50, 50, 20]);
    const seqs = calls.flat().map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(120);
  });

  it('keeps the same event_id across retries, with capped jittered backoff', async () => {
    const { ev, calls, timers, setHandler } = setup();
    setHandler(() => Promise.reject(new TypeError('offline')));
    const onError = vi.fn();
    const e = ev.emit('g.run_completed', { score: 1 })!;
    await timers.advance(1500);
    expect(calls.length).toBe(1);
    // Backoff: base 2 s, jitter in [1 s, 2 s), then [2 s, 4 s), ... capped at 5 min.
    await timers.advance(999);
    expect(calls.length).toBe(1);
    await timers.advance(1001);
    expect(calls.length).toBe(2);
    await timers.advance(4000);
    expect(calls.length).toBe(3);
    for (let i = 0; i < 20; i++) await timers.advance(300_000);
    const n = calls.length;
    await timers.advance(300_000);
    expect(calls.length).toBe(n + 1); // at the cap: one try per 5 minutes at most
    expect(new Set(calls.flat().map((x) => x.event_id))).toEqual(new Set([e.event_id]));
    setHandler(acceptAll);
    await timers.advance(300_000);
    expect(ev.pending).toBe(0);
    expect(onError).not.toHaveBeenCalled(); // (this setup passed no onError)
  });

  it('retries 429 and 5xx-style errors, honouring retryAfterMs', async () => {
    const { ev, calls, timers, setHandler } = setup();
    setHandler(() =>
      Promise.reject(
        new EventsTransportError('slow down', {
          retryable: true,
          status: 429,
          retryAfterMs: 30_000,
        }),
      ),
    );
    ev.emit('g.opened');
    await timers.advance(1500);
    await timers.advance(29_999);
    expect(calls.length).toBe(1);
    setHandler(acceptAll);
    await timers.advance(1);
    expect(calls.length).toBe(2);
    expect(ev.pending).toBe(0);
  });

  it('acks, duplicates and rejects per event', async () => {
    const onReject = vi.fn();
    let script: (batch: readonly GameEvent[]) => EventResult[] = () => [];
    const { ev, timers } = setup({
      onReject,
      handler: async (batch) => ({ results: script(batch) }),
    });
    ev.emit('g.run_completed', { score: 1 });
    ev.emit('g.run_completed', { score: 2 });
    ev.emit('g.run_completed', { score: 3 });
    script = (batch) => [
      { event_id: batch[0]!.event_id, status: 'accepted' },
      { event_id: batch[1]!.event_id, status: 'duplicate' },
      { event_id: batch[2]!.event_id, status: 'rejected', reason: 'bad_payload' },
    ];
    await timers.advance(1500);
    expect(ev.pending).toBe(0);
    expect(onReject).toHaveBeenCalledOnce();
    const dead = ev.deadLetters();
    expect(dead.length).toBe(1);
    expect(dead[0]!.reason).toBe('bad_payload');
    expect(dead[0]!.event.payload).toEqual({ score: 3 });
    ev.clearDeadLetters();
    expect(ev.deadLetters()).toEqual([]);
  });

  it('stats() reports the queue, the last batch, the backoff and dead letters', async () => {
    let script: (batch: readonly GameEvent[]) => EventResult[] = () => [];
    let seenInReject: unknown = null;
    const { ev, timers, setHandler } = setup({
      handler: async (batch) => ({ results: script(batch), grants: ['xp'] }),
      onReject: () => {
        seenInReject = ev.stats().last;
      },
    });
    expect(ev.stats()).toEqual({
      pending: 0,
      sending: false,
      failures: 0,
      retryAt: null,
      last: null,
      deadLetters: 0,
    });
    ev.emit('g.run_completed', { score: 1 });
    ev.emit('g.run_completed', { score: 2 });
    expect(ev.stats().pending).toBe(2);
    script = (batch) => [
      { event_id: batch[0]!.event_id, status: 'duplicate' },
      { event_id: batch[1]!.event_id, status: 'rejected', reason: 'bad_payload' },
    ];
    await timers.advance(1500);
    const s = ev.stats();
    expect(s.pending).toBe(0);
    expect(s.deadLetters).toBe(1);
    expect(s.last).toMatchObject({
      mode: 'live',
      events: 2,
      accepted: 0,
      duplicate: 1,
      rejected: 1,
      grants: 1,
    });
    expect(s.last?.error).toBeUndefined();
    expect(seenInReject).toEqual(s.last); // callbacks already see this batch

    setHandler(() =>
      Promise.reject(new EventsTransportError('busy', { retryable: true, code: 'busy' })),
    );
    ev.emit('g.opened');
    await timers.advance(1500);
    const f = ev.stats();
    expect(f.pending).toBe(1);
    expect(f.failures).toBe(1);
    expect(f.retryAt).toBeGreaterThan(f.last!.at);
    expect(f.last).toMatchObject({ events: 1, accepted: 0, rejected: 0, error: 'busy' });
    setHandler(acceptAll);
    await ev.flush();
    expect(ev.stats()).toMatchObject({ pending: 0, failures: 0, retryAt: null });
  });

  it('a whole-batch refusal dead-letters the batch', async () => {
    const { ev, timers, setHandler } = setup();
    setHandler(() =>
      Promise.reject(
        new EventsTransportError('bad', { retryable: false, status: 400, code: 'bad_batch' }),
      ),
    );
    ev.emit('g.opened');
    ev.emit('g.opened');
    await timers.advance(1500);
    expect(ev.pending).toBe(0);
    expect(ev.deadLetters().map((d) => d.reason)).toEqual(['bad_batch', 'bad_batch']);
  });

  it('missing results keep the event for a later retry', async () => {
    const onError = vi.fn();
    const { ev, timers, calls, setHandler } = setup({ onError });
    setHandler(async () => ({ results: [] }));
    const e = ev.emit('g.opened')!;
    await timers.advance(1500);
    expect(ev.pending).toBe(1);
    expect(onError).toHaveBeenCalled();
    setHandler(acceptAll);
    await timers.advance(2000);
    expect(ev.pending).toBe(0);
    expect(calls.map((c) => c[0]!.event_id)).toEqual([e.event_id, e.event_id]);
  });

  it('dead-letters an oversized payload at emit', () => {
    const onReject = vi.fn();
    const { ev } = setup({ onReject });
    expect(ev.emit('g.run_completed', { score: 1, pad: 'x'.repeat(5000) } as never)).toBeNull();
    expect(ev.pending).toBe(0);
    expect(ev.deadLetters()[0]!.reason).toBe('payload_too_large');
  });

  it('caps the outbox by dropping the oldest, and reports them', async () => {
    const onDrop = vi.fn();
    const { ev } = setup({ onDrop, maxEvents: 5, start: false, liveDelayMs: 1e9 });
    const sent = Array.from({ length: 8 }, (_, i) => ev.emit('g.run_completed', { score: i })!);
    expect(ev.pending).toBe(5);
    const dropped = onDrop.mock.calls.flatMap((c) => c[0] as GameEvent[]);
    expect(dropped.map((e) => e.payload.score)).toEqual([0, 1, 2]);
    expect(onDrop.mock.calls[0]![1]).toBe('cap');
    void sent;
  });

  it('drops oldest on a quota error', () => {
    const onDrop = vi.fn();
    const storage = new MemoryStorage();
    const { ev } = setup({ onDrop, storage, start: false, liveDelayMs: 1e9 });
    for (let i = 0; i < 10; i++) ev.emit('g.run_completed', { score: i });
    const real = storage.setItem.bind(storage);
    let fails = 1;
    storage.setItem = (k, v) => {
      if (k.includes(':e:') && fails-- > 0) {
        throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      }
      real(k, v);
    };
    expect(ev.emit('g.run_completed', { score: 10 })).not.toBeNull();
    expect(onDrop).toHaveBeenCalledWith([expect.objectContaining({ seq: 1 })], 'quota');
    expect(ev.pending).toBe(10);
  });

  it('persists across a reload: the backlog sends as catch-up, seq continues', async () => {
    const storage = new MemoryStorage();
    const first = setup({
      storage,
      handler: () => Promise.reject(new TypeError('offline')),
    });
    const ids = [1, 2, 3].map((score) => first.ev.emit('g.run_completed', { score })!.event_id);
    await first.timers.advance(1500);
    expect(first.ev.pending).toBe(3);
    first.ev.dispose();

    const grants = vi.fn();
    const second = setup({
      storage,
      start: true,
      onGrants: grants,
      handler: async (batch) => ({
        results: batch.map((e) => ({ event_id: e.event_id, status: 'accepted' as const })),
        grants: ['badge'],
      }),
    });
    expect(second.ev.identity).toEqual(first.ev.identity);
    expect(second.ev.pending).toBe(3);
    await second.timers.advance(0);
    expect(second.calls.length).toBe(1);
    expect(second.calls[0]!.map((e) => e.event_id)).toEqual(ids);
    expect(grants).toHaveBeenCalledWith(['badge'], { mode: 'catchup', events: 3 });
    expect(second.ev.emit('g.opened')!.seq).toBe(4);
  });

  it('catch-up batches hold at most 500 events and 256 KiB', async () => {
    const storage = new MemoryStorage();
    const first = setup({ storage, start: false, liveDelayMs: 1e9 });
    for (let i = 0; i < 1200; i++) first.ev.emit('g.run_completed', { score: i });
    first.ev.dispose();
    const second = setup({ storage, start: true });
    await second.timers.advance(0);
    expect(second.calls.map((c) => c.length)).toEqual([500, 500, 200]);

    const big = setup({ storage: new MemoryStorage(), start: false, liveDelayMs: 1e9 });
    for (let i = 0; i < 200; i++) {
      big.ev.emit('g.run_completed', { score: i, pad: 'x'.repeat(3000) } as never);
    }
    await big.ev.flush();
    for (const c of big.calls) {
      expect(JSON.stringify({ events: c }).length).toBeLessThanOrEqual(262_144);
    }
    expect(big.calls.length).toBeGreaterThan(1);
    expect(big.ev.pending).toBe(0);
  });

  it('offline then online: the online event catches up at once', async () => {
    const listeners = new Map<string, () => void>();
    const win = {
      addEventListener: (t: string, fn: () => void) => listeners.set(t, fn),
      removeEventListener: (t: string) => listeners.delete(t),
    } as unknown as Window;
    const { ev, timers, calls, setHandler } = setup({ win });
    setHandler(() => Promise.reject(new TypeError('offline')));
    ev.emit('g.opened');
    await timers.advance(1500);
    for (let i = 0; i < 6; i++) await timers.advance(1000); // backoff is now long
    const n = calls.length;
    setHandler(acceptAll);
    listeners.get('online')!();
    await timers.advance(0);
    expect(calls.length).toBe(n + 1);
    expect(ev.pending).toBe(0);
    ev.dispose();
    expect(listeners.size).toBe(0);
  });

  it("the host's lifecycle going background flushes the outbox at once", async () => {
    const watchers = new Set<(s: 'active' | 'background') => void>();
    const lifecycle = {
      state: 'active' as const,
      watch: (fn: (s: 'active' | 'background') => void) => {
        watchers.add(fn);
        return () => {
          watchers.delete(fn);
        };
      },
    };
    const storage = new MemoryStorage();
    const { ev, timers, calls } = setup({
      storage,
      host: { storage: { kind: 'memory', open: () => storage }, lifecycle },
      liveDelayMs: 1e9,
    });
    ev.emit('g.opened');
    await timers.advance(0);
    expect(calls.length).toBe(0);
    for (const fn of watchers) fn('active');
    await timers.advance(0);
    expect(calls.length).toBe(0);
    for (const fn of watchers) fn('background');
    await timers.advance(0);
    expect(calls.length).toBe(1);
    expect(ev.pending).toBe(0);
    ev.dispose();
    expect(watchers.size).toBe(0);
  });

  it('one flight at a time; flush during a flight follows it', async () => {
    let release!: () => void;
    const { ev, calls, setHandler } = setup({ start: false, liveDelayMs: 1e9 });
    setHandler(
      (batch) =>
        new Promise((r) => {
          release = () =>
            r({ results: batch.map((e) => ({ event_id: e.event_id, status: 'accepted' })) });
        }),
    );
    ev.emit('g.opened');
    const p1 = ev.flush();
    await Promise.resolve();
    await Promise.resolve();
    expect(ev.sending).toBe(true);
    ev.emit('g.opened');
    const p2 = ev.flush();
    expect(calls.length).toBe(1);
    release();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(calls.length).toBe(2);
    release();
    await Promise.all([p1, p2]);
    expect(ev.pending).toBe(0);
    expect(ev.sending).toBe(false);
  });

  it('two tabs share one outbox without losing events', async () => {
    const storage = new MemoryStorage();
    const opts = { storage, start: false, liveDelayMs: 1e9 } as const;
    const a = setup(opts);
    const b = setup(opts);
    const ea = a.ev.emit('g.run_completed', { score: 1 })!;
    const eb = b.ev.emit('g.run_completed', { score: 2 })!;
    expect(eb.seq).toBeGreaterThan(ea.seq); // the stored counter is shared
    await a.ev.flush(); // a's catch-up sees b's event too
    expect(a.calls[0]!.map((e) => e.event_id).sort()).toEqual([ea.event_id, eb.event_id].sort());
    await b.ev.flush(); // b re-reads: nothing left
    expect(b.calls.length).toBe(0);
    expect(b.ev.pending).toBe(0);
  });

  it('never throws from emit or flush when handlers throw', async () => {
    const { ev, timers } = setup({
      onGrants: () => {
        throw new Error('ui');
      },
      handler: async (batch) => ({
        results: batch.map((e) => ({ event_id: e.event_id, status: 'accepted' as const })),
        grants: ['x'],
      }),
    });
    ev.emit('g.opened');
    await timers.advance(1500);
    await expect(ev.flush()).resolves.toBeUndefined();
    expect(ev.pending).toBe(0);
  });
});
