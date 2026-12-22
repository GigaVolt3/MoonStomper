import { describe, it, expect } from 'vitest';
import { buildCatalogueIndex, createWwmCatalogue, resolveInIndex, listInIndex } from './catalogue.js';
import { nameKey, stripTier, isPlaceholderName } from '../utils/wwmNames.js';
import { findInnerWay, validateLoadout } from '../utils/innerWays.js';

const DICT = {
  version: 'd1',
  dicts: {
    base_school: { '4': { id: 4, name: 'Silver Needle' }, '5': { id: 5, name: 'Lone Cloud' } },
    kongfu: {
      '10101': { id: 10101, name: 'Strategic Sword', pic_url: 'https://i/ss.png', is_post: 1 },
      '20900': { id: 20900, name: 'Gauntlets: Unequipped', is_post: 0 },
      '21001': { id: 21001, name: 'Museflow Waist Drum', is_post: 1 },
    },
    xinfa: { '46': { id: 46, name: 'Evasive Charge', icon_url: 'https://i/ec.png' } },
    qishu: {},
  },
};

function memoryDb() {
  const rows = new Map();
  return {
    rows,
    async listCatalogue() { return [...rows.values()]; },
    async upsertCatalogue(e) {
      const k = `${e.type}|${e.nameKey}`;
      const prev = rows.get(k);
      const reporters = new Set(prev?.reporters || []);
      if (e.reporterId) reporters.add(String(e.reporterId));
      rows.set(k, {
        type: e.type, name_key: e.nameKey, name: e.name, official_id: e.officialId ?? prev?.official_id ?? null,
        icon_url: e.iconUrl ?? prev?.icon_url ?? null, source: 'scan', aliases_json: null,
        reporters,
        seen_count: e.reporterId ? reporters.size : (prev?.seen_count || 0) + 1,
      });
    },
  };
}

describe('wwm name normalization', () => {
  it('ignores case, spacing, punctuation, apostrophes and tiers', () => {
    expect(nameKey('Mountain\u2019s Might')).toBe(nameKey("mountains might"));
    expect(nameKey('Skygrasp Rope-Dart')).toBe(nameKey('skygrasp rope dart'));
    expect(nameKey('Evasive Charge T3')).toBe(nameKey('Evasive Charge'));
    expect(stripTier('Evasive Charge (Tier 2)')).toBe('Evasive Charge');
    expect(nameKey('无名剑法')).toBe('无名剑法');
  });
  it('flags DPS-site placeholders', () => {
    expect(isPlaceholderName('Inner 83')).toBe(true);
    expect(isPlaceholderName('Unknown #6')).toBe(true);
    expect(isPlaceholderName('Evasive Charge')).toBe(false);
  });
});

describe('catalogue index', () => {
  const idx = buildCatalogueIndex({ dict: DICT });

  it('resolves old sect spellings to the official name', () => {
    expect(resolveInIndex(idx, 'sect', 'Silver Needle Sect')?.name).toBe('Silver Needle');
    expect(resolveInIndex(idx, 'sect', 'lone cloud sect')?.name).toBe('Lone Cloud');
    expect(resolveInIndex(idx, 'sect', 'Sectless Wanderer')?.name).toBe('Sectless');
    const sects = listInIndex(idx, 'sect').map((e) => e.name);
    expect(sects).not.toContain('Silver Needle Sect');
    expect(sects).toContain('Silver Needle');
  });

  it('takes official ids and icons and skips unequipped kongfu rows', () => {
    const ss = resolveInIndex(idx, 'martial_art', 'strategic sword');
    expect(ss).toMatchObject({ name: 'Strategic Sword', officialId: '10101', iconUrl: 'https://i/ss.png', source: 'official' });
    expect(resolveInIndex(idx, 'martial_art', 10101)?.name).toBe('Strategic Sword');
    expect(resolveInIndex(idx, 'martial_art', 'Gauntlets: Unequipped')).toBeNull();
    // Official names the static list lacks are offered too.
    expect(listInIndex(idx, 'martial_art').map((e) => e.name)).toContain('Museflow Waist Drum');
  });
});

describe('catalogue scans', () => {
  it('learns unknown names with ids, skips placeholders and official names', async () => {
    const db = memoryDb();
    const cat = createWwmCatalogue({ db, getOfficialDict: async () => DICT, now: () => 1000 });
    const data = { kongfuMain: 20204, kongfuSub: 10101, passiveSlots: [751, 83, 46] };
    const result = {
      martialArts: ['Trialedge Spear', 'Strategic Sword'],
      innerWays: [{ name: 'Wild New Way', tier: 'T1' }, { name: 'Inner 83', tier: null }, { name: 'Evasive Charge', tier: 'T2' }],
    };
    const { added } = await cat.recordScan(data, result, 'scan-user-1');
    expect(added.map((a) => a.name).sort()).toEqual(['Trialedge Spear', 'Wild New Way']);
    expect([...db.rows.values()].map((r) => r.name).sort()).toEqual(['Trialedge Spear', 'Wild New Way']);
    expect(await cat.resolve('martial_art', 20204)).toMatchObject({ name: 'Trialedge Spear', officialId: '20204', source: 'scan' });
    expect(await cat.resolve('inner_way', 'wild new way')).toMatchObject({ name: 'Wild New Way', officialId: '751' });
    // One account's scan name stays private: not listed for everyone yet.
    expect(await cat.listNames('martial_art')).not.toContain('Trialedge Spear');
    // Two more different accounts reporting the same name make it public;
    // a repeat from the same account does not count.
    await cat.recordScan(data, result, 'scan-user-1');
    await cat.recordScan(data, result, 'scan-user-2');
    cat.invalidate();
    expect(await cat.listNames('martial_art')).not.toContain('Trialedge Spear');
    await cat.recordScan(data, result, 'scan-user-3');
    cat.invalidate();
    expect(await cat.listNames('martial_art')).toContain('Trialedge Spear');

    // A second identical scan adds nothing new and notifies nobody.
    let notified = 0; cat.onChange(() => { notified += 1; });
    const again = await cat.recordScan(data, result);
    expect(again.added).toEqual([]);
    expect(notified).toBe(0);
  });

  it('does not pair inner way ids when counts differ', async () => {
    const db = memoryDb();
    const cat = createWwmCatalogue({ db, getOfficialDict: async () => DICT });
    await cat.recordScan({ passiveSlots: [751, 752] }, { martialArts: [], innerWays: [{ name: 'Lonely Way' }] });
    expect(await cat.resolve('inner_way', 'Lonely Way')).toMatchObject({ officialId: null });
  });

  it('keeps unknown names as given when canonicalizing', async () => {
    const cat = createWwmCatalogue({ db: memoryDb(), getOfficialDict: async () => DICT });
    expect(await cat.canonicalName('martial_art', 'Some Homebrew Blade')).toBe('Some Homebrew Blade');
    expect(await cat.canonicalName('sect', 'silver needle sect')).toBe('Silver Needle');
    expect(await cat.canonicalName('martial_art', 'None')).toBe('None');
    expect(await cat.canonicalName('martial_art', 'My Blade T3')).toBe('My Blade T3');
    expect(await cat.canonicalName('martial_art', 'strategic sword')).toBe('Strategic Sword');
  });

  it('never respells a pick to a name only learned from scans', async () => {
    const cat = createWwmCatalogue({ db: memoryDb(), getOfficialDict: async () => DICT });
    await cat.recordScan({ kongfuMain: 20204 }, { martialArts: ['Trialedge Spear'], innerWays: [] });
    expect(await cat.canonicalName('martial_art', 'trialedge spear')).toBe('trialedge spear');
  });
});

describe('static inner way lookups', () => {
  it('finds inner ways regardless of case and spacing', () => {
    expect(findInnerWay('evasive  CHARGE')?.name).toBe('Evasive Charge');
    expect(findInnerWay('Not A Real Way')).toBeNull();
  });
  it('validates loadout with normalized weapon names', () => {
    expect(validateLoadout('strategic  sword', 'None', { slot_1: { name: 'adaptive steel' } })).toEqual([]);
    expect(validateLoadout('Panacea Fan', 'None', { slot_1: { name: 'Adaptive Steel' } })).toHaveLength(1);
  });
});
