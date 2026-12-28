import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { isTemporaryStatus, sendWaiting } from './js/waiting-marks.js';
import { forgetPreviousAccount } from './js/account-change.js';

const codes = (n) => Array.from({ length: n }, (_, i) => `CODE${i}`);

describe('marks that wait for the server', () => {
  it('sends all when the server answers, never more than a few at once', async () => {
    let running = 0;
    let most = 0;
    const send = vi.fn(async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      return { ok: true, status: 200 };
    });
    expect(await sendWaiting(codes(30), send)).toEqual([]);
    expect(send).toHaveBeenCalledTimes(30);
    expect(most).toBe(4);
  });

  it('keeps everything over the limit of 60 per minute', async () => {
    let answered = 0;
    const saved = [];
    const send = async (code) => {
      if (++answered > 60) return { ok: false, status: 429 };
      saved.push(code);
      return { ok: true, status: 200 };
    };
    const waiting = await sendWaiting(codes(100), send);
    expect(saved).toHaveLength(60);
    expect(new Set([...saved, ...waiting])).toEqual(new Set(codes(100)));
    expect(answered).toBeLessThan(70);
  });

  it('keeps all during a restart and without a connection', async () => {
    expect(await sendWaiting(codes(9), async () => ({ ok: false, status: 503 }))).toHaveLength(9);
    expect(await sendWaiting(codes(9), async () => { throw new TypeError('Failed to fetch'); })).toHaveLength(9);
  });

  it('drops what the server refuses, and one bad code does not hold up the rest', async () => {
    const send = async (code) => {
      if (code === 'CODE1') return { ok: false, status: 404 };
      if (code === 'CODE2') return { ok: false, status: 500 };
      return { ok: true, status: 200 };
    };
    expect(await sendWaiting(codes(12), send)).toEqual(['CODE2']);
    expect(isTemporaryStatus(400)).toBe(false);
  });

  it('gives marks of a guest to the account, but not those of one account to another', async () => {
    const run = async (previous, next) => {
      const data = new Map([['ms_last_account', previous], ['moonstomper_codes_local', '{"used":["A"]}']]);
      const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
      await forgetPreviousAccount(next, { storage, cacheStorage: null });
      return data.has('moonstomper_codes_local');
    };
    expect(await run('', 'anna')).toBe(true);
    expect(await run('anna', 'anna')).toBe(true);
    expect(await run('anna', 'ben')).toBe(false);
  });

  it('is what the codes page uses', () => {
    const page = readFileSync(new URL('./modules/codes.js', import.meta.url), 'utf8');
    expect(page).toContain('state.localUsed = new Set(waiting)');
    expect(page).not.toContain('state.localUsed.clear()');
    expect(page).not.toContain('codesRes.status === 503');
  });
});
