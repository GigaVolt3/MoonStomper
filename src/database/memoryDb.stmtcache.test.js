import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';

const dbPath = path.join(os.tmpdir(), `memorydb-stmtcache-${process.pid}-${Date.now()}.db`);
process.env.MEM_DB_PATH = dbPath;
process.env.MOONSTOMPER_DISABLE_AUTO_SYNC = 'true';

let mod;
let db;

beforeAll(async () => {
  mod = await import('./memoryDb.js');
  db = mod.db;
  db.exec('CREATE TABLE IF NOT EXISTS stmt_cache_test (id INTEGER PRIMARY KEY, name TEXT)');
  db.exec('DELETE FROM stmt_cache_test');
  db.prepare('INSERT INTO stmt_cache_test (id, name) VALUES (?, ?)').run(1, 'alpha');
  db.prepare('INSERT INTO stmt_cache_test (id, name) VALUES (?, ?)').run(2, 'beta');
});

afterAll(async () => {
  try { await mod?.closeDb?.(); } catch {}
  try { fs.unlinkSync(dbPath); } catch {}
  try { fs.unlinkSync(dbPath + '-wal'); } catch {}
  try { fs.unlinkSync(dbPath + '-shm'); } catch {}
});

describe('memoryDb statement cache modes', () => {
  it('pluck does not mutate shared cached statement', () => {
    const sql = 'SELECT name FROM stmt_cache_test WHERE id = ?';
    expect(db.prepare(sql).pluck().get(1)).toBe('alpha');
    expect(db.prepare(sql).get(1)).toMatchObject({ name: 'alpha' });
    expect(db.prepare(sql).all(2).map(r => r.name)).toEqual(['beta']);
  });

  it('raw does not mutate shared cached statement', () => {
    const sql = 'SELECT id, name FROM stmt_cache_test WHERE id = ?';
    const rawRow = db.prepare(sql).raw().get(1);
    expect(Array.isArray(rawRow)).toBe(true);
    expect(rawRow[1]).toBe('alpha');
    expect(db.prepare(sql).get(1)).toMatchObject({ id: 1, name: 'alpha' });
  });

  it('pluck() returns a new proxy and does not leak to parent', () => {
    const sql = 'SELECT id, name FROM stmt_cache_test WHERE id = ?';
    const stmt = db.prepare(sql);
    const plucked = stmt.pluck();
    expect(plucked.get(1)).toBe(1);
    expect(stmt.get(1)).toMatchObject({ id: 1, name: 'alpha' });
    expect(plucked.get(2)).toBe(2);
    expect(stmt.all(1)).toEqual([expect.objectContaining({ id: 1, name: 'alpha' })]);
  });

  it('pluck returns the whole Buffer for a BLOB column', () => {
    const expected = Buffer.from([0x01, 0x02, 0x03]);
    const value = db.prepare("SELECT X'010203' AS blob_value").pluck().get();
    expect(Buffer.isBuffer(value)).toBe(true);
    expect(value.equals(expected)).toBe(true);
  });

  it('mode proxy works after reopenMemoryDb', () => {
    const sql = 'SELECT name FROM stmt_cache_test WHERE id = ?';
    const plucked = db.prepare(sql).pluck();
    mod.reopenMemoryDb();
    expect(plucked.get(1)).toBe('alpha');
    expect(db.prepare(sql).get(1)).toMatchObject({ name: 'alpha' });
  });
});

describe('memoryDb statement iteration reentrancy', () => {
  it('allows re-running same SQL while iterating', () => {
    const sql = 'SELECT id, name FROM stmt_cache_test WHERE id >= ? ORDER BY id';
    const seen = [];
    for (const row of db.prepare(sql).iterate(1)) {
      seen.push(row.id);
      const all = db.prepare(sql).all(1);
      expect(all.map(r => r.id)).toEqual([1, 2]);
      const one = db.prepare(sql).get(1);
      expect(one.id).toBe(1);
    }
    expect(seen).toEqual([1, 2]);
  });

  it('allows nested iterate on a mode proxy', () => {
    const sql = 'SELECT id FROM stmt_cache_test WHERE id >= ? ORDER BY id';
    const stmt = db.prepare(sql).pluck();
    const outer = [];
    const inner = [];
    for (const id of stmt.iterate(1)) {
      outer.push(id);
      for (const nestedId of stmt.iterate(1)) {
        inner.push(nestedId);
      }
    }
    expect(outer).toEqual([1, 2]);
    expect(inner).toEqual([1, 2, 1, 2]);
  });
});
