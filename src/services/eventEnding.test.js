import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';

let S;
let E;
beforeAll(async () => {
  const memory = await import('../database/memoryDb.js');
  memory.initializeMemorySchemas();
  E = await import('../database/eventsDb.js');
  S = await import('./eventSyncService.js');
});

const HOUR = 3600000;
const DAY = 24 * HOUR;
const start = Date.parse('2026-12-26T14:00:00Z');

describe('when the clock ends an event', () => {
  it('ends a normal event at its end, or two hours after the start', () => {
    expect(S.automaticEndMs({ start_time: start, end_time: start + 3 * HOUR })).toBe(start + 3 * HOUR);
    expect(S.automaticEndMs({ start_time: start })).toBe(start + 2 * HOUR);
    expect(S.automaticEndMs({})).toBe(0);
  });

  it('never ends a tournament while it is being played', () => {
    const ev = { event_type: 'tournament', start_time: start };
    expect(S.automaticEndMs(ev, [])).toBe(start + 2 * HOUR + DAY);
    const lastRound = start + 6 * HOUR;
    expect(S.automaticEndMs(ev, [{ created_at: start }, { created_at: lastRound }])).toBe(lastRound + 7 * DAY);
  });

  it('gives a giveaway a week to be drawn', () => {
    expect(S.automaticEndMs({ event_type: 'giveaway', start_time: start })).toBe(start + 2 * HOUR + 7 * DAY);
  });
});

describe('drawing a giveaway', () => {
  const make = (extra = {}) => {
    const id = randomUUID();
    E.createEvent({ id, guild_id: 'g', title: 'Prize', timestamp: start, start_time: start, leader_id: 'boss', status: 'published', event_type: 'giveaway', winner_count: 1, reward: 'x', ...extra });
    E.registerParticipantTx(id, 'a', { username: 'a' });
    return id;
  };

  it('works once, also after the clock had ended it', async () => {
    const id = make();
    E.updateEvent(id, { status: 'completed' });
    const first = await S.drawGiveawayWinners(null, id);
    expect(first).toMatchObject({ success: true, winners: [{ user_id: 'a' }] });
    const again = await S.drawGiveawayWinners(null, id);
    expect(again.success).toBe(false);
    expect(again.error).toContain('already drawn');
  });

  it('keeps the draw button when entries are closed', async () => {
    const id = make();
    E.updateEvent(id, { reg_close_time: Date.now() - HOUR });
    const [first] = await S.buildEventComponents(id, null);
    const [enter, , draw] = first.components.map((c) => c.data);
    expect(enter.disabled).toBe(true);
    expect(draw.disabled).toBe(false);
  });
});
