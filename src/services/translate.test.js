import { describe, it, expect, vi, beforeEach } from 'vitest';
import { translate, LANGS, CODES, isSupported, resetUpstreamBudget } from './translate.js';


function gtx(text, detected = 'en') {
  return {
    status: 200,
    ok: true,
    json: async () => [[[text, 'xx', null, null, 10]], null, detected],
  };
}

function fetchMock(handler) {
  const fn = vi.fn(async (url, opts) => handler(url, opts));
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe('translate service', () => {
  it('translates via gtx endpoint and parses segments + detected language', async () => {
    const fn = fetchMock(async (url, opts) => {
      expect(String(url)).toContain('translate.googleapis.com');
      const p = new URLSearchParams(String(opts.body));
      expect(p.get('client')).toBe('gtx');
      expect(p.get('q')).toBe('hello world');
      expect(p.get('tl')).toBe('es');
      expect(p.get('sl')).toBe('auto');
      return gtx('hola mundo', 'en');
    });
    const out = await translate('hello world', { to: 'es' });
    expect(out).toEqual({ ok: true, text: 'hola mundo', detected: 'en', same: false });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('rejects unknown target codes without touching the network', async () => {
    const fn = fetchMock(() => gtx('nope'));
    const out = await translate('hello', { to: 'xx-INVALID' });
    expect(out.ok).toBe(false);
    expect(out.status).toBe(400);
    expect(fn).not.toHaveBeenCalled();
  });

  it('short-circuits when source equals target', async () => {
    const fn = fetchMock(() => gtx('same'));
    const out = await translate('same text', { to: 'en', from: 'en' });
    expect(out).toEqual({ ok: true, text: 'same text', detected: 'en', same: true });
    expect(fn).not.toHaveBeenCalled();
  });

  it('caches identical requests (one upstream call)', async () => {
    const fn = fetchMock(() => gtx('bonjour tout le monde', 'en'));
    const a = await translate('hello world cache probe', { to: 'fr' });
    const b = await translate('hello world cache probe', { to: 'fr' });
    expect(a.text).toBe('bonjour tout le monde');
    expect(b).toEqual(a);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('marks same=true when Google returns the text untouched', async () => {
    fetchMock(() => gtx('already english', 'en'));
    const out = await translate('already english', { to: 'en' });
    expect(out.same).toBe(true);
  });

  it('retries once after 429', async () => {
    let calls = 0;
    fetchMock(() => {
      calls += 1;
      return calls === 1 ? { status: 429, ok: false, json: async () => ({}) } : gtx('retry ok', 'en');
    });
    const out = await translate('hello world retry probe', { to: 'de' });
    expect(out.ok).toBe(true);
    expect(out.text).toBe('retry ok');
    expect(calls).toBe(2);
  });

  it('surfaces network failure as an error, never pass-through', async () => {
    let calls = 0;
    fetchMock(() => {
      calls += 1;
      throw new TypeError('fetch failed');
    });
    const out = await translate('hello world fail probe', { to: 'ja' });
    expect(out.ok).toBe(false);
    expect(out.status).toBe(502);
    expect(calls).toBe(2);
  });

  it('treats empty input as a no-op success', async () => {
    const fn = fetchMock(() => gtx('x'));
    const out = await translate('   ', { to: 'es' });
    expect(out).toEqual({ ok: true, text: '', detected: null, same: true });
    expect(fn).not.toHaveBeenCalled();
  });

  it('rejects text beyond the size cap', async () => {
    const out = await translate('a'.repeat(5000), { to: 'es' });
    expect(out.ok).toBe(false);
    expect(out.status).toBe(413);
  });

  it('caps total upstream calls per second across all users', async () => {
    resetUpstreamBudget();
    const fn = fetchMock(() => gtx('budget', 'en'));
    let ok = 0;
    let busy = 0;
    for (let i = 0; i < 21; i++) {
      const out = await translate(`budget probe ${i}`, { to: 'nl' });
      if (out.ok) ok++;
      else { busy++; expect(out.status).toBe(503); }
    }
    expect(ok).toBe(20);
    expect(busy).toBe(1);
    expect(fn).toHaveBeenCalledTimes(20);


    const cached = await translate('budget probe 0', { to: 'nl' });
    expect(cached.ok).toBe(true);
    expect(fn).toHaveBeenCalledTimes(20);
    resetUpstreamBudget();
  });

  it('exposes a language map covering common codes', () => {
    expect(LANGS.en).toBe('English');
    expect(LANGS['zh-CN']).toBe('Chinese (Simplified)');
    expect(isSupported('es')).toBe(true);
    expect(isSupported('auto')).toBe(false);
  });

  it('LANGS names every code in CODES (picker must never hide a language)', () => {
    for (const code of CODES) expect(LANGS[code], code).toBeTruthy();
    for (const code of Object.keys(LANGS)) expect(CODES.has(code), code).toBe(true);

    expect(LANGS.fr).toBe('French');
    expect(LANGS.no).toBe('Norwegian');
  });
});
