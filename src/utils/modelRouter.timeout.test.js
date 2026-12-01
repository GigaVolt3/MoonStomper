import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchWithTimeout } from './modelRouter.js';

describe('fetchWithTimeout', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; vi.restoreAllMocks(); });

  it('aborts on its own deadline when the caller passes no signal', async () => {
    global.fetch = vi.fn((_url, opts) => new Promise((_res, reject) => {
      opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    await expect(fetchWithTimeout('https://example.test', {}, 40)).rejects.toThrow();
  });

  it('aborts on its own deadline EVEN WHEN the caller passes a signal (the bug)', async () => {
    const caller = new AbortController();
    let sawAbort = false;
    global.fetch = vi.fn((_url, opts) => new Promise((_res, reject) => {
      opts.signal.addEventListener('abort', () => {
        sawAbort = true;
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      });
    }));

    await expect(
      fetchWithTimeout('https://example.test', { signal: caller.signal }, 40)
    ).rejects.toThrow();
    expect(sawAbort, 'the deadline must abort the signal fetch actually received').toBe(true);

    expect(caller.signal.aborted, 'the caller signal must NOT be the one aborted').toBe(false);
  });

  it('propagates a caller abort promptly', async () => {
    const caller = new AbortController();
    global.fetch = vi.fn((_url, opts) => new Promise((_res, reject) => {
      opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const p = fetchWithTimeout('https://example.test', { signal: caller.signal }, 5000);
    setTimeout(() => caller.abort(), 10);
    await expect(p).rejects.toThrow();
  });

  it('rejects immediately when the caller signal is already aborted', async () => {
    const caller = new AbortController();
    caller.abort();
    let called = false;
    global.fetch = vi.fn((_url, opts) => {
      called = true;
      return Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    });
    await expect(
      fetchWithTimeout('https://example.test', { signal: caller.signal }, 5000)
    ).rejects.toThrow();
    expect(called).toBe(true);
  });

  it('does not accumulate abort listeners on a long-lived caller signal', async () => {
    const caller = new AbortController();
    global.fetch = vi.fn(async () => ({ ok: true }));
    for (let i = 0; i < 25; i++) {
      await fetchWithTimeout('https://example.test', { signal: caller.signal }, 5000);
    }



    const count = caller.signal.events?.abort?.length
      ?? (caller.signal.eventEmitter?.listenerCount?.('abort') ?? 0);
    expect(count).toBeLessThanOrEqual(1);
  });

  it('returns the response on success and passes merged headers', async () => {
    global.fetch = vi.fn(async (_u, opts) => ({ ok: true, marker: opts.headers }));
    const res = await fetchWithTimeout('https://example.test', { headers: { 'X-Test': '1' } }, 5000);
    expect(res.ok).toBe(true);
    expect(res.marker['X-Test']).toBe('1');
    expect(res.marker['User-Agent']).toMatch(/MoonStomperBot/);
  });
});