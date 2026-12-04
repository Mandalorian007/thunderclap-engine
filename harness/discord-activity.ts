/**
 * The fake Discord client for the Discord Activity harness: it frames
 * discord-activity-frame.html with the launch query and speaks the Embedded App SDK's
 * postMessage protocol to it (opcodes 0 handshake, 1 frame, 2 close). It answers the handshake
 * with READY and each command with what Discord would, and dispatches layout changes. The real
 * SDK accepts a same-origin parent (its allowed origins include its own), so nothing is mocked
 * inside the frame. Publishes `window.__harnessDiscord` (discord-activity-state.ts).
 */
import type { HarnessDiscordApi, HarnessDiscordState } from './discord-activity-state';

const HANDSHAKE = 0;
const FRAME = 1;
const CLOSE = 2;

const frame = document.getElementById('activity') as HTMLIFrameElement;
const stage = document.getElementById('stage') as HTMLElement;
const log = document.getElementById('log') as HTMLElement;

const state: HarnessDiscordState = {
  handshake: null,
  commands: [],
  closes: [],
  declineAuthorize: false,
};

const line = (text: string) => {
  log.textContent = `${text}\n${log.textContent ?? ''}`;
};

const send = (payload: Record<string, unknown>) =>
  frame.contentWindow?.postMessage([FRAME, payload], location.origin);

const dispatch = (evt: string, data: Record<string, unknown>) =>
  send({ cmd: 'DISPATCH', evt, nonce: null, data });

/** Discord's answer to one command: its data, or an error. */
function answer(cmd: string, args: Record<string, unknown> | undefined, evt?: string) {
  switch (cmd) {
    case 'SUBSCRIBE':
    case 'UNSUBSCRIBE':
      return { data: { evt: evt ?? '' } };
    case 'AUTHORIZE':
      if (state.declineAuthorize) {
        state.declineAuthorize = false;
        return { error: { code: 5000, message: 'User cancelled' } };
      }
      return { data: { code: `code-for-${String(args?.client_id)}` } };
    case 'OPEN_EXTERNAL_LINK':
      return { data: { opened: true } };
    case 'ENCOURAGE_HW_ACCELERATION':
      return { data: { enabled: true } };
    default:
      return { data: null };
  }
}

window.addEventListener('message', (e: MessageEvent) => {
  if (e.source !== frame.contentWindow || !Array.isArray(e.data)) return;
  const [op, body] = e.data as [number, Record<string, unknown>];
  if (op === HANDSHAKE) {
    state.handshake = body as unknown as HarnessDiscordState['handshake'];
    line(`handshake from client ${String(body.client_id)}`);
    dispatch('READY', {
      v: 1,
      config: { api_endpoint: '//discord.com/api', environment: 'production' },
    });
    return;
  }
  if (op === CLOSE) {
    state.closes.push({ code: body.code as number, message: body.message as string | undefined });
    line(`close ${String(body.code)}`);
    return;
  }
  if (op !== FRAME) return;
  const cmd = String(body.cmd);
  const args = body.args as Record<string, unknown> | undefined;
  const evt = body.evt as string | undefined;
  if (cmd !== 'CAPTURE_LOG') {
    state.commands.push({ cmd, args: args ?? null, ...(evt ? { evt } : {}) });
    line(`${cmd}${evt ? ` ${evt}` : ''} ${args ? JSON.stringify(args) : ''}`);
  }
  const a = answer(cmd, args, evt);
  if ('error' in a) send({ cmd, evt: 'ERROR', nonce: body.nonce, data: a.error });
  else send({ cmd, evt: null, nonce: body.nonce, data: a.data });
});

const api: HarnessDiscordApi = {
  state,
  layout(mode) {
    stage.classList.toggle('pip', mode === 1);
    dispatch('ACTIVITY_LAYOUT_MODE_UPDATE', { layout_mode: mode });
    line(`layout ${mode}`);
  },
  declineNext() {
    state.declineAuthorize = true;
  },
};
window.__harnessDiscord = api;

document.getElementById('focused')?.addEventListener('click', () => api.layout(0));
document.getElementById('pip')?.addEventListener('click', () => api.layout(1));
document.getElementById('decline')?.addEventListener('click', () => api.declineNext());
