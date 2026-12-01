export function mp4DurationMs(buf) {
  try {
    if (!buf || buf.length < 24) return null;
    let off = 0;
    const len = buf.length;
    while (off + 8 <= len) {
      const size = buf.readUInt32BE(off);
      const type = buf.toString('latin1', off + 4, off + 8);
      if (size < 8) break;
      if (type === 'moov') return parseMoovDuration(buf, off, Math.min(off + size, len));
      off += size;
    }
  } catch {  }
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








export async function probeMediaMetadata(buffer, mimeType = '', filename = '') {
  const result = { width: null, height: null, duration_ms: null };
  if (!buffer || buffer.length === 0) return result;

  const mime = (mimeType || '').toLowerCase();
  const isImage = mime.startsWith('image/');
  const isVideo = mime.startsWith('video/');


  if (isImage) {
    try {
      const sharp = (await import('sharp')).default;
      try { (await import('./nativeMemory.js')).tuneSharp(sharp); } catch {}
      const meta = await sharp(buffer).metadata();
      result.width = meta.width ?? null;
      result.height = meta.height ?? null;
    } catch {  }
  }


  if (isVideo) {
    const ext = (filename.split('.').pop() || '').toLowerCase();
    if (mime.includes('mp4') || ['mp4', 'm4v', 'mov'].includes(ext)) {
      result.duration_ms = mp4DurationMs(buffer);
    }
  }

  return result;
}
