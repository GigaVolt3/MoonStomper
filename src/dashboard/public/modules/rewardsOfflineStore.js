// Rewards upload persistence (G9/G11): the picked screenshot survives a
// reload, an in-flight report can be resumed, and an offline Send queues the
// image until the connection returns. IndexedDB holds the blobs (localStorage
// cannot); the pending report id is a tiny JSON entry in localStorage.
// Every function degrades to a no-op when storage is unavailable, so the
// upload flow never breaks because persistence does.

export const PENDING_REPORT_KEY = 'gr_pending_report_v1';
// A week rollover (or a removed report) makes a saved id useless; drop it.
export const PENDING_MAX_AGE_MS = 8 * 24 * 60 * 60 * 1000;

const DB_NAME = 'gr_upload_store_v1';
const DB_VERSION = 1;
const STORE = 'uploads';
const DRAFT_ID = 'draft';

// ---------------------------------------------------------------------------
// Pending report id (localStorage; synchronous, tiny)
// ---------------------------------------------------------------------------

const memory = new Map();

function storage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch {}
  return {
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
    removeItem: (k) => memory.delete(k),
  };
}

export function savePendingReport({ guildId, reportId, savedAt = Date.now() }) {
  if (!guildId || !reportId) return null;
  const entry = { guildId: String(guildId), reportId: String(reportId), savedAt: Number(savedAt) || Date.now() };
  try {
    storage().setItem(PENDING_REPORT_KEY, JSON.stringify(entry));
  } catch {}
  return entry;
}

export function isPendingReportStale(entry, now = Date.now(), maxAgeMs = PENDING_MAX_AGE_MS) {
  if (!entry || !entry.reportId) return true;
  const savedAt = Number(entry.savedAt);
  if (!Number.isFinite(savedAt)) return true;
  return now - savedAt > maxAgeMs;
}

export function readPendingReport(guildId, { now = Date.now(), maxAgeMs = PENDING_MAX_AGE_MS } = {}) {
  let entry = null;
  try {
    const raw = storage().getItem(PENDING_REPORT_KEY);
    if (raw) entry = JSON.parse(raw);
  } catch {
    entry = null;
  }
  if (!entry || !entry.reportId) return null;
  if (guildId && String(entry.guildId) !== String(guildId)) return null;
  if (isPendingReportStale(entry, now, maxAgeMs)) {
    clearPendingReport();
    return null;
  }
  return entry;
}

export function clearPendingReport() {
  try {
    storage().removeItem(PENDING_REPORT_KEY);
  } catch {}
}

// ---------------------------------------------------------------------------
// Image blobs (IndexedDB): one draft pick + a queue of offline uploads
// ---------------------------------------------------------------------------

function idbAvailable() {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDb() {
  if (!idbAvailable()) return Promise.resolve(null);
  return new Promise((resolve) => {
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

function requestResult(req) {
  return new Promise((resolve) => {
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => resolve(null);
  });
}

async function idbGet(id) {
  const db = await openDb();
  if (!db) return null;
  try {
    return await requestResult(db.transaction(STORE, 'readonly').objectStore(STORE).get(id));
  } catch {
    return null;
  } finally {
    try { db.close(); } catch {}
  }
}

async function idbGetAll() {
  const db = await openDb();
  if (!db) return [];
  try {
    const all = await requestResult(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  } finally {
    try { db.close(); } catch {}
  }
}

async function idbPut(record) {
  const db = await openDb();
  if (!db) return false;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    return await new Promise((resolve) => {
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  } finally {
    try { db.close(); } catch {}
  }
}

async function idbDelete(id) {
  const db = await openDb();
  if (!db) return false;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    return await new Promise((resolve) => {
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  } finally {
    try { db.close(); } catch {}
  }
}

/* The picked (not yet sent) screenshot. One per device: picking again replaces it. */
export async function saveDraft({ guildId, blob, filename = 'screenshot.png', type = '' }) {
  if (!blob || !guildId) return false;
  return idbPut({
    id: DRAFT_ID,
    kind: 'draft',
    guildId: String(guildId),
    filename: String(filename || 'screenshot.png'),
    type: String(type || blob.type || ''),
    blob,
    addedAt: Date.now(),
  });
}

export async function readDraft(guildId) {
  const rec = await idbGet(DRAFT_ID);
  if (!rec || !rec.blob) return null;
  if (guildId && String(rec.guildId) !== String(guildId)) return null;
  return rec;
}

export async function deleteDraft() {
  return idbDelete(DRAFT_ID);
}

/* Offline queue: one record per Send that could not reach the server. */
export async function enqueueUpload({ guildId, blob, filename = 'screenshot.png', type = '' }) {
  if (!blob || !guildId) return null;
  const record = {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    kind: 'queue',
    guildId: String(guildId),
    filename: String(filename || 'screenshot.png'),
    type: String(type || blob.type || ''),
    blob,
    addedAt: Date.now(),
  };
  const ok = await idbPut(record);
  return ok ? record : null;
}

export async function listQueued(guildId) {
  const all = await idbGetAll();
  return all
    .filter((r) => r && r.kind === 'queue' && r.blob && (!guildId || String(r.guildId) === String(guildId)))
    .sort((a, b) => (Number(a.addedAt) || 0) - (Number(b.addedAt) || 0));
}

export async function removeQueued(id) {
  if (!id) return false;
  return idbDelete(String(id));
}
