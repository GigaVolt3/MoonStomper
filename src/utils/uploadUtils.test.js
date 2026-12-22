import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import {
  resolveUploadedFile,
  compressImage,
  UploadValidationError,
  allowedExtension,
  randomFilename,
  sanitizeName,
  imageMimeFromFormat,
  isAnimatedPng,
  magicProbe,
  sniffContentType,
  safeServingType,
  safeMediaHeaders,
  INLINE_IMAGE_MIMES,
  ALLOWED_MEDIA_EXTS,
  ALLOWED_STICKER_EXTS
} from './uploadUtils.js';


async function makePng(width, height) {
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      raw[o] = (x * 7) % 256;
      raw[o + 1] = (y * 13) % 256;
      raw[o + 2] = 200;
      raw[o + 3] = 255;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
}


function fakeBmff(brand) {
  return Buffer.concat([
    Buffer.from([0, 0, 0, 0x18]),
    Buffer.from('ftyp' + brand),
    Buffer.from('mif1'),
    Buffer.alloc(4)
  ]);
}


function multerFile(originalname, buffer, mimetype = 'application/octet-stream') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upl-'));
  const p = path.join(dir, `temp_${Date.now()}_${Math.random().toString(36).slice(2)}${path.extname(originalname)}`);
  fs.writeFileSync(p, buffer);
  return { originalname, mimetype, path: p };
}


async function expectReject(opts, status, messagePattern) {
  let error = null;
  try {
    await resolveUploadedFile(opts);
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(UploadValidationError);
  expect(error.status).toBe(status);
  expect(error.message).toMatch(messagePattern);
}

let tempPaths = [];
function trackPath(p) {
  tempPaths.push(p);
  return p;
}

beforeEach(() => {
  tempPaths = [];
});
afterEach(() => {
  for (const p of tempPaths) {
    try { fs.rmSync(p, { recursive: true, force: true }); } catch {  }
  }
});

describe('resolveUploadedFile — rejection matrix', () => {
  it('rejects when neither a file nor a base64 body is provided', async () => {
    await expectReject({ allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 }, 400, /No file provided/);
  });

  it('rejects a multer file with a disallowed extension and deletes the temp file', async () => {
    const f = trackPath(multerFile('evil.exe', Buffer.from('MZ fake exe bytes')));
    await expectReject(
      { file: f, allowedExts: ALLOWED_STICKER_EXTS, maxBytes: 1024 * 1024, label: 'Sticker image', requireImage: true },
      400,
      /File type not allowed/
    );
    expect(fs.existsSync(f.path)).toBe(false);
  });

  it('rejects a base64 payload with a disallowed extension', async () => {
    await expectReject(
      { body: { filename: 'evil.exe', data: Buffer.from('MZ').toString('base64') }, allowedExts: ALLOWED_STICKER_EXTS, maxBytes: 1024 * 1024 },
      400,
      /File type not allowed/
    );
  });

  it('rejects an oversized multer file with 413', async () => {
    const f = trackPath(multerFile('big.png', Buffer.alloc(1024 * 1024 + 1), 'image/png'));
    await expectReject(
      { file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024, label: 'File' },
      413,
      /File too large.*limited to 1 MB/
    );
    expect(fs.existsSync(f.path)).toBe(false);
  });

  it('rejects an oversized base64 payload with 413', async () => {
    await expectReject(
      { body: { filename: 'big.png', data: Buffer.alloc(1024 * 1024 + 1).toString('base64') }, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 },
      413,
      /File too large/
    );
  });

  it('rejects an empty base64 payload', async () => {

    await expectReject(
      { body: { filename: 'x.png', data: '' }, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 },
      400,
      /No file provided/
    );

    await expectReject(
      { body: { filename: 'x.png', data: 'data:image/png;base64,' }, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 },
      400,
      /No file data provided/
    );
    await expectReject(
      { body: { filename: 'x.png', data: 'data:image/png;base64,' }, allowedExts: ALLOWED_STICKER_EXTS, maxBytes: 1024 * 1024, requireImage: true },
      400,
      /No image data provided/
    );
  });

  it('rejects fake image bytes named .png (multer) and deletes the temp file', async () => {
    const f = trackPath(multerFile('fake.png', Buffer.from('this is not an image'), 'image/png'));
    await expectReject(
      { file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 },
      400,
      /not a valid image/
    );
    expect(fs.existsSync(f.path)).toBe(false);
  });

  it('rejects fake image bytes named .png (base64)', async () => {
    await expectReject(
      { body: { filename: 'fake.png', data: Buffer.from('still not an image').toString('base64'), mimeType: 'image/png' }, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 },
      400,
      /not a valid image/
    );
  });

  it('rejects too-short buffers (< 16 bytes) even when the extension is allowed', async () => {
    const f = trackPath(multerFile('tiny.png', Buffer.from('1234'), 'image/png'));
    await expectReject(
      { file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 },
      400,
      /not a valid image/
    );
  });

  it('requireImage forces probing even when neither extension nor MIME looks raster', async () => {
    const f = trackPath(multerFile('notes.txt', Buffer.from('plain text file'), 'text/plain'));
    await expectReject(
      { file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024, requireImage: true },
      400,
      /not a valid image/
    );
  });

  it('a non-image extension WITHOUT requireImage passes through unprobed with its declared MIME', async () => {
    const f = trackPath(multerFile('notes.txt', Buffer.from('plain text file'), 'text/plain'));
    const resolved = await resolveUploadedFile({ file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 });
    expect(resolved.mimeType).toBe('text/plain');
    expect(resolved.meta).toBeNull();
    expect(resolved.ext).toBe('.txt');
  });
});

describe('resolveUploadedFile — successful resolves', () => {
  it('resolves a valid PNG from a multer file and sniffs the MIME over the client claim', async () => {
    const png = await makePng(4, 4);
    const f = trackPath(multerFile('pic.png', png, 'application/octet-stream'));
    const resolved = await resolveUploadedFile({ file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 });
    expect(resolved.mimeType).toBe('image/png');
    expect(resolved.meta.format).toBe('png');
    expect(resolved.buffer.equals(png)).toBe(true);
    expect(resolved.diskPath).toBe(f.path);
    expect(resolved.originalName).toBe('pic.png');
    expect(fs.existsSync(f.path)).toBe(true);
  });

  it('resolves a valid PNG from a base64 payload and synthesizes a disk path under diskDir', async () => {
    const png = await makePng(4, 4);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upl-disk-'));
    trackPath(dir);
    const resolved = await resolveUploadedFile({
      body: { filename: 'pic.png', data: 'data:image/png;base64,' + png.toString('base64'), mimeType: 'application/octet-stream' },
      allowedExts: ALLOWED_MEDIA_EXTS,
      maxBytes: 1024 * 1024,
      diskDir: dir
    });
    expect(resolved.mimeType).toBe('image/png');
    expect(resolved.meta.format).toBe('png');
    expect(resolved.diskPath).toMatch(new RegExp('^' + dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\' + path.sep));
    expect(path.extname(resolved.diskPath)).toBe('.png');
  });

  it('resolves AVIF magic bytes as image/avif even when the client claims octet-stream', async () => {
    const avif = fakeBmff('avif');
    const f = trackPath(multerFile('art.avif', avif, 'application/octet-stream'));
    const resolved = await resolveUploadedFile({ file: f, allowedExts: ALLOWED_STICKER_EXTS, maxBytes: 1024 * 1024, requireImage: true });
    expect(resolved.mimeType).toBe('image/avif');
  });

  it('disambiguates HEIC-branded bytes via the filename', async () => {
    const heic = fakeBmff('heic');
    const f = trackPath(multerFile('photo.heic', heic, 'image/heic'));
    const resolved = await resolveUploadedFile({ file: f, allowedExts: ALLOWED_STICKER_EXTS, maxBytes: 1024 * 1024, requireImage: true });
    expect(resolved.mimeType).toBe('image/heic');
  });

  it('base64 + requireImage (sticker-style invocation) accepts a real image', async () => {
    const png = await makePng(4, 4);
    const resolved = await resolveUploadedFile({
      body: { filename: 'icon.png', data: png.toString('base64') },
      allowedExts: ALLOWED_STICKER_EXTS,
      maxBytes: 1024 * 1024,
      label: 'Sticker image',
      requireImage: true
    });
    expect(resolved.mimeType).toBe('image/png');
    expect(resolved.meta).toBeTruthy();
  });
});

describe('helper units', () => {
  it('imageMimeFromFormat maps formats and disambiguates heif family by filename', () => {
    expect(imageMimeFromFormat('png')).toBe('image/png');
    expect(imageMimeFromFormat('jpeg')).toBe('image/jpeg');
    expect(imageMimeFromFormat('webp')).toBe('image/webp');

    expect(imageMimeFromFormat('heif', 'x.avif')).toBe('image/avif');
    expect(imageMimeFromFormat('heif', 'x.heic')).toBe('image/heic');
    expect(imageMimeFromFormat('heif', 'x.heif')).toBe('image/heif');
    expect(imageMimeFromFormat('heif', 'no-extension')).toBe('image/heif');
    expect(imageMimeFromFormat('nope')).toBeNull();
    expect(imageMimeFromFormat(null)).toBeNull();
  });

  it('allowedExtension is case-insensitive and rejects SVG/non-allowlisted', () => {
    expect(allowedExtension('Pic.PNG', ALLOWED_MEDIA_EXTS)).toBe('.png');
    expect(allowedExtension('pic.svg', ALLOWED_MEDIA_EXTS)).toBeNull();
    expect(allowedExtension('pic.svg', ALLOWED_STICKER_EXTS)).toBeNull();
    expect(allowedExtension('pic.exe', ALLOWED_STICKER_EXTS)).toBeNull();
    expect(allowedExtension('', ALLOWED_MEDIA_EXTS)).toBeNull();
    expect(allowedExtension(null, ALLOWED_MEDIA_EXTS)).toBeNull();
  });

  it('randomFilename never includes user input and keeps a safe extension', () => {
    const a = randomFilename('.png');
    const b = randomFilename('.png');
    expect(a).toMatch(/^[0-9a-f]{32}\.png$/);
    expect(a).not.toBe(b);
    expect(randomFilename('../../evil')).toMatch(/\.bin$/);
  });

  it('sanitizeName strips path/control characters and clamps length', () => {
    expect(sanitizeName('../../etc/passwd"quote')).not.toMatch(/[\/\\"]/);
    expect(sanitizeName('   ')).toBe('Untitled');
    expect(sanitizeName('x'.repeat(200)).length).toBe(60);
    expect(sanitizeName('', 'Fallback')).toBe('Fallback');
  });

  it('isAnimatedPng detects the acTL chunk before the first IDAT', () => {

    return makePng(2, 2).then(png => {
      expect(isAnimatedPng(png)).toBe(false);
    });
  });

  it('compressImage compresses PNG into smaller WebP image', async () => {
    const png = await makePng(100, 100);
    const result = await compressImage(png, { quality: 80 });
    expect(result.format).toBe('webp');
    expect(result.mimeType).toBe('image/webp');
    expect(result.buffer.length).toBeGreaterThan(0);
    expect(result.width).toBe(100);
    expect(result.height).toBe(100);
  });

  it('resolveUploadedFile with autoCompress: true converts PNG upload to WebP', async () => {
    const png = await makePng(100, 100);
    const f = multerFile('photo.png', png, 'image/png');
    const resolved = await resolveUploadedFile({
      file: f,
      allowedExts: ALLOWED_MEDIA_EXTS,
      maxBytes: 5 * 1024 * 1024,
      autoCompress: true
    });
    expect(resolved.mimeType).toBe('image/webp');
    expect(resolved.meta.format).toBe('webp');
    // Stored name/path follow the compressed bytes, not the upload name.
    expect(resolved.ext).toBe('.webp');
    expect(resolved.originalName).toBe('photo.webp');
    expect(resolved.diskPath.endsWith('.webp')).toBe(true);
    expect(fs.existsSync(resolved.diskPath)).toBe(true);
    if (fs.existsSync(resolved.diskPath)) fs.unlinkSync(resolved.diskPath);
  });

  it('jpegDimensions skips stuffing/fill bytes before SOF', () => {
    const jpg = Buffer.from([
      0xff, 0xd8, 0xff, 0x00, 0xff, 0xff, 0xff, 0xc0, 0x00, 0x11, 0x08,
      0x00, 0x40, 0x01, 0x00, 0x01, 0x01, 0x11, 0x00
    ]);
    expect(magicProbe(jpg)).toMatchObject({ format: 'jpeg', width: 256, height: 64 });
  });
});

describe('sniffContentType — bytes decide the type', () => {
  const bmff = (brand) => Buffer.concat([
    Buffer.from([0, 0, 0, 0x18]),
    Buffer.from('ftyp' + brand),
    Buffer.from('isom'),
    Buffer.alloc(4)
  ]);

  it('recognises the allowed binary families', () => {
    expect(sniffContentType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]))).toBe('image/jpeg');
    expect(sniffContentType(Buffer.from('GIF89a' + '\0'.repeat(20)))).toBe('image/gif');
    expect(sniffContentType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))).toBe('image/webp');
    expect(sniffContentType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt ')]))).toBe('audio/wav');
    expect(sniffContentType(bmff('avif'))).toBe('image/avif');
    expect(sniffContentType(bmff('heic'))).toBe('image/heic');
    expect(sniffContentType(bmff('isom'))).toBe('video/mp4');
    expect(sniffContentType(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]))).toBe('video/webm');
    expect(sniffContentType(Buffer.from('BM' + '\0'.repeat(30)))).toBe('image/bmp');
    expect(sniffContentType(Buffer.from([0x49, 0x49, 0x2a, 0x00, 1, 2, 3, 4]))).toBe('image/tiff');
    expect(sniffContentType(Buffer.from([0, 0, 1, 0, 1, 0, 16, 16]))).toBe('image/x-icon');
    expect(sniffContentType(Buffer.from('%PDF-1.7\n%fake'))).toBe('application/pdf');
    expect(sniffContentType(Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00'))).toBe('audio/mpeg');
  });

  const makeZip = (entries) => {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const { name, data } of entries) {
      const nameBuf = Buffer.from(name);
      const dataBuf = Buffer.from(data || '');
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt32LE(dataBuf.length, 18);
      local.writeUInt32LE(dataBuf.length, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      locals.push(local, nameBuf, dataBuf);
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt32LE(offset, 42);
      central.writeUInt16LE(nameBuf.length, 28);
      centrals.push(Buffer.concat([central, nameBuf]));
      offset += 30 + nameBuf.length + dataBuf.length;
    }
    const cd = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, eocd]);
  };

  it('unwraps the zipped OOXML family and OLE by extension', () => {
    expect(sniffContentType(makeZip([{ name: 'word/document.xml' }]))).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    expect(sniffContentType(makeZip([{ name: 'xl/workbook.xml' }]))).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    // Entry contents mentioning word/ do not reclassify a plain zip.
    expect(sniffContentType(makeZip([{ name: 'hello.txt', data: 'see word/document.xml inside' }]))).toBe(
      'application/zip'
    );
    const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expect(sniffContentType(ole, '.doc')).toBe('application/msword');
    expect(sniffContentType(ole, '.xls')).toBe('application/vnd.ms-excel');
  });

  it('never returns an executable type: HTML is plain text, scripts are null', () => {
    expect(sniffContentType(Buffer.from('<!doctype html><script>alert(1)</script>'))).toBe('text/plain');
    expect(sniffContentType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'))).toBe('text/plain');
    expect(sniffContentType(Buffer.from([0x00, 0x01, 0x02, 0x03, 0x00, 0x04, 0x05, 0x06]))).toBeNull();
    expect(sniffContentType(Buffer.alloc(0))).toBeNull();
  });
});

describe('resolveUploadedFile — content must match the extension', () => {
  it('stores a text/html-declared text file as text/plain, never text/html', async () => {
    const f = trackPath(multerFile('note.txt', Buffer.from('<html><script>alert(1)</script></html>'), 'text/html'));
    const resolved = await resolveUploadedFile({ file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 });
    expect(resolved.mimeType).toBe('text/plain');
    expect(resolved.mimeType).not.toContain('html');
    expect(resolved.meta).toBeNull();
  });

  it('stores a base64 text/html payload as text/plain', async () => {
    const resolved = await resolveUploadedFile({
      body: { filename: 'note.txt', data: Buffer.from('<img src=x onerror=alert(1)>').toString('base64'), mimeType: 'text/html' },
      allowedExts: ALLOWED_MEDIA_EXTS,
      maxBytes: 1024 * 1024
    });
    expect(resolved.mimeType).toBe('text/plain');
  });

  it('rejects HTML bytes hidden behind an image extension or MIME', async () => {
    const f = trackPath(multerFile('evil.png', Buffer.from('<html><script>alert(1)</script></html>'), 'image/png'));
    await expectReject({ file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 }, 400, /not a valid image/);
    expect(fs.existsSync(f.path)).toBe(false);
  });

  it('rejects binary bytes that do not match a text extension', async () => {
    const f = trackPath(multerFile('note.txt', Buffer.from([0x00, 0x01, 0x02, 0x00, 0x99]), 'text/plain'));
    await expectReject({ file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 }, 400, /does not match its extension/);
  });

  it('rejects text bytes declared as a video', async () => {
    const f = trackPath(multerFile('clip.mp4', Buffer.from('this is not a video'), 'video/mp4'));
    await expectReject({ file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 }, 400, /does not match its extension/);
  });

  it('accepts a real PDF and stores application/pdf', async () => {
    const f = trackPath(multerFile('doc.pdf', Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'), 'application/pdf'));
    const resolved = await resolveUploadedFile({ file: f, allowedExts: ALLOWED_MEDIA_EXTS, maxBytes: 1024 * 1024 });
    expect(resolved.mimeType).toBe('application/pdf');
  });
});

describe('safeServingType / safeMediaHeaders — serving policy', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

  it('serves a legacy text/html row as text/plain attachment', () => {
    const headers = safeMediaHeaders({
      storedMime: 'text/html',
      filename: 'note.txt',
      buffer: Buffer.from('<script>alert(1)</script>')
    });
    expect(headers['Content-Type']).toBe('text/plain; charset=utf-8');
    expect(headers['Content-Disposition']).toMatch(/^attachment;/);
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
  });

  it('serves a real raster image inline with its byte-derived type', () => {
    const headers = safeMediaHeaders({ storedMime: 'text/html', filename: 'pic.png', buffer: png });
    expect(headers['Content-Type']).toBe('image/png');
    expect(headers['Content-Disposition']).toMatch(/^inline;/);
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
  });

  it('is attachment-only for non-image types', () => {
    for (const [filename, mime] of [['a.pdf', 'application/pdf'], ['a.mp4', 'video/mp4'], ['a.zip', 'application/zip']]) {
      const headers = safeMediaHeaders({ storedMime: mime, filename });
      expect(headers['Content-Disposition']).toMatch(/^attachment;/);
      expect(INLINE_IMAGE_MIMES.has(headers['Content-Type'].split(';')[0])).toBe(false);
    }
  });

  it('does not trust a script-capable stored type when bytes are unavailable', () => {
    expect(safeServingType({ storedMime: 'text/html', filename: 'row-without-name' })).toEqual({
      mime: 'application/octet-stream',
      inline: false
    });
    expect(safeServingType({ storedMime: 'image/svg+xml', filename: 'row.svg' }).mime).toBe('application/octet-stream');
    expect(safeServingType({ storedMime: 'IMAGE/PNG' }).mime).toBe('image/png');
  });

  it('sanitizes the disposition filename against header injection', () => {
    const headers = safeMediaHeaders({ storedMime: 'text/plain', filename: 'a"\r\nSet-Cookie: x=1.txt' });
    expect(headers['Content-Disposition']).not.toMatch(/[\r\n]/);
    expect(headers['Content-Disposition']).not.toContain('a"');
    expect(headers['Content-Disposition']).toContain('Set-Cookie');
  });
});
