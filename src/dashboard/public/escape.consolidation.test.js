import { describe, it, expect } from 'vitest';
import { escapeHtml } from './js/render-safe.js';
import { wikiEscape } from './wiki/helpers.js';

const CASES = [
  { input: null, expected: '', oldWeak: '' },
  { input: undefined, expected: '', oldWeak: '' },
  { input: '', expected: '', oldWeak: '' },
  { input: 0, expected: '0', oldWeak: "'' in json/tournament/chat/guild" },
  { input: false, expected: 'false', oldWeak: "'' in json/tournament/chat/guild" },
  { input: 'plain', expected: 'plain', oldWeak: 'plain' },
  { input: '&', expected: '&amp;', oldWeak: '&amp;' },
  { input: '<', expected: '&lt;', oldWeak: '&lt;' },
  { input: '>', expected: '&gt;', oldWeak: '&gt;' },
  { input: '"', expected: '&quot;', oldWeak: '&quot;' },
  { input: "'", expected: '&#39;', oldWeak: "'' in roster/tournament/playerSearch/chat" },
  { input: 'it\'s <b>"x"</b>', expected: 'it&#39;s &lt;b&gt;&quot;x&quot;&lt;/b&gt;', oldWeak: 'apostrophe and/or quotes left raw by weaker forks' },
  { input: 'a &amp; b', expected: 'a &amp;amp; b', oldWeak: 'a &amp;amp; b (all forks double-escaped)' },
  { input: ['<b>'], expected: '&lt;b&gt;', oldWeak: '&lt;b&gt;' },
  { input: {}, expected: '[object Object]', oldWeak: '[object Object]' },
];

describe('escape helper consolidation', () => {
  it.each(CASES)('canonical output for %j', ({ input, expected }) => {
    expect(escapeHtml(input)).toBe(expected);
  });

  it.each(CASES)('wikiEscape is the canonical helper for %j', ({ input, expected }) => {
    expect(wikiEscape(input)).toBe(expected);
  });

  it('escapes every dangerous HTML character at least once', () => {
    const payload = '&<>"\'';
    expect(escapeHtml(payload)).toBe('&amp;&lt;&gt;&quot;&#39;');
    for (const [char, entity] of [['&', '&amp;'], ['<', '&lt;'], ['>', '&gt;'], ['"', '&quot;'], ["'", '&#39;']]) {
      expect(escapeHtml(char)).toBe(entity);
    }
  });

  it('never returns a raw tag or unquoted attribute payload', () => {
    for (const payload of ['<img src=x onerror=alert(1)>', 'x" onerror="alert(1)', '<script>alert(1)</script>']) {
      const out = escapeHtml(payload);
      expect(out).not.toContain('<');
      expect(out).not.toContain('>');
      expect(out).not.toContain('"');
      expect(out).not.toContain("'");
    }
  });

  it('preserves 0 and false instead of dropping them', () => {
    expect(escapeHtml(0)).toBe('0');
    expect(escapeHtml(false)).toBe('false');
  });
});
