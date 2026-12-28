// Regressions found in the release review of December 2026.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'libsql';
import { applySchemaMigrations, addMissingColumns } from './schema/index.js';
import { submissionWeekAt, isSubmissionOpenAt } from '../services/rewardEngine.js';
import { buildRosterPages } from '../utils/rosterSync.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-dbreview-'));
process.env.MEM_DB_PATH = path.join(dir, 'memory.db');

let db;
beforeAll(async () => {
  const memory = await import('./memoryDb.js');
  memory.initializeMemorySchemas();
  db = memory.db;
}, 60000);

describe('server approval', () => {
  it('can be saved and read back', async () => {
    const { saveGuildApproval, getGuildApproval } = await import('./db.js');
    saveGuildApproval('123456789012345678', 'Guild', 'pending', null);
    saveGuildApproval('123456789012345678', 'Guild', 'approved', 'owner-1', { ai: true });
    expect(getGuildApproval('123456789012345678')).toMatchObject({ status: 'approved', approved_by: 'owner-1', modules: { ai: true } });
  });
});

describe('databases created by an older version', () => {
  it('get columns that were added to a list after its migration ran', () => {
    const old = new Database(':memory:');
    applySchemaMigrations(old);
    old.exec('ALTER TABLE guide_changes DROP COLUMN base_version');
    old.exec('ALTER TABLE event_participants DROP COLUMN note');
    const columns = (table) => old.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    expect(columns('guide_changes')).not.toContain('base_version');

    applySchemaMigrations(old);

    expect(columns('guide_changes')).toContain('base_version');
    expect(columns('event_participants')).toContain('note');
    expect(addMissingColumns(old)).toEqual([]);
  });
});

describe('week of an upload', () => {
  const friday = { submission_deadline_weekday: 5, submission_deadline_time: '09:30', submission_deadline_timezone: 'Asia/Kolkata' };
  const tokyoSunday = { submission_deadline_weekday: 0, submission_deadline_time: '23:00', submission_deadline_timezone: 'Asia/Tokyo' };

  it.each([
    ['a Friday deadline: Saturday belongs to the next week', '2026-12-26T12:00:00Z', friday, '2026-W53'],
    ['a Friday deadline: Thursday belongs to this week', '2026-12-31T12:00:00Z', friday, '2026-W53'],
    ['a zone ahead of UTC, over the new year', '2027-01-03T16:00:00Z', tokyoSunday, '2027-W01'],
    ['the default: Monday before 15:00 UTC still closes the old week', '2026-12-28T14:00:00Z', {}, '2026-W52'],
    ['the default: Monday evening stays with the closed week', '2026-12-28T20:00:00Z', {}, '2026-W52'],
    ['the default: Tuesday opens week 53', '2026-12-29T00:00:00Z', {}, '2026-W53'],
    ['the default: Friday 1 January is still week 53', '2027-01-01T12:00:00Z', {}, '2026-W53'],
  ])('%s', (_name, at, config, week) => {
    expect(submissionWeekAt(new Date(at), config)).toBe(week);
  });

  it('is open right after the weekly change', () => {
    const saturday = new Date('2026-12-26T12:00:00Z');
    expect(isSubmissionOpenAt(saturday, submissionWeekAt(saturday, friday), friday)).toBe(true);
  });
});

describe('the reward scheduler', () => {
  it('does not write a schedule that has not changed', async () => {
    const rewards = await import('./rewardDb.js');
    const schedule = rewards.createSchedule('g-1', {
      name: 'Weekly', recurrence_type: 'weekly', timezone: 'UTC', start_at: '2026-01-06T00:00:00Z',
      items: [{ name: 'Pack', quantity: 1, criteria: { conditions: [{ field: 'level', op: '>=', value: 1 }] } }],
    }, 'admin', 'admin');
    const now = new Date('2026-12-30T12:00:00Z');
    rewards.generateCampaignsForSchedule(schedule.id, 'g-1', { now });
    rewards.generateCampaignsForSchedule(schedule.id, 'g-1', { now });
    db.prepare('UPDATE reward_schedules SET updated_at = 1 WHERE id = ?').run(schedule.id);
    rewards.generateCampaignsForSchedule(schedule.id, 'g-1', { now });
    expect(db.prepare('SELECT updated_at FROM reward_schedules WHERE id = ?').get(schedule.id).updated_at).toBe(1);
  });
});

describe('the wiki index', () => {
  it('survives a renamed guide', async () => {
    db.prepare("INSERT INTO guide_pages (id, slug, title, category, content, version, status, created_by, created_by_name, created_at, updated_at) VALUES ('k1', 'k1', 'Old name', 'General', 'text', 1, 'published', 'a', 'a', 1, 1)").run();
    const { reindexWikiKnowledge } = await import('../services/knowledgeEngine.js');
    await reindexWikiKnowledge();
    db.prepare("UPDATE guide_pages SET title = 'New name' WHERE id = 'k1'").run();
    await reindexWikiKnowledge();
    expect(db.prepare("SELECT canonical_name FROM wiki_knowledge_entities WHERE id = 'entity_page_k1'").all().map((r) => r.canonical_name)).toEqual(['New name']);
  });
});

describe('the player list in Discord', () => {
  it('stays inside the size limits of an embed', () => {
    const fields = Array.from({ length: 12 }, (_, i) => ({ name: `Sect ${i} (15)`, value: 'x'.repeat(980), inline: false }));
    const pages = buildRosterPages(fields, 180);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flatMap((p) => p.fields)).toEqual(fields);
    for (const page of pages) {
      const size = page.title.length + (page.description || '').length + page.footer.text.length
        + page.fields.reduce((sum, f) => sum + f.name.length + f.value.length, 0);
      expect(size).toBeLessThanOrEqual(6000);
      expect(page.fields.length).toBeLessThanOrEqual(25);
    }
    expect(buildRosterPages([], 0)).toHaveLength(1);
  });
});
