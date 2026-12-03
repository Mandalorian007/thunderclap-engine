/**
 * `stormwatchTransport`: an `EventsTransport` for the hub's `POST /v1/events`
 * (stormwatch docs/game-events.md). The hub requires the device's player key in `X-Player-Key`
 * (it registers it on first contact and refuses a batch whose key doesn't match with 403
 * `bad_player_key`). Status mapping: 2xx is a reply; 429 and 5xx are retryable;
 * any other status refuses the whole batch; a request that never got an answer (offline, CORS)
 * throws as-is, which the events client retries.
 */
import {
  type EventResult,
  type EventsReply,
  type EventsTransport,
  EventsTransportError,
} from '@thunderclap-engine/engine/events';
import { errorBody, type FetchLike, hubBase, pickFetch, readJson, retryAfterMs } from './http';
import type { Grant } from './types';

export interface StormwatchTransportOptions {
  /** The hub's base URL (`https://hub.example`, or a proxy path). Never hard-coded. */
  hubUrl: string;
  /** Default: the page's `fetch`. */
  fetch?: FetchLike;
  /**
   * The device's player key (`PlayerIdentity.playerKey`), sent as `X-Player-Key`. The hub
   * refuses batches without it; `createStormwatch` passes its identity's key.
   */
  playerKey?: string;
  /**
   * Tests and local development only: accept an `http://` hub on this machine (`127.0.0.1`,
   * `localhost`, `[::1]`). Default false: an absolute `hubUrl` must be `https://`.
   */
  allowLoopbackHttp?: boolean;
}

export function stormwatchTransport(opts: StormwatchTransportOptions): EventsTransport<Grant> {
  const url = `${hubBase(opts.hubUrl, opts.allowLoopbackHttp)}/v1/events`;
  const doFetch = pickFetch(opts.fetch);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.playerKey) headers['x-player-key'] = opts.playerKey;
  return async (batch) => {
    const res = await doFetch(url, {
      method: 'POST',
      headers: { ...headers },
      body: JSON.stringify({ events: batch }),
    });
    const body = await readJson(res);
    if (res.ok) {
      const b = body as { results?: unknown; grants?: unknown } | undefined;
      if (!b || !Array.isArray(b.results)) {
        throw new EventsTransportError('stormwatch: malformed /v1/events reply', {
          retryable: true,
          status: res.status,
        });
      }
      const reply: EventsReply<Grant> = {
        results: b.results as EventResult[],
        grants: Array.isArray(b.grants) ? (b.grants as Grant[]) : [],
      };
      return reply;
    }
    const { code, message } = errorBody(body);
    const retryable = res.status === 429 || res.status >= 500;
    const after = retryable ? retryAfterMs(res) : undefined;
    throw new EventsTransportError(message ?? `stormwatch: /v1/events answered ${res.status}`, {
      retryable,
      status: res.status,
      code: code ?? `http_${res.status}`,
      ...(after !== undefined ? { retryAfterMs: after } : {}),
    });
  };
}
