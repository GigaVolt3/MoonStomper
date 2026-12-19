import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wwmDb as defaultWwmDb } from './wwmDb.js';
import { buildFingerprint } from './fingerprint.js';
import { getOfficialDict as defaultGetOfficialDict, lookupEntry } from './officialDict.js';

// Store-only WWM service. DPS is computed by the public where-builds-meet
// site, driven by the Flutter app in a headless webview; the app POSTs
// roleInfo + site result here. This service only validates, fingerprints,
// dedupes, stores and ranks. WWM access tokens are never accepted/logged.

export const REPO_URL = 'https://github.com/greydust/where-builds-meet';
export const SNAPSHOT_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
export const SNAPSHOT_KEEP_NEWEST = 50;
export const MAX_LABEL_LENGTH = 120;
export const CUSTOM_BUILD_LABEL = 'Custom build';

const MAX_STR = 200;
const MAX_ARR = { martialArts: 20, innerWays: 20, notices: 50, stats: 100, breakdown: 100 };
const VALID_SORTS = new Set(['dps', 'recent', 'used']);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RECIPE_FILE = path.join(__dirname, 'siteRecipe.json');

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
  };
}

export function unwrapRoleInfo(roleInfo) {
  if (!isObj(roleInfo)) bad('roleInfo must be an object');
  let data = roleInfo;
  if (isObj(roleInfo.data) && (roleInfo.data.wearEquipsDetailed || roleInfo.data.wearEquips || roleInfo.data.kongfuMain !== undefined)) data = roleInfo.data;
  if (!isObj(data.wearEquipsDetailed)) bad('roleInfo must contain wearEquipsDetailed');
  // Never persist credentials if a caller sends them by mistake.
  const copy = { ...data };
  delete copy.access_token; delete copy.accessToken; delete copy.token;
  return copy;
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

export function createRecipeLoader(options = {}) {
  const recipeUrl = options.recipeUrl ?? process.env.WWM_SITE_RECIPE_URL ?? null;
  const fetchFn = options.fetchFn || globalThis.fetch;
  const cacheMs = options.cacheMs ?? loadFileRecipe().timeouts?.recipeCacheMs ?? 300000;
  const timeoutMs = options.timeoutMs ?? loadFileRecipe().timeouts?.remoteFetchMs ?? 5000;
  const nowFn = options.now || Date.now;
  let cached = null; let cachedAt = 0; let inflight = null;
  return async function getSiteRecipe() {
    const fileRecipe = loadFileRecipe();
    if (!recipeUrl || typeof fetchFn !== 'function') return fileRecipe;
    if (cached && nowFn() - cachedAt < cacheMs) return cached;
    if (!inflight) {
      inflight = (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const res = await fetchFn(recipeUrl, { signal: ctrl.signal });
          if (!res || res.ok === false) throw new Error('recipe fetch failed');
          const parsed = typeof res.json === 'function' ? await res.json() : JSON.parse(await res.text());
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
      return {
        slot: Number.isFinite(Number(slot)) ? Number(slot) : slot, slotName: `Slot ${slot}`, itemId, star,
        iconUrl: cleanStr(eq?.icon_url || eq?.long_icon_url || eq?.iconUrl) || null,
        durability: numOrNull(det.exVo?.durability), baseAttrs: [], affixes: [],
      };
    });
  }

  function cardContentFor(result, data, dict) {
    const gear = gearFromRole(data, dict);
    const gearScore = Math.round(gear.reduce((s, g) => s + (g.star ?? 0) * 10, 0) * 100) / 100;
    const martialMain = result.martialArts[0] ? ref(result.martialArts[0]) : ref('Unknown');
    const martialSub = result.martialArts[1] ? ref(result.martialArts[1]) : ref('Unknown');
    return {
      label: result.buildName, name: result.buildName, dps: result.dps, gearScore,
      graduationRate: result.graduationRate, buildName: result.buildName, rotationName: result.rotationName, path: result.path,
      matchedBuild: { name: result.buildName, path: result.path, rotation: result.rotationName },
      martialMain, martialSub, martialArts: result.martialArts,
      innerWays: result.innerWays.map((w) => ({ id: null, name: w.name, tier: w.tier, iconUrl: null })),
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
      martialArts: Array.isArray(result.martialArts) ? result.martialArts : (Array.isArray(content.martialArts) ? content.martialArts : []),
      innerWays: hasResult && Array.isArray(result.innerWays)
        ? result.innerWays.map((w) => ({ id: null, name: w.name, tier: w.tier ?? null, iconUrl: null }))
        : (Array.isArray(content.innerWays) ? content.innerWays : []),
      notices: Array.isArray(result.notices) ? result.notices : [],
      stats: Array.isArray(result.stats) ? result.stats : [],
      breakdown: Array.isArray(result.breakdown) ? result.breakdown : [],
      siteVersion: result.siteVersion ?? null, recipeVersion: result.recipeVersion ?? null,
      calculatedAt: row.calculated_at || result.calculatedAt || null,
      matchedBuild: { name: buildName || label, path: pth, rotation: rotationName },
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
    const card = cardContentFor(valid, data, dict);
    const gear = gearFromRole(data, dict);
    const detail = detailContentFor(valid, gear);
    const cols = {
      dps: valid.dps, graduation_rate: valid.graduationRate, build_name: valid.buildName,
      rotation_name: valid.rotationName, path: valid.path, result_json: JSON.stringify(valid), calculated_at: valid.calculatedAt,
      card_json: JSON.stringify(card), detail_json: JSON.stringify(detail), bundle_sha: null, engine_ver: null,
    };
    let buildId; const isNewBuild = !existing;
    if (existing) {
      buildId = existing.id;
      await db.updateBuild(uid, buildId, { ...cols, last_seen: nowMs, times_seen: (numOrNull(existing.times_seen) ?? 0) + 1 });
    } else {
      buildId = await db.insertBuild(uid, { build_fp: buildFp, first_seen: nowMs, last_seen: nowMs, times_seen: 1, label: null, pinned: 0, matched_build_override: null, ...cols });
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

  async function listBuilds(userId, sort = 'dps') {
    const uid = userId == null ? '' : String(userId);
    const entries = await loadEntries(uid);
    const mode = VALID_SORTS.has(sort) ? sort : 'dps';
    const ordered = [...entries];
    if (mode === 'recent') ordered.sort((a, b) => ((numOrNull(b.row.last_seen) ?? 0) - (numOrNull(a.row.last_seen) ?? 0)) || a.card.rank - b.card.rank);
    else if (mode === 'used') ordered.sort((a, b) => ((numOrNull(b.row.times_seen) ?? 0) - (numOrNull(a.row.times_seen) ?? 0)) || ((numOrNull(b.row.last_seen) ?? 0) - (numOrNull(a.row.last_seen) ?? 0)) || a.card.rank - b.card.rank);
    else ordered.sort((a, b) => a.card.rank - b.card.rank);
    return { link: await readLink(uid), meta: await getMeta(), builds: ordered.map((e) => e.card) };
  }

  async function getBuild(userId, id) {
    const uid = userId == null ? '' : String(userId);
    const nid = Number(id); if (!Number.isInteger(nid)) return null;
    const entries = await loadEntries(uid);
    const entry = entries.find((e) => e.row.id === nid);
    if (!entry) return null;
    const d = entry.detail; const result = parseJsonObj(entry.row.result_json);
    return {
      ...entry.card, result: Object.keys(result).length ? result : null,
      breakdown: Array.isArray(result.breakdown) ? result.breakdown : (Array.isArray(d.breakdown) ? d.breakdown : []),
      stats: Array.isArray(result.stats) ? result.stats : (Array.isArray(d.stats) ? d.stats : []),
      martialArts: entry.card.martialArts, notices: entry.card.notices,
      gear: Array.isArray(d.gear) ? d.gear : [], notes: Array.isArray(result.notices) ? result.notices : (Array.isArray(d.notes) ? d.notes : []),
    };
  }

  async function updateBuild(userId, id, patch = {}) {
    const uid = userId == null ? '' : String(userId);
    const nid = Number(id); if (!Number.isInteger(nid)) return null;
    const row = await db.getBuild(uid, nid); if (!row) return null;
    const p = isObj(patch) ? patch : {}; const updates = {};
    if (Object.prototype.hasOwnProperty.call(p, 'label')) updates.label = p.label == null ? null : (cleanStr(p.label).slice(0, MAX_LABEL_LENGTH) || null);
    if (Object.prototype.hasOwnProperty.call(p, 'pinned')) updates.pinned = p.pinned ? 1 : 0;
    // matchedBuildId accepted for API compat; matching is now done by the site.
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
  return { processSnapshot, listBuilds, getBuild, updateBuild, deleteBuild, deleteLink, getMeta, getSiteRecipe: getRecipe };
}

const defaultService = createWwmService();
export const processSnapshot = (...a) => defaultService.processSnapshot(...a);
export const listBuilds = (...a) => defaultService.listBuilds(...a);
export const getBuild = (...a) => defaultService.getBuild(...a);
export const updateBuild = (...a) => defaultService.updateBuild(...a);
export const deleteBuild = (...a) => defaultService.deleteBuild(...a);
export const deleteLink = (...a) => defaultService.deleteLink(...a);
export const getMeta = (...a) => defaultService.getMeta(...a);
export default defaultService;
