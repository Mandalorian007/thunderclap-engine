/**
 * Game events: typed events with a stable envelope, kept in a durable outbox and sent through a
 * transport the game hands in. The engine opens no connection (VISION rule 4): nothing here
 * calls fetch, sendBeacon or a WebSocket. `@thunderclap-engine/engine/stormwatch` is one transport.
 *
 * Storage layout, under `<namespace>` (default `thunderclap`):
 *   <ns>:player                    the identity (identity.ts)
 *   <ns>:seq:<player_id>           the last `seq` handed out for that player
 *   <ns>:events:<game_id>:e:<id>   one key per queued event (JSON), so two tabs never overwrite
 *                                  each other's queue
 *   <ns>:events:<game_id>:dead     the dead-letter list (JSON array, capped)
 */
import type { EventMap } from '../core/events';
import type { Host } from '../host/types';
import type { Timers } from '../net/transport';
import { MemoryStorage, type StorageLike } from '../save/storage';
import { loadPlayerIdentity, type PlayerIdentity, resolveStorage } from './identity';
import { cryptoRandom, type RandomBytes, randomUnit, uuidv7 } from './ids';

/** The envelope every event travels in. Field names are the wire names. */
export interface GameEvent<T extends string = string, P = Record<string, unknown>> {
  /** UUIDv7, made once when the event happens; the idempotency key everywhere. */
  readonly event_id: string;
  readonly game_id: string;
  readonly player_id: string;
  readonly type: T;
  /** Unix ms, the client's clock. */
  readonly occurred_at: number;
  /** Per player, monotonic (gaps allowed). */
  readonly seq: number;
  /** Per event type. */
  readonly schema_version: number;
  readonly payload: P;
}

export type EventStatus = 'accepted' | 'duplicate' | 'rejected';

/** The backend's verdict on one event. */
export interface EventResult {
  readonly event_id: string;
  readonly status: EventStatus;
  /** Why it was rejected. */
  readonly reason?: string;
}

/** What a transport resolves to: a result per event, plus whatever the backend granted. */
export interface EventsReply<G = unknown> {
  readonly results: readonly EventResult[];
  readonly grants?: readonly G[];
}

/**
 * Sends one batch (one game, one player, in `seq` order). Throw `EventsTransportError` with
 * `retryable: false` for a refusal of the whole batch; any other throw is retried with backoff.
 */
export type EventsTransport<G = unknown> = (batch: readonly GameEvent[]) => Promise<EventsReply<G>>;

/** A transport failure that says whether to try again. */
export class EventsTransportError extends Error {
  /** True: keep the batch and retry with backoff. False: dead-letter the whole batch. */
  readonly retryable: boolean;
  /** The HTTP status, when there was one. */
  readonly status?: number;
  /** The backend's error code, when it sent one. */
  readonly code?: string;
  /** Wait at least this long before the next try (an HTTP `Retry-After`). */
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    opts: { retryable: boolean; status?: number; code?: string; retryAfterMs?: number },
  ) {
    super(message);
    this.name = 'EventsTransportError';
    this.retryable = opts.retryable;
    if (opts.status !== undefined) this.status = opts.status;
    if (opts.code !== undefined) this.code = opts.code;
    if (opts.retryAfterMs !== undefined) this.retryAfterMs = opts.retryAfterMs;
  }
}

/**
 * `live`: every event in the batch was emitted by this page. `catchup`: the batch holds events
 * stored by an earlier page or another tab (a backlog a game may summarize).
 */
export type FlushMode = 'live' | 'catchup';

/** An event the backend refused (or that could never be sent), kept for inspection. */
export interface DeadLetter {
  readonly event: GameEvent;
  readonly reason: string;
  /** Clock ms when it was dead-lettered. */
  readonly at: number;
}

/** Why queued events were dropped unsent: the outbox cap, or a storage quota error. */
export type DropReason = 'cap' | 'quota';

export interface EventsOptions<E extends EventMap = EventMap, G = unknown> {
  /** The game's id; every event carries it. */
  gameId: string;
  /** Sends a batch. The game's (or `@thunderclap-engine/engine/stormwatch`'s); the engine has none. */
  transport: EventsTransport<G>;
  /** `schema_version` per event type. Default 1. */
  versions?: { readonly [K in keyof E]?: number };
  /** Where identity, outbox and dead letters live. Default: `(host ?? defaultHost()).storage.open()`. */
  storage?: StorageLike | null;
  /**
   * The game's host. Its `storage` is used when `storage` is not given; when it has a
   * `lifecycle`, the outbox is flushed each time that goes `background` (a hidden tab, a
   * backgrounded app, a Discord Activity shrunk to picture-in-picture), so queued events leave
   * before the page may be stopped.
   */
  host?: Pick<Host, 'storage'> & Partial<Pick<Host, 'lifecycle'>>;
  /** Storage key prefix. Default `thunderclap`. */
  namespace?: string;
  /** The player. Default: `loadPlayerIdentity` on the same storage and namespace. */
  identity?: PlayerIdentity;
  /** Grants that came back with a batch. `mode` lets a game summarize a catch-up. */
  onGrants?: (grants: readonly G[], info: { mode: FlushMode; events: number }) => void;
  /** Events moved to the dead-letter store (rejected, refused, or too large to send). */
  onReject?: (letters: readonly DeadLetter[]) => void;
  /** Queued events dropped unsent to make room. */
  onDrop?: (events: readonly GameEvent[], reason: DropReason) => void;
  /** Transport failures that will be retried, and storage trouble. Never thrown. */
  onError?: (error: unknown) => void;
  /** Outbox cap in events. Default 2000. The oldest are dropped past it. */
  maxEvents?: number;
  /** Outbox cap in UTF-8 bytes of stored JSON. Default 1 MiB. */
  maxBytes?: number;
  /** Dead letters kept. Default 100 (oldest dropped). */
  maxDeadLetters?: number;
  /** A payload larger than this (UTF-8 JSON bytes) is dead-lettered at emit. Default 4096. */
  maxPayloadBytes?: number;
  /** How long a live batch collects events before it sends, ms. Default 1500. */
  liveDelayMs?: number;
  /** Events per live batch. Default 50. */
  liveBatch?: number;
  /** Events per catch-up batch. Default 500. */
  catchupBatch?: number;
  /** Bytes per batch (the JSON body). Default 256 KiB. */
  maxBatchBytes?: number;
  /** First retry delay, ms. Default 2000; doubles per failure, with jitter. */
  backoffBaseMs?: number;
  /** Retry delay cap, ms. Default 300000 (5 minutes). */
  backoffMaxMs?: number;
  /** Wall clock, ms (`occurred_at`, ids). Default `Date.now`. */
  clock?: () => number;
  /** Byte source for ids and jitter. Default `crypto.getRandomValues`. */
  random?: RandomBytes;
  /** Timers for the live window and retries. Default the page's. */
  timers?: Pick<Timers, 'setTimeout' | 'clearTimeout'>;
  /**
   * Listens for `online` and `pageshow` here to catch up. Default `window` when there is one;
   * null listens to nothing.
   */
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  /** Catch up (send the stored backlog) right away. Default true. */
  start?: boolean;
}

/** How the last batch went, for a debug view (`Events.stats().last`). */
export interface EventsBatchResult {
  /** Clock ms when the transport answered (or failed). */
  readonly at: number;
  readonly mode: FlushMode;
  /** Events in the batch. */
  readonly events: number;
  readonly accepted: number;
  readonly duplicate: number;
  readonly rejected: number;
  readonly grants: number;
  /** Set when the transport threw: the error's `code`, else its message. */
  readonly error?: string;
}

/** A snapshot of the client for a debug view. Cheap: no storage reads but the dead-letter list. */
export interface EventsStats {
  readonly pending: number;
  readonly sending: boolean;
  /** Failed sends in a row (the backoff exponent). */
  readonly failures: number;
  /** Clock ms of the next retry while backing off, else null. */
  readonly retryAt: number | null;
  /** The last batch's outcome, or null before the first. */
  readonly last: EventsBatchResult | null;
  readonly deadLetters: number;
}

type Args<M, K extends keyof M> = M[K] extends undefined ? [payload?: M[K]] : [payload: M[K]];

export interface Events<E extends EventMap = EventMap> {
  readonly gameId: string;
  readonly identity: PlayerIdentity;
  /** Events in this tab's view of the outbox, not yet acknowledged. */
  readonly pending: number;
  /** True while a batch is with the transport. */
  readonly sending: boolean;
  /**
   * Stores one typed event (before anything is sent) and schedules a live batch. Returns its
   * envelope, or null when it could not be queued (disposed, unserializable, too large).
   */
  emit<K extends keyof E & string>(type: K, ...payload: Args<E, K>): GameEvent<K> | null;
  /** Catches up now: sends the whole outbox in `seq` order, skipping any backoff wait. Never rejects. */
  flush(): Promise<void>;
  /** The dead-letter store, oldest first. */
  deadLetters(): readonly DeadLetter[];
  clearDeadLetters(): void;
  /** Queue, flight, backoff and last-batch state, for a debug view. */
  stats(): EventsStats;
  /** Stops timers and listeners. Queued events stay stored for the next page. */
  dispose(): void;
}

const pageTimers: Pick<Timers, 'setTimeout' | 'clearTimeout'> = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** UTF-8 byte length of a string. */
function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

interface Queued {
  readonly event: GameEvent;
  readonly bytes: number;
}

const order = (a: Queued, b: Queued) =>
  a.event.seq - b.event.seq || a.event.occurred_at - b.event.occurred_at;

function isEvent(v: unknown): v is GameEvent {
  const e = v as GameEvent;
  return (
    !!e &&
    typeof e.event_id === 'string' &&
    typeof e.game_id === 'string' &&
    typeof e.player_id === 'string' &&
    typeof e.type === 'string' &&
    typeof e.seq === 'number' &&
    typeof e.occurred_at === 'number' &&
    typeof e.schema_version === 'number' &&
    !!e.payload &&
    typeof e.payload === 'object'
  );
}

export function createEvents<E extends EventMap = EventMap, G = unknown>(
  opts: EventsOptions<E, G>,
): Events<E> {
  const ns = opts.namespace ?? 'thunderclap';
  const gameId = opts.gameId;
  const clock = opts.clock ?? Date.now;
  const random = opts.random ?? cryptoRandom;
  const timers = opts.timers ?? pageTimers;
  const maxEvents = opts.maxEvents ?? 2000;
  const maxBytes = opts.maxBytes ?? 1_048_576;
  const maxDead = opts.maxDeadLetters ?? 100;
  const maxPayload = opts.maxPayloadBytes ?? 4096;
  const liveDelay = opts.liveDelayMs ?? 1500;
  const liveBatch = opts.liveBatch ?? 50;
  const catchupBatch = opts.catchupBatch ?? 500;
  const maxBatchBytes = opts.maxBatchBytes ?? 262_144;
  const backoffBase = opts.backoffBaseMs ?? 2000;
  const backoffMax = opts.backoffMaxMs ?? 300_000;
  const versions = (opts.versions ?? {}) as Readonly<Record<string, number | undefined>>;

  const report = (e: unknown) => {
    try {
      opts.onError?.(e);
    } catch {
      /* the handler must not throw either */
    }
  };
  const call = <A extends unknown[]>(fn: ((...a: A) => void) | undefined, ...a: A) => {
    try {
      fn?.(...a);
    } catch (e) {
      report(e);
    }
  };

  let storage = resolveStorage(opts);
  if (!storage) {
    report(new Error('events: no storage; events are kept in memory for this page only'));
    storage = new MemoryStorage();
  }
  const store: StorageLike = storage;
  const identity =
    opts.identity ?? loadPlayerIdentity({ storage: store, namespace: ns, clock, random });
  const seqKey = `${ns}:seq:${identity.playerId}`;
  const eventPrefix = `${ns}:events:${gameId}:e:`;
  const deadKey = `${ns}:events:${gameId}:dead`;

  /** This tab's view of the outbox, by event_id. */
  const outbox = new Map<string, Queued>();
  /** Ids emitted by this client and not yet settled: a batch of only these is `live`. */
  const session = new Set<string>();
  let outboxBytes = 0;
  let lastSeq = 0;

  const forget = (id: string) => {
    const q = outbox.get(id);
    session.delete(id);
    if (!q) return;
    outbox.delete(id);
    outboxBytes -= q.bytes;
    try {
      store.removeItem(eventPrefix + id);
    } catch (e) {
      report(e);
    }
  };

  /** Re-reads the stored outbox: picks up other tabs' events, drops ones another tab sent. */
  const rescan = () => {
    const seen = new Set<string>();
    try {
      const keys: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k?.startsWith(eventPrefix)) keys.push(k);
      }
      for (const k of keys) {
        const id = k.slice(eventPrefix.length);
        seen.add(id);
        if (outbox.has(id)) continue;
        const raw = store.getItem(k);
        if (raw === null) continue;
        let ev: unknown;
        try {
          ev = JSON.parse(raw);
        } catch {
          ev = null;
        }
        if (!isEvent(ev) || ev.event_id !== id) {
          store.removeItem(k);
          seen.delete(id);
          continue;
        }
        const bytes = utf8Length(raw);
        outbox.set(id, { event: ev, bytes });
        outboxBytes += bytes;
      }
    } catch (e) {
      report(e);
      return;
    }
    for (const [id, q] of outbox) {
      if (!seen.has(id)) {
        outbox.delete(id);
        outboxBytes -= q.bytes;
      }
    }
  };

  const sorted = () => [...outbox.values()].sort(order);

  const readSeq = (): number => {
    try {
      const n = Number(store.getItem(seqKey));
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    } catch {
      return 0;
    }
  };

  /** The next seq: past this tab's last and the stored one, so tabs rarely collide. */
  const nextSeq = (): number => {
    lastSeq = Math.max(lastSeq, readSeq()) + 1;
    try {
      store.setItem(seqKey, String(lastSeq));
    } catch {
      /* gaps and repeats are allowed; event_id is the key */
    }
    return lastSeq;
  };

  // ---- dead letters ----
  const readDead = (): DeadLetter[] => {
    try {
      const raw = store.getItem(deadKey);
      const v = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(v) ? (v as DeadLetter[]) : [];
    } catch {
      return [];
    }
  };
  const deadLetter = (events: readonly GameEvent[], reason: (e: GameEvent) => string) => {
    if (!events.length) return;
    const at = clock();
    const letters = events.map((event) => ({ event, reason: reason(event), at }));
    for (const ev of events) forget(ev.event_id);
    let list = readDead().concat(letters);
    if (list.length > maxDead) list = list.slice(list.length - maxDead);
    for (;;) {
      try {
        store.setItem(deadKey, JSON.stringify(list));
        break;
      } catch (e) {
        if (!list.length) {
          report(e);
          break;
        }
        list = list.slice(Math.ceil(list.length / 2));
      }
    }
    call(opts.onReject, letters);
  };

  // ---- writing ----
  const dropOldest = (need: { events: number; bytes: number }, reason: DropReason) => {
    const dropped: GameEvent[] = [];
    const list = sorted();
    let i = 0;
    while (
      i < list.length &&
      (outbox.size + need.events > maxEvents || outboxBytes + need.bytes > maxBytes)
    ) {
      const q = list[i++]!;
      forget(q.event.event_id);
      dropped.push(q.event);
    }
    if (dropped.length) call(opts.onDrop, dropped, reason);
    return dropped.length;
  };

  /** Stores one event. False when it could not be kept at all. */
  const persist = (ev: GameEvent, raw: string): boolean => {
    const bytes = utf8Length(raw);
    if (outbox.size + 1 > maxEvents || outboxBytes + bytes > maxBytes) {
      dropOldest({ events: 1, bytes }, 'cap');
    }
    for (let tries = 0; ; tries++) {
      try {
        store.setItem(eventPrefix + ev.event_id, raw);
        break;
      } catch (e) {
        // Quota: make room by dropping the oldest queued events, a few at a time.
        if (tries >= 8 || !outbox.size) {
          report(e);
          return false;
        }
        const list = sorted().slice(0, Math.max(1, Math.ceil(outbox.size / 10)));
        for (const q of list) forget(q.event.event_id);
        call(
          opts.onDrop,
          list.map((q) => q.event),
          'quota',
        );
      }
    }
    outbox.set(ev.event_id, { event: ev, bytes });
    outboxBytes += bytes;
    session.add(ev.event_id);
    return true;
  };

  // ---- sending ----
  let disposed = false;
  let running: Promise<void> | null = null;
  let wantLive = false;
  let wantCatchup = false;
  let liveTimer: unknown = null;
  let retryTimer: unknown = null;
  let failures = 0;
  let retryAt: number | null = null;
  let last: EventsBatchResult | null = null;

  const cancelRetry = () => {
    if (retryTimer !== null) timers.clearTimeout(retryTimer);
    retryTimer = retryAt = null;
  };

  const scheduleRetry = (atLeastMs = 0) => {
    cancelRetry();
    const exp = Math.min(backoffMax, backoffBase * 2 ** Math.min(failures, 30));
    failures++;
    // Jitter in [exp/2, exp): spreads clients that failed together.
    const delay = Math.min(
      backoffMax,
      Math.max(atLeastMs, exp / 2 + (exp / 2) * randomUnit(random)),
    );
    retryAt = clock() + delay;
    retryTimer = timers.setTimeout(() => {
      retryTimer = retryAt = null;
      wantCatchup = true;
      void ensureRunning();
    }, delay);
  };

  /** The next batch: oldest first, one player, under the count and byte limits. */
  const nextBatch = (mode: FlushMode): GameEvent[] => {
    const limit = mode === 'live' ? liveBatch : catchupBatch;
    const batch: GameEvent[] = [];
    let bytes = 16; // {"events":[]}
    let player: string | null = null;
    for (const q of sorted()) {
      if (player === null) player = q.event.player_id;
      else if (q.event.player_id !== player) continue;
      if (batch.length && bytes + q.bytes + 1 > maxBatchBytes) break;
      batch.push(q.event);
      bytes += q.bytes + 1;
      if (batch.length >= limit) break;
    }
    return batch;
  };

  type Outcome = 'ok' | 'retry';

  const send = async (batch: GameEvent[]): Promise<Outcome> => {
    const mode: FlushMode = batch.every((e) => session.has(e.event_id)) ? 'live' : 'catchup';
    let reply: EventsReply<G>;
    try {
      reply = await opts.transport(batch);
      if (!reply || !Array.isArray(reply.results)) throw new Error('events: malformed reply');
    } catch (e) {
      const err = e as Partial<EventsTransportError> | null;
      const n = batch.length;
      last = {
        at: clock(),
        mode,
        events: n,
        accepted: 0,
        duplicate: 0,
        rejected: err?.retryable === false ? n : 0,
        grants: 0,
        error: String(err?.code ?? err?.message ?? e),
      };
      if (err && err.retryable === false) {
        const reason = err.code ?? err.message ?? 'batch_refused';
        deadLetter(batch, () => reason);
        return 'ok';
      }
      report(e);
      scheduleRetry(typeof err?.retryAfterMs === 'number' ? err.retryAfterMs : 0);
      return 'retry';
    }
    const inBatch = new Set(batch.map((e) => e.event_id));
    const rejected = new Map<string, string>();
    let accepted = 0;
    let duplicate = 0;
    for (const r of reply.results) {
      if (!r || !inBatch.has(r.event_id)) continue;
      inBatch.delete(r.event_id);
      if (r.status === 'accepted' || r.status === 'duplicate') {
        if (r.status === 'accepted') accepted++;
        else duplicate++;
        forget(r.event_id);
      } else if (r.status === 'rejected') rejected.set(r.event_id, r.reason ?? 'rejected');
      else inBatch.add(r.event_id);
    }
    const grants = Array.isArray(reply.grants) ? reply.grants : [];
    // Before the callbacks, so a handler that reads stats() sees this batch.
    last = {
      at: clock(),
      mode,
      events: batch.length,
      accepted,
      duplicate,
      rejected: rejected.size,
      grants: grants.length,
    };
    deadLetter(
      batch.filter((e) => rejected.has(e.event_id)),
      (e) => rejected.get(e.event_id)!,
    );
    if (grants.length) call(opts.onGrants, grants, { mode, events: batch.length });
    if (inBatch.size) {
      // The backend answered for only some events: keep the rest and try later.
      report(new Error(`events: no result for ${inBatch.size} event(s); retrying later`));
      scheduleRetry();
      return 'retry';
    }
    failures = 0;
    return 'ok';
  };

  const ensureRunning = (): Promise<void> => {
    if (running) return running;
    const p = (async () => {
      await null; // so `running` is set before the loop can finish
      for (;;) {
        if (disposed || retryTimer !== null) break;
        const mode: FlushMode | null = wantCatchup ? 'catchup' : wantLive ? 'live' : null;
        if (!mode) break;
        if (mode === 'catchup') rescan();
        const batch = nextBatch(mode);
        if (!batch.length) {
          wantCatchup = false;
          wantLive = false;
          break;
        }
        let outcome: Outcome;
        try {
          outcome = await send(batch);
        } catch (e) {
          report(e);
          outcome = 'retry';
          if (retryTimer === null) scheduleRetry();
        }
        if (outcome === 'retry') break;
      }
      running = null;
    })();
    running = p;
    return p;
  };

  const catchUp = (resetBackoff: boolean) => {
    if (disposed) return Promise.resolve();
    wantCatchup = true;
    if (resetBackoff) {
      cancelRetry();
      failures = 0;
    }
    return ensureRunning();
  };

  const onOnline = () => void catchUp(true);
  const onPageShow = () => void catchUp(true);
  const win =
    opts.win === undefined
      ? typeof window === 'undefined'
        ? null
        : (window as Pick<Window, 'addEventListener' | 'removeEventListener'>)
      : opts.win;
  win?.addEventListener('online', onOnline);
  win?.addEventListener('pageshow', onPageShow);
  const unwatchLifecycle =
    opts.host?.lifecycle?.watch((state) => {
      if (state === 'background') void catchUp(true).catch(report);
    }) ?? null;

  rescan();
  for (const q of outbox.values()) {
    if (q.event.player_id === identity.playerId) lastSeq = Math.max(lastSeq, q.event.seq);
  }
  if (opts.start !== false) void catchUp(false);

  const emit = (type: string, payload?: unknown): GameEvent | null => {
    if (disposed) return null;
    let ev: GameEvent;
    let raw: string;
    let payloadBytes: number;
    try {
      const p = (payload ?? {}) as Record<string, unknown>;
      payloadBytes = utf8Length(JSON.stringify(p));
      const now = clock();
      ev = {
        event_id: uuidv7(now, random),
        game_id: gameId,
        player_id: identity.playerId,
        type,
        occurred_at: now,
        seq: nextSeq(),
        schema_version: versions[type] ?? 1,
        payload: p,
      };
      raw = JSON.stringify(ev);
    } catch (e) {
      report(e);
      return null;
    }
    if (payloadBytes > maxPayload) {
      deadLetter([ev], () => 'payload_too_large');
      return null;
    }
    if (!persist(ev, raw)) return null;
    if (liveTimer === null && retryTimer === null) {
      liveTimer = timers.setTimeout(() => {
        liveTimer = null;
        wantLive = true;
        void ensureRunning();
      }, liveDelay);
    }
    return ev;
  };

  return {
    gameId,
    identity,
    get pending() {
      return outbox.size;
    },
    get sending() {
      return running !== null;
    },
    emit: emit as Events<E>['emit'],
    flush: () => catchUp(true).catch(report),
    deadLetters: () => readDead(),
    stats: () => ({
      pending: outbox.size,
      sending: running !== null,
      failures,
      retryAt,
      last,
      deadLetters: readDead().length,
    }),
    clearDeadLetters: () => {
      try {
        store.removeItem(deadKey);
      } catch (e) {
        report(e);
      }
    },
    dispose: () => {
      disposed = true;
      if (liveTimer !== null) timers.clearTimeout(liveTimer);
      liveTimer = null;
      cancelRetry();
      win?.removeEventListener('online', onOnline);
      win?.removeEventListener('pageshow', onPageShow);
      unwatchLifecycle?.();
    },
  };
}
