import { describe, expect, it } from 'vitest';
import { mapLimited, patchesAtOnce } from '../../../scripts/generate-android-patches.mjs';

const GB = 1024 ** 3;

describe('making several patches at once', () => {
  it('never uses more memory than the machine has', () => {
    const apk = 111 * 1024 * 1024;
    expect(patchesAtOnce(apk, 16 * GB)).toBe(5);
    expect(patchesAtOnce(apk, 8 * GB)).toBe(2);
    expect(patchesAtOnce(apk, 1 * GB)).toBe(1);
  });

  it('keeps the order and the limit', async () => {
    let running = 0;
    let most = 0;
    const result = await mapLimited([30, 5, 20, 1], 2, async (ms) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, ms));
      running--;
      return ms * 2;
    });
    expect(result).toEqual([60, 10, 40, 2]);
    expect(most).toBe(2);
  });

  it('fails when one patch fails', async () => {
    await expect(mapLimited([1, 2], 2, async (n) => {
      if (n === 2) throw new Error('bad patch');
    })).rejects.toThrow('bad patch');
  });
});
