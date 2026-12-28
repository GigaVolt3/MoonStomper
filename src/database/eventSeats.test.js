import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';

let db;
let E;
let roles;

beforeAll(async () => {
  const memory = await import('./memoryDb.js');
  memory.initializeMemorySchemas();
  db = memory.db;
  E = await import('./eventsDb.js');
  roles = await import('./eventRolesDb.js');
});

function makeEvent(extra = {}) {
  const id = randomUUID();
  const start = Date.now() + 86400000;
  E.createEvent({ id, guild_id: 'g', title: 'Raid', timestamp: start, start_time: start, leader_id: 'boss', status: 'published', max_participants: 2, allow_waitlist: 1, ...extra });
  return id;
}
const join = (id, user, opts = {}) => E.registerParticipantTx(id, user, { username: user, ...opts });
const row = (id, user) => E.getParticipants(id).find((p) => p.user_id === user);

describe('places in an event', () => {
  it('gives new places to the waitlist, oldest first and never too many', () => {
    const id = makeEvent();
    for (const u of ['a', 'b', 'c', 'd', 'e']) join(id, u);
    expect(row(id, 'c').status).toBe('waitlist');
    expect(E.fillFromWaitlist(id)).toEqual([]);
    E.updateEvent(id, { max_participants: 4 });
    expect(E.fillFromWaitlist(id).map((p) => p.user_id)).toEqual(['c', 'd']);
    expect(row(id, 'e').status).toBe('waitlist');
    E.updateEvent(id, { max_participants: 0 });
    expect(E.fillFromWaitlist(id).map((p) => p.user_id)).toEqual(['e']);
  });

  it('keeps the waitlist waiting while the event is paused', () => {
    const id = makeEvent();
    for (const u of ['a', 'b', 'c']) join(id, u);
    E.updateEvent(id, { max_participants: 3, status: 'paused' });
    expect(E.fillFromWaitlist(id)).toEqual([]);
    E.updateEvent(id, { status: 'published' });
    expect(E.fillFromWaitlist(id)).toHaveLength(1);
  });

  it('does not let a leader approve more players than fit', () => {
    const id = makeEvent({ require_approval: 1 });
    for (const u of ['a', 'b', 'c']) join(id, u);
    for (const u of ['a', 'b']) {
      expect(E.approvalBlockedReason(id, u)).toBe(null);
      E.updateParticipantApproval(id, u, 'approved');
    }
    expect(E.approvalBlockedReason(id, 'c')).toContain('full (2 of 2)');
    // Someone already approved can be saved again, e.g. to check them in.
    expect(E.approvalBlockedReason(id, 'a')).toBe(null);
    E.updateEvent(id, { max_participants: 3 });
    expect(E.approvalBlockedReason(id, 'c')).toBe(null);
  });

  it('respects the places of a role and frees them when someone changes role', () => {
    const id = makeEvent({ max_participants: 0 });
    roles.saveEventRolesBatch(id, [{ name: 'Tank', max_slots: 1 }, { name: 'DPS', max_slots: 5 }]);
    join(id, 'a', { role_selected: 'Tank' });
    join(id, 'b', { role_selected: 'Tank' });
    expect(row(id, 'b').status).toBe('waitlist');
    const res = join(id, 'a', { role_selected: 'DPS' });
    expect(res.promoted?.user_id).toBe('b');
    expect(row(id, 'b').status).toBe('accepted');
  });
});

describe('leaving a tournament', () => {
  const startBracket = (id) => db.prepare(`
    INSERT INTO tournament_matches (id, event_id, match_number, round, player_ids_json, status, created_at)
    VALUES (?, ?, 1, 1, ?, 'pending', ?)`).run(randomUUID(), id, JSON.stringify(['a§a§a', 'b§b§b']), Date.now());

  it('forgets the player before the bracket and marks them absent after', () => {
    const id = makeEvent({ event_type: 'tournament', max_participants: 0 });
    for (const u of ['a', 'b', 'c']) join(id, u);
    E.cancelParticipantTx(id, 'c');
    expect(row(id, 'c')).toBeUndefined();
    startBracket(id);
    expect(E.cancelParticipantTx(id, 'a').ok).toBe(true);
    // The bracket leaves out everyone who is not "accepted".
    expect(row(id, 'a').status).toBe('absent');
  });

  it('moves nobody from the waitlist into a running bracket', () => {
    const id = makeEvent({ event_type: 'tournament', max_participants: 2 });
    for (const u of ['a', 'b', 'c']) join(id, u);
    startBracket(id);
    expect(E.cancelParticipantTx(id, 'a').promoted).toBe(null);
    expect(row(id, 'c').status).toBe('waitlist');
  });
});

describe('check-in', () => {
  it('counts for 3v3 teams as well', () => {
    const id = makeEvent();
    join(id, 'a');
    E.updateParticipantApproval(id, 'a', 'approved', null);
    expect(row(id, 'a').checked_in).toBe(0);
    E.updateParticipantApproval(id, 'a', 'approved', Date.now());
    expect(row(id, 'a').checked_in).toBe(1);
  });
});

describe('a repeated tournament', () => {
  it('keeps its judges', async () => {
    const first = makeEvent({ event_type: 'tournament' });
    const second = makeEvent({ event_type: 'tournament' });
    E.addTournamentJudge(first, 'judge1', 'boss');
    await E.cloneEventMetadata(first, second);
    expect(E.getTournamentJudges(second)).toEqual(['judge1']);
  });
});
