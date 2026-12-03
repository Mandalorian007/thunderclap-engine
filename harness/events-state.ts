/**
 * What the events harness page (harness/events.html) publishes on `window.__harnessEvents` for
 * e2e/events.spec.ts. Shared by the page (harness/events.ts) and the spec.
 */
import type { EventsStats, FlushMode } from '@thunderclap-engine/engine/events';

/** A grant as the page's fake hub makes it. */
export interface HarnessGrant {
  readonly title: string;
  readonly claimed: boolean;
}

export interface HarnessEventsState {
  /** True once the client exists and the page rendered. */
  ready: boolean;
  /** The fake hub answers (true) or the transport throws as if offline (false). */
  online: boolean;
  /** The next batch's events are all rejected by the fake hub. */
  rejectNext: boolean;
  /** Events the fake hub has accepted, by type, in arrival order. */
  received: string[];
  /** Every `onGrants` call: the grants and the batch's mode. */
  grants: { mode: FlushMode; titles: string[] }[];
  /** `events.stats()` after the last change. */
  stats: EventsStats | null;
  /** The player id, truncated to 8 characters. */
  player: string;
  /** Clients created so far (a "reload" makes a new one on the same storage). */
  clients: number;
}

export interface HarnessEventsApi {
  state: HarnessEventsState;
  /** Emit `harness.run_completed` with this level. */
  emit(level: number): void;
  setOnline(online: boolean): void;
  rejectNext(): void;
  flush(): Promise<void>;
  /** Dispose the client and make a new one on the same storage, as a page reload would. */
  reload(): void;
}

declare global {
  interface Window {
    __harnessEvents?: HarnessEventsApi;
  }
}
