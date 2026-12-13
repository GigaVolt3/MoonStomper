import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';
import {
  applySchemaMigrations,
  getSchemaVersion,
  getAppliedSchemaVersions,
  SCHEMA_MIGRATIONS,
  SCHEMA_VERSION,
  splitSqlStatements
} from './schema/index.js';

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-migrations-'));
  const file = path.join(dir, 'test.db');
  return { file, db: new Database(file) };
}

function tableNames(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all().map(r => r.name);
}

function failOn(real, pattern) {
  let fired = false;
  return new Proxy(real, {
    get(target, prop) {
      if (prop === 'exec') {
        return (sql) => {
          if (!fired && pattern.test(String(sql))) {
            fired = true;
            throw new Error('injected schema failure');
          }
          return target.exec(sql);
        };
      }
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}

describe('versioned schema migrations', () => {
  it('declares unique, increasing versions and a schema_migrations table', () => {
    const versions = SCHEMA_MIGRATIONS.map(m => m.version);
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
    expect(new Set(versions).size).toBe(versions.length);
    expect(SCHEMA_VERSION).toBe(versions[versions.length - 1]);
    for (const m of SCHEMA_MIGRATIONS) {
      expect(m.name).toBeTruthy();
      expect(typeof m.up).toBe('function');
    }
  });

  it('creates the full schema and records every version on a fresh database', () => {
    const { db } = tempDb();
    const result = applySchemaMigrations(db);

    expect(result.applied.map(m => m.version)).toEqual(SCHEMA_MIGRATIONS.map(m => m.version));
    expect(getSchemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(getAppliedSchemaVersions(db).map(r => r.name)).toEqual(SCHEMA_MIGRATIONS.map(m => m.name));

    const names = tableNames(db);
    for (const table of [
      'profiles', 'events', 'media_chunks', 'app_link_codes', 'user_presence',
      'user_notifications', 'user_personality', 'groq_model_catalog',
      'media_assets', 'wiki_knowledge_entities', 'event_role_audit_logs',
      'redeem_codes', 'code_usage', 'code_reports', 'code_sync_state', 'guild_code_channels', 'posted_codes',
      'schema_migrations'
    ]) {
      expect(names, `missing table ${table}`).toContain(table);
    }

    const chunkCols = db.prepare('PRAGMA table_info(media_chunks)').all();
    expect(chunkCols.map(c => c.name)).toEqual(['media_id', 'chunk_index', 'chunk_data']);
    expect(chunkCols.find(c => c.name === 'chunk_data')?.type).toBe('TEXT');

    const nocase = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_profiles_username_nocase'").get();
    expect(nocase?.name).toBe('idx_profiles_username_nocase');

    const guideCols = db.prepare('PRAGMA table_info(guide_pages)').all().map(c => c.name);
    expect(guideCols).toContain('is_pinned');
    const wikiMediaCols = db.prepare('PRAGMA table_info(wiki_media)').all().map(c => c.name);
    expect(wikiMediaCols).toEqual(expect.arrayContaining(['storage', 'data', 'width', 'height', 'duration_ms']));

    const eventIndexes = db.prepare('PRAGMA index_list(events)').all();
    const seriesIndex = eventIndexes.filter(i => i.name === 'idx_events_series_start');
    expect(seriesIndex).toHaveLength(1);
    expect(seriesIndex[0].unique).toBe(1);
    const matchIndexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='tournament_matches'").all().map(r => r.name);
    expect(matchIndexes).toContain('idx_tournament_matches_event');
    expect(matchIndexes).not.toContain('idx_tournament_matches_event_num');

    expect(db.prepare('PRAGMA integrity_check').get().integrity_check).toBe('ok');
    db.close();
  });

  it('defines max_lives and placement_mode in the initial events CREATE, not just via ALTER self-heal', () => {
    const { db } = tempDb();
    applySchemaMigrations(db);

    const createSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='events'").get()?.sql || '';
    expect(createSql).toMatch(/max_lives\s+INTEGER\s+DEFAULT\s+1/i);
    expect(createSql).toMatch(/placement_mode\s+TEXT\s+DEFAULT\s+'podium_only'/i);

    const eventCols = db.prepare('PRAGMA table_info(events)').all();
    expect(eventCols.filter(c => c.name === 'max_lives')).toHaveLength(1);
    expect(eventCols.filter(c => c.name === 'placement_mode')).toHaveLength(1);
    expect(eventCols.find(c => c.name === 'max_lives')).toMatchObject({ type: 'INTEGER' });
    expect(eventCols.find(c => c.name === 'placement_mode')).toMatchObject({ type: 'TEXT' });
    expect(String(eventCols.find(c => c.name === 'max_lives').dflt_value)).toContain('1');
    expect(String(eventCols.find(c => c.name === 'placement_mode').dflt_value)).toContain('podium_only');
    db.close();
  });

  it('is idempotent: a second run applies nothing and keeps the same schema', () => {
    const { db } = tempDb();
    applySchemaMigrations(db);
    const before = tableNames(db);

    const second = applySchemaMigrations(db);
    expect(second.applied).toEqual([]);
    expect(second.version).toBe(SCHEMA_VERSION);
    expect(tableNames(db)).toEqual(before);
    db.close();
  });

  it('adopts an existing pre-version database without losing data and adds missing columns', () => {
    const { db } = tempDb();
    db.exec(`
      CREATE TABLE profiles (
        user_id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        profile_data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE events (id TEXT PRIMARY KEY, guild_id TEXT, status TEXT, start_time INTEGER, name TEXT);
      CREATE TABLE user_notifications (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, category TEXT NOT NULL,
        title TEXT NOT NULL, message TEXT NOT NULL, data_json TEXT NOT NULL,
        is_read INTEGER DEFAULT 0, created_at INTEGER NOT NULL
      );
      CREATE TABLE guide_contributors (
        user_id TEXT PRIMARY KEY,
        page_id TEXT,
        approved_changes INTEGER DEFAULT 0,
        rejected_changes INTEGER DEFAULT 0,
        total_edits INTEGER DEFAULT 0,
        last_edit_time INTEGER
      );
      INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES ('u1', 'Alice', '{}', 1);
      INSERT INTO guide_contributors (user_id, page_id, total_edits) VALUES ('u1', 'page-1', 7);
    `);

    const result = applySchemaMigrations(db);
    expect(result.applied.map(m => m.version)).toEqual(SCHEMA_MIGRATIONS.map(m => m.version));
    expect(db.prepare('SELECT username FROM profiles WHERE user_id = ?').get('u1').username).toBe('Alice');

    const eventCols = db.prepare('PRAGMA table_info(events)').all().map(c => c.name);
    expect(eventCols).toContain('max_lives');
    expect(eventCols).toContain('placement_mode');
    expect(eventCols).toContain('series_id');

    const notifCols = db.prepare('PRAGMA table_info(user_notifications)').all().map(c => c.name);
    expect(notifCols).toEqual(expect.arrayContaining(['guild_id', 'channel_id', 'message_id']));

    const pk = db.prepare('PRAGMA table_info(guide_contributors)').all()
      .filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
    expect(pk).toEqual(['user_id', 'page_id']);
    expect(db.prepare('SELECT total_edits FROM guide_contributors WHERE user_id = ?').get('u1').total_edits).toBe(7);
    db.close();
  });

  it('rolls back a failing migration and never records it', () => {
    const { db } = tempDb();
    const handle = failOn(db, /CREATE TABLE IF NOT EXISTS wiki_templates/);

    expect(() => applySchemaMigrations(handle)).toThrow(/2_guide_wiki failed: .*injected schema failure/);
    expect(getSchemaVersion(db)).toBe(1);
    expect(getAppliedSchemaVersions(db).map(r => r.version)).toEqual([1]);
    expect(tableNames(db)).not.toContain('wiki_templates');
    db.close();
  });

  it('ignores comment-only SQL fragments when splitting statements', () => {
    expect(splitSqlStatements('-- just a note;\n-- second line;')).toEqual([]);
    expect(splitSqlStatements('-- note;\nCREATE TABLE x (id TEXT);')).toEqual(['CREATE TABLE x (id TEXT)']);
  });
});
