import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';
import {
  fileHasConflictMarkers,
  recoverConflictedTableJson,
  parseTableJsonWithRecovery,
  healWorktreeFileIfConflicted,
  restoreFromGithubStructured,
} from './githubDbSync.js';

const __tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ghdb-conflict-'));
const b64 = (s) => Buffer.from(s).toString('base64');

const OURS = '[\n  {"user_id": "u1"},\n  {"user_id": "u2"}\n]';
const THEIRS = '[\n  {"user_id": "u2"},\n  {"user_id": "u3"}\n]';
const CONFLICTED = `<<<<<<< HEAD\n${OURS}\n=======\n${THEIRS}\n>>>>>>> b7d300d\n`;

describe('githubDbSync — git conflict recovery (2026-09-29 discord_users)', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.GITHUB_DB_REPO = 'owner/repo';
    process.env.GITHUB_DB_TOKEN = 'ghp_mock_token_12345';
    process.env.GITHUB_DB_BRANCH = 'main';
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('fileHasConflictMarkers detects real marker lines, ignores mid-line text', () => {
    const bad = path.join(__tmpRoot, 'bad.json');
    fs.writeFileSync(bad, CONFLICTED);
    expect(fileHasConflictMarkers(bad)).toBe(true);

    const clean = path.join(__tmpRoot, 'clean.json');
    fs.writeFileSync(clean, JSON.stringify([{ user_id: 'u1' }]));
    expect(fileHasConflictMarkers(clean)).toBe(false);


    const tricky = path.join(__tmpRoot, 'tricky.json');
    fs.writeFileSync(tricky, JSON.stringify([{ msg: 'a <<<<<<< b ======= c >>>>>>> d' }]));
    expect(fileHasConflictMarkers(tricky)).toBe(false);

    expect(fileHasConflictMarkers(path.join(__tmpRoot, 'missing.json'))).toBe(false);
  });

  it('recoverConflictedTableJson unions both sides without data loss', () => {
    const rec = recoverConflictedTableJson(CONFLICTED, 'discord_users');
    expect(rec.ours).toBe(2);
    expect(rec.theirs).toBe(2);
    expect(rec.rows).toHaveLength(3);
    const ids = rec.rows.map((r) => r.user_id).sort();
    expect(ids).toEqual(['u1', 'u2', 'u3']);
  });

  it('recoverConflictedTableJson falls back to the parseable side', () => {
    const oneSided = `<<<<<<< HEAD\n${OURS}\n=======\nnot json at all\n>>>>>>> abc1234\n`;
    const rec = recoverConflictedTableJson(oneSided, 't');
    expect(rec.rows).toHaveLength(2);
  });

  it('recoverConflictedTableJson throws when neither side parses', () => {
    const garbage = '<<<<<<< HEAD\n{{{nope\n=======\n}}}alsono\n>>>>>>> abc1234\n';
    expect(() => recoverConflictedTableJson(garbage, 't')).toThrow(/unrecoverable/);
  });

  it('parseTableJsonWithRecovery parses clean files and recovers conflicted ones', () => {
    const clean = parseTableJsonWithRecovery(JSON.stringify([{ a: 1 }]), 't');
    expect(clean.rows).toEqual([{ a: 1 }]);
    expect(clean.recovered).toBeNull();

    const rec = parseTableJsonWithRecovery(CONFLICTED, 'discord_users');
    expect(rec.rows).toHaveLength(3);
    expect(rec.recovered.ours).toBe(2);


    expect(() => parseTableJsonWithRecovery('{oops', 't')).toThrow();
  });

  it('healWorktreeFileIfConflicted upserts the union into the local DB', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t (user_id TEXT PRIMARY KEY, v INTEGER)');
    db.prepare('INSERT INTO t (user_id, v) VALUES (?, ?)').run('u1', 1);

    const oursFile = '[{"user_id": "u1", "v": 1}]';
    const theirsFile = '[{"user_id": "u1", "v": 1}, {"user_id": "u2", "v": 2}]';
    const fp = path.join(__tmpRoot, 't.json');
    fs.writeFileSync(fp, `<<<<<<< HEAD\n${oursFile}\n=======\n${theirsFile}\n>>>>>>> abc1234\n`);

    const res = healWorktreeFileIfConflicted(db, fp, 't');
    expect(res.healed).toBe(true);
    expect(res.rows).toBe(2);
    const rows = db.prepare('SELECT user_id FROM t ORDER BY user_id').all();
    expect(rows.map((r) => r.user_id)).toEqual(['u1', 'u2']);
    db.close();
  });

  it('healWorktreeFileIfConflicted is a no-op for clean or missing files', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t (id TEXT)');
    const clean = path.join(__tmpRoot, 'clean2.json');
    fs.writeFileSync(clean, '[{"id":"a"}]');
    expect(healWorktreeFileIfConflicted(db, clean, 't')).toEqual({ healed: false });
    expect(healWorktreeFileIfConflicted(db, path.join(__tmpRoot, 'nope.json'), 't')).toEqual({ healed: false });
    db.close();
  });

  it('restore recovers a conflicted table instead of reporting failure (discord_users 2026-09-29)', async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64('CREATE TABLE discord_users (user_id TEXT);') }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ([{ name: 'discord_users.json' }]) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64(CONFLICTED) }) });

    const runs = [];
    const mockDb = {
      exec: vi.fn(),
      transaction: vi.fn((cb) => () => cb()),
      prepare: vi.fn().mockReturnValue({ run: vi.fn((...args) => { runs.push(args); }) }),
    };

    const res = await restoreFromGithubStructured(mockDb, [], { ensureRepo: async () => { throw new Error('no git cache in test'); } });
    expect(res.success).toBe(true);
    expect(res.partial).toBeUndefined();
    expect(res.failedTables).toBeUndefined();
    expect(res.tablesRestored).toBe(1);
    expect(res.totalRows).toBe(3);

    expect(runs).toHaveLength(3);
  });
});
