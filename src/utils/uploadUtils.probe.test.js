import { describe, it, expect, vi } from 'vitest';

const h = vi.hoisted(() => ({ metadata: vi.fn() }));

vi.mock('sharp', () => ({
  default: () => ({ metadata: h.metadata })
}));

const { probeImage } = await import('./uploadUtils.js');

describe('probeImage animated detection', () => {
  it('flags multi-frame GIF/WebP as animated via pages > 1', async () => {
    h.metadata.mockResolvedValue({ format: 'gif', width: 32, height: 32, pages: 4 });
    expect(await probeImage(Buffer.alloc(64).fill(1))).toEqual({
      format: 'gif', width: 32, height: 32, animated: true
    });
    h.metadata.mockResolvedValue({ format: 'webp', width: 32, height: 32, pages: 8 });
    expect(await probeImage(Buffer.alloc(64).fill(1))).toEqual({
      format: 'webp', width: 32, height: 32, animated: true
    });
  });

  it('does not flag single-frame GIF/WebP as animated', async () => {
    h.metadata.mockResolvedValue({ format: 'gif', width: 32, height: 32, pages: 1 });
    expect(await probeImage(Buffer.alloc(64).fill(1))).toEqual({
      format: 'gif', width: 32, height: 32, animated: false
    });
  });

  it('keeps acTL-based APNG detection for png format', async () => {
    h.metadata.mockResolvedValue({ format: 'png', width: 32, height: 32, pages: 1 });

    const sig = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(12)]);
    expect((await probeImage(sig)).animated).toBe(false);
  });
});
