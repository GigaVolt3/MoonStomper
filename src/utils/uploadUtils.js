import path from 'path';
import crypto from 'crypto';
import fs from 'fs';
import { tuneSharp } from './nativeMemory.js';


export const ALLOWED_MEDIA_EXTS = new Set([




  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.mp4', '.webm',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.txt', '.mp3', '.wav',
  '.zip', '.rar', '.heic', '.heif', '.bmp', '.tiff', '.tif', '.ico', '.avif'
]);






export const ALLOWED_STICKER_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.ico',
  '.tiff', '.tif', '.heic', '.heif'
]);





export function allowedExtension(filename, allowed) {
  if (!filename || typeof filename !== 'string') return null;
  const ext = path.extname(filename).toLowerCase();
  if (!ext || ext.length > 12 || !/^\.[a-z0-9]+$/.test(ext)) return null;
  return allowed.has(ext) ? ext : null;
}


export function randomFilename(ext) {
  const safeExt = (ext && /^\.[a-z0-9]{1,10}$/.test(ext)) ? ext : '.bin';
  return `${crypto.randomBytes(16).toString('hex')}${safeExt}`;
}








export const RASTER_IMAGE_MIME = /^image\/(png|jpe?g|gif|webp|avif|bmp|tiff|ico|heic|heif)$/;
export const RASTER_IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|tiff|ico|heic|heif)$/;


export const MAX_IMAGE_PIXELS = 40 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_ANIMATION_FRAMES = 256;

const SHARP_INPUT_OPTIONS = Object.freeze({ limitInputPixels: MAX_IMAGE_PIXELS });


export function imageLimitError(meta = {}) {
  const width = Number(meta.width) || 0;
  const height = Number(meta.height) || 0;
  const frames = Math.max(1, Number(meta.pages) || 1);
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    return `Image dimensions must not exceed ${MAX_IMAGE_DIMENSION}px per side.`;
  }
  if (width > 0 && height > 0 && width * height > MAX_IMAGE_PIXELS) {
    return `Image must not exceed ${Math.round(MAX_IMAGE_PIXELS / (1024 * 1024))} megapixels.`;
  }
  if (frames > MAX_ANIMATION_FRAMES) {
    return `Animated images must not exceed ${MAX_ANIMATION_FRAMES} frames.`;
  }
  return null;
}








export const INLINE_IMAGE_MIMES = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp',
  'image/bmp', 'image/avif', 'image/x-icon'
]);










const EXT_CONTENT_TYPES = Object.freeze({
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.gif': ['image/gif'],
  '.webp': ['image/webp'],
  '.bmp': ['image/bmp'],
  '.tiff': ['image/tiff'],
  '.tif': ['image/tiff'],
  '.ico': ['image/x-icon'],

  '.avif': ['image/avif', 'image/heif'],
  '.heic': ['image/heic', 'image/heif'],
  '.heif': ['image/heif'],
  '.mp4': ['video/mp4'],
  '.webm': ['video/webm'],
  '.pdf': ['application/pdf'],
  '.mp3': ['audio/mpeg'],
  '.wav': ['audio/wav'],
  '.zip': [
    'application/zip',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ],
  '.rar': ['application/vnd.rar'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/zip'],
  '.doc': ['application/msword'],
  '.xls': ['application/vnd.ms-excel'],
  '.txt': ['text/plain']
});

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';


function isPlainText(buffer) {
  if (!buffer || buffer.length === 0) return false;
  if (buffer.includes(0)) return false;
  // Sample both ends so binary tails are not missed on large files.
  const samples = [buffer.subarray(0, 8192)];
  if (buffer.length > 16384) samples.push(buffer.subarray(-8192));
  for (const sample of samples) {
    let printable = 0;
    for (const byte of sample) {
      if (byte === 0x09 || byte === 0x0a || byte === 0x0d) printable++;
      else if (byte >= 0x20 && byte !== 0x7f) printable++;
    }
    if (printable / sample.length < 0.9) return false;
  }
  return true;
}


function zipOfficeMime(buffer) {
  // Entry names come from the central directory (local headers only as a
  // fallback for truncated archives). Raw file contents mentioning "word/"
  // must not reclassify a plain zip as an Office document.
  const names = [];
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd >= 0) {
    const cdCount = buffer.readUInt16LE(eocd + 10);
    let off = buffer.readUInt32LE(eocd + 16);
    for (let n = 0; n < cdCount && off + 46 <= buffer.length; n++) {
      if (buffer.readUInt32LE(off) !== 0x02014b50) break;
      const nameLen = buffer.readUInt16LE(off + 28);
      const extraLen = buffer.readUInt16LE(off + 30);
      const commentLen = buffer.readUInt16LE(off + 32);
      names.push(buffer.toString('utf8', off + 46, off + 46 + nameLen));
      off += 46 + nameLen + extraLen + commentLen;
    }
  } else {
    let off = 0;
    for (let n = 0; n < 100 && off + 30 <= buffer.length; n++) {
      if (buffer.readUInt32LE(off) !== 0x04034b50) break;
      const nameLen = buffer.readUInt16LE(off + 26);
      const extraLen = buffer.readUInt16LE(off + 28);
      names.push(buffer.toString('utf8', off + 30, off + 30 + nameLen));
      const compSize = buffer.readUInt32LE(off + 18);
      if (compSize === 0xffffffff) break;
      off += 30 + nameLen + extraLen + compSize;
    }
  }
  if (names.some((n) => n.startsWith('word/'))) return DOCX_MIME;
  if (names.some((n) => n.startsWith('xl/'))) return XLSX_MIME;
  return 'application/zip';
}


function isoBmffType(buffer) {
  if (buffer.length < 12 || buffer.toString('latin1', 4, 8) !== 'ftyp') return null;
  const brands = new Set();
  const major = buffer.toString('latin1', 8, 12).toLowerCase();
  brands.add(major);
  const boxSize = buffer.readUInt32BE(0);
  const end = Math.min(buffer.length, boxSize >= 12 ? boxSize : buffer.length);
  for (let off = 16; off + 4 <= end; off += 4) {
    brands.add(buffer.toString('latin1', off, off + 4).toLowerCase());
  }
  for (const brand of brands) if (brand === 'avif' || brand === 'avis') return 'image/avif';
  for (const brand of brands) if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx') return 'image/heic';
  for (const brand of brands) if (brand === 'mif1' || brand === 'msf1') return 'image/heif';
  for (const brand of brands) {
    if (['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'm4v', 'm4v '].includes(brand)) return 'video/mp4';
  }
  return null;
}








export function sniffContentType(buffer, ext = '') {
  if (!buffer || buffer.length < 4) return null;
  const b = buffer;
  const lowerExt = String(ext || '').toLowerCase();

  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
    && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';

  const head6 = String.fromCharCode(b[0], b[1], b[2], b[3], b[4], b[5]);
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'image/gif';

  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF') {
    const form = b.toString('latin1', 8, 12);
    if (form === 'WEBP') return 'image/webp';
    if (form === 'WAVE') return 'audio/wav';
  }

  const bmff = isoBmffType(b);
  if (bmff) return bmff;


  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';

  if (b[0] === 0x42 && b[1] === 0x4d && b.length >= 26) return 'image/bmp';
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0x00)
    || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00 && b[3] === 0x2a)) return 'image/tiff';
  if (b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00) return 'image/x-icon';
  if (b.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';


  if (b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05)) return zipOfficeMime(b);


  if (b.length >= 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0
    && b[4] === 0xa1 && b[5] === 0xb1 && b[6] === 0x1a && b[7] === 0xe1) {
    return lowerExt === '.xls' ? 'application/vnd.ms-excel' : 'application/msword';
  }
  if (b.toString('latin1', 0, 6) === 'Rar!\x1a\x07') return 'application/vnd.rar';

  if (b.toString('latin1', 0, 3) === 'ID3') return 'audio/mpeg';
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'audio/mpeg';

  if (isPlainText(b)) return 'text/plain';
  return null;
}












export function safeServingType({ storedMime = '', filename = '', buffer = null } = {}) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (buffer && buffer.length) {
    const sniffed = sniffContentType(buffer, ext);
    if (sniffed) return { mime: sniffed, inline: INLINE_IMAGE_MIMES.has(sniffed) };


    return { mime: 'application/octet-stream', inline: false };
  }

  const fromExt = EXT_CONTENT_TYPES[ext];
  if (fromExt && fromExt.length) {

    return { mime: fromExt[0], inline: INLINE_IMAGE_MIMES.has(fromExt[0]) };
  }

  const knownTypes = new Set(Object.values(EXT_CONTENT_TYPES).flat());
  const stored = String(storedMime || '').toLowerCase().split(';')[0].trim();
  const mime = knownTypes.has(stored) ? stored : 'application/octet-stream';
  return { mime, inline: INLINE_IMAGE_MIMES.has(mime) };
}






export function safeMediaHeaders({ storedMime = '', filename = '', buffer = null } = {}) {
  const { mime, inline } = safeServingType({ storedMime, filename, buffer });
  const safeName = String(filename || 'file').replace(/["\\\r\n]/g, '').trim() || 'file';
  return {
    'Content-Type': mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeName}"`,
    'X-Content-Type-Options': 'nosniff'
  };
}





export class UploadValidationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
    this.name = 'UploadValidationError';
  }
}
































export async function resolveUploadedFile({
  file = null,
  body = {},
  allowedExts,
  maxBytes,
  label = 'File',
  requireImage = false,
  fallbackMime = 'application/octet-stream',
  diskDir = null,
  autoCompress = false
}) {
  let buffer = null;
  let diskPath = null;
  let originalName = 'file';
  let mimeType = null;
  let ext = null;

  try {
    if (file) {
      ext = allowedExtension(file.originalname, allowedExts);
      if (!ext) throw new UploadValidationError('File type not allowed: ' + (file.originalname || 'unknown'));
      buffer = await fs.promises.readFile(file.path);
      if (buffer.length > maxBytes) throw new UploadValidationError(`File too large. ${label} files are limited to ${Math.round(maxBytes / 1024 / 1024)} MB.`, 413);
      diskPath = file.path;
      originalName = file.originalname;
      mimeType = file.mimetype || '';
    } else if (body && body.data) {
      ext = allowedExtension(body.filename || 'file.png', allowedExts);
      if (!ext) throw new UploadValidationError('File type not allowed: ' + (body.filename || 'unknown'));
      buffer = Buffer.from(String(body.data).replace(/^data:[^;]+;base64,/, ''), 'base64');
      if (!buffer.length) throw new UploadValidationError(requireImage ? 'No image data provided' : 'No file data provided');
      if (buffer.length > maxBytes) throw new UploadValidationError(`File too large. ${label} files are limited to ${Math.round(maxBytes / 1024 / 1024)} MB.`, 413);
      originalName = body.filename || 'file.png';




      const extMime = {
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
        webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
        tiff: 'image/tiff', tif: 'image/tiff', heic: 'image/heic', heif: 'image/heif'
      }[ext.slice(1)];
      mimeType = body.mimeType || extMime || fallbackMime;



      if (diskDir) diskPath = path.join(diskDir, randomFilename(ext));
    } else {
      throw new UploadValidationError('No file provided');
    }





    const sniffed = sniffContentType(buffer, ext);
    const allowedForExt = EXT_CONTENT_TYPES[String(ext || '').toLowerCase()];
    if (!sniffed || !allowedForExt || !allowedForExt.includes(sniffed)) {
      throw new UploadValidationError(
        requireImage || RASTER_IMAGE_EXT.test(String(ext || ''))
          ? 'Uploaded file is not a valid image.'
          : 'File content does not match its extension.'
      );
    }
    mimeType = sniffed;



    let meta = null;
    if (requireImage || RASTER_IMAGE_MIME.test(sniffed) || RASTER_IMAGE_EXT.test(String(ext || ''))) {
      const quick = magicProbe(buffer);
      const quickLimit = quick ? imageLimitError(quick) : null;
      if (quickLimit) throw new UploadValidationError(quickLimit, 413);
      meta = await probeImage(buffer);
      if (!meta) throw new UploadValidationError('Uploaded file is not a valid image.');


      mimeType = imageMimeFromFormat(meta.format, originalName) || mimeType;
    }
    if (autoCompress && meta) {
      const comp = await compressImage(buffer);
      if (comp.buffer && comp.buffer.length < buffer.length) {
        buffer = comp.buffer;
        mimeType = comp.mimeType;
        if (comp.width && comp.height) {
          meta = { ...meta, width: comp.width, height: comp.height, format: comp.format };
        }
        // The stored bytes are now WebP: name and disk path must say so too,
        // or the file is later served/recorded under the old extension.
        if (mimeType === 'image/webp') {
          ext = '.webp';
          originalName = `${originalName.replace(/\.[^.]*$/, '')}.webp`;
          if (diskPath) {
            const newPath = path.join(path.dirname(diskPath), randomFilename('.webp'));
            if (file) {
              await fs.promises.writeFile(newPath, buffer);
              await fs.promises.unlink(diskPath).catch(() => {});
            }
            diskPath = newPath;
          }
        }
      }
    }

    return { buffer, mimeType, meta, originalName, ext, diskPath };
  } catch (e) {

    if (file && file.path && fs.existsSync(file.path)) {
      try { fs.unlinkSync(file.path); } catch {  }
    }
    throw e;
  }
}

















export async function compressImage(buffer, { quality = 80, maxWidth = 2560, maxHeight = 2560 } = {}) {
  if (!buffer || buffer.length < 16) return { buffer, mimeType: 'application/octet-stream', format: 'unknown' };

  let sharp = null;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    return { buffer, mimeType: 'application/octet-stream', format: 'unknown' };
  }

  try { tuneSharp(sharp); } catch {}

  if (!sharp) {
    return { buffer, mimeType: 'application/octet-stream', format: 'unknown' };
  }

  try {
    const meta = await sharp(buffer, SHARP_INPUT_OPTIONS).metadata();
    if (!meta.format) return { buffer, mimeType: 'application/octet-stream', format: 'unknown' };
    const limitError = imageLimitError(meta);
    if (limitError) throw new UploadValidationError(limitError, 413);

    const format = String(meta.format).toLowerCase();
    const isAnim = format === 'png' ? isAnimatedPng(buffer) : Boolean(meta.pages && meta.pages > 1);


    if (isAnim) {
      try {
        const pipeline = sharp(buffer, { animated: true, ...SHARP_INPUT_OPTIONS });
        if ((meta.width && meta.width > maxWidth) || (meta.height && meta.height > maxHeight)) {
          pipeline.resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true });
        }
        const webpBuf = await pipeline.webp({ quality, effort: 4 }).toBuffer();
        if (webpBuf.length < buffer.length) {
          const newMeta = await sharp(webpBuf, { animated: true, ...SHARP_INPUT_OPTIONS }).metadata().catch(() => ({}));
          return { buffer: webpBuf, mimeType: 'image/webp', format: 'webp', width: newMeta.width || meta.width, height: newMeta.height || meta.height };
        }
      } catch {

      }
      return { buffer, mimeType: imageMimeFromFormat(format) || `image/${format}`, format, width: meta.width, height: meta.height };
    }


    const pipeline = sharp(buffer, SHARP_INPUT_OPTIONS);
    if ((meta.width && meta.width > maxWidth) || (meta.height && meta.height > maxHeight)) {
      pipeline.resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true });
    }

    const compressed = await pipeline.webp({ quality, effort: 4 }).toBuffer();

    if (compressed.length < buffer.length || format === 'bmp' || format === 'tiff') {
      const newMeta = await sharp(compressed, SHARP_INPUT_OPTIONS).metadata().catch(() => ({}));
      return {
        buffer: compressed,
        mimeType: 'image/webp',
        format: 'webp',
        width: newMeta.width || meta.width,
        height: newMeta.height || meta.height
      };
    }

    return {
      buffer,
      mimeType: imageMimeFromFormat(format) || `image/${format}`,
      format,
      width: meta.width,
      height: meta.height
    };
  } catch (e) {
    if (e instanceof UploadValidationError) throw e;
    return { buffer, mimeType: 'application/octet-stream', format: 'unknown' };
  }
}





export function sanitizeName(name, fallback = 'Untitled', maxLen = 60) {
  let out = String(name || '')
    .replace(/[\u0000-\u001f\u007f"\\/]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!out) out = fallback;
  return out.slice(0, maxLen);
}










export async function probeImage(buffer) {
  if (!buffer || buffer.length < 16) return null;
  const quick = magicProbe(buffer);
  if (quick && imageLimitError(quick)) return null;
  let sharp = null;
  try {
    sharp = (await import('sharp')).default;
  } catch {  }
  if (sharp) {
    try { tuneSharp(sharp); } catch {}
    try {
      const meta = await sharp(buffer, SHARP_INPUT_OPTIONS).metadata();
      if (!meta.format || !meta.width || !meta.height) return null;
      if (imageLimitError(meta)) return null;
      const format = String(meta.format).toLowerCase();
      return {
        format,
        width: meta.width,
        height: meta.height,


        animated: format === 'png'
          ? isAnimatedPng(buffer)
          : Boolean(meta.pages && meta.pages > 1)
      };
    } catch (e) {
      if (/pixel limit|Input image exceeds/i.test(String(e && e.message || ''))) return null;
    }
  }
  return magicProbe(buffer);
}









export function imageMimeFromFormat(format, filename = '') {
  if (!format) return null;
  const f = String(format).toLowerCase();
  const ext = path.extname(filename || '').toLowerCase();
  const map = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    heic: 'image/heic',
    heif: 'image/heif',
    bmp: 'image/bmp',
    tiff: 'image/tiff',
    tif: 'image/tiff',
    ico: 'image/x-icon'
  };
  if (f === 'heif' || f === 'heic') {
    if (ext === '.avif') return 'image/avif';
    if (ext === '.heic') return 'image/heic';
    if (ext === '.heif') return 'image/heif';
  }
  return map[f] || null;
}






export function magicProbe(buffer) {
  try {
    if (!buffer || buffer.length < 16) return null;


    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      return { format: 'png', width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), animated: isAnimatedPng(buffer) };
    }


    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      const d = jpegDimensions(buffer);
      return { format: 'jpeg', width: d.w, height: d.h, animated: false };
    }


    const gif = buffer.toString('latin1', 0, 6);
    if (gif === 'GIF87a' || gif === 'GIF89a') {
      return { format: 'gif', width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8), animated: false };
    }


    if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') {
      const d = webpDimensions(buffer);
      return { format: 'webp', width: d.w, height: d.h, animated: false };
    }


    if (buffer.toString('latin1', 4, 8) === 'ftyp') {
      const brand = buffer.toString('latin1', 8, 12);
      if (/^(avif|avis|heic|heix|mif1|msf1)/.test(brand)) {
        return { format: brand.startsWith('avif') || brand.startsWith('avis') ? 'avif' : 'heif', width: 1, height: 1, animated: false };
      }
    }


    if (buffer.toString('latin1', 0, 2) === 'BM') {
      return { format: 'bmp', width: buffer.readInt32LE(18), height: Math.abs(buffer.readInt32LE(22)), animated: false };
    }

    return null;
  } catch {  }
  return null;
}

function jpegDimensions(buf) {

  let off = 2;
  while (off + 9 < buf.length) {
    if (buf[off] !== 0xff) { off++; continue; }
    const marker = buf[off + 1];
    // 0x00 is a stuffed byte and 0xff is fill padding: neither carries a
    // length field, so stepping by a bogus length would skip the SOF segment.
    if (marker === 0x00 || marker === 0xff) { off += 1; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { off += 2; continue; }
    const len = buf.readUInt16BE(off + 2);
    if (len < 2) break;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { w: buf.readUInt16BE(off + 7), h: buf.readUInt16BE(off + 5) };
    }
    off += 2 + len;
  }
  return { w: 1, h: 1 };
}

function webpDimensions(buf) {

  if (buf.toString('latin1', 12, 16) === 'VP8X') {
    const w = 1 + buf[24] + (buf[25] << 8) + (buf[26] << 16);
    const h = 1 + buf[27] + (buf[28] << 8) + (buf[29] << 16);
    return { w, h };
  }

  if (buf.toString('latin1', 12, 16) === 'VP8 ') {
    return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  }

  if (buf.toString('latin1', 12, 16) === 'VP8L') {
    const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
    return {
      w: 1 + (((b1 & 0x3f) << 8) | b0),
      h: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
    };
  }
  return { w: 1, h: 1 };
}


export function isAnimatedPng(buffer) {
  try {

    let off = 8;
    while (off + 8 <= buffer.length) {
      const len = buffer.readUInt32BE(off);
      const type = buffer.toString('latin1', off + 4, off + 8);
      if (type === 'IDAT') return false;
      if (type === 'acTL') return true;
      off += 12 + len;
    }
  } catch {  }
  return false;
}
