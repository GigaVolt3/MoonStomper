import { describe, it, expect } from 'vitest';
import Database from 'libsql';
import { memoryDbHasUserRows, restoreChildResultOk } from './memoryDb.js';

describe('memoryDbHasUserRows (boot restore gate)', () => {
  it('treats a schema-only DB as empty even though schema_migrations has rows', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE schema_migrations (version INTEGER, name TEXT, applied_at INTEGER)');
    db.exec("INSERT INTO schema_migrations VALUES (1, 'init', 1)");
    db.exec('CREATE TABLE events (id TEXT PRIMARY KEY)');
    db.exec('CREATE TABLE system_stats (k TEXT PRIMARY KEY, v TEXT)');
    db.exec("INSERT INTO system_stats VALUES ('boot', '1')");
    expect(memoryDbHasUserRows(db)).toBe(false);
  });

  it('reports data once any non-core table has a row', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE events (id TEXT PRIMARY KEY)');
    db.exec("INSERT INTO events VALUES ('e1')");
    expect(memoryDbHasUserRows(db)).toBe(true);
  });

  it('still restores when only everyday rows exist after a start without data', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE events (id TEXT PRIMARY KEY)');
    db.exec('CREATE TABLE guild_config (guild_id TEXT PRIMARY KEY)');
    db.exec("INSERT INTO guild_config VALUES ('g1')");
    db.exec('CREATE TABLE chat_history (id INTEGER PRIMARY KEY)');
    db.exec('INSERT INTO chat_history VALUES (1)');
    expect(memoryDbHasUserRows(db)).toBe(false);
  });

  it('treats a partial restore result as not fully restored', () => {
    expect(restoreChildResultOk({ success: true })).toBe(true);
    expect(restoreChildResultOk({ success: true, partial: true })).toBe(false);
    expect(restoreChildResultOk({ success: false })).toBe(false);
    expect(restoreChildResultOk(null)).toBe(false);
  });
});
