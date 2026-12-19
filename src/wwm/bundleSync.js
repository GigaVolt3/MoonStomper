import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BUNDLE_CACHE_PATH = path.resolve(__dirname, '../database/wwm_bundle.json');
export const BUNDLE_PREV_CACHE_PATH = path.resolve(__dirname, '../database/wwm_bundle.prev.json');

const CORE_MAP_FILES = [
  'data/official/import-map.json',
  'data/official/affix-map.json',
  'data/official/profile-map.json',
];
const OBJECT_FILES = new Set([
  'data/path.json',
  'data/skill/mystic.json',
  'data/gear.json',
  'data/gear-set.json',
  ...CORE_MAP_FILES,
]);
const BUILD_REJECT_RATIO_LIMIT = 0.3;

const COMMITS_URL = 'https://api.github.com/repos/greydust/where-builds-meet/commits/main';
const TREE_URL = (sha) => `https://api.github.com/repos/greydust/where-builds-meet/git/trees/${encodeURIComponent(sha)}?recursive=1`;
const RAW_BASE = 'https://raw.githubusercontent.com/greydust/where-builds-meet/main/';

const FETCH_TIMEOUT_MS = 20000;
const DOWNLOAD_CONCURRENCY = 8;
const SCHEDULER_INTERVAL_MS = 6 * 60 * 60 * 1000;

const EXACT_FILES = new Set([
  'data/path.json',
  'data/skill/mystic.json',
  'data/gear.json',
  'data/gear-set.json',
  'data/official/import-map.json',
  'data/official/affix-map.json',
  'data/official/profile-map.json',
  'locales/glossary.json',
  'locales/translations.csv',
]);

let memoryBundle = null;
let scheduler = null;

function isWantedFile(file) {
  if (EXACT_FILES.has(file)) return true;
  if (!file.endsWith('.json') && !file.endsWith('.csv')) return false;
  return (
    file.startsWith('data/build/') ||
    file.startsWith('data/rotation/') ||
    file.startsWith('data/martial-art/') ||
    file.startsWith('data/innerway/')
  );
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => String(h).trim());
  return rows.slice(1).map((cells) => {
    const obj = {};
    for (let i = 0; i < header.length; i += 1) obj[header[i]] = cells[i] ?? '';
    return obj;
  });
}

function buildHeaders(extra = {}) {
  const headers = {
    'User-Agent': 'MoonStomper-WWM-BundleSync',
    ...extra,
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return headers;
}

async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonResponse(fetchImpl, url, headers) {
  const res = await fetchWithTimeout(fetchImpl, url, { headers });
  if (!res || !res.ok) {
    const status = res?.status ?? 'network';
    const err = new Error(`HTTP ${status} for ${url}`);
    err.status = status;
    throw err;
  }
  return res.json();
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const idx = next;
      next += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const workers = [];
  for (let i = 0; i < Math.min(limit, items.length); i += 1) workers.push(run());
  await Promise.all(workers);
  return results;
}

function validateCachedBundle(bundle) {
  return isPlainObject(bundle) && typeof bundle.sha === 'string' && Array.isArray(bundle.builds);
}

async function readFileCache(cachePath) {
  try {
    const text = await fs.readFile(cachePath, 'utf8');
    const parsed = JSON.parse(text);
    return validateCachedBundle(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function writeFileCache(cachePath, bundle) {
  try {
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    const tmp = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(bundle), 'utf8');
    await fs.rename(tmp, cachePath);
  } catch {
    // File cache is best-effort; memory cache and next sync still work.
  }
}

function emptyBundle(sha, now) {
  return {
    sha,
    fetchedAt: new Date(now).toISOString(),
    builds: [],
    paths: {},
    rotations: {},
    martialArts: {},
    innerWays: {},
    mystic: {},
    gear: {},
    gearSets: {},
    importMap: {},
    affixMap: {},
    profileMap: {},
    glossary: [],
    translations: [],
    skipped: [],
  };
}

function stemOf(file) {
  return path.posix.basename(file, path.posix.extname(file));
}

function isMartialArtsLike(raw) {
  for (const key of ['martialArts', 'weapons', 'martialArt', 'arts']) {
    const v = raw?.[key];
    if (typeof v === 'string' && v.trim()) return true;
    if (Array.isArray(v) && v.length > 0) return true;
    if (isPlainObject(v) && Object.keys(v).length > 0) return true;
  }
  return false;
}

// Loose per-category shape checks. Unknown fields are kept; only files that
// cannot possibly be used are rejected and recorded in skipped.
function validateParsedFiles(files, parsedByFile, skipped) {
  const reject = (file, reason) => {
    skipped.push({ file, reason });
    parsedByFile.delete(file);
  };
  for (const file of files) {
    if (!parsedByFile.has(file)) continue; // fetch/parse failure already skipped
    const raw = parsedByFile.get(file);
    if (file.startsWith('data/build/')) {
      if (!isPlainObject(raw)) reject(file, 'build is not a JSON object');
      else if (typeof raw.id !== 'string' || !raw.id.trim()) reject(file, 'build missing id');
      else if (typeof raw.name !== 'string' || !raw.name.trim()) reject(file, 'build missing name');
      else if (!isMartialArtsLike(raw)) reject(file, 'build missing martialArts');
    } else if (file.startsWith('data/rotation/')) {
      if (!isPlainObject(raw)) reject(file, 'rotation is not a JSON object');
      else if (!Array.isArray(raw.steps)) reject(file, 'rotation missing steps array');
    } else if (file.startsWith('data/martial-art/')) {
      if (!isPlainObject(raw)) reject(file, 'martial art is not a JSON object');
    } else if (file.startsWith('data/innerway/')) {
      if (!isPlainObject(raw)) reject(file, 'inner way is not a JSON object');
    } else if (OBJECT_FILES.has(file)) {
      if (!isPlainObject(raw)) reject(file, `${file} is not a JSON object`);
    } else if (file === 'locales/glossary.json') {
      if (!Array.isArray(raw) && !isPlainObject(raw)) reject(file, 'glossary is not a JSON array or object');
    } else if (file === 'locales/translations.csv') {
      if (!Array.isArray(raw)) reject(file, 'translations is not parsed CSV rows');
    }
  }
}

function warnSkippedFiles(skipped) {
  if (!Array.isArray(skipped) || skipped.length === 0) return;
  const shown = skipped.slice(0, 8).map((s) => `${s?.file ?? 'unknown'} (${String(s?.reason ?? 'skipped').replace(/\s+/g, ' ')})`);
  const more = skipped.length > shown.length ? `; +${skipped.length - shown.length} more` : '';
  console.warn(`[wwm] bundle sync skipped ${skipped.length} file(s): ${shown.join('; ')}${more}`);
}

function assembleBundle(sha, files, parsedByFile, skipped, now) {
  const bundle = emptyBundle(sha, now);
  bundle.skipped = skipped.slice();

  const getObject = (file) => {
    const value = parsedByFile.get(file);
    return isPlainObject(value) ? value : null;
  };

  bundle.paths = getObject('data/path.json') || {};
  bundle.mystic = getObject('data/skill/mystic.json') || {};
  bundle.gear = getObject('data/gear.json') || {};
  bundle.gearSets = getObject('data/gear-set.json') || {};
  bundle.importMap = getObject('data/official/import-map.json') || {};
  bundle.affixMap = getObject('data/official/affix-map.json') || {};
  bundle.profileMap = getObject('data/official/profile-map.json') || {};
  const glossary = parsedByFile.get('locales/glossary.json');
  if (Array.isArray(glossary) || isPlainObject(glossary)) bundle.glossary = glossary;
  const translations = parsedByFile.get('locales/translations.csv');
  if (Array.isArray(translations)) bundle.translations = translations;

  const seenBuildIds = new Set();
  for (const file of files) {
    if (!file.startsWith('data/build/')) continue;
    const raw = parsedByFile.get(file);
    if (!isPlainObject(raw)) {
      if (raw !== undefined) skipped.push({ file, reason: 'build is not a JSON object' });
      continue;
    }
    const rel = file.slice('data/build/'.length);
    const parts = rel.split('/');
    const group = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : stemOf(file);
    if (seenBuildIds.has(id)) {
      skipped.push({ file, reason: `duplicate build id ${id}` });
      continue;
    }
    seenBuildIds.add(id);
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
    bundle.builds.push({ id, name, group, path: file, raw });
  }

  for (const file of files) {
    if (file.startsWith('data/rotation/') && file.endsWith('.json')) {
      const raw = parsedByFile.get(file);
      if (!isPlainObject(raw)) continue;
      const key = file.slice('data/rotation/'.length, -'.json'.length);
      bundle.rotations[key] = raw;
    } else if (file.startsWith('data/martial-art/') && file.endsWith('.json')) {
      const raw = parsedByFile.get(file);
      if (!isPlainObject(raw)) continue;
      bundle.martialArts[stemOf(file)] = raw;
    } else if (file.startsWith('data/innerway/') && file.endsWith('.json')) {
      const raw = parsedByFile.get(file);
      if (!isPlainObject(raw)) continue;
      bundle.innerWays[stemOf(file)] = raw;
    }
  }

  if (skipped.length > bundle.skipped.length) bundle.skipped = skipped;
  return bundle;
}

/**
 * Sync the WBM data bundle from GitHub.
 * Accepts optional test hooks: { force, fetch, cachePath, now, rawBase, apiBase }.
 */
export async function syncBundle(options = {}) {
  const {
    force = false,
    fetch: injectedFetch,
    cachePath = BUNDLE_CACHE_PATH,
    prevCachePath = BUNDLE_PREV_CACHE_PATH,
    now = Date.now(),
    rawBase = RAW_BASE,
    apiBase = null,
  } = options || {};
  const fetchImpl = injectedFetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('No fetch implementation available');

  const previous = memoryBundle || (await readFileCache(cachePath));
  const commitsUrl = apiBase ? `${apiBase.replace(/\/$/, '')}/commits/main` : COMMITS_URL;
  const treeBase = apiBase
    ? `${apiBase.replace(/\/$/, '')}/git/trees`
    : 'https://api.github.com/repos/greydust/where-builds-meet/git/trees';

  let sha;
  let treeEntries;
  try {
    const commit = await readJsonResponse(fetchImpl, commitsUrl, buildHeaders({ Accept: 'application/vnd.github+json' }));
    sha = typeof commit?.sha === 'string' ? commit.sha : typeof commit?.commit?.sha === 'string' ? commit.commit.sha : null;
    if (!sha) throw new Error('Commit response missing sha');
    if (!force && previous && validateCachedBundle(previous) && previous.sha === sha) {
      memoryBundle = previous;
      return previous;
    }
    const treeUrl = apiBase ? `${treeBase}/${encodeURIComponent(sha)}?recursive=1` : TREE_URL(sha);
    const tree = await readJsonResponse(fetchImpl, treeUrl, buildHeaders({ Accept: 'application/vnd.github+json' }));
    if (!Array.isArray(tree?.tree)) throw new Error('Tree response missing tree array');
    treeEntries = tree.tree;
  } catch (err) {
    if (previous && validateCachedBundle(previous)) {
      memoryBundle = previous;
      return previous;
    }
    throw err;
  }

  const files = Array.from(
    new Set(
      treeEntries
        .filter((entry) => entry && (!entry.type || entry.type === 'blob') && typeof entry.path === 'string')
        .map((entry) => entry.path)
        .filter(isWantedFile),
    ),
  ).sort();

  if (files.length === 0) {
    if (previous && validateCachedBundle(previous)) {
      memoryBundle = previous;
      return previous;
    }
    throw new Error('Repository tree returned no usable data files');
  }

  const skipped = [];
  const parsedByFile = new Map();

  await mapLimit(files, DOWNLOAD_CONCURRENCY, async (file) => {
    const url = `${rawBase.endsWith('/') ? rawBase : `${rawBase}/`}${file}`;
    let res;
    try {
      res = await fetchWithTimeout(fetchImpl, url, { headers: buildHeaders() });
    } catch (err) {
      skipped.push({ file, reason: `fetch failed: ${err?.message || err}` });
      return;
    }
    if (!res || !res.ok) {
      skipped.push({ file, reason: `HTTP ${res?.status ?? 'network'}` });
      return;
    }
    let text;
    try {
      text = await res.text();
    } catch (err) {
      skipped.push({ file, reason: `read failed: ${err?.message || err}` });
      return;
    }
    if (file.endsWith('.csv')) {
      try {
        parsedByFile.set(file, parseCsv(text));
      } catch (err) {
        skipped.push({ file, reason: `invalid CSV: ${err?.message || err}` });
      }
      return;
    }
    try {
      const parsed = JSON.parse(text);
      parsedByFile.set(file, parsed);
    } catch (err) {
      skipped.push({ file, reason: `invalid JSON: ${err?.message || err}` });
    }
  });

  validateParsedFiles(files, parsedByFile, skipped);
  const bundle = assembleBundle(sha, files, parsedByFile, skipped, now);
  warnSkippedFiles(bundle.skipped);

  const previousGood =
    previous && validateCachedBundle(previous) && previous.builds.length > 0 ? previous : null;
  const totalBuildFiles = files.filter((f) => f.startsWith('data/build/')).length;
  const rejectedBuildFiles = new Set(
    skipped.filter((s) => typeof s?.file === 'string' && s.file.startsWith('data/build/')).map((s) => s.file),
  ).size;
  const missingCore = CORE_MAP_FILES.filter((file) => {
    const raw = parsedByFile.get(file);
    return !isPlainObject(raw) || Object.keys(raw).length === 0;
  });

  // Keep the last good bundle rather than replacing it with an unusable one.
  const rejectionReasons = [];
  if (bundle.builds.length === 0) rejectionReasons.push('zero usable builds');
  if (totalBuildFiles > 0 && rejectedBuildFiles / totalBuildFiles > BUILD_REJECT_RATIO_LIMIT) {
    rejectionReasons.push(`${rejectedBuildFiles}/${totalBuildFiles} build files rejected`);
  }
  if (missingCore.length > 0) rejectionReasons.push(`missing core map(s): ${missingCore.join(', ')}`);

  if (rejectionReasons.length > 0 && previousGood) {
    console.warn(`[wwm] bundle rejected (${rejectionReasons.join('; ')}); keeping previous sha ${previousGood.sha}`);
    memoryBundle = previousGood;
    await writeFileCache(prevCachePath, previousGood);
    return previousGood;
  }

  if (previousGood && previousGood.sha !== bundle.sha) {
    await writeFileCache(prevCachePath, previousGood);
  }
  memoryBundle = bundle;
  await writeFileCache(cachePath, bundle);
  return bundle;
}

export async function getBundle(options = {}) {
  if (memoryBundle && validateCachedBundle(memoryBundle)) return memoryBundle;
  const cachePath = options.cachePath || BUNDLE_CACHE_PATH;
  const cached = await readFileCache(cachePath);
  if (cached) {
    memoryBundle = cached;
    return cached;
  }
  return syncBundle(options);
}

export function startBundleScheduler(options = {}) {
  const run = () => {
    try {
      syncBundle(options).catch(() => {});
    } catch {
      // Never throw from the scheduler.
    }
  };
  run();
  if (scheduler) clearInterval(scheduler);
  scheduler = setInterval(run, SCHEDULER_INTERVAL_MS);
  scheduler.unref?.();
  return scheduler;
}

export function _resetBundleCacheForTests() {
  memoryBundle = null;
  if (scheduler) {
    clearInterval(scheduler);
    scheduler = null;
  }
}
