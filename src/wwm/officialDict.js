import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Official Where Winds Meet static dictionaries (equip, head, base_school,
// kongfu, xinfa, qishu). Fetched from the official site, decoded with the
// site's own obfuscation scheme (reverse -> 100-char chunks drop last char ->
// base64 -> UTF-8 JSON), cached in memory and in a JSON file for 24 hours.
// Every function here is best-effort and never throws.

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const OFFICIAL_DICT_CACHE_FILE = path.join(__dirname, '..', 'database', 'wwm_official_dict.json');
export const OFFICIAL_DICT_TTL_MS = 24 * 60 * 60 * 1000;
export const OFFICIAL_DICT_NAMES = ['equip', 'head', 'base_school', 'kongfu', 'xinfa', 'qishu'];

const DATA_ORIGIN = 'https://www.wherewindsmeetgame.com';
const PAGE_URL = `${DATA_ORIGIN}/m/2025h5sjgj/en/`;
// Last known-good data version; only used when the version cannot be read
// from the site's own JS bundle (the folder name changes on redeploy).
const FALLBACK_DATA_VERSION = '20251203102905';
const FAILURE_COOLDOWN_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15000;

let memoryCache = null;
let refreshing = null;
let lastAttemptAt = 0;
let lastAttemptFailed = false;
let lastError = null;

export const MAX_OFFICIAL_DICT_CHARS = 10 * 1024 * 1024;

export function decodeWwmDictionary(text) {
  const input = String(text ?? '');
  if (input.length > MAX_OFFICIAL_DICT_CHARS) throw new Error('official dictionary response too large');
  const reversed = input.trim().split('').reverse().join('');
  let b64 = '';
  for (let i = 0; i < reversed.length; i += 100) {
    const chunk = reversed.substring(i, i + 100);
    b64 += chunk.substring(0, Math.max(0, chunk.length - 1));
  }
  const json = Buffer.from(b64, 'base64').toString('utf8');
  return JSON.parse(json);
}

function emptyDictData() {
  return { version: null, baseUrl: null, fetchedAt: 0, dicts: {} };
}

function normalizeCache(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const dicts = {};
  const src = raw.dicts && typeof raw.dicts === 'object' ? raw.dicts : {};
  for (const name of OFFICIAL_DICT_NAMES) {
    const d = src[name];
    if (d && typeof d === 'object' && !Array.isArray(d)) dicts[name] = d;
  }
  if (!Object.keys(dicts).length) return null;
  return {
    version: typeof raw.version === 'string' ? raw.version : raw.version != null ? String(raw.version) : null,
    baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : null,
    fetchedAt: Number.isFinite(Number(raw.fetchedAt)) ? Number(raw.fetchedAt) : 0,
    dicts,
  };
}

function isFresh(data, now) {
  if (!data || typeof data !== 'object') return false;
  if (!data.fetchedAt || !Number.isFinite(Number(data.fetchedAt))) return false;
  if (!data.dicts || !Object.keys(data.dicts).length) return false;
  return now - Number(data.fetchedAt) < OFFICIAL_DICT_TTL_MS;
}

function readFileCache(cacheFile) {
  try {
    if (!cacheFile || !fs.existsSync(cacheFile)) return null;
    const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    return normalizeCache(parsed);
  } catch {
    return null;
  }
}

function writeFileCache(cacheFile, data) {
  try {
    if (!cacheFile) return;
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    const tmp = `${cacheFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, cacheFile);
  } catch {
    // File cache is best-effort.
  }
}

async function fetchText(fetchImpl, url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  timer.unref?.();
  try {
    const res = await fetchImpl(url, {
      headers: { accept: '*/*', 'user-agent': 'MoonStomper-WWM/1.0' },
      signal: controller.signal,
    });
    if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? 'error'} for ${url}`);
    const declared = Number(res.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > MAX_OFFICIAL_DICT_CHARS) {
      throw new Error(`response too large for ${url}`);
    }
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let text = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        if (text.length > MAX_OFFICIAL_DICT_CHARS) {
          try { await reader.cancel(); } catch {}
          throw new Error(`response too large for ${url}`);
        }
      }
      text += dec.decode();
      return text;
    }
    const text = await res.text();
    if (text.length > MAX_OFFICIAL_DICT_CHARS) throw new Error(`response too large for ${url}`);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeScriptUrl(src) {
  if (!src) return null;
  if (src.startsWith('//')) return `https:${src}`;
  if (src.startsWith('/')) return `${DATA_ORIGIN}${src}`;
  if (/^https?:\/\//i.test(src)) return src;
  return null;
}

// Reads the current /pc/qt/<version> folder from the site's own JS bundle.
async function discoverDataVersion(fetchImpl) {
  try {
    const html = await fetchText(fetchImpl, PAGE_URL);
    const scripts = [...String(html).matchAll(/<script[^>]+src=["']([^"']+)["']/gi)]
      .map((m) => normalizeScriptUrl(m[1]))
      .filter((u) => u && /wherewindsmeetgame\.com/i.test(u) && /\.js(\?|$)/i.test(u));
    const unique = [...new Set(scripts)].slice(0, 6);
    if (!unique.length) return null;
    const results = await Promise.allSettled(unique.map((u) => fetchText(fetchImpl, u)));
    const counts = new Map();
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      const matches = String(r.value).match(/\/pc\/qt\/(\d{8,})/g) || [];
      for (const m of matches) {
        const v = m.split('/').pop();
        counts.set(v, (counts.get(v) || 0) + 1);
      }
    }
    let best = null;
    let bestCount = 0;
    for (const [version, count] of counts) {
      if (count > bestCount || (count === bestCount && best && String(version) > String(best))) {
        best = version;
        bestCount = count;
      }
    }
    return best;
  } catch {
    return null;
  }
}

async function downloadAll(version, fetchImpl, previousDicts, now) {
  const baseUrl = `${DATA_ORIGIN}/pc/qt/${version}`;
  const results = await Promise.allSettled(
    OFFICIAL_DICT_NAMES.map(async (name) => {
      const text = await fetchText(fetchImpl, `${baseUrl}/data/${name}/${name}.txt`);
      const parsed = decodeWwmDictionary(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`invalid dictionary ${name}`);
      }
      return [name, parsed];
    })
  );
  const dicts = {};
  let okCount = 0;
  for (let i = 0; i < OFFICIAL_DICT_NAMES.length; i += 1) {
    const name = OFFICIAL_DICT_NAMES[i];
    const r = results[i];
    if (r.status === 'fulfilled') {
      dicts[name] = r.value[1];
      okCount += 1;
    } else if (previousDicts && previousDicts[name] && typeof previousDicts[name] === 'object') {
      dicts[name] = previousDicts[name];
    }
  }
  if (!okCount) throw new Error('all official dictionary downloads failed');
  return { version, baseUrl, fetchedAt: now, dicts };
}

/**
 * Returns the cached official dictionaries, refreshing when older than 24h.
 * Never throws; on network failure returns stale cache or an empty structure.
 */
export async function getOfficialDict(opts = {}) {
  const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const force = Boolean(opts.force);
  const cacheFile = opts.cacheFile || OFFICIAL_DICT_CACHE_FILE;
  try {
    if (!memoryCache) {
      const fromFile = readFileCache(cacheFile);
      if (fromFile) memoryCache = fromFile;
    }
    if (!force && isFresh(memoryCache, now)) return memoryCache;
    if (refreshing) return await refreshing;
    if (!force && lastAttemptFailed && lastAttemptAt && now - lastAttemptAt < FAILURE_COOLDOWN_MS) {
      return memoryCache || emptyDictData();
    }
    if (typeof fetchImpl !== 'function') return memoryCache || emptyDictData();

    refreshing = (async () => {
      lastAttemptAt = Date.now();
      try {
        const previousDicts = memoryCache?.dicts || {};
        const discovered = await discoverDataVersion(fetchImpl);
        const version = discovered || FALLBACK_DATA_VERSION;
        let next;
        try {
          next = await downloadAll(version, fetchImpl, previousDicts, now);
        } catch (err) {
          if (version !== FALLBACK_DATA_VERSION) {
            next = await downloadAll(FALLBACK_DATA_VERSION, fetchImpl, previousDicts, now);
          } else {
            throw err;
          }
        }
        memoryCache = next;
        lastAttemptFailed = false;
        lastError = null;
        writeFileCache(cacheFile, next);
        return next;
      } catch (err) {
        lastAttemptFailed = true;
        lastError = err?.message || String(err);
        return memoryCache || emptyDictData();
      } finally {
        refreshing = null;
      }
    })();
    return await refreshing;
  } catch {
    return memoryCache || emptyDictData();
  }
}

export function lookupEntry(dictData, dictName, id) {
  try {
    if (id === null || id === undefined || id === '') return null;
    const table = dictData?.dicts?.[dictName];
    if (!table || typeof table !== 'object') return null;
    const hit = table[String(id)] ?? table[id];
    return hit && typeof hit === 'object' ? hit : null;
  } catch {
    return null;
  }
}

export function getOfficialDictStatus() {
  return {
    loaded: Boolean(memoryCache),
    version: memoryCache?.version ?? null,
    fetchedAt: memoryCache?.fetchedAt ?? 0,
    dictNames: memoryCache ? Object.keys(memoryCache.dicts) : [],
    lastAttemptAt,
    lastAttemptFailed,
    lastError,
  };
}

// ── Test hooks ───────────────────────────────────────────────────────────────
export function setOfficialDictForTests(data) {
  const normalized = normalizeCache(data);
  memoryCache = normalized
    ? { ...normalized, fetchedAt: normalized.fetchedAt || Date.now() }
    : null;
  lastAttemptAt = 0;
  lastAttemptFailed = false;
  lastError = null;
  refreshing = null;
}

export function resetOfficialDictForTests() {
  memoryCache = null;
  refreshing = null;
  lastAttemptAt = 0;
  lastAttemptFailed = false;
  lastError = null;
}

export default { getOfficialDict, lookupEntry, decodeWwmDictionary };
