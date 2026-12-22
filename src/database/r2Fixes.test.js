import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-sync-'));
process.env.GITHUB_DB_LOCAL_DIR = path.join(tmpDir, 'store');
process.env.MEM_DB_PATH = path.join(tmpDir, 'memory.db');
process.env.MOONSTOMPER_BETA_CHAT_DB = path.join(tmpDir, 'beta-chat.db');
process.env.GITHUB_DB_REPO = 'owner/repo';
process.env.GITHUB_DB_TOKEN = 'ghp_test_token';
process.env.GITHUB_DB_BRANCH = 'main';
process.env.INSTANCE_PRIORITY = '1';

const gh = await import('./githubDbSync.js');
const memoryDb = await import('./memoryDb.js');
const dbMod = await import('./db.js');
const turso = await import('./turso.js');
const schema = await import('./schema/index.js');
const { createDatabaseZipFile } = await import('../utils/syncManager.js');

function writeJson(name, data) {
  const fp = path.join(tmpDir, name);
  fs.writeFileSync(fp, typeof data === 'string' ? data : JSON.stringify(data), 'utf8');
  return fp;
}

describe('SYNC-11 all-or-nothing table restore', () => {
  it('restores a table whose columns have calculated default values', () => {
    const db = new Database(':memory:');
    db.exec("CREATE TABLE d (id TEXT PRIMARY KEY, at INTEGER DEFAULT (strftime('%s','now') * 1000), day TEXT DEFAULT CURRENT_DATE, n INTEGER NOT NULL DEFAULT 5, note TEXT DEFAULT 'a b')");
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-def-')), 'd.json');
    fs.writeFileSync(file, '[\n{"id":"x"}\n]');
    gh.streamRestoreTableFiles(db, 'd', [file], { reconcileDeletions: true });
    expect(db.prepare('SELECT id, n, note FROM d').all()).toEqual([{ id: 'x', n: 5, note: 'a b' }]);
    expect(db.prepare("SELECT COUNT(*) c FROM sqlite_temp_master").get().c).toBe(0);
  });

  it('keeps old rows when a later shard fails', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE stage_t (id TEXT PRIMARY KEY, v TEXT)');
    db.prepare('INSERT INTO stage_t (id, v) VALUES (?, ?)').run('old', 'o');
    const p1 = writeJson('stage-1.json', [{ id: 'n1', v: 'a' }]);
    const p2 = writeJson('stage-2.json', '{not valid json');

    expect(() => gh.streamRestoreTableFiles(db, 'stage_t', [p1, p2], { reconcileDeletions: true })).toThrow();
    expect(db.prepare('SELECT id, v FROM stage_t').all()).toEqual([{ id: 'old', v: 'o' }]);

    const p2ok = writeJson('stage-2b.json', [{ id: 'n2', v: 'b' }]);
    const r = gh.streamRestoreTableFiles(db, 'stage_t', [p1, p2ok], { reconcileDeletions: true });
    expect(r.reconciled).toBe(1);
    expect(db.prepare('SELECT id FROM stage_t ORDER BY id').all().map(x => x.id)).toEqual(['n1', 'n2']);
    db.close();
  });

  it('deletes the last row only for an explicit valid empty array snapshot', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE empty_t (id TEXT PRIMARY KEY)');
    db.prepare("INSERT INTO empty_t VALUES ('a')").run();
    db.prepare("INSERT INTO empty_t VALUES ('b')").run();

    const blank = writeJson('blank.json', '\n');
    const rBlank = gh.streamRestoreTableFiles(db, 'empty_t', [blank], { reconcileDeletions: true });
    expect(rBlank.reconciled).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS c FROM empty_t').get().c).toBe(2);

    const empty = writeJson('empty.json', '[\n]');
    const rEmpty = gh.streamRestoreTableFiles(db, 'empty_t', [empty], { reconcileDeletions: true });
    expect(rEmpty.reconciled).toBe(2);
    expect(db.prepare('SELECT COUNT(*) AS c FROM empty_t').get().c).toBe(0);
    db.close();
  });
});

describe('SYNC-33 composite PK keys cannot collide', () => {
  it('does not treat two different composite rows as the same key', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE pk_t (k1 TEXT, k2 TEXT, v TEXT, PRIMARY KEY (k1, k2))');
    db.prepare('INSERT INTO pk_t VALUES (?, ?, ?)').run('a:::b', 'c', '1');
    db.prepare('INSERT INTO pk_t VALUES (?, ?, ?)').run('a', 'b:::c', '2');
    const seen = new Set([JSON.stringify(['a', 'b:::c'])]);
    expect(gh.deleteRowsMissingFromSnapshot(db, 'pk_t', ['k1', 'k2'], seen)).toBe(1);
    expect(db.prepare('SELECT k1, k2 FROM pk_t').all()).toEqual([{ k1: 'a', k2: 'b:::c' }]);
    db.close();
  });
});

describe('SYNC-23 parked guard override', () => {
  afterEach(() => { delete process.env.GHDB_ALLOW_SHRINK_TABLES; });

  it('allows a deliberate bulk delete only when the table is explicitly allowed', () => {
    expect(gh.evaluateExportGuard('r2_shrunk', 5, 100, 100)).toMatchObject({ code: 'shrunk' });
    process.env.GHDB_ALLOW_SHRINK_TABLES = 'r2_shrunk';
    expect(gh.evaluateExportGuard('r2_shrunk', 5, 100, 100)).toBeNull();
  });
});

describe('SYNC-36 dirty mark persistence', () => {
  it('writes dirty.json immediately when a table is marked dirty', () => {
    gh.markTableDirty('r2_dirty_tbl');
    const dirty = JSON.parse(fs.readFileSync(path.join(gh.LOCAL_STORE_DIR, 'dirty.json'), 'utf8'));
    expect(dirty).toContain('r2_dirty_tbl');
  });
});

describe('DB-20 / SYNC-28 SQL mutation parsing', () => {
  it('ignores string literals and matches ALTER TABLE', () => {
    expect(memoryDb.parseMutatedTableForDirty('ALTER TABLE foo ADD COLUMN bar TEXT')).toBe('foo');
    expect(memoryDb.parseMutatedTableForDirty("UPDATE foo SET note = 'to update bar'")).toBe('foo');
    expect(turso.parseMutatedTable("SELECT * FROM t WHERE note = 'to update foo'")).toBeNull();
    expect(turso.parseMutatedTable('ALTER TABLE `foo` ADD COLUMN bar TEXT')).toBe('foo');
  });
});

describe('DB-24 getGuildConfig is read-only', () => {
  it('returns a default without inserting a guild_config row until save', () => {
    memoryDb.initializeMemorySchemas();
    const cfg = dbMod.getGuildConfig('readonly-guild');
    expect(cfg).toEqual({ guild_id: 'readonly-guild', leave_channel_id: '' });
    const row = memoryDb.db.prepare('SELECT config_data FROM guild_config WHERE guild_id = ?').get('readonly-guild');
    expect(row).toBeUndefined();
    dbMod.saveGuildConfig('readonly-guild', { leave_channel_id: 'ch1' });
    const saved = memoryDb.db.prepare('SELECT config_data FROM guild_config WHERE guild_id = ?').get('readonly-guild');
    expect(JSON.parse(saved.config_data).leave_channel_id).toBe('ch1');
  });
});

describe('DB-16 unique identity', () => {
  it('rejects duplicates of the same name or UID in another spelling', () => {
    memoryDb.initializeMemorySchemas();
    dbMod.saveProfile('r2-u1', { game_username: 'Volt-Z', game_uid: '19608928' }, 'one');
    expect(() => dbMod.saveProfile('r2-u2', { game_uid: 19608928 }, 'two')).toThrow(/already registered/);
    expect(() => dbMod.saveProfile('r2-u2', { game_username: 'VOLT Z' }, 'two')).toThrow(/already registered/);
  });
});

describe('DB-25 explicit dirty marks for write helpers', () => {
  it('marks welcome_dm_sent dirty even without relying on statement proxy hooks', () => {
    memoryDb.initializeMemorySchemas();
    dbMod.markDmSent('r2-dm-user');
    const dirty = JSON.parse(fs.readFileSync(path.join(gh.LOCAL_STORE_DIR, 'dirty.json'), 'utf8'));
    expect(dirty).toContain('welcome_dm_sent');
  });
});

describe('DB-26 additive secondary indexes', () => {
  it('creates missing indexes and removes the redundant beta_channel_reads index', () => {
    const db = new Database(':memory:');
    schema.applySchemaMigrations(db);
    const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(r => r.name));
    for (const idx of [
      'idx_chat_history_timestamp',
      'idx_image_descriptions_created_at',
      'idx_reward_audit_claim_action_created',
      'idx_reward_schedule_items_schedule_guild',
      'idx_wiki_page_relations_from',
      'idx_wiki_page_relations_to',
      'idx_wiki_knowledge_proposals_page_status',
      'idx_wiki_evidence_log_proposal',
    ]) {
      expect(names.has(idx), idx).toBe(true);
    }
    expect(names.has('idx_beta_channel_reads_user')).toBe(false);
    db.close();
  });
});

describe('SYNC-25 portable database zip backup', () => {
  it('creates a standard ZIP archive without powershell', async () => {
    const src = path.join(tmpDir, 'zip_source.db');
    fs.writeFileSync(src, Buffer.from('SQLite format 3\0 test backup bytes'));
    const prev = process.env.MEM_DB_PATH;
    process.env.MEM_DB_PATH = src;
    try {
      const zipPath = await createDatabaseZipFile();
      const buf = fs.readFileSync(zipPath);
      expect(buf.subarray(0, 4).toString('hex')).toBe('504b0304');
      expect(buf.includes(Buffer.from('zip_source.db'))).toBe(true);
      expect(buf.includes(Buffer.from('SQLite format 3'))).toBe(true);
      fs.unlinkSync(zipPath);
    } finally {
      process.env.MEM_DB_PATH = prev;
    }
  });
});

describe('SYNC-20 streaming blob upload', () => {
  it('uploads the same base64 content through the chunked encoder', async () => {
    const file = path.join(tmpDir, 'blob.bin');
    const raw = Buffer.from('hello streaming blob upload '.repeat(500));
    fs.writeFileSync(file, raw);
    let sentBody = null;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      sentBody = JSON.parse(init.body);
      return { ok: true, status: 201, headers: { get: () => null }, json: async () => ({ sha: 'sha-test' }) };
    };
    try {
      const sha = await gh.uploadGithubBlobFile(file);
      expect(sha).toBe('sha-test');
      expect(sentBody.encoding).toBe('base64');
      expect(sentBody.content).toBe(raw.toString('base64'));
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
