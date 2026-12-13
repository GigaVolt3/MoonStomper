import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findHardcodedColors } from '../../../scripts/check-css-tokens.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('DS8 core component variants (additive, --ds-* tokens)', () => {
  const components = read('components.css');
  const ds8 = components.slice(components.indexOf('DS8 core component variants'));
  const tokens = read('design-tokens.css');

  it('defines semantic soft + rarity tokens for dark and light', () => {
    for (const token of ['--ds-success-soft', '--ds-warning-soft', '--ds-danger-soft', '--ds-info-soft', '--ds-rarity', '--ds-rarity-soft']) {
      // dark block + [data-theme="light"] block + prefers-color-scheme block
      expect(tokens.split(`${token}:`).length - 1).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps the flat gold primary and aligns secondary/ghost/danger', () => {
    expect(components).toMatch(/\.btn-primary\s*\{[^}]*background:\s*var\(--ds-accent\)/);
    expect(ds8).toContain('.btn-ghost');
    expect(ds8).toMatch(/\.btn-secondary\s*\{[^}]*border:\s*1px solid var\(--ds-border-control\)/);
    expect(ds8).toMatch(/\.btn-danger\s*\{[^}]*var\(--ds-danger-soft\)/);
  });

  it('adds a loading state that keeps the label and spins', () => {
    expect(ds8).toContain('.btn[aria-busy="true"]');
    expect(ds8).toContain('.btn.is-loading');
    expect(ds8).toContain('.btn-spinner');
    expect(ds8).toContain('@keyframes ds-spin');
  });

  it('adds field helper/error states keyed off aria-invalid', () => {
    expect(ds8).toContain('[aria-invalid="true"]');
    expect(ds8).toContain('.field-error');
    expect(ds8).toContain('.field-helper');
    expect(ds8).toMatch(/\.field-error,[\s\S]*?\{[^}]*color:\s*var\(--ds-danger\)/);
  });

  it('aligns badge/chip semantics and adds rarity', () => {
    for (const cls of ['.badge-rarity', '.chip-rarity', '.badge-success', '.chip-danger', '.badge-info']) {
      expect(ds8).toContain(cls);
    }
    expect(ds8).toMatch(/\.badge-rarity,[\s\S]*?\{[^}]*background:\s*var\(--ds-rarity-soft\)/);
  });

  it('adds segmented, tabs, list row, stepper and progress primitives', () => {
    for (const cls of ['.ds-segmented', '.ds-tabs', '.ds-list-row', '.ds-stepper', '.ds-progress', '.ds-progress__bar']) {
      expect(ds8).toContain(cls);
    }
    expect(ds8).toContain('[aria-selected="true"]');
    expect(ds8).toContain('aria-current="step"');
  });

  it('uses no raw colours in the DS8 section', () => {
    expect(findHardcodedColors(ds8)).toEqual([]);
  });
});
