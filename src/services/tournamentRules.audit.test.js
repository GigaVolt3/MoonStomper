import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-tourney-audit-'));
process.env.NODE_ENV = 'test';
process.env.MEM_DB_PATH = path.join(tmpDir, 'memory.db');
process.env.GITHUB_DB_LOCAL_DIR = path.join(tmpDir, 'ghdb');

vi.mock('../utils/syncManager.js', () => ({ isBotActive: vi.fn(() => true) }));
vi.mock('../utils/instanceRegistry.js', () => ({ getCachedPrimaryUrl: vi.fn(() => 'https://example.test') }));
vi.mock('../utils/emojiManager.js', () => ({
  isImageEmoji: vi.fn(() => false),
  ensureGuildEmoji: vi.fn(async () => null)
}));
vi.mock('../database/githubDbSync.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    markTableDirty: vi.fn(actual.markTableDirty)
  };
});

let db;
let eventsDb;
let eventRolesDb;
let eventSyncService;
let turnout;
let githubDbSync;

beforeAll(async () => {
  const memoryDb = await import('../database/memoryDb.js');
  memoryDb.initializeMemorySchemas();
  db = memoryDb.db;
  eventsDb = await import('../database/eventsDb.js');
  eventRolesDb = await import('../database/eventRolesDb.js');
  eventSyncService = await import('./eventSyncService.js');
  turnout = await import('../utils/turnout.js');
  githubDbSync = await import('../database/githubDbSync.js');
}, 30000);

beforeEach(() => {
  githubDbSync.markTableDirty.mockClear();
  const tables = [
    'tournament_matches', 'tournament_judges', 'event_participants',
    'event_event_roles', 'event_guild_roles', 'event_custom_fields',
    'event_form_responses', 'event_reminders', 'event_templates',
    'event_settings', 'events', 'discord_users'
  ];
  for (const t of tables) {
    try { db.prepare(`DELETE FROM ${t}`).run(); } catch {}
  }
});

afterAll(() => {
  try { db?.close?.(); } catch {}
  // Windows keeps the closed database file locked for a moment.
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

function seedEvent(overrides = {}) {
  const id = overrides.id || 'evt-1';
  eventsDb.createEvent({
    id,
    guild_id: 'guild-a',
    channel_id: 'chan-a',
    title: 'Test Event',
    leader_id: 'leader-1',
    status: 'published',
    start_time: Date.now() + 86400000,
    timestamp: Date.now() + 86400000,
    allow_waitlist: true,
    require_approval: false,
    max_participants: 0,
    ...overrides
  });
  return id;
}

describe('registration and waitlist transactions', () => {
  it('enforces event capacity, role slots, paused state, and registration window', () => {
    const now = Date.now();
    seedEvent({ id: 'evt-cap', max_participants: 1, allow_waitlist: true });
    eventRolesDb.saveEventRole({ id: 'r1', event_id: 'evt-cap', name: 'Tank', max_slots: 1, sort_order: 0 });

    const first = eventsDb.registerParticipantTx('evt-cap', 'u1', {
      username: 'One', discord_username: 'one_disc', ign: 'OneIGN', status: 'accepted', role_selected: 'Tank', now
    });
    expect(first.ok).toBe(true);
    expect(first.status).toBe('accepted');

    const second = eventsDb.registerParticipantTx('evt-cap', 'u2', {
      username: 'Two', discord_username: 'two_disc', status: 'accepted', role_selected: 'Tank', now: now + 10
    });
    expect(second.ok).toBe(true);
    expect(second.status).toBe('waitlist');

    // Discord username must not be overwritten with IGN
    const du = eventsDb.getDiscordUser('u1');
    expect(du.username).toBe('one_disc');
    expect(du.ign).toBe('OneIGN');

    seedEvent({ id: 'evt-paused', status: 'paused' });
    const pausedRes = eventsDb.registerParticipantTx('evt-paused', 'u3', { username: 'Three', status: 'accepted', now });
    expect(pausedRes.ok).toBe(false);
    expect(pausedRes.code).toBe('paused');

    seedEvent({ id: 'evt-future', reg_open_time: now + 60000 });
    const earlyRes = eventsDb.registerParticipantTx('evt-future', 'u3', { username: 'Three', status: 'accepted', now });
    expect(earlyRes.ok).toBe(false);
    expect(earlyRes.code).toBe('not_open');

    seedEvent({ id: 'evt-ended-reg', reg_close_time: now - 1000 });
    const lateRes = eventsDb.registerParticipantTx('evt-ended-reg', 'u3', { username: 'Three', status: 'accepted', now });
    expect(lateRes.ok).toBe(false);
    expect(lateRes.code).toBe('closed');
  });

  it('allows player is_healer before role confirmation and bracket start, ignores afterwards', () => {
    seedEvent({ id: 'evt-3v3', event_type: 'tournament', tournament_format: '3v3' });

    const r1 = eventsDb.registerParticipantTx('evt-3v3', 'u1', {
      username: 'One', status: 'accepted', is_healer: true
    });
    expect(r1.ok).toBe(true);
    expect(eventsDb.getParticipants('evt-3v3')[0].is_healer).toBe(1);

    // Confirm role as non-healer
    eventsDb.upsertParticipant({
      event_id: 'evt-3v3', user_id: 'u1', username: 'One', status: 'accepted',
      is_healer: 0, role_confirmed: 1
    });

    const afterConfirm = eventsDb.registerParticipantTx('evt-3v3', 'u1', {
      username: 'One', status: 'accepted', is_healer: true
    });
    expect(afterConfirm.ok).toBe(true);
    expect(eventsDb.getParticipants('evt-3v3')[0].is_healer).toBe(0);

    // Unconfirmed user after bracket starts
    eventsDb.createTournamentMatch({
      id: 'm1', event_id: 'evt-3v3', match_number: 1, round: 1,
      player_ids: ['u1', 'u2'], status: 'pending'
    });
    eventsDb.upsertParticipant({
      event_id: 'evt-3v3', user_id: 'u2', username: 'Two', status: 'accepted',
      is_healer: 0, role_confirmed: 0
    });
    const afterStart = eventsDb.registerParticipantTx('evt-3v3', 'u2', {
      username: 'Two', status: 'accepted', is_healer: true
    });
    expect(afterStart.ok).toBe(true);
    const u2 = eventsDb.getParticipants('evt-3v3').find(p => p.user_id === 'u2');
    expect(u2.is_healer).toBe(0);
  });

  it('promotes from waitlist only when an accepted approved seat is freed and respects approval and role slots', () => {
    const now = Date.now();
    seedEvent({ id: 'evt-wl', max_participants: 1, allow_waitlist: true, require_approval: true });
    eventRolesDb.saveEventRole({ id: 'r1', event_id: 'evt-wl', name: 'Tank', max_slots: 1, sort_order: 0 });
    eventRolesDb.saveEventRole({ id: 'r2', event_id: 'evt-wl', name: 'DPS', max_slots: 1, sort_order: 1 });

    // Accepted + approved seat holder
    eventsDb.upsertParticipant({
      event_id: 'evt-wl', user_id: 'u1', username: 'One', status: 'accepted',
      role_selected: 'Tank', approval_status: 'approved'
    });
    // Waitlisted user awaiting approval
    eventsDb.upsertParticipant({
      event_id: 'evt-wl', user_id: 'u2', username: 'Two', status: 'waitlist',
      role_selected: 'Tank', approval_status: 'pending'
    });
    // Tentative user cancelling must not promote anyone
    eventsDb.upsertParticipant({
      event_id: 'evt-wl', user_id: 'u3', username: 'Three', status: 'tentative',
      approval_status: 'pending'
    });

    const cancelTentative = eventsDb.cancelParticipantTx('evt-wl', 'u3');
    expect(cancelTentative.ok).toBe(true);
    expect(cancelTentative.promoted).toBeNull();
    expect(eventsDb.getParticipants('evt-wl').find(p => p.user_id === 'u2').status).toBe('waitlist');

    // Direct promoteFromWaitlist must not exceed max_participants
    expect(eventsDb.promoteFromWaitlist('evt-wl')).toBeNull();

    // Cancelling the accepted approved seat frees it and promotes u2 as pending (respecting require_approval)
    const cancelAccepted = eventsDb.cancelParticipantTx('evt-wl', 'u1');
    expect(cancelAccepted.ok).toBe(true);
    expect(cancelAccepted.promoted?.user_id).toBe('u2');
    const u2After = eventsDb.getParticipants('evt-wl').find(p => p.user_id === 'u2');
    expect(u2After.status).toBe('accepted');
    expect(u2After.approval_status).toBe('pending');

    // Closed event cannot be cancelled
    eventsDb.updateEvent('evt-wl', { status: 'completed' });
    const cancelClosed = eventsDb.cancelParticipantTx('evt-wl', 'u2');
    expect(cancelClosed.ok).toBe(false);
    expect(cancelClosed.code).toBe('closed');
  });
});

describe('cross-guild and cross-event database guards', () => {
  it('keeps your place in the waitlist when you change your note', () => {
    seedEvent({ id: 'evt-queue', max_participants: 1 });
    const join = (user, now, note = '') => eventsDb.registerParticipantTx('evt-queue', user, { username: user, status: 'accepted', note, now });
    join('first', 1000);
    expect(join('second', 2000).status).toBe('waitlist');
    expect(join('third', 3000).status).toBe('waitlist');
    expect(join('second', 4000, 'I can come 10 minutes later').status).toBe('waitlist');

    const left = eventsDb.cancelParticipantTx('evt-queue', 'first');
    expect(left.promoted.user_id).toBe('second');
  });

  it('never lets one event overwrite the questions of another', () => {
    seedEvent({ id: 'evt-a' });
    seedEvent({ id: 'evt-b', guild_id: 'guild-b' });
    eventsDb.saveCustomFieldsBatch('evt-a', [{ label: 'Weapon' }, { label: 'Hours' }]);
    const [weapon, hours] = eventsDb.getCustomFields('evt-a');

    eventsDb.saveCustomFieldsBatch('evt-b', [{ id: weapon.id, label: 'Hijacked' }]);
    eventsDb.saveCustomField({ id: weapon.id, event_id: 'evt-b', field_key: 'x', label: 'Hijacked', field_type: 'text' });
    expect(eventsDb.getCustomFields('evt-a').map(f => f.label)).toEqual(['Weapon', 'Hours']);
    expect(eventsDb.getCustomFields('evt-b').map(f => f.label)).toEqual(['Hijacked']);

    // A new question in front of the old ones keeps all of them, with their ids.
    eventsDb.saveCustomFieldsBatch('evt-a', [{ label: 'Language' }, weapon, hours]);
    const after = eventsDb.getCustomFields('evt-a');
    expect(after.map(f => f.label)).toEqual(['Language', 'Weapon', 'Hours']);
    expect(after.slice(1).map(f => f.id)).toEqual([weapon.id, hours.id]);
    expect(new Set(after.map(f => f.id)).size).toBe(3);
  });

  it('deleteGuildRole only deletes within the matching guild', () => {
    eventRolesDb.saveGuildRole({ id: 'gr-b', guild_id: 'guild-b', name: 'Healer' });
    expect(eventRolesDb.deleteGuildRole('gr-b', 'guild-a')).toBe(0);
    expect(eventRolesDb.getGuildRoles('guild-b')).toHaveLength(1);
    expect(eventRolesDb.deleteGuildRole('gr-b', 'guild-b')).toBe(1);
    expect(eventRolesDb.getGuildRoles('guild-b')).toHaveLength(0);
  });

  it('saveEventRole updates guild_role_id on conflict', () => {
    seedEvent({ id: 'evt-roles' });
    eventRolesDb.saveEventRole({ id: 'er-1', event_id: 'evt-roles', guild_role_id: 'old', name: 'Tank' });
    eventRolesDb.saveEventRole({ id: 'er-1', event_id: 'evt-roles', guild_role_id: 'new', name: 'Tank' });
    expect(eventRolesDb.getEventRoles('evt-roles')[0].guild_role_id).toBe('new');
  });

  it('updateMatchCooldown requires matching event_id when supplied', () => {
    seedEvent({ id: 'evt-a', event_type: 'tournament' });
    seedEvent({ id: 'evt-b', event_type: 'tournament' });
    eventsDb.createTournamentMatch({
      id: 'm-b', event_id: 'evt-b', match_number: 1, round: 1,
      player_ids: ['p1', 'p2'], status: 'pending', cooldown_until: 999999
    });
    expect(eventsDb.updateMatchCooldown('m-b', 0, 'evt-a')).toBe(0);
    expect(eventsDb.getTournamentMatches('evt-b')[0].cooldown_until).toBe(999999);
    expect(eventsDb.updateMatchCooldown('m-b', 0, 'evt-b')).toBe(1);
    expect(eventsDb.getTournamentMatches('evt-b')[0].cooldown_until).toBe(0);
  });
});

describe('metadata cloning, JSON safety, dirty tracking, and turnout enum', () => {
  it('cloneEventMetadata preserves field_key and clones roles independently', async () => {
    seedEvent({ id: 'evt-src' });
    seedEvent({ id: 'evt-dst' });
    eventsDb.saveCustomField({
      id: 'cf-1', event_id: 'evt-src', field_key: 'region', label: 'Region',
      field_type: 'text', options: [], required: 1, validation_rules: { maxLen: 20 }, order_index: 2
    });
    eventRolesDb.saveEventRole({ id: 'er-src', event_id: 'evt-src', name: 'Healer', max_slots: 2 });

    await eventsDb.cloneEventMetadata('evt-src', 'evt-dst');

    const clonedFields = eventsDb.getCustomFields('evt-dst');
    expect(clonedFields).toHaveLength(1);
    expect(clonedFields[0].field_key).toBe('region');
    expect(clonedFields[0].order_index).toBe(2);
    expect(clonedFields[0].validation_rules).toEqual({ maxLen: 20 });
    expect(eventRolesDb.getEventRoles('evt-dst')).toHaveLength(1);
  });

  it('updateEvent stringifies object channel_config without mutating caller object', () => {
    seedEvent({ id: 'evt-upd' });
    const patch = { channel_config: { text: { mode: 'temp' } }, title: 'Updated' };
    eventsDb.updateEvent('evt-upd', patch);
    expect(patch).not.toHaveProperty('updated_at');
    expect(typeof patch.channel_config).toBe('object');
    const saved = eventsDb.getEvent('evt-upd');
    expect(JSON.parse(saved.channel_config)).toEqual({ text: { mode: 'temp' } });
  });

  it('handles corrupt JSON columns gracefully in getters', () => {
    seedEvent({ id: 'evt-bad-json' });
    db.prepare(`INSERT INTO event_custom_fields (id, event_id, field_key, label, field_type, options_json, validation_rules_json) VALUES (?, ?, ?, ?, ?, ?, ?)`).run('bad-cf', 'evt-bad-json', 'k', 'L', 'text', '{bad', '[bad');
    db.prepare(`INSERT INTO event_templates (id, guild_id, name, roles_json, layout_config, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run('bad-tpl', 'guild-a', 'Bad', '{bad', '{bad', 'u1', Date.now());
    db.prepare(`INSERT INTO event_settings (guild_id, settings_json, updated_at) VALUES (?, ?, ?)`).run('guild-a', '{bad', Date.now());
    db.prepare(`INSERT INTO tournament_matches (id, event_id, match_number, round, player_ids_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run('bad-m', 'evt-bad-json', 1, 1, '{bad', 'pending', Date.now());

    expect(eventsDb.getCustomFields('evt-bad-json')[0].options).toEqual([]);
    expect(eventsDb.getTemplates('guild-a')[0].roles).toEqual([]);
    expect(eventsDb.getTemplate('bad-tpl').layout_config).toEqual({});
    expect(eventsDb.getGuildSettings('guild-a')).toEqual({});
    expect(eventsDb.getTournamentMatches('evt-bad-json')[0].player_ids).toEqual([]);
  });

  it('marks discord_users dirty when upsertDiscordUsers changes a row', () => {
    const changed = eventsDb.upsertDiscordUsers([{ userId: 'du-1', username: 'Alice' }]);
    expect(changed).toBe(1);
    expect(githubDbSync.markTableDirty).toHaveBeenCalledWith('discord_users');
  });

  it('turnout supports declined state without throwing', () => {
    const list = [{ user_id: 'u1', status: 'declined' }, { user_id: 'u2', status: 'accepted' }];
    expect(turnout.participantsInState(list, 'declined')).toHaveLength(1);
    expect(turnout.turnoutSummary(list).declined).toBe(1);
  });
});

describe('eventSyncService rules', () => {
  it('refuses cross-guild Discord sends in syncEventDiscordEmbed and announceEventDiscord', async () => {
    seedEvent({ id: 'evt-xg', guild_id: 'guild-a', channel_id: 'chan-b' });
    const send = vi.fn(async () => ({ id: 'msg-1' }));
    const client = {
      isDummy: false,
      guilds: { cache: new Map() },
      channels: { fetch: vi.fn(async () => ({ id: 'chan-b', guildId: 'guild-b', isTextBased: () => true, send })) }
    };

    await eventSyncService.syncEventDiscordEmbed(client, 'evt-xg');
    expect(send).not.toHaveBeenCalled();

    const ann = await eventSyncService.announceEventDiscord(client, 'evt-xg');
    expect(ann.ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('giveaway draw skips pending/rejected entrants when require_approval is set and blocks cancelled giveaways', async () => {
    seedEvent({ id: 'gw-1', event_type: 'giveaway', require_approval: 1, winner_count: 2 });
    eventsDb.upsertParticipant({ event_id: 'gw-1', user_id: 'u1', username: 'Approved', status: 'accepted', approval_status: 'approved' });
    eventsDb.upsertParticipant({ event_id: 'gw-1', user_id: 'u2', username: 'Pending', status: 'accepted', approval_status: 'pending' });

    const res = await eventSyncService.drawGiveawayWinners({ isDummy: true }, 'gw-1');
    expect(res.success).toBe(true);
    expect(res.winners.map(w => w.user_id)).toEqual(['u1']);

    seedEvent({ id: 'gw-cancel', event_type: 'giveaway', status: 'cancelled' });
    eventsDb.upsertParticipant({ event_id: 'gw-cancel', user_id: 'u1', username: 'One', status: 'accepted', approval_status: 'approved' });
    const cancelRes = await eventSyncService.drawGiveawayWinners({ isDummy: true }, 'gw-cancel');
    expect(cancelRes.success).toBe(false);
  });

  it('conditional match winner and cancel guards prevent overwrites and double cancellation', async () => {
    seedEvent({ id: 't-cond', event_type: 'tournament' });
    eventsDb.createTournamentMatch({ id: 'm1', event_id: 't-cond', match_number: 1, round: 1, player_ids: ['a', 'b'], status: 'pending' });
    eventsDb.createTournamentMatch({ id: 'm2', event_id: 't-cond', match_number: 2, round: 1, player_ids: ['c', 'd'], status: 'pending' });

    const w1 = await eventSyncService.setAndAdvanceMatchWinner({ isDummy: true }, 't-cond', 'm1', 'a', 'judge');
    expect(w1.success).toBe(true);
    const w2 = await eventSyncService.setAndAdvanceMatchWinner({ isDummy: true }, 't-cond', 'm1', 'b', 'judge');
    expect(w2.success).toBe(false);
    expect(eventsDb.getTournamentMatches('t-cond').find(m => m.id === 'm1').winner_id).toBe('a');

    const c1 = await eventSyncService.cancelTournamentMatchById({ isDummy: true }, 't-cond', 'm2', 'judge');
    expect(c1.success).toBe(true);
    const c2 = await eventSyncService.cancelTournamentMatchById({ isDummy: true }, 't-cond', 'm2', 'judge');
    expect(c2.success).toBe(false);
  });

  it('endTournament ignores BYE and placement matches and cancels pending matches', async () => {
    seedEvent({ id: 't-end', event_type: 'tournament' });
    eventsDb.createTournamentMatch({ id: 'm1', event_id: 't-end', match_number: 1, round: 2, player_ids: ['realA', 'realB'], winner_id: 'realA', status: 'completed' });
    eventsDb.createTournamentMatch({ id: 'm2', event_id: 't-end', match_number: 2, round: 1, player_ids: ['byeUser', 'BYE§BYE§BYE (Auto-Advance)'], winner_id: 'byeUser', status: 'completed' });
    eventsDb.createTournamentMatch({ id: 'm3_place3', event_id: 't-end', match_number: 3, round: 0, is_placement_match: 1, player_ids: ['p3', 'p4'], winner_id: 'p3', status: 'completed' });
    eventsDb.createTournamentMatch({ id: 'm4', event_id: 't-end', match_number: 4, round: 1, player_ids: ['x', 'y'], status: 'pending' });

    const res = await eventSyncService.endTournament({ isDummy: true }, 't-end');
    expect(res.success).toBe(true);
    expect(res.podium['1st']).toBe('realA');
    expect(res.podium['2nd']).toBe('realB');
    expect(eventsDb.getTournamentMatches('t-end').find(m => m.id === 'm4').status).toBe('cancelled');
  });

  it('restartTournamentRound keeps status published and reuses advance logic for round 2+', async () => {
    seedEvent({ id: 't-rst', event_type: 'tournament', tournament_format: '1v1', max_lives: 2 });
    eventsDb.createTournamentMatch({ id: 'm1', event_id: 't-rst', match_number: 1, round: 1, player_ids: ['a', 'b'], winner_id: 'a', status: 'completed' });
    eventsDb.createTournamentMatch({ id: 'm2', event_id: 't-rst', match_number: 2, round: 1, player_ids: ['c', 'd'], winner_id: 'c', status: 'completed' });
    eventsDb.createTournamentMatch({ id: 'm3', event_id: 't-rst', match_number: 3, round: 2, player_ids: ['a', 'c'], status: 'pending' });

    const res = await eventSyncService.restartTournamentRound({ isDummy: true }, 't-rst', 2);
    expect(res.success).toBe(true);
    expect(eventsDb.getEvent('t-rst').status).toBe('published');
    expect(eventsDb.getPublishedEvents().some(e => e.id === 't-rst')).toBe(true);
    // In a 2-life tournament, losers b and d still have 1 life left, so round 2 must include all 4 players
    const r2 = eventsDb.getTournamentMatches('t-rst').filter(m => m.round === 2);
    const r2Players = r2.flatMap(m => m.player_ids).sort();
    expect(r2Players).toEqual(['a', 'b', 'c', 'd']);
  });

  it('reopenOrChangeMatchWinner validates newWinnerId before clearing downstream matches and resets placement reopen', async () => {
    seedEvent({ id: 't-reopen', event_type: 'tournament', status: 'completed', podium_json: JSON.stringify({ '1st': 'a', '3rd': 'c', '4th': 'd' }) });
    eventsDb.createTournamentMatch({ id: 'm1', event_id: 't-reopen', match_number: 1, round: 1, player_ids: ['a', 'b'], winner_id: 'a', status: 'completed' });
    eventsDb.createTournamentMatch({ id: 'm2', event_id: 't-reopen', match_number: 2, round: 2, player_ids: ['a', 'c'], status: 'pending' });
    eventsDb.createTournamentMatch({ id: 'm3_place3', event_id: 't-reopen', match_number: 3, round: 0, is_placement_match: 1, player_ids: ['c', 'd'], winner_id: 'c', status: 'completed' });

    const bad = await eventSyncService.reopenOrChangeMatchWinner({ isDummy: true }, 't-reopen', 'm1', 'stranger', 'judge');
    expect(bad.success).toBe(false);
    // Downstream round 2 must still exist
    expect(eventsDb.getTournamentMatches('t-reopen').some(m => m.id === 'm2')).toBe(true);

    const placeReopen = await eventSyncService.reopenOrChangeMatchWinner({ isDummy: true }, 't-reopen', 'm3_place3', null, 'judge');
    expect(placeReopen.success).toBe(true);
    const evAfter = eventsDb.getEvent('t-reopen');
    expect(evAfter.status).toBe('published');
    expect(JSON.parse(evAfter.podium_json)['3rd']).toBeUndefined();
  });

  it('keeps the old bracket when a new 3v3 bracket cannot be made', async () => {
    seedEvent({ id: 't-keep', event_type: 'tournament', tournament_format: '3v3', team_mode: 'fixed' });
    for (const u of ['p1', 'p2']) {
      eventsDb.registerParticipantTx('t-keep', u, { username: u, discord_username: u, status: 'accepted' });
    }
    eventsDb.createTournamentMatch({ id: 'm1', event_id: 't-keep', match_number: 1, round: 1, player_ids: ['a|b|c', 'd|e|f'], status: 'pending' });
    const res = await eventSyncService.generateInitialTournamentMatches({ isDummy: true }, 't-keep');
    expect(res.success).toBe(false);
    expect(res.error).toContain('No complete fixed teams');
    expect(eventsDb.getTournamentMatches('t-keep').map(m => m.id)).toEqual(['m1']);
  });

  it('saves the event history with the backup', () => {
    seedEvent({ id: 't-log' });
    githubDbSync.markTableDirty.mockClear();
    eventsDb.logEventAction('t-log', { id: 'u1', name: 'Host' }, 'edit', 'x');
    eventsDb.logRoleChange('t-log', 'u1', 'a', 'b', 'host');
    const marked = githubDbSync.markTableDirty.mock.calls.map(c => c[0]);
    expect(marked).toEqual(expect.arrayContaining(['event_audit_logs', 'event_role_audit_logs']));
  });

  it('advanceTournamentRoundCore handles odd-player rest tracking without NaN', async () => {
    seedEvent({ id: 't-rest', event_type: 'tournament', tournament_format: '1v1', max_lives: 2 });
    eventsDb.createTournamentMatch({ id: 'm1', event_id: 't-rest', match_number: 1, round: 1, player_ids: ['p1', 'p2'], winner_id: 'p1', status: 'completed' });
    eventsDb.createTournamentMatch({ id: 'm2', event_id: 't-rest', match_number: 2, round: 1, player_ids: ['p3', 'p4'], winner_id: 'p3', status: 'completed' });
    eventsDb.createTournamentMatch({ id: 'm3', event_id: 't-rest', match_number: 3, round: 1, player_ids: ['p5', 'p6'], winner_id: 'p5', status: 'completed' });

    const res = await eventSyncService.advanceTournamentRoundCore('t-rest', 1, 'p1');
    expect(res.completed).toBe(false);
    expect(res.nextRound).toBe(2);
    const r2 = eventsDb.getTournamentMatches('t-rest').filter(m => m.round === 2);
    expect(r2.length).toBeGreaterThanOrEqual(2);
  });

  // Plays a whole bracket, always letting `pick` choose who wins.
  async function playToTheEnd(id, players, pick, limit = 400) {
    for (const p of players) {
      eventsDb.registerParticipantTx(id, p, { username: p, discord_username: p, status: 'accepted' });
    }
    const start = await eventSyncService.generateInitialTournamentMatches({ isDummy: true }, id);
    expect(start.error).toBeUndefined();
    for (let i = 0; i < limit; i++) {
      const open = eventsDb.getTournamentMatches(id).find(m => m.status === 'pending');
      if (!open) break;
      const res = await eventSyncService.setAndAdvanceMatchWinner({ isDummy: true }, id, open.id, pick(open.player_ids, i), 'judge');
      expect(res.success).toBe(true);
    }
    return eventsDb.getEvent(id);
  }

  it('always reaches a champion, whatever the format, lives and number of players', async () => {
    for (const [format, lives, count] of [['1v1', 3, 3], ['1v1', 3, 4], ['1v1', 3, 7], ['1v1', 5, 5], ['1v1', 2, 6], ['1v1v1', 2, 5], ['1v1v1', 3, 10], ['1v1', 3, 32]]) {
      for (const pick of [ids => ids[0], ids => ids[ids.length - 1], (ids, i) => ids[i % ids.length]]) {
        const id = `t-full-${format}-${lives}-${count}-${Math.random()}`;
        seedEvent({ id, event_type: 'tournament', tournament_format: format, max_lives: lives });
        const ev = await playToTheEnd(id, Array.from({ length: count }, (_, i) => `u${i + 1}`), pick);
        expect(`${format} ${lives} lives ${count} players: ${ev.status}`).toBe(`${format} ${lives} lives ${count} players: completed`);
      }
    }
  });

  it('the scheduler draws a match for a running tournament that has none left', async () => {
    // Three players with 0, 1 and 2 losses: the old rules rested all of them.
    seedEvent({ id: 't-stall', event_type: 'tournament', tournament_format: '1v1', max_lives: 3 });
    const played = [['a', 'b', 'a'], ['a', 'c', 'a'], ['b', 'c', 'b']];
    played.forEach(([x, y, w], i) => eventsDb.createTournamentMatch({ id: `s${i}`, event_id: 't-stall', match_number: i + 1, round: i + 1, player_ids: [x, y], winner_id: w, status: 'completed' }));

    await eventSyncService.runEventSchedulerTick({ isDummy: true });
    const open = eventsDb.getTournamentMatches('t-stall').filter(m => m.status === 'pending');
    expect(open.map(m => [...m.player_ids].sort())).toEqual([['b', 'c']]);
    expect(open[0].round).toBe(4);

    await eventSyncService.runEventSchedulerTick({ isDummy: true });
    expect(eventsDb.getTournamentMatches('t-stall').filter(m => m.status === 'pending')).toHaveLength(1);
  });
});
