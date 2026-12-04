# engine/events

Durable game events for a backend that rewards play: a stable player identity, a typed event with a fixed envelope, an outbox in storage that survives reloads and offline play, and a sender that batches, retries and dead-letters. The **transport is the game's**: the engine has no `fetch`, `sendBeacon` or socket here (VISION rule 4). `@thunderclap-engine/engine/stormwatch` is one transport (Stormwatch's `POST /v1/events`), but any `(batch) => Promise<{ results, grants }>` works. No dependencies.

Use [`engine/analytics`](../analytics/README.md) for fire-and-forget telemetry. Use this when an event must arrive exactly once (it carries an idempotency key and is kept until the backend acknowledges it).

## Quick use

<!-- snippet:check -->
```ts
import { createEvents, type EventsTransport } from '@thunderclap-engine/engine/events';

type MyEvents = {
  'mygame.run_completed': { level: number; ms: number };
  'mygame.opened': undefined;
};

// The game supplies delivery. This one pretends every event was accepted.
const transport: EventsTransport = async (batch) => ({
  results: batch.map((e) => ({ event_id: e.event_id, status: 'accepted' })),
  grants: [],
});

const events = createEvents<MyEvents>({
  gameId: 'mygame',
  transport,
  versions: { 'mygame.run_completed': 2 }, // schema_version per type; default 1
  onGrants: (grants, { mode }) => console.log(mode, grants), // 'live' or 'catchup'
});
events.emit('mygame.run_completed', { level: 3, ms: 41_000 }); // stored now, sent within ~1.5 s
```

## Entry points

| Name | What it is for |
| --- | --- |
| `createEvents<E, G>(opts)` | the client: identity, outbox, sender; returns `Events<E>` |
| `events.emit(type, payload)` | store one typed event and schedule a live batch; returns its `GameEvent` |
| `events.flush()` | catch up now (whole outbox, in `seq` order), skipping a backoff wait |
| `events.deadLetters()` / `clearDeadLetters()` | the rejected events, for a debug panel |
| `events.stats()` | an `EventsStats` snapshot for a debug view: `pending`, `sending`, `failures`, `retryAt`, `deadLetters` and `last` (the last batch's `EventsBatchResult`) |
| `events.pending`, `events.sending`, `events.identity`, `events.dispose()` | state and teardown |
| `EventsTransport<G>` | `(batch) => Promise<EventsReply<G>>`: the game's delivery |
| `EventsTransportError` | thrown by a transport: `retryable` true (retry later) or false (dead-letter the batch) |
| `loadPlayerIdentity(opts)` | the `PlayerIdentity` (`playerId`, `playerKey`) alone, for sign-in flows |
| `uuidv7(nowMs, random?)`, `base64url(bytes)` | the id helpers it uses |

## The envelope

`GameEvent<T, P>` has the wire field names:

| Field | Value |
| --- | --- |
| `event_id` | UUIDv7, made once at `emit`; the idempotency key across every retry |
| `game_id` | `opts.gameId` |
| `player_id` | the identity's `playerId` |
| `type` | the key of your event map, sent as written (Stormwatch wants `<game_id>.<name>`) |
| `occurred_at` | `clock()` at emit (unix ms) |
| `seq` | per player, monotonic, kept in storage (gaps allowed) |
| `schema_version` | `opts.versions[type] ?? 1` |
| `payload` | the typed payload (`{}` for an `undefined` one) |

## Identity

`PlayerIdentity` is `{ playerId, playerKey }`: a UUIDv7 and 32 random bytes in base64url, made with `crypto.getRandomValues` on first use and stored at `playerKeyName(namespace)` (`thunderclap:player`). It is stable for the device and storage. `playerKey` is a secret: it is never put in an event; a backend asks for it when it ties grants to the id (Stormwatch's link and pending reads). `loadPlayerIdentity(opts: PlayerIdentityOptions)` takes `storage` or `host`, `namespace`, `clock` and `random`; it never throws for storage trouble (with no storage, the identity lasts as long as the page). Two tabs opening for the very first time at the same instant can each make one; the last write wins, and the other tab's events still carry a valid id.

## Storage and the outbox

Storage is `Host.storage` (default `defaultHost()`, the web host's `localStorage`), or a `StorageLike` passed as `storage`. Each queued event is its own key (`<ns>:events:<game_id>:e:<event_id>`), written **before** anything is sent, so a crash, a closed tab or a reload loses nothing. With no working storage the client keeps events in memory for the page and reports it to `onError`.

- **Cap.** At most `maxEvents` (2000) events and `maxBytes` (1 MiB of stored JSON). Past either, the **oldest** queued events are dropped and handed to `onDrop(events, 'cap')`. A storage quota error drops the oldest tenth and retries the write (`onDrop(events, 'quota')`). 2000 is weeks of offline play for a game that sends an event per run; the drop keeps the newest progress, which is what a reward rule usually reads.
- **Payload size.** A payload over `maxPayloadBytes` (4096 UTF-8 bytes) is dead-lettered at `emit` with reason `payload_too_large`, since the backend would refuse it anyway; `emit` returns null.
- **Dead letters.** Rejected events go to one list at `<ns>:events:<game_id>:dead`, capped at `maxDeadLetters` (100, oldest dropped), as `DeadLetter { event, reason, at }`, and to `onReject(letters)`.

## Sending

- **Live.** `emit` starts a `liveDelayMs` (1500 ms) window; when it ends, the oldest events go in batches of at most `liveBatch` (50).
- **Catch-up.** On creation (unless `start: false`), on the window's `online` and `pageshow` events, and on `flush()`, the client re-reads the stored outbox and drains it in `seq` order in batches of at most `catchupBatch` (500) events and `maxBatchBytes` (256 KiB of JSON body). A batch holds one `player_id`.
- **Results.** `accepted` and `duplicate` are deleted; `rejected` is dead-lettered with its `reason`. An event the reply does not mention stays queued and the batch is retried with backoff.
- **Failures.** A transport that throws (offline, CORS, a timeout) or throws `EventsTransportError` with `retryable: true` (HTTP 429, 5xx) keeps the batch and retries after an exponential backoff with jitter: `backoffBaseMs` (2 s) doubling per failure, each wait drawn from [half, full), capped at `backoffMaxMs` (5 min), and never shorter than the error's `retryAfterMs`. `online`, `pageshow` and `flush()` cut the wait short. `retryable: false` (a whole-batch 4xx) dead-letters the batch with the error's `code`.
- **Grants.** `onGrants(grants, { mode, events })` gets whatever the reply's `grants` held. `FlushMode` is `'live'` when every event in the batch came from this page and `'catchup'` when it holds a backlog from an earlier page or another tab, so a game can show one summary toast instead of ten.
- **One flight at a time.** A `flush()` during a flight runs after it. `emit`, `flush` and the callbacks never throw: failures go to `onError`.

### Two tabs

Each tab writes its own event keys, so neither overwrites the other's queue, and `seq` comes from a counter in storage that both tabs bump (`<ns>:seq:<player_id>`), so values rarely repeat (a repeat is harmless: `event_id` is the key). A tab's live batches carry its own events; its catch-up re-reads storage and may send another tab's events too. If both send the same event, the backend answers `duplicate` to one of them and both delete it. Nothing is lost or double-counted.

## Types

`createEvents<E extends EventMap, G = unknown>(opts: EventsOptions<E, G>): Events<E>`. `EventsOptions` is `{ gameId, transport, versions?, storage?, host?, namespace?, identity?, onGrants?, onReject?, onDrop?, onError?, maxEvents?, maxBytes?, maxDeadLetters?, maxPayloadBytes?, liveDelayMs?, liveBatch?, catchupBatch?, maxBatchBytes?, backoffBaseMs?, backoffMaxMs?, clock?, random?, timers?, win?, start? }`. `clock` is the wall clock (`Date.now`); `random` is a `RandomBytes` (`(bytes) => void`, default `crypto.getRandomValues`); `timers` is `{ setTimeout, clearTimeout }`; `win` is where `online` and `pageshow` are heard (null for none). `EventsReply<G>` is `{ results: EventResult[]; grants?: G[] }`; `EventResult` is `{ event_id, status: EventStatus, reason? }` with `EventStatus` `'accepted' | 'duplicate' | 'rejected'`. `EventsTransportError` has `retryable`, and optionally `status`, `code` and `retryAfterMs`. `DropReason` is `'cap' | 'quota'`. `EventsStats` is `{ pending, sending, failures, retryAt, last, deadLetters }`: `failures` is the failed sends in a row, `retryAt` the clock ms of the next retry while backing off (else null), `last` null before the first batch. `EventsBatchResult` is `{ at, mode, events, accepted, duplicate, rejected, grants, error? }`; `error` is set when the transport threw (its `code`, else its message). A how-to for games: [Report game events and link Discord](../../docs/guide/game-events.md). The grant type `G` is the backend's; the engine never reads it.
