/**
 * `stormwatchTransport`: an `EventsTransport` for the hub's `POST /v1/events`
 * (stormwatch docs/game-events.md). Status mapping: 2xx is a reply; 429 and 5xx are retryable;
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
}

export function stormwatchTransport(opts: StormwatchTransportOptions): EventsTransport<Grant> {
  const url = `${hubBase(opts.hubUrl)}/v1/events`;
  const doFetch = pickFetch(opts.fetch);
  return async (batch) => {
    const res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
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
