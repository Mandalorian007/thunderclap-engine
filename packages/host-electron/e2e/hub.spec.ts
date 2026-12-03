/**
 * The desktop network rule against a real HTTPS hub (E-044): the built shell (out/) serves the
 * hub probe page (e2e/hub-probe, built here) and is told it may reach one stub hub
 * (`TC_CONNECT`). It checks what Chromium actually sends from `app://bundle` (the `Origin` the
 * hub's CORS must allow), that only the listed origin gets through (CSP `connect-src`, and the
 * main process's `requestAllowed` on its own with CSP bypassed), and the whole browser sign-in
 * with the Stormwatch client: begin, `shell.openExternal` (stubbed) on the hub's `go` URL,
 * claim polling, the stored session.
 *
 * The hubs are on 127.0.0.1 with a self-signed certificate made for this run; only this test's
 * Electron session trusts it (`setCertificateVerifyProc`, matching that exact certificate).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type ElectronApplication,
  _electron as electron,
  expect,
  type Page,
  test,
} from '@playwright/test';
import { build } from 'vite';
import type { HubProbe } from './hub-probe/probe';
import { ACCOUNT, makeCert, type StubHub, startStubHub, type TestCert } from './stub-hub';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');

let work = '';
let renderer = '';
let tls: TestCert;
let hub: StubHub; // listed in TC_CONNECT
let other: StubHub; // not listed
let userData = '';

test.beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), 'tc-hub-'));
  renderer = join(work, 'renderer');
  await build({
    root: join(pkg, 'e2e/hub-probe'),
    configFile: false,
    logLevel: 'warn',
    base: './',
    build: { outDir: renderer, emptyOutDir: true, target: 'es2022' },
  });
  tls = makeCert(work);
  hub = await startStubHub(tls);
  other = await startStubHub(tls);
});
test.afterAll(async () => {
  await hub?.close();
  await other?.close();
  rmSync(work, { recursive: true, force: true });
});
test.beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'tc-hub-data-'));
  hub.requests.length = 0;
  other.requests.length = 0;
});
test.afterEach(() => {
  rmSync(userData, { recursive: true, force: true });
});

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [pkg],
    cwd: pkg,
    env: {
      ...process.env,
      TC_USER_DATA: userData,
      TC_RENDERER_DIR: renderer,
      TC_CONNECT: hub.url,
    } as Record<string, string>,
  });
  // Trust the run's certificate for 127.0.0.1 in this session only; everything else keeps
  // Chromium's own verification (-3).
  await app.evaluate(({ session }, pem) => {
    const norm = (s: string) => s.replace(/\s+/g, '');
    session.defaultSession.setCertificateVerifyProc((req, done) => {
      done(req.hostname === '127.0.0.1' && norm(req.certificate.data) === norm(pem) ? 0 : -3);
    });
  }, tls.cert);
  const page = await app.firstWindow();
  await expect.poll(() => page.evaluate(() => !!window.__hub).catch(() => false)).toBe(true);
  return { app, page };
}

test('the page reaches the listed hub; Chromium sends Origin app://bundle', async () => {
  const { app, page } = await launch();
  try {
    expect(page.url()).toBe('app://bundle/');
    const origins = await page.evaluate(() => (window.__hub as HubProbe).origin());
    // A simple GET (no preflight) and a JSON POST (preflighted, as every Stormwatch call is).
    const get = await page.evaluate(
      (u) => (window.__hub as HubProbe).fetch(`${u}/v1/ping`),
      hub.url,
    );
    const post = await page.evaluate(
      (u) =>
        (window.__hub as HubProbe).fetch(`${u}/v1/ping`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-player-key': 'k' },
          body: '{}',
        }),
      hub.url,
    );
    console.log('[hub] page origins:', JSON.stringify(origins));
    console.log('[hub] requests seen by the hub:', JSON.stringify(hub.requests));
    expect(get).toEqual({ ok: true, status: 200, body: '{"ok":true}' });
    expect(post).toEqual({ ok: true, status: 200, body: '{"ok":true}' });
    expect(hub.requests).toEqual([
      { method: 'GET', path: '/v1/ping', origin: 'app://bundle' },
      { method: 'OPTIONS', path: '/v1/ping', origin: 'app://bundle' },
      { method: 'POST', path: '/v1/ping', origin: 'app://bundle' },
    ]);
    expect(await page.evaluate(() => (window.__hub as HubProbe).violations())).toEqual([]);
  } finally {
    await app.close();
  }
});

test('only the listed origin gets through: CSP connect-src, then requestAllowed', async () => {
  const { app, page } = await launch();
  try {
    const port = new URL(hub.url).port;
    const refused = [
      `${other.url}/v1/ping`, // https, same host, another port: not listed
      `http://127.0.0.1:${port}/v1/ping`, // the listed host and port over http
      'https://example.com/',
    ];
    for (const u of refused) {
      const r = await page.evaluate((url) => (window.__hub as HubProbe).fetch(url), u);
      expect(r.ok, u).toBe(false);
    }
    // The renderer's CSP stopped each one first...
    const blocked = (await page.evaluate(() => (window.__hub as HubProbe).violations())).map(
      (v) => v.directive,
    );
    expect(blocked).toEqual(['connect-src', 'connect-src', 'connect-src']);

    // ...and with CSP bypassed (DevTools Page.setBypassCSP), the main process still cancels
    // them, while the listed hub still answers.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Page.setBypassCSP', { enabled: true });
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!window.__hub).catch(() => false)).toBe(true);
    for (const u of refused) {
      const r = await page.evaluate((url) => (window.__hub as HubProbe).fetch(url), u);
      expect(r.ok, u).toBe(false);
    }
    expect(await page.evaluate(() => (window.__hub as HubProbe).violations())).toEqual([]);
    expect(
      await page.evaluate((u) => (window.__hub as HubProbe).fetch(`${u}/v1/ping`), hub.url),
    ).toMatchObject({
      ok: true,
      status: 200,
    });
    expect(other.requests).toEqual([]);
    expect(hub.requests.every((r) => r.path === '/v1/ping' && r.method === 'GET')).toBe(true);
  } finally {
    await app.close();
  }
});

test('browser sign-in end to end: begin, openExternal on the go URL, claim, session', async () => {
  const { app, page } = await launch();
  try {
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[] };
      g.__opened = [];
      shell.openExternal = async (url: string) => {
        g.__opened.push(url);
      };
    });
    const opened = () =>
      app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);

    const begun = await page.evaluate((u) => (window.__hub as HubProbe).beginSignIn(u), hub.url);
    expect(begun.method).toBe('browser');
    expect(begun.opened).toBe('opened');
    expect(begun.url).toBe(`${hub.url}/v1/link/discord/go?s=state-1`);
    await expect.poll(opened).toEqual([begun.url]);

    // Pending while the player is "in the browser".
    await expect
      .poll(() => hub.requests.filter((r) => r.path === '/v1/link/claim' && r.method === 'POST'))
      .not.toHaveLength(0);
    expect(await page.evaluate(() => (window.__hub as HubProbe).result())).toBeNull();

    // The system browser opens the go URL (here: a plain request from the test), and the next
    // claim answers linked.
    const go = await fetchInsecure(begun.url);
    expect(go).toBe(200);
    await expect
      .poll(() => page.evaluate(() => (window.__hub as HubProbe).result()))
      .toMatchObject({ status: 'signed-in', session: { accountId: ACCOUNT.id } });
    expect(await page.evaluate((u) => (window.__hub as HubProbe).session(u), hub.url)).toBe(
      ACCOUNT.id,
    );

    // Every call the page made carried Origin app://bundle; the go page was never the page's.
    const fromPage = hub.requests.filter((r) => r.path !== '/v1/link/discord/go');
    expect(fromPage.length).toBeGreaterThan(0);
    expect(new Set(fromPage.map((r) => r.origin))).toEqual(new Set(['app://bundle']));
  } finally {
    await app.close();
  }
});

/** GET `url` from Node, trusting the run's certificate. */
async function fetchInsecure(url: string): Promise<number> {
  const { request } = await import('node:https');
  return new Promise((resolve, reject) => {
    request(url, { ca: tls.cert }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    })
      .on('error', reject)
      .end();
  });
}
