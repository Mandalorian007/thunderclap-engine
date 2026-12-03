/**
 * Engine harness e2e ports, shared by playwright.config.ts and the specs.
 *
 * The offset: `E2E_PORT_OFFSET` if set (used as given, never moved). Otherwise a start offset
 * (0 for the main checkout, a stable hash of the root path for a git worktree, under
 * `.claude/worktrees/` or a linked `git worktree add ../x` checkout), then the first offset from
 * there whose every port is free. A server left running by another checkout (or another
 * service) moves this run along instead of breaking its webServer start or, with
 * `reuseExistingServer`, silently testing someone else's code. The chosen offset is written back
 * to `process.env.E2E_PORT_OFFSET`, so the Playwright workers and webServer commands, which
 * inherit the runner's environment, use exactly the ports the config chose.
 *
 * The base ports end in 2, 4, 6, 7, 8 and 9 and the offsets step by 10, so at any offset they
 * never collide with the game's ports, which end in 3, 5, 0 and 1.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const WORKTREES = '/.claude/worktrees/';
/** Hashed offsets: 10, 20, … 5000 (500 slots; it was 90, and two sibling worktrees met at 850). */
const SLOTS = 500;
/** Base ports at offset 0: the four templates (2, 4, 6, 9), the harness (7) and wrapper (8). */
const BASES = [4172, 4174, 4176, 4177, 4178, 4179] as const;
/**
 * Ports browsers refuse to load (Chromium's and WebKit's restricted-port lists) that a base port
 * can land on in the hashed range. An offset that would use one is skipped.
 */
const UNSAFE = new Set([6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697]);

const slotOffset = (key: string): number =>
  10 + (createHash('sha1').update(key).digest().readUInt16BE(0) % SLOTS) * 10;

/** The checkout's start offset: 0 for the main checkout, a hash of a worktree's root path. */
function startOffset(): number {
  const cwd = process.cwd();
  const i = cwd.indexOf(WORKTREES);
  if (i < 0) return linkedWorktreeOffset(cwd);
  const name = cwd.slice(i + WORKTREES.length).split('/')[0];
  return slotOffset(`${cwd.slice(0, i)}${WORKTREES}${name}`);
}

/**
 * A linked git worktree anywhere else (`git worktree add ../engine-wt-x`, where `.git` is a file)
 * also gets a stable start offset from its root path. The main checkout starts at 0.
 */
function linkedWorktreeOffset(cwd: string): number {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const git = join(dir, '.git');
    if (existsSync(git)) return statSync(git).isFile() ? slotOffset(dir) : 0;
    if (dirname(dir) === dir) return 0;
  }
}

/**
 * The candidate offsets in probe order: the start, then the next slots round the range (the
 * main checkout tries 0 first, then 10, 20, …), skipping any that would use an unsafe port.
 */
function candidates(start: number): number[] {
  const out = start === 0 ? [0] : [];
  const first = start === 0 ? 0 : (start - 10) / 10;
  for (let k = 0; k < SLOTS; k++) out.push(10 + ((first + k) % SLOTS) * 10);
  return out.filter((o) => BASES.every((b) => !UNSAFE.has(b + o)));
}

/**
 * Probe in a child process (the config loads synchronously): for each offset, every port must
 * refuse a connection on 127.0.0.1 and ::1 (nothing serving, whichever address it bound) and
 * accept a bind on 127.0.0.1. Prints the first offset that passes, or the first candidate if none
 * does (the webServer start then reports the clash, as before).
 */
const PROBE = `
const net = require('node:net');
const [bases, offsets] = JSON.parse(process.argv[1]);
const connects = (host, port) => new Promise((done) => {
  const s = net.connect({ host, port });
  const end = (v) => { s.destroy(); done(v); };
  s.setTimeout(300, () => end(false));
  s.once('connect', () => end(true));
  s.once('error', () => end(false));
});
const binds = (port) => new Promise((done) => {
  const srv = net.createServer();
  srv.once('error', () => done(false));
  srv.listen({ host: '127.0.0.1', port, exclusive: true }, () => srv.close(() => done(true)));
});
const free = async (port) =>
  !(await connects('127.0.0.1', port)) && !(await connects('::1', port)) && (await binds(port));
(async () => {
  for (const o of offsets) {
    let ok = true;
    for (const b of bases) if (!(await free(b + o))) { ok = false; break; }
    if (ok) { process.stdout.write(String(o)); return; }
  }
  process.stdout.write(String(offsets[0]));
})();
`;

function offset(): number {
  const env = process.env.E2E_PORT_OFFSET;
  if (env !== undefined && env !== '') return Number(env);
  const offsets = candidates(startOffset());
  let chosen = offsets[0]!;
  try {
    const out = execFileSync(process.execPath, ['-e', PROBE, JSON.stringify([BASES, offsets])], {
      encoding: 'utf8',
      timeout: 20_000,
    });
    const n = Number(out.trim());
    if (out.trim() !== '' && Number.isInteger(n)) chosen = n;
  } catch {
    // The probe could not run: keep the start offset (the old behaviour).
  }
  // Workers and webServer commands inherit this, so they agree with the config on every port.
  process.env.E2E_PORT_OFFSET = String(chosen);
  return chosen;
}

export const PORT_OFFSET = offset();
/** Vite dev server for harness/ (the top-level page). */
export const HARNESS_PORT = 4177 + PORT_OFFSET;
/** The itch-style wrapper page, which embeds the harness from a different site. */
export const WRAPPER_PORT = 4178 + PORT_OFFSET;

/**
 * One Vite dev server per template (`templates/<name>`, e2e/templates.spec.ts), on ports that end
 * in 2, 4, 6 and 9: clear of the harness (7, 8) and the game (3, 5, 0, 1) at every offset.
 */
export const TEMPLATE_PORTS = {
  puzzle: 4172 + PORT_OFFSET,
  'first-person': 4174 + PORT_OFFSET,
  'third-person': 4176 + PORT_OFFSET,
  platformer: 4179 + PORT_OFFSET,
} as const;
export type TemplateName = keyof typeof TEMPLATE_PORTS;
export const templateUrl = (name: TemplateName): string =>
  `http://127.0.0.1:${TEMPLATE_PORTS[name]}/`;

/** The harness is served from 127.0.0.1 and the wrapper from localhost: two sites, like itch. */
export const HARNESS_URL = `http://127.0.0.1:${HARNESS_PORT}/`;
export const WRAPPER_URL = `http://localhost:${WRAPPER_PORT}/`;
