import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  syncBundle,
  getBundle,
  startBundleScheduler,
  _resetBundleCacheForTests,
  buildFingerprint,
  mapGear,
  matchBuild,
  estimateDps,
  ENGINE_VERSION,
} from './index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.resolve(__dirname, '../../tests/wwm/fixtures');
const FIXTURE_REPO = path.join(FIXTURES, 'repo');
const RAW_ROLE = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'raw_roleInfo.json'), 'utf8'));
const RAW_BASE = 'https://raw.test/';

function walk(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(abs, rel));
    else out.push(rel);
  }
  return out;
}

const BASE_FILES = walk(FIXTURE_REPO).sort();

function createFakeGitHub(options = {}) {
  const state = {
    sha: options.sha || 'fixture-sha-1',
    files: [...BASE_FILES, ...(options.extraFiles || [])],
    overrides: new Map(Object.entries(options.overrides || {})),
    failCommits: false,
    rawCalls: [],
    commitCalls: 0,
    treeCalls: 0,
  };
  const response = (body, ok = true, status = 200) => ({
    ok,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  state.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/commits/main')) {
      state.commitCalls += 1;
      if (state.failCommits) throw new Error('simulated network failure');
      return response({ sha: state.sha });
    }
    if (u.includes('/git/trees/')) {
      state.treeCalls += 1;
      return response({ tree: state.files.map((file) => ({ path: file, type: 'blob' })) });
    }
    if (u.startsWith(RAW_BASE)) {
      const file = u.slice(RAW_BASE.length);
      state.rawCalls.push(file);
      const override = state.overrides.get(file);
      if (override !== undefined) {
        if (override && typeof override === 'object') {
          return response(override.body ?? '', override.ok ?? true, override.status ?? 200);
        }
        return response(override);
      }
      const abs = path.join(FIXTURE_REPO, file);
      if (!fs.existsSync(abs)) return response('not found', false, 404);
      return response(fs.readFileSync(abs, 'utf8'));
    }
    throw new Error(`Unexpected fetch ${u}`);
  };
  return state;
}

let tempDir;
let syncOptions;
let cachedBundle;

beforeEach(async () => {
  _resetBundleCacheForTests();
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wwm-bundle-test-'));
  const fake = createFakeGitHub();
  syncOptions = { fetch: fake.fetch, cachePath: path.join(tempDir, 'bundle.json'), rawBase: RAW_BASE };
  cachedBundle = await syncBundle(syncOptions);
});

afterAll(() => {
  _resetBundleCacheForTests();
  try {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
});

describe('bundleSync', () => {
  it('discovers and downloads the bundle dynamically', () => {
    expect(cachedBundle.sha).toBe('fixture-sha-1');
    expect(typeof cachedBundle.fetchedAt).toBe('string');
    expect(cachedBundle.builds.map((b) => b.id).sort()).toEqual(['bolt-full', 'might-full-max']);
    const bolt = cachedBundle.builds.find((b) => b.id === 'bolt-full');
    expect(bolt).toMatchObject({
      id: 'bolt-full',
      name: 'Full Max Build',
      group: 'bellstrike-bolt',
      path: 'data/build/bellstrike-bolt/bolt-full.json',
    });
    expect(bolt.raw.martialArts).toContain('jueyuXuanfengSpear');
    expect(cachedBundle.paths.bellstrikeBolt.defaultRotation).toBe('bolt-dummy-1-min');
    expect(cachedBundle.rotations['bellstrike-bolt/bolt-dummy-1-min'].steps.length).toBeGreaterThan(0);
    expect(cachedBundle.importMap.baseAttributeKeys.MIN_W_ATK).toBe('minPhys');
    expect(cachedBundle.affixMap['10193016']).toBe('spearDmgBoost');
    expect(cachedBundle.profileMap.martialArts['20204'].weapon).toBe('jueyuXuanfengSpear');
    expect(cachedBundle.gear.affixes.maxPhys.name).toBe('Max Physical Attack');
    expect(Array.isArray(cachedBundle.gearSets)).toBe(false);
    expect(Array.isArray(cachedBundle.glossary)).toBe(true);
    expect(cachedBundle.translations).toHaveLength(1);
    expect(cachedBundle.translations[0].key).toBe('data.skill.mystic.LeapingToadFull.name');
    expect(cachedBundle.skipped).toEqual([]);
  });

  it('does not re-download when sha is unchanged, but force re-downloads', async () => {
    const fake = createFakeGitHub({ sha: 'fixture-sha-1' });
    const opts = { fetch: fake.fetch, cachePath: path.join(tempDir, 'same.json'), rawBase: RAW_BASE };
    // prime memory with a fresh fake run
    _resetBundleCacheForTests();
    const first = await syncBundle(opts);
    expect(first.sha).toBe('fixture-sha-1');
    const rawAfterFirst = fake.rawCalls.length;
    expect(rawAfterFirst).toBeGreaterThan(0);
    _resetBundleCacheForTests();
    // file cache is used by getBundle, and sync sees same sha after commit check
    const second = await syncBundle(opts);
    expect(second.sha).toBe('fixture-sha-1');
    expect(fake.rawCalls.length).toBe(rawAfterFirst);
    const forced = await syncBundle({ ...opts, force: true });
    expect(forced.sha).toBe('fixture-sha-1');
    expect(fake.rawCalls.length).toBeGreaterThan(rawAfterFirst);
  });

  it('skips a bad build file and keeps good builds', async () => {
    const fake = createFakeGitHub({
      extraFiles: ['data/build/bellstrike-bolt/broken.json'],
      overrides: { 'data/build/bellstrike-bolt/broken.json': '{ not valid json' },
    });
    _resetBundleCacheForTests();
    const bundle = await syncBundle({ fetch: fake.fetch, cachePath: path.join(tempDir, 'bad.json'), rawBase: RAW_BASE });
    expect(bundle.builds.map((b) => b.id).sort()).toEqual(['bolt-full', 'might-full-max']);
    expect(bundle.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ file: 'data/build/bellstrike-bolt/broken.json', reason: expect.stringMatching(/invalid JSON/i) }),
      ]),
    );
  });

  it('returns the last good bundle when sync fails', async () => {
    const fake = createFakeGitHub();
    const opts = { fetch: fake.fetch, cachePath: path.join(tempDir, 'lastgood.json'), rawBase: RAW_BASE };
    _resetBundleCacheForTests();
    const first = await syncBundle(opts);
    fake.failCommits = true;
    const second = await syncBundle({ ...opts, force: true });
    expect(second.sha).toBe(first.sha);
    expect(second.builds.length).toBe(first.builds.length);
  });

  it('records loose per-category shape failures in skipped and warns once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fake = createFakeGitHub({
        extraFiles: [
          'data/build/bellstrike-bolt/missing-name.json',
          'data/build/bellstrike-bolt/missing-arts.json',
          'data/rotation/bellstrike-bolt/bad-rotation.json',
        ],
        overrides: {
          'data/build/bellstrike-bolt/missing-name.json': JSON.stringify({ id: 'missing-name', martialArts: ['x'] }),
          'data/build/bellstrike-bolt/missing-arts.json': JSON.stringify({ id: 'missing-arts', name: 'No Arts' }),
          'data/rotation/bellstrike-bolt/bad-rotation.json': JSON.stringify([]),
        },
      });
      _resetBundleCacheForTests();
      const bundle = await syncBundle({
        fetch: fake.fetch,
        cachePath: path.join(tempDir, 'shape.json'),
        prevCachePath: path.join(tempDir, 'shape-prev.json'),
        rawBase: RAW_BASE,
      });
      expect(bundle.builds.map((b) => b.id).sort()).toEqual(['bolt-full', 'might-full-max']);
      expect(bundle.skipped).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ file: 'data/build/bellstrike-bolt/missing-name.json', reason: expect.stringMatching(/name/i) }),
          expect.objectContaining({ file: 'data/build/bellstrike-bolt/missing-arts.json', reason: expect.stringMatching(/martialArts/i) }),
          expect.objectContaining({ file: 'data/rotation/bellstrike-bolt/bad-rotation.json', reason: expect.stringMatching(/rotation/i) }),
        ]),
      );
      expect(bundle.rotations['bellstrike-bolt/bad-rotation']).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('skipped 3 file(s)');
      expect(String(warn.mock.calls[0][0])).not.toContain('\n');
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps previous bundle + prev cache copy when core map is missing or invalid', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const prevCachePath = path.join(tempDir, 'prev-map.json');
      const fake = createFakeGitHub({
        sha: 'fixture-sha-bad-map',
        overrides: { 'data/official/import-map.json': JSON.stringify(['not', 'an', 'object']) },
      });
      const bundle = await syncBundle({
        fetch: fake.fetch,
        cachePath: path.join(tempDir, 'map.json'),
        prevCachePath,
        rawBase: RAW_BASE,
        force: true,
      });
      expect(bundle.sha).toBe(cachedBundle.sha);
      expect(bundle.importMap.baseAttributeKeys.MIN_W_ATK).toBe('minPhys');
      const prevCopy = JSON.parse(fs.readFileSync(prevCachePath, 'utf8'));
      expect(prevCopy.sha).toBe(cachedBundle.sha);
      expect(prevCopy.builds.length).toBe(2);
      expect(warn.mock.calls.some((c) => String(c[0]).includes('import-map.json'))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps previous bundle when more than 30% of build files are rejected or zero builds remain', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const tooMany = createFakeGitHub({
        sha: 'fixture-sha-too-many',
        extraFiles: ['data/build/bellstrike-bolt/broken.json'],
        overrides: { 'data/build/bellstrike-bolt/broken.json': '{ bad json' },
      });
      const kept = await syncBundle({
        fetch: tooMany.fetch,
        cachePath: path.join(tempDir, 'many.json'),
        prevCachePath: path.join(tempDir, 'many-prev.json'),
        rawBase: RAW_BASE,
        force: true,
      });
      expect(kept.sha).toBe(cachedBundle.sha);
      expect(kept.builds.length).toBe(2);

      const zero = createFakeGitHub({
        sha: 'fixture-sha-zero',
        overrides: {
          'data/build/bellstrike-bolt/bolt-full.json': JSON.stringify({}),
          'data/build/stonesplit-might/might-full-max.json': JSON.stringify({ id: 'only-id' }),
        },
      });
      const keptZero = await syncBundle({
        fetch: zero.fetch,
        cachePath: path.join(tempDir, 'zero.json'),
        prevCachePath: path.join(tempDir, 'zero-prev.json'),
        rawBase: RAW_BASE,
        force: true,
      });
      expect(keptZero.sha).toBe(cachedBundle.sha);
      expect(keptZero.builds.length).toBe(2);
      expect(warn.mock.calls.some((c) => String(c[0]).includes('bundle rejected'))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it('getBundle reads the file cache after a memory reset', async () => {
    _resetBundleCacheForTests();
    const bundle = await getBundle({ cachePath: path.join(tempDir, 'bundle.json') });
    expect(bundle.sha).toBe('fixture-sha-1');
    expect(bundle.builds.length).toBe(2);
  });

  it('startBundleScheduler syncs non-blocking and returns an unref timer', async () => {
    _resetBundleCacheForTests();
    const fake = createFakeGitHub();
    const cachePath = path.join(tempDir, 'scheduler.json');
    const timer = startBundleScheduler({ fetch: fake.fetch, cachePath, rawBase: RAW_BASE });
    try {
      expect(typeof timer.unref).toBe('function');
      await new Promise((resolve) => setTimeout(resolve, 30));
      const bundle = await getBundle({ cachePath });
      expect(bundle.sha).toBe('fixture-sha-1');
    } finally {
      clearInterval(timer);
      _resetBundleCacheForTests();
    }
  });
});

describe('buildFingerprint', () => {
  it('hashes build-defining fields and ignores rolled values and durability', () => {
    const fp = buildFingerprint(RAW_ROLE);
    expect(fp).toMatch(/^[0-9a-f]{40}$/);
    expect(buildFingerprint(RAW_ROLE.data)).toBe(fp);

    const mutated = JSON.parse(JSON.stringify(RAW_ROLE));
    mutated.data.wearEquipsDetailed['1'].exVo.durability = 1;
    const firstAffix = mutated.data.wearEquipsDetailed['1'].exVo.baseAffixes[0].equipmentDetails;
    firstAffix[1] = 999;
    firstAffix[2] = 0.1;
    mutated.data.passiveSlots = [...mutated.data.passiveSlots].reverse();
    expect(buildFingerprint(mutated)).toBe(fp);

    const changedAffix = JSON.parse(JSON.stringify(RAW_ROLE));
    changedAffix.data.wearEquipsDetailed['1'].exVo.baseAffixes[0].equipmentDetails[0] = 12345678;
    expect(buildFingerprint(changedAffix)).not.toBe(fp);

    const changedItem = JSON.parse(JSON.stringify(RAW_ROLE));
    changedItem.data.wearEquipsDetailed['1'].no = '9999999';
    changedItem.data.wearEquips['1'] = 9999999;
    expect(buildFingerprint(changedItem)).not.toBe(fp);

    const changedKongfu = JSON.parse(JSON.stringify(RAW_ROLE));
    changedKongfu.data.kongfuSub = 10101;
    expect(buildFingerprint(changedKongfu)).not.toBe(fp);
  });

  it('tolerates empty and partial input', () => {
    expect(buildFingerprint({})).toMatch(/^[0-9a-f]{40}$/);
    expect(buildFingerprint(null)).toMatch(/^[0-9a-f]{40}$/);
    expect(buildFingerprint({ data: { passiveSlots: [1, 2] } })).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('statMapper', () => {
  it('maps official base attrs and affixes to repo stats with labels', () => {
    const mapped = mapGear(RAW_ROLE, cachedBundle);
    expect(mapped.stats.minPhys).toBe(240);
    expect(mapped.stats.maxPhys).toBeCloseTo(1400.064, 5);
    expect(mapped.stats.precision).toBeCloseTo(0.077, 6);
    expect(mapped.stats.crit).toBeCloseTo(0.176, 6);
    expect(mapped.stats.affinity).toBeCloseTo(0.3487, 6);
    expect(mapped.stats.spearDmgBoost).toBeCloseTo(0.074, 6);
    expect(mapped.gear).toHaveLength(10);
    const slot1 = mapped.gear.find((g) => g.slot === '1');
    expect(slot1.slotName).toBe('Left Weapon');
    expect(slot1.itemId).toBeDefined();
    expect(slot1.durability).toBe(45);
    expect(slot1.baseAttrs.find((a) => a.key === 'MAX_W_ATK')).toMatchObject({
      repoKey: 'maxPhys',
      label: 'Max Physical Attack',
      value: 175,
      known: true,
    });
    const spearAffix = slot1.affixes.find((a) => String(a.affixId) === '10193016');
    expect(spearAffix).toMatchObject({
      repoKey: 'spearDmgBoost',
      label: 'Spear DMG Boost',
      known: true,
    });
  });

  it('renders unknown stats and affixes as Unrecognized with raw ids', () => {
    const mapped = mapGear(RAW_ROLE, cachedBundle);
    const slot9 = mapped.gear.find((g) => g.slot === '9');
    expect(slot9.slotName).toBe('Archery Ring');
    const unknownStat = slot9.baseAttrs.find((a) => a.key === 'ARCHER_WEAKPOINT_DAMAGE');
    expect(unknownStat.known).toBe(false);
    expect(unknownStat.repoKey).toBeNull();
    expect(unknownStat.label).toContain('Unrecognized');
    expect(unknownStat.label).toContain('ARCHER_WEAKPOINT_DAMAGE');

    const unknownAffix = slot9.affixes.find((a) => String(a.affixId) === '10172002');
    expect(unknownAffix.known).toBe(false);
    expect(unknownAffix.label).toContain('Unrecognized');
    expect(unknownAffix.label).toContain('10172002');

    const slot1 = mapped.gear.find((g) => g.slot === '1');
    const setEffect = slot1.affixes.find((a) => String(a.affixId) === '290808');
    expect(setEffect).toMatchObject({ kind: 'setEffect', known: false });
    expect(setEffect.label).toMatch(/set effect/i);
    const mappedUnknown = mapGear(RAW_ROLE, cachedBundle).unknown;
    expect(mappedUnknown).toEqual(
      expect.arrayContaining([
        { kind: 'stat', id: 'ARCHER_WEAKPOINT_DAMAGE' },
        { kind: 'stat', id: 'ARCHER_DAMAGE' },
        { kind: 'affix', id: '10172002' },
      ]),
    );
    expect(mappedUnknown).not.toEqual(expect.arrayContaining([{ kind: 'affix', id: '290808' }]));
    expect(mappedUnknown.filter((u) => u.kind === 'affix')).toHaveLength(10);
    expect(mappedUnknown.filter((u) => u.kind === 'stat')).toHaveLength(2);
  });

  it('tolerates missing fields and missing bundle data', () => {
    expect(mapGear({}, cachedBundle)).toEqual({ stats: {}, gear: [], unknown: [] });
    expect(mapGear(null, null)).toEqual({ stats: {}, gear: [], unknown: [] });
    const partial = mapGear(
      { wearEquipsDetailed: { '1': { exVo: { baseAttrs: { MIN_W_ATK: 10 }, baseAffixes: [{ equipmentDetails: [10113002, 5] }, {}] } } } },
      cachedBundle,
    );
    expect(partial.stats.minPhys).toBe(10);
    expect(partial.stats.maxPhys).toBe(5);
    expect(partial.gear[0].affixes).toHaveLength(1);
  });
});

describe('matcher', () => {
  it('matches by profile-map official ids and ranks candidates by inner ways', () => {
    const match = matchBuild(RAW_ROLE, cachedBundle);
    expect(match.method).toBe('id');
    expect(match.buildId).toBe('bolt-full');
    expect(match.buildName).toBe('Full Max Build');
    expect(match.pathId).toBe('bellstrikeBolt');
    expect(match.confidence).toBeCloseTo(0.95, 4);
    expect(match.martialMain).toMatchObject({ id: 20204, name: 'Trialedge Spear', key: 'jueyuXuanfengSpear' });
    expect(match.martialSub).toMatchObject({ id: 20205, name: 'Peakwane Spear', key: 'boshanQuyueSpear' });
    expect(match.innerWays[0]).toMatchObject({ id: 751, name: 'Sacred Sunderpoint', key: 'ShenDuanQingFeng' });
    expect(match.innerWays).toHaveLength(4);
    expect(match.mysticSkills).toHaveLength(8);
    expect(match.mysticSkills[0].id).toBe(2);
    expect(match.mysticSkills[0].name).toContain('Unrecognized');
    expect(match.candidates[0]).toMatchObject({ id: 'bolt-full', confidence: 0.95 });
    expect(match.candidates.length).toBeLessThanOrEqual(5);
    expect(match.candidates[1].id).toBe('might-full-max');
  });

  it('supports normalized name matching and fuzzy matching above 0.85', () => {
    const profileMap = JSON.parse(JSON.stringify(cachedBundle.profileMap));
    profileMap.martialArts['90001'] = { name: 'Trialedge Spear', weapon: 'altSpearA' };
    profileMap.martialArts['90002'] = { name: 'Peakwane Spear', weapon: 'altSpearB' };
    const nameBundle = { ...cachedBundle, profileMap };
    const nameRole = { kongfuMain: 90001, kongfuSub: 90002, passiveSlots: [751, 752] };
    const byName = matchBuild(nameRole, nameBundle);
    expect(byName.method).toBe('name');
    expect(byName.buildId).toBe('bolt-full');

    profileMap.martialArts['91001'] = { name: 'Trialedge Spear Prime', weapon: 'altSpearC' };
    profileMap.martialArts['91002'] = { name: 'Peakwane Spear Prime', weapon: 'altSpearD' };
    const fuzzyRole = { kongfuMain: 91001, kongfuSub: 91002, passiveSlots: [751] };
    const fuzzy = matchBuild(fuzzyRole, { ...cachedBundle, profileMap });
    expect(fuzzy.method).toBe('fuzzy');
    expect(fuzzy.buildId).toBe('bolt-full');
    expect(fuzzy.confidence).toBeGreaterThanOrEqual(0.85);
  });

  it('keeps same-path builds plus top fuzzy other-path candidates, falling back to top 5 without a path', () => {
    const bundle = {
      paths: { pOne: { buildGroup: 'group-one', defaultBuild: 'best' } },
      profileMap: {
        martialArts: {
          '1': { name: 'Art A', weapon: 'artA' },
          '2': { name: 'Art B', weapon: 'artB' },
          '3': { name: 'Art C', weapon: 'artC' },
        },
      },
      builds: [
        { id: 'best', name: 'Best', group: 'group-one', raw: { martialArts: ['artA', 'artB'] } },
        { id: 'same-low', name: 'Same Low', group: 'group-one', raw: { martialArts: ['artX', 'artY'] } },
        { id: 'other-high', name: 'Other High', group: 'group-two', raw: { martialArts: ['artA', 'artC'] } },
        ...[1, 2, 3, 4, 5, 6].map((n) => ({
          id: `other-${n}`,
          name: `Other ${n}`,
          group: `group-${n + 2}`,
          raw: { martialArts: ['artY', 'artZ'] },
        })),
      ],
    };
    const role = { kongfuMain: 1, kongfuSub: 2, passiveSlots: [] };
    const match = matchBuild(role, bundle);
    expect(match.buildId).toBe('best');
    expect(match.pathId).toBe('pOne');
    const ids = match.candidates.map((c) => c.id);
    expect(ids).toContain('same-low');
    expect(ids).toContain('other-high');
    expect(ids.filter((id) => id.startsWith('other-'))).toHaveLength(5);
    expect(match.candidates.length).toBe(7);
    for (let i = 1; i < match.candidates.length; i += 1) {
      expect(match.candidates[i - 1].confidence).toBeGreaterThanOrEqual(match.candidates[i].confidence);
    }
    expect(match.candidates.every((c) => c.id && c.name && typeof c.confidence === 'number')).toBe(true);

    const noPath = matchBuild(role, { ...bundle, paths: {} });
    expect(noPath.pathId).toBeNull();
    expect(noPath.candidates).toHaveLength(5);
    expect(noPath.candidates[0].id).toBe('best');
  });

  it('returns none with candidates for unmatched builds and tolerates missing fields', () => {
    const unmatched = matchBuild({ kongfuMain: 999, kongfuSub: 998 }, cachedBundle);
    expect(unmatched.method).toBe('none');
    expect(unmatched.buildId).toBeNull();
    expect(unmatched.buildName).toBeNull();
    expect(unmatched.pathId).toBeNull();
    expect(unmatched.confidence).toBe(0);
    expect(unmatched.martialMain.name).toContain('Unrecognized');
    expect(unmatched.martialMain.name).toContain('999');
    expect(unmatched.candidates.length).toBe(2);

    const empty = matchBuild(null, null);
    expect(empty.method).toBe('none');
    expect(empty.candidates).toEqual([]);
  });
});

describe('dpsEngine', () => {
  it('estimates DPS from mapped gear, matched build, and parsed rotation', () => {
    expect(typeof ENGINE_VERSION).toBe('string');
    const mapped = mapGear(RAW_ROLE, cachedBundle);
    const match = matchBuild(RAW_ROLE, cachedBundle);
    const result = estimateDps({ stats: mapped.stats, match, bundle: cachedBundle });
    expect(result.reason).toBeUndefined();
    expect(result.dps).toBeGreaterThan(0);
    expect(Number.isFinite(result.dps)).toBe(true);

    const precision = 0.65 + 0.077;
    const affinity = 0.3487;
    const crit = 0.176 * precision;
    const abrasion = (1 - precision) * (1 - affinity);
    const normal = 1 - abrasion - affinity - crit;
    expect(result.breakdown.affinityRate).toBeCloseTo(affinity, 5);
    expect(result.breakdown.critRate).toBeCloseTo(crit, 5);
    expect(result.breakdown.abrasionRate).toBeCloseTo(abrasion, 5);
    expect(result.breakdown.normalRate).toBeCloseTo(normal, 5);
    expect(result.breakdown.penetrationMult).toBeGreaterThan(0);
    expect(result.breakdown.dmgBonus).toBeGreaterThan(1);
    expect(result.breakdown.avgHit).toBeGreaterThan(0);
    expect(result.breakdown.rotationSeconds).toBeGreaterThan(0);
    expect(result.notes.join(' ')).toContain('Rotation parsed from bellstrike-bolt/bolt-dummy-1-min');
  });

  it('falls back to a 1-hit/sec rotation when rotation data is unavailable', () => {
    const mapped = mapGear(RAW_ROLE, cachedBundle);
    const match = matchBuild(RAW_ROLE, cachedBundle);
    const noRotations = { ...cachedBundle, rotations: {} };
    const result = estimateDps({ stats: mapped.stats, match, bundle: noRotations });
    expect(result.dps).toBeGreaterThan(0);
    expect(result.breakdown.rotationSeconds).toBe(1);
    expect(result.notes.join(' ')).toContain('1-hit/sec fallback');
  });

  it('returns null dps + reason for unmatched, missing, or invalid inputs without throwing', () => {
    const mapped = mapGear(RAW_ROLE, cachedBundle);
    const unmatched = matchBuild({ kongfuMain: 999 }, cachedBundle);
    const custom = estimateDps({ stats: mapped.stats, match: unmatched, bundle: cachedBundle });
    expect(custom.dps).toBeNull();
    expect(custom.reason).toMatch(/Custom build|Unmatched/i);
    expect(custom.breakdown).toBeTruthy();
    expect(Array.isArray(custom.notes)).toBe(true);

    const missingStats = estimateDps({ stats: null, match: matchBuild(RAW_ROLE, cachedBundle), bundle: cachedBundle });
    expect(missingStats.dps).toBeNull();
    expect(missingStats.reason).toBeTruthy();

    const missingBuild = estimateDps({ stats: mapped.stats, match: { buildId: 'nope', pathId: null }, bundle: cachedBundle });
    expect(missingBuild.dps).toBeNull();
    expect(missingBuild.reason).toMatch(/not found/i);

    expect(() => estimateDps(null)).not.toThrow();
    expect(estimateDps(null).dps).toBeNull();
    expect(() => estimateDps({ stats: mapped.stats, match: {}, bundle: null })).not.toThrow();
  });

  it('uses buildId override and fills missing stats from matched build defaults', () => {
    const mapped = mapGear(RAW_ROLE, cachedBundle);
    const result = estimateDps({ stats: mapped.stats, match: null, bundle: cachedBundle, buildId: 'might-full-max' });
    expect(result.dps).toBeGreaterThan(0);
    expect(result.notes.join(' ')).toMatch(/Rotation parsed|1-hit\/sec fallback/);

    const minimal = estimateDps({ stats: {}, match: null, bundle: cachedBundle, buildId: 'bolt-full' });
    expect(minimal.dps).toBeGreaterThan(0);
    expect(minimal.notes.join(' ')).toContain('build defaults');
  });
});
