import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';
import { streamRestoreTableFile, RESTORE_LIMITS } from './githubDbSync.js';

function makeTableFile(rows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghdb-stream-'));
  const fp = path.join(dir, 't.json');
  const fd = fs.openSync(fp, 'w');
  fs.writeSync(fd, '[\n');
  rows.forEach((r, i) => fs.writeSync(fd, (i ? ',\n' : '') + '  ' + JSON.stringify(r)));
  fs.writeSync(fd, '\n]');
  fs.closeSync(fd);
  return fp;
}

describe('streamRestoreTableFile bounded restore', () => {
  it('adds columns the snapshot has but a stale schema.sql table lacks', () => {
    const rows = [
      { id: 'e1', title: 'Cup', team_mode: 'fixed' },
      { id: 'e2', title: 'GVG', team_mode: 'random' },
    ];
    const fp = makeTableFile(rows);
    const db = new Database(':memory:');
    db.exec('CREATE TABLE events (id TEXT PRIMARY KEY, title TEXT)');
    const r = streamRestoreTableFile(db, 'events', fp);
    expect(r.rows).toBe(2);
    expect(db.prepare('SELECT team_mode FROM events WHERE id=?').get('e1').team_mode).toBe('fixed');
  });

  it('restores rows in batches without whole-file parse', () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({ id: `u${i}`, v: i, s: 'x'.repeat(50) }));
    const fp = makeTableFile(rows);
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t (id TEXT, v INTEGER, s TEXT)');
    const r = streamRestoreTableFile(db, 't', fp, { maxRecordsPerBatch: 200 });
    expect(r.rows).toBe(1200);
    expect(r.batches).toBe(6);
    expect(db.prepare('SELECT COUNT(*) AS c FROM t').get().c).toBe(1200);
    expect(RESTORE_LIMITS.maxConcurrentTables).toBe(1);
  });

  it('keeps letters and emoji that fall on a read boundary', () => {
    // The file is read 1 MiB at a time. Every offset in a run of 3- and 4-byte
    // characters longer than one block is covered, so some straddle the boundary.
    const rows = ['', 'a', 'aa'].map((pad, i) => ({ id: `k${i}`, s: pad + '燕🌙'.repeat(200_000) }));
    const fp = makeTableFile(rows);
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t (id TEXT PRIMARY KEY, s TEXT)');
    streamRestoreTableFile(db, 't', fp);
    for (const row of rows) {
      const got = db.prepare('SELECT s FROM t WHERE id = ?').get(row.id).s;
      expect(got.includes('\uFFFD'), row.id).toBe(false);
      expect(got === row.s, row.id).toBe(true);
    }
  });

  it('handles rows with braces/quotes/escapes inside strings', () => {
    const rows = [
      { id: 'a', v: '}{ "tricky": true, "q": "\\"hi\\"" }' },
      { id: 'b', v: 'line\nbreak }{ more' },
    ];
    const fp = makeTableFile(rows);
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t2 (id TEXT, v TEXT)');
    const r = streamRestoreTableFile(db, 't2', fp);
    expect(r.rows).toBe(2);
    expect(db.prepare('SELECT v AS v FROM t2 WHERE id=?').get('a').v).toBe(rows[0].v);
  });

  it('handles compact single-line arrays (legacy snapshots)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghdb-stream-'));
    const fp = path.join(dir, 'compact.json');
    fs.writeFileSync(fp, JSON.stringify([{ id: 'a', v: 1 }, { id: 'b', v: 2 }]));
    const db = new Database(':memory:');
    db.exec('CREATE TABLE c (id TEXT, v INTEGER)');
    const r = streamRestoreTableFile(db, 'c', fp);
    expect(r.rows).toBe(2);
    expect(db.prepare('SELECT COUNT(*) AS c FROM c').get().c).toBe(2);
  });

  it('handles multi-line pretty-printed rows via bounded accumulation', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghdb-stream-'));
    const fp = path.join(dir, 'pretty.json');
    fs.writeFileSync(fp, '[\n  {\n    "id": "a",\n    "v": 1\n  },\n  {\n    "id": "b",\n    "v": 2\n  }\n]');
    const db = new Database(':memory:');
    db.exec('CREATE TABLE p (id TEXT, v INTEGER)');
    const r = streamRestoreTableFile(db, 'p', fp);
    expect(r.rows).toBe(2);
    expect(db.prepare('SELECT v AS v FROM p WHERE id=?').get('b').v).toBe(2);
  });

  it('respects maxBatchBytes by splitting into more batches', () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: `k${i}`, pad: 'z'.repeat(5000) }));
    const fp = makeTableFile(rows);
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t3 (id TEXT, pad TEXT)');
    const r = streamRestoreTableFile(db, 't3', fp, { maxRecordsPerBatch: 1000, maxBatchBytes: 10 * 1024 });
    expect(r.rows).toBe(20);
    expect(r.batches).toBeGreaterThan(1);
  });
});

describe('streamRestoreTableFile preferLocal merge (locally modified tables)', () => {
  it('adds remote-only rows but keeps local rows and never deletes', () => {
    const fp = makeTableFile([
      { id: 'a', v: 'remote-old' },
      { id: 'b', v: 'remote-only' },
    ]);
    const db = new Database(':memory:');
    db.exec('CREATE TABLE m (id TEXT PRIMARY KEY, v TEXT)');
    db.prepare('INSERT INTO m (id, v) VALUES (?, ?)').run('a', 'local-new');
    db.prepare('INSERT INTO m (id, v) VALUES (?, ?)').run('c', 'local-only');

    const r = streamRestoreTableFile(db, 'm', fp, { preferLocal: true, reconcileDeletions: true });

    expect(r.skipped).toBeFalsy();
    const rows = Object.fromEntries(db.prepare('SELECT id, v FROM m').all().map(x => [x.id, x.v]));
    expect(rows).toEqual({ a: 'local-new', b: 'remote-only', c: 'local-only' });
  });

  it('skips tables without a primary key instead of duplicating rows', () => {
    const fp = makeTableFile([{ id: 'a', v: 'x' }]);
    const db = new Database(':memory:');
    db.exec('CREATE TABLE nopk (id TEXT, v TEXT)');
    db.prepare('INSERT INTO nopk (id, v) VALUES (?, ?)').run('a', 'x');

    const r = streamRestoreTableFile(db, 'nopk', fp, { preferLocal: true });

    expect(r).toMatchObject({ rows: 0, skipped: true });
    expect(db.prepare('SELECT COUNT(*) AS c FROM nopk').get().c).toBe(1);
  });
});
