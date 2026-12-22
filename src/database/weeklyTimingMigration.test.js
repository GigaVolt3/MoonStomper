import { describe, it, expect } from 'vitest';
import Database from 'libsql';
import { migrateWeeklyRewardTiming, repairRewardCampaignOpensAt } from './schema/weeklyTiming.js';

function legacyDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE reward_schedules (
      id TEXT PRIMARY KEY,
      name TEXT,
      enabled INTEGER DEFAULT 1,
      recurrence_type TEXT NOT NULL DEFAULT 'none',
      recurrence_interval INTEGER DEFAULT 1,
      recurrence_weekdays_json TEXT DEFAULT '[]',
      monthly_day_of_month INTEGER,
      monthly_ordinal INTEGER,
      monthly_weekday INTEGER,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      start_at INTEGER NOT NULL,
      run_time TEXT,
      end_at INTEGER,
      max_occurrences INTEGER,
      occurrence_count INTEGER DEFAULT 0,
      last_generated_at INTEGER,
      next_run_at INTEGER,
      open_delay_hours REAL DEFAULT 0,
      duration_hours REAL,
      dataset_week_offset_weeks INTEGER DEFAULT -1,
      submission_deadline_weekday INTEGER DEFAULT 0,
      submission_deadline_time TEXT DEFAULT '18:00',
      submission_deadline_timezone TEXT DEFAULT 'UTC',
      auto_open INTEGER DEFAULT 0,
      snapshot_wait_mode TEXT DEFAULT 'wait',
      allow_multiple_rewards INTEGER DEFAULT 0,
      allow_waitlist INTEGER DEFAULT 1,
      reserve_expiry_hours REAL DEFAULT 24,
      promoted_confirm_hours REAL DEFAULT 2,
      confirm_received_required INTEGER DEFAULT 1,
      title_template TEXT,
      description_template TEXT,
      created_by TEXT,
      updated_by TEXT,
      created_at INTEGER,
      updated_at INTEGER
    );
    CREATE TABLE reward_campaigns (
      id TEXT PRIMARY KEY,
      guild_id TEXT,
      week_key TEXT,
      status TEXT,
      opens_at INTEGER,
      closes_at INTEGER,
      updated_at INTEGER
    );
  `);
  db.prepare(`
    INSERT INTO reward_schedules (
      id, name, recurrence_type, timezone, start_at, run_time, duration_hours,
      next_run_at, submission_deadline_weekday, submission_deadline_time,
      submission_deadline_timezone, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    's1', 'Repeating rewards', 'weekly', 'UTC',
    Date.parse('2026-12-20T18:01:00Z'), '18:01', 167.98,
    Date.parse('2026-12-20T18:01:00Z'), 0, '18:00', 'UTC', Date.now(),
  );
  db.prepare(`
    INSERT INTO reward_campaigns (id, guild_id, week_key, status, opens_at, closes_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('c1', 'g1', '2026-W50', 'open', Date.parse('2026-12-08T00:00:00Z'), Date.parse('2026-12-20T18:00:00Z'), Date.now());
  return db;
}

describe('weekly reward timing migration', () => {
  it('moves legacy Sunday 18:00 schedules to Tuesday 00:00 -> Monday 15:00', () => {
    const db = legacyDb();
    const result = migrateWeeklyRewardTiming(db, { now: new Date('2026-12-14T10:00:00Z') });
    const schedule = db.prepare('SELECT * FROM reward_schedules WHERE id = ?').get('s1');
    expect(result.schedules).toBe(1);
    expect(schedule.submission_deadline_weekday).toBe(1);
    expect(schedule.submission_deadline_time).toBe('15:00');
    expect(schedule.run_time).toBe('00:00');
    expect(schedule.duration_hours).toBe(159);
    expect(schedule.start_at).toBe(Date.parse('2026-12-15T00:00:00Z'));
    expect(schedule.next_run_at).toBe(Date.parse('2026-12-15T00:00:00Z'));
    const campaign = db.prepare('SELECT * FROM reward_campaigns WHERE id = ?').get('c1');
    expect(campaign.closes_at).toBe(Date.parse('2026-12-14T15:00:00Z'));
    expect(campaign.opens_at).toBe(Date.parse('2026-12-08T00:00:00Z'));
    db.close();
  });

  it('keeps Monday night in the closing week and starts the next cycle Tuesday', () => {
    const db = legacyDb();
    migrateWeeklyRewardTiming(db, { now: new Date('2026-12-14T21:00:00Z') });
    const schedule = db.prepare('SELECT * FROM reward_schedules WHERE id = ?').get('s1');
    // The new week (W51) begins Tuesday 15 Dec; the migrated repeat opens then.
    expect(schedule.start_at).toBe(Date.parse('2026-12-15T00:00:00Z'));
    expect(schedule.next_run_at).toBe(Date.parse('2026-12-15T00:00:00Z'));
    const campaign = db.prepare('SELECT * FROM reward_campaigns WHERE id = ?').get('c1');
    // Monday 21:00 is after the week's 15:00 deadline but still the closing
    // week; the round closes at that deadline instead of jumping to next week.
    expect(campaign.closes_at).toBe(Date.parse('2026-12-14T15:00:00Z'));
    db.close();
  });

  it('is idempotent and keeps non-weekly start times', () => {
    const db = legacyDb();
    db.prepare("UPDATE reward_schedules SET recurrence_type = 'daily', run_time = '09:00' WHERE id = 's1'").run();
    migrateWeeklyRewardTiming(db, { now: new Date('2026-12-14T10:00:00Z') });
    const first = db.prepare('SELECT * FROM reward_schedules WHERE id = ?').get('s1');
    expect(first.submission_deadline_weekday).toBe(1);
    expect(first.submission_deadline_time).toBe('15:00');
    expect(first.run_time).toBe('09:00');
    const second = migrateWeeklyRewardTiming(db, { now: new Date('2026-12-14T10:00:00Z') });
    expect(second.schedules).toBe(0);
    db.close();
  });

  it('repairs campaigns left with opens_at >= closes_at in a new idempotent pass', () => {
    const db = legacyDb();
    const closeMs = Date.parse('2026-12-14T15:00:00Z');
    const badOpenMs = Date.parse('2026-12-20T18:00:00Z');
    db.prepare(`
      INSERT INTO reward_campaigns (id, guild_id, week_key, status, opens_at, closes_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run('bad', 'g1', '2026-W51', 'open', badOpenMs, closeMs, 1);

    const first = repairRewardCampaignOpensAt(db);
    expect(first.campaigns).toBe(1);
    const fixed = db.prepare('SELECT opens_at, closes_at FROM reward_campaigns WHERE id = ?').get('bad');
    expect(fixed.opens_at).toBe(closeMs - 159 * 60 * 60 * 1000);
    expect(fixed.opens_at).toBeLessThan(fixed.closes_at);
    expect(repairRewardCampaignOpensAt(db).campaigns).toBe(0);

    const valid = db.prepare('SELECT opens_at FROM reward_campaigns WHERE id = ?').get('c1');
    expect(valid.opens_at).toBe(Date.parse('2026-12-08T00:00:00Z'));
    db.close();
  });

  it('updates an existing opens_at that would sit after the moved closes_at', () => {
    const db = legacyDb();
    const badOpenMs = Date.parse('2026-12-20T18:00:00Z');
    db.prepare('UPDATE reward_campaigns SET opens_at = ? WHERE id = ?').run(badOpenMs, 'c1');
    migrateWeeklyRewardTiming(db, { now: new Date('2026-12-14T10:00:00Z') });
    const c = db.prepare('SELECT opens_at, closes_at FROM reward_campaigns WHERE id = ?').get('c1');
    expect(c.closes_at).toBe(Date.parse('2026-12-14T15:00:00Z'));
    expect(c.opens_at).toBeLessThan(c.closes_at);
    db.close();
  });
});
