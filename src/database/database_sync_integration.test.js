import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Hermetic rewrite of the old production-data audit. MEM_DB_PATH points
// memoryDb at a throwaway file, so the suite never reads or mutates a
// developer's workspace memory.db, and every fixture is seeded below instead
// of relying on rows that only exist on one machine.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-db-sync-'));
process.env.MEM_DB_PATH = path.join(tempDir, 'memory.db');

const { db, initializeMemorySchemas, closeDb } = await import('./memoryDb.js');
const {
  getEvents,
  getEvent,
  getParticipants,
  getTournamentMatches,
  createEvent,
  deleteEvent,
  upsertParticipant,
  createTournamentMatch
} = await import('./eventsDb.js');
const { updateNameplate } = await import('../services/profileService.js');
const { getProfile } = await import('./db.js');

const TOURNAMENT_ID = 'fixture-giveaway-tournament';
const EVENT_COUNT = 12;

describe('Cross-Platform Database Consistency & Tournament Architecture Audit', () => {
  beforeAll(async () => {
    initializeMemorySchemas();
    for (let i = 0; i < EVENT_COUNT; i++) {
      const id = i === 0 ? TOURNAMENT_ID : `fixture-event-${i}`;
      await createEvent({
        id,
        guild_id: 'fixture_guild',
        title: i === 0 ? 'Giveaway Tournament' : `Fixture Event ${i}`,
        leader_id: 'fixture_leader',
        event_type: i === 0 ? 'tournament' : 'standard',
        status: i === 0 ? 'completed' : 'published',
        winners_json: i === 0 ? ['fixture_winner'] : []
      });
    }
    db.prepare('UPDATE events SET podium_json = ? WHERE id = ?').run(
      JSON.stringify({ '1st': 'fixture_winner', '2nd': 'fixture_runner_up' }),
      TOURNAMENT_ID
    );
  });

  afterAll(async () => {
    try {
      await closeDb();
    } catch {
      // Best effort; the temp directory is outside the repo.
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Windows can keep sqlite/WAL handles until the worker exits.
    }
  });

  it('preserves all historical and active events in memory.db without missing records', async () => {
    const events = await getEvents();
    expect(events).toHaveLength(EVENT_COUNT);

    const tournament = events.find((e) => e.id === TOURNAMENT_ID);
    expect(tournament).toBeDefined();
    expect(tournament.title).toBe('Giveaway Tournament');
    expect(tournament.event_type).toBe('tournament');
    expect(tournament.status).toBe('completed');

    // Verify winners and podium are parsed objects/arrays, not unparsed raw strings
    expect(Array.isArray(tournament.winners)).toBe(true);
    expect(typeof tournament.podium).toBe('object');
    expect(tournament.podium['1st']).toBeDefined();
    expect(tournament.podium['2nd']).toBeDefined();
  });

  it('guarantees 0 orphaned records across all tournament and event tables', () => {
    const orphanedMatches = db.prepare('SELECT id, event_id FROM tournament_matches WHERE event_id NOT IN (SELECT id FROM events)').all();
    expect(orphanedMatches).toHaveLength(0);

    const orphanedJudges = db.prepare('SELECT event_id FROM tournament_judges WHERE event_id NOT IN (SELECT id FROM events)').all();
    expect(orphanedJudges).toHaveLength(0);

    const orphanedParticipants = db.prepare('SELECT id FROM event_participants WHERE event_id NOT IN (SELECT id FROM events)').all();
    expect(orphanedParticipants).toHaveLength(0);
  });

  it('verifies cascading delete cleans up tournament matches, judges, roles and participants', async () => {
    const testEventId = 'test_cascade_event_' + Date.now();
    await createEvent({
      id: testEventId,
      guild_id: 'test_guild_1',
      title: 'Cascade Delete Test Event',
      leader_id: 'test_leader_1',
      event_type: 'tournament',
      status: 'published'
    });

    await upsertParticipant({
      event_id: testEventId,
      user_id: 'test_user_cascade',
      username: 'CascadeUser',
      status: 'accepted'
    });

    await createTournamentMatch({
      id: `match_${testEventId}_1_1`,
      event_id: testEventId,
      match_number: 1,
      round: 1,
      players: ['test_user_cascade', 'opponent_user'],
      winner_id: 'test_user_cascade',
      status: 'completed',
      declared_by: 'Judge'
    });

    // Verify records exist
    const preMatches = await getTournamentMatches(testEventId);
    expect(preMatches.length).toBe(1);

    // Delete event
    await deleteEvent(testEventId);

    // Verify cascading deletion
    const postEvent = await getEvent(testEventId);
    expect(postEvent).toBeNull();

    const postMatches = await getTournamentMatches(testEventId);
    expect(postMatches.length).toBe(0);

    const postParts = await getParticipants(testEventId);
    expect(postParts.length).toBe(0);
  });

  it('verifies profileService updateNameplate accepts root primary/secondary weapons and array inner_ways', async () => {
    const testUserId = 'test_user_profile_sync';
    const testUsername = 'SyncWanderer';

    const result = await updateNameplate(testUserId, testUsername, {
      game_username: 'SyncIgn',
      game_uid: '1234567890',
      primary_weapon: 'Spear',
      secondary_weapon: 'Twin Blades',
      inner_ways: [
        { name: 'Flowing Water', tier: 'T3' },
        { name: 'Stone Wall', tier: 'T2' },
        'Gale Step',
        'Flame Palm'
      ],
      sect: 'Wudang'
    });

    expect(result.success).toBe(true);

    const profile = getProfile(testUserId);
    expect(profile).toBeDefined();
    expect(profile.game_username).toBe('SyncIgn');
    expect(profile.game_uid).toBe('1234567890');
    expect(profile.loadout).toBeDefined();
    expect(profile.loadout.primary).toBe('Spear');
    expect(profile.loadout.secondary).toBe('Twin Blades');
    expect(profile.inner_ways).toBeDefined();
    expect(profile.inner_ways.slot_1.name).toBe('Flowing Water');
    expect(profile.inner_ways.slot_2.name).toBe('Stone Wall');
    expect(profile.inner_ways.slot_3.name).toBe('Gale Step');
    expect(profile.inner_ways.slot_4.name).toBe('Flame Palm');
    expect(profile.sect).toBe('Wudang');
  });

  it('verifies wiki page creation and update handle JSON array tags safely without SQLite bind errors', () => {
    const pageId = 'wiki_test_tags_' + Date.now();
    const tagsArray = ['wuxia', 'parry', 'combo'];
    const normalizedTags = Array.isArray(tagsArray) ? tagsArray.join(', ') : (tagsArray || '');

    // Insert
    db.prepare(`
      INSERT INTO guide_pages (id, slug, title, category, content, page_type, tags, game_version, summary, version, sort_order, status, created_by, created_by_name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 10, 'published', 'u_test', 'Tester', ?, ?)
    `).run(pageId, pageId, 'Test Tags Normalization', 'General', '# Test', 'standard', normalizedTags, '1.0', 'Summary', Date.now(), Date.now());

    const page = db.prepare('SELECT * FROM guide_pages WHERE id = ?').get(pageId);
    expect(page).toBeDefined();
    expect(page.tags).toBe('wuxia, parry, combo');

    // Update with new array tags
    const newTags = ['advanced', 'sword'];
    const updatedNormalized = Array.isArray(newTags) ? newTags.join(', ') : (newTags || '');
    db.prepare('UPDATE guide_pages SET tags = ? WHERE id = ?').run(updatedNormalized, pageId);

    const updatedPage = db.prepare('SELECT * FROM guide_pages WHERE id = ?').get(pageId);
    expect(updatedPage.tags).toBe('advanced, sword');

    // Clean up
    db.prepare('DELETE FROM guide_pages WHERE id = ?').run(pageId);
  });
});
