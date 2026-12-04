import { describe, expect, it } from 'vitest';
import { createEvents, EventsTransportError } from '../events/index';
import { MemoryStorage } from '../save/index';
import { legacySignInUrl } from './client';
import {
  createStormwatch,
  type FetchLike,
  readSessionToken,
  StormwatchError,
  type StormwatchPage,
  startDiscordSignIn,
  stormwatchTransport,
} from './index';

const HUB = 'https://hub.example';
const identity = { playerId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', playerKey: 'k'.repeat(43) };

interface Call {
  url: string;
  init: RequestInit | undefined;
}

const hdr = (c: Call) => (c.init?.headers ?? {}) as Record<string, string>;

function fakeFetch(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return answer(url, init);
  };
  return { fetch, calls };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

function token(claims: Record<string, unknown>): string {
  const b = btoa(JSON.stringify(claims)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b}.c2ln`;
}

interface FakeInput {
  type: string;
  name: string;
  value: string;
}
interface FakeForm {
  method: string;
  action: string;
  style: { display: string };
  inputs: FakeInput[];
  submitted: number;
}

/** Enough of `document` for the sign-in form: what was appended and submitted. */
function fakeDocument() {
  const forms: FakeForm[] = [];
  const document = {
    createElement: (tag: string) => {
      if (tag === 'input') return { type: '', name: '', value: '' };
      const form: FakeForm & { append(i: FakeInput): void; submit(): void } = {
        method: '',
        action: '',
        style: { display: '' },
        inputs: [],
        submitted: 0,
        append: (i) => {
          form.inputs.push(i);
        },
        submit: () => {
          form.submitted += 1;
        },
      };
      return form;
    },
    body: {
      append: (f: FakeForm) => {
        forms.push(f);
      },
    },
  } as unknown as Pick<Document, 'createElement' | 'body'>;
  const fields = (f: FakeForm) => Object.fromEntries(f.inputs.map((i) => [i.name, i.value]));
  return { document, forms, fields };
}

function fakePage(href: string) {
  const replaced: string[] = [];
  const assigned: string[] = [];
  const doc = fakeDocument();
  const page: StormwatchPage = {
    document: doc.document,
    location: {
      get href() {
        return href;
      },
      get hash() {
        const i = href.indexOf('#');
        return i < 0 ? '' : href.slice(i);
      },
      assign: (url: string | URL) => {
        assigned.push(String(url));
      },
    },
    history: {
      state: null,
      replaceState: (_s: unknown, _t: string, url?: string | URL | null) => {
        href = String(url);
        replaced.push(href);
      },
    },
  };
  return { page, replaced, assigned, forms: doc.forms, fields: doc.fields, href: () => href };
}

const batch = [
  {
    event_id: 'e1',
    game_id: 'g',
    player_id: identity.playerId,
    type: 'g.x',
    occurred_at: 1,
    seq: 1,
    schema_version: 1,
    payload: {},
  },
];

describe('stormwatchTransport', () => {
  it('posts { events } to /v1/events and returns results and grants', async () => {
    const grant = { grant_id: 'gr', title: 'Hi' };
    const { fetch, calls } = fakeFetch(() =>
      json(200, { results: [{ event_id: 'e1', status: 'accepted' }], grants: [grant] }),
    );
    const send = stormwatchTransport({ hubUrl: `${HUB}/`, fetch });
    const reply = await send(batch);
    expect(calls[0]!.url).toBe(`${HUB}/v1/events`);
    expect(calls[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ events: batch });
    expect(reply.results).toEqual([{ event_id: 'e1', status: 'accepted' }]);
    expect(reply.grants).toEqual([grant]);
    expect(hdr(calls[0]!)['x-player-key']).toBeUndefined();
  });

  it('sends the player key in X-Player-Key when given one', async () => {
    const { fetch, calls } = fakeFetch(() => json(200, { results: [], grants: [] }));
    await stormwatchTransport({ hubUrl: HUB, fetch, playerKey: identity.playerKey })(batch);
    expect(hdr(calls[0]!)['x-player-key']).toBe(identity.playerKey);
    expect(hdr(calls[0]!)['content-type']).toBe('application/json');
  });

  it('a refused key (403 bad_player_key) refuses the batch, not retried', async () => {
    const { fetch } = fakeFetch(() => json(403, { error: 'bad_player_key', message: 'no' }));
    const err = await stormwatchTransport({ hubUrl: HUB, fetch, playerKey: identity.playerKey })(
      batch,
    ).catch((e) => e);
    expect(err.retryable).toBe(false);
    expect(err.code).toBe('bad_player_key');
  });

  it("createStormwatch's transport sends its identity's key", async () => {
    const { fetch, calls } = fakeFetch(() => json(200, { results: [], grants: [] }));
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch });
    await sw.transport(batch);
    expect(calls[0]!.url).toBe(`${HUB}/v1/events`);
    expect(hdr(calls[0]!)['x-player-key']).toBe(identity.playerKey);
  });

  it('maps 429 and 5xx to retryable errors with Retry-After', async () => {
    for (const status of [429, 500, 503]) {
      const { fetch } = fakeFetch(() =>
        json(status, { error: 'rate_limited', message: 'slow down' }, { 'retry-after': '7' }),
      );
      const err = await stormwatchTransport({ hubUrl: HUB, fetch })(batch).catch((e) => e);
      expect(err).toBeInstanceOf(EventsTransportError);
      expect(err.retryable).toBe(true);
      expect(err.status).toBe(status);
      expect(err.retryAfterMs).toBe(7000);
    }
  });

  it('maps other 4xx to a non-retryable error carrying the hub code', async () => {
    const { fetch } = fakeFetch(() => json(400, { error: 'bad_batch', message: 'nope' }));
    const err = await stormwatchTransport({ hubUrl: HUB, fetch })(batch).catch((e) => e);
    expect(err.retryable).toBe(false);
    expect(err.code).toBe('bad_batch');
    const { fetch: f2 } = fakeFetch(() => new Response('gone', { status: 404 }));
    const e2 = await stormwatchTransport({ hubUrl: HUB, fetch: f2 })(batch).catch((e) => e);
    expect(e2.code).toBe('http_404');
  });

  it('lets a network failure throw as-is, and calls a malformed 2xx retryable', async () => {
    const { fetch } = fakeFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(stormwatchTransport({ hubUrl: HUB, fetch })(batch)).rejects.toThrow(TypeError);
    const { fetch: f2 } = fakeFetch(() => json(200, { nope: true }));
    const err = await stormwatchTransport({ hubUrl: HUB, fetch: f2 })(batch).catch((e) => e);
    expect(err.retryable).toBe(true);
  });

  it('drives createEvents end to end: accepted events leave the outbox, grants arrive', async () => {
    const { fetch } = fakeFetch((_u, init) => {
      const { events } = JSON.parse(String(init?.body));
      return json(200, {
        results: events.map((e: { event_id: string }) => ({
          event_id: e.event_id,
          status: 'accepted',
        })),
        grants: [{ grant_id: 'g1', title: 'First run' }],
      });
    });
    const got: unknown[] = [];
    const events = createEvents<{ 'g.run': { n: number } }>({
      gameId: 'g',
      transport: stormwatchTransport({ hubUrl: HUB, fetch }),
      storage: new MemoryStorage(),
      win: null,
      start: false,
      onGrants: (grants) => got.push(...grants),
    });
    events.emit('g.run', { n: 1 });
    await events.flush();
    expect(events.pending).toBe(0);
    expect(got).toEqual([{ grant_id: 'g1', title: 'First run' }]);
    events.dispose();
  });
});

describe('sign-in', () => {
  it('submits a hidden form POST to the start endpoint with game, player, key and return_to', () => {
    const { document, forms, fields } = fakeDocument();
    startDiscordSignIn(
      { hubUrl: `${HUB}/`, gameId: 'g', identity, returnTo: 'https://game.example/' },
      { document },
    );
    expect(forms).toHaveLength(1);
    const form = forms[0]!;
    expect(form.method).toBe('POST');
    expect(form.action).toBe(`${HUB}/v1/link/discord/start`);
    expect(form.action).not.toContain('?');
    expect(form.style.display).toBe('none');
    expect(form.inputs.every((i) => i.type === 'hidden')).toBe(true);
    expect(fields(form)).toEqual({
      game_id: 'g',
      player_id: identity.playerId,
      player_key: identity.playerKey,
      return_to: 'https://game.example/',
    });
    expect(form.submitted).toBe(1);
  });

  it('refuses a non-https hub before building the form', () => {
    const { document, forms } = fakeDocument();
    expect(() =>
      startDiscordSignIn(
        { hubUrl: 'http://hub.example', gameId: 'g', identity, returnTo: 'https://g.example/' },
        { document },
      ),
    ).toThrow(/https/);
    expect(forms).toHaveLength(0);
  });

  it('builds the legacy GET start URL with game, player, key and return_to', () => {
    const url = new URL(
      legacySignInUrl({ hubUrl: HUB, gameId: 'g', identity, returnTo: 'https://game.example/' }),
    );
    expect(url.origin + url.pathname).toBe(`${HUB}/v1/link/discord/start`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      game_id: 'g',
      player_id: identity.playerId,
      player_key: identity.playerKey,
      return_to: 'https://game.example/',
    });
  });

  it('the client posts the form, defaulting return_to to this page without its hash', () => {
    const { page, assigned, forms, fields } = fakePage('https://game.example/play?x=1#menu');
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, page });
    sw.startDiscordSignIn();
    expect(assigned).toEqual([]);
    expect(forms[0]?.action).toBe(`${HUB}/v1/link/discord/start`);
    expect(fields(forms[0]!)).toEqual({
      game_id: 'g',
      player_id: identity.playerId,
      player_key: identity.playerKey,
      return_to: 'https://game.example/play?x=1',
    });
    sw.startDiscordSignIn('https://x.example/');
    expect(fields(forms[1]!).return_to).toBe('https://x.example/');
  });

  it('the client needs page.document to start the sign-in', () => {
    const { page } = fakePage('https://game.example/');
    const { document: _, ...noDocument } = page;
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      page: noDocument,
    });
    expect(() => sw.startDiscordSignIn()).toThrow(/page\.document/);
  });

  it('completeSignIn stores #sw_session and strips it from the URL', () => {
    const t = token({ acc: 'a1', pid: identity.playerId, gid: 'g', exp: 2_000_000_000 });
    const { page, href } = fakePage(`https://game.example/#sw_session=${t}&keep=1`);
    const storage = new MemoryStorage();
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage,
      page,
      clock: () => 1_000,
    });
    const r = sw.completeSignIn();
    expect(r.status).toBe('signed-in');
    expect(href()).toBe('https://game.example/#keep=1');
    expect(sw.getSession()).toMatchObject({
      token: t,
      accountId: 'a1',
      gameId: 'g',
      expiresAt: 2_000_000_000_000,
    });
    // Survives a reload (a new client on the same storage).
    const again = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage, page });
    expect(again.getSession()?.token).toBe(t);
    expect(again.completeSignIn().status).toBe('none');
    sw.signOut();
    expect(again.getSession()).toBeNull();
  });

  it('completeSignIn reports #sw_error and a malformed token', () => {
    const a = fakePage('https://game.example/#sw_error=denied');
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      page: a.page,
    });
    expect(sw.completeSignIn()).toEqual({ status: 'error', error: 'denied' });
    expect(a.href()).toBe('https://game.example/');
    const b = fakePage('https://game.example/#sw_session=garbage');
    const sw2 = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage: null,
      page: b.page,
    });
    expect(sw2.completeSignIn()).toEqual({ status: 'error', error: 'bad_session' });
    expect(sw2.getSession()).toBeNull();
  });

  it('completeSignIn refuses a session for another player (a crafted #sw_session link)', () => {
    const foreign = token({
      acc: 'mallory',
      pid: '01890000-0000-7000-8000-000000000001',
      gid: 'g',
      exp: 2_000_000_000,
    });
    const { page, href } = fakePage(`https://game.example/#sw_session=${foreign}`);
    const storage = new MemoryStorage();
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage,
      page,
      clock: () => 1_000,
    });
    expect(sw.completeSignIn()).toEqual({ status: 'error', error: 'wrong_player' });
    expect(href()).toBe('https://game.example/');
    expect(sw.getSession()).toBeNull();
  });

  it('treats an expired session as signed out', () => {
    const storage = new MemoryStorage();
    storage.setItem('thunderclap:stormwatch:session', token({ acc: 'a', exp: 10 }));
    const sw = createStormwatch({
      hubUrl: HUB,
      gameId: 'g',
      identity,
      storage,
      clock: () => 11_000,
    });
    expect(sw.getSession()).toBeNull();
    expect(readSessionToken('no-dot')).toBeNull();
  });
});

describe('hub reads', () => {
  const signedIn = (fetch: FetchLike) => {
    const storage = new MemoryStorage();
    const t = token({ acc: 'a1', exp: 2_000_000_000 });
    storage.setItem('thunderclap:stormwatch:session', t);
    return { sw: createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage, fetch }), t };
  };

  it('me() sends the Bearer token; a 401 signs out', async () => {
    const me = { account: { id: 'a1', name: 'N', avatar: null }, member: true, wardrobe: [] };
    const { fetch, calls } = fakeFetch(() => json(200, me));
    const { sw, t } = signedIn(fetch);
    expect(await sw.me()).toEqual(me);
    expect(calls[0]!.url).toBe(`${HUB}/v1/me`);
    expect(hdr(calls[0]!).authorization).toBe(`Bearer ${t}`);

    const { fetch: f401 } = fakeFetch(() => json(401, { error: 'bad_session' }));
    const s2 = signedIn(f401).sw;
    expect(await s2.me()).toBeNull();
    expect(s2.getSession()).toBeNull();
  });

  it('me() is null without a fetch when signed out', async () => {
    const { fetch, calls } = fakeFetch(() => json(200, {}));
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch });
    expect(await sw.me()).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('unlink() posts with the token, then forgets the session', async () => {
    const { fetch, calls } = fakeFetch(() => json(200, { ok: true }));
    const { sw, t } = signedIn(fetch);
    await sw.unlink();
    expect(calls[0]!.url).toBe(`${HUB}/v1/unlink`);
    expect(calls[0]!.init?.method).toBe('POST');
    expect(hdr(calls[0]!).authorization).toBe(`Bearer ${t}`);
    expect(sw.getSession()).toBeNull();
  });

  it('unlink() forgets a dead session on 401, then rethrows', async () => {
    const { fetch } = fakeFetch(() => json(401, { error: 'stale_session', message: 'gone' }));
    const { sw } = signedIn(fetch);
    const err = await sw.unlink().catch((e) => e);
    expect(err).toBeInstanceOf(StormwatchError);
    expect(err.code).toBe('stale_session');
    expect(sw.getSession()).toBeNull();
  });

  it('client errors carry Retry-After on 429', async () => {
    const { fetch } = fakeFetch(() =>
      json(429, { error: 'rate_limited', message: 'slow down' }, { 'retry-after': '3' }),
    );
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch });
    const err = await sw.pending().catch((e) => e);
    expect(err).toBeInstanceOf(StormwatchError);
    expect(err.retryAfterMs).toBe(3000);
  });

  it('pending() sends X-Player-Key and returns grants', async () => {
    const { fetch, calls } = fakeFetch(() => json(200, { grants: [{ grant_id: 'p' }] }));
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch });
    expect(await sw.pending()).toEqual([{ grant_id: 'p' }]);
    expect(calls[0]!.url).toBe(`${HUB}/v1/players/${identity.playerId}/pending`);
    expect(hdr(calls[0]!)['x-player-key']).toBe(identity.playerKey);
  });

  it('pending() throws StormwatchError with the hub code on refusal and on no answer', async () => {
    const { fetch } = fakeFetch(() => json(403, { error: 'bad_player_key', message: 'no' }));
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch });
    const err = await sw.pending().catch((e) => e);
    expect(err).toBeInstanceOf(StormwatchError);
    expect(err).toMatchObject({ status: 403, code: 'bad_player_key', message: 'no' });
    const { fetch: down } = fakeFetch(() => Promise.reject(new TypeError('offline')));
    const s2 = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch: down });
    expect(await s2.pending().catch((e) => e)).toMatchObject({ status: 0, code: 'unreachable' });
  });

  it('linkWithCode() posts the code with identity and stores the session', async () => {
    const t = token({ acc: 'a9', pid: identity.playerId, exp: 2_000_000_000 });
    const account = { id: 'a9', name: 'N', avatar: null };
    const { fetch, calls } = fakeFetch(() => json(200, { session: t, account }));
    const storage = new MemoryStorage();
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage, fetch });
    const r = await sw.linkWithCode('abc', 'https://game.example/cb');
    expect(r.account).toEqual(account);
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      game_id: 'g',
      player_id: identity.playerId,
      player_key: identity.playerKey,
      code: 'abc',
      redirect_uri: 'https://game.example/cb',
    });
    expect(sw.getSession()?.accountId).toBe('a9');
  });

  it('linkWithCode() with flow activity sends flow and code_verifier, never redirect_uri', async () => {
    const t = token({ acc: 'a9', pid: identity.playerId, exp: 2_000_000_000 });
    const account = { id: 'a9', name: 'N', avatar: null };
    const { fetch, calls } = fakeFetch(() => json(200, { session: t, account }));
    const sw = createStormwatch({
      hubUrl: '/.proxy/stormwatch',
      gameId: 'g',
      identity,
      storage: null,
      fetch,
    });
    await sw.linkWithCode('abc', { flow: 'activity', codeVerifier: 'v'.repeat(43) });
    expect(calls[0]!.url).toBe('/.proxy/stormwatch/v1/link/discord/code');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      game_id: 'g',
      player_id: identity.playerId,
      player_key: identity.playerKey,
      code: 'abc',
      flow: 'activity',
      code_verifier: 'v'.repeat(43),
    });
    const err = await sw
      .linkWithCode('abc', { flow: 'activity', redirectUri: 'https://x.example/' })
      .catch((e) => e);
    expect(err).toMatchObject({ code: 'bad_request' });
    expect(calls).toHaveLength(1);
  });

  it('linkWithCode() refuses a session for another player', async () => {
    const t = token({ acc: 'a9', pid: 'someone-else', exp: 2_000_000_000 });
    const account = { id: 'a9', name: 'N', avatar: null };
    const { fetch } = fakeFetch(() => json(200, { session: t, account }));
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch });
    expect(await sw.linkWithCode('abc').catch((e) => e)).toMatchObject({ code: 'wrong_player' });
    expect(sw.getSession()).toBeNull();
  });

  it('shares the events identity from storage when none is passed', () => {
    const storage = new MemoryStorage();
    const events = createEvents<{ 'g.x': undefined }>({
      gameId: 'g',
      transport: async () => ({ results: [] }),
      storage,
      win: null,
      start: false,
    });
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', storage });
    expect(sw.identity).toEqual(events.identity);
    events.dispose();
  });
});

describe('hub URL', () => {
  const fetch: FetchLike = async () => new Response('{}');
  const make = (hubUrl: string, allowLoopbackHttp?: boolean) => () =>
    createStormwatch({
      hubUrl,
      gameId: 'g',
      identity,
      storage: null,
      fetch,
      ...(allowLoopbackHttp ? { allowLoopbackHttp } : {}),
    });

  it('takes https or a relative proxy path; refuses http, other schemes and //host', () => {
    expect(make('https://hub.example/')().hubUrl).toBe('https://hub.example');
    expect(make('/.proxy/stormwatch')().hubUrl).toBe('/.proxy/stormwatch');
    for (const bad of [
      'http://hub.example',
      'http://127.0.0.1:8787',
      'ws://hub.example',
      'javascript:alert(1)',
      '//hub.example',
    ]) {
      expect(make(bad), bad).toThrow(/https/);
      expect(() => stormwatchTransport({ hubUrl: bad, fetch }), bad).toThrow(/https/);
    }
  });

  it('allowLoopbackHttp admits http to this machine only', () => {
    for (const ok of ['http://127.0.0.1:8787', 'http://localhost:3000/', 'http://[::1]:9']) {
      expect(make(ok, true)().hubUrl).toBe(ok.replace(/\/$/, ''));
      expect(() =>
        stormwatchTransport({ hubUrl: ok, fetch, allowLoopbackHttp: true }),
      ).not.toThrow();
    }
    expect(make('http://hub.example', true)).toThrow(/https/);
    expect(make('http://127.0.0.2', true)).toThrow(/https/);
    const { page, forms } = fakePage('https://game.example/');
    createStormwatch({
      hubUrl: 'http://127.0.0.1:8787',
      gameId: 'g',
      identity,
      storage: null,
      fetch,
      page,
      allowLoopbackHttp: true,
    }).startDiscordSignIn();
    expect(forms[0]?.action).toBe('http://127.0.0.1:8787/v1/link/discord/start');
  });
});

describe('signInWithActivity', () => {
  const account = { id: 'a9', name: 'N', avatar: null };
  const linked = () =>
    json(200, { session: token({ acc: 'a9', pid: identity.playerId }), account });

  it('authorizes, links with flow activity and stores the session', async () => {
    const { fetch, calls } = fakeFetch(linked);
    const asked: unknown[] = [];
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch });
    const r = await sw.signInWithActivity({
      authorizeCode: async (o) => {
        asked.push(o);
        return 'the-code';
      },
    });
    expect(r).toMatchObject({ status: 'signed-in', session: { accountId: 'a9' } });
    expect(asked).toEqual([{}]);
    const body = JSON.parse(String(calls[0]!.init?.body));
    expect(body).toMatchObject({ code: 'the-code', flow: 'activity' });
    expect(body.redirect_uri).toBeUndefined();
    expect(body.code_verifier).toBeUndefined();
    expect(sw.getSession()?.accountId).toBe('a9');
  });

  it('silent asks with prompt none; pkce sends an S256 challenge and its verifier', async () => {
    const { fetch, calls } = fakeFetch(linked);
    let challenge = '';
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch });
    const r = await sw.signInWithActivity(
      {
        authorizeCode: async (o) => {
          expect(o?.prompt).toBe('none');
          challenge = o?.codeChallenge ?? '';
          return 'c';
        },
      },
      { silent: true, pkce: true },
    );
    expect(r.status).toBe('signed-in');
    const { code_verifier } = JSON.parse(String(calls[0]!.init?.body));
    expect(code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code_verifier));
    const expected = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(challenge).toBe(expected);
  });

  it('answers access_denied when Discord refuses, without calling the hub', async () => {
    const { fetch, calls } = fakeFetch(linked);
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch });
    const r = await sw.signInWithActivity({
      authorizeCode: () => Promise.reject({ code: 5000, message: 'Unknown Error' }),
    });
    expect(r).toEqual({ status: 'error', error: 'access_denied' });
    expect(calls).toHaveLength(0);
  });

  it("answers the hub's code when the hub refuses", async () => {
    const { fetch } = fakeFetch(() => json(400, { error: 'discord_denied', message: 'bad code' }));
    const sw = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch });
    const r = await sw.signInWithActivity({ authorizeCode: async () => 'bogus' });
    expect(r).toEqual({ status: 'error', error: 'discord_denied' });
    const { fetch: down } = fakeFetch(() => Promise.reject(new TypeError('offline')));
    const s2 = createStormwatch({ hubUrl: HUB, gameId: 'g', identity, storage: null, fetch: down });
    expect(await s2.signInWithActivity({ authorizeCode: async () => 'c' })).toEqual({
      status: 'error',
      error: 'unreachable',
    });
  });
});
