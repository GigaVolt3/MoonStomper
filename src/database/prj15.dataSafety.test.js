import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';



const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'prj15-'));
process.env.MOONSTOMPER_BETA_CHAT_DB = path.join(tmpRoot, 'beta-chat.db');


const gitState = { staged: new Set(), pushes: 0, commits: 0, rawCalls: [], pushArgs: [] };
vi.mock('simple-git', () => {
  const git = {
    fetch: async () => ({}),
    pull: async () => ({}),
    reset: async () => ({}),
    add: async (paths) => { for (const p of [].concat(paths)) gitState.staged.add(String(p)); },
    status: async () => ({ files: [...gitState.staged], staged: [...gitState.staged] }),
    commit: async () => { gitState.commits++; },
    push: async (...args) => { gitState.pushes++; gitState.pushArgs.push(args); },
    revparse: async () => 'prj15sha',
    raw: async (args) => { gitState.rawCalls.push(args); return {}; },
    clone: async () => ({}),
    init: async () => ({}),
    addRemote: async () => ({}),
    addConfig: async () => ({}),
    remote: async () => ({}),
    checkout: async () => ({}),
    checkoutLocalBranch: async () => ({}),
    diffSummary: async () => ({ files: [] })
  };
  return { default: () => git, simpleGit: () => git };
});

const {
  streamRestoreTableFile,
  deleteRowsMissingFromSnapshot,
  evaluateExportGuard,
  shouldReconcileTable,
  markTablesRestoreFailed,
  resetExportGuardState,
  pushTablesToGithub,
  saveAllGithubTables,
  EXPORT_GUARD,
  LOCAL_STORE_DIR
} = await import('./githubDbSync.js');
const { BETA_TABLE, getBetaDb } = await import('./betaChatDb.js');
const { isDbLocked } = await import('../utils/dbLock.js');
const { createLocalDbGzipBuffer, applyDbGzipBuffer } = await import('./p2pSync.js');

function makeTableFile(rows, name = 'rows.json') {
  const fp = path.join(tmpRoot, name);
  const fd = fs.openSync(fp, 'w');
  fs.writeSync(fd, '[\n');
  rows.forEach((r, i) => fs.writeSync(fd, (i ? ',\n' : '') + '  ' + JSON.stringify(r)));
  fs.writeSync(fd, '\n]');
  fs.closeSync(fd);
  return fp;
}

function betaRows(from, to) {
  const out = [];
  for (let i = from; i < to; i++) {
    out.push({
      id: i + 1,
      guild_id: 'g1',
      channel_id: 'c1',
      message_id: String(100000 + i),
      author_id: 'u1',
      username: 'tester',
      content: `message ${i}`,
      created_at: 1700000000000 + i
    });
  }
  return out;
}

beforeEach(() => {
  gitState.staged.clear();
  gitState.pushes = 0;
  gitState.commits = 0;
  gitState.rawCalls = [];
  gitState.pushArgs = [];
  resetExportGuardState();

  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network disabled in tests'); }));
});

describe('PRJ-15 #1 — beta sidecar restore is not truncated per batch', () => {
  it('restores 1200 rows across 6 batches and keeps all 1200', () => {
    const sidecar = getBetaDb();
    sidecar.prepare(`DELETE FROM ${BETA_TABLE}`).run();

    sidecar.prepare(`INSERT INTO ${BETA_TABLE}
      (guild_id, channel_id, message_id, author_id, username, content, created_at)
      VALUES ('g1','c1','stale-id','u9','ghost','gone',1)`).run();

    const fp = makeTableFile(betaRows(0, 1200), 'beta-1200.json');
    const scratch = new Database(':memory:');
    const r = streamRestoreTableFile(scratch, BETA_TABLE, fp, { maxRecordsPerBatch: 200 });
    scratch.close();

    expect(r.rows).toBe(1200);
    expect(r.batches).toBe(6);
    const count = sidecar.prepare(`SELECT COUNT(*) AS c FROM ${BETA_TABLE}`).get().c;
    expect(count).toBe(1200);
    expect(sidecar.prepare(`SELECT 1 FROM ${BETA_TABLE} WHERE message_id='stale-id'`).get()).toBeUndefined();
    expect(sidecar.prepare(`SELECT 1 FROM ${BETA_TABLE} WHERE message_id='100000'`).get()).toBeTruthy();
    expect(sidecar.prepare(`SELECT 1 FROM ${BETA_TABLE} WHERE message_id='101199'`).get()).toBeTruthy();
  });

  it('never wipes the mirror when the snapshot file is empty', () => {
    const sidecar = getBetaDb();
    sidecar.prepare(`DELETE FROM ${BETA_TABLE}`).run();
    sidecar.prepare(`INSERT INTO ${BETA_TABLE}
      (guild_id, channel_id, message_id, author_id, username, content, created_at)
      VALUES ('g1','c1','keep-me','u1','a','hi',1)`).run();

    const empty = path.join(tmpRoot, 'beta-empty.json');
    fs.writeFileSync(empty, '[\n\n]');
    const scratch = new Database(':memory:');
    streamRestoreTableFile(scratch, BETA_TABLE, empty);
    scratch.close();

    expect(sidecar.prepare(`SELECT COUNT(*) AS c FROM ${BETA_TABLE}`).get().c).toBe(1);
  });
});

describe('PRJ-15 #2 — export guard refuses destructive snapshots', () => {
  function makeDb(table, rows, extraTables = []) {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE ${table} (id TEXT PRIMARY KEY, v TEXT)`);
    for (const r of rows) db.prepare(`INSERT INTO ${table} (id, v) VALUES (?, ?)`).run(r.id, r.v);
    for (const t of extraTables) db.exec(`CREATE TABLE ${t} (id TEXT PRIMARY KEY, v TEXT)`);
    return db;
  }

  function writeRemote(table, rows) {
    const dir = path.join(LOCAL_STORE_DIR, 'tables');
    fs.mkdirSync(dir, { recursive: true });
    const fp = path.join(dir, `${table}.json`);
    fs.writeFileSync(fp, JSON.stringify(rows, null, 2));
    return fp;
  }

  it('refuses a table that is empty locally while the remote copy has rows', async () => {
    const table = 'prj15_emptied';
    const remote = writeRemote(table, [{ id: 'a', v: '1' }, { id: 'b', v: '2' }]);
    const before = fs.readFileSync(remote, 'utf8');
    const db = makeDb(table, []);

    const res = await saveAllGithubTables(db);
    db.close();

    expect(res.success).toBe(false);
    expect(res.reason).toBe('export_guard');
    expect(res.guardedTables.map(g => g.table)).toContain(table);
    expect(res.guardedTables.find(g => g.table === table).code).toBe('emptied');
    expect(gitState.pushes).toBe(0);
    expect(fs.readFileSync(remote, 'utf8')).toBe(before);
  });

  it('refuses every table a partial restore failed to populate', async () => {
    const table = 'prj15_partial';
    const remote = writeRemote(table, [{ id: 'a', v: '1' }]);
    const before = fs.readFileSync(remote, 'utf8');
    const db = makeDb(table, [{ id: 'a', v: '1' }]);
    markTablesRestoreFailed([table]);

    const res = await saveAllGithubTables(db);
    db.close();

    expect(res.success).toBe(false);
    expect(res.guardedTables.find(g => g.table === table).code).toBe('partial_restore');
    expect(gitState.pushes).toBe(0);
    expect(fs.readFileSync(remote, 'utf8')).toBe(before);
  });

  it('shrink threshold: refuses <50% once a table had >=25 rows, allows small churn', () => {
    expect(EXPORT_GUARD.maxShrinkRatio).toBe(0.5);
    expect(EXPORT_GUARD.minRowsForShrinkCheck).toBe(25);

    expect(evaluateExportGuard('t', 10, 9999, 100).code).toBe('shrunk');

    expect(evaluateExportGuard('t', 80, 9999, 100)).toBeNull();

    expect(evaluateExportGuard('t', 2, 9999, 10)).toBeNull();

    expect(evaluateExportGuard('t', 0, 4, 0)).toBeNull();
  });

  it('refuses to publish an empty replica (no tables) over the remote schema', async () => {
    const schemaPath = path.join(LOCAL_STORE_DIR, 'schema.sql');
    fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
    const sentinel = 'CREATE TABLE remote_guard (id TEXT);';
    fs.writeFileSync(schemaPath, sentinel, 'utf8');
    const db = new Database(':memory:');

    const res = await saveAllGithubTables(db);
    db.close();

    expect(res.success).toBe(false);
    expect(res.reason).toBe('empty_db');
    expect(gitState.pushes).toBe(0);
    expect(fs.readFileSync(schemaPath, 'utf8')).toBe(sentinel);
  });

  it('still exports (and pushes) when every table is healthy', async () => {
    const table = 'prj15_healthy';
    writeRemote(table, [{ id: 'a', v: '1' }]);
    const db = makeDb(table, [{ id: 'a', v: '1' }, { id: 'b', v: '2' }]);

    const res = await saveAllGithubTables(db);
    db.close();

    expect(res.success).toBe(true);
    expect(res.guardedTables).toBeUndefined();
    expect(gitState.pushes).toBe(1);
  });

  it('includes the beta-chat.db sidecar in the full database export', async () => {
    const table = 'prj15_beta_full';
    writeRemote(table, [{ id: 'a', v: '1' }]);
    const db = makeDb(table, [{ id: 'a', v: '1' }]);

    const beta = getBetaDb();
    beta.prepare(`DELETE FROM ${BETA_TABLE}`).run();
    beta.prepare(`INSERT INTO ${BETA_TABLE}
      (guild_id, channel_id, message_id, author_id, username, content, created_at)
      VALUES ('g1','c1','beta-full-1','u1','tester','hello',1)`).run();

    const res = await saveAllGithubTables(db);
    db.close();

    expect(res.success).toBe(true);
    expect(gitState.staged.has(`tables/${BETA_TABLE}.json`)).toBe(true);
  });
});

describe('PRJ-15 #3 — armed reconciliation propagates deletes', () => {
  it('deletes a local row absent from the snapshot and keeps a protected table row', () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE items (id TEXT PRIMARY KEY, v TEXT)`);
    db.exec(`CREATE TABLE user_notifications (id TEXT PRIMARY KEY, user_id TEXT)`);
    for (const id of ['a', 'b', 'c']) db.prepare(`INSERT INTO items (id, v) VALUES (?, ?)`).run(id, id);
    db.prepare(`INSERT INTO user_notifications (id, user_id) VALUES (?, ?)`).run('n1', 'u1');


    const fp = makeTableFile([{ id: 'a', v: 'a' }, { id: 'b', v: 'b' }], 'items.json');
    const r = streamRestoreTableFile(db, 'items', fp, { reconcileDeletions: shouldReconcileTable('items') });

    expect(r.reconciled).toBe(1);
    expect(db.prepare('SELECT id FROM items ORDER BY id').all().map(x => x.id)).toEqual(['a', 'b']);


    expect(shouldReconcileTable('user_notifications')).toBe(false);
    expect(shouldReconcileTable('items')).toBe(true);
    const notifFp = makeTableFile([], 'notifs.json');
    streamRestoreTableFile(db, 'user_notifications', notifFp, {
      reconcileDeletions: shouldReconcileTable('user_notifications')
    });
    expect(db.prepare('SELECT COUNT(*) AS c FROM user_notifications').get().c).toBe(1);
    db.close();
  });

  it('an empty seen-set never deletes anything', () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE t (id TEXT PRIMARY KEY)`);
    db.prepare('INSERT INTO t (id) VALUES (?)').run('a');
    expect(deleteRowsMissingFromSnapshot(db, 't', ['id'], new Set())).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS c FROM t').get().c).toBe(1);
    db.close();
  });
});

describe('PRJ-36 (superseded) — complete-database export includes app_link_codes rows', () => {
  // Policy change (owner directive): the GitHub snapshot is the COMPLETE
  // database — every user table exports, none is schema-only. app_link_codes
  // rows are safe to persist: redemption enforces a 60s age limit and
  // deletes on use (dashboard/server.js), so restored codes are inert.
  // Only derived SQLite internals (sqlite_sequence/sqlite_stat1) stay excluded.
  it('exports app_link_codes rows alongside every other table and keeps the DDL in schema.sql', async () => {
    const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
    fs.mkdirSync(tablesDir, { recursive: true });
    const remote = path.join(tablesDir, 'app_link_codes.json');
    const staleRow = {
      code: 'stale-code', user_id: 'u1', username: 'alice', avatar: null,
      role: 'user', managed: '[]', shared: '[]', created_at: 1,
      device_id: null, host: null
    };
    fs.writeFileSync(remote, JSON.stringify([staleRow], null, 2), 'utf8');

    const db = new Database(':memory:');
    db.exec(`CREATE TABLE app_link_codes (
      code TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      avatar TEXT,
      role TEXT NOT NULL,
      managed TEXT NOT NULL DEFAULT '[]',
      shared TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      device_id TEXT,
      host TEXT
    )`);
    db.exec(`CREATE TABLE profiles (user_id TEXT PRIMARY KEY, username TEXT NOT NULL)`);
    db.prepare('INSERT INTO profiles (user_id, username) VALUES (?, ?)').run('u1', 'alice');
    db.prepare('INSERT INTO app_link_codes (code, user_id, username, role, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('live-code', 'u1', 'alice', 'user', Date.now());

    const res = await saveAllGithubTables(db);
    db.close();

    expect(res.success).toBe(true);
    expect(res.guardedTables).toBeUndefined();
    expect(res.tablesCount).toBe(2);
    expect(res.rowsCount).toBe(2);
    expect(isDbLocked()).toBe(false);
    expect(gitState.staged.has('tables/app_link_codes.json')).toBe(true);
    expect(gitState.staged.has('tables/profiles.json')).toBe(true);
    const exportedCodes = JSON.parse(fs.readFileSync(remote, 'utf8'));
    expect(exportedCodes).toHaveLength(1);
    expect(exportedCodes[0].code).toBe('live-code');
    const schema = fs.readFileSync(path.join(LOCAL_STORE_DIR, 'schema.sql'), 'utf8');
    expect(schema).toContain('CREATE TABLE app_link_codes');
  });
});

describe('PRJ-46 — export writers do not rewrite the remote tip', () => {
  it('priority flush commits on top and pushes without force or amend', async () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE prj46_race (id TEXT PRIMARY KEY, v TEXT)`);
    db.prepare('INSERT INTO prj46_race (id, v) VALUES (?, ?)').run('a', '1');

    const res = await pushTablesToGithub(['prj46_race'], db);
    db.close();

    expect(res.success).toBe(true);
    expect(isDbLocked()).toBe(false);
    expect(gitState.commits).toBe(1);
    expect(gitState.rawCalls.some(args => [].concat(args).includes('--amend'))).toBe(false);
    const lastPush = gitState.pushArgs[gitState.pushArgs.length - 1] || [];
    expect([].concat(...lastPush).includes('--force')).toBe(false);
  });
});

describe('PRJ-46 — beta mirror retention does not trip the export guard', () => {
  it('exports an empty sidecar over a non-empty remote snapshot', async () => {
    const betaDb = getBetaDb();
    betaDb.prepare(`DELETE FROM ${BETA_TABLE}`).run();
    const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
    fs.mkdirSync(tablesDir, { recursive: true });
    const fp = path.join(tablesDir, `${BETA_TABLE}.json`);
    fs.writeFileSync(fp, JSON.stringify([{
      id: 1, guild_id: 'g1', channel_id: 'c1', message_id: 'm1',
      author_id: 'u1', username: 'alice', avatar: null, color: null,
      content: 'hello', reply_to: null, created_at: 1
    }], null, 2), 'utf8');

    const res = await pushTablesToGithub([BETA_TABLE], betaDb);

    expect(res.success).toBe(true);
    expect(res.results[0]).toMatchObject({ table: BETA_TABLE, success: true });
    expect(JSON.parse(fs.readFileSync(fp, 'utf8'))).toEqual([]);
    expect(gitState.pushes).toBe(1);
  });
});

describe('PRJ-15 #4 — peer snapshot is WAL-safe', () => {
  it('includes committed rows that still live only in the -wal file', async () => {
    const srcPath = path.join(tmpRoot, 'live.db');
    const writer = new Database(srcPath);
    writer.exec('PRAGMA journal_mode = WAL');
    writer.exec('PRAGMA synchronous = NORMAL');

    writer.exec('PRAGMA wal_autocheckpoint = 0');
    writer.exec('CREATE TABLE messages (id INTEGER PRIMARY KEY, body TEXT)');
    for (let i = 0; i < 50; i++) writer.prepare('INSERT INTO messages (body) VALUES (?)').run(`m${i}`);


    expect(fs.existsSync(srcPath + '-wal')).toBe(true);
    expect(fs.statSync(srcPath + '-wal').size).toBeGreaterThan(0);


    const gz = await createLocalDbGzipBuffer(srcPath);
    writer.close();

    const target = path.join(tmpRoot, 'restored.db');
    await applyDbGzipBuffer(gz, target);
    const restored = new Database(target);
    try {

      expect(restored.prepare('PRAGMA integrity_check').get().integrity_check).toBe('ok');
      expect(restored.prepare('SELECT COUNT(*) AS c FROM messages').get().c).toBe(50);
    } finally {
      restored.close();
    }

    expect(fs.existsSync(target + '-wal')).toBe(false);
  });
});
