/**
 * The player's device identity: a `playerId` (UUIDv7) and a secret `playerKey` (32 random bytes,
 * base64url), made on first use and kept in storage beside each other. The key never goes into
 * an event; a backend that ties grants to the id asks for it (trust on first use).
 */
import { defaultHost } from '../host/default';
import type { Host } from '../host/types';
import type { StorageLike } from '../save/storage';
import { base64url, cryptoRandom, type RandomBytes, uuidv7 } from './ids';

export interface PlayerIdentity {
  /** UUIDv7, stable for this device and storage. */
  readonly playerId: string;
  /** 32 random bytes, base64url. A secret: never put it in an event. */
  readonly playerKey: string;
}

export interface PlayerIdentityOptions {
  /** Where the identity is kept. Default: `(host ?? defaultHost()).storage.open()`. */
  storage?: StorageLike | null;
  /** Used when `storage` is not given. */
  host?: Pick<Host, 'storage'>;
  /** Key prefix. Default `thunderclap`; the identity lives at `<namespace>:player`. */
  namespace?: string;
  /** Wall clock, ms (the id's timestamp). Default `Date.now`. */
  clock?: () => number;
  /** Byte source. Default `crypto.getRandomValues`. */
  random?: RandomBytes;
}

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

/** The storage key holding the identity. */
export const playerKeyName = (namespace = 'thunderclap'): string => `${namespace}:player`;

/** Resolves the storage a caller asked for: `storage` if given, else the host's, else null. */
export function resolveStorage(opts: {
  storage?: StorageLike | null;
  host?: Pick<Host, 'storage'>;
}): StorageLike | null {
  if (opts.storage !== undefined) return opts.storage;
  return (opts.host ?? defaultHost()).storage.open();
}

/**
 * Reads the identity, or makes and stores one. Never throws for storage trouble: with no
 * working storage the identity lives only as long as the page (a fresh one next load).
 */
export function loadPlayerIdentity(opts: PlayerIdentityOptions = {}): PlayerIdentity {
  const storage = resolveStorage(opts);
  const key = playerKeyName(opts.namespace);
  try {
    const raw = storage?.getItem(key);
    if (raw) {
      const v = JSON.parse(raw) as { id?: unknown; key?: unknown };
      if (typeof v.id === 'string' && ID_RE.test(v.id) && typeof v.key === 'string') {
        if (KEY_RE.test(v.key)) return { playerId: v.id, playerKey: v.key };
      }
    }
  } catch {
    /* unreadable or corrupt: make a new one */
  }
  const random = opts.random ?? cryptoRandom;
  const bytes = new Uint8Array(32);
  random(bytes);
  const identity = {
    playerId: uuidv7((opts.clock ?? Date.now)(), random),
    playerKey: base64url(bytes),
  };
  try {
    storage?.setItem(key, JSON.stringify({ id: identity.playerId, key: identity.playerKey }));
  } catch {
    /* quota or blocked: this page keeps it in memory */
  }
  return identity;
}
