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

async function mirrorToGithub(guild, file, buffer) {
  if (!githubMirrorEnabled()) return;
  try {
    const { isGithubDbConfigured, commitGithubBinary } = await import('../database/githubDbSync.js');
    if (!isGithubDbConfigured()) return;
    await commitGithubBinary(githubPath(guild, file), buffer, `guild activity image ${file.slice(0, 12)}`);
  } catch (e) {
    console.warn('[GuildActivityImage] GitHub mirror failed:', e.message);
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
