import { describe, it, expect, beforeEach, vi } from 'vitest';

function installDom() {
  const appended = [];
  globalThis.window = {};
  globalThis.document = {
    createElement: () => ({ onload: null, onerror: null }),
    head: {
      appendChild(el) {
        appended.push(el);
      },
    },
  };
  return appended;
}

describe('wiki-vendor loader', () => {
  let appended;

  beforeEach(() => {
    vi.resetModules();
    appended = installDom();
  });

  it('injects marked and diff with their sha384 pins and crossorigin', async () => {
    const { loadWikiVendor } = await import('./wiki-vendor.js');
    const result = loadWikiVendor();
    expect(appended).toHaveLength(2);
    for (const el of appended) {
      expect(el.integrity).toMatch(/^sha384-[A-Za-z0-9+/=]+$/);
      expect(el.crossOrigin).toBe('anonymous');
      expect(el.src).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(marked|diff)@/);
      el.onload();
    }
    await expect(result).resolves.toBe(true);
  });

  it('resolves false when a bundle fails instead of rejecting', async () => {
    const { loadWikiVendor } = await import('./wiki-vendor.js');
    const result = loadWikiVendor();
    appended.forEach((el) => el.onerror());
    await expect(result).resolves.toBe(false);
  });

  it('loads ace from the same origin with no integrity attribute', async () => {
    const { loadAce } = await import('./wiki-vendor.js');
    const result = loadAce();
    expect(appended).toHaveLength(1);
    expect(appended[0].src).toBe('/vendor/ace/ace.js');
    expect(appended[0].integrity).toBeUndefined();
    expect(appended[0].crossOrigin).toBeUndefined();
    appended[0].onload();
    await expect(result).resolves.toBe(true);
  });

  it('deduplicates concurrent calls into one request per bundle', async () => {
    const { loadAce, loadWikiVendor } = await import('./wiki-vendor.js');
    const first = loadAce();
    const second = loadAce();
    expect(appended).toHaveLength(1);
    appended[0].onload();
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);

    const html = loadWikiVendor();
    const again = loadWikiVendor();
    expect(appended).toHaveLength(3);
    appended.slice(1).forEach((el) => el.onload());
    await expect(Promise.all([html, again])).resolves.toEqual([true, true]);
  });
});
