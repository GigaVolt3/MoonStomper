import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// A list read shortly before a change must not come back from memory after it.

const element = () => ({
  style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  setAttribute() {}, removeAttribute() {}, appendChild() {}, append() {}, addEventListener() {},
  querySelector: () => null, querySelectorAll: () => [], remove() {}, innerHTML: '', textContent: '',
});

let api;
let clearApiCache;
let answers;
let reads;

const reply = (body, status = 200) => ({
  ok: status < 400,
  status,
  headers: { get: () => 'application/json' },
  text: async () => JSON.stringify(body),
  json: async () => body,
});

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('document', {
    ...element(), body: element(), documentElement: element(), head: element(), readyState: 'complete',
    getElementById: () => null, createElement: element, createTreeWalker: () => ({ nextNode: () => false }),
  });
  vi.stubGlobal('window', {
    addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    location: { pathname: '/', search: '', hash: '', href: '/' }, history: {}, navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  answers = [];
  reads = 0;
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    // core.js asks for its own things while loading; they do not count here.
    if (!String(url).startsWith('/api/guild/1/events')) return reply({});
    reads += 1;
    const next = answers.shift();
    return typeof next === 'function' ? next() : next;
  }));
  ({ api, clearApiCache } = await import('./core.js'));
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('page data cache', () => {
  it('answers a repeated read from memory, and reads again after a change made elsewhere', async () => {
    answers = [reply(['old']), reply(['old', 'new'])];
    expect(await api('/api/guild/1/events')).toEqual(['old']);
    expect(await api('/api/guild/1/events')).toEqual(['old']);
    expect(reads).toBe(1);
    clearApiCache();
    expect(await api('/api/guild/1/events')).toEqual(['old', 'new']);
  });

  it('does not keep an answer that was on its way while the change was made', async () => {
    let finishOldRead;
    answers = [() => new Promise((resolve) => { finishOldRead = () => resolve(reply(['old'])); }), reply(['new'])];
    const oldRead = api('/api/guild/1/events');
    clearApiCache();
    expect(await api('/api/guild/1/events')).toEqual(['new']);
    finishOldRead();
    await oldRead;
    expect(await api('/api/guild/1/events')).toEqual(['new']);
    expect(reads).toBe(2);
  });

  it('reads again after a successful change through api()', async () => {
    answers = [reply(['old']), reply({ success: true }), reply(['new'])];
    await api('/api/guild/1/events');
    await api('/api/guild/1/events', { method: 'POST', body: '{}' });
    expect(await api('/api/guild/1/events')).toEqual(['new']);
  });
});
