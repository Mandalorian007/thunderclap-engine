/**
 * A tiny HTTPS Stormwatch hub for e2e/hub.spec.ts, on 127.0.0.1 with a self-signed certificate
 * made for the run (openssl) and trusted only by the test's Electron session. It answers the
 * browser sign-in (`begin`, `go`, `claim`) and a `ping`, with the real hub's CORS rule: it
 * echoes `Access-Control-Allow-Origin` only for an allowed origin (`app://bundle`), so a
 * cross-origin `fetch` from the shell succeeds only if Chromium sends exactly that `Origin`.
 * Every request is recorded with its method, path and `Origin` header.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

export interface HubRequest {
  method: string;
  path: string;
  /** The `Origin` header as sent, or null when there was none. */
  origin: string | null;
}

export interface StubHub {
  /** `https://127.0.0.1:<port>`. */
  readonly url: string;
  readonly requests: HubRequest[];
  /** The `go` page was opened (the "browser" step): the next claim answers linked. */
  readonly approved: () => boolean;
  close(): Promise<void>;
}

export interface TestCert {
  key: string;
  cert: string;
}

/** A self-signed certificate for `127.0.0.1`, valid one day, written under `dir`. */
export function makeCert(dir: string): TestCert {
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  );
  return { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
}

const b64url = (s: string) => Buffer.from(s).toString('base64url');

/** A session token shaped like the hub's (`base64url(json).signature`). */
export function sessionToken(playerId: string, accountId: string): string {
  const claims = { acc: accountId, pid: playerId, gid: 'probe', exp: Date.now() + 3_600_000 };
  return `${b64url(JSON.stringify(claims))}.stub-signature`;
}

export const CLAIM = 'c'.repeat(43);
export const ACCOUNT = { id: 'acct-1', name: 'Probe', avatar: null };
const CORS_ORIGINS = new Set(['app://bundle']);

export async function startStubHub(tls: TestCert): Promise<StubHub> {
  const requests: HubRequest[] = [];
  let approved = false;
  let playerId = '';
  let base = '';

  const server: Server = createServer(tls, (req, res) => {
    const origin = req.headers.origin ?? null;
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    requests.push({ method: req.method ?? '', path, origin });
    const cors: Record<string, string> =
      origin && CORS_ORIGINS.has(origin)
        ? { 'access-control-allow-origin': origin, vary: 'Origin' }
        : { vary: 'Origin' };
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', ...cors });
      res.end(JSON.stringify(body));
    };
    let raw = '';
    req.on('data', (c: Buffer) => {
      raw += c.toString('utf8');
    });
    req.on('end', () => {
      const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
      if (req.method === 'OPTIONS') {
        if (!origin || !CORS_ORIGINS.has(origin)) return json(403, { error: 'origin_not_allowed' });
        res.writeHead(204, {
          ...cors,
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'Content-Type, Authorization, X-Player-Key',
        });
        return res.end();
      }
      if (path === '/v1/ping') return json(200, { ok: true });
      if (path === '/v1/link/discord/begin' && req.method === 'POST') {
        playerId = String(body.player_id ?? '');
        return json(200, {
          url: `${base}/v1/link/discord/go?s=state-1`,
          claim: CLAIM,
          expires_at: Date.now() + 600_000,
        });
      }
      if (path === '/v1/link/discord/go') {
        approved = true;
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end('<p>Go back to the game.</p>');
      }
      if (path === '/v1/link/claim' && req.method === 'POST') {
        if (body.claim !== CLAIM || body.player_id !== playerId) {
          return json(400, { error: 'bad_claim' });
        }
        if (!approved) return json(202, { status: 'pending' });
        return json(200, {
          status: 'linked',
          session: sessionToken(playerId, ACCOUNT.id),
          account: ACCOUNT,
        });
      }
      json(404, { error: 'not_found' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: base,
    requests,
    approved: () => approved,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
