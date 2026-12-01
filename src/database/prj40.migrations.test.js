import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'prj40-'));

process.env.MEM_DB_PATH = path.join(tmpRoot, 'memory.db');
process.env.MOONSTOMPER_DISABLE_AUTO_SYNC = 'true';
process.env.GITHUB_DB_REPO = 'test-owner/test-repo';
process.env.GITHUB_DB_TOKEN = 'ghp_test_token';
process.env.GITHUB_DB_BRANCH = 'main';
process.env.GITHUB_DB_LOCAL_DIR = path.join(tmpRoot, 'gh-store');

const {
  ensureGuideContributorsPk,
  addColumnIfMissing,
  getMigrationStatus,
  resetMigrationStatus,
  DIRECT_COLUMN_MIGRATIONS
} = await import('./memoryDb.js');
const {
  openRestoreWriteHandle,
  applyIncrementalGitDiff,
  restoreFromGithubStructured
} = await import('./githubDbSync.js');



function tempDbPath() {
  return path.join(fs.mkdtempSync(path.join(tmpRoot, 'db-')), 'test.db');
}

function newDb() {
  const p = tempDbPath();
  return { p, db: new Database(p) };
}

const pkCols = (db, table) =>
  db.prepare(`PRAGMA table_info(${table})`).all()
    .filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);

const tableExists = (db, name) => Boolean(
  db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name)
);

const fkOf = (db) => db.prepare('PRAGMA foreign_keys').get().foreign_keys;






function proxiedHandle(real, opts = {}) {
  const state = { fkOffAttempts: 0, fkProbes: [], execs: [], injected: 0 };
  const failRe = opts.failOnExecMatch || null;
  const proxy = new Proxy(real, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== 'function') return value;
      if (prop === 'exec') {
        return (sql, ...rest) => {
          state.execs.push(String(sql));
          if (/foreign_keys\s*=\s*OFF/i.test(String(sql))) state.fkOffAttempts++;
          if (failRe && failRe.test(String(sql)) && state.injected < (opts.failTimes ?? 1)) {
            state.injected++;
            throw new Error('injected failure');
          }
          return target.exec(sql, ...rest);
        };
      }
      if (prop === 'prepare') {
        return (sql, ...rest) => {
          state.fkProbes.push(target.prepare('PRAGMA foreign_keys').get().foreign_keys);
          return target.prepare(sql, ...rest);
        };
      }

      return value.bind(target);
    }
  });
  return { proxy, state };
}


function createLegacyGuideContributors(db, rows) {
  db.exec(`CREATE TABLE guide_contributors (
    user_id TEXT PRIMARY KEY,
    page_id TEXT,
    approved_changes INTEGER DEFAULT 0,
    rejected_changes INTEGER DEFAULT 0,
    total_edits INTEGER DEFAULT 0,
    last_edit_time INTEGER
  )`);
  const ins = db.prepare(`INSERT INTO guide_contributors
    (user_id, page_id, approved_changes, rejected_changes, total_edits, last_edit_time)
    VALUES (?, ?, ?, ?, ?, ?)`);
  for (const r of rows) ins.run(r.user_id, r.page_id, r.approved_changes ?? 0, r.rejected_changes ?? 0, r.total_edits ?? 0, r.last_edit_time ?? 1);
}

const legacyRows = () => ([
  { user_id: 'u1', page_id: 'p1', total_edits: 3 },
  { user_id: 'u2', page_id: '', total_edits: 1 },
  { user_id: 'u3', page_id: 'p2', total_edits: 7 },
]);

beforeEach(() => {
  resetMigrationStatus();
});

afterEach(() => {
  vi.restoreAllMocks();
});



describe('PRJ-40 #1 — guide_contributors rebuild is atomic', () => {
  it('a failure at the drop step rolls back and leaves a usable table with all rows', () => {
    const { db } = newDb();
    createLegacyGuideContributors(db, legacyRows());
    expect(pkCols(db, 'guide_contributors')).toEqual(['user_id']);



    const { proxy, state } = proxiedHandle(db, {
      failOnExecMatch: /DROP TABLE "?guide_contributors"?$/i
    });

    expect(() => ensureGuideContributorsPk(proxy, { log: { log() {}, warn() {} } }))
      .toThrow(/injected failure/i);
    expect(state.injected).toBe(1);


    expect(tableExists(db, 'guide_contributors')).toBe(true);
    expect(tableExists(db, 'guide_contributors_old')).toBe(false);
    expect(tableExists(db, 'guide_contributors_new')).toBe(false);
    expect(db.prepare('SELECT COUNT(*) AS c FROM guide_contributors').get().c).toBe(3);
    expect(pkCols(db, 'guide_contributors')).toEqual(['user_id']);


    const second = ensureGuideContributorsPk(db, { log: { log() {}, warn() {} } });
    expect(second.changed).toBe(true);
    expect(pkCols(db, 'guide_contributors')).toEqual(['user_id', 'page_id']);
    expect(db.prepare('SELECT COUNT(*) AS c FROM guide_contributors').get().c).toBe(3);
  });

  it('promotes every row and maps an empty page_id to legacy', () => {
    const { db } = newDb();
    createLegacyGuideContributors(db, legacyRows());

    const r = ensureGuideContributorsPk(db, { log: { log() {}, warn() {} } });
    expect(r.changed).toBe(true);

    expect(pkCols(db, 'guide_contributors')).toEqual(['user_id', 'page_id']);
    const rows = db.prepare('SELECT user_id, page_id FROM guide_contributors ORDER BY user_id').all();
    expect(rows).toEqual([
      { user_id: 'u1', page_id: 'p1' },
      { user_id: 'u2', page_id: 'legacy' },
      { user_id: 'u3', page_id: 'p2' },
    ]);
  });

  it('is idempotent: a second run is a no-op', () => {
    const { db } = newDb();
    createLegacyGuideContributors(db, legacyRows());
    ensureGuideContributorsPk(db, { log: { log() {}, warn() {} } });

    const second = ensureGuideContributorsPk(db, { log: { log() {}, warn() {} } });
    expect(second).toMatchObject({ changed: false, reason: 'already_composite' });
    expect(db.prepare('SELECT COUNT(*) AS c FROM guide_contributors').get().c).toBe(3);
  });

  it('recovers the stranded guide_contributors_old state a crash used to leave', () => {
    const { db } = newDb();

    db.exec(`CREATE TABLE guide_contributors_old (
      user_id TEXT PRIMARY KEY, page_id TEXT,
      approved_changes INTEGER DEFAULT 0, rejected_changes INTEGER DEFAULT 0,
      total_edits INTEGER DEFAULT 0, last_edit_time INTEGER
    )`);
    db.prepare(`INSERT INTO guide_contributors_old (user_id, page_id, total_edits) VALUES (?, ?, ?)`)
      .run('stranded', 'page-9', 42);

    const r = ensureGuideContributorsPk(db, { log: { log() {}, warn() {} } });
    expect(r.recovered).toBe(true);
    expect(r.changed).toBe(true);
    expect(tableExists(db, 'guide_contributors_old')).toBe(false);
    expect(pkCols(db, 'guide_contributors')).toEqual(['user_id', 'page_id']);
    const row = db.prepare('SELECT user_id, page_id, total_edits FROM guide_contributors').get();
    expect(row.user_id).toBe('stranded');
    expect(row.page_id).toBe('page-9');
    expect(row.total_edits).toBe(42);
  });

  it('does nothing when the table is absent and there is nothing to recover', () => {
    const { db } = newDb();
    const r = ensureGuideContributorsPk(db, { log: { log() {}, warn() {} } });
    expect(r).toEqual({ changed: false, recovered: false, reason: 'missing' });
  });
});



describe('PRJ-40 #2 — restores never disable FK on the live handle', () => {
  function fkFixture() {
    const { p, db } = newDb();
    db.pragma('foreign_keys = ON');
    db.exec('CREATE TABLE parent (id TEXT PRIMARY KEY)');
    db.exec('CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT REFERENCES parent(id))');
    db.exec("INSERT INTO parent (id) VALUES ('p1')");
    return { p, db };
  }

  it('opens a dedicated FK-off connection and leaves the live handle enforcing', () => {
    const { db } = fkFixture();
    const handle = openRestoreWriteHandle(db);

    expect(handle.dedicated).toBe(true);
    expect(handle.db).not.toBe(db);
    expect(fkOf(db)).toBe(1);
    expect(fkOf(handle.db)).toBe(0);



    expect(() => db.prepare("INSERT INTO child (id, parent_id) VALUES ('c1', 'missing')").run())
      .toThrow(/FOREIGN KEY/i);


    handle.db.exec("INSERT INTO parent (id) VALUES ('p2')");
    expect(db.prepare('SELECT COUNT(*) AS c FROM parent').get().c).toBe(2);

    handle.release();
    handle.release();
    expect(fkOf(db)).toBe(1);
  });

  it('keeps FK on the live handle across a mid-restore throw', () => {
    const { db } = fkFixture();
    const handle = openRestoreWriteHandle(db);
    try {
      expect(fkOf(db)).toBe(1);
      throw new Error('mid-restore throw');
    } catch {

    } finally {
      handle.release();
    }
    expect(fkOf(db)).toBe(1);
  });

  it('incremental diff applies rows without ever disabling FK on the live handle', async () => {
    const { db } = fkFixture();
    db.exec('CREATE TABLE widgets (id TEXT PRIMARY KEY, v TEXT)');
    const { proxy, state } = proxiedHandle(db);

    const store = path.join(tmpRoot, `store-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    fs.mkdirSync(path.join(store, 'tables'), { recursive: true });
    fs.writeFileSync(path.join(store, 'tables', 'widgets.json'),
      JSON.stringify([{ id: 'a', v: '1' }, { id: 'b', v: '2' }]));

    const git = { diffSummary: async () => ({ files: [{ file: 'tables/widgets.json' }] }) };
    const r = await applyIncrementalGitDiff(git, 'a'.repeat(40), 'b'.repeat(40), proxy, [], store);

    expect(r.success).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS c FROM widgets').get().c).toBe(2);
    expect(state.fkOffAttempts, 'live handle must never see PRAGMA foreign_keys = OFF').toBe(0);
    expect(state.fkProbes.length).toBeGreaterThan(0);
    expect(state.fkProbes.every(v => v === 1), `probes: ${state.fkProbes.join(',')}`).toBe(true);
    expect(fkOf(db)).toBe(1);
  });

  it('full structured restore keeps the live handle FK-enforcing and restores rows', async () => {
    const { db } = fkFixture();
    const { proxy, state } = proxiedHandle(db);
    const b64 = (s) => Buffer.from(s).toString('base64');

    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64("CREATE TABLE IF NOT EXISTS prj40_profiles (id TEXT PRIMARY KEY, name TEXT);") }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ([{ name: 'prj40_profiles.json' }]) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64(JSON.stringify([{ id: 'u1', name: 'Alice' }, { id: 'u2', name: 'Bob' }])) }) });

    const res = await restoreFromGithubStructured(proxy, [], {
      ensureRepo: async () => { throw new Error('no git cache in test'); }
    });

    expect(res.success).toBe(true);
    expect(res.totalRows).toBe(2);
    expect(db.prepare('SELECT COUNT(*) AS c FROM prj40_profiles').get().c).toBe(2);
    expect(state.fkOffAttempts, 'live handle must never see PRAGMA foreign_keys = OFF').toBe(0);
    expect(state.fkProbes.every(v => v === 1), `probes: ${state.fkProbes.join(',')}`).toBe(true);
    expect(fkOf(db)).toBe(1);
  }, 20000);

  it('leaves FK on the live handle after a restore that throws', async () => {
    const { db } = fkFixture();
    const { proxy } = proxiedHandle(db);

    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: Buffer.from('CREATE TABLE prj40_boom (id TEXT);').toString('base64') }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ([{ name: 'prj40_boom.json' }]) })
      .mockRejectedValueOnce(new Error('network exploded mid-restore'));

    const res = await restoreFromGithubStructured(proxy, [], {
      ensureRepo: async () => { throw new Error('no git cache in test'); }
    });

    expect(res.success).toBe(true);
    expect(fkOf(db)).toBe(1);
  }, 20000);
});



describe('PRJ-40 #3 — failed ALTERs are recorded, not swallowed', () => {
  function fakeHandle({ cols = [], execImpl } = {}) {
    const calls = [];
    return {
      calls,
      prepare(sql) {
        return { all: () => cols.map(name => ({ name })), sql };
      },
      exec(sql) {
        calls.push(String(sql));
        return execImpl ? execImpl(String(sql)) : undefined;
      }
    };
  }

  const migration = { table: 'events', col: 'placement_mode', sql: "ALTER TABLE events ADD COLUMN placement_mode TEXT" };

  it('pre-created column is a clean no-op (no exec)', () => {
    const h = fakeHandle({ cols: ['placement_mode'] });
    const r = addColumnIfMissing(h, migration, 'local');
    expect(r.state).toBe('present');
    expect(h.calls).toEqual([]);
    expect(getMigrationStatus().errors).toEqual([]);
  });

  it('a generic SQL error is recorded with table/column/handle', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = fakeHandle({ cols: [], execImpl: () => { throw new Error('near "ADD": syntax error'); } });
    const r = addColumnIfMissing(h, migration, 'live');

    expect(r.state).toBe('error');
    expect(getMigrationStatus().errors).toHaveLength(1);
    expect(getMigrationStatus().errors[0]).toMatchObject({
      handle: 'live', table: 'events', column: 'placement_mode', phase: 'alter'
    });
    expect(getMigrationStatus().errors[0].error).toMatch(/syntax error/);
    expect(errSpy.mock.calls.some(c => String(c[0]).includes('events.placement_mode'))).toBe(true);
  });

  it('a missing table is surfaced instead of silently skipping the column', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = {
      prepare() { throw new Error('no such table: events'); },
      exec() { throw new Error('should not run'); }
    };
    const r = addColumnIfMissing(h, migration, 'local');
    expect(r.state).toBe('error');
    expect(getMigrationStatus().errors[0].phase).toBe('table_info');
  });

  it('a busy handle is retried, then succeeds', () => {
    let attempts = 0;
    const h = fakeHandle({
      cols: [],
      execImpl: () => {
        attempts++;
        if (attempts < 3) throw new Error('SQLITE_BUSY: database is locked');
      }
    });
    const r = addColumnIfMissing(h, migration, 'local', { retryDelays: [1, 1, 1] });
    expect(r.state).toBe('added');
    expect(attempts).toBe(3);
    expect(getMigrationStatus().busyRetries).toBe(2);
    expect(getMigrationStatus().errors).toEqual([]);
  });

  it('a persistent lock is surfaced after bounded retries (not swallowed)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    const h = fakeHandle({ cols: [], execImpl: () => { attempts++; throw new Error('database is locked'); } });
    const r = addColumnIfMissing(h, migration, 'local', { retryDelays: [1, 1] });

    expect(r.state).toBe('error');
    expect(attempts).toBe(3);
    expect(getMigrationStatus().busyRetries).toBe(2);
    expect(getMigrationStatus().errors[0].error).toMatch(/locked/);
  });

  it('a duplicate-column race is treated as already present', () => {
    const h = fakeHandle({ cols: [], execImpl: () => { throw new Error('duplicate column name: placement_mode'); } });
    const r = addColumnIfMissing(h, migration, 'local');
    expect(r.state).toBe('present');
    expect(getMigrationStatus().errors).toEqual([]);
  });

  it('running the real migrations leaves every required column in the schema', () => {
    const { db } = newDb();
    db.exec('CREATE TABLE events (id TEXT PRIMARY KEY)');
    db.exec('CREATE TABLE tournament_matches (id TEXT PRIMARY KEY)');
    db.exec('CREATE TABLE event_participants (id TEXT PRIMARY KEY)');

    for (const m of DIRECT_COLUMN_MIGRATIONS) {
      expect(addColumnIfMissing(db, m, 'test').state).toBe('added');
    }
    for (const m of DIRECT_COLUMN_MIGRATIONS) {
      const cols = db.prepare(`PRAGMA table_info("${m.table}")`).all().map(c => c.name);
      expect(cols, `${m.table}.${m.col} must exist`).toContain(m.col);
    }
    expect(getMigrationStatus().errors).toEqual([]);


    for (const m of DIRECT_COLUMN_MIGRATIONS) {
      expect(addColumnIfMissing(db, m, 'test').state).toBe('present');
    }
  });
});
