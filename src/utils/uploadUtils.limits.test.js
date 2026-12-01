import { describe, it, expect } from 'vitest';
import {
  resolveUploadedFile,
  imageLimitError,
  ALLOWED_STICKER_EXTS,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
  MAX_ANIMATION_FRAMES
} from './uploadUtils.js';

// Minimal PNG header: enough for sniffContentType() and magicProbe() to read
// the IHDR dimensions. resolveUploadedFile must reject on the header check,
// before sharp is asked to decode anything.
function pngHeader(width, height) {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'latin1');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

function upload(data, filename = 'huge.png') {
  return resolveUploadedFile({
    body: { filename, data: data.toString('base64') },
    allowedExts: ALLOWED_STICKER_EXTS,
    maxBytes: 15 * 1024 * 1024,
    label: 'Image',
    requireImage: true
  });
}

describe('upload image decompression limits', () => {
  it('rejects an oversized per-side dimension before decoding', async () => {
    const png = pngHeader(MAX_IMAGE_DIMENSION + 1, 64);
    await expect(upload(png)).rejects.toMatchObject({ status: 413 });
  });

  it('rejects an image above the megapixel budget', async () => {
    const png = pngHeader(8000, 8000);
    expect(8000 * 8000).toBeGreaterThan(MAX_IMAGE_PIXELS);
    await expect(upload(png)).rejects.toMatchObject({ status: 413 });
  });

  it('caps animation frames and accepts a normal still image', () => {
    expect(imageLimitError({ width: 1000, height: 1000 })).toBeNull();
    expect(imageLimitError({ width: 1000, height: 1000, pages: MAX_ANIMATION_FRAMES + 1 }))
      .toMatch(/frames/i);
  });
});
