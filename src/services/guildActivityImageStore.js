import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Original screenshot persistence for guild activity reports.
// Stored bytes are the audit evidence for forged-image disputes and for
// on-demand re-OCR audits of client-extracted reports. Local filesystem
// backend behind a `local:` ref scheme; a media-store backend can replace
// it later without changing the ref format callers store.

function baseDir() {
  return process.env.GUILD_ACTIVITY_IMAGE_DIR
    ? path.resolve(process.env.GUILD_ACTIVITY_IMAGE_DIR)
    : path.resolve(process.cwd(), 'data', 'guild-activity');
}

function safeSegment(value) {
  const s = String(value || '');
  return /^[A-Za-z0-9_-]+$/.test(s) ? s : null;
}

function detectExt(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.length > 12 && buf.toString('ascii', 4, 12).startsWith('ftypavi')) return 'avif';
  return 'png';
}

// GitHub DB repo mirror is skipped in tests and whenever auto-sync is disabled.
function githubMirrorEnabled() {
  return !process.env.VITEST && process.env.NODE_ENV !== 'test' && process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== '1';
}

function githubPath(guild, file) {
  return `guild-activity-images/${guild}/${file}`;
}

// Render's disk is wiped on every deploy, so the GitHub copy is the only one
// that survives. A failed upload (usually the GitHub rate-limit pause) is
// queued by file path only (the local image stays on disk) and persisted so a
// restart does not lose the list. Entries are never dropped silently.
const MAX_PENDING_MIRRORS = 40; // warning threshold, not an eviction cap
const MAX_ATTEMPTS_BEFORE_MARK = 20;
const PENDING_FILE = '.pending-mirrors.json';
const pendingMirrors = new Map(); // github path -> { guild, file, relPath, attempts, nextAttemptAt, lastError, failed }
let queueLoaded = false;
let queueLoadedFor = null;
let retryTimer = null;
let retryTimerAt = 0;

function pendingFilePath() {
  return path.join(baseDir(), PENDING_FILE);
}

function loadPendingMirrors() {
  const base = baseDir();
  if (queueLoaded && queueLoadedFor === base) return;
  if (queueLoadedFor && queueLoadedFor !== base) pendingMirrors.clear();
  queueLoaded = true;
  queueLoadedFor = base;
  try {
    const raw = readFileSync(pendingFilePath(), 'utf8');
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return;
    for (const e of list) {
      if (!e || typeof e !== 'object' || !safeSegment(e.guild) || !safeSegment(String(e.file || '').split('.')[0])) continue;
      const guild = String(e.guild);
      const file = String(e.file);
      const key = githubPath(guild, file);
      pendingMirrors.set(key, {
        guild,
        file,
        relPath: typeof e.relPath === 'string' ? e.relPath : `guilds/${guild}/${file}`,
        attempts: Number(e.attempts) || 0,
        nextAttemptAt: Number(e.nextAttemptAt) || 0,
        lastError: e.lastError || null,
        failed: Boolean(e.failed),
      });
    }
  } catch { /* no persisted queue yet */ }
}

function persistPendingMirrors() {
  try {
    const file = pendingFilePath();
    mkdirSync(path.dirname(file), { recursive: true });
    const list = [...pendingMirrors.entries()].map(([key, job]) => ({
      key,
      guild: job.guild,
      file: job.file,
      relPath: job.relPath,
      attempts: job.attempts,
      nextAttemptAt: job.nextAttemptAt,
      lastError: job.lastError || null,
      failed: Boolean(job.failed),
    }));
    writeFileSync(file, JSON.stringify(list));
  } catch (e) {
    console.warn('[GuildActivityImage] Could not persist pending mirror list:', e.message);
  }
}

function backoffMs(attempts) {
  const base = 60 * 1000;
  const step = Math.max(0, Math.min(12, (Number(attempts) || 1) - 1));
  return Math.min(6 * 3600 * 1000, base * (2 ** step));
}

async function markReportMirrorFailed(guild, file, message) {
  try {
    const { db } = await import('../database/memoryDb.js');
    const ref = `local:guilds/${guild}/${file}`;
    const report = db.prepare('SELECT id, verification_json FROM guild_activity_reports WHERE image_storage_ref = ?').get(ref);
    if (!report) return;
    let verification = {};
    try { verification = JSON.parse(report.verification_json || '{}') || {}; } catch {}
    verification.image_mirror = {
      status: 'failed',
      error: String(message || '').slice(0, 200),
      at: Date.now(),
    };
    db.prepare('UPDATE guild_activity_reports SET verification_json = ? WHERE id = ?')
      .run(JSON.stringify(verification), report.id);
  } catch { /* best-effort report marker */ }
}

async function pushToGithub(guild, file, buffer) {
  const { isGithubDbConfigured, commitGithubBinary } = await import('../database/githubDbSync.js');
  if (!isGithubDbConfigured()) return;
  await commitGithubBinary(githubPath(guild, file), buffer, `guild activity image ${file.slice(0, 12)}`);
}

async function githubPauseDelayMs() {
  try {
    const { getGithubRateState } = await import('../utils/githubRateGuard.js');
    const until = getGithubRateState().pausedUntil || 0;
    if (until > Date.now()) return until - Date.now() + 5000 + Math.floor(Math.random() * 25000);
  } catch {}
  return 0;
}

async function scheduleMirrorRetry() {
  loadPendingMirrors();
  if (!pendingMirrors.size) return;
  const now = Date.now();
  let earliest = Infinity;
  for (const job of pendingMirrors.values()) {
    const at = Number(job.nextAttemptAt) || 0;
    if (at < earliest) earliest = at;
  }
  let delay = earliest === Infinity ? 0 : Math.max(0, earliest - now);
  const pauseDelay = await githubPauseDelayMs();
  if (pauseDelay > delay) delay = pauseDelay;
  if (!pendingMirrors.size) return;
  const dueAt = Date.now() + delay;
  if (retryTimer) {
    if (retryTimerAt && retryTimerAt <= dueAt) return;
    clearTimeout(retryTimer);
    retryTimer = null;
    retryTimerAt = 0;
  }
  retryTimerAt = dueAt;
  retryTimer = setTimeout(async () => {
    retryTimer = null;
    retryTimerAt = 0;
    await flushPendingImageMirrors({ force: false });
    if (pendingMirrors.size) scheduleMirrorRetry();
  }, delay);
  retryTimer.unref?.();
}

function resumePendingMirrors() {
  loadPendingMirrors();
  if (!pendingMirrors.size) return;
  scheduleMirrorRetry().catch(() => {});
}

let flushing = null;
let flushingForce = false;

/**
 * Retry pending GitHub image copies. Normal calls try every entry (shutdown
 * path); the retry timer passes { force: false } so entries still in back-off
 * are skipped until their due time.
 */
export function flushPendingImageMirrors(options = {}) {
  const force = options.force !== false;
  // The retry timer and the shutdown flush can overlap; share one pass.
  if (flushing) {
    if (force && !flushingForce) {
      return flushing.then(() => flushPendingImageMirrors({ force: true }));
    }
    return flushing;
  }
  flushingForce = force;
  flushing = runFlush({ force }).finally(() => { flushing = null; flushingForce = false; });
  return flushing;
}

async function runFlush({ force = true } = {}) {
  loadPendingMirrors();
  for (const [key, job] of [...pendingMirrors]) {
    if (!force && (Number(job.nextAttemptAt) || 0) > Date.now()) continue;
    let buffer;
    try {
      buffer = await readFile(path.join(baseDir(), job.relPath));
    } catch (e) {
      const err = new Error(`local image missing: ${e.message}`);
      job.attempts += 1;
      job.lastError = err.message;
      job.nextAttemptAt = Date.now() + backoffMs(job.attempts);
      if (job.attempts >= MAX_ATTEMPTS_BEFORE_MARK && !job.failed) {
        job.failed = true;
        console.error(`[GuildActivityImage] GitHub copy failed for ${job.file.slice(0, 12)}: ${err.message}`);
        markReportMirrorFailed(job.guild, job.file, err.message).catch(() => {});
        // The picture itself is gone; there is nothing left to copy.
        pendingMirrors.delete(key);
      }
      persistPendingMirrors();
      continue;
    }
    try {
      await pushToGithub(job.guild, job.file, buffer);
      pendingMirrors.delete(key);
      persistPendingMirrors();
      console.log(`[GuildActivityImage] GitHub copy saved after retry: ${job.file.slice(0, 12)}`);
    } catch (e) {
      const message = String(e?.message || e);
      job.attempts += 1;
      job.lastError = message;
      job.nextAttemptAt = Date.now() + backoffMs(job.attempts);
      if (job.attempts >= MAX_ATTEMPTS_BEFORE_MARK && !job.failed) {
        job.failed = true;
        console.error(`[GuildActivityImage] GitHub copy still pending after ${job.attempts} tries for ${job.file.slice(0, 12)}: ${message}`);
        markReportMirrorFailed(job.guild, job.file, message).catch(() => {});
      }
      persistPendingMirrors();
      // Still paused: stop this pass, the timer tries again later.
      if (/rate_paused|\b(403|429|503)\b/.test(message)) break;
    }
  }
  return pendingMirrors.size;
}

export function pendingImageMirrorCount() {
  loadPendingMirrors();
  return pendingMirrors.size;
}

async function mirrorToGithub(guild, file, buffer) {
  if (!githubMirrorEnabled()) return;
  try {
    await pushToGithub(guild, file, buffer);
  } catch (e) {
    console.warn('[GuildActivityImage] GitHub mirror failed, will retry:', e.message);
    loadPendingMirrors();
    const key = githubPath(guild, file);
    if (!pendingMirrors.has(key)) {
      pendingMirrors.set(key, {
        guild,
        file,
        relPath: `guilds/${guild}/${file}`,
        attempts: 1,
        nextAttemptAt: Date.now() + backoffMs(1),
        lastError: String(e.message || e),
        failed: false,
      });
      if (pendingMirrors.size > MAX_PENDING_MIRRORS) {
        console.warn(`[GuildActivityImage] ${pendingMirrors.size} GitHub copies pending; keeping all entries (local copies remain on disk)`);
      }
      persistPendingMirrors();
    }
    scheduleMirrorRetry();
  }
}

export async function saveGuildActivityImage(buffer, guildId, sha256) {
  const guild = safeSegment(guildId);
  const hash = safeSegment(sha256);
  if (!guild || !hash || !buffer?.length) return null;
  resumePendingMirrors();
  const stored = buffer;
  const file = `${hash}.${detectExt(stored)}`;
  const dir = path.join(baseDir(), 'guilds', guild);
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, file);
  const ref = `local:guilds/${guild}/${file}`;
  try {
    await access(filePath);
  } catch {
    await writeFile(filePath, stored);
  }
  // Mirror to the GitHub DB repo in the background; local copy is the fast path.
  mirrorToGithub(guild, file, stored);
  return ref;
}

export async function readGuildActivityImage(ref) {
  if (!ref || typeof ref !== 'string' || !ref.startsWith('local:')) return null;
  resumePendingMirrors();
  const rel = ref.slice('local:'.length);
  const base = baseDir();
  const resolved = path.resolve(base, rel);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) return null;
  try {
    return await readFile(resolved);
  } catch {
    // Local disk lost (e.g. redeploy): restore from the GitHub DB repo.
    if (!githubMirrorEnabled()) return null;
    const m = /^guilds\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+\.[a-z0-9]+)$/.exec(rel.replace(/\\/g, '/'));
    if (!m) return null;
    try {
      const { fetchGithubBinary } = await import('../database/githubDbSync.js');
      const buf = await fetchGithubBinary(githubPath(m[1], m[2]));
      if (buf?.length) {
        try { await mkdir(path.dirname(resolved), { recursive: true }); await writeFile(resolved, buf); } catch {}
      }
      return buf || null;
    } catch { return null; }
  }
}
