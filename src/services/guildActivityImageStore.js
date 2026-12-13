import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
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
// kept here and retried once the pause ends instead of being dropped.
const MAX_PENDING_MIRRORS = 40;
const pendingMirrors = new Map(); // github path -> { guild, file, buffer, attempts }
let retryTimer = null;

async function pushToGithub(guild, file, buffer) {
  const { isGithubDbConfigured, commitGithubBinary } = await import('../database/githubDbSync.js');
  if (!isGithubDbConfigured()) return;
  await commitGithubBinary(githubPath(guild, file), buffer, `guild activity image ${file.slice(0, 12)}`);
}

async function retryDelayMs() {
  try {
    const { getGithubRateState } = await import('../utils/githubRateGuard.js');
    const until = getGithubRateState().pausedUntil || 0;
    if (until > Date.now()) return until - Date.now() + 5000 + Math.floor(Math.random() * 25000);
  } catch {}
  return 2 * 60 * 1000;
}

async function scheduleMirrorRetry() {
  if (retryTimer || !pendingMirrors.size) return;
  const delay = await retryDelayMs();
  if (retryTimer) return;
  retryTimer = setTimeout(async () => {
    retryTimer = null;
    await flushPendingImageMirrors();
    if (pendingMirrors.size) scheduleMirrorRetry();
  }, delay);
  retryTimer.unref?.();
}

let flushing = null;

/** Retry every image whose GitHub copy has not been saved yet. */
export function flushPendingImageMirrors() {
  // The retry timer and the shutdown flush can overlap; share one pass.
  if (!flushing) flushing = runFlush().finally(() => { flushing = null; });
  return flushing;
}

async function runFlush() {
  for (const [key, job] of [...pendingMirrors]) {
    try {
      await pushToGithub(job.guild, job.file, job.buffer);
      pendingMirrors.delete(key);
      console.log(`[GuildActivityImage] GitHub copy saved after retry: ${job.file.slice(0, 12)}`);
    } catch (e) {
      job.attempts += 1;
      if (job.attempts >= 20) {
        pendingMirrors.delete(key);
        console.warn(`[GuildActivityImage] GitHub copy given up after ${job.attempts} tries: ${e.message}`);
      }
      // Still paused: stop this pass, the timer tries again later.
      if (/rate_paused|\b(403|429|503)\b/.test(String(e.message))) break;
    }
  }
  return pendingMirrors.size;
}

export function pendingImageMirrorCount() {
  return pendingMirrors.size;
}

async function mirrorToGithub(guild, file, buffer) {
  if (!githubMirrorEnabled()) return;
  try {
    await pushToGithub(guild, file, buffer);
  } catch (e) {
    console.warn('[GuildActivityImage] GitHub mirror failed, will retry:', e.message);
    const key = githubPath(guild, file);
    if (!pendingMirrors.has(key)) {
      if (pendingMirrors.size >= MAX_PENDING_MIRRORS) pendingMirrors.delete(pendingMirrors.keys().next().value);
      pendingMirrors.set(key, { guild, file, buffer, attempts: 1 });
    }
    scheduleMirrorRetry();
  }
}

export async function saveGuildActivityImage(buffer, guildId, sha256) {
  const guild = safeSegment(guildId);
  const hash = safeSegment(sha256);
  if (!guild || !hash || !buffer?.length) return null;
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
