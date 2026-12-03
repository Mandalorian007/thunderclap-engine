/// <reference types="node" />
/**
 * The browser sign-in end to end against an in-process hub: a real `node:http` server on
 * 127.0.0.1 and the real global `fetch`, so the client's requests, bodies, statuses and polling
 * go over a socket. Plain http needs `allowLoopbackHttp` (tests only; the default refuses it).
 * The "system browser" is the fake host's `openExternal`, which requests the hub's `go` URL the
 * way a browser would. The shell side of the same flow, over https from `app://bundle`, is
 * packages/host-electron/e2e/hub.spec.ts.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MemoryStorage } from '@thunderclap-engine/engine/save';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStormwatch } from './index';

const CLAIM_RE = /^[A-Za-z0-9_-]{32,128}$/;
const account = { id: 'acct-e2e', name: 'E2E', avatar: null };

interface Pending {
  playerId: string;
  playerKey: string;
  claim: string;
  approved: boolean;
  used: boolean;
}

let server: Server;
let base = '';
const log: string[] = [];
const pendings = new Map<string, Pending>(); // by go state

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => {
      raw += c.toString('utf8');
    });
    req.on('end', () => {
      const url = new URL(req.url ?? '/', base);
      log.push(`${req.method} ${url.pathname}`);
      const body = (raw ? JSON.parse(raw) : {}) as Record<string, string>;
      const json = (status: number, b: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(b));
      };
      if (req.method === 'POST' && url.pathname === '/v1/link/discord/begin') {
        if (!body.player_id || !body.player_key) return json(400, { error: 'bad_request' });
        const state = `st${pendings.size}`;
        const claim = `${'x'.repeat(40)}${state}`;
        pendings.set(state, {
          playerId: body.player_id,
          playerKey: body.player_key,
          claim,
          approved: false,
          used: false,
        });
        return json(200, {
          url: `${base}/v1/link/discord/go?state=${state}`,
          claim,
          expires_at: Date.now() + 600_000,
        });
      }
      if (req.method === 'GET' && url.pathname === '/v1/link/discord/go') {
        const p = pendings.get(url.searchParams.get('state') ?? '');
        if (p) p.approved = true; // Discord said yes
        res.writeHead(p ? 200 : 400, { 'content-type': 'text/html' });
        return res.end('Go back to the game.');
      }
      if (req.method === 'POST' && url.pathname === '/v1/link/claim') {
        const p = [...pendings.values()].find((x) => x.claim === body.claim);
        if (!p || !CLAIM_RE.test(body.claim ?? '') || p.used)
          return json(400, { error: 'bad_claim' });
        if (p.playerId !== body.player_id) return json(400, { error: 'bad_claim' });
        if (p.playerKey !== body.player_key) return json(403, { error: 'bad_player_key' });
        if (!p.approved) return json(202, { status: 'pending' });
        p.used = true;
        const claims = { acc: account.id, pid: p.playerId, gid: 'g', exp: Date.now() + 3_600_000 };
        const session = `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
        return json(200, { status: 'linked', session, account });
      }
      json(404, { error: 'not_found' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

describe('browser sign-in over a real socket', () => {
  it('refuses the http hub by default', () => {
    expect(() =>
      createStormwatch({ hubUrl: base, gameId: 'g', storage: new MemoryStorage() }),
    ).toThrow(/https/);
  });

  it('begins, opens the go URL, polls through pending, claims once, stores the session', async () => {
    log.length = 0;
    const storage = new MemoryStorage();
    const opened: string[] = [];
    const closed: number[] = [];
    const sw = createStormwatch({
      hubUrl: base,
      gameId: 'g',
      storage,
      pollMs: 25,
      allowLoopbackHttp: true,
      host: {
        kind: 'capacitor',
        storage: { kind: 'memory', open: () => storage },
        openExternal: (url) => {
          opened.push(url);
          // The browser: let a few claims come back pending, then finish on "Discord".
          setTimeout(() => void fetch(url), 120);
          return 'opened';
        },
        closeExternal: () => closed.push(1),
      },
    });
    expect(sw.signInMethod()).toBe('browser');
    const signIn = await sw.beginBrowserSignIn();
    expect(signIn.url.startsWith(`${base}/v1/link/discord/go?state=`)).toBe(true);
    expect(signIn.url).not.toContain(sw.identity.playerKey);
    // Kept for a restart until it finishes.
    expect(sw.resumeBrowserSignIn()?.url).toBe(signIn.url);

    expect(signIn.open('pointer')).toBe('opened');
    const r = await signIn.wait();

    expect(r).toMatchObject({ status: 'signed-in', session: { accountId: account.id } });
    expect(opened).toEqual([signIn.url]);
    expect(closed).toEqual([1]);
    expect(sw.getSession()?.playerId).toBe(sw.identity.playerId);
    expect(sw.resumeBrowserSignIn()).toBeNull();
    const claims = log.filter((l) => l === 'POST /v1/link/claim').length;
    expect(claims).toBeGreaterThan(1); // at least one pending, then linked
    expect(log[0]).toBe('POST /v1/link/discord/begin');
    expect(log.at(-1)).toBe('POST /v1/link/claim');
    expect(log).toContain('GET /v1/link/discord/go');
  });

  it('a claim used with the wrong player key ends in bad_player_key', async () => {
    const storage = new MemoryStorage();
    const host = {
      kind: 'electron' as const,
      storage: { kind: 'memory' as const, open: () => storage },
      openExternal: () => 'opened' as const,
    };
    const opts = { hubUrl: base, gameId: 'g', storage, pollMs: 25, allowLoopbackHttp: true, host };
    const sw = createStormwatch({ ...opts, identity: { playerId: 'p-1', playerKey: 'right' } });
    await sw.beginBrowserSignIn();
    // Another client with the same player id and stored claim, but not the key.
    const other = createStormwatch({ ...opts, identity: { playerId: 'p-1', playerKey: 'wrong' } });
    const resumed = other.resumeBrowserSignIn();
    expect(resumed).not.toBeNull();
    resumed?.check();
    expect(await resumed?.wait()).toEqual({ status: 'error', error: 'bad_player_key' });
  });
});
