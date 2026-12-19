import crypto from 'node:crypto';
import { wwmDb as defaultWwmDb } from './wwmDb.js';
import { getOfficialDict as defaultGetOfficialDict, lookupEntry } from './officialDict.js';

// Where Winds Meet build DPS service. Orchestrates the shared engine modules
// (fingerprint, statMapper, matcher, dpsEngine, bundleSync) and persists the
// results. The engine is loaded lazily so the dashboard can boot even while
// engine files are absent, and can be injected/stubbed for tests.

export const REPO_URL = 'https://github.com/greydust/where-builds-meet';
export const REPO_BLOB_BASE = `${REPO_URL}/blob/main/`;
export const SNAPSHOT_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
export const SNAPSHOT_KEEP_NEWEST = 50;
export const MAX_LABEL_LENGTH = 120;
export const CUSTOM_BUILD_LABEL = 'Custom build';

const SLOT_NAMES = {
  '1': 'Weapon (main)',
  '2': 'Weapon (off)',
  '3': 'Headgear',
  '4': 'Chest',
  '5': 'Greaves',
  '8': 'Bracers',
  '9': 'Archery Ring',
  '10': 'Ring',
  '11': 'Pendant',
  '21': 'Bow',
};

const VALID_SORTS = new Set(['dps', 'recent', 'used']);
const MATCH_METHODS = new Set(['id', 'name', 'fuzzy', 'none']);
const BREAKDOWN_KEYS = [
  'critRate',
  'affinityRate',
  'abrasionRate',
  'normalRate',
  'penetrationMult',
  'dmgBonus',
  'avgHit',
  'rotationSeconds',
];

// ── Engine loading ───────────────────────────────────────────────────────────

let injectedEngine = null;
let engineModulePromise = null;

async function loadEngineModule() {
  if (injectedEngine) return injectedEngine;
  if (!engineModulePromise) {
    engineModulePromise = import('./index.js').catch((err) => {
      engineModulePromise = null;
      throw err;
    });
  }
  return engineModulePromise;
}

/** Module-level engine override (mainly for tests). Pass null to restore lazy import. */
export function setEngine(engine) {
  injectedEngine = engine || null;
  if (!injectedEngine) engineModulePromise = null;
}

// ── Small tolerant helpers ───────────────────────────────────────────────────

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function cleanStr(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return '';
  return String(v).trim();
}

function numberOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function clamp01(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(1, x));
}

function isoOrNull(ms) {
  const n = numberOrNull(ms);
  if (n === null) return null;
  const d = new Date(n);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function isoOrRaw(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return isoOrNull(v);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function unwrapRoleData(roleData) {
  if (isPlainObject(roleData) && isPlainObject(roleData.data)) {
    const inner = roleData.data;
    if (
      inner.roleId !== undefined ||
      inner.wearEquips ||
      inner.wearEquipsDetailed ||
      inner.kongfuMain !== undefined ||
      inner.passiveSlots ||
      inner.battleQs
    ) {
      return inner;
    }
  }
  return isPlainObject(roleData) ? roleData : {};
}

function extractName(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'object') {
    for (const k of ['name', 'english', 'en', 'label', 'title', 'displayName', 'display_name']) {
      const s = cleanStr(value[k]);
      if (s) return s;
    }
  }
  return '';
}

function prettyFallbackName(name) {
  const s = cleanStr(name);
  if (!s) return '';
  if (/^unknown(\s*#|$)/i.test(s)) return '';
  if (/^unrecognized/i.test(s)) return '';
  return s;
}

function iconFrom(entry, ...fields) {
  if (!entry || typeof entry !== 'object') return null;
  for (const f of fields) {
    const v = cleanStr(entry[f]);
    if (v) return v;
  }
  for (const f of ['icon_url', 'pic_url', 'menpai_pic_url', 'long_icon_url', 'icon', 'url']) {
    const v = cleanStr(entry[f]);
    if (v) return v;
  }
  return null;
}

function attrLabel(entry, rawId, known) {
  const raw = cleanStr(entry?.label);
  if (known) {
    if (raw) return raw;
    return rawId !== null && rawId !== undefined ? String(rawId) : 'Unknown';
  }
  if (raw && /unrecognized/i.test(raw)) return raw;
  if (rawId !== null && rawId !== undefined) return `Unrecognized #${rawId}`;
  return raw ? `Unrecognized (${raw})` : 'Unrecognized';
}

// ── Bundle name fallbacks (profile-map / glossary / translations) ────────────

function profileMapEntry(bundle, kind, id) {
  const pm = bundle?.profileMap;
  if (!isPlainObject(pm)) return null;
  const maps = {
    martial: [pm.martialArts, pm.martial, pm.kongfu],
    inner: [pm.innerWays, pm.innerWay, pm.xinfa],
    mystic: [pm.mysticSkills, pm.mystic, pm.qishu],
    school: [pm.schools, pm.base_school, pm.school],
  }[kind] || [];
  for (const m of maps) {
    if (!isPlainObject(m)) continue;
    const hit = m[String(id)] ?? m[id];
    if (hit) return hit;
  }
  return null;
}

function bundleNameFromTables(bundle, kind, id, repoKey) {
  const key = String(id);
  const translations = Array.isArray(bundle?.translations) ? bundle.translations : [];
  const glossary = Array.isArray(bundle?.glossary) ? bundle.glossary : [];
  const needles = [key];
  if (repoKey) needles.push(String(repoKey));

  // translations rows are CSV objects with key + en/name columns.
  for (const row of translations) {
    if (!isPlainObject(row)) continue;
    const rowKey = cleanStr(row.key ?? row.Key);
    if (!rowKey) continue;
    if (/\.name$/i.test(rowKey) && needles.some((n) => rowKey.includes(`.${n}.`) || rowKey.includes(`_${n}.`))) {
      const name = extractName(row.en ?? row.english ?? row.name ?? row.source);
      if (name) return name;
    }
  }
  // glossary rows are {locale, key, source, translation}; only English source is useful.
  for (const row of glossary) {
    if (!isPlainObject(row)) continue;
    const rowKey = cleanStr(row.key);
    if (!rowKey) continue;
    if (needles.some((n) => rowKey === n || rowKey.endsWith(`.${n}`) || rowKey.includes(`.${n}.`))) {
      const name = extractName(row.source ?? row.en ?? row.name);
      if (name) return name;
    }
  }
  return '';
}

function bundleName(bundle, kind, id) {
  if (!bundle || id === null || id === undefined || id === '') return '';
  try {
    const entry = profileMapEntry(bundle, kind, id);
    const entryName = extractName(entry);
    if (entryName) return entryName;
    const repoKey = entry && typeof entry === 'object'
      ? cleanStr(entry.weapon ?? entry.innerWay ?? entry.inner_way ?? entry.key)
      : '';
    return bundleNameFromTables(bundle, kind, id, repoKey);
  } catch {
    return '';
  }
}

// ── Reference (martial / inner way / mystic / school) resolution ─────────────

function resolveRefList(bundle, dict, { dictName, kind, engineItems, rawIds }) {
  const out = [];
  const source = Array.isArray(engineItems) && engineItems.length
    ? engineItems
    : (Array.isArray(rawIds) ? rawIds.map((id) => ({ id })) : []);
  for (const item of source) {
    const id = isPlainObject(item) ? (item.id ?? null) : item;
    if (id === null || id === undefined || id === '') continue;
    const entry = lookupEntry(dict, dictName, id);
    const dictName_ = cleanStr(entry?.name);
    const engineName = isPlainObject(item) ? prettyFallbackName(item.name) : '';
    const name = dictName_ || bundleName(bundle, kind, id) || engineName || `Unknown #${id}`;
    out.push({ id, name, iconUrl: iconFrom(entry) });
  }
  return out;
}

function resolveSingleRef(bundle, dict, dictName, kind, engineItem, rawId) {
  const id = isPlainObject(engineItem) && engineItem.id !== undefined && engineItem.id !== null
    ? engineItem.id
    : rawId;
  const list = resolveRefList(bundle, dict, {
    dictName,
    kind,
    engineItems: isPlainObject(engineItem) && engineItem.id !== undefined && engineItem.id !== null ? [engineItem] : [],
    rawIds: id !== null && id !== undefined && id !== '' ? [id] : [],
  });
  if (list.length) return list[0];
  return { id: id ?? null, name: id !== null && id !== undefined ? `Unknown #${id}` : 'Unknown', iconUrl: null };
}

function mysticIdsFromRole(view) {
  const bq = view?.battleQs;
  if (!isPlainObject(bq)) return [];
  return Object.keys(bq)
    .sort((a, b) => {
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return String(a).localeCompare(String(b));
    })
    .map((k) => bq[k])
    .filter((v) => v !== null && v !== undefined && v !== '');
}

function innerWayIdsFromRole(view) {
  return Array.isArray(view?.passiveSlots) ? view.passiveSlots.filter((v) => v !== null && v !== undefined && v !== '') : [];
}

// ── Gear / stats normalization ───────────────────────────────────────────────

function sanitizeStats(stats) {
  const out = {};
  if (!isPlainObject(stats)) return out;
  for (const [key, value] of Object.entries(stats)) {
    const n = numberOrNull(value);
    if (n !== null) out[String(key)] = n;
  }
  return out;
}

function idOrOriginal(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (/^-?\d+$/.test(s)) {
    const n = Number(s);
    if (Number.isSafeInteger(n)) return n;
  }
  return v;
}

function normalizeBaseAttr(a) {
  const rawKey = a?.rawKey ?? a?.key ?? null;
  const known = a?.known === undefined
    ? a?.repoKey !== null && a?.repoKey !== undefined
    : Boolean(a.known);
  const repoKey = known
    ? (a?.repoKey ?? (rawKey !== null && rawKey !== undefined ? String(rawKey) : null))
    : null;
  const key = repoKey ?? (rawKey !== null && rawKey !== undefined ? String(rawKey) : null);
  return {
    key,
    label: attrLabel(a, rawKey ?? key, known),
    value: numberOrNull(a?.value),
    known,
  };
}

function normalizeAffix(a) {
  const affixId = a?.affixId ?? a?.id ?? null;
  const key = a?.repoKey ?? a?.key ?? null;
  const known = a?.known === undefined ? key !== null && key !== undefined : Boolean(a.known);
  const kind = a?.kind === 'setEffect' ? 'setEffect' : null;
  const out = {
    affixId: idOrOriginal(affixId),
    key: key !== null && key !== undefined ? String(key) : null,
    label: kind === 'setEffect' ? `Set effect #${affixId}` : attrLabel(a, affixId ?? key, known),
    value: numberOrNull(a?.value),
    rollQuality: numberOrNull(a?.rollQuality),
    tier: numberOrNull(a?.tier),
    known,
  };
  if (kind) out.kind = kind;
  return out;
}

function buildGearDetail(mapped, dict) {
  const source = Array.isArray(mapped?.gear) ? mapped.gear : [];
  const gear = [];
  for (const g of source) {
    if (!isPlainObject(g)) continue;
    const slot = idOrOriginal(g.slot);
    const slotKey = slot !== null && slot !== undefined ? String(slot) : '';
    const itemId = idOrOriginal(g.itemId);
    const eq = itemId !== null && itemId !== undefined ? lookupEntry(dict, 'equip', itemId) : null;
    const star = numberOrNull(eq?.star);
    const iconUrl = iconFrom(eq, 'icon_url', 'long_icon_url');
    const baseAttrs = (Array.isArray(g.baseAttrs) ? g.baseAttrs : []).filter(isPlainObject).map(normalizeBaseAttr);
    const affixes = (Array.isArray(g.affixes) ? g.affixes : []).filter(isPlainObject).map(normalizeAffix);
    gear.push({
      slot,
      slotName: cleanStr(g.slotName) || SLOT_NAMES[slotKey] || (slotKey ? `Slot ${slotKey}` : 'Unknown slot'),
      itemId,
      star,
      iconUrl,
      durability: numberOrNull(g.durability),
      baseAttrs,
      affixes,
    });
  }
  gear.sort((a, b) => {
    const na = Number(a.slot);
    const nb = Number(b.slot);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a.slot).localeCompare(String(b.slot));
  });
  return gear;
}

// ── Match normalization / matched build ──────────────────────────────────────

function normalizeMatch(raw) {
  const m = isPlainObject(raw) ? raw : {};
  const buildId = m.buildId === undefined ? null : m.buildId;
  const method = MATCH_METHODS.has(m.method) ? m.method : (buildId !== null && buildId !== '' ? 'fuzzy' : 'none');
  return {
    buildId: buildId === '' ? null : buildId,
    buildName: cleanStr(m.buildName) || null,
    pathId: m.pathId ?? null,
    confidence: clamp01(m.confidence),
    method: buildId === null && method !== 'none' ? 'none' : method,
    martialMain: isPlainObject(m.martialMain) ? m.martialMain : null,
    martialSub: isPlainObject(m.martialSub) ? m.martialSub : null,
    innerWays: Array.isArray(m.innerWays) ? m.innerWays : [],
    mysticSkills: Array.isArray(m.mysticSkills) ? m.mysticSkills : [],
    candidates: Array.isArray(m.candidates) ? m.candidates : [],
  };
}

function findBundleBuild(bundle, buildId) {
  if (!bundle || !Array.isArray(bundle.builds) || buildId === null || buildId === undefined) return null;
  const target = String(buildId);
  return bundle.builds.find((b) => isPlainObject(b) && (String(b.id) === target)) || null;
}

function applyOverride(match, overrideId, bundle) {
  if (overrideId === null || overrideId === undefined || String(overrideId).trim() === '') return match;
  const id = String(overrideId).trim();
  const build = findBundleBuild(bundle, id);
  return {
    ...match,
    buildId: build ? (build.id ?? id) : id,
    buildName: build ? (cleanStr(build.name) || id) : `Unknown build #${id}`,
    confidence: 1,
    method: 'id',
    overrideId: id,
    buildPath: typeof build?.path === 'string' ? build.path : null,
  };
}

export function buildUrlForPath(buildPath) {
  if (!buildPath || typeof buildPath !== 'string') return REPO_URL;
  const clean = buildPath.replace(/^\/+/, '');
  if (!clean) return REPO_URL;
  return REPO_BLOB_BASE + clean.split('/').map(encodeURIComponent).join('/');
}

function buildMatched(match, bundle) {
  if (!match || match.buildId === null || match.buildId === undefined || match.buildId === '' || match.method === 'none') {
    return null;
  }
  const build = findBundleBuild(bundle, match.buildId);
  const id = build?.id ?? match.buildId;
  const name = prettyFallbackName(match.buildName) || cleanStr(build?.name) || `Unknown build #${id}`;
  const path = typeof match.buildPath === 'string'
    ? match.buildPath
    : (typeof build?.path === 'string' ? build.path : null);
  const pathId = match.pathId ?? build?.pathId ?? null;
  return { id, name, pathId, url: buildUrlForPath(path) };
}

// ── Fingerprint (fallback only if engine lacks buildFingerprint) ─────────────

function cleanId(v) {
  if (v === undefined || v === null || v === '') return null;
  return String(v);
}

function fallbackFingerprint(roleData) {
  const d = unwrapRoleData(roleData);
  const sortIds = (arr) => arr.map(cleanId).filter((v) => v !== null).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const parts = [];
  parts.push(`kongfu:${sortIds([d.kongfuMain, d.kongfuSub]).join(',')}`);
  parts.push(`passive:${sortIds(Array.isArray(d.passiveSlots) ? d.passiveSlots : []).join(',')}`);
  parts.push(`qishu:${sortIds(mysticIdsFromRole(d)).join(',')}`);
  const detailed = isPlainObject(d.wearEquipsDetailed) ? d.wearEquipsDetailed : {};
  const wear = isPlainObject(d.wearEquips) ? d.wearEquips : {};
  const slots = [...new Set([...Object.keys(detailed), ...Object.keys(wear)])].sort((a, b) => {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a).localeCompare(String(b));
  });
  for (const slot of slots) {
    const det = isPlainObject(detailed[slot]) ? detailed[slot] : {};
    const exVo = isPlainObject(det.exVo) ? det.exVo : {};
    const itemId = cleanId(det.no ?? exVo.no ?? wear[slot]) ?? '';
    const affixIds = (Array.isArray(exVo.baseAffixes) ? exVo.baseAffixes : [])
      .map((a) => {
        const details = Array.isArray(a?.equipmentDetails) ? a.equipmentDetails : Array.isArray(a) ? a : null;
        return details ? cleanId(details[0]) : null;
      })
      .filter((v) => v !== null)
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    parts.push(`slot${slot}:${itemId}:${affixIds.join('|')}`);
  }
  return crypto.createHash('sha1').update(parts.join(';')).digest('hex');
}

function computeFingerprint(engine, roleData) {
  try {
    if (engine && typeof engine.buildFingerprint === 'function') {
      const fp = engine.buildFingerprint(roleData);
      if (fp) return String(fp);
    }
  } catch {
    // fall through to local fingerprint
  }
  return fallbackFingerprint(roleData);
}

// ── Engine invocation guards ─────────────────────────────────────────────────

async function safeGetBundle(engine, { allowSync = false } = {}) {
  if (!engine) return null;
  try {
    if (typeof engine.getBundle === 'function') {
      const b = await engine.getBundle();
      if (isPlainObject(b)) return b;
    }
  } catch {
    // fall through
  }
  if (allowSync) {
    try {
      if (typeof engine.syncBundle === 'function') {
        const b = await engine.syncBundle({ force: false });
        if (isPlainObject(b)) return b;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function safeMatch(engine, roleData, bundle) {
  try {
    if (engine && typeof engine.matchBuild === 'function') {
      const m = engine.matchBuild(roleData, bundle);
      if (isPlainObject(m)) return m;
    }
  } catch {
    // ignore
  }
  return { buildId: null, buildName: null, pathId: null, confidence: 0, method: 'none', candidates: [] };
}

async function safeMapGear(engine, roleData, bundle) {
  try {
    if (engine && typeof engine.mapGear === 'function') {
      const mapped = await engine.mapGear(roleData, bundle);
      if (isPlainObject(mapped)) return mapped;
    }
  } catch {
    // ignore
  }
  return { stats: {}, gear: [], unknown: [] };
}

async function safeEstimateDps(engine, payload) {
  try {
    if (engine && typeof engine.estimateDps === 'function') {
      const r = await engine.estimateDps(payload);
      if (isPlainObject(r)) return r;
    }
  } catch {
    // ignore
  }
  return { dps: null, reason: 'DPS estimate failed', breakdown: null, notes: [] };
}

function normalizeBreakdown(raw) {
  if (!isPlainObject(raw)) return null;
  const out = {};
  let any = false;
  for (const key of BREAKDOWN_KEYS) {
    const n = numberOrNull(raw[key]);
    out[key] = n;
    if (n !== null) any = true;
  }
  return any ? out : null;
}

function engineVersionOf(engine) {
  const v = engine?.ENGINE_VERSION;
  return v === undefined || v === null ? null : String(v);
}

// ── Core computation for one roleInfo payload ────────────────────────────────

async function computeForRole(engine, bundle, dict, roleData, overrideId) {
  const view = unwrapRoleData(roleData);
  const fp = computeFingerprint(engine, roleData);
  const mapped = await safeMapGear(engine, roleData, bundle);
  const rawMatch = safeMatch(engine, roleData, bundle);
  const match = applyOverride(normalizeMatch(rawMatch), overrideId, bundle);
  const matchedBuild = buildMatched(match, bundle);
  const isMatched = Boolean(matchedBuild) && match.buildId !== null && match.buildId !== undefined && match.method !== 'none';

  const stats = sanitizeStats(mapped?.stats);
  let dpsResult;
  if (!isMatched) {
    // Unmatched builds are "Custom build": no DPS, explicit reason.
    const rawResult = await safeEstimateDps(engine, { stats, match, bundle, buildId: match.buildId });
    dpsResult = {
      dps: null,
      reason: cleanStr(rawResult.reason) || 'No matching build in the data bundle',
      breakdown: null,
      notes: rawResult.notes,
    };
  } else {
    const rawResult = await safeEstimateDps(engine, { stats, match, bundle, buildId: match.buildId });
    const dps = numberOrNull(rawResult.dps);
    dpsResult = {
      dps,
      reason: dps === null ? (cleanStr(rawResult.reason) || 'DPS estimate unavailable') : null,
      breakdown: dps === null ? null : normalizeBreakdown(rawResult.breakdown),
      notes: rawResult.notes,
    };
  }

  const dps = dpsResult.dps;
  const dpsReason = dps === null ? dpsResult.reason : null;
  const breakdown = dps === null ? null : normalizeBreakdown(dpsResult.breakdown);
  const notes = (Array.isArray(dpsResult.notes) ? dpsResult.notes : [])
    .map((n) => cleanStr(n))
    .filter(Boolean)
    .slice(0, 30);

  const martialMain = resolveSingleRef(bundle, dict, 'kongfu', 'martial', match.martialMain, view.kongfuMain);
  const martialSub = resolveSingleRef(bundle, dict, 'kongfu', 'martial', match.martialSub, view.kongfuSub);
  const innerWays = resolveRefList(bundle, dict, {
    dictName: 'xinfa',
    kind: 'inner',
    engineItems: match.innerWays,
    rawIds: innerWayIdsFromRole(view),
  });
  const mysticSkills = resolveRefList(bundle, dict, {
    dictName: 'qishu',
    kind: 'mystic',
    engineItems: match.mysticSkills,
    rawIds: mysticIdsFromRole(view),
  });

  const gear = buildGearDetail(mapped, dict);
  const gearRarities = gear.map((g) => ({ slot: g.slot, star: g.star }));

  const candidates = (match.candidates || [])
    .map((c) => {
      const cid = isPlainObject(c) ? (c.id ?? null) : null;
      if (cid === null) return null;
      return {
        id: cid,
        name: prettyFallbackName(c?.name) || `Unknown build #${cid}`,
        confidence: clamp01(c?.confidence),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.confidence - a.confidence || String(a.id).localeCompare(String(b.id)));

  const defaultLabel = matchedBuild ? matchedBuild.name : CUSTOM_BUILD_LABEL;

  const gearScore = computeGearScore(gear);

  const cardContent = {
    label: defaultLabel,
    dps,
    dpsReason,
    gearScore,
    matchedBuild,
    matchConfidence: match.confidence,
    matchMethod: match.method,
    martialMain,
    martialSub,
    innerWays,
    mysticSkills,
    gearRarities,
  };
  const detailContent = {
    breakdown,
    stats,
    gear,
    candidates,
    notes,
    bundleSha: bundle?.sha ?? null,
  };

  return { buildFp: fp, cardContent, detailContent, dps };
}

// ── Card assembly / ranking ──────────────────────────────────────────────────

// Simple, documented gear-score heuristic (independent of build matching so
// custom builds still get a score): sum over gear pieces of
// 10 * star + 10 * mean(rollQuality * tier over that piece's affixes).
function computeGearScore(gear) {
  let total = 0;
  for (const piece of Array.isArray(gear) ? gear : []) {
    if (!isPlainObject(piece)) continue;
    const star = numberOrNull(piece.star) ?? 0;
    const affixes = (Array.isArray(piece.affixes) ? piece.affixes : []).filter(isPlainObject);
    let affixMean = 0;
    if (affixes.length > 0) {
      let sum = 0;
      for (const affix of affixes) {
        const q = clamp01(affix.rollQuality ?? 0);
        const tier = numberOrNull(affix.tier) ?? 0;
        sum += q * tier;
      }
      affixMean = sum / affixes.length;
    }
    total += star * 10 + affixMean * 10;
  }
  return Math.round(total * 100) / 100;
}

function parseJsonObject(text) {
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function fallbackDpsReason(card, dps) {
  if (dps !== null) return null;
  const r = cleanStr(card.dpsReason);
  if (r) return r;
  return card.matchedBuild ? 'DPS estimate unavailable' : 'No matching build in the data bundle';
}

function assembleCard(row, content, { rank, isCurrent, isNew }) {
  const dps = numberOrNull(row.dps !== null && row.dps !== undefined ? row.dps : content.dps);
  const label = cleanStr(row.label) || cleanStr(content.label) || cleanStr(content.matchedBuild?.name) || CUSTOM_BUILD_LABEL;
  return {
    id: row.id,
    rank,
    label,
    isCurrent,
    pinned: Boolean(row.pinned),
    isNew,
    firstSeen: isoOrNull(row.first_seen),
    lastSeen: isoOrNull(row.last_seen),
    timesSeen: numberOrNull(row.times_seen) ?? 0,
    dps,
    dpsReason: fallbackDpsReason(content, dps),
    gearScore: numberOrNull(content.gearScore) ?? 0,
    matchedBuild: isPlainObject(content.matchedBuild) ? content.matchedBuild : null,
    matchConfidence: clamp01(content.matchConfidence),
    matchMethod: MATCH_METHODS.has(content.matchMethod) ? content.matchMethod : 'none',
    martialMain: isPlainObject(content.martialMain) ? content.martialMain : { id: null, name: 'Unknown', iconUrl: null },
    martialSub: isPlainObject(content.martialSub) ? content.martialSub : { id: null, name: 'Unknown', iconUrl: null },
    innerWays: Array.isArray(content.innerWays) ? content.innerWays : [],
    mysticSkills: Array.isArray(content.mysticSkills) ? content.mysticSkills : [],
    gearRarities: Array.isArray(content.gearRarities) ? content.gearRarities : [],
  };
}

// Assigns DPS rank (desc, nulls last) and returns Map<rowId, rank>.
function computeRanks(entries) {
  const ranked = [...entries].sort((a, b) => {
    const ad = a.card.dps;
    const bd = b.card.dps;
    const aNull = ad === null || ad === undefined;
    const bNull = bd === null || bd === undefined;
    if (aNull && bNull) return 0;
    if (aNull) return 1;
    if (bNull) return -1;
    if (bd !== ad) return bd - ad;
    const af = numberOrNull(a.row.first_seen) ?? 0;
    const bf = numberOrNull(b.row.first_seen) ?? 0;
    if (af !== bf) return af - bf;
    return Number(a.row.id) - Number(b.row.id);
  });
  const ranks = new Map();
  ranked.forEach((entry, idx) => ranks.set(entry.row.id, idx + 1));
  return ranks;
}

function sortEntries(entries, sort) {
  const mode = VALID_SORTS.has(sort) ? sort : 'dps';
  const arr = [...entries];
  if (mode === 'recent') {
    arr.sort((a, b) => {
      const diff = (numberOrNull(b.row.last_seen) ?? 0) - (numberOrNull(a.row.last_seen) ?? 0);
      return diff !== 0 ? diff : a.card.rank - b.card.rank;
    });
  } else if (mode === 'used') {
    arr.sort((a, b) => {
      const byCount = (numberOrNull(b.row.times_seen) ?? 0) - (numberOrNull(a.row.times_seen) ?? 0);
      if (byCount !== 0) return byCount;
      const byRecent = (numberOrNull(b.row.last_seen) ?? 0) - (numberOrNull(a.row.last_seen) ?? 0);
      return byRecent !== 0 ? byRecent : a.card.rank - b.card.rank;
    });
  } else {
    arr.sort((a, b) => a.card.rank - b.card.rank);
  }
  return arr;
}

// ── Service factory ──────────────────────────────────────────────────────────

export function createWwmService(options = {}) {
  const db = options.db || defaultWwmDb;
  const getDict = typeof options.getOfficialDict === 'function' ? options.getOfficialDict : defaultGetOfficialDict;
  const nowFn = typeof options.now === 'function' ? options.now : Date.now;
  let localEngine = options.engine || null;
  const recalcByUser = new Map();

  async function getEngine() {
    if (localEngine) return localEngine;
    return loadEngineModule();
  }

  async function safeDict() {
    try {
      const d = await getDict();
      return isPlainObject(d) ? d : { dicts: {} };
    } catch {
      return { dicts: {} };
    }
  }

  function makeMeta(engine, bundle) {
    return {
      bundleSha: bundle?.sha ?? null,
      bundleFetchedAt: isoOrRaw(bundle?.fetchedAt ?? null),
      buildCount: Array.isArray(bundle?.builds) ? bundle.builds.length : 0,
      engineVersion: engineVersionOf(engine),
    };
  }

  async function readLink(userId) {
    try {
      const row = await db.getLink(userId);
      if (!row) return null;
      const parsed = parseJsonObject(row.link_json);
      const school = isPlainObject(parsed.school)
        ? {
            id: parsed.school.id ?? null,
            name: cleanStr(parsed.school.name) || 'Unknown',
            iconUrl: cleanStr(parsed.school.iconUrl) || null,
          }
        : null;
      return {
        roleId: parsed.roleId ?? (row.role_id !== null && row.role_id !== undefined ? String(row.role_id) : null),
        roleName: parsed.roleName ?? row.role_name ?? null,
        level: numberOrNull(parsed.level),
        school,
        avatarUrl: cleanStr(parsed.avatarUrl) || null,
        playTimeHours: numberOrNull(parsed.playTimeHours),
        daysInJianghu: numberOrNull(parsed.daysInJianghu),
        martialMastery: numberOrNull(parsed.martialMastery),
        eleganceScore: numberOrNull(parsed.eleganceScore),
        lastFetchAt: isoOrRaw(parsed.lastFetchAt ?? row.last_fetch_at),
        lastFetchStatus: parsed.lastFetchStatus ?? row.last_fetch_status ?? null,
      };
    } catch {
      return null;
    }
  }

  function buildLinkObject(roleData, dict, bundle, existingLinkRow, previousLink, nowMs, status) {
    const view = unwrapRoleData(roleData);
    const prev = isPlainObject(previousLink) ? previousLink : {};
    const rawRoleId = view.roleId ?? prev.roleId ?? existingLinkRow?.role_id ?? '';
    const roleId = rawRoleId !== null && rawRoleId !== undefined ? String(rawRoleId) : '';
    const roleName =
      cleanStr(view.roleName ?? view.name) ||
      cleanStr(prev.roleName) ||
      cleanStr(existingLinkRow?.role_name) ||
      (roleId ? `Role ${roleId}` : 'Unknown');

    const schoolId = view.school ?? view.menpai ?? prev.school?.id ?? null;
    const schoolEntry = schoolId !== null && schoolId !== undefined ? lookupEntry(dict, 'base_school', schoolId) : null;
    const schoolName =
      cleanStr(schoolEntry?.name) ||
      bundleName(bundle, 'school', schoolId) ||
      cleanStr(prev.school?.name) ||
      (schoolId !== null && schoolId !== undefined ? `Unknown #${schoolId}` : 'Unknown');
    const schoolIcon = iconFrom(schoolEntry) || cleanStr(prev.school?.iconUrl) || null;

    const avatarId = view.roleAvatar ?? view.avatar ?? null;
    const headEntry = avatarId !== null && avatarId !== undefined ? lookupEntry(dict, 'head', avatarId) : null;
    const avatarUrl =
      iconFrom(headEntry) ||
      (typeof avatarId === 'string' && /^https?:\/\//i.test(avatarId) ? avatarId : null) ||
      cleanStr(prev.avatarUrl) ||
      null;

    const onlineSec = numberOrNull(view.onlineTime);
    const playTimeHours = onlineSec !== null
      ? Math.round((onlineSec / 3600) * 10) / 10
      : numberOrNull(prev.playTimeHours);

    return {
      roleId,
      roleName,
      level: numberOrNull(view.level ?? prev.level),
      school: { id: schoolId, name: schoolName, iconUrl: schoolIcon },
      avatarUrl,
      playTimeHours,
      daysInJianghu: numberOrNull(view.crDay ?? prev.daysInJianghu),
      martialMastery: numberOrNull(view.maxXiuWeiKungFu ?? prev.martialMastery),
      eleganceScore: numberOrNull(view.fashionScore ?? prev.eleganceScore),
      lastFetchAt: new Date(nowMs).toISOString(),
      lastFetchStatus: status || 'ok',
    };
  }

  // Recompute a stale build row from its latest snapshot. Returns updated
  // column values or null when no usable snapshot exists.
  async function recomputeRow(engine, bundle, dict, userId, row) {
    try {
      const snap = await db.getLatestSnapshotForFp(userId, row.build_fp);
      if (!snap || !snap.raw_json) return null;
      const roleData = JSON.parse(snap.raw_json);
      if (!isPlainObject(roleData)) return null;
      const computed = await computeForRole(engine, bundle, dict, roleData, row.matched_build_override ?? null);
      const updates = {
        card_json: JSON.stringify(computed.cardContent),
        detail_json: JSON.stringify(computed.detailContent),
        dps: computed.dps,
        bundle_sha: bundle?.sha ?? null,
        engine_ver: engineVersionOf(engine),
      };
      await db.updateBuild(userId, row.id, updates);
      return updates;
    } catch {
      return null;
    }
  }

  // Loads user rows, lazily recomputing any whose bundle/engine stamps differ
  // from the current bundle/engine, then returns ranked entries.
  async function loadEntries(userId, { engine = undefined, bundle = undefined, dict = null, recompute = true } = {}) {
    const rows = await db.listBuilds(userId);
    const latestSnap = await db.getLatestSnapshot(userId);
    const currentFp = latestSnap?.build_fp ?? null;
    const latestFetchedAt = numberOrNull(latestSnap?.fetched_at);

    let eng = engine;
    let bun = bundle;
    let curDict = dict;
    let recalcHappened = false;
    let previousBundleSha = null;
    if (recompute) {
      if (eng === undefined) {
        try {
          eng = await getEngine();
        } catch {
          eng = null;
        }
      }
      if (eng) {
        if (bun === undefined) bun = await safeGetBundle(eng);
        if (bun) {
          if (curDict === null) curDict = await safeDict();
          const sha = bun?.sha ?? null;
          const ver = engineVersionOf(eng);
          for (const row of rows) {
            if ((row.bundle_sha ?? null) === sha && (row.engine_ver ?? null) === ver) continue;
            const stalePrevSha = row.bundle_sha ?? null;
            const updates = await recomputeRow(eng, bun, curDict, userId, row);
            if (updates) {
              if (!recalcHappened) previousBundleSha = stalePrevSha;
              recalcHappened = true;
              Object.assign(row, updates);
            }
          }
          if (recalcHappened) {
            const at = isoOrNull(nowFn());
            recalcByUser.set(String(userId ?? ''), {
              bundleSha: sha,
              engineVersion: ver,
              previousBundleSha,
              recalculatedAt: at || new Date().toISOString(),
            });
          }
        }
      }
    }

    const entries = rows.map((row) => {
      const content = parseJsonObject(row.card_json);
      const card = assembleCard(row, content, {
        rank: 1,
        isCurrent: currentFp !== null && currentFp !== undefined && row.build_fp === currentFp,
        isNew: latestFetchedAt !== null && (numberOrNull(row.first_seen) ?? 0) >= latestFetchedAt,
      });
      return { row, content, detail: parseJsonObject(row.detail_json), card };
    });
    const ranks = computeRanks(entries);
    for (const entry of entries) entry.card.rank = ranks.get(entry.row.id) ?? 1;
    return entries;
  }

  async function processSnapshot(userId, roleData) {
    const uid = userId === null || userId === undefined ? '' : String(userId);
    if (!uid) throw new Error('userId is required');
    if (!isPlainObject(roleData)) throw new Error('roleInfo must be an object');

    const engine = await getEngine();
    if (!engine || typeof engine !== 'object') throw new Error('WWM engine unavailable');
    const bundle = await safeGetBundle(engine, { allowSync: true });
    if (!bundle) throw new Error('WWM data bundle unavailable');
    const dict = await safeDict();
    const nowMs = nowFn();

    let existingLinkRow = null;
    try {
      existingLinkRow = await db.getLink(uid);
    } catch {
      existingLinkRow = null;
    }
    const previousLink = existingLinkRow ? parseJsonObject(existingLinkRow.link_json) : null;

    const buildFp = computeFingerprint(engine, roleData);
    let existing = null;
    try {
      existing = await db.getBuildByFp(uid, buildFp);
    } catch {
      existing = null;
    }
    const overrideId = existing?.matched_build_override ?? null;
    const computed = await computeForRole(engine, bundle, dict, roleData, overrideId);
    const cardJson = JSON.stringify(computed.cardContent);
    const detailJson = JSON.stringify(computed.detailContent);
    const bundleSha = bundle?.sha ?? null;
    const engineVer = engineVersionOf(engine);

    let buildId;
    const isNewBuild = !existing;
    if (existing) {
      buildId = existing.id;
      await db.updateBuild(uid, buildId, {
        last_seen: nowMs,
        times_seen: (numberOrNull(existing.times_seen) ?? 0) + 1,
        card_json: cardJson,
        detail_json: detailJson,
        dps: computed.dps,
        bundle_sha: bundleSha,
        engine_ver: engineVer,
      });
    } else {
      buildId = await db.insertBuild(uid, {
        build_fp: buildFp,
        first_seen: nowMs,
        last_seen: nowMs,
        times_seen: 1,
        label: null,
        pinned: 0,
        matched_build_override: null,
        card_json: cardJson,
        detail_json: detailJson,
        dps: computed.dps,
        bundle_sha: bundleSha,
        engine_ver: engineVer,
      });
    }

    try {
      await db.insertSnapshot(uid, { fetchedAt: nowMs, buildFp, rawJson: JSON.stringify(roleData) });
    } catch {
      // Snapshots power lazy recompute only; do not fail the snapshot request.
    }
    try {
      await db.pruneSnapshots(uid, { cutoff: nowMs - SNAPSHOT_MAX_AGE_MS, keep: SNAPSHOT_KEEP_NEWEST });
    } catch {
      // Pruning is best-effort.
    }

    const linkObj = buildLinkObject(roleData, dict, bundle, existingLinkRow, previousLink, nowMs, 'ok');
    try {
      await db.saveLink(uid, {
        roleId: linkObj.roleId,
        roleName: linkObj.roleName,
        linkJson: JSON.stringify(linkObj),
        linkedAt: existingLinkRow?.linked_at ?? nowMs,
        lastFetchAt: nowMs,
        lastFetchStatus: 'ok',
      });
    } catch {
      // Link update is best-effort; build persistence already succeeded.
    }

    // Assemble the response card with rank/isCurrent/isNew fresh.
    const entries = await loadEntries(uid, { engine, bundle, dict, recompute: true });
    let found = entries.find((e) => e.row.id === buildId);
    if (!found) {
      const row = await db.getBuild(uid, buildId);
      if (row) {
        const content = parseJsonObject(row.card_json);
        const card = assembleCard(row, content, { rank: 1, isCurrent: true, isNew: isNewBuild });
        found = { row, content, detail: parseJsonObject(row.detail_json), card };
      }
    }
    if (!found) throw new Error('Failed to load saved build');
    return { build: found.card, isNewBuild, rank: found.card.rank };
  }

  async function listBuilds(userId, sort = 'dps') {
    const uid = userId === null || userId === undefined ? '' : String(userId);
    let engine = null;
    try {
      engine = await getEngine();
    } catch {
      engine = null;
    }
    let bundle = null;
    if (engine) bundle = await safeGetBundle(engine);
    const dict = await safeDict();
    const entries = await loadEntries(uid, { engine, bundle, dict, recompute: true });
    const ordered = sortEntries(entries, sort);
    const link = await readLink(uid);
    const meta = makeMeta(engine, bundle);
    const lastRecalc = recalcByUser.get(uid);
    const recalcCurrent =
      lastRecalc &&
      lastRecalc.bundleSha === (bundle?.sha ?? null) &&
      lastRecalc.engineVersion === engineVersionOf(engine)
        ? lastRecalc
        : null;
    return {
      link,
      meta: {
        ...meta,
        previousBundleSha: recalcCurrent?.previousBundleSha ?? null,
        recalculatedAt: recalcCurrent?.recalculatedAt ?? null,
      },
      builds: ordered.map((e) => e.card),
    };
  }

  async function getBuild(userId, id) {
    const uid = userId === null || userId === undefined ? '' : String(userId);
    const numericId = Number(id);
    if (!Number.isInteger(numericId)) return null;
    let row = await db.getBuild(uid, numericId);
    if (!row) return null;

    let engine = null;
    try {
      engine = await getEngine();
    } catch {
      engine = null;
    }
    let bundle = null;
    if (engine) bundle = await safeGetBundle(engine);
    if (engine && bundle) {
      const sha = bundle?.sha ?? null;
      const ver = engineVersionOf(engine);
      if ((row.bundle_sha ?? null) !== sha || (row.engine_ver ?? null) !== ver) {
        const dict = await safeDict();
        const updates = await recomputeRow(engine, bundle, dict, uid, row);
        if (updates) Object.assign(row, updates);
      }
    }

    const entries = await loadEntries(uid, { engine, bundle, dict: null, recompute: false });
    const entry = entries.find((e) => e.row.id === row.id);
    if (!entry) return null;
    const detailContent = entry.detail;
    const stats = isPlainObject(detailContent.stats) ? detailContent.stats : {};
    return {
      ...entry.card,
      breakdown: isPlainObject(detailContent.breakdown) ? detailContent.breakdown : null,
      stats,
      gear: Array.isArray(detailContent.gear) ? detailContent.gear : [],
      candidates: Array.isArray(detailContent.candidates) ? detailContent.candidates : [],
      notes: Array.isArray(detailContent.notes) ? detailContent.notes : [],
      bundleSha: detailContent.bundleSha ?? row.bundle_sha ?? null,
    };
  }

  function toCard(detail) {
    if (!detail) return null;
    return {
      id: detail.id,
      rank: detail.rank,
      label: detail.label,
      isCurrent: detail.isCurrent,
      pinned: detail.pinned,
      isNew: detail.isNew,
      firstSeen: detail.firstSeen,
      lastSeen: detail.lastSeen,
      timesSeen: detail.timesSeen,
      dps: detail.dps,
      dpsReason: detail.dpsReason,
      gearScore: numberOrNull(detail.gearScore) ?? 0,
      matchedBuild: detail.matchedBuild,
      matchConfidence: detail.matchConfidence,
      matchMethod: detail.matchMethod,
      martialMain: detail.martialMain,
      martialSub: detail.martialSub,
      innerWays: detail.innerWays,
      mysticSkills: detail.mysticSkills,
      gearRarities: detail.gearRarities,
    };
  }

  async function updateBuild(userId, id, patch = {}) {
    const uid = userId === null || userId === undefined ? '' : String(userId);
    const numericId = Number(id);
    if (!Number.isInteger(numericId)) return null;
    const row = await db.getBuild(uid, numericId);
    if (!row) return null;
    const p = isPlainObject(patch) ? patch : {};

    const updates = {};
    if (Object.prototype.hasOwnProperty.call(p, 'label')) {
      if (p.label === null || p.label === undefined) {
        updates.label = null;
      } else {
        const trimmed = cleanStr(p.label).slice(0, MAX_LABEL_LENGTH);
        updates.label = trimmed || null;
      }
    }
    if (Object.prototype.hasOwnProperty.call(p, 'pinned')) {
      updates.pinned = p.pinned ? 1 : 0;
    }
    let overrideChanged = false;
    let nextOverride = row.matched_build_override ?? null;
    if (Object.prototype.hasOwnProperty.call(p, 'matchedBuildId')) {
      const raw = p.matchedBuildId;
      const next = raw === null || raw === undefined || String(raw).trim() === '' ? null : String(raw).trim().slice(0, 128);
      overrideChanged = (next ?? null) !== (row.matched_build_override ?? null);
      nextOverride = next;
      updates.matched_build_override = next;
    }
    if (Object.keys(updates).length) {
      await db.updateBuild(uid, numericId, updates);
    }

    if (overrideChanged) {
      let recomputed = false;
      try {
        const engine = await getEngine();
        const bundle = await safeGetBundle(engine);
        const dict = await safeDict();
        if (bundle) {
          const updatedRow = { ...row, matched_build_override: nextOverride };
          const res = await recomputeRow(engine, bundle, dict, uid, updatedRow);
          recomputed = Boolean(res);
        }
      } catch {
        recomputed = false;
      }
      if (!recomputed) {
        // Force a lazy retry on the next read.
        try {
          await db.updateBuild(uid, numericId, { bundle_sha: null, engine_ver: null });
        } catch {
          // ignore
        }
      }
    }

    const detail = await getBuild(uid, numericId);
    return toCard(detail);
  }

  async function deleteBuild(userId, id) {
    const uid = userId === null || userId === undefined ? '' : String(userId);
    const numericId = Number(id);
    if (!Number.isInteger(numericId)) return false;
    const changes = await db.deleteBuild(uid, numericId);
    return Number(changes) > 0;
  }

  async function deleteLink(userId) {
    const uid = userId === null || userId === undefined ? '' : String(userId);
    await db.deleteLink(uid);
    await db.deleteSnapshotsForUser(uid);
    await db.deleteBuildsForUser(uid);
    return true;
  }

  async function getMeta() {
    let engine = null;
    try {
      engine = await getEngine();
    } catch {
      engine = null;
    }
    let bundle = null;
    if (engine) bundle = await safeGetBundle(engine);
    return makeMeta(engine, bundle);
  }

  function setServiceEngine(engine) {
    localEngine = engine || null;
  }

  return {
    processSnapshot,
    listBuilds,
    getBuild,
    updateBuild,
    deleteBuild,
    deleteLink,
    getMeta,
    setEngine: setServiceEngine,
  };
}

// ── Default service instance + named exports ─────────────────────────────────

const defaultService = createWwmService();

export const processSnapshot = (...args) => defaultService.processSnapshot(...args);
export const listBuilds = (...args) => defaultService.listBuilds(...args);
export const getBuild = (...args) => defaultService.getBuild(...args);
export const updateBuild = (...args) => defaultService.updateBuild(...args);
export const deleteBuild = (...args) => defaultService.deleteBuild(...args);
export const deleteLink = (...args) => defaultService.deleteLink(...args);
export const getMeta = (...args) => defaultService.getMeta(...args);

export default defaultService;
