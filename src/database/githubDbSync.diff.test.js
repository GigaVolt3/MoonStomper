import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'libsql';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  syncTableDiffSmart,
  applyIncrementalGitDiff
} from './githubDbSync.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('Git Diff Smart Database Sync & Primary Key Reconciliation', () => {
  let db;

  beforeEach(() => {

    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE profiles (
        user_id TEXT PRIMARY KEY,
        name TEXT,
        level INTEGER
      );
      CREATE TABLE events (
        id TEXT PRIMARY KEY,
        title TEXT,
        status TEXT
      );
    `);
  });

  it('smartly adds new rows and updates existing records', () => {

    db.prepare('INSERT INTO profiles (user_id, name, level) VALUES (?, ?, ?)').run('u1', 'Alice', 10);
    db.prepare('INSERT INTO profiles (user_id, name, level) VALUES (?, ?, ?)').run('u2', 'Bob', 20);


    const incomingRows = [
      { user_id: 'u1', name: 'Alice Grandmaster', level: 99 },
      { user_id: 'u2', name: 'Bob', level: 20 },
      { user_id: 'u3', name: 'Charlie', level: 50 }
    ];

    syncTableDiffSmart(db, 'profiles', incomingRows);

    const all = db.prepare('SELECT * FROM profiles ORDER BY user_id ASC').all();
    expect(all).toHaveLength(3);
    expect(all[0]).toEqual({ user_id: 'u1', name: 'Alice Grandmaster', level: 99 });
    expect(all[1]).toEqual({ user_id: 'u2', name: 'Bob', level: 20 });
    expect(all[2]).toEqual({ user_id: 'u3', name: 'Charlie', level: 50 });
  });

  it('smartly deletes records removed in the remote Git version without wiping the table', () => {

    db.prepare('INSERT INTO profiles (user_id, name, level) VALUES (?, ?, ?)').run('u1', 'Alice', 10);
    db.prepare('INSERT INTO profiles (user_id, name, level) VALUES (?, ?, ?)').run('u2', 'Bob', 20);
    db.prepare('INSERT INTO profiles (user_id, name, level) VALUES (?, ?, ?)').run('u3', 'Charlie', 30);


    const incomingRows = [
      { user_id: 'u1', name: 'Alice', level: 10 },
      { user_id: 'u3', name: 'Charlie', level: 30 }
    ];

    syncTableDiffSmart(db, 'profiles', incomingRows);

    const all = db.prepare('SELECT * FROM profiles ORDER BY user_id ASC').all();
    expect(all).toHaveLength(2);
    expect(all.map(r => r.user_id)).toEqual(['u1', 'u3']);
  });

  it('applies incremental Git diff to only modified tables and ignores untouched tables', async () => {

    db.prepare('INSERT INTO events (id, title, status) VALUES (?, ?, ?)').run('ev_1', 'Old Tournament', 'ended');
    db.prepare('INSERT INTO profiles (user_id, name, level) VALUES (?, ?, ?)').run('u1', 'Untouched Alice', 50);



    const testStoreDir = path.join(__dirname, '.github_db_store.diff_test');
    const tablesDir = path.join(testStoreDir, 'tables');
    fs.mkdirSync(tablesDir, { recursive: true });


    const newEvents = [
      { id: 'ev_1', title: 'Grand Wuxia Tournament 2026', status: 'active' },
      { id: 'ev_2', title: 'Sect Battle', status: 'upcoming' }
    ];
    fs.writeFileSync(path.join(tablesDir, 'events.json'), JSON.stringify(newEvents), 'utf8');


    const mockGit = {
      diffSummary: vi.fn().mockResolvedValue({
        files: [
          { file: 'tables/events.json', changes: 2, insertions: 2, deletions: 0 }
        ]
      })
    };

    const res = await applyIncrementalGitDiff(mockGit, 'commit_sha_001', 'commit_sha_002', db, [], testStoreDir);
    expect(res.success).toBe(true);
    expect(res.tablesRestored).toBe(1);
    expect(res.totalRows).toBe(2);
    expect(res.diffUsed).toBe(true);


    const updatedEvents = db.prepare('SELECT * FROM events ORDER BY id ASC').all();
    expect(updatedEvents).toHaveLength(2);
    expect(updatedEvents[0].title).toBe('Grand Wuxia Tournament 2026');
    expect(updatedEvents[1].id).toBe('ev_2');


    const profiles = db.prepare('SELECT * FROM profiles').all();
    expect(profiles).toHaveLength(1);
    expect(profiles[0].name).toBe('Untouched Alice');


    try {
      fs.rmSync(testStoreDir, { recursive: true, force: true });
    } catch {}
  });
});
