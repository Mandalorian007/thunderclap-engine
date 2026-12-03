/**
 * Engine harness e2e ports, shared by playwright.config.ts and the specs.
 *
 * Uses the same per-checkout offset as the game's tests/e2e/ports.ts: `E2E_PORT_OFFSET` if set,
 * else a stable offset for git worktrees under `.claude/worktrees/`, else 0. That way parallel
 * worktrees never test each other's servers. The base ports end in 7 and 8 and the offsets step
 * by 10, so in any checkout they never collide with the game's ports, which end in 3, 5, 0 and 1.
 */
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const WORKTREES = '/.claude/worktrees/';

function offset(): number {
  const env = process.env.E2E_PORT_OFFSET;
  if (env !== undefined && env !== '') return Number(env);
  const cwd = process.cwd();
  const i = cwd.indexOf(WORKTREES);
  if (i < 0) return linkedWorktreeOffset(cwd);
  // Hash the worktree root (the repo root of a checkout), so the offset matches the game's.
  const name = cwd.slice(i + WORKTREES.length).split('/')[0];
  const n = createHash('sha1')
    .update(`${cwd.slice(0, i)}${WORKTREES}${name}`)
    .digest()
    .readUInt16BE(0);
  return 10 + (n % 90) * 10;
}

/**
 * A linked git worktree anywhere else (`git worktree add ../engine-wt-x`, where `.git` is a file)
 * also gets a stable offset from its root path. Without this, sibling worktrees all used offset 0
 * and, with `reuseExistingServer` on locally, one checkout's e2e silently ran against another
 * checkout's Vite server. The main checkout keeps offset 0.
 */
function linkedWorktreeOffset(cwd: string): number {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const git = join(dir, '.git');
    if (existsSync(git)) {
      if (!statSync(git).isFile()) return 0;
      const n = createHash('sha1').update(dir).digest().readUInt16BE(0);
      return 10 + (n % 90) * 10;
    }
    if (dirname(dir) === dir) return 0;
  }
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
