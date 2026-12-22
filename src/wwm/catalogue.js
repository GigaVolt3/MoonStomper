import { wwmDb as defaultWwmDb } from './wwmDb.js';
import { getOfficialDict as defaultGetOfficialDict } from './officialDict.js';
import { SECTS_LIST, WEAPONS_LIST, INNER_WAYS_DB } from '../utils/innerWays.js';
import {
  cleanName, stripTier, nameKey, isEmptyName, isPlaceholderName, WWM_ALIASES, WWM_CATALOGUE_TYPES,
} from '../utils/wwmNames.js';

// WWM name catalogue. One merged index per type (sect, martial_art, inner_way,
// mystic_skill) built from, in rising priority:
//   1. the bot's static lists (src/utils/innerWays.js),
//   2. names/ids learned from profile scans (wwm_catalogue table),
//   3. the official website dictionary (officialDict.js), which always wins.
// Known alternative spellings (WWM_ALIASES) point at the official entry.
// Scans add names the project does not know yet, so the option lists grow as
// users scan their profiles. Scans never touch a user's saved profile.

const OFFICIAL_TABLES = { sect: 'base_school', martial_art: 'kongfu', inner_way: 'xinfa', mystic_skill: 'qishu' };
const SOURCE_RANK = { static: 1, scan: 2, official: 3 };

function idStr(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'object') return null;
  const s = String(v).trim();
  return s && s !== '0' ? s : null;
}

function officialIcon(row) {
  return cleanName(row?.icon_url || row?.pic_url || row?.menpai_pic_url || row?.long_icon_url) || null;
}

function parseAliases(text) {
  if (!text) return [];
  try { const a = JSON.parse(text); return Array.isArray(a) ? a.map(cleanName).filter(Boolean) : []; } catch { return []; }
}

// Builds the merged index. Pure: no I/O, so tests and the sync fallback use it.
export function buildCatalogueIndex({ dict = null, rows = [] } = {}) {
  const types = {};
  for (const t of WWM_CATALOGUE_TYPES) types[t] = { byKey: new Map(), byId: new Map() };

  function put(type, { name, officialId = null, iconUrl = null, source, aliases = [], seenCount = 0 }) {
    const display = stripTier(name);
    const key = nameKey(display);
    if (!key || isEmptyName(display) || isPlaceholderName(display)) return null;
    const bucket = types[type];
    const id = idStr(officialId);
    let entry = (id && bucket.byId.get(id)) || bucket.byKey.get(key) || null;
    if (!entry) {
      entry = { type, name: display, officialId: id, iconUrl: iconUrl || null, source, aliases: new Set(), seenCount: 0, trusted: false };
    } else {
      if (entry.name !== display) {
        if (SOURCE_RANK[source] > SOURCE_RANK[entry.source]) {
          // Higher-priority spelling wins; the old one stays reachable as an alias.
          entry.aliases.add(entry.name);
          entry.name = display;
        } else {
          entry.aliases.add(display);
        }
      }
      if (SOURCE_RANK[source] > SOURCE_RANK[entry.source]) entry.source = source;
      if (id && !entry.officialId) entry.officialId = id;
      if (iconUrl && (!entry.iconUrl || source === 'official')) entry.iconUrl = iconUrl;
    }
    // Trusted = known from the official dictionary or the bot's own lists.
    if (source !== 'scan') entry.trusted = true;
    entry.seenCount += seenCount;
    for (const a of aliases) if (a && a !== entry.name) entry.aliases.add(a);
    bucket.byKey.set(key, entry);
    for (const a of entry.aliases) { const k = nameKey(a); if (k) bucket.byKey.set(k, entry); }
    if (entry.officialId) bucket.byId.set(entry.officialId, entry);
    return entry;
  }

  for (const name of SECTS_LIST) put('sect', { name, source: 'static' });
  for (const name of WEAPONS_LIST) put('martial_art', { name, source: 'static' });
  for (const name of Object.keys(INNER_WAYS_DB)) put('inner_way', { name, source: 'static' });

  for (const row of Array.isArray(rows) ? rows : []) {
    if (!types[row?.type]) continue;
    put(row.type, {
      name: row.name, officialId: row.official_id, iconUrl: row.icon_url || null,
      source: 'scan', aliases: parseAliases(row.aliases_json), seenCount: Number(row.seen_count) || 0,
    });
  }

  const dicts = dict?.dicts || {};
  for (const [type, table] of Object.entries(OFFICIAL_TABLES)) {
    const rowsOfTable = dicts[table] && typeof dicts[table] === 'object' ? Object.values(dicts[table]) : [];
    for (const row of rowsOfTable) {
      if (!row || typeof row !== 'object') continue;
      // kongfu rows with is_post 0 are unequipped placeholders.
      if (type === 'martial_art' && Number(row.is_post) === 0) continue;
      const name = cleanName(row.name);
      if (!name) continue;
      put(type, { name, officialId: row.id, iconUrl: officialIcon(row), source: 'official' });
    }
  }

  for (const [type, map] of Object.entries(WWM_ALIASES)) {
    const bucket = types[type];
    if (!bucket) continue;
    for (const [alias, target] of Object.entries(map)) {
      const entry = bucket.byKey.get(nameKey(target));
      if (!entry) continue;
      const aliasKey = nameKey(alias);
      const stale = bucket.byKey.get(aliasKey);
      if (stale && stale !== entry) {
        for (const a of [stale.name, ...stale.aliases]) entry.aliases.add(a);
        for (const [k, v] of bucket.byKey) if (v === stale) bucket.byKey.set(k, entry);
      }
      entry.aliases.add(alias);
      bucket.byKey.set(aliasKey, entry);
    }
  }

  return { types, version: dict?.version ?? null };
}

// Scan-learned names stay private until this many different accounts
// reported the same id+name (official/static entries are trusted at once).
export const CATALOGUE_SCAN_TRUST_THRESHOLD = 3;

function entryOut(e) {
  return {
    type: e.type, name: e.name, officialId: e.officialId, iconUrl: e.iconUrl,
    source: e.source, trusted: Boolean(e.trusted), seenCount: e.seenCount || 0,
    aliases: [...e.aliases].filter((a) => a !== e.name).sort(),
  };
}

function isPubliclyVisible(e) {
  return e.source !== 'scan' || (e.seenCount || 0) >= CATALOGUE_SCAN_TRUST_THRESHOLD;
}

export function resolveInIndex(index, type, value) {
  const bucket = index?.types?.[type];
  if (!bucket) return null;
  const id = typeof value === 'number' || /^\d+$/.test(String(value ?? '').trim()) ? idStr(value) : null;
  const hit = (id && bucket.byId.get(id)) || bucket.byKey.get(nameKey(value)) || null;
  return hit ? entryOut(hit) : null;
}

export function listInIndex(index, type) {
  const bucket = index?.types?.[type];
  if (!bucket) return [];
  return [...new Set(bucket.byKey.values())]
    .filter(isPubliclyVisible)
    .map(entryOut).sort((a, b) => a.name.localeCompare(b.name));
}

// Official spelling for a user's pick when the official dictionary or the
// bot's static list knows it. Anything else (including names only learned
// from scans) is returned exactly as given, so a scan never respells a
// user's saved choice and unknown names stay as typed.
export function canonicalFrom(index, type, value) {
  const original = cleanName(value);
  if (!original || isEmptyName(original)) return original;
  const hit = resolveInIndex(index, type, original);
  return hit && hit.trusted ? hit.name : original;
}

export function createWwmCatalogue(options = {}) {
  const db = options.db || defaultWwmDb;
  const getDict = typeof options.getOfficialDict === 'function' ? options.getOfficialDict : defaultGetOfficialDict;
  const nowFn = typeof options.now === 'function' ? options.now : Date.now;
  const listeners = new Set();
  // Other instances (or the bot process) add scan rows too; rebuild now and then.
  const maxAgeMs = options.maxAgeMs ?? 10 * 60 * 1000;
  let index = null;
  let builtAt = 0;
  let building = null;
  let dirty = true;

  async function getIndex() {
    if (index && !dirty && nowFn() - builtAt > maxAgeMs) dirty = true;
    if (index && !dirty) {
      // Rebuild when the official dictionary refreshed to a new version.
      let dict = null; try { dict = await getDict(); } catch { dict = null; }
      if (!dict || (dict.version ?? null) === index.version) return index;
      dirty = true;
    }
    if (!building) {
      building = (async () => {
        let dict = null; let rows = [];
        try { dict = await getDict(); } catch { dict = null; }
        try { rows = await db.listCatalogue(); } catch { rows = []; }
        index = buildCatalogueIndex({ dict, rows });
        builtAt = nowFn();
        dirty = false;
        return index;
      })().finally(() => { building = null; });
    }
    return building;
  }

  function invalidate() { dirty = true; }
  function notify(change) { for (const fn of listeners) { try { fn(change); } catch { /* listener errors are ignored */ } } }

  async function resolve(type, value) { return resolveInIndex(await getIndex(), type, value); }
  async function list(type) { return listInIndex(await getIndex(), type); }
  async function listNames(type) { return (await list(type)).map((e) => e.name); }
  async function canonicalName(type, value) { return canonicalFrom(await getIndex(), type, value); }

  // Learn names/ids from one scan. `data` is the unwrapped official roleInfo,
  // `result` the validated DPS-site result. Martial arts pair with
  // kongfuMain/kongfuSub by position; inner ways pair with passiveSlots by
  // position when both lists have the same length.
  async function recordScan(data, result, reporterId = null) {
    const reporter = reporterId && typeof reporterId === 'object'
      ? (reporterId.userId || reporterId.reporterId || null)
      : reporterId;
    const idx = await getIndex();
    const seen = [];
    const martialIds = [data?.kongfuMain, data?.kongfuSub];
    const martialNames = Array.isArray(result?.martialArts) ? result.martialArts : [];
    martialNames.forEach((name, i) => seen.push({ type: 'martial_art', name, id: i < 2 ? martialIds[i] : null }));
    const innerNames = Array.isArray(result?.innerWays) ? result.innerWays.map((w) => w?.name) : [];
    const slots = Array.isArray(data?.passiveSlots) ? data.passiveSlots : [];
    const pairInner = slots.length === innerNames.length;
    innerNames.forEach((name, i) => seen.push({ type: 'inner_way', name, id: pairInner ? slots[i] : null }));

    const added = [];
    const nowMs = nowFn();
    for (const s of seen) {
      const name = stripTier(s.name);
      if (!name || isEmptyName(name) || isPlaceholderName(name)) continue;
      const id = idStr(s.id);
      const bucket = idx.types[s.type];
      const byId = id ? bucket.byId.get(id) : null;
      const byName = bucket.byKey.get(nameKey(name));
      // The official dictionary already names this id/name: nothing to learn.
      if ((byId && byId.source === 'official') || (byName && byName.source === 'official' && (!id || byName.officialId === id))) continue;
      // Only keep an id when no other entry claims it.
      const safeId = id && (!byId || byId === byName) ? id : null;
      const isNew = !byName || (safeId && !byName.officialId);
      try {
        await db.upsertCatalogue({ type: s.type, nameKey: nameKey(name), name: byName ? byName.name : name, officialId: safeId, source: 'scan', seenAt: nowMs, reporterId: reporter });
        if (isNew) added.push({ type: s.type, name: byName ? byName.name : name, officialId: safeId });
      } catch { /* best-effort: never fail a scan on catalogue writes */ }
    }
    if (added.length) {
      invalidate();
      notify({ added });
    }
    return { added };
  }

  function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  function peekIndex() { return index; }

  return { getIndex, peekIndex, invalidate, resolve, list, listNames, canonicalName, recordScan, onChange };
}

export const wwmCatalogue = createWwmCatalogue();

// Synchronous lookups for render paths (nameplate text, loadout checks). Uses
// the last built index; before the first build it falls back to static lists
// plus aliases, which is still alias- and case-insensitive.
let staticIndex = null;
let warming = false;
function syncIndex() {
  const live = wwmCatalogue.peekIndex();
  if (live) return live;
  if (!warming) {
    // Build the full index in the background for the next sync caller.
    warming = true;
    wwmCatalogue.getIndex().catch(() => {}).finally(() => { warming = false; });
  }
  if (!staticIndex) staticIndex = buildCatalogueIndex({});
  return staticIndex;
}
export function listWwmNamesSync(type) { return listInIndex(syncIndex(), type).map((e) => e.name); }
export function resolveWwmNameSync(type, value) { return resolveInIndex(syncIndex(), type, value); }
export function canonicalWwmNameSync(type, value) { return canonicalFrom(syncIndex(), type, value); }

export default wwmCatalogue;
