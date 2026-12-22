import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'libsql';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySchemaMigrations, getSchemaVersion, SCHEMA_VERSION, SCHEMA_MIGRATIONS } from '../database/schema/index.js';
import { createWwmDb } from './wwmDb.js';
import { createWwmService, createRecipeLoader, validateResult, gearStatsFromExVo, gearPoolForSlot } from './wwmService.js';
import { setOfficialDictForTests, resetOfficialDictForTests } from './officialDict.js';
import { registerWwmRoutes } from '../dashboard/routes/wwm.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RAW = JSON.parse(fs.readFileSync(path.join(__dirname, '../../tests/wwm/fixtures/raw_roleInfo.json'), 'utf8'));
const ROLE = RAW.data; // unwrapped official data (has wearEquipsDetailed)

const DICT = {
  version: 'test-1', baseUrl: 'https://dict.test', fetchedAt: Date.now(),
  dicts: {
    equip: { '1101773': { id: 1101773, star: 5, icon_url: 'https://icon.test/eq.png' } },
    head: { '70241': { id: 70241, pic_url: 'https://icon.test/head.png' } },
    base_school: { '6': { id: 6, name: 'Midnight Blades', menpai_pic_url: 'https://icon.test/school.png' } },
    kongfu: {}, xinfa: {}, qishu: {},
  },
};

function sampleResult(over = {}) {
  return {
    dps: 51863.59, graduationRate: 53.16, buildName: 'Volt-Z Import', rotationName: 'Dummy 1 Min', path: 'Bolt',
    martialArts: ['Trialedge Spear', 'Peakwane Spear'],
    innerWays: [{ name: 'Evasive Charge', tier: 'T2' }, { name: 'Inner 83', tier: null }],
    notices: ['notice one'],
    stats: [{ label: 'Min Phys Atk', value: '1234 Eff.' }],
    breakdown: [{ label: 'Skill A', damage: 1000, dps: 50000, share: 96.4 }],
    siteVersion: 'site-1', recipeVersion: '1', calculatedAt: '2026-12-19T00:00:00.000Z',
    ...over,
  };
}

function makeTestDb() {
  const raw = new Database(':memory:');
  applySchemaMigrations(raw);
  const helpers = {
    get: (sql, args = []) => raw.prepare(sql).get(...args),
    all: (sql, args = []) => raw.prepare(sql).all(...args),
    run: (sql, args = []) => { const r = raw.prepare(sql).run(...args); return { rowsAffected: r.changes, lastInsertRowid: BigInt(r.lastInsertRowid || 0) }; },
  };
  return { raw, db: createWwmDb(helpers) };
}

describe('WWM store-only service', () => {
  let raw, db, now, service;
  beforeEach(() => {
    setOfficialDictForTests(DICT);
    ({ raw, db } = makeTestDb());
    now = 1_800_000_000_000;
    service = createWwmService({ db, now: () => now, getOfficialDict: async () => DICT });
  });
  afterEach(() => { try { raw.close(); } catch {} resetOfficialDictForTests(); });

  it('migration v13 adds result columns; schema version current', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(13);
    expect(getSchemaVersion(raw)).toBe(SCHEMA_VERSION);
    const cols = raw.prepare('PRAGMA table_info(wwm_build)').all().map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['graduation_rate', 'build_name', 'rotation_name', 'path', 'result_json', 'calculated_at', 'dps']));
  });

  it('service skips stale rows without result_json', async () => {
    const ok = await service.processSnapshot('stale-u', ROLE, sampleResult());
    raw.prepare(`INSERT INTO wwm_build (user_id, build_fp, first_seen, last_seen, times_seen, dps)
      VALUES ('stale-u', 'stale-fp', 1, 1, 1, 999999)`).run();
    const listed = await service.listBuilds('stale-u');
    expect(listed.builds.map((b) => b.id)).toEqual([ok.build.id]);
    expect(await service.getBuild('stale-u', 999999)).toBeNull();
  });

  it('migration v13 purges null-result builds and their snapshots', () => {
    const mraw = new Database(':memory:');
    try {
      applySchemaMigrations(mraw, { migrations: SCHEMA_MIGRATIONS.filter((m) => m.version <= 12), log: { error: () => {} } });
      const insBuild = mraw.prepare(`INSERT INTO wwm_build (user_id, build_fp, first_seen, last_seen, times_seen, dps, result_json)
        VALUES (?, ?, 1, 1, 1, ?, ?)`);
      insBuild.run('mig-u', 'stale-fp', 999, null);
      insBuild.run('mig-u', 'fresh-fp', 111, JSON.stringify({ dps: 111 }));
      const insSnap = mraw.prepare('INSERT INTO wwm_snapshot (user_id, fetched_at, build_fp, raw_json) VALUES (?, 1, ?, ?)');
      insSnap.run('mig-u', 'stale-fp', '{}');
      insSnap.run('mig-u', 'fresh-fp', '{}');
      insSnap.run('other-u', 'stale-fp', '{}');
      applySchemaMigrations(mraw, { log: { error: () => {} } });
      expect(mraw.prepare('SELECT build_fp FROM wwm_build ORDER BY build_fp').all().map((r) => r.build_fp)).toEqual(['fresh-fp']);
      expect(mraw.prepare('SELECT user_id, build_fp FROM wwm_snapshot ORDER BY user_id, build_fp').all()
        .map((r) => `${r.user_id}:${r.build_fp}`)).toEqual(['mig-u:fresh-fp', 'other-u:stale-fp']);
    } finally { mraw.close(); }
  });

  it('processSnapshot records new names in the catalogue and tags cards with official ids', async () => {
    const res = await service.processSnapshot('cat-u', ROLE, sampleResult());
    expect(res.build.martialMain).toMatchObject({ id: '20204', name: 'Trialedge Spear' });
    expect(res.build.martialSub).toMatchObject({ id: '20205', name: 'Peakwane Spear' });
    const rows = raw.prepare("SELECT type, name, official_id FROM wwm_catalogue ORDER BY type, name").all();
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'martial_art', name: 'Trialedge Spear', official_id: '20204' }),
      expect.objectContaining({ type: 'martial_art', name: 'Peakwane Spear', official_id: '20205' }),
    ]));
    // Placeholder names from the DPS site are never recorded.
    expect(rows.some((r) => r.name === 'Inner 83')).toBe(false);
  });

  it('matchedBuildId sets a build-name override', async () => {
    const res = await service.processSnapshot('ov-u', ROLE, sampleResult());
    const upd = await service.updateBuild('ov-u', res.build.id, { matchedBuildId: 'My Own Build' });
    expect(upd.matchedBuild.name).toBe('My Own Build');
    expect(upd.matchedBuildOverride).toBe('My Own Build');
    const cleared = await service.updateBuild('ov-u', res.build.id, { matchedBuildId: null });
    expect(cleared.matchedBuild.name).toBe('Volt-Z Import');
  });

  it('processSnapshot stores, ranks, dedupes; card shape preserved', async () => {
    const res = await service.processSnapshot('u1', ROLE, sampleResult());
    expect(res.isNew).toBe(true); expect(res.isNewBuild).toBe(true); expect(res.rank).toBe(1);
    expect(res.build).toMatchObject({
      id: expect.any(Number), rank: 1, isCurrent: true, isNew: true, timesSeen: 1,
      dps: 51863.59, graduationRate: 53.16, buildName: 'Volt-Z Import', name: 'Volt-Z Import', label: 'Volt-Z Import',
      rotationName: 'Dummy 1 Min', path: 'Bolt',
      matchedBuild: { name: 'Volt-Z Import', path: 'Bolt', rotation: 'Dummy 1 Min' },
    });
    expect(res.build.innerWays[0]).toMatchObject({ name: 'Evasive Charge', tier: 'T2' });
    expect(res.build.martialArts).toEqual(['Trialedge Spear', 'Peakwane Spear']);
    expect(res.builds).toHaveLength(1);
    expect(res.build.gearScore).toBeGreaterThanOrEqual(0);

    const row = await db.getBuild('u1', res.build.id);
    expect(row.graduation_rate).toBe(53.16); expect(row.build_name).toBe('Volt-Z Import'); expect(row.path).toBe('Bolt');

    // Dedupe: same gear fingerprint (raw {code,data} envelope also accepted)
    now += 1000;
    const res2 = await service.processSnapshot('u1', RAW, sampleResult({ dps: 60000 }));
    expect(res2.isNew).toBe(false); expect(res2.build.id).toBe(res.build.id);
    expect(res2.build.timesSeen).toBe(2); expect(res2.build.dps).toBe(60000);
    expect((await db.listBuilds('u1')).length).toBe(1);

    const detail = await service.getBuild('u1', res.build.id);
    expect(detail).not.toHaveProperty('candidates');
    const chestGear = detail.gear.find((g) => g.slot === 4);
    expect(chestGear.affixes[0].isBase).toBe(true);
    expect(chestGear.affixes[1].isBase).toBe(false);
    expect(chestGear.legalPool.base).toContain('crit');
    expect(detail.gear.find((g) => g.slot === 1).legalPool.base).not.toContain('crit');
    expect(detail).not.toHaveProperty('bundleSha');
    expect(res.build).not.toHaveProperty('dpsReason');
    expect(res.build).not.toHaveProperty('matchConfidence');
    expect(res.build).not.toHaveProperty('matchMethod');
    expect(res.build).not.toHaveProperty('mysticSkills');
    expect(detail.breakdown).toEqual([{ label: 'Skill A', damage: 1000, dps: 50000, share: 96.4 }]);
    expect(detail.stats).toEqual([{ label: 'Min Phys Atk', value: '1234 Eff.' }]);
    expect(detail.notices).toEqual(['notice one']);
    expect(detail.result.dps).toBe(60000);

    const roleInfo = await service.getBuildRoleInfo('u1', res.build.id);
    expect(roleInfo.wearEquipsDetailed).toBeTruthy();
    expect(roleInfo.access_token).toBeUndefined();
    expect(await service.getBuildRoleInfo('other', res.build.id)).toBeNull();
  });

  it('getBuild rebuilds parsed gear for older saved details', async () => {
    const created = await service.processSnapshot('u-old', ROLE, sampleResult());
    const row = await db.getBuild('u-old', created.build.id);
    const stale = JSON.parse(row.detail_json);
    stale.gear = stale.gear.map((g) => ({ ...g, baseAttrs: [], affixes: [] }));
    raw.prepare('UPDATE wwm_build SET detail_json = ? WHERE id = ?').run(JSON.stringify(stale), created.build.id);
    const detail = await service.getBuild('u-old', created.build.id);
    expect(detail.gear.some((g) => g.affixes.length > 0)).toBe(true);
  });

  it('ranks by dps desc across distinct builds and sorts', async () => {
    const roleB = JSON.parse(JSON.stringify(ROLE)); roleB.kongfuMain = 999999;
    const a = await service.processSnapshot('u2', ROLE, sampleResult({ dps: 10000 }));
    now += 1000;
    const b = await service.processSnapshot('u2', roleB, sampleResult({ dps: 30000, buildName: 'Best' }));
    expect(b.rank).toBe(1); expect(b.build.isCurrent).toBe(true);
    const listed = await service.listBuilds('u2', 'dps');
    expect(listed.builds.map((x) => x.dps)).toEqual([30000, 10000]);
    expect(listed.builds.map((x) => x.rank)).toEqual([1, 2]);
    const recent = await service.listBuilds('u2', 'recent');
    expect(recent.builds[0].id).toBe(b.build.id);
    expect(listed.link.roleName).toBeTruthy();
  });

  it('validation rejects bad dps, graduation, oversize and missing gear', async () => {
    await expect(service.processSnapshot('u3', ROLE, sampleResult({ dps: -1 }))).rejects.toThrow(/dps/);
    await expect(service.processSnapshot('u3', ROLE, sampleResult({ dps: NaN }))).rejects.toThrow(/dps/);
    await expect(service.processSnapshot('u3', ROLE, sampleResult({ graduationRate: 101 }))).rejects.toThrow(/graduationRate/);
    await expect(service.processSnapshot('u3', ROLE, sampleResult({ buildName: '' }))).rejects.toThrow(/buildName/);
    await expect(service.processSnapshot('u3', ROLE, sampleResult({ martialArts: Array(25).fill('x') }))).rejects.toThrow(/martialArts/);
    await expect(service.processSnapshot('u3', { roleId: 'x' }, sampleResult())).rejects.toThrow(/wearEquipsDetailed/);
    await expect(service.processSnapshot('u3', ROLE, undefined)).rejects.toThrow(/result/);
    expect(() => validateResult(sampleResult({ dps: Infinity }))).toThrow(/dps/);
    expect((await db.listBuilds('u3')).length).toBe(0);
  });

  it('validateResult keeps valid setupOptions and rejects junk ones', () => {
    const v = validateResult(sampleResult({
      setupOptions: {
        breakthrough: '25', food: 'Food', script: 'None', divinecraft: 'Fire',
        arsenal: 'Stonesplit', bowRingSet: 'Precision',
        weaponSets: { Cleftpeak: 4 }, armorSets: { Formbend: 2 },
      },
    }));
    expect(v.setupOptions).toEqual({
      breakthrough: '25', food: 'Food', script: 'None', divinecraft: 'Fire',
      arsenal: 'Stonesplit', bowRingSet: 'Precision',
      weaponSets: { Cleftpeak: 4 }, armorSets: { Formbend: 2 },
    });
    expect(validateResult(sampleResult()).setupOptions).toBeUndefined();
    expect(() => validateResult(sampleResult({ setupOptions: 'x' }))).toThrow(/setupOptions/);
    expect(() => validateResult(sampleResult({ setupOptions: { weaponSets: { Cleftpeak: 'many' } } }))).toThrow(/setupOptions/);
  });

  it('updateBuild label/pin, deleteBuild, deleteLink, meta', async () => {
    const r = await service.processSnapshot('u4', ROLE, sampleResult());
    const renamed = await service.updateBuild('u4', r.build.id, { label: '  Mine  ', pinned: true });
    expect(renamed).toMatchObject({ label: 'Mine', pinned: true });
    expect(await service.updateBuild('u4', 999999, { pinned: true })).toBeNull();
    const meta = await service.getMeta();
    expect(meta.recipeVersion).toBeTruthy(); expect(meta.siteUrl).toContain('greydust.github.io');
    expect(await service.deleteBuild('u4', r.build.id)).toBe(true);
    expect(await service.getBuild('u4', r.build.id)).toBeNull();
    await service.processSnapshot('u4', ROLE, sampleResult());
    await service.deleteLink('u4');
    expect((await service.listBuilds('u4')).builds).toEqual([]);
    expect((await service.listBuilds('u4')).link).toBeNull();
  });
});

describe('site recipe loader', () => {
  it('serves file recipe with proven steps/selectors', async () => {
    const recipe = await createRecipeLoader({ recipeUrl: null })();
    expect(recipe.version).toBeTruthy();
    expect(recipe.url).toContain('greydust.github.io/where-builds-meet');
    expect(recipe.selectors.dpsValue).toBe('.dps-value');
    expect(recipe.selectors.importTextarea).toBe('textarea[aria-label="Official dashboard gear JSON"]');
    expect(recipe.buttons.importFromOfficial).toBe('Import from Official');
    expect(recipe.selectors.calcReadyText).toBe('Up to date');
    expect(recipe.buttons.buildTab).toBe('Build');
    expect(recipe.timeouts.calcMs).toBe(45000);
    expect(recipe.timeouts.overallMs).toBe(90000);
    expect(recipe.timeouts.stepMs).toBe(20000);
    expect(recipe.timeouts.pollMs).toBe(100);
  });
  it('remote override wins and caches; falls back to file on error', async () => {
    let calls = 0;
    const remote = { version: '9', url: 'https://greydust.github.io/x' };
    const loader = createRecipeLoader({ recipeUrl: 'https://greydust.github.io/r.json', fetchFn: async () => { calls++; return { ok: true, json: async () => remote }; } });
    expect(await loader()).toEqual(remote);
    expect(await loader()).toEqual(remote);
    expect(calls).toBe(1);
    const badLoader = createRecipeLoader({ recipeUrl: 'https://greydust.github.io/r.json', fetchFn: async () => { throw new Error('down'); } });
    // Only https addresses are fetched; otherwise the file recipe is used.
    let evilCalls = 0;
    const evilLoader = createRecipeLoader({ recipeUrl: 'http://169.254.169.254/r.json', fetchFn: async () => { evilCalls++; return { ok: true, json: async () => remote }; } });
    expect((await evilLoader()).url).toContain('greydust.github.io');
    expect(evilCalls).toBe(0);
    const fb = await badLoader();
    expect(fb.url).toContain('greydust.github.io');
  });
});

describe('WWM routes', () => {
  let raw, db, now, server, base;
  function fakeAuth(req, res, next) {
    const a = String(req.headers.authorization || '');
    if (!a.startsWith('Bearer ')) return res.status(401).json({ ok: false, error: 'Unauthorized' });
    req.user = { userId: a.slice(7) }; return next();
  }
  async function api(p, { method = 'GET', token = 'route-user', body } = {}) {
    const headers = {}; if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  }
  beforeEach(async () => {
    setOfficialDictForTests(DICT);
    ({ raw, db } = makeTestDb());
    now = 1_800_000_000_000;
    const service = createWwmService({ db, now: () => now, getOfficialDict: async () => DICT });
    const app = express(); app.use(express.json({ limit: '2mb' }));
    registerWwmRoutes(app, { requireAuth: fakeAuth, service });
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterEach(async () => { await new Promise((r) => server.close(r)); try { raw.close(); } catch {} resetOfficialDictForTests(); });

  it('site-recipe is public and returns recipe JSON', async () => {
    const r = await api('/api/wwm/site-recipe', { token: '' });
    expect(r.status).toBe(200); expect(r.json.version).toBeTruthy(); expect(r.json.url).toContain('greydust');
  });

  it('snapshot validates result (400s), stores, lists, detail, patch, delete, unlink', async () => {
    expect((await api('/api/wwm/builds', { token: '' })).status).toBe(401);
    const bad = await api('/api/wwm/snapshot', { method: 'POST', body: { roleInfo: ROLE, result: sampleResult({ dps: -5 }) } });
    expect(bad.status).toBe(400); expect(bad.json.ok).toBe(false);
    const bad2 = await api('/api/wwm/snapshot', { method: 'POST', body: { roleInfo: ROLE } });
    expect(bad2.status).toBe(400);

    const created = await api('/api/wwm/snapshot', { method: 'POST', body: { roleInfo: RAW, result: sampleResult() } });
    expect(created.status).toBe(200); expect(created.json.ok).toBe(true);
    expect(created.json.isNew).toBe(true); expect(created.json.isNewBuild).toBe(true); expect(created.json.rank).toBe(1);
    expect(created.json.build.dps).toBe(51863.59);
    expect(created.json.build.matchedBuild).toEqual({ name: 'Volt-Z Import', path: 'Bolt', rotation: 'Dummy 1 Min' });
    expect(created.json.builds).toHaveLength(1);
    const id = created.json.build.id;

    const listed = await api('/api/wwm/builds');
    expect(listed.json.builds[0].graduationRate).toBe(53.16);
    const detail = await api(`/api/wwm/builds/${id}`);
    expect(detail.json.build).not.toHaveProperty('candidates');
    expect(detail.json.build.breakdown[0].label).toBe('Skill A');
    const savedGear = await api(`/api/wwm/builds/${id}/role-info`);
    expect(savedGear.status).toBe(200);
    expect(savedGear.json.roleInfo.wearEquipsDetailed).toBeTruthy();
    expect((await api('/api/wwm/builds/999/role-info')).status).toBe(404);

    const patched = await api(`/api/wwm/builds/${id}`, { method: 'PATCH', body: { label: 'Renamed', pinned: true } });
    expect(patched.json.build.label).toBe('Renamed');
    expect((await api(`/api/wwm/builds/${id}`, { method: 'PATCH', body: { label: 123 } })).status).toBe(400);
    expect((await api('/api/wwm/meta')).json.meta.recipeVersion).toBeTruthy();

    expect((await api(`/api/wwm/builds/${id}`, { method: 'DELETE' })).json).toEqual({ ok: true });
    expect((await api(`/api/wwm/builds/${id}`, { method: 'DELETE' })).status).toBe(404);
    await api('/api/wwm/snapshot', { method: 'POST', body: { roleInfo: ROLE, result: sampleResult() } });
    await api('/api/wwm/link', { method: 'DELETE' });
    const after = await api('/api/wwm/builds');
    expect(after.json.builds).toEqual([]); expect(after.json.link).toBeNull();
  });
});

describe('gearStatsFromExVo', () => {
  it('names base attributes and affixes, and marks rates and set effects', () => {
    const { baseAttrs, affixes } = gearStatsFromExVo({
      baseAttrs: { MIN_W_ATK: 75, W_DEF: 25 },
      baseAffixes: [
        { equipmentDetails: [10113002, 72.7, 0.8024, 2, true] },
        { equipmentDetails: [10143005, 0.04136, 0.795, 2, true] },
        { equipmentDetails: [290808, 1, 1, 3, false] },
        { equipmentDetails: [99999999, 5, 0.5, 1, true] },
      ],
    });
    expect(baseAttrs.map((a) => [a.label, a.value])).toEqual([['Min Physical Attack', 75], ['Physical Defense', 25]]);
    expect(affixes[0]).toMatchObject({ affixId: '10113002', label: 'Max Physical Attack', value: 72.7, known: true, kind: '', isBase: true });
    expect(affixes[1]).toMatchObject({ label: 'Affinity Rate', value: 4.14, kind: 'percent', isBase: false });
    expect(affixes[2]).toMatchObject({ affixId: '290808', kind: 'setEffect', known: false, isBase: false });
    expect(affixes[3]).toMatchObject({ affixId: '99999999', known: false, isBase: false });
  });

  it('returns legal base and additional pools per slot', () => {
    const weapon = gearPoolForSlot(1);
    expect(weapon.modeled).toBe(true);
    expect(weapon.base).toContain('maxPhys');
    expect(weapon.base).not.toContain('crit');
    expect(weapon.additional).toContain('crit');
    expect(weapon.additional).not.toContain('vsBossDmg');
    expect(weapon.additional).not.toContain('allMartialArts');

    const chest = gearPoolForSlot(4);
    expect(chest.base).toEqual(expect.arrayContaining(['maxHp', 'physicalDefense', 'precision', 'crit', 'affinity']));
    expect(chest.additional).toContain('allMysticDmgBoost');
    expect(chest.additional).not.toContain('vsBossDmg');

    const bracer = gearPoolForSlot(8);
    expect(bracer.additional).toEqual(expect.arrayContaining(['vsBossDmg', 'vsPlayerDmg']));
    expect(bracer.additional).not.toContain('allMysticDmgBoost');

    const disc = gearPoolForSlot(10);
    expect(disc.additional).toContain('allMartialArts');
    expect(disc.additional).not.toContain('vsBossDmg');

    expect(gearPoolForSlot(9)).toEqual({ modeled: false, base: [], additional: [] });
    expect(gearPoolForSlot(21)).toEqual({ modeled: false, base: [], additional: [] });
  });
});
