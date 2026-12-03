/**
 * Events harness page: `@thunderclap-engine/engine/events` against an in-page fake hub, with no
 * WebGPU and no network, so e2e/events.spec.ts runs it on every matrix row. Noun-free.
 *
 * - The fake hub is the transport: it accepts every event and grants one `+10 XP` per event
 *   (unclaimed, as for a player who has not linked an account). "Offline" makes it throw as a
 *   failed fetch would; "Reject next" makes it reject the next batch's events.
 * - Grants are listed with their mode: `live` for events this client emitted, `catchup` after
 *   "Reload", which makes a new client on the same storage (the page-reload case).
 * - The stats panel is `events.stats()` plus the player id truncated: the debug view the guide
 *   (docs/guide/game-events.md) describes.
 * - `MemoryStorage` unless `?persist`, so the matrix rows never see each other's outboxes.
 */
import { createEvents, type Events, type EventsTransport } from '@thunderclap-engine/engine/events';
import { MemoryStorage } from '@thunderclap-engine/engine/save';
import type { HarnessEventsApi, HarnessEventsState, HarnessGrant } from './events-state';

type HarnessEvents = { 'harness.run_completed': { level: number } };

const persist = new URLSearchParams(location.search).has('persist');
const storage = persist ? undefined : new MemoryStorage();

const state: HarnessEventsState = {
  ready: false,
  online: true,
  rejectNext: false,
  received: [],
  grants: [],
  stats: null,
  player: '',
  clients: 0,
};

const hub: EventsTransport<HarnessGrant> = async (batch) => {
  if (!state.online) throw new TypeError('Failed to fetch (harness offline)');
  if (state.rejectNext) {
    state.rejectNext = false;
    return {
      results: batch.map((e) => ({
        event_id: e.event_id,
        status: 'rejected' as const,
        reason: 'bad_payload',
      })),
    };
  }
  state.received.push(...batch.map((e) => e.type));
  return {
    results: batch.map((e) => ({ event_id: e.event_id, status: 'accepted' as const })),
    grants: batch.map(() => ({ title: '+10 XP', claimed: false })),
  };
};

let events: Events<HarnessEvents>;
let level = 0;

function connect(): void {
  events = createEvents<HarnessEvents, HarnessGrant>({
    gameId: 'harness',
    transport: hub,
    storage,
    liveDelayMs: 100,
    // A long first backoff, so a spec decides when the retry happens (flush skips the wait).
    backoffBaseMs: 60_000,
    onGrants: (grants, { mode }) => {
      state.grants.push({ mode, titles: grants.map((g) => g.title) });
      render();
    },
    onReject: () => render(),
    onError: () => render(),
  });
  state.clients++;
  state.player = events.identity.playerId.slice(0, 8);
}

// ---- the page ----
const root = document.getElementById('root') as HTMLElement;
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  id: string,
  text = '',
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (id) e.id = id;
  e.textContent = text;
  return e;
};
const controls = document.createElement('div');
controls.className = 'col';
const buttons = document.createElement('div');
buttons.className = 'row';
const emitBtn = el('button', 'emit', 'Emit run_completed');
const onlineBtn = el('button', 'online', 'Go offline');
const rejectBtn = el('button', 'reject', 'Reject next batch');
const flushBtn = el('button', 'flush', 'Flush');
const reloadBtn = el('button', 'reload', 'Reload client');
buttons.append(emitBtn, onlineBtn, rejectBtn, flushBtn, reloadBtn);
const statsPre = el('pre', 'stats');
controls.append(el('h2', '', 'Outbox'), buttons, statsPre);
const side = document.createElement('div');
side.className = 'col';
const grantList = el('ul', 'grants');
const deadList = el('ul', 'dead');
side.append(el('h2', '', 'Grants'), grantList, el('h2', '', 'Dead letters'), deadList);
root.append(controls, side);

function render(): void {
  const s = events.stats();
  state.stats = s;
  onlineBtn.textContent = state.online ? 'Go offline' : 'Go online';
  const last = s.last
    ? s.last.error
      ? `failed (${s.last.error})`
      : `${s.last.mode}: ${s.last.accepted} accepted, ${s.last.duplicate} duplicate, ${s.last.rejected} rejected, ${s.last.grants} grants`
    : 'none';
  statsPre.textContent = [
    `player     ${state.player}…`,
    `hub        ${state.online ? 'online' : 'offline'}`,
    `pending    ${s.pending}${s.sending ? ' (sending)' : ''}`,
    `failures   ${s.failures}${s.retryAt === null ? '' : `, retry at +${Math.max(0, Math.round((s.retryAt - Date.now()) / 1000))} s`}`,
    `last batch ${last}`,
    `dead       ${s.deadLetters}`,
    `received   ${state.received.length}`,
  ].join('\n');
  grantList.replaceChildren(
    ...state.grants.map((g) => {
      const li = el('li', '', `${g.mode}: ${g.titles.join(', ')} (sign in to claim)`);
      li.className = g.mode;
      return li;
    }),
  );
  deadList.replaceChildren(
    ...events
      .deadLetters()
      .map((d) => el('li', '', `${d.event.type} #${d.event.seq}: ${d.reason}`)),
  );
}

const api: HarnessEventsApi = {
  state,
  emit(n) {
    events.emit('harness.run_completed', { level: n });
    render();
  },
  setOnline(online) {
    state.online = online;
    render();
  },
  rejectNext() {
    state.rejectNext = true;
    render();
  },
  async flush() {
    await events.flush();
    render();
  },
  reload() {
    events.dispose();
    connect();
    render();
  },
};
window.__harnessEvents = api;

emitBtn.addEventListener('click', () => api.emit(++level));
onlineBtn.addEventListener('click', () => api.setOnline(!state.online));
rejectBtn.addEventListener('click', () => api.rejectNext());
flushBtn.addEventListener('click', () => void api.flush());
reloadBtn.addEventListener('click', () => api.reload());
// The live window and retries change state between clicks; keep the panel current.
setInterval(render, 250);

connect();
render();
state.ready = true;
