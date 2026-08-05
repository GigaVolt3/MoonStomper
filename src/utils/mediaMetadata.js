/**
 * Best-effort media metadata probing for uploaded wiki media.
 *
 * - Images (png/jpg/webp/gif/avif/heic/...): dimensions via sharp (already a
 *   project dependency). Never fails the upload — returns nulls on any error.
 * - MP4 video duration: tiny pure-JS ISO-BMFF parser (reads the `moov`/`mvhd`
 *   box). No ffprobe required. Other containers return null.
 *
 * All functions are intentionally safe: they catch everything and resolve to
 * null so an upload can never fail because metadata extraction failed.
 */

/**
 * Extract duration (ms) from an ISO-BMFF (MP4/M4V/MOV) buffer.
 * Walks top-level boxes to find `moov`, then its child `mvhd`.
 * @param {Buffer} buf
 * @returns {number|null}
 */
export function mp4DurationMs(buf) {
  try {
    if (!buf || buf.length < 24) return null;
    let off = 0;
    const len = buf.length;
    while (off + 8 <= len) {
      const size = buf.readUInt32BE(off);
      const type = buf.toString('latin1', off + 4, off + 8);
      if (size < 8) break; // malformed
      if (type === 'moov') return parseMoovDuration(buf, off, Math.min(off + size, len));
      off += size;
    }
  } catch (_) { /* best-effort */ }
  return null;
}

function parseMoovDuration(buf, start, end) {
  let off = start + 8;
  while (off + 8 <= end) {
    const size = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    if (size < 8) break;
    if (type === 'mvhd') {
      const version = buf.readUInt8(off + 8);
      // mvhd v0: ver/flags(4) + creation(4) + modification(4) + timescale(4) + duration(4)
      // mvhd v1: ver/flags(4) + creation(8) + modification(8) + timescale(4) + duration(8)
      let timescale, duration;
      if (version === 1) {
        timescale = buf.readUInt32BE(off + 28);
        duration = Number(buf.readBigUInt64BE(off + 32));
      } else {
        timescale = buf.readUInt32BE(off + 20);
        duration = buf.readUInt32BE(off + 24);
      }
      if (timescale > 0 && duration > 0) return Math.round((duration / timescale) * 1000);
      return null;
    }
    off += size;
  }
  return null;
}

/**
 * Probe a file buffer for media metadata.
 * @param {Buffer} buffer - raw file bytes
 * @param {string} [mimeType] - e.g. 'image/png', 'video/mp4'
 * @param {string} [filename] - used as a mime fallback via extension
 * @returns {Promise<{width: number|null, height: number|null, duration_ms: number|null}>}
 */
export async function probeMediaMetadata(buffer, mimeType = '', filename = '') {
  const result = { width: null, height: null, duration_ms: null };
  if (!buffer || buffer.length === 0) return result;

  const mime = (mimeType || '').toLowerCase();
  const isImage = mime.startsWith('image/');
  const isVideo = mime.startsWith('video/');

  // Image dimensions via sharp (dynamic import — keeps web boot fast).
  if (isImage) {
    try {
      const sharp = (await import('sharp')).default;
      const meta = await sharp(buffer).metadata();
      result.width = meta.width ?? null;
      result.height = meta.height ?? null;
    } catch (_) { /* best-effort */ }
  }

  // Video duration: MP4/M4V/MOV via pure-JS parser; others (webm) → null.
  if (isVideo) {
    const ext = (filename.split('.').pop() || '').toLowerCase();
    if (mime.includes('mp4') || ['mp4', 'm4v', 'mov'].includes(ext)) {
      result.duration_ms = mp4DurationMs(buffer);
    }
  }

  return result;
}
