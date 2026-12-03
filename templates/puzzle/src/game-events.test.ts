import type { EventsTransport, GameEvent } from '@thunderclap-engine/engine/events';
import { MemoryStorage } from '@thunderclap-engine/engine/save';
import { createFakeHost } from '@thunderclap-engine/engine/testing';
import { describe, expect, it } from 'vitest';
import { connectEvents, createGameEvents, GAME_ID, grantMessage, HUB_URL } from './game-events';

/** A grant as a hub might send it (the template reads only `title` and `claimed`). */
interface FakeGrant {
  title: string;
  claimed: boolean;
}

/** An in-memory hub: accepts every event and grants one reward per cleared board. */
function fakeHub() {
  const received: GameEvent[] = [];
  const transport: EventsTransport<FakeGrant> = async (batch) => {
    received.push(...batch);
    return {
      results: batch.map((e) => ({ event_id: e.event_id, status: 'accepted' as const })),
      grants: batch.map(() => ({ title: '+10 XP', claimed: false })),
    };
  };
  return { received, transport };
}

describe('game events', () => {
  it('is off by default: no hub, no client', () => {
    expect(HUB_URL).toBeNull();
    expect(connectEvents(createFakeHost(), () => {})).toBeNull();
  });

  it('sends facts named <game_id>.<event> with their schema version, and hands back grants', async () => {
    const hub = fakeHub();
    const toasts: string[] = [];
    const events = createGameEvents<FakeGrant>({
      transport: hub.transport,
      storage: new MemoryStorage(),
      paused: true,
      onGrants: (grants, mode) => {
        const text = grantMessage(grants, mode);
        if (text) toasts.push(text);
      },
    });
    events.emit('pairs.board_cleared', { size: '4x4', moves: 12, ms: 41_000 });
    await events.flush();
    expect(hub.received).toHaveLength(1);
    expect(hub.received[0]).toMatchObject({
      game_id: GAME_ID,
      type: 'pairs.board_cleared',
      schema_version: 1,
      payload: { size: '4x4', moves: 12, ms: 41_000 },
    });
    expect(events.pending).toBe(0);
    expect(toasts).toEqual(['+10 XP (sign in to claim)']);
    events.dispose();
  });

  it('keeps events while the hub is unreachable and sends them later', async () => {
    const hub = fakeHub();
    let online = false;
    const storage = new MemoryStorage();
    const events = createGameEvents<FakeGrant>({
      transport: (batch) =>
        online ? hub.transport(batch) : Promise.reject(new TypeError('offline')),
      storage,
      paused: true,
    });
    events.emit('pairs.board_cleared', { size: '4x4', moves: 9, ms: 30_000 });
    await events.flush();
    expect(events.pending).toBe(1);
    online = true;
    await events.flush();
    expect(events.pending).toBe(0);
    expect(hub.received).toHaveLength(1);
    events.dispose();
  });
});

describe('grantMessage', () => {
  it('names live grants and summarizes a catch-up', () => {
    expect(grantMessage([], 'live')).toBeNull();
    expect(grantMessage([{ title: 'Cloak', claimed: true }], 'live')).toBe('Cloak');
    const two = [
      { title: '+10 XP', claimed: true },
      { title: 'Cloak', claimed: true },
    ];
    expect(grantMessage(two, 'live')).toBe('+10 XP, Cloak');
    expect(grantMessage(two, 'catchup')).toBe('2 rewards earned');
    expect(grantMessage([{ title: 'Cloak', claimed: false }], 'catchup')).toBe(
      'Cloak (sign in to claim)',
    );
  });
});
