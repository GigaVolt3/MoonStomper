import { describe, it, expect, vi, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'libsql';
import { applySchemaMigrations, SCHEMA_MIGRATIONS, runSchemaMigrations } from './schema/index.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function safeRmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

function runIsolated(script, extraEnv = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-dblayer-'));
  try {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `${script}\nprocess.exit(0);`], {
      cwd: repoRoot,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        MEM_DB_PATH: path.join(tmpDir, 'memory.db'),
        GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb'),
        ...extraEnv,
      },
      encoding: 'utf8',
      timeout: 90000,
    });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return result;
  } finally {
    safeRmDir(tmpDir);
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.doUnmock('libsql');
  vi.doUnmock('./turso.js');
  vi.doUnmock('./memoryDb.js');
  vi.doUnmock('./schema/index.js');
  vi.doUnmock('./githubDbSync.js');
  vi.doUnmock('../services/guildActivityImageStore.js');
  vi.doUnmock('../services/guildActivityExtractor.js');
  vi.doUnmock('../utils/syncManager.js');
  vi.doUnmock('../utils/dbLock.js');
  vi.doUnmock('../utils/activeMemberSync.js');
});

describe('database layer regression tests', () => {
  it('recovers from repeated InvalidParserState with proxied handle, pragmas, and registration', async () => {
    vi.resetModules();
    const instances = [];
    const registerMemoryDb = vi.fn();
    const registerSyncDbs = vi.fn();
    const markTableDirty = vi.fn();

    class FakeDb {
      constructor() {
        this.pragmas = [];
        this.execCalls = 0;
        this.index = instances.length;
        instances.push(this);
      }
      pragma(p) { this.pragmas.push(p); }
      exec(sql) {
        if (this.index === 0 && sql === 'SELECT 1') {
          this.execCalls++;
          throw new Error('InvalidParserState');
        }
      }
      sync() {}
      close() {}
      prepare(sql) {
        if (sql.includes('schema_migrations')) {
          return { all: () => [], get: () => null, run: () => ({ changes: 1 }) };
        }
        return {
          all: () => [],
          get: () => (sql.includes('total_changes') ? { c: 0 } : null),
          run: () => ({ changes: 1 }),
        };
      }
      transaction(fn) { return (...args) => fn(...args); }
    }

    vi.doMock('libsql', () => ({ default: FakeDb }));
    vi.doMock('./turso.js', () => ({
      getMonthlyWriteCount: () => 0,
      registerMemoryDb,
      registerSyncDbs,
      recordMemorySync: vi.fn(),
    }));
    vi.doMock('./schema/index.js', () => ({
      applySchemaMigrations: () => ({ applied: [], version: 0, total: 0 }),
      ensureGuideContributorsPk: () => {},
    }));
    vi.doMock('./githubDbSync.js', () => ({ markTableDirty }));

    const mem = await import('./memoryDb.js');
    const prevRegCalls = registerMemoryDb.mock.calls.length;
    const prevSyncCalls = registerSyncDbs.mock.calls.length;

    mem.initializeMemorySchemas();

    expect(instances.length).toBeGreaterThanOrEqual(2);
    const recovered = instances[instances.length - 1];
    expect(recovered.pragmas).toContain('journal_mode = WAL');
    expect(recovered.pragmas).toContain('busy_timeout = 5000');
    expect(recovered.pragmas).toContain('foreign_keys = ON');
    expect(registerMemoryDb.mock.calls.length).toBeGreaterThan(prevRegCalls);
    expect(registerSyncDbs.mock.calls.length).toBeGreaterThan(prevSyncCalls);
    expect(registerMemoryDb.mock.calls.at(-1)[0]).toBe(mem.db);
    expect(registerSyncDbs.mock.calls.at(-1)[0]).toBe(recovered);
    expect(mem.isMemoryDbHandle(mem.db)).toBe(true);

    // Recovered handle must still go through createDbProxy and mark dirty tables.
    mem.db.prepare('INSERT INTO system_stats (stat_key, stat_value) VALUES (?, ?)').run('k', 'v');
    await new Promise((r) => setTimeout(r, 20));
    expect(markTableDirty).toHaveBeenCalledWith('system_stats');
    await mem.closeDb();
  });

  it('rejects withdraw for distributed/received claims and handles reward snapshot/slot/schedule/unmatched rules', () => {
    runIsolated(`
      import assert from 'node:assert/strict';
      const { initializeMemorySchemas, db } = await import('./src/database/memoryDb.js');
      initializeMemorySchemas();
      const R = await import('./src/database/rewardDb.js');

      const G = 'g-audit';
      const week = '2026-W10';

      // Duplicate unmatched rows on rebuild & locked row protection
      const saved1 = R.saveWeeklyConsensusRows(G, '2026-W11', [
        { user_id: null, ign_registered: 'GhostOne', last_week_activity: 100 },
      ], 'admin');
      const saved2 = R.saveWeeklyConsensusRows(G, '2026-W11', [
        { user_id: null, ign_registered: 'ghostone', last_week_activity: 250 },
      ], 'admin');
      assert.equal(saved1, 1);
      assert.equal(saved2, 1);
      const unmatched = db.prepare('SELECT * FROM guild_activity_weekly WHERE guild_id = ? AND week_key = ? AND user_id IS NULL').all(G, '2026-W11');
      assert.equal(unmatched.length, 1);
      assert.equal(unmatched[0].last_week_activity, 250);
      R.lockWeeklySnapshot(G, '2026-W11', 'admin');
      assert.throws(() => R.saveWeeklyConsensusRows(G, '2026-W11', [
        { user_id: null, ign_registered: 'GhostOne', last_week_activity: 999 },
      ], 'admin'), (err) => err.code === 'WEEK_LOCKED');
      assert.equal(
        db.prepare('SELECT last_week_activity FROM guild_activity_weekly WHERE guild_id = ? AND week_key = ? AND user_id IS NULL').get(G, '2026-W11').last_week_activity,
        250
      );

      // setScheduleEnabled checks existence for both true and false
      const beforeAudit = db.prepare('SELECT COUNT(*) AS c FROM reward_audit_log WHERE guild_id = ?').get(G).c;
      assert.throws(() => R.setScheduleEnabled('missing', G, true, 'admin'), (e) => e.code === 'NOT_FOUND');
      assert.throws(() => R.setScheduleEnabled('missing', G, false, 'admin'), (e) => e.code === 'NOT_FOUND');
      const afterAudit = db.prepare('SELECT COUNT(*) AS c FROM reward_audit_log WHERE guild_id = ?').get(G).c;
      assert.equal(afterAudit, beforeAudit);

      // Later snapshot lock (v2) must not hide v1 players
      R.saveWeeklyConsensusRows(G, week, [
        { user_id: 'u1', ign_registered: 'Alpha', last_week_activity: 5000, activity_rank: 1 },
        { user_id: 'u2', ign_registered: 'Beta', last_week_activity: 5000, activity_rank: 2 },
      ], 'admin');
      R.lockWeeklySnapshot(G, week, 'admin');
      R.saveWeeklyConsensusRows(G, week, [
        { user_id: 'u3', ign_registered: 'Gamma', last_week_activity: 5000, activity_rank: 3 },
      ], 'admin');
      const lockV2 = R.lockWeeklySnapshot(G, week, 'admin');
      assert.equal(lockV2.version, 2);

      for (const uid of ['u1', 'u2', 'u3', 'u4']) {
        R.requestGuildMembership(G, uid, uid, uid);
        R.reviewGuildMembership(G, uid, { approve: true }, 'admin', 'admin');
      }

      const camp = R.createCampaign(G, {
        title: 'Multi-lock', weekKey: week, status: 'open',
        items: [{ name: 'Chest', quantity: 2, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 1000 }] } }],
      }, 'admin');
      const item = R.listRewardItems(camp.id, G)[0];

      // Counters and eligibility include v1 users AND v2 user
      assert.equal(R.countEligibleForItem(item.id, G), 3);
      assert.equal(R.getCampaignCounters(camp.id, G).items[0].eligible, 3);

      // v1 user can still claim after v2 lock, and gets slot 1
      const c1 = R.claimReward({ campaignId: camp.id, itemId: item.id, guildId: G, userId: 'u1' });
      assert.equal(c1.claim.status, 'reserved');
      assert.equal(c1.claim.slot_number, 1);
      // v2 user gets slot 2
      const c2 = R.claimReward({ campaignId: camp.id, itemId: item.id, guildId: G, userId: 'u2' });
      assert.equal(c2.claim.status, 'reserved');
      assert.equal(c2.claim.slot_number, 2);
      // u3 waitlists
      const c3 = R.claimReward({ campaignId: camp.id, itemId: item.id, guildId: G, userId: 'u3' });
      assert.equal(c3.claim.status, 'waitlisted');

      // Lowest free slot number: release slot 1 while slot 2 is occupied -> promoted u3 gets slot 1
      const rel = R.releaseClaim(c1.claim.id, G, 'admin', 'admin', { reason: 'free slot 1' });
      assert.equal(rel.promoted.user_id, 'u3');
      assert.equal(rel.promoted.slot_number, 1);
      R.confirmPromotion(rel.promoted.id, G, 'u3');

      // Withdraw allowed before distribution, refused once distributed/received
      R.markDistributed(c2.claim.id, G, 'admin', 'admin');
      assert.throws(() => R.withdrawClaim(c2.claim.id, G, 'u2'), (e) => e.code === 'INVALID_STATE');
      R.confirmReceived(c2.claim.id, G, 'u2');
      assert.throws(() => R.withdrawClaim(c2.claim.id, G, 'u2'), (e) => e.code === 'INVALID_STATE');
      // u3 (reserved) can still withdraw
      const wd = R.withdrawClaim(rel.promoted.id, G, 'u3');
      assert.equal(wd.claim.status, 'released');
      // Re-claiming after slot 1 freed assigns slot 1 (lowest free) while slot 2 (u2) stays occupied
      const c1Again = R.claimReward({ campaignId: camp.id, itemId: item.id, guildId: G, userId: 'u1' });
      assert.equal(c1Again.claim.slot_number, 1);

      // evaluateAppliedClaimsForCampaign preserves v1 users after v2 lock
      const campEval = R.createCampaign(G, {
        title: 'Eval v1', weekKey: '2026-W12', status: 'open',
        items: [{ name: 'Crate', quantity: 2, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 1000 }] } }],
      }, 'admin');
      const itemEval = R.listRewardItems(campEval.id, G)[0];
      R.claimReward({ campaignId: campEval.id, itemId: itemEval.id, guildId: G, userId: 'u1' });
      R.saveWeeklyConsensusRows(G, '2026-W12', [{ user_id: 'u1', ign_registered: 'Alpha', last_week_activity: 4000 }], 'admin');
      R.lockWeeklySnapshot(G, '2026-W12', 'admin');
      R.claimReward({ campaignId: campEval.id, itemId: itemEval.id, guildId: G, userId: 'u2' });
      R.saveWeeklyConsensusRows(G, '2026-W12', [{ user_id: 'u2', ign_registered: 'Beta', last_week_activity: 4000 }], 'admin');
      R.lockWeeklySnapshot(G, '2026-W12', 'admin');
      const u1EvalClaim = R.listClaims(campEval.id, G, { userId: 'u1' })[0];
      assert.equal(u1EvalClaim.status, 'reserved');
      assert.equal(u1EvalClaim.slot_number, 1);
      // Force u1 back to applied to re-run evaluateAppliedClaimsForCampaign against latest v2 lock
      db.prepare("UPDATE reward_claims SET status = 'applied', queue_kind = 'applied', slot_number = NULL WHERE id = ?").run(u1EvalClaim.id);
      R.evaluateAppliedClaimsForCampaign(campEval.id, G, 'admin');
      const u1Reeval = R.listClaims(campEval.id, G, { userId: 'u1' })[0];
      assert.equal(u1Reeval.status, 'reserved');
      assert.equal(u1Reeval.slot_number, 1);
      assert.equal(u1Reeval.eligibility_snapshot.snapshot_version, 1);
    `);
  }, 90000);

  it('reconcileWeeklyTiming skips duplicate image_sha256 and keeps locked rows when rebuild has no replacement', () => {
    runIsolated(`
      import assert from 'node:assert/strict';
      const { initializeMemorySchemas, db } = await import('./src/database/memoryDb.js');
      initializeMemorySchemas();
      const A = await import('./src/database/guildActivityDb.js');
      const R = await import('./src/database/rewardDb.js');

      const G = 'g-reconcile';
      const mkReport = (week, sha, ign) => ({
        week_key: week, source: 'website', processing_location: 'server', trust_level: 'server_extracted',
        extractor: { engine: 't', version: '1', template_profile: 'p' },
        image_sha256: sha,
        page: { activity_kind: 'weekly_current' },
        rows: [{ row_index: 0, name_raw: ign, matched_user_id: 'u1', level: 100, activity_kind: 'weekly_current', activity_value: 5000, weekly_activity_table: 5000, flags: [] }],
      });

      // Target week W51 already has sha-dup; misfiled W50 report with same sha-dup must NOT move.
      const existingW51 = A.saveExtractorReport(mkReport('2026-W51', 'sha-dup', 'Volt'), { guildId: G, submittedBy: 'u1' });
      A.acceptReport(existingW51.reportId, G, 'u1');
      db.prepare('UPDATE guild_activity_reports SET created_at = ? WHERE id = ?').run(Date.parse('2026-12-16T12:00:00Z'), existingW51.reportId);

      // Insert legacy duplicate hash directly in W50 (simulating pre-existing duplicate across weeks)
      const dupW50Id = 'rep-dup-w50';
      db.prepare(\`
        INSERT INTO guild_activity_reports (
          id, guild_id, week_key, submitted_by, source, processing_location, trust_level,
          image_sha256, raw_extraction_json, status, created_at
        ) VALUES (?, ?, '2026-W50', 'u2', 'website', 'server', 'server_extracted', 'sha-dup', ?, 'accepted', ?)
      \`).run(dupW50Id, G, JSON.stringify({ page: { activity_kind: 'weekly_current' } }), Date.parse('2026-12-16T13:00:00Z'));
      db.prepare(\`
        INSERT INTO guild_activity_report_rows (
          id, report_id, guild_id, week_key, row_index, name_raw, matched_user_id, activity_kind, activity_value, weekly_activity_table
        ) VALUES ('rr-dup-w50', ?, ?, '2026-W50', 0, NULL, NULL, 'weekly_current', 5000, 5000)
      \`).run(dupW50Id, G);

      // Unique misfiled report from W50 created in W51 window
      const mov = A.saveExtractorReport(mkReport('2026-W50', 'sha-move', 'Volt'), { guildId: G, submittedBy: 'u3' });
      A.acceptReport(mov.reportId, G, 'u3');
      db.prepare('UPDATE guild_activity_reports SET created_at = ? WHERE id = ?').run(Date.parse('2026-12-16T14:00:00Z'), mov.reportId);

      // W50 has a locked snapshot and its remaining accepted report has NO matched rows -> rebuild yields no replacement
      R.saveWeeklyConsensusRows(G, '2026-W50', [
        { user_id: 'u1', ign_registered: 'Volt', last_week_activity: 5000, activity_rank: 1 },
      ], 'admin');
      R.lockWeeklySnapshot(G, '2026-W50', 'admin');

      const res = A.reconcileWeeklyTiming({ now: new Date('2026-12-17T12:00:00Z') });
      assert.equal(res.moved, 1);
      // Duplicate hash stayed in W50
      assert.equal(db.prepare('SELECT week_key FROM guild_activity_reports WHERE id = ?').get(dupW50Id).week_key, '2026-W50');
      // Unique report moved to W51
      assert.equal(db.prepare('SELECT week_key FROM guild_activity_reports WHERE id = ?').get(mov.reportId).week_key, '2026-W51');
      // Locked W50 snapshot was NOT lost even though rebuild had no replacement
      const w50Locked = R.listWeeklyRows(G, '2026-W50', { lockedOnly: true });
      assert.equal(w50Locked.length, 1);
      assert.equal(w50Locked[0].user_id, 'u1');
      // W51 rebuild actually ran inside the transaction (no nested BEGIN) and locked replacement rows
      assert.ok(res.rebuilt.some((r) => r.weekKey === '2026-W51'));
      assert.ok(R.listWeeklyRows(G, '2026-W51', { lockedOnly: true }).length > 0);
    `);
  }, 90000);

  it('auditClientReportWithReocr merges verification_json against fresh DB state after awaits', async () => {
    vi.resetModules();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-reocr-'));
    try {
      const dbFile = path.join(tmpDir, 'test.db');
      const real = new Database(dbFile);
      applySchemaMigrations(real);
      const reportId = 'rep-1';
      real.prepare(`
        INSERT INTO guild_activity_reports (
          id, guild_id, week_key, submitted_by, source, processing_location, trust_level,
          image_sha256, image_storage_ref, verification_json, status, created_at
        ) VALUES (?, 'g1', '2026-W10', 'u1', 'app', 'client', 'client_extracted', 'h1', 'ref1', ?, 'awaiting_confirm', 1000)
      `).run(reportId, JSON.stringify({ status: 'initial', keep_old: true }));

      vi.doMock('./memoryDb.js', () => ({
        db: real,
        registerMemoryChangeCallback: () => {},
        triggerAsyncTursoSync: () => {},
      }));
      vi.doMock('./githubDbSync.js', () => ({ markTableDirty: () => {} }));
      vi.doMock('../services/guildActivityImageStore.js', () => ({
        readGuildActivityImage: async () => {
          // Simulate concurrent update while reading image
          real.prepare('UPDATE guild_activity_reports SET verification_json = ? WHERE id = ?')
            .run(JSON.stringify({ status: 'updated', concurrent_flag: 'preserved' }), reportId);
          return Buffer.from('fake-img');
        },
      }));
      vi.doMock('../services/guildActivityExtractor.js', () => ({
        extractGuildScreenshot: async () => ({ status: 'verified', report: { rows: [] } }),
        nameSimilarity: () => 1,
      }));

      const { auditClientReportWithReocr } = await import('./guildActivityDb.js');
      const res = await auditClientReportWithReocr(reportId, 'g1', { actorId: 'admin' });
      expect(res.status).toBe('match');

      const stored = JSON.parse(real.prepare('SELECT verification_json FROM guild_activity_reports WHERE id = ?').get(reportId).verification_json);
      expect(stored.concurrent_flag).toBe('preserved');
      expect(stored.status).toBe('updated');
      expect(stored.audit_reocr.status).toBe('match');
      const dbMod = await import('./db.js');
      dbMod.stopWelcomeDmCacheCleanup();
      real.close();
    } finally {
      safeRmDir(tmpDir);
    }
  });

  it('preserves user memory metadata, enforces canManageServerFacts, dedupes/caps server facts, keeps repeated chat messages, and clamps initial model score', () => {
    runIsolated(`
      import assert from 'node:assert/strict';
      const mem = await import('./src/database/memoryDb.js');
      mem.initializeMemorySchemas();

      // DB-09: preserve importance/type/confidence and allow near-duplicate UPDATE
      mem.saveUserMemoryObjects('u-mem', [
        { text: 'name is Alice', importance: 10, confidence: 0.95, usage_count: 4, last_used: 1000, created_at: 900, type: 'identity' },
        { text: 'likes green tea', importance: 6, confidence: 0.85, usage_count: 2, last_used: 1000, created_at: 900, type: 'preference' },
      ]);
      mem.applyMemoryUpdates('u-mem', 'UPDATE_USER_FACT:2|likes jasmine tea\\nADD_USER_FACT:plays strategic sword', 'DM');
      const objs = mem.getUserMemoryObjects('u-mem');
      const alice = objs.find(o => o.text === 'name is Alice');
      const tea = objs.find(o => o.text === 'likes jasmine tea');
      const weapon = objs.find(o => o.text === 'plays strategic sword');
      assert.equal(alice.importance, 10);
      assert.equal(alice.confidence, 0.95);
      assert.equal(alice.type, 'identity');
      assert.ok(tea, 'near-duplicate UPDATE must succeed');
      assert.equal(tea.importance, 6);
      assert.equal(tea.type, 'preference');
      assert.equal(weapon.type, 'skill');

      // canManageServerFacts guard
      const G = 'g-mem';
      mem.saveServerMemoryObjects(G, [
        { text: 'guild raid starts at 20:00 UTC', confidence: 0.9, usage_count: 2, last_used: 1000, type: 'preference' },
      ]);
      // Non-manager: ADD allowed; UPDATE/DELETE/CLEAR ignored; CLEAR only clears user facts
      mem.applyMemoryUpdates('u-mem', [
        'ADD_SERVER_FACT: guild hall is in Kaifeng',
        'UPDATE_SERVER_FACT: 1|hacked',
        'DELETE_SERVER_FACT: 1',
        'CLEAR_SERVER_FACT',
        'CLEAR',
      ].join('\\n'), G);
      assert.equal(mem.getUserMemoryObjects('u-mem').length, 0);
      assert.deepEqual(
        mem.getServerMemoryList(G),
        ['guild raid starts at 20:00 UTC', 'guild hall is in Kaifeng']
      );
      // Manager: UPDATE and DELETE and CLEAR work
      mem.applyMemoryUpdates('u-mem', 'UPDATE_SERVER_FACT: 1|guild raid starts at 21:00 UTC', G, { canManageServerFacts: true });
      assert.equal(mem.getServerMemoryList(G)[0], 'guild raid starts at 21:00 UTC');
      mem.applyMemoryUpdates('u-mem', 'DELETE_SERVER_FACT: 2', G, { canManageServerFacts: true });
      assert.equal(mem.getServerMemoryList(G).length, 1);
      mem.applyMemoryUpdates('u-mem', 'CLEAR_SERVER_FACT', G, { canManageServerFacts: true });
      assert.equal(mem.getServerMemoryList(G).length, 0);

      // DB-22: saveServerMemoryList dedupes case-insensitively and caps at 10
      const incoming = ['Dup', 'dup', 'DUP', ...Array.from({ length: 14 }, (_, i) => 'fact ' + i)];
      mem.saveServerMemoryList(G, incoming);
      const savedServer = mem.getServerMemoryObjects(G);
      assert.equal(savedServer.length, 10);
      assert.equal(new Set(savedServer.map(o => o.text.toLowerCase())).size, 10);

      // DB-19: repeated identical short messages across flush boundary are kept
      const ch = 'ch-repeat';
      mem.db.prepare('INSERT INTO chat_history (channel_id, user_id, username, role, content, timestamp) VALUES (?, ?, ?, ?, ?, ?)').run(ch, 'u1', 'a', 'user', 'ok', 1000);
      mem.addHistoryMessage(ch, 'u1', 'a', 'user', 'ok');
      const hist = mem.getRecentHistory(ch, 10);
      assert.equal(hist.filter(m => m.content === 'ok').length, 2);

      // DB-23: initial model score is clamped to [10, 100]
      mem.updateModelScore('low-model', 'general', -1.0);
      mem.updateModelScore('high-model', 'general', 0.9);
      assert.equal(mem.getModelSkills('low-model').general, 10);
      assert.equal(mem.getModelSkills('high-model').general, 100);
    `);
  }, 90000);

  it('tracks migrated tables with real row changes (v11 events, v13 wwm_snapshot/wwm_build) and leaves untouched tables unmarked', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-migdirty-'));
    const dbFile = path.join(tmpDir, 'memory.db');
    try {
      const seed = new Database(dbFile);
      runSchemaMigrations(seed, { migrations: SCHEMA_MIGRATIONS.filter(m => m.version <= 10) });
      seed.prepare(`
        INSERT INTO events (id, guild_id, channel_id, title, timestamp, leader_id, status, created_at)
        VALUES ('ev1', 'g1', 'c1', 'Old Draft', 1, 'u1', 'draft', 1)
      `).run();
      seed.close();

      // Run a second pass inside a child process that captures markTableDirty calls
      const script = `
        import assert from 'node:assert/strict';
        const gh = await import('./src/database/githubDbSync.js');
        const mem = await import('./src/database/memoryDb.js');
        mem.initializeMemorySchemas();
        // Wait briefly for lazy import markTableDirty calls
        await new Promise(r => setTimeout(r, 100));
        const dirty = gh.getDirtyTables ? gh.getDirtyTables() : null;
        assert.equal(mem.db.prepare('SELECT status FROM events WHERE id = ?').get('ev1').status, 'published');
        if (dirty) {
          assert.ok(dirty.includes('events'), 'expected events dirty, got ' + JSON.stringify(dirty));
          assert.ok(!dirty.includes('wwm_build'), 'empty wwm_build should not be dirty');
          assert.ok(!dirty.includes('wwm_snapshot'), 'empty wwm_snapshot should not be dirty');
        }
      `;
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: repoRoot,
        env: { ...process.env, NODE_ENV: 'test', MEM_DB_PATH: dbFile, GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb') },
        encoding: 'utf8',
        timeout: 90000,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      safeRmDir(tmpDir);
    }

    // Direct unit check with mocked githubDbSync for exact dirty set
    return (async () => {
      vi.resetModules();
      const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-migdirty2-'));
      const dbFile2 = path.join(tmp2, 'memory.db');
      try {
        const seed2 = new Database(dbFile2);
        runSchemaMigrations(seed2, { migrations: SCHEMA_MIGRATIONS.filter(m => m.version <= 12) });
        seed2.prepare('INSERT INTO wwm_build (user_id, build_fp, first_seen, last_seen) VALUES (?, ?, 1, 1)').run('u1', 'fp1');
        seed2.prepare('INSERT INTO wwm_snapshot (user_id, fetched_at, build_fp, raw_json) VALUES (?, 1, ?, ?)').run('u1', 'fp1', '{}');
        seed2.close();

        process.env.MEM_DB_PATH = dbFile2;
        const markTableDirty = vi.fn();
        vi.doMock('./githubDbSync.js', () => ({ markTableDirty }));
        const mem2 = await import('./memoryDb.js');
        mem2.initializeMemorySchemas();
        await new Promise((r) => setTimeout(r, 50));
        const called = markTableDirty.mock.calls.map(c => c[0]);
        expect(called).toContain('wwm_snapshot');
        expect(called).toContain('wwm_build');
        expect(called).not.toContain('events');
        expect(called).not.toContain('schema_migrations');
        await mem2.closeDb();
      } finally {
        delete process.env.MEM_DB_PATH;
        safeRmDir(tmp2);
      }
    })();
  }, 90000);

  it('pre-warms welcome DM cache with real timestamps, coerces numeric ign/uid, and scopes relationship removal', async () => {
    // DB-11: expired pre-warmed welcome DM row is evicted on cleanup tick
    vi.useFakeTimers();
    vi.resetModules();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-wlc-'));
    const dbFile = path.join(tmpDir, 'memory.db');
    try {
      const seed = new Database(dbFile);
      applySchemaMigrations(seed);
      const oldTs = Date.now() - 3 * 24 * 60 * 60 * 1000;
      seed.prepare('INSERT INTO welcome_dm_sent (user_id, timestamp) VALUES (?, ?)').run('u-old', oldTs);
      seed.close();

      process.env.MEM_DB_PATH = dbFile;
      vi.doMock('./githubDbSync.js', () => ({ markTableDirty: () => {} }));
      const dbMod = await import('./db.js');
      const memMod = await import('./memoryDb.js');
      // Trigger initDb() pre-warm
      expect(dbMod.hasDmBeenSent('u-old')).toBe(true);
      // Delete row from SQLite; if cache kept undefined timestamp, cleanup won't evict it.
      memMod.db.prepare('DELETE FROM welcome_dm_sent WHERE user_id = ?').run('u-old');
      expect(dbMod.hasDmBeenSent('u-old')).toBe(true);
      // Advance 1 hour so cleanup runs and evicts the expired pre-warmed entry
      vi.advanceTimersByTime(60 * 60 * 1000 + 10);
      expect(dbMod.hasDmBeenSent('u-old')).toBe(false);
      dbMod.stopWelcomeDmCacheCleanup();
      await memMod.closeDb();
    } finally {
      delete process.env.MEM_DB_PATH;
      vi.useRealTimers();
      safeRmDir(tmpDir);
    }

    // DB-16 + DB-07 in isolated process
    runIsolated(`
      import assert from 'node:assert/strict';
      const { initializeMemorySchemas } = await import('./src/database/memoryDb.js');
      initializeMemorySchemas();
      const { saveProfile, getProfile, removeUserFromRelationships } = await import('./src/database/db.js');
      const R = await import('./src/database/rewardDb.js');

      // DB-16: numeric UID/IGN coerced to string before uniqueness check
      saveProfile('u1', { game_username: '123456', game_uid: '1234567890' }, 'one');
      assert.throws(() => saveProfile('u2', { game_uid: 1234567890 }, 'two'), (e) => e.code === 'UID_TAKEN');
      assert.throws(() => saveProfile('u2', { game_username: 123456 }, 'two'), (e) => e.code === 'IGN_TAKEN');

      // DB-07: keep relationship when membership is unknown
      saveProfile('a', { game_username: 'Alpha', partners: ['b'] }, 'a');
      saveProfile('b', { game_username: 'Beta', partners: ['a'] }, 'b');
      removeUserFromRelationships('a');
      assert.deepEqual(getProfile('b').partners, ['a']);

      // DB-07: keep relationship when sharing another server in guild_memberships
      for (const [g, u] of [['g1', 'a'], ['g2', 'a'], ['g1', 'b'], ['g2', 'b'], ['g1', 'c']]) {
        R.requestGuildMembership(g, u, u, u);
        R.reviewGuildMembership(g, u, { approve: true }, 'admin', 'admin');
      }
      saveProfile('c', { game_username: 'Gamma', partners: ['a'] }, 'c');
      removeUserFromRelationships('a', { leftGuildId: 'g2' });
      assert.deepEqual(getProfile('b').partners, ['a']);

      // DB-07: drop only when no other server is shared (explicit cache set)
      removeUserFromRelationships('a', { leftGuildId: 'g2', sharedUserIds: new Set(['b']), membershipKnown: true });
      // c is in g1 with a in guild_memberships, so also test explicit removal when a leaves g1
      R.reviewGuildMembership('g1', 'a', { approve: false }, 'admin', 'admin');
      removeUserFromRelationships('a', { leftGuildId: 'g1', sharedUserIds: new Set(['b']), membershipKnown: true });
      assert.deepEqual(getProfile('b').partners, ['a']);
      assert.deepEqual(getProfile('c').partners, []);
    `);
  }, 90000);

  it('adds reward scheduler and promotion indexes via fresh schema and migration v15', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-idx-'));
    try {
      // Fresh DB
      const fresh = new Database(path.join(tmpDir, 'fresh.db'));
      applySchemaMigrations(fresh);
      const expectedIndexes = [
        'idx_ga_reports_status_created',
        'idx_reward_campaigns_status_closes',
        'idx_reward_claims_status_expires',
        'idx_reward_claims_item_status_claimed',
      ];
      for (const idx of expectedIndexes) {
        const row = fresh.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name = ?").get(idx);
        expect(row?.name, `missing ${idx} on fresh DB`).toBe(idx);
      }

      // Query plans use the new indexes instead of full table scans
      const p1 = fresh.prepare(`
        EXPLAIN QUERY PLAN
        SELECT id, guild_id FROM reward_claims
        WHERE status IN ('reserved', 'pending_confirmation')
          AND reserved_expires_at IS NOT NULL AND reserved_expires_at <= 100
        ORDER BY reserved_expires_at ASC LIMIT 200
      `).all().map(r => r.detail).join(' ');
      const p2 = fresh.prepare(`
        EXPLAIN QUERY PLAN
        SELECT id, guild_id FROM reward_campaigns
        WHERE status IN ('open', 'distributing') AND closes_at IS NOT NULL AND closes_at <= 100
      `).all().map(r => r.detail).join(' ');
      const p3 = fresh.prepare(`
        EXPLAIN QUERY PLAN
        SELECT id, guild_id, week_key, created_at FROM guild_activity_reports
        WHERE status IN ('accepted', 'awaiting_confirm', 'flagged')
      `).all().map(r => r.detail).join(' ');
      expect(p1).toContain('idx_reward_claims_status_expires');
      expect(p2).toContain('idx_reward_campaigns_status_closes');
      expect(p3).toContain('idx_ga_reports_status_created');
      fresh.close();

      // Upgraded DB from v14 -> v15
      const up = new Database(path.join(tmpDir, 'upgrade.db'));
      runSchemaMigrations(up, { migrations: SCHEMA_MIGRATIONS.filter(m => m.version <= 14) });
      // Drop indexes if v6 already created them on fresh v14 build, simulating pre-fix v14 DB
      for (const idx of expectedIndexes) up.exec(`DROP INDEX IF EXISTS ${idx}`);
      const res = applySchemaMigrations(up);
      expect(res.applied.map(m => m.version)).toContain(15);
      for (const idx of expectedIndexes) {
        const row = up.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name = ?").get(idx);
        expect(row?.name, `missing ${idx} after upgrade`).toBe(idx);
      }
      up.close();
    } finally {
      safeRmDir(tmpDir);
    }
  });

  it('guildMemberRemove passes client guild cache membership safely to removeUserFromRelationships', async () => {
    vi.resetModules();
    const calls = [];
    const handlers = new Map();
    vi.doMock('../utils/syncManager.js', () => ({ isBotActive: () => true }));
    vi.doMock('../utils/dbLock.js', () => ({ waitForDb: async () => {} }));
    vi.doMock('../utils/activeMemberSync.js', () => ({
      syncActiveMemberThreads: async () => {},
      removeActiveMemberThread: async () => {},
      syncMemberProfileInAllGuilds: async () => {},
      getOrCreateSetProfileChannel: async () => null,
    }));
    vi.doMock('./db.js', () => ({
      getGuildApproval: () => ({ status: 'approved' }),
      saveGuildApproval: () => {},
      markMembersAsSentBulk: () => {},
      hasDmBeenSent: () => true,
      markDmSent: () => {},
      saveProfile: () => {},
      removeUserFromRelationships: (id, opts) => calls.push({ id, opts }),
      getDefaultProfile: (id) => ({ user_id: id }),
    }));

    const { registerGuildEvents } = await import('../events/guildEvents.js');
    const sharedGuildMembers = new Map([['leaver', {}], ['shared-friend', {}]]);
    const client = {
      on: (event, fn) => handlers.set(event, fn),
      guilds: {
        cache: new Map([
          ['g-left', { id: 'g-left', memberCount: 2, members: { cache: new Map([['leaver', {}]]) } }],
          ['g-other', { id: 'g-other', memberCount: 2, members: { cache: sharedGuildMembers } }],
        ]),
      },
    };
    registerGuildEvents(client);
    await handlers.get('guildMemberRemove')({ id: 'leaver', user: { bot: false, tag: 'leaver#1' }, guild: { id: 'g-left' }, client });
    expect(calls).toHaveLength(1);
    expect(calls[0].id).toBe('leaver');
    expect(calls[0].opts.leftGuildId).toBe('g-left');
    expect(calls[0].opts.membershipKnown).toBe(true);
    expect([...calls[0].opts.sharedUserIds]).toEqual(['shared-friend']);

    // Partial cache on another guild marks membershipKnown=false so relationships are preserved.
    calls.length = 0;
    client.guilds.cache.set('g-other', { id: 'g-other', memberCount: 50, members: { cache: sharedGuildMembers } });
    await handlers.get('guildMemberRemove')({ id: 'leaver', user: { bot: false, tag: 'leaver#1' }, guild: { id: 'g-left' }, client });
    expect(calls).toHaveLength(1);
    expect(calls[0].opts.membershipKnown).toBe(false);
    vi.doUnmock('./db.js');
  });
});
