// Regressions found in the release review of December 2026.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');

function functionSource(source, signature) {
  const start = source.indexOf(signature);
  expect(start, `${signature} not found`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = source.indexOf(') {', start) + 2; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('unbalanced braces');
}

describe('tournament page', () => {
  it('sends its saves as JSON, or the server saves nothing', async () => {
    const fetchStub = vi.fn(async () => ({}));
    const apiFetch = new Function('fetch', `${functionSource(read('./js/tournament.js'), 'async function apiFetch(')}\nreturn apiFetch;`)(fetchStub);
    await apiFetch('/save', { method: 'POST', body: JSON.stringify({ participants: [] }) });
    expect(fetchStub.mock.calls[0][1].headers['Content-Type']).toBe('application/json');
    await apiFetch('/read');
    expect(fetchStub.mock.calls[1][1].headers['Content-Type']).toBeUndefined();
  });
});

describe('storage page', () => {
  it('every sort choice names a column and a direction the server knows', () => {
    const page = read('./modules/ownerStorage.js');
    const server = read('../routes/ownerStorage.js');
    const values = [...page.matchAll(/<option value="([a-z_]+)"/g)].map((m) => m[1]);
    expect(values.length).toBeGreaterThanOrEqual(5);
    for (const value of values) {
      const split = value.lastIndexOf('_');
      expect(server).toContain(`'${value.slice(0, split)}'`);
      expect(['asc', 'desc']).toContain(value.slice(split + 1));
    }
    expect(page).toContain("sortSelect.value.lastIndexOf('_')");
  });
});

describe('profile page', () => {
  it('accepts a ten-digit player id', () => {
    const patterns = [...read('./modules/userProfile.js').matchAll(/\/\^([^/\n]*)\{10\}\$\//g)].map((m) => new RegExp(`^${m[1]}{10}$`));
    expect(patterns.length).toBeGreaterThan(0);
    for (const pattern of patterns) expect(pattern.test('4012345678')).toBe(true);
  });
});

describe('pages', () => {
  it('never reload themselves in front of someone who is typing', () => {
    for (const file of ['./core.js', './app.js']) {
      expect(read(file)).not.toMatch(/location\.reload\(true\)/);
    }
  });

  it('load the large admin, wiki and event editor code only when it is opened', () => {
    const preload = functionSource(read('./app.js'), 'function preloadCommonPages(');
    expect(preload).not.toMatch(/ownerManagement|guildEvents|wiki\//);
  });

  it('forget saved guides when the account changes', () => {
    const sw = read('./sw.js');
    const pattern = new RegExp(sw.match(/const SESSION_CHANGE = \/(.+)\/;/)[1].replaceAll('\\/', '/'));
    expect(pattern.test('/auth/logout')).toBe(true);
    expect(pattern.test('/auth/callback')).toBe(true);
    expect(pattern.test('/auth/user')).toBe(false);
  });
});

describe('another account on the same device', () => {
  function device() {
    const values = new Map([['wiki_offline_pages_v1', '[draft]'], ['moonstomper_home_cache_v1', '{}'], ['wiki_json_draft_p1', 'unsent text']]);
    const requests = ['https://x.test/api/wiki/pages/secret?_t=1', 'https://x.test/api/wiki/pages', 'https://x.test/app.js'];
    const kept = new Set(requests);
    return {
      values, kept,
      options: {
        storage: { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) },
        cacheStorage: { keys: async () => ['moonstomper-1'], open: async () => ({ keys: async () => requests.map((url) => ({ url })), delete: async (r) => kept.delete(r.url) }) },
      },
    };
  }

  it('does not see saved guides; the same person keeps them', async () => {
    const { forgetPreviousAccount } = await import('./js/account-change.js');
    const { values, kept, options } = device();
    expect(await forgetPreviousAccount('ann', options)).toBe(false);
    expect(await forgetPreviousAccount('ann', options)).toBe(false);
    expect(kept.size).toBe(3);

    expect(await forgetPreviousAccount('ben', options)).toBe(true);
    expect(values.has('wiki_offline_pages_v1')).toBe(false);
    expect(values.has('moonstomper_home_cache_v1')).toBe(false);
    expect([...kept]).toEqual(['https://x.test/app.js']);
    expect(values.get('wiki_json_draft_p1')).toBe('unsent text');
  });
});
