import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wwmDb as defaultWwmDb } from './wwmDb.js';
import { buildFingerprint } from './fingerprint.js';
import { getOfficialDict as defaultGetOfficialDict, lookupEntry } from './officialDict.js';
import { createWwmCatalogue, resolveInIndex, wwmCatalogue } from './catalogue.js';

// Store-only WWM service. DPS is computed by the public where-builds-meet
// site, driven by the Flutter app in a headless webview; the app POSTs
// roleInfo + site result here. This service only validates, fingerprints,
// dedupes, stores and ranks. WWM access tokens are never accepted/logged.

export const REPO_URL = 'https://github.com/greydust/where-builds-meet';
export const SNAPSHOT_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
export const SNAPSHOT_KEEP_NEWEST = 50;
export const MAX_BUILDS_PER_USER = 300;
export const MAX_LABEL_LENGTH = 120;
export const CUSTOM_BUILD_LABEL = 'Custom build';

const MAX_STR = 200;
const MAX_ARR = { martialArts: 20, innerWays: 20, notices: 50, stats: 100, breakdown: 100 };
const VALID_SORTS = new Set(['dps', 'recent', 'used']);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RECIPE_FILE = path.join(__dirname, 'siteRecipe.json');
const GEAR_STATS_FILE = path.join(__dirname, 'data', 'gearStats.json');
const GEAR_POOLS_FILE = path.join(__dirname, 'data', 'gearPools.json');

// ── Gear stats ───────────────────────────────────────────────────────────────
// Slot ids from the game's wearEquips map. Names follow the where-builds-meet
// site where it names a slot (its import notices); 9, 10, 11 and 21 come from
// the old import map and the item icons.
const SLOT_NAMES = {
  1: 'Left Weapon', 2: 'Right Weapon', 3: 'Helmet', 4: 'Chestpiece', 5: 'Greaves',
  8: 'Bracer', 9: 'Ring', 10: 'Disc', 11: 'Pendant', 21: 'Bow',
};
const STAT_LABEL_OVERRIDES = {
  W_DEF: 'Physical Defense', HP_MAX: 'Max HP', MIN_W_ATK: 'Min Physical Attack', MAX_W_ATK: 'Max Physical Attack',
  ARCHER_DAMAGE: 'Bow Damage', ARCHER_WEAKPOINT_DAMAGE: 'Bow Weak Point Damage',
};
let gearStatsCache = null;
function loadGearStats() {
  if (gearStatsCache) return gearStatsCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(GEAR_STATS_FILE, 'utf8'));
    gearStatsCache = {
      affixMap: isObj(parsed.affixMap) ? parsed.affixMap : {},
      baseAttributeKeys: isObj(parsed.baseAttributeKeys) ? parsed.baseAttributeKeys : {},
      labels: isObj(parsed.labels) ? parsed.labels : {},
    };
  } catch {
    gearStatsCache = { affixMap: {}, baseAttributeKeys: {}, labels: {} };
  }
  return gearStatsCache;
}
let gearPoolsCache = null;
function loadGearPools() {
  if (gearPoolsCache) return gearPoolsCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(GEAR_POOLS_FILE, 'utf8'));
    gearPoolsCache = {
      slots: isObj(parsed.slots) ? parsed.slots : {},
      categories: isObj(parsed.categories) ? parsed.categories : {},
      unmodeledSlots: Array.isArray(parsed.unmodeledSlots) ? parsed.unmodeledSlots.map(Number) : [9, 21],
    };
  } catch {
    gearPoolsCache = { slots: {}, categories: {}, unmodeledSlots: [9, 21] };
  }
  return gearPoolsCache;
}
// Legal base/additional affix keys for a slot, from where-builds-meet gear.json.
export function gearPoolForSlot(slot) {
  const pools = loadGearPools();
  const n = Number(slot);
  const key = String(slot);
  if (pools.unmodeledSlots.includes(n)) return { modeled: false, base: [], additional: [] };
  const category = pools.slots[key];
  const cat = category ? pools.categories[category] : null;
  if (!cat) return { modeled: false, base: [], additional: [] };
  return {
    modeled: true,
    base: Array.isArray(cat.base) ? cat.base : [],
    additional: Array.isArray(cat.additional) ? cat.additional : [],
  };
}
// "maxBellstrike" -> "Max Bellstrike Attack", "swordDmgBoost" -> "Sword DMG Boost".
function humanizeStatKey(key) {
  const words = String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').split(/\s+/).filter(Boolean)
    .map((w) => (w.toLowerCase() === 'dmg' ? 'DMG' : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()));
  if (words.length === 2 && /^(Min|Max)$/.test(words[0])) words.push('Attack');
  return words.join(' ');
}
function statLabel(stats, statKey, rawKey) {
  return cleanStr(stats.labels[statKey]) || STAT_LABEL_OVERRIDES[rawKey] || humanizeStatKey(statKey || rawKey);
}
// Rates come as fractions (0.0414 = 4.14%); flat stats are whole-ish numbers.
function statValue(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return { value: 0, percent: false };
  const percent = n !== 0 && Math.abs(n) < 1;
  return { value: percent ? Math.round(n * 10000) / 100 : Math.round(n * 100) / 100, percent };
}
export function gearStatsFromExVo(exVo, stats = loadGearStats()) {
  const ex = isObj(exVo) ? exVo : {};
  const baseAttrs = Object.entries(isObj(ex.baseAttrs) ? ex.baseAttrs : {}).map(([key, raw]) => {
    const statKey = cleanStr(stats.baseAttributeKeys[key]) || null;
    const { value } = statValue(raw);
    return { key, label: statLabel(stats, statKey, key), value, known: true };
  });
  const affixes = [];
  let affixIndex = 0;
  for (const entry of Array.isArray(ex.baseAffixes) ? ex.baseAffixes : []) {
    const d = Array.isArray(entry?.equipmentDetails) ? entry.equipmentDetails : (Array.isArray(entry) ? entry : null);
    if (!d || d[0] === undefined || d[0] === null || d[0] === '') continue;
    const isBase = affixIndex === 0;
    affixIndex++;
    const affixId = String(d[0]);
    const statKey = cleanStr(stats.affixMap[affixId]) || null;
    const rollQuality = numOrNull(d[2]) ?? 0;
    const tier = numOrNull(d[3]) ?? 0;
    // 29xxxx ids flagged false are set/engrave effects, not stats.
    if (!statKey && d[4] === false && /^29\d{4}$/.test(affixId)) {
      affixes.push({ affixId, key: affixId, label: `Set effect #${affixId}`, value: 0, rollQuality, tier, known: false, kind: 'setEffect', isBase });
      continue;
    }
    const { value, percent } = statValue(d[1]);
    affixes.push({
      affixId, key: statKey || affixId, label: statKey ? statLabel(stats, statKey) : '', value, rollQuality, tier,
      known: Boolean(statKey), kind: percent ? 'percent' : '', isBase,
    });
  }
  return { baseAttrs, affixes };
}

export class WwmValidationError extends Error {
  constructor(message) { super(message); this.name = 'WwmValidationError'; this.status = 400; }
}
function bad(msg) { throw new WwmValidationError(msg); }

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
function cleanStr(v) { if (v === null || v === undefined || typeof v === 'object') return ''; return String(v).trim(); }
function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}
function isoOrNull(ms) { const n = numOrNull(ms); if (n === null) return null; const d = new Date(n); return Number.isNaN(d.getTime()) ? null : d.toISOString(); }
function parseJsonObj(text) { if (!text) return {}; try { const p = JSON.parse(text); return isObj(p) ? p : {}; } catch { return {}; } }

// ── Validation ───────────────────────────────────────────────────────────────
function reqStr(v, field, { allowEmpty = false } = {}) {
  if (typeof v !== 'string') bad(`${field} must be a string`);
  const s = v.trim();
  if (!allowEmpty && !s) bad(`${field} must not be empty`);
  if (s.length > MAX_STR) bad(`${field} exceeds ${MAX_STR} characters`);
  return s;
}
function optStr(v, field) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') bad(`${field} must be a string or null`);
  const s = v.trim();
  if (s.length > MAX_STR) bad(`${field} exceeds ${MAX_STR} characters`);
  return s || null;
}
function optNum(v, field) {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) bad(`${field} must be a finite number or null`);
  return n;
}
function reqArr(v, field, max) {
  if (v === undefined) return [];
  if (!Array.isArray(v)) bad(`${field} must be an array`);
  if (v.length > max) bad(`${field} exceeds ${max} entries`);
  return v;
}

export function validateResult(raw) {
  if (!isObj(raw)) bad('result must be an object');
  const dps = typeof raw.dps === 'number' ? raw.dps : Number(raw.dps);
  if (raw.dps === null || raw.dps === undefined || raw.dps === '' || !Number.isFinite(dps) || dps < 0) bad('result.dps must be a finite number >= 0');
  let graduationRate = optNum(raw.graduationRate, 'result.graduationRate');
  if (graduationRate !== null && (graduationRate < 0 || graduationRate > 100)) bad('result.graduationRate must be between 0 and 100');
  const buildName = reqStr(raw.buildName, 'result.buildName');
  const rotationName = optStr(raw.rotationName, 'result.rotationName');
  const pth = optStr(raw.path, 'result.path');
  const martialArts = reqArr(raw.martialArts, 'result.martialArts', MAX_ARR.martialArts).map((v, i) => reqStr(v, `result.martialArts[${i}]`));
  const innerWays = reqArr(raw.innerWays, 'result.innerWays', MAX_ARR.innerWays).map((v, i) => {
    if (!isObj(v)) bad(`result.innerWays[${i}] must be an object`);
    return { name: reqStr(v.name, `result.innerWays[${i}].name`), tier: optStr(v.tier, `result.innerWays[${i}].tier`) };
  });
  const notices = reqArr(raw.notices, 'result.notices', MAX_ARR.notices).map((v, i) => reqStr(v, `result.notices[${i}]`, { allowEmpty: true }));
  const stats = reqArr(raw.stats, 'result.stats', MAX_ARR.stats).map((v, i) => {
    if (!isObj(v)) bad(`result.stats[${i}] must be an object`);
    if (v.value !== null && v.value !== undefined && typeof v.value === 'object') bad(`result.stats[${i}].value must be a string`);
    return { label: reqStr(v.label, `result.stats[${i}].label`), value: String(v.value ?? '').slice(0, MAX_STR) };
  });
  const breakdown = reqArr(raw.breakdown, 'result.breakdown', MAX_ARR.breakdown).map((v, i) => {
    if (!isObj(v)) bad(`result.breakdown[${i}] must be an object`);
    return {
      label: reqStr(v.label, `result.breakdown[${i}].label`),
      damage: optNum(v.damage, `result.breakdown[${i}].damage`),
      dps: optNum(v.dps, `result.breakdown[${i}].dps`),
      share: optNum(v.share, `result.breakdown[${i}].share`),
    };
  });
  // Setup selections read back from the calculator site (user-chosen per
  // martial pair): string fields plus weapon/armor set piece counts.
  let setupOptions = null;
  if (raw.setupOptions !== null && raw.setupOptions !== undefined) {
    if (!isObj(raw.setupOptions)) bad('result.setupOptions must be an object');
    setupOptions = {};
    for (const key of ['breakthrough', 'food', 'enduranceFood', 'script', 'divinecraft', 'arsenal', 'bowRingSet']) {
      const v = optStr(raw.setupOptions[key], `result.setupOptions.${key}`);
      if (v !== null) setupOptions[key] = v;
    }
    for (const key of ['weaponSets', 'armorSets']) {
      const sets = raw.setupOptions[key];
      if (sets === null || sets === undefined) continue;
      if (!isObj(sets)) bad(`result.setupOptions.${key} must be an object`);
      const clean = {};
      for (const [name, count] of Object.entries(sets).slice(0, 32)) {
        const n = typeof count === 'number' ? count : Number(count);
        if (!Number.isFinite(n)) bad(`result.setupOptions.${key}.${name} must be a number`);
        clean[String(name).slice(0, MAX_STR)] = n;
      }
      setupOptions[key] = clean;
    }
  }
  let calculatedAt = null;
  if (raw.calculatedAt !== null && raw.calculatedAt !== undefined && raw.calculatedAt !== '') {
    const d = new Date(raw.calculatedAt);
    if (Number.isNaN(d.getTime())) bad('result.calculatedAt must be an ISO date string');
    calculatedAt = d.toISOString();
  }
  return {
    dps, graduationRate, buildName, rotationName, path: pth, martialArts, innerWays, notices, stats, breakdown,
    siteVersion: optStr(raw.siteVersion, 'result.siteVersion'),
    recipeVersion: optStr(raw.recipeVersion, 'result.recipeVersion'),
    calculatedAt,
    ...(setupOptions !== null ? { setupOptions } : {}),
  };
}

const SECRET_KEY_RE = /^((access|refresh|auth|session|id|api|client|my)_?)?(token|secret|password|passwd)(_?(id|key))?$/i;

// Deep copy dropping credential-shaped keys at every level, not just the
// top: nested equip objects must never persist (or echo back) tokens.
export function scrubSecrets(value, depth = 0) {
  if (depth > 30 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => scrubSecrets(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY_RE.test(k)) continue;
    out[k] = scrubSecrets(v, depth + 1);
  }
  return out;
}

export function unwrapRoleInfo(roleInfo) {
  if (!isObj(roleInfo)) bad('roleInfo must be an object');
  let data = roleInfo;
  if (isObj(roleInfo.data) && (roleInfo.data.wearEquipsDetailed || roleInfo.data.wearEquips || roleInfo.data.kongfuMain !== undefined)) data = roleInfo.data;
  if (!isObj(data.wearEquipsDetailed)) bad('roleInfo must contain wearEquipsDetailed');
  // Never persist credentials if a caller sends them by mistake.
  return scrubSecrets(data);
}

// ── Site recipe ──────────────────────────────────────────────────────────────
let fileRecipeCache = null;
function loadFileRecipe() {
  if (fileRecipeCache) return fileRecipeCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(RECIPE_FILE, 'utf8'));
    if (isObj(parsed) && parsed.version && parsed.url) { fileRecipeCache = parsed; return parsed; }
  } catch { /* fall through */ }
  fileRecipeCache = { version: '0', url: 'https://greydust.github.io/where-builds-meet/?tab=build' };
  return fileRecipeCache;
}

// The address comes from the server's own settings; it only has to be https.
export function isAllowedRecipeUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    return u.protocol === 'https:';
  } catch { return false; }
}

export function createRecipeLoader(options = {}) {
  const recipeUrl = options.recipeUrl ?? process.env.WWM_SITE_RECIPE_URL ?? null;
  const fetchFn = options.fetchFn || globalThis.fetch;
  const cacheMs = options.cacheMs ?? loadFileRecipe().timeouts?.recipeCacheMs ?? 300000;
  const timeoutMs = options.timeoutMs ?? loadFileRecipe().timeouts?.remoteFetchMs ?? 5000;
  const nowFn = options.now || Date.now;
  let cached = null; let cachedAt = 0; let inflight = null;
  return async function getSiteRecipe() {
    const fileRecipe = loadFileRecipe();
    if (!recipeUrl || typeof fetchFn !== 'function' || !isAllowedRecipeUrl(recipeUrl)) return fileRecipe;
    if (cached && nowFn() - cachedAt < cacheMs) return cached;
    if (!inflight) {
      inflight = (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const res = await fetchFn(recipeUrl, { signal: ctrl.signal });
          if (!res || res.ok === false) throw new Error('recipe fetch failed');
          let parsed;
          if (typeof res.text === 'function') {
            const text = await res.text();
            if (text.length > 1024 * 1024) throw new Error('recipe too large');
            parsed = JSON.parse(text);
          } else {
            parsed = await res.json();
          }
          if (!isObj(parsed) || !parsed.version || !parsed.url) throw new Error('invalid recipe');
          cached = parsed; cachedAt = nowFn();
          return parsed;
        } catch { return fileRecipe; } finally { clearTimeout(t); inflight = null; }
      })();
    }
    return inflight;
  };
}
export const getSiteRecipe = createRecipeLoader();

// ── Service ──────────────────────────────────────────────────────────────────
export function createWwmService(options = {}) {
  const db = options.db || defaultWwmDb;
  const getDict = typeof options.getOfficialDict === 'function' ? options.getOfficialDict : defaultGetOfficialDict;
  const nowFn = typeof options.now === 'function' ? options.now : Date.now;
  const getRecipe = options.getSiteRecipe || getSiteRecipe;
  const catalogue = options.catalogue || createWwmCatalogue({ db, getOfficialDict: getDict, now: nowFn });

  async function safeDict() {
    try { const d = await getDict(); return isObj(d) ? d : { dicts: {} }; } catch { return { dicts: {} }; }
  }
  const ref = (name) => ({ id: null, name, iconUrl: null });

  function gearFromRole(data, dict) {
    const detailed = isObj(data.wearEquipsDetailed) ? data.wearEquipsDetailed : {};
    const wear = isObj(data.wearEquips) ? data.wearEquips : {};
    const slots = [...new Set([...Object.keys(detailed), ...Object.keys(wear)])].sort((a, b) => (Number(a) - Number(b)) || String(a).localeCompare(String(b)));
    return slots.map((slot) => {
      const det = isObj(detailed[slot]) ? detailed[slot] : {};
      const itemIdRaw = det.no ?? det.exVo?.no ?? wear[slot] ?? null;
      const itemId = itemIdRaw === null || itemIdRaw === undefined ? null : (Number.isFinite(Number(itemIdRaw)) && /^-?\d+$/.test(String(itemIdRaw)) ? Number(itemIdRaw) : itemIdRaw);
      const eq = itemId !== null ? lookupEntry(dict, 'equip', itemId) : null;
      const star = numOrNull(eq?.star);
      const { baseAttrs, affixes } = gearStatsFromExVo(det.exVo);
      return {
        slot: Number.isFinite(Number(slot)) ? Number(slot) : slot, slotName: SLOT_NAMES[slot] || `Slot ${slot}`, itemId, star,
        iconUrl: cleanStr(eq?.icon_url || eq?.long_icon_url || eq?.iconUrl) || null,
        durability: numOrNull(det.exVo?.durability), baseAttrs, affixes,
        legalPool: gearPoolForSlot(slot),
      };
    });
  }

  // Official name/id/icon for a scanned martial art or inner way. The official
  // id from roleInfo wins over the DPS site's spelling; unknown names pass
  // through unchanged.
  function catalogueRef(idx, type, name, id) {
    const byId = id !== null && id !== undefined && id !== '' ? resolveInIndex(idx, type, id) : null;
    const hit = byId || resolveInIndex(idx, type, name);
    const rawId = id === null || id === undefined || id === '' || id === 0 ? null : String(id);
    return { id: hit?.officialId ?? rawId, name: hit?.name || name, iconUrl: hit?.iconUrl || null };
  }

  function cardContentFor(result, data, dict, idx = null) {
    const gear = gearFromRole(data, dict);
    const gearScore = Math.round(gear.reduce((s, g) => s + (g.star ?? 0) * 10, 0) * 100) / 100;
    const martialIds = [data.kongfuMain, data.kongfuSub];
    const martial = result.martialArts.map((name, i) => catalogueRef(idx, 'martial_art', name, i < 2 ? martialIds[i] : null));
    const slots = Array.isArray(data.passiveSlots) ? data.passiveSlots : [];
    const pairInner = slots.length === result.innerWays.length;
    const innerWays = result.innerWays.map((w, i) => ({ ...catalogueRef(idx, 'inner_way', w.name, pairInner ? slots[i] : null), tier: w.tier }));
    const martialMain = martial[0] || ref('Unknown');
    const martialSub = martial[1] || ref('Unknown');
    return {
      label: result.buildName, name: result.buildName, dps: result.dps, gearScore,
      graduationRate: result.graduationRate, buildName: result.buildName, rotationName: result.rotationName, path: result.path,
      matchedBuild: { name: result.buildName, path: result.path, rotation: result.rotationName },
      martialMain, martialSub, martialArts: martial.map((m) => m.name),
      innerWays, catalogued: true,
      gearRarities: gear.map((g) => ({ slot: g.slot, star: g.star })),
    };
  }
  function detailContentFor(result, gear) {
    return { breakdown: result.breakdown, stats: result.stats, gear, notes: result.notices, result };
  }

  function assembleCard(row, content, { rank, isCurrent, isNew }) {
    const result = parseJsonObj(row.result_json);
    const hasResult = Object.keys(result).length > 0;
    const dps = numOrNull(row.dps ?? content.dps ?? result.dps);
    const buildName = cleanStr(row.build_name) || cleanStr(result.buildName) || cleanStr(content.buildName) || cleanStr(content.label);
    const label = cleanStr(row.label) || buildName || CUSTOM_BUILD_LABEL;
    const graduationRate = numOrNull(row.graduation_rate ?? result.graduationRate ?? content.graduationRate);
    const rotationName = (row.rotation_name ?? result.rotationName ?? content.rotationName) || null;
    const pth = (row.path ?? result.path ?? content.path) || null;
    return {
      id: row.id, name: label, rank, label, isCurrent, pinned: Boolean(row.pinned), isNew,
      firstSeen: isoOrNull(row.first_seen), lastSeen: isoOrNull(row.last_seen), timesSeen: numOrNull(row.times_seen) ?? 0,
      dps, gearScore: numOrNull(content.gearScore) ?? 0,
      graduationRate, buildName: buildName || label, rotationName, path: pth,
      // card_json carries official names/ids/icons (catalogued); older rows
      // fall back to the raw site result.
      martialArts: content.catalogued && Array.isArray(content.martialArts) ? content.martialArts
        : Array.isArray(result.martialArts) ? result.martialArts : (Array.isArray(content.martialArts) ? content.martialArts : []),
      innerWays: content.catalogued && Array.isArray(content.innerWays) ? content.innerWays
        : hasResult && Array.isArray(result.innerWays)
          ? result.innerWays.map((w) => ({ id: null, name: w.name, tier: w.tier ?? null, iconUrl: null }))
          : (Array.isArray(content.innerWays) ? content.innerWays : []),
      notices: Array.isArray(result.notices) ? result.notices : [],
      stats: Array.isArray(result.stats) ? result.stats : [],
      breakdown: Array.isArray(result.breakdown) ? result.breakdown : [],
      siteVersion: result.siteVersion ?? null, recipeVersion: result.recipeVersion ?? null,
      calculatedAt: row.calculated_at || result.calculatedAt || null,
      matchedBuild: { name: cleanStr(row.matched_build_override) || buildName || label, path: pth, rotation: rotationName },
      matchedBuildOverride: cleanStr(row.matched_build_override) || null,
      martialMain: isObj(content.martialMain) ? content.martialMain : ref('Unknown'),
      martialSub: isObj(content.martialSub) ? content.martialSub : ref('Unknown'),
      gearRarities: Array.isArray(content.gearRarities) ? content.gearRarities : [],
      result: hasResult ? result : null,
    };
  }

  function computeRanks(entries) {
    const ranked = [...entries].sort((a, b) => {
      const ad = a.card.dps, bd = b.card.dps;
      if (ad === null && bd === null) return 0;
      if (ad === null) return 1;
      if (bd === null) return -1;
      if (bd !== ad) return bd - ad;
      return (numOrNull(a.row.first_seen) ?? 0) - (numOrNull(b.row.first_seen) ?? 0) || Number(a.row.id) - Number(b.row.id);
    });
    const m = new Map(); ranked.forEach((e, i) => m.set(e.row.id, i + 1)); return m;
  }

  async function loadEntries(userId) {
    // Rows without result_json are stale old-engine builds; never render/rank them.
    const rows = (await db.listBuilds(userId)).filter((row) => row.result_json);
    const latestSnap = await db.getLatestSnapshot(userId).catch(() => null);
    const currentFp = latestSnap?.build_fp ?? null;
    const latestFetchedAt = numOrNull(latestSnap?.fetched_at);
    const entries = rows.map((row) => {
      const content = parseJsonObj(row.card_json);
      const card = assembleCard(row, content, {
        rank: 1, isCurrent: currentFp !== null && row.build_fp === currentFp,
        isNew: latestFetchedAt !== null && (numOrNull(row.first_seen) ?? 0) >= latestFetchedAt,
      });
      return { row, content, detail: parseJsonObj(row.detail_json), card };
    });
    const ranks = computeRanks(entries);
    for (const e of entries) e.card.rank = ranks.get(e.row.id) ?? 1;
    return entries;
  }

  async function readLink(userId) {
    try {
      const row = await db.getLink(userId); if (!row) return null;
      const p = parseJsonObj(row.link_json);
      const school = isObj(p.school) ? { id: p.school.id ?? null, name: cleanStr(p.school.name) || 'Unknown', iconUrl: cleanStr(p.school.iconUrl) || null } : null;
      return {
        roleId: p.roleId ?? (row.role_id != null ? String(row.role_id) : null), roleName: p.roleName ?? row.role_name ?? null,
        level: numOrNull(p.level), school, avatarUrl: cleanStr(p.avatarUrl) || null,
        playTimeHours: numOrNull(p.playTimeHours), daysInJianghu: numOrNull(p.daysInJianghu),
        martialMastery: numOrNull(p.martialMastery), eleganceScore: numOrNull(p.eleganceScore),
        lastFetchAt: p.lastFetchAt ? (Number.isNaN(new Date(p.lastFetchAt).getTime()) ? p.lastFetchAt : new Date(p.lastFetchAt).toISOString()) : isoOrNull(row.last_fetch_at),
        lastFetchStatus: p.lastFetchStatus ?? row.last_fetch_status ?? null,
      };
    } catch { return null; }
  }

  function buildLinkObject(data, dict, prev, existingRow, nowMs) {
    const p = isObj(prev) ? prev : {};
    const roleId = String(data.roleId ?? p.roleId ?? existingRow?.role_id ?? '');
    const roleName = cleanStr(data.roleName ?? data.name) || cleanStr(p.roleName) || cleanStr(existingRow?.role_name) || (roleId ? `Role ${roleId}` : 'Unknown');
    const schoolId = data.school ?? data.menpai ?? p.school?.id ?? null;
    const entry = schoolId != null ? lookupEntry(dict, 'base_school', schoolId) : null;
    const avatarId = data.roleAvatar ?? data.avatar ?? null;
    const head = avatarId != null ? lookupEntry(dict, 'head', avatarId) : null;
    const onlineSec = numOrNull(data.onlineTime);
    return {
      roleId, roleName, level: numOrNull(data.level ?? p.level),
      school: { id: schoolId, name: cleanStr(entry?.name) || cleanStr(p.school?.name) || (schoolId != null ? `Unknown #${schoolId}` : 'Unknown'), iconUrl: cleanStr(entry?.menpai_pic_url || entry?.icon_url) || cleanStr(p.school?.iconUrl) || null },
      avatarUrl: cleanStr(head?.pic_url || head?.icon_url) || (typeof avatarId === 'string' && /^https?:\/\//i.test(avatarId) ? avatarId : null) || cleanStr(p.avatarUrl) || null,
      playTimeHours: onlineSec !== null ? Math.round((onlineSec / 3600) * 10) / 10 : numOrNull(p.playTimeHours),
      daysInJianghu: numOrNull(data.crDay ?? p.daysInJianghu), martialMastery: numOrNull(data.maxXiuWeiKungFu ?? p.martialMastery),
      eleganceScore: numOrNull(data.fashionScore ?? p.eleganceScore),
      lastFetchAt: new Date(nowMs).toISOString(), lastFetchStatus: 'ok',
    };
  }

  async function processSnapshot(userId, roleInfo, result) {
    const uid = userId == null ? '' : String(userId);
    if (!uid) bad('userId is required');
    // Tolerate processSnapshot(userId, { roleInfo, result }) single-object form.
    if (result === undefined && isObj(roleInfo) && (roleInfo.roleInfo !== undefined || roleInfo.result !== undefined)) {
      result = roleInfo.result; roleInfo = roleInfo.roleInfo;
    }
    const data = unwrapRoleInfo(roleInfo);
    const valid = validateResult(result);
    if (!valid.calculatedAt) valid.calculatedAt = new Date(nowFn()).toISOString();
    const nowMs = nowFn();
    const dict = await safeDict();
    const buildFp = buildFingerprint(data);
    let existing = null;
    try { existing = await db.getBuildByFp(uid, buildFp); } catch { existing = null; }
    // Learn new names/ids first so this scan's card already uses them.
    try { await catalogue.recordScan(data, valid, uid); } catch { /* best-effort */ }
    let idx = null; try { idx = await catalogue.getIndex(); } catch { idx = null; }
    const card = cardContentFor(valid, data, dict, idx);
    const gear = gearFromRole(data, dict);
    const detail = detailContentFor(valid, gear);
    const cols = {
      dps: valid.dps, graduation_rate: valid.graduationRate, build_name: valid.buildName,
      rotation_name: valid.rotationName, path: valid.path, result_json: JSON.stringify(valid), calculated_at: valid.calculatedAt,
      card_json: JSON.stringify(card), detail_json: JSON.stringify(detail), bundle_sha: null, engine_ver: null,
    };
    let buildId; let isNewBuild = !existing;
    if (existing) {
      buildId = existing.id;
      await db.updateBuild(uid, buildId, { ...cols, last_seen: nowMs, times_seen: (numOrNull(existing.times_seen) ?? 0) + 1 });
    } else {
      // Saved builds are never removed on their own; the person decides.
      if (typeof db.countBuilds === 'function' && await db.countBuilds(uid) >= MAX_BUILDS_PER_USER) {
        bad(`You have ${MAX_BUILDS_PER_USER} saved builds. Delete some you no longer need first.`);
      }
      try {
        buildId = await db.insertBuild(uid, { build_fp: buildFp, first_seen: nowMs, last_seen: nowMs, times_seen: 1, label: null, pinned: 0, matched_build_override: null, ...cols });
      } catch (err) {
        // Concurrent same-fingerprint snapshot won the UNIQUE race: update
        // that row instead of failing the request.
        if (!/unique|constraint/i.test(String(err?.message || err))) throw err;
        const raced = await db.getBuildByFp(uid, buildFp);
        if (!raced) throw err;
        isNewBuild = false;
        buildId = raced.id;
        await db.updateBuild(uid, buildId, { ...cols, last_seen: nowMs, times_seen: (numOrNull(raced.times_seen) ?? 0) + 1 });
      }
    }
    try { await db.insertSnapshot(uid, { fetchedAt: nowMs, buildFp, rawJson: JSON.stringify(data) }); } catch { /* best-effort */ }
    try { await db.pruneSnapshots(uid, { cutoff: nowMs - SNAPSHOT_MAX_AGE_MS, keep: SNAPSHOT_KEEP_NEWEST }); } catch { /* best-effort */ }
    let existingLinkRow = null; try { existingLinkRow = await db.getLink(uid); } catch { /* ignore */ }
    const prevLink = existingLinkRow ? parseJsonObj(existingLinkRow.link_json) : null;
    const linkObj = buildLinkObject(data, dict, prevLink, existingLinkRow, nowMs);
    try {
      await db.saveLink(uid, { roleId: linkObj.roleId, roleName: linkObj.roleName, linkJson: JSON.stringify(linkObj), linkedAt: existingLinkRow?.linked_at ?? nowMs, lastFetchAt: nowMs, lastFetchStatus: 'ok' });
    } catch { /* best-effort */ }
    const entries = await loadEntries(uid);
    const found = entries.find((e) => e.row.id === buildId);
    if (!found) throw new Error('Failed to load saved build');
    return { build: found.card, builds: entries.sort((a, b) => a.card.rank - b.card.rank).map((e) => e.card), isNew: isNewBuild, isNewBuild, rank: found.card.rank };
  }

  async function listBuilds(userId, sort = 'dps', opts = {}) {
    const uid = userId == null ? '' : String(userId);
    const entries = await loadEntries(uid);
    const mode = VALID_SORTS.has(sort) ? sort : 'dps';
    const ordered = [...entries];
    if (mode === 'recent') ordered.sort((a, b) => ((numOrNull(b.row.last_seen) ?? 0) - (numOrNull(a.row.last_seen) ?? 0)) || a.card.rank - b.card.rank);
    else if (mode === 'used') ordered.sort((a, b) => ((numOrNull(b.row.times_seen) ?? 0) - (numOrNull(a.row.times_seen) ?? 0)) || ((numOrNull(b.row.last_seen) ?? 0) - (numOrNull(a.row.last_seen) ?? 0)) || a.card.rank - b.card.rank);
    else ordered.sort((a, b) => a.card.rank - b.card.rank);
    const total = ordered.length;
    const rawLimit = Number(opts?.limit);
    const rawOffset = Number(opts?.offset);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : null;
    const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
    const page = limit === null ? ordered : ordered.slice(offset, offset + limit);
    return {
      link: await readLink(uid), meta: await getMeta(), builds: page.map((e) => e.card),
      total, limit: limit ?? total, offset, hasMore: offset + page.length < total,
    };
  }

  async function getBuild(userId, id) {
    const uid = userId == null ? '' : String(userId);
    const nid = Number(id); if (!Number.isInteger(nid)) return null;
    const entries = await loadEntries(uid);
    const entry = entries.find((e) => e.row.id === nid);
    if (!entry) return null;
    const d = entry.detail; const result = parseJsonObj(entry.row.result_json);
    let gear = Array.isArray(d.gear) ? d.gear : [];
    // Older saved details kept gear names but no parsed stats. Rebuild them
    // from the snapshot so gear advice works on old builds without a refresh.
    const hasStats = gear.some((g) => (Array.isArray(g.baseAttrs) && g.baseAttrs.length) || (Array.isArray(g.affixes) && g.affixes.length));
    if (!hasStats) {
      try {
        const snap = await db.getLatestSnapshotForFp(uid, entry.row.build_fp);
        const raw = parseJsonObj(snap?.raw_json);
        if (isObj(raw.wearEquipsDetailed)) gear = gearFromRole(raw, await safeDict());
      } catch { /* keep empty gear */ }
    }
    gear = gear.map((g) => {
      let statIndex = 0;
      const affixes = (Array.isArray(g.affixes) ? g.affixes : []).map((a) => {
        if (a.kind === 'setEffect') return a;
        const isBase = typeof a.isBase === 'boolean' ? a.isBase : statIndex === 0;
        statIndex++;
        return { ...a, isBase };
      });
      return { ...g, affixes, legalPool: gearPoolForSlot(g.slot) };
    });
    return {
      ...entry.card, result: Object.keys(result).length ? result : null,
      breakdown: Array.isArray(result.breakdown) ? result.breakdown : (Array.isArray(d.breakdown) ? d.breakdown : []),
      stats: Array.isArray(result.stats) ? result.stats : (Array.isArray(d.stats) ? d.stats : []),
      martialArts: entry.card.martialArts, notices: entry.card.notices,
      gear, notes: Array.isArray(result.notices) ? result.notices : (Array.isArray(d.notes) ? d.notes : []),
    };
  }

  async function getBuildRoleInfo(userId, id) {
    const uid = userId == null ? '' : String(userId);
    const nid = Number(id); if (!Number.isInteger(nid)) return null;
    const row = await db.getBuild(uid, nid);
    if (!row) return null;
    const snap = await db.getLatestSnapshotForFp(uid, row.build_fp);
    if (!snap) return null;
    const raw = parseJsonObj(snap.raw_json);
    if (!isObj(raw.wearEquipsDetailed)) return null;
    return scrubSecrets(raw);
  }

  async function updateBuild(userId, id, patch = {}) {
    const uid = userId == null ? '' : String(userId);
    const nid = Number(id); if (!Number.isInteger(nid)) return null;
    const row = await db.getBuild(uid, nid); if (!row) return null;
    const p = isObj(patch) ? patch : {}; const updates = {};
    if (Object.prototype.hasOwnProperty.call(p, 'label')) updates.label = p.label == null ? null : (cleanStr(p.label).slice(0, MAX_LABEL_LENGTH) || null);
    if (Object.prototype.hasOwnProperty.call(p, 'pinned')) updates.pinned = p.pinned ? 1 : 0;
    // Manual build-name override (the site's match is the default).
    if (Object.prototype.hasOwnProperty.call(p, 'matchedBuildId')) {
      updates.matched_build_override = p.matchedBuildId == null ? null : (cleanStr(p.matchedBuildId).slice(0, MAX_STR) || null);
    }
    if (Object.keys(updates).length) await db.updateBuild(uid, nid, updates);
    const detail = await getBuild(uid, nid);
    if (!detail) return null;
    const { result, breakdown, stats, gear, notes, notices, ...card } = detail;
    return card;
  }

  async function deleteBuild(userId, id) {
    const uid = userId == null ? '' : String(userId);
    const nid = Number(id); if (!Number.isInteger(nid)) return false;
    return Number(await db.deleteBuild(uid, nid)) > 0;
  }
  async function deleteLink(userId) {
    const uid = userId == null ? '' : String(userId);
    await db.deleteLink(uid); await db.deleteSnapshotsForUser(uid); await db.deleteBuildsForUser(uid); return true;
  }
  async function getMeta() {
    const recipe = await getRecipe().catch(() => loadFileRecipe());
    return {
      bundleFetchedAt: null, buildCount: 0, engineVersion: null,
      recalculatedAt: null,
      recipeVersion: recipe?.version ?? null, siteUrl: recipe?.url ?? null,
    };
  }
  return { processSnapshot, listBuilds, getBuild, getBuildRoleInfo, updateBuild, deleteBuild, deleteLink, getMeta, getSiteRecipe: getRecipe };
}

const defaultService = createWwmService({ catalogue: wwmCatalogue });
export const processSnapshot = (...a) => defaultService.processSnapshot(...a);
export const listBuilds = (...a) => defaultService.listBuilds(...a);
export const getBuild = (...a) => defaultService.getBuild(...a);
export const updateBuild = (...a) => defaultService.updateBuild(...a);
export const deleteBuild = (...a) => defaultService.deleteBuild(...a);
export const deleteLink = (...a) => defaultService.deleteLink(...a);
export const getMeta = (...a) => defaultService.getMeta(...a);
export default defaultService;
