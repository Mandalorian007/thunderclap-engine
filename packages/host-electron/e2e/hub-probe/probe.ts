/** What the hub probe page (./main.ts) publishes on `window.__hub` for e2e/hub.spec.ts. */
import type { SignInResult } from '@thunderclap-engine/engine/stormwatch';

export type FetchOutcome =
  | { ok: true; status: number; body: string }
  | { ok: false; error: string };

export interface CspViolation {
  directive: string;
  blocked: string;
}

export interface HubProbe {
  /** `location.origin` and `self.origin` as the page sees them. */
  origin(): { location: string; self: string };
  /** A plain `fetch` from the page. */
  fetch(url: string, init?: RequestInit): Promise<FetchOutcome>;
  /** Every `securitypolicyviolation` the page has seen. */
  violations(): CspViolation[];
  /** `createStormwatch(...).beginBrowserSignIn()`, then `open('pointer')` and `wait()`. */
  beginSignIn(
    hubUrl: string,
  ): Promise<{ method: string; url: string; opened: string; playerId: string }>;
  /** What `wait()` answered, or null while it waits. */
  result(): SignInResult | null;
  /** The stored session's account id, or null. */
  session(hubUrl: string): string | null;
}

declare global {
  interface Window {
    __hub?: HubProbe;
  }
}
