import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'libsql';
import express from 'express';
import { applySchemaMigrations, getSchemaVersion, SCHEMA_VERSION } from '../database/schema/index.js';
import { createWwmDb } from './wwmDb.js';
import { createWwmService, REPO_URL } from './wwmService.js';
import { setOfficialDictForTests, resetOfficialDictForTests } from './officialDict.js';
import { registerWwmRoutes } from '../dashboard/routes/wwm.js';

const DICT = {
  version: 'test-1',
  baseUrl: 'https://dict.test',
  fetchedAt: Date.now(),
  dicts: {
    equip: { '1101773': { id: 1101773, star: 5, icon_url: 'https://icon.test/eq.png' } },
    head: { '70241': { id: 70241, pic_url: 'https://icon.test/head.png' } },
    base_school: { '6': { id: 6, name: 'Midnight Blades', menpai_pic_url: 'https://icon.test/school.png' } },
    kongfu: {
      '20204': { id: 20204, pic_url: 'https://icon.test/k1.png' },
      '20205': { id: 20205, pic_url: 'https://icon.test/k2.png' },
    },
    xinfa: {
      '46': { id: 46, name: 'Evasive Charge', icon_url: 'https://icon.test/x46.png' },
      '83': { id: 83, name: 'Inner 83', icon_url: 'https://icon.test/x83.png' },
    },
    qishu: {
      '2': { id: 2, name: "Dragon's Breath", pic_url: 'https://icon.test/q2.png' },
      '60': { id: 60, name: 'Mystic 60', pic_url: 'https://icon.test/q60.png' },
    },
  },
};

function makeBundle(sha = 'sha-1') {
  return {
    sha,
    fetchedAt: '2026-12-19T00:00:00.000Z',
    builds: [
      { id: 'b1', name: 'Stonesplit Might', group: 'g1', path: 'data/build/g1/b1.json', raw: {} },
      { id: 'b2', name: 'Other Build', group: 'g2', path: 'data/build/g2/b2.json', raw: {} },
    ],
    paths: {},
    rotations: {},
    martialArts: {},
    innerWays: {},
    mystic: {},
    gear: {},
    gearSets: {},
    importMap: {},
    affixMap: {},
    profileMap: {
      martialArts: {
        '20204': { name: 'Trialedge Spear', weapon: 'trialedge' },
        '20205': { name: 'Peakwane Spear', weapon: 'peakwane' },
      },
      innerWays: { '46': { name: 'Evasive Charge', innerWay: 'EvasiveCharge' } },
    },
    glossary: [],
    translations: [],
    skipped: [],
  };
}

function makeRole(over = {}) {
  return {
    roleId: '0019608928',
    roleName: 'Volt-Z',
    roleAvatar: '70241',
    level: 100,
    crDay: 398,
    onlineTime: 13017251,
    createTime: 1763368489,
    school: 6,
    maxXiuWeiKungFu: 41171,
    fashionScore: 30552,
    kongfuMain: 20204,
    kongfuSub: 20205,
    passiveSlots: [46, 83],
    battleQs: { '1': 2, '6': 60 },
    wearEquips: { '1': 1101773 },
    wearEquipsDetailed: {
      '1': {
        no: '1101773',
        exVo: {
          durability: 45,
          baseAttrs: { MIN_W_ATK: 75 },
          baseAffixes: [{ equipmentDetails: [10113002, 72.7, 0.8, 2, true] }],
        },
      },
    },
    ...over,
  };
}

function makeEngine(initialBundle = makeBundle()) {
  let bundle = initialBundle;
  const engine = {
    ENGINE_VERSION: 'test-engine-1',
    calls: { mapGear: 0, matchBuild: 0, estimateDps: 0 },
    fixedDps: 48200,
    setBundle(b) {
      bundle = b;
    },
    async syncBundle() {
      return bundle;
    },
    async getBundle() {
      return bundle;
    },
    startBundleScheduler() {},
    buildFingerprint(role) {
      return `fp-${role.kongfuMain}-${role.kongfuSub}-${role.wearEquips?.['1'] ?? 'none'}`;
    },
    mapGear(role) {
      engine.calls.mapGear += 1;
      const itemId = role.wearEquips?.['1'] ?? 1101773;
      return {
        stats: { minPhys: 75, maxPhys: 175 },
        gear: [
          {
            slot: '1',
            slotName: 'Left Weapon',
            itemId,
            durability: 45,
            baseAttrs: [{ key: 'MIN_W_ATK', repoKey: 'minPhys', label: 'minPhys', value: 75, known: true }],
            affixes: [
              { affixId: 10113002, repoKey: 'maxPhys', label: 'maxPhys', value: 72.7, rollQuality: 0.8, tier: 2, known: true },
              { affixId: 999, repoKey: null, label: 'Unrecognized affix (999)', value: 1, rollQuality: 1, tier: 1, known: false },
            ],
          },
        ],
        unknown: [{ kind: 'affix', id: '999' }],
      };
    },
    matchBuild(role, b) {
      engine.calls.matchBuild += 1;
      const artName = (id) =>
        b.profileMap?.martialArts?.[String(id)]?.name ?? (id !== undefined && id !== null ? `Unrecognized (${id})` : 'Unrecognized');
      const martialMain = { id: role.kongfuMain ?? null, name: artName(role.kongfuMain), key: 'trialedge' };
      const martialSub = { id: role.kongfuSub ?? null, name: artName(role.kongfuSub), key: 'peakwane' };
      if (role.forceUnmatched) {
        return {
          buildId: null,
          buildName: null,
          pathId: null,
          confidence: 0,
          method: 'none',
          martialMain,
          martialSub,
          innerWays: [],
          mysticSkills: [],
          candidates: [],
        };
      }
      const buildId = role.forcedBuildId ?? 'b1';
      const build = b.builds.find((x) => x.id === buildId);
      return {
        buildId,
        buildName: build?.name ?? null,
        pathId: 'p1',
        confidence: 0.94,
        method: 'id',
        martialMain,
        martialSub,
        innerWays: (role.passiveSlots || []).map((id) => ({
          id,
          name: b.profileMap?.innerWays?.[String(id)]?.name ?? `Unrecognized (${id})`,
          key: 'x',
        })),
        mysticSkills: Object.values(role.battleQs || {}).map((id) => ({ id, name: `Unrecognized (${id})`, key: null })),
        candidates: [
          { id: buildId, name: build?.name ?? null, confidence: 0.94 },
          { id: 'b2', name: 'Other Build', confidence: 0.4 },
        ],
      };
    },
    estimateDps({ match, bundle: b }) {
      engine.calls.estimateDps += 1;
      if (!match.buildId) return { dps: null, reason: 'Unmatched build', breakdown: null, notes: [] };
      const build = b.builds.find((x) => x.id === match.buildId);
      if (!build) return { dps: null, reason: `Build ${match.buildId} not found in bundle`, breakdown: null, notes: [] };
      return {
        dps: engine.fixedDps,
        breakdown: {
          critRate: 0.4,
          affinityRate: 0.1,
          abrasionRate: 0.2,
          normalRate: 0.3,
          penetrationMult: 1.1,
          dmgBonus: 1.2,
          avgHit: 1000,
          rotationSeconds: 10,
        },
        notes: ['stub note'],
      };
    },
  };
  return engine;
}

function makeTestDb() {
  const raw = new Database(':memory:');
  applySchemaMigrations(raw);
  const helpers = {
    get: (sql, args = []) => raw.prepare(sql).get(...args),
    all: (sql, args = []) => raw.prepare(sql).all(...args),
    run: (sql, args = []) => {
      const r = raw.prepare(sql).run(...args);
      return { rowsAffected: r.changes, lastInsertRowid: BigInt(r.lastInsertRowid || 0) };
    },
  };
  return { raw, db: createWwmDb(helpers) };
}

describe('WWM schema migration + service', () => {
  let raw;
  let db;
  let engine;
  let now;
  let service;

  beforeEach(() => {
    setOfficialDictForTests(DICT);
    ({ raw, db } = makeTestDb());
    engine = makeEngine();
    now = 1_800_000_000_000;
    service = createWwmService({ engine, db, now: () => now, getOfficialDict: async () => DICT });
  });

  afterEach(() => {
    try {
      raw.close();
    } catch {}
    resetOfficialDictForTests();
  });

  it('migration creates the wwm tables, index and unique constraint', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(12);
    expect(getSchemaVersion(raw)).toBe(SCHEMA_VERSION);
    const tables = raw
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'wwm_%' ORDER BY name")
      .all()
      .map((r) => r.name);
    expect(tables).toEqual(['wwm_build', 'wwm_link', 'wwm_snapshot']);
    const idx = raw
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_wwm_snapshot_user_fetched'")
      .get();
    expect(idx).toBeTruthy();
    const cols = raw.prepare('PRAGMA table_info(wwm_build)').all().map((c) => c.name);
    expect(cols).toEqual(
      expect.arrayContaining([
        'id',
        'user_id',
        'build_fp',
        'first_seen',
        'last_seen',
        'times_seen',
        'label',
        'pinned',
        'matched_build_override',
        'card_json',
        'detail_json',
        'dps',
        'bundle_sha',
        'engine_ver',
      ])
    );
    // UNIQUE(user_id, build_fp)
    raw
      .prepare('INSERT INTO wwm_build (user_id, build_fp, first_seen, last_seen) VALUES (?, ?, ?, ?)')
      .run('u1', 'fp1', 1, 1);
    expect(() =>
      raw
        .prepare('INSERT INTO wwm_build (user_id, build_fp, first_seen, last_seen) VALUES (?, ?, ?, ?)')
        .run('u1', 'fp1', 2, 2)
    ).toThrow(/UNIQUE/i);
  });

  it('processSnapshot creates a ranked BuildCard, link and BuildDetail', async () => {
    const res = await service.processSnapshot('user-1', makeRole());
    expect(res.isNewBuild).toBe(true);
    expect(res.rank).toBe(1);
    const card = res.build;
    expect(card).toMatchObject({
      rank: 1,
      label: 'Stonesplit Might',
      isCurrent: true,
      pinned: false,
      isNew: true,
      timesSeen: 1,
      dps: 48200,
      dpsReason: null,
      matchConfidence: 0.94,
      matchMethod: 'id',
      matchedBuild: {
        id: 'b1',
        name: 'Stonesplit Might',
        pathId: 'p1',
        url: 'https://github.com/greydust/where-builds-meet/blob/main/data/build/g1/b1.json',
      },
    });
    expect(card.gearScore).toBe(63);
    expect(card.firstSeen).toBe(new Date(now).toISOString());
    expect(card.martialMain).toEqual({ id: 20204, name: 'Trialedge Spear', iconUrl: 'https://icon.test/k1.png' });
    expect(card.martialSub).toEqual({ id: 20205, name: 'Peakwane Spear', iconUrl: 'https://icon.test/k2.png' });
    expect(card.innerWays).toEqual([
      { id: 46, name: 'Evasive Charge', iconUrl: 'https://icon.test/x46.png' },
      { id: 83, name: 'Inner 83', iconUrl: 'https://icon.test/x83.png' },
    ]);
    expect(card.mysticSkills).toEqual([
      { id: 2, name: "Dragon's Breath", iconUrl: 'https://icon.test/q2.png' },
      { id: 60, name: 'Mystic 60', iconUrl: 'https://icon.test/q60.png' },
    ]);
    expect(card.gearRarities).toEqual([{ slot: 1, star: 5 }]);

    const listed = await service.listBuilds('user-1', 'dps');
    expect(listed.meta).toEqual({
      bundleSha: 'sha-1',
      bundleFetchedAt: '2026-12-19T00:00:00.000Z',
      buildCount: 2,
      engineVersion: 'test-engine-1',
      previousBundleSha: null,
      recalculatedAt: null,
    });
    expect(listed.link).toMatchObject({
      roleId: '0019608928',
      roleName: 'Volt-Z',
      level: 100,
      school: { id: 6, name: 'Midnight Blades', iconUrl: 'https://icon.test/school.png' },
      avatarUrl: 'https://icon.test/head.png',
      playTimeHours: 3615.9,
      daysInJianghu: 398,
      martialMastery: 41171,
      eleganceScore: 30552,
      lastFetchAt: new Date(now).toISOString(),
      lastFetchStatus: 'ok',
    });

    const detail = await service.getBuild('user-1', card.id);
    expect(detail.id).toBe(card.id);
    expect(detail.bundleSha).toBe('sha-1');
    expect(detail.breakdown).toMatchObject({ critRate: 0.4, rotationSeconds: 10 });
    expect(detail.stats).toEqual({ minPhys: 75, maxPhys: 175 });
    expect(detail.notes).toEqual(['stub note']);
    expect(detail.candidates).toEqual([
      { id: 'b1', name: 'Stonesplit Might', confidence: 0.94 },
      { id: 'b2', name: 'Other Build', confidence: 0.4 },
    ]);
    expect(detail.gear).toHaveLength(1);
    const g = detail.gear[0];
    expect(g).toMatchObject({
      slot: 1,
      slotName: 'Left Weapon',
      itemId: 1101773,
      star: 5,
      iconUrl: 'https://icon.test/eq.png',
      durability: 45,
    });
    expect(g.baseAttrs).toEqual([{ key: 'minPhys', label: 'minPhys', value: 75, known: true }]);
    expect(g.affixes[0]).toEqual({
      affixId: 10113002,
      key: 'maxPhys',
      label: 'maxPhys',
      value: 72.7,
      rollQuality: 0.8,
      tier: 2,
      known: true,
    });
    expect(g.affixes[1]).toEqual({
      affixId: 999,
      key: null,
      label: 'Unrecognized affix (999)',
      value: 1,
      rollQuality: 1,
      tier: 1,
      known: false,
    });

    // Same build again -> dedupe (same id/row), timesSeen increments.
    now += 1000;
    const res2 = await service.processSnapshot('user-1', makeRole());
    expect(res2.isNewBuild).toBe(false);
    expect(res2.build.id).toBe(card.id);
    expect(res2.build.timesSeen).toBe(2);
    expect(res2.build.isNew).toBe(false);
    expect(res2.build.isCurrent).toBe(true);
    expect(await db.countSnapshots('user-1')).toBe(2);
    expect((await db.listBuilds('user-1')).length).toBe(1);
  });

  it('unmatched builds become Custom build with null DPS and a reason', async () => {
    const res = await service.processSnapshot('u2', makeRole({ roleId: 'r2', forceUnmatched: true }));
    expect(res.build.label).toBe('Custom build');
    expect(res.build.dps).toBeNull();
    expect(res.build.dpsReason).toBe('Unmatched build');
    expect(res.build.matchedBuild).toBeNull();
    expect(res.build.matchMethod).toBe('none');
    expect(res.build.matchConfidence).toBe(0);
    const detail = await service.getBuild('u2', res.build.id);
    expect(detail.breakdown).toBeNull();
    expect(detail.notes).toEqual([]);
  });

  it('ranks by DPS desc (nulls last) and sorts by dps/recent/used', async () => {
    const a = await service.processSnapshot('u3', makeRole({ roleId: 'ra', kongfuMain: 20204 }));
    now += 1000;
    engine.fixedDps = 30000;
    const b = await service.processSnapshot('u3', makeRole({ roleId: 'ra', kongfuMain: 20205 }));
    expect(b.rank).toBe(2);
    expect(b.build.isCurrent).toBe(true);
    expect(b.build.isNew).toBe(true);

    now += 1000;
    engine.fixedDps = 20000;
    const c = await service.processSnapshot('u3', makeRole({ roleId: 'ra', kongfuMain: 10101 }));
    expect(c.rank).toBe(3);
    expect(c.build.dps).toBe(20000);

    // Lazy recompute of earlier builds: A was computed at 48200, B at 30000.
    const byDps = await service.listBuilds('u3', 'dps');
    expect(byDps.builds.map((x) => x.rank)).toEqual([1, 2, 3]);
    expect(byDps.builds.map((x) => x.dps)).toEqual([48200, 30000, 20000]);
    expect(byDps.builds.map((x) => x.isCurrent)).toEqual([false, false, true]);
    expect(byDps.builds.map((x) => x.isNew)).toEqual([false, false, true]);
    expect(byDps.builds.map((x) => x.id)).toEqual([a.build.id, b.build.id, c.build.id]);

    const byRecent = await service.listBuilds('u3', 'recent');
    expect(byRecent.builds.map((x) => x.id)).toEqual([c.build.id, b.build.id, a.build.id]);
    expect(byRecent.builds[0].rank).toBe(3);
    expect(byRecent.builds[2].rank).toBe(1);

    now += 1000;
    engine.fixedDps = 48200;
    await service.processSnapshot('u3', makeRole({ roleId: 'ra', kongfuMain: 20204 })); // A again (current)
    now += 1000;
    await service.processSnapshot('u3', makeRole({ roleId: 'ra', kongfuMain: 20204 })); // A again
    const byUsed = await service.listBuilds('u3', 'used');
    expect(byUsed.builds[0].id).toBe(a.build.id);
    expect(byUsed.builds[0].timesSeen).toBe(3);
    expect(byUsed.builds[0].isCurrent).toBe(true);

    // fallback invalid sort -> dps
    const fallback = await service.listBuilds('u3', 'bogus');
    expect(fallback.builds.map((x) => x.rank)).toEqual([1, 2, 3]);
  });

  it('recomputes lazily when bundle sha or engine version changes', async () => {
    const a = await service.processSnapshot('u4', makeRole({ roleId: 'r4' }));
    now += 1000;
    await service.updateBuild('u4', a.build.id, { label: 'Pinned Favourite', pinned: true });
    const before = engine.calls.estimateDps;

    engine.setBundle(makeBundle('sha-2'));
    engine.ENGINE_VERSION = 'test-engine-2';
    engine.fixedDps = 51000;

    const listed = await service.listBuilds('u4', 'dps');
    expect(engine.calls.estimateDps).toBeGreaterThan(before);
    expect(listed.builds[0]).toMatchObject({
      id: a.build.id,
      label: 'Pinned Favourite',
      pinned: true,
      dps: 51000,
    });
    expect(listed.meta).toMatchObject({
      bundleSha: 'sha-2',
      engineVersion: 'test-engine-2',
      previousBundleSha: 'sha-1',
    });
    expect(typeof listed.meta.recalculatedAt).toBe('string');
    expect(Number.isNaN(Date.parse(listed.meta.recalculatedAt))).toBe(false);

    const row = await db.getBuild('u4', a.build.id);
    expect(row.bundle_sha).toBe('sha-2');
    expect(row.engine_ver).toBe('test-engine-2');

    // Second read is not stale -> no extra recompute.
    const callsAfter = engine.calls.estimateDps;
    await service.listBuilds('u4', 'dps');
    expect(engine.calls.estimateDps).toBe(callsAfter);

    const meta = await service.getMeta();
    expect(meta).toEqual({
      bundleSha: 'sha-2',
      bundleFetchedAt: '2026-12-19T00:00:00.000Z',
      buildCount: 2,
      engineVersion: 'test-engine-2',
    });
  });

  it('updateBuild edits label, pin, and matchedBuildId override; deleteBuild removes', async () => {
    const a = await service.processSnapshot('u5', makeRole({ roleId: 'r5' }));
    const renamed = await service.updateBuild('u5', a.build.id, { label: '  My Build  ', pinned: true });
    expect(renamed).toMatchObject({ label: 'My Build', pinned: true });
    expect(renamed.breakdown).toBeUndefined();
    expect(renamed.stats).toBeUndefined();

    const cleared = await service.updateBuild('u5', a.build.id, { label: null, pinned: false });
    expect(cleared.label).toBe('Stonesplit Might');
    expect(cleared.pinned).toBe(false);

    // Override matched build to b2.
    const overridden = await service.updateBuild('u5', a.build.id, { matchedBuildId: 'b2' });
    expect(overridden.matchedBuild).toEqual({
      id: 'b2',
      name: 'Other Build',
      pathId: 'p1',
      url: 'https://github.com/greydust/where-builds-meet/blob/main/data/build/g2/b2.json',
    });
    expect(overridden.matchConfidence).toBe(1);
    expect(overridden.matchMethod).toBe('id');
    expect(overridden.dps).toBe(48200);
    const row = await db.getBuild('u5', a.build.id);
    expect(row.matched_build_override).toBe('b2');

    // Unknown override id -> null dps + reason.
    const unknown = await service.updateBuild('u5', a.build.id, { matchedBuildId: 'zzz' });
    expect(unknown.matchedBuild.id).toBe('zzz');
    expect(unknown.matchedBuild.name).toBe('Unknown build #zzz');
    expect(unknown.dps).toBeNull();
    expect(unknown.dpsReason).toContain('zzz');

    // Clear override -> back to matched b1.
    const restored = await service.updateBuild('u5', a.build.id, { matchedBuildId: null });
    expect(restored.matchedBuild.id).toBe('b1');
    expect(restored.dps).toBe(48200);
    expect(restored.dpsReason).toBeNull();

    expect(await service.updateBuild('u5', 999999, { pinned: true })).toBeNull();
    expect(await service.deleteBuild('u5', a.build.id)).toBe(true);
    expect(await service.getBuild('u5', a.build.id)).toBeNull();
    expect(await service.deleteBuild('u5', a.build.id)).toBe(false);
  });

  it('deleteLink wipes link, snapshots and builds for that user only', async () => {
    await service.processSnapshot('u6', makeRole({ roleId: 'r6', kongfuMain: 20204 }));
    await service.processSnapshot('u6', makeRole({ roleId: 'r6', kongfuMain: 20205 }));
    await service.processSnapshot('other', makeRole({ roleId: 'ro', kongfuMain: 20204 }));

    await service.deleteLink('u6');
    const listed = await service.listBuilds('u6', 'dps');
    expect(listed.link).toBeNull();
    expect(listed.builds).toEqual([]);
    expect(await db.countSnapshots('u6')).toBe(0);
    expect((await db.listBuilds('u6')).length).toBe(0);

    const other = await service.listBuilds('other', 'dps');
    expect(other.link).not.toBeNull();
    expect(other.builds.length).toBe(1);
  });

  it('prunes snapshots older than 90 days and beyond the newest 50', async () => {
    for (let i = 0; i < 55; i += 1) {
      await service.processSnapshot('u7', makeRole({ roleId: 'r7' }));
      now += 1000;
    }
    expect(await db.countSnapshots('u7')).toBe(50);

    // Jump past 90 days; next snapshot prunes everything older than cutoff.
    now += 91 * 24 * 60 * 60 * 1000;
    await service.processSnapshot('u7', makeRole({ roleId: 'r7' }));
    const rows = raw.prepare('SELECT fetched_at FROM wwm_snapshot WHERE user_id = ?').all('u7');
    expect(rows.length).toBe(1);
    expect(rows[0].fetched_at).toBe(now);
  });

  it('tolerates missing/extra roleInfo fields and engine failures', async () => {
    const minimal = { roleId: 'only-id', unexpectedField: { nested: true } };
    const res = await service.processSnapshot('u8', minimal);
    expect(res.build.martialMain).toEqual({ id: null, name: 'Unknown', iconUrl: null });
    expect(res.build.innerWays).toEqual([]);
    expect(res.build.mysticSkills).toEqual([]);
    const listed = await service.listBuilds('u8', 'dps');
    expect(listed.link.roleName).toBe('Role only-id');
    expect(listed.link.school).toEqual({ id: null, name: 'Unknown', iconUrl: null });
    expect(listed.link.avatarUrl).toBeNull();
    expect(listed.link.playTimeHours).toBeNull();

    // Engine methods throwing must not blow up the snapshot.
    const brokenEngine = {
      ENGINE_VERSION: 'broken-1',
      async getBundle() {
        return makeBundle('sha-1');
      },
      buildFingerprint() {
        throw new Error('fp boom');
      },
      mapGear() {
        throw new Error('map boom');
      },
      matchBuild() {
        throw new Error('match boom');
      },
      estimateDps() {
        throw new Error('dps boom');
      },
    };
    const brokenService = createWwmService({
      engine: brokenEngine,
      db,
      now: () => now,
      getOfficialDict: async () => DICT,
    });
    const out = await brokenService.processSnapshot('u9', makeRole({ roleId: 'r9' }));
    expect(out.build.label).toBe('Custom build');
    expect(out.build.dps).toBeNull();
    expect(out.build.dpsReason).toBeTruthy();
    expect(out.build.matchedBuild).toBeNull();

    // Engine without bundle access: listBuilds still returns stored cards and
    // processSnapshot rejects cleanly (route maps that to 503).
    const deadService = createWwmService({ engine: {}, db, now: () => now, getOfficialDict: async () => DICT });
    const deadList = await deadService.listBuilds('u9', 'dps');
    expect(deadList.builds.length).toBe(1);
    expect(deadList.meta).toEqual({
      bundleSha: null,
      bundleFetchedAt: null,
      buildCount: 0,
      engineVersion: null,
      previousBundleSha: null,
      recalculatedAt: null,
    });
    await expect(deadService.processSnapshot('u9', makeRole())).rejects.toThrow();
  });

  it('gives custom builds (dps null) a numeric gearScore and keeps dps full precision', async () => {
    const custom = await service.processSnapshot('u-custom', makeRole({ roleId: 'rc', forceUnmatched: true }));
    expect(custom.build.dps).toBeNull();
    expect(custom.build.dpsReason).toBeTruthy();
    expect(custom.build.gearScore).toBe(63);

    engine.fixedDps = 48200.123456;
    const precise = await service.processSnapshot('u-precise', makeRole({ roleId: 'rp', kongfuMain: 20204 }));
    expect(precise.build.dps).toBe(48200.123456);
    expect(precise.build.gearScore).toBe(63);
  });

  it('keeps all candidates from the engine in sorted order on build detail', async () => {
    const baseMatch = engine.matchBuild.bind(engine);
    engine.matchBuild = (role, b) => {
      const m = baseMatch(role, b);
      return {
        ...m,
        candidates: [0.2, 0.95, 0.5, 0.7, 0.1, 0.88, 0.33].map((confidence, i) => ({
          id: `cand-${i}`,
          name: `Cand ${i}`,
          confidence,
        })),
      };
    };
    const res = await service.processSnapshot('u-cand', makeRole({ roleId: 'rcand' }));
    const detail = await service.getBuild('u-cand', res.build.id);
    expect(detail.candidates).toHaveLength(7);
    const confs = detail.candidates.map((c) => c.confidence);
    expect(confs).toEqual([...confs].sort((a, b) => b - a));
    expect(detail.candidates[0]).toEqual({ id: 'cand-1', name: 'Cand 1', confidence: 0.95 });
    expect(detail.gearScore).toBe(63);
  });

  it('works without the engine dictionary (Unknown #id fallback)', async () => {
    const noDictService = createWwmService({
      engine,
      db,
      now: () => now,
      getOfficialDict: async () => {
        throw new Error('offline');
      },
    });
    const role = makeRole({
      kongfuMain: 99999,
      passiveSlots: [777],
      battleQs: { '1': 888 },
    });
    const res = await noDictService.processSnapshot('u10', role);
    expect(res.build.martialMain).toEqual({ id: 99999, name: 'Unknown #99999', iconUrl: null });
    // profile-map fallback still resolves inner way 46 if present
    expect(res.build.mysticSkills).toEqual([{ id: 888, name: 'Unknown #888', iconUrl: null }]);
    expect(res.build.innerWays[0]).toEqual({ id: 777, name: 'Unknown #777', iconUrl: null });
    expect(res.build.gearRarities).toEqual([{ slot: 1, star: null }]);
  });
});

// ── HTTP route tests ─────────────────────────────────────────────────────────

describe('WWM routes', () => {
  let raw;
  let db;
  let engine;
  let now;
  let service;
  let server;
  let base;

  function fakeRequireAuth(req, res, next) {
    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('Bearer ')) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    req.user = { userId: auth.slice('Bearer '.length) };
    return next();
  }

  async function api(path, { method = 'GET', token = 'route-user', body } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  }

  beforeEach(async () => {
    setOfficialDictForTests(DICT);
    ({ raw, db } = makeTestDb());
    engine = makeEngine();
    now = 1_800_000_000_000;
    service = createWwmService({ engine, db, now: () => now, getOfficialDict: async () => DICT });
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    registerWwmRoutes(app, { requireAuth: fakeRequireAuth, service });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    try {
      raw.close();
    } catch {}
    resetOfficialDictForTests();
  });

  it('requires auth and validates roleInfo loosely', async () => {
    const unauth = await api('/api/wwm/builds', { token: '' });
    expect(unauth.status).toBe(401);

    const bad1 = await api('/api/wwm/snapshot', { method: 'POST', body: {} });
    expect(bad1.status).toBe(400);
    expect(bad1.json.ok).toBe(false);
    expect(bad1.json.error).toBeTruthy();

    const bad2 = await api('/api/wwm/snapshot', { method: 'POST', body: { roleInfo: {} } });
    expect(bad2.status).toBe(400);

    const bad3 = await api('/api/wwm/snapshot', { method: 'POST', body: { roleInfo: 'nope' } });
    expect(bad3.status).toBe(400);
  });

  it('full CRUD flow: snapshot -> list -> detail -> patch -> meta -> delete -> unlink', async () => {
    // Snapshot with a ~40KB payload to confirm the body limit is comfortable.
    const role = makeRole({ roleId: 'route-role', padding: 'x'.repeat(40000) });
    const created = await api('/api/wwm/snapshot', { method: 'POST', body: { roleInfo: role } });
    expect(created.status).toBe(200);
    expect(created.json.ok).toBe(true);
    expect(created.json.isNewBuild).toBe(true);
    expect(created.json.rank).toBe(1);
    const id = created.json.build.id;
    expect(created.json.build.label).toBe('Stonesplit Might');

    now += 1000;
    const listed = await api('/api/wwm/builds?sort=recent');
    expect(listed.status).toBe(200);
    expect(listed.json.ok).toBe(true);
    expect(listed.json.link.roleName).toBe('Volt-Z');
    expect(listed.json.meta.buildCount).toBe(2);
    expect(listed.json.builds).toHaveLength(1);

    const detail = await api(`/api/wwm/builds/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.json.ok).toBe(true);
    expect(detail.json.build.breakdown.critRate).toBe(0.4);
    expect(detail.json.build.gear).toHaveLength(1);

    const missing = await api('/api/wwm/builds/999999');
    expect(missing.status).toBe(404);
    expect(missing.json.ok).toBe(false);

    const notNum = await api('/api/wwm/builds/abc');
    expect(notNum.status).toBe(404);

    const patched = await api(`/api/wwm/builds/${id}`, {
      method: 'PATCH',
      body: { label: 'Renamed', pinned: true },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.ok).toBe(true);
    expect(patched.json.build.label).toBe('Renamed');
    expect(patched.json.build.pinned).toBe(true);
    expect(patched.json.build.breakdown).toBeUndefined();

    const badPatch = await api(`/api/wwm/builds/${id}`, { method: 'PATCH', body: { label: 123 } });
    expect(badPatch.status).toBe(400);
    const badPatch2 = await api(`/api/wwm/builds/${id}`, { method: 'PATCH', body: { matchedBuildId: {} } });
    expect(badPatch2.status).toBe(400);
    const patchMissing = await api('/api/wwm/builds/424242', { method: 'PATCH', body: { pinned: true } });
    expect(patchMissing.status).toBe(404);

    const meta = await api('/api/wwm/meta');
    expect(meta.status).toBe(200);
    expect(meta.json).toEqual({
      ok: true,
      meta: {
        bundleSha: 'sha-1',
        bundleFetchedAt: '2026-12-19T00:00:00.000Z',
        buildCount: 2,
        engineVersion: 'test-engine-1',
      },
    });

    const deleted = await api(`/api/wwm/builds/${id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    expect(deleted.json).toEqual({ ok: true });
    const deletedAgain = await api(`/api/wwm/builds/${id}`, { method: 'DELETE' });
    expect(deletedAgain.status).toBe(404);

    // Create again, then unlink wipes everything.
    const created2 = await api('/api/wwm/snapshot', { method: 'POST', body: { roleInfo: makeRole({ roleId: 'route-role' }) } });
    expect(created2.status).toBe(200);
    const unlinked = await api('/api/wwm/link', { method: 'DELETE' });
    expect(unlinked.status).toBe(200);
    expect(unlinked.json).toEqual({ ok: true });
    const after = await api('/api/wwm/builds');
    expect(after.json.link).toBeNull();
    expect(after.json.builds).toEqual([]);
  });

  it('returns 404 builds when there is no link and surfaces service failure as {ok:false}', async () => {
    const empty = await api('/api/wwm/builds');
    expect(empty.status).toBe(200);
    expect(empty.json).toMatchObject({ ok: true, link: null, builds: [] });

    const failing = express();
    failing.use(express.json());
    registerWwmRoutes(failing, {
      requireAuth: fakeRequireAuth,
      service: {
        processSnapshot: async () => {
          throw new Error('WWM data bundle unavailable');
        },
      },
    });
    const s2 = await new Promise((resolve) => {
      const s = failing.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const url = `http://127.0.0.1:${s2.address().port}/api/wwm/snapshot`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { authorization: 'Bearer x', 'content-type': 'application/json' },
        body: JSON.stringify({ roleInfo: makeRole() }),
      });
      expect(res.status).toBe(503);
      const json = await res.json();
      expect(json.ok).toBe(false);
      expect(json.error).toContain('unavailable');
    } finally {
      await new Promise((resolve) => s2.close(resolve));
    }
  });
});

// Keep REPO_URL referenced so accidental contract drift is caught by lint.
void REPO_URL;
