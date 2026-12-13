import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(__dirname, 'boot.js'), 'utf8');

function runBoot({ stored = null, prefersLight = false, storedLight = null, pref = null } = {}) {
  const attrs = {};
  const store = new Map();
  if (stored !== null) store.set('theme', stored);
  if (storedLight !== null) store.set('wiki-theme', storedLight);
  if (pref !== null) store.set('moonstomper_theme_pref', pref);
  const sandbox = {
    document: {
      documentElement: {
        setAttribute: (name, value) => { attrs[name] = value; },
        getAttribute: (name) => (name in attrs ? attrs[name] : null),
      },
      addEventListener: () => {},
      querySelectorAll: () => [],
      getElementById: () => null,
    },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
    },
    fetch: () => Promise.resolve({ json: () => Promise.resolve({}) }),
    navigator: { serviceWorker: { register: () => Promise.resolve() } },
    location: { protocol: 'https:' },
    window: {
      matchMedia: (query) => ({ matches: String(query).includes('dark') ? !prefersLight : prefersLight }),
      addEventListener: () => {},
    },
  };
  vm.runInNewContext(source, sandbox);
  return attrs['data-theme'];
}

describe('boot.js theme', () => {
  it('always sets an explicit data-theme attribute', () => {
    expect(runBoot({ stored: 'dark', prefersLight: true })).toBe('dark');
    expect(runBoot({ stored: 'light', prefersLight: false })).toBe('light');
  });

  it('defaults to dark instead of following the OS preference', () => {
    expect(runBoot({ stored: null, prefersLight: true })).toBe('dark');
    expect(runBoot({ stored: null, prefersLight: false })).toBe('dark');
  });

  it('keeps a stored dark choice when the OS prefers light', () => {
    expect(runBoot({ stored: 'dark', prefersLight: true })).toBe('dark');
  });

  it('honours a stored choice under the legacy wiki-theme key', () => {
    expect(runBoot({ stored: null, storedLight: 'light' })).toBe('light');
  });

  it('follows the OS when the saved preference is System', () => {
    expect(runBoot({ stored: 'dark', pref: 'system', prefersLight: false })).toBe('dark');
    expect(runBoot({ stored: 'dark', pref: 'system', prefersLight: true })).toBe('light');
  });

  it('falls back to dark for an unknown stored value', () => {
    expect(runBoot({ stored: 'system' })).toBe('dark');
    expect(runBoot({ stored: '' })).toBe('dark');
  });
});
