import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'design-tokens.css'), 'utf8').replace(/\r\n/g, '\n');

function block(selectorStart) {
  const i = css.lastIndexOf(selectorStart);
  const start = css.indexOf('{', i);
  return css.slice(start + 1, css.indexOf('}', start));
}
function vars(text) {
  const out = {};
  for (const m of text.matchAll(/--(ds-[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)) out[m[1]] = m[2];
  return out;
}
function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const themes = {
  dark: vars(block(':root,\n[data-theme="dark"] {\n  --ds-bg')),
  light: vars(block('[data-theme="light"] {\n  --ds-bg')),
};

describe('design-system token contrast (WCAG AA)', () => {
  for (const [name, t] of Object.entries(themes)) {
    it(`${name}: tokens are defined`, () => {
      expect(Object.keys(t).length).toBeGreaterThan(10);
    });
    it(`${name}: text pairs reach 4.5:1`, () => {
      const pairs = [
        ['ds-text', 'ds-surface'], ['ds-text-muted', 'ds-surface'], ['ds-text', 'ds-bg'],
        ['ds-accent', 'ds-surface'], ['ds-on-accent', 'ds-accent'],
        ['ds-success', 'ds-surface'], ['ds-warning', 'ds-surface'],
        ['ds-danger', 'ds-surface'], ['ds-info', 'ds-surface'],
      ];
      const bad = pairs.filter(([f, b]) => ratio(t[f], t[b]) < 4.5)
        .map(([f, b]) => `${f} on ${b} = ${ratio(t[f], t[b]).toFixed(2)}`);
      expect(bad).toEqual([]);
    });
    it(`${name}: control border and focus ring reach 3:1`, () => {
      expect(ratio(t['ds-border-control'], t['ds-surface'])).toBeGreaterThanOrEqual(3);
      expect(ratio(t['ds-focus'], t['ds-surface'])).toBeGreaterThanOrEqual(3);
    });
  }
});
