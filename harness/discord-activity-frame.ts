/**
 * The Activity inside the fake Discord client (discord-activity.html): the real
 * `@discord/embedded-app-sdk`, `createDiscordActivityHost`, game events with the host (so the
 * outbox flushes on picture-in-picture) and Stormwatch's Activity sign-in against an in-page
 * fake hub at the mapped path `/.proxy/stormwatch`. Publishes `window.__harnessActivity`.
 */
import { DiscordSDK } from '@discord/embedded-app-sdk';
import { createDiscordActivityHost } from '@thunderclap-engine/engine/discord-activity';
import { createEvents } from '@thunderclap-engine/engine/events';
import { MemoryStorage } from '@thunderclap-engine/engine/save';
import { createStormwatch, type Grant } from '@thunderclap-engine/engine/stormwatch';
import type { HarnessActivityState } from './discord-activity-state';

const state: HarnessActivityState = {
  ready: false,
  error: null,
  kind: '',
  instanceId: '',
  platform: '',
  storageKind: '',
  layout: '',
  layouts: [],
  lifecycle: [],
  method: '',
  received: [],
  linkBodies: [],
  signIn: null,
  opened: null,
};
window.__harnessActivity = { state };

const status = document.getElementById('status') as HTMLElement;
const render = () => {
  status.textContent = state.error
    ? `Not in Discord: ${state.error}`
    : [
        `host ${state.kind} · ${state.platform} · instance ${state.instanceId}`,
        `layout ${state.layout} · lifecycle ${state.lifecycle.at(-1) ?? 'active'}`,
        `sign-in method ${state.method} · ${state.signIn ?? 'not linked'}`,
        `hub got ${state.received.length} event(s)`,
      ].join('\n');
};

const b64url = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

/** The fake hub behind the Activity's URL mapping. */
const hub = async (url: string, init?: RequestInit): Promise<Response> => {
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  if (url.endsWith('/v1/link/discord/code')) {
    state.linkBodies.push(body);
    const claims = { acc: 'acc-1', pid: body.player_id, gid: body.game_id, exp: 4102444800 };
    return json({
      session: `${b64url(JSON.stringify(claims))}.sig`,
      account: { id: 'acc-1', name: 'Harness Player', avatar: null },
    });
  }
  if (url.endsWith('/v1/events')) {
    const events = (body.events ?? []) as { event_id: string; type: string }[];
    state.received.push(...events.map((e) => e.type));
    render();
    return json({
      results: events.map((e) => ({ event_id: e.event_id, status: 'accepted' })),
      grants: [],
    });
  }
  return json({ error: 'not_found' });
};

async function boot(): Promise<void> {
  const sdk = new DiscordSDK('1234567890', { disableConsoleLogOverride: true });
  const host = await createDiscordActivityHost({ sdk, readyTimeoutMs: 5000 });
  const storage = new MemoryStorage();
  const sw = createStormwatch({
    hubUrl: '/.proxy/stormwatch',
    gameId: 'harness',
    host,
    storage,
    fetch: hub,
  });
  const events = createEvents<{ 'harness.run_completed': { level: number } }, Grant>({
    gameId: 'harness',
    identity: sw.identity,
    transport: sw.transport,
    storage,
    host,
    // Long enough that only the background flush sends it inside a spec's wait.
    liveDelayMs: 60_000,
  });

  state.kind = host.kind;
  state.instanceId = host.discord.instanceId;
  state.platform = host.discord.platform;
  state.storageKind = host.storage.kind;
  state.layout = host.discord.layout;
  state.method = sw.signInMethod();
  host.discord.onLayout((l) => {
    state.layout = l;
    state.layouts.push(l);
    render();
  });
  host.lifecycle.watch((s) => {
    state.lifecycle.push(s);
    render();
  });

  const link = document.getElementById('link') as HTMLButtonElement;
  const open = document.getElementById('open') as HTMLButtonElement;
  const emit = document.getElementById('emit') as HTMLButtonElement;
  link.addEventListener('click', async () => {
    const r = await sw.signInWithActivity(host.discord, { pkce: true });
    state.signIn = r.status === 'signed-in' ? 'signed-in' : `error:${r.error}`;
    render();
  });
  open.addEventListener('click', () => {
    state.opened = host.openExternal('https://example.com/thunderclap', {
      activation: 'pointer',
    });
  });
  let level = 0;
  emit.addEventListener('click', () => events.emit('harness.run_completed', { level: ++level }));
  for (const b of [link, open, emit]) b.disabled = false;
  state.ready = true;
  render();
}

boot().catch((e: unknown) => {
  state.error = e instanceof Error ? e.message : String(e);
  render();
});
