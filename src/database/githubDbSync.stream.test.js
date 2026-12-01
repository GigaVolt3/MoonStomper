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
