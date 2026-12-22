import { describe, it, expect, beforeEach } from 'vitest';
import { isAllowedUpstreamRedirect, collectPaged, ensureMediaSchema, resetMediaSchemaCache } from './githubMediaStore.js';
import { storageQuota } from './storageQuota.js';

describe('isAllowedUpstreamRedirect (SB-M6)', () => {
  it('allows https GitHub and Azure blob hosts', () => {
    expect(isAllowedUpstreamRedirect('https://api.github.com/repos/a/b')).toBe(true);
    expect(isAllowedUpstreamRedirect('https://objects.githubusercontent.com/x')).toBe(true);
    expect(isAllowedUpstreamRedirect('https://acct.blob.core.windows.net/c/f')).toBe(true);
  });

  it('refuses http and arbitrary hosts', () => {
    expect(isAllowedUpstreamRedirect('http://api.github.com/x')).toBe(false);
    expect(isAllowedUpstreamRedirect('https://evil.example.com/x')).toBe(false);
    expect(isAllowedUpstreamRedirect('https://github.com.evil.example.com/x')).toBe(false);
    expect(isAllowedUpstreamRedirect('not a url')).toBe(false);
  });
});

describe('collectPaged (SB-M10)', () => {
  it('walks pages until a short page', async () => {
    const pages = { 1: Array(100).fill(1), 2: Array(100).fill(2), 3: [3] };
    const seen = [];
    const all = await collectPaged(async (p) => { seen.push(p); return pages[p] || []; });
    expect(all.length).toBe(201);
    expect(seen).toEqual([1, 2, 3]);
  });
});

describe('ensureMediaSchema hydration (SB-L8)', () => {
  beforeEach(() => { resetMediaSchemaCache(); storageQuota.reset(); });

  it('runs schema and SUM hydration only once per deps object', async () => {
    let runs = 0; let gets = 0;
    const deps = {
      memoryRun: async () => { runs++; },
      memoryGet: async () => { gets++; return { total: 4242 }; }
    };
    await ensureMediaSchema(deps);
    await ensureMediaSchema(deps);
    await ensureMediaSchema(deps);
    expect(runs).toBeGreaterThan(0);
    expect(gets).toBe(1);
    expect(storageQuota.usedBytes).toBe(4242);

    // Later commits must not be clobbered by a re-hydration attempt.
    storageQuota.commit(0, 8);
    expect(storageQuota.hydrateUsedBytes(1)).toBe(false);
    expect(storageQuota.usedBytes).toBe(4250);
  });
});
