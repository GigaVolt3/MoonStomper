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

export async function saveGuildActivityImage(buffer, guildId, sha256) {
  const guild = safeSegment(guildId);
  const hash = safeSegment(sha256);
  if (!guild || !hash || !buffer?.length) return null;
  const dir = path.join(baseDir(), 'guilds', guild);
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, `${hash}.png`);
  try {
    await access(filePath);
    return `local:guilds/${guild}/${hash}.png`;
  } catch {}
  await writeFile(filePath, buffer);
  return `local:guilds/${guild}/${hash}.png`;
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
    return null;
  }
}
