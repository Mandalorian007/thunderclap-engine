/**
 * The hub probe page for e2e/hub.spec.ts: served by the real shell at `app://bundle/` (the spec
 * builds it and points `TC_RENDERER_DIR` at it). It drives the Stormwatch client over the
 * Electron host the way a game does, and publishes `window.__hub`. No WebGPU.
 */
import { setDefaultHost } from '@thunderclap-engine/engine/host';
import {
  type BrowserSignIn,
  createStormwatch,
  type SignInResult,
} from '@thunderclap-engine/engine/stormwatch';
import { createElectronHost } from '../../src';
import type { CspViolation, FetchOutcome, HubProbe } from './probe';

const host = createElectronHost();
setDefaultHost(host);

const violations: CspViolation[] = [];
document.addEventListener('securitypolicyviolation', (e) => {
  violations.push({ directive: e.effectiveDirective, blocked: e.blockedURI });
});

let signIn: BrowserSignIn | null = null;
let result: SignInResult | null = null;

const probe: HubProbe = {
  origin: () => ({ location: location.origin, self: self.origin }),
  async fetch(url, init) {
    try {
      const res = await fetch(url, init);
      return { ok: true, status: res.status, body: await res.text() } satisfies FetchOutcome;
    } catch (e) {
      return { ok: false, error: String(e) } satisfies FetchOutcome;
    }
  },
  violations: () => violations.slice(),
  async beginSignIn(hubUrl) {
    const sw = createStormwatch({ hubUrl, gameId: 'probe', host, pollMs: 200 });
    signIn = await sw.beginBrowserSignIn();
    const opened = signIn.open('pointer');
    void signIn.wait().then((r) => {
      result = r;
    });
    return { method: sw.signInMethod(), url: signIn.url, opened, playerId: sw.identity.playerId };
  },
  result: () => result,
  session: (hubUrl) =>
    createStormwatch({ hubUrl, gameId: 'probe', host }).getSession()?.accountId ?? null,
};
window.__hub = probe;
