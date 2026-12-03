/**
 * Discord Activities Phase 0 probe (docs/design/discord-activities.md, "Phase 0 probe";
 * runbook: docs/design/discord-probe-runbook.md). A throwaway page: it ships in no package.
 *
 * On whichever Discord client loads it, it reports WebGPU (API, adapter, device, a tiny render
 * read back from the GPU, and the engine's own `initGpu` result), `localStorage` (round trip, and
 * whether a timestamp from an earlier session survived), the user agent and frame facts, and the
 * Embedded App SDK (`ready()`, the platform it reports, and whether `authorize` returns a code).
 * The code is never shown, stored or sent anywhere: only its arrival and length are reported.
 *
 * The client id comes from `VITE_DISCORD_CLIENT_ID` at build time if set, else from the frame's
 * own hostname (`<client_id>.discordsays.com`), else from `?client_id=`.
 */
import { DiscordSDK } from '@discord/embedded-app-sdk';
import { initGpu } from '@thunderclap-engine/engine/platform';

type Status = 'pass' | 'fail' | 'warn' | 'info' | 'wait';
interface Check {
  section: string;
  label: string;
  status: Status;
  value: string;
}

const STORE_KEY = 'thunderclap-discord-probe:v1';
const SDK_READY_TIMEOUT_MS = 10_000;
const AUTHORIZE_TIMEOUT_MS = 60_000;
const GPU_STEP_TIMEOUT_MS = 10_000;

const resultsEl = document.getElementById('results') as HTMLElement;
const verdictEl = document.getElementById('verdict') as HTMLElement;
const textEl = document.getElementById('results-text') as HTMLTextAreaElement;
const copyStatusEl = document.getElementById('copy-status') as HTMLElement;
const canvas = document.getElementById('gpu-canvas') as HTMLCanvasElement;

let checks: Check[] = [];
let startedAt = new Date();
let finished = false;

function set(section: string, label: string, status: Status, value: string): void {
  const i = checks.findIndex((c) => c.section === section && c.label === label);
  const check = { section, label, status, value };
  if (i === -1) checks.push(check);
  else checks[i] = check;
  render();
}

function status(section: string, label: string): Status | undefined {
  return checks.find((c) => c.section === section && c.label === label)?.status;
}

function errText(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  if (e && typeof e === 'object') {
    try {
      return JSON.stringify(e);
    } catch {
      // fall through
    }
  }
  return String(e);
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Rendering the results

function verdict(): { cls: 'pass' | 'fail' | ''; text: string } {
  if (!finished) return { cls: '', text: 'Running checks…' };
  const gpu = status('WebGPU', 'Tiny render') === 'pass';
  const storage = status('Storage', 'localStorage write + read') === 'pass';
  const sdk = status('Discord SDK', 'ready()') === 'pass';
  const missing = [!gpu && 'WebGPU', !storage && 'storage', !sdk && 'Discord SDK'].filter(Boolean);
  if (missing.length === 0) return { cls: 'pass', text: 'PASS: WebGPU, storage and SDK all work' };
  return { cls: 'fail', text: `FAIL: ${missing.join(', ')}` };
}

const SECTION_ORDER = ['WebGPU', 'Storage', 'Discord SDK', 'Environment'];

/** The checks grouped by section (fixed order), keeping arrival order within a section. */
function ordered(): Check[] {
  const rank = (c: Check) => SECTION_ORDER.indexOf(c.section);
  return checks
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .map((x) => x.c);
}

function asText(): string {
  const v = verdict();
  const lines = [
    'ThunderClap Discord probe results',
    `Run at: ${startedAt.toISOString()}`,
    `Verdict: ${v.text}`,
  ];
  let section = '';
  for (const c of ordered()) {
    if (c.section !== section) {
      section = c.section;
      lines.push('', `## ${section}`);
    }
    lines.push(`[${c.status.toUpperCase()}] ${c.label}: ${c.value}`);
  }
  return lines.join('\n');
}

function render(): void {
  const v = verdict();
  verdictEl.className = v.cls;
  verdictEl.textContent = v.text;
  resultsEl.replaceChildren();
  const sections = new Map<string, HTMLElement>();
  for (const c of ordered()) {
    let sec = sections.get(c.section);
    if (!sec) {
      sec = document.createElement('section');
      const h = document.createElement('h2');
      h.textContent = c.section;
      sec.append(h);
      sections.set(c.section, sec);
      resultsEl.append(sec);
    }
    const row = document.createElement('div');
    row.className = 'row';
    const badge = document.createElement('span');
    badge.className = `badge ${c.status}`;
    badge.textContent = c.status === 'wait' ? '…' : c.status.toUpperCase();
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = c.label;
    const value = document.createElement('span');
    value.className = 'value';
    value.textContent = c.value;
    row.append(badge, label, value);
    sec.append(row);
  }
  textEl.value = asText();
}

// ---------------------------------------------------------------------------------------------
// Environment

function environment(): void {
  const S = 'Environment';
  set(S, 'User agent', 'info', navigator.userAgent);
  const q = new URLSearchParams(location.search);
  set(S, 'Origin', 'info', location.origin);
  set(S, 'In an iframe', 'info', String(window.self !== window.top));
  set(S, 'Query platform', 'info', q.get('platform') ?? '(none)');
  set(S, 'Query mobile_app_version', 'info', q.get('mobile_app_version') ?? '(none)');
  set(S, 'Query frame_id present', 'info', String(q.has('frame_id')));
  set(
    S,
    'Viewport',
    'info',
    `${innerWidth}x${innerHeight} CSS px, devicePixelRatio ${devicePixelRatio}`,
  );
  set(S, 'Secure context', isSecureContext ? 'pass' : 'warn', String(isSecureContext));
  const doc = document as Document & {
    permissionsPolicy?: { allowsFeature(f: string): boolean };
    featurePolicy?: { allowsFeature(f: string): boolean };
  };
  const policy = doc.permissionsPolicy ?? doc.featurePolicy;
  if (!policy) set(S, 'Permissions policy allows webgpu', 'info', 'API not exposed');
  else {
    try {
      // Informational only: some browsers report false for a feature they do not list in the
      // policy registry even when WebGPU works, so the WebGPU section is the real answer.
      const ok = policy.allowsFeature('webgpu');
      set(S, 'Permissions policy allows webgpu', 'info', String(ok));
    } catch (e) {
      set(S, 'Permissions policy allows webgpu', 'info', errText(e));
    }
  }
  set(
    S,
    'Clipboard API present',
    'info',
    String(typeof navigator.clipboard?.writeText === 'function'),
  );
}

// ---------------------------------------------------------------------------------------------
// WebGPU

const SHADER = /* wgsl */ `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(0.0, 0.8), vec2f(-0.8, -0.8), vec2f(0.8, -0.8));
  return vec4f(p[i], 0.0, 1.0);
}
@fragment fn fs() -> @location(0) vec4f { return vec4f(1.0, 0.55, 0.0, 1.0); }
`;
const CLEAR: GPUColor = { r: 0.1, g: 0.2, b: 0.6, a: 1 };

function drawTriangle(
  device: GPUDevice,
  module: GPUShaderModule,
  format: GPUTextureFormat,
  view: GPUTextureView,
  encoder: GPUCommandEncoder,
): void {
  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint: 'fs', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
  });
  const pass = encoder.beginRenderPass({
    colorAttachments: [{ view, clearValue: CLEAR, loadOp: 'clear', storeOp: 'store' }],
  });
  pass.setPipeline(pipeline);
  pass.draw(3);
  pass.end();
}

async function webgpu(): Promise<void> {
  const S = 'WebGPU';
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  set(S, 'navigator.gpu', gpu ? 'pass' : 'fail', gpu ? 'present' : 'missing');
  if (!gpu) {
    set(S, 'Tiny render', 'fail', 'skipped: no navigator.gpu');
    return;
  }
  try {
    set(S, 'Preferred canvas format', 'info', gpu.getPreferredCanvasFormat());
  } catch (e) {
    set(S, 'Preferred canvas format', 'warn', errText(e));
  }

  let adapter: GPUAdapter | null = null;
  try {
    adapter = await withTimeout(
      gpu.requestAdapter({ powerPreference: 'high-performance' }),
      GPU_STEP_TIMEOUT_MS,
      'requestAdapter',
    );
  } catch (e) {
    set(S, 'requestAdapter()', 'fail', errText(e));
  }
  if (!adapter) {
    if (!status(S, 'requestAdapter()')) set(S, 'requestAdapter()', 'fail', 'returned null');
    set(S, 'Tiny render', 'fail', 'skipped: no adapter');
    return;
  }
  set(S, 'requestAdapter()', 'pass', 'adapter returned');
  const info = (adapter as GPUAdapter & { info?: GPUAdapterInfo }).info;
  set(
    S,
    'Adapter info',
    'info',
    info
      ? `vendor=${info.vendor || '?'} architecture=${info.architecture || '?'} device=${info.device || '?'} description=${info.description || '?'}`
      : 'adapter.info not exposed',
  );
  const fallback = (adapter as GPUAdapter & { isFallbackAdapter?: boolean }).isFallbackAdapter;
  if (fallback !== undefined) {
    set(S, 'Fallback (software) adapter', fallback ? 'warn' : 'info', String(fallback));
  }
  set(S, 'Adapter features', 'info', [...adapter.features].sort().join(', ') || '(none)');

  let device: GPUDevice;
  try {
    device = await withTimeout(adapter.requestDevice(), GPU_STEP_TIMEOUT_MS, 'requestDevice');
    set(S, 'requestDevice()', 'pass', 'device created');
  } catch (e) {
    set(S, 'requestDevice()', 'fail', errText(e));
    set(S, 'Tiny render', 'fail', 'skipped: no device');
    return;
  }

  try {
    device.pushErrorScope('validation');
    const module = device.createShaderModule({ code: SHADER });
    const encoder = device.createCommandEncoder();

    // Visible: the canvas on screen.
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('canvas.getContext("webgpu") returned null');
    const format = gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: 'opaque' });
    drawTriangle(device, module, format, ctx.getCurrentTexture().createView(), encoder);

    // Proof: the same draw into an 8x8 texture, read back from the GPU.
    const size = 8;
    const tex = device.createTexture({
      size: [size, size],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    drawTriangle(device, module, 'rgba8unorm', tex.createView(), encoder);
    const bytesPerRow = 256;
    const buf = device.createBuffer({
      size: bytesPerRow * size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    encoder.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow }, [size, size]);
    device.queue.submit([encoder.finish()]);
    const err = await device.popErrorScope();
    if (err) throw new Error(`validation: ${err.message}`);
    await withTimeout(buf.mapAsync(GPUMapMode.READ), GPU_STEP_TIMEOUT_MS, 'mapAsync');
    const px = new Uint8Array(buf.getMappedRange());
    const at = (x: number, y: number) =>
      Array.from(px.slice(y * bytesPerRow + x * 4, y * bytesPerRow + x * 4 + 4));
    const centre = at(4, 4);
    const corner = at(0, 0);
    buf.unmap();
    const orange = centre[0]! > 200 && centre[1]! > 100 && centre[1]! < 180 && centre[2]! < 40;
    const blue = corner[2]! > 120 && corner[0]! < 60;
    set(
      S,
      'Tiny render',
      orange && blue ? 'pass' : 'fail',
      `read back centre rgba(${centre.join(',')}) corner rgba(${corner.join(',')})${orange && blue ? '' : ' (expected orange centre on blue)'}`,
    );
    tex.destroy();
    buf.destroy();
  } catch (e) {
    set(S, 'Tiny render', 'fail', errText(e));
  }

  // The engine's own device path, on an off-screen canvas, with its own device.
  try {
    const off = document.createElement('canvas');
    off.width = 4;
    off.height = 4;
    const r = await withTimeout(initGpu(off), GPU_STEP_TIMEOUT_MS * 2, 'initGpu');
    if (r.ok) {
      set(
        S,
        'Engine initGpu()',
        'pass',
        `ok, format ${r.gpu.format}, timestamps ${r.gpu.timestamps}`,
      );
      r.gpu.device.destroy();
    } else {
      set(S, 'Engine initGpu()', 'fail', `${r.reason}${r.detail ? `: ${r.detail}` : ''}`);
    }
  } catch (e) {
    set(S, 'Engine initGpu()', 'fail', errText(e));
  }
}

// ---------------------------------------------------------------------------------------------
// Storage

interface Stored {
  firstSeen: string;
  lastSeen: string;
  sessions: number;
}

function ago(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return 'unknown';
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'less than a minute ago';
  if (m < 120) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

function storage(): void {
  const S = 'Storage';
  let ls: Storage;
  try {
    ls = window.localStorage;
    if (!ls) throw new Error('window.localStorage is null');
  } catch (e) {
    set(S, 'localStorage available', 'fail', errText(e));
    set(S, 'localStorage write + read', 'fail', 'skipped');
    return;
  }
  set(S, 'localStorage available', 'pass', 'yes');

  let prev: Stored | null = null;
  try {
    const raw = ls.getItem(STORE_KEY);
    prev = raw ? (JSON.parse(raw) as Stored) : null;
  } catch (e) {
    set(S, 'Earlier session data', 'warn', `could not read: ${errText(e)}`);
  }
  if (prev) {
    set(
      S,
      'Earlier session data',
      'pass',
      `found: last run ${prev.lastSeen} (${ago(prev.lastSeen)}), first run ${prev.firstSeen} (${ago(prev.firstSeen)}), run #${prev.sessions + 1}`,
    );
  } else if (!status(S, 'Earlier session data')) {
    set(
      S,
      'Earlier session data',
      'info',
      'none (expected on the first run; on a later run this means storage was wiped)',
    );
  }

  const now = new Date().toISOString();
  const next: Stored = {
    firstSeen: prev?.firstSeen ?? now,
    lastSeen: now,
    sessions: (prev?.sessions ?? 0) + 1,
  };
  try {
    const text = JSON.stringify(next);
    ls.setItem(STORE_KEY, text);
    const back = ls.getItem(STORE_KEY);
    set(
      S,
      'localStorage write + read',
      back === text ? 'pass' : 'fail',
      back === text ? `wrote and read back timestamp ${now}` : `read back ${String(back)}`,
    );
  } catch (e) {
    set(S, 'localStorage write + read', 'fail', errText(e));
  }

  try {
    sessionStorage.setItem(STORE_KEY, now);
    const ok = sessionStorage.getItem(STORE_KEY) === now;
    set(S, 'sessionStorage write + read', ok ? 'pass' : 'fail', String(ok));
  } catch (e) {
    set(S, 'sessionStorage write + read', 'fail', errText(e));
  }

  const sm = navigator.storage;
  if (sm?.persisted) {
    sm.persisted().then(
      (p) => set(S, 'navigator.storage.persisted()', 'info', String(p)),
      (e) => set(S, 'navigator.storage.persisted()', 'info', errText(e)),
    );
  } else {
    set(S, 'navigator.storage.persisted()', 'info', 'API not exposed');
  }
}

// ---------------------------------------------------------------------------------------------
// Discord SDK

function clientId(): string | null {
  const baked = import.meta.env.VITE_DISCORD_CLIENT_ID as string | undefined;
  if (baked?.trim()) return baked.trim();
  const host = /^(\d{5,})\.discordsays\.com$/.exec(location.hostname);
  if (host) return host[1]!;
  return new URLSearchParams(location.search).get('client_id');
}

let sdkCache: DiscordSDK | undefined;
let readyCache: Promise<void> | undefined;

async function discord(): Promise<void> {
  const S = 'Discord SDK';
  const id = clientId();
  set(
    S,
    'Client id',
    id ? 'info' : 'fail',
    id ?? 'unknown (not on <id>.discordsays.com and none baked in)',
  );
  if (!id) {
    set(S, 'ready()', 'fail', 'skipped: no client id');
    return;
  }

  let sdk: DiscordSDK;
  try {
    // One SDK per page: "Run again" reuses it rather than opening a second handshake.
    sdkCache ??= new DiscordSDK(id);
    sdk = sdkCache;
  } catch (e) {
    set(S, 'ready()', 'fail', `SDK constructor threw (not inside Discord?): ${errText(e)}`);
    return;
  }

  set(S, 'ready()', 'wait', 'waiting…');
  try {
    readyCache ??= sdk.ready();
    await withTimeout(readyCache, SDK_READY_TIMEOUT_MS, 'sdk.ready()');
    set(S, 'ready()', 'pass', 'resolved');
  } catch (e) {
    set(S, 'ready()', 'fail', errText(e));
    return;
  }

  set(S, 'SDK platform', 'info', String(sdk.platform));
  set(S, 'SDK version', 'info', sdk.sdkVersion);
  set(S, 'Mobile app version', 'info', sdk.mobileAppVersion ?? '(none)');
  set(S, 'In a guild channel', 'info', String(sdk.guildId !== null));
  set(S, 'Instance id present', 'info', String(Boolean(sdk.instanceId)));

  set(S, 'authorize()', 'wait', 'waiting (Discord may ask you to approve)…');
  try {
    const { code } = await withTimeout(
      sdk.commands.authorize({
        client_id: id,
        response_type: 'code',
        state: '',
        prompt: 'none',
        scope: ['identify'],
      }),
      AUTHORIZE_TIMEOUT_MS,
      'authorize',
    );
    // The code is never shown, stored or sent: the probe does no token exchange.
    set(
      S,
      'authorize()',
      code ? 'pass' : 'fail',
      code ? `a code arrived (${code.length} chars; not exchanged)` : 'no code in the response',
    );
  } catch (e) {
    set(S, 'authorize()', 'fail', errText(e));
  }
}

// ---------------------------------------------------------------------------------------------

async function copyResults(): Promise<void> {
  const text = asText();
  try {
    await navigator.clipboard.writeText(text);
    copyStatusEl.textContent = 'Copied. Paste it back to the PM.';
    return;
  } catch (e) {
    copyStatusEl.textContent = `Clipboard API failed (${errText(e)}); trying the fallback…`;
  }
  textEl.focus();
  textEl.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  copyStatusEl.textContent = ok
    ? 'Copied (fallback). Paste it back to the PM.'
    : 'Copy was blocked. The text box below is selected: copy it by hand, or take a screenshot.';
}

async function run(): Promise<void> {
  checks = [];
  finished = false;
  startedAt = new Date();
  render();
  environment();
  storage();
  await Promise.all([webgpu(), discord()]);
  finished = true;
  render();
}

document.getElementById('copy')?.addEventListener('click', () => void copyResults());
document.getElementById('rerun')?.addEventListener('click', () => {
  copyStatusEl.textContent = '';
  void run();
});
void run();
