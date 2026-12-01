import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findHardcodedColors, findInlineColors, scanPublicInlineColors } from '../../../scripts/check-css-tokens.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('design token contract', () => {
  it('keeps every raw colour inside design-tokens.css', () => {
    const cssFiles = readdirSync(__dirname).filter((name) => name.endsWith('.css') && name !== 'design-tokens.css');
    expect(cssFiles.length).toBeGreaterThan(5);

    const offenders = cssFiles.flatMap((name) => findHardcodedColors(read(name))
      .map((finding) => `${name}:${finding.line} ${finding.value}`));
    expect(offenders).toEqual([]);
  });

  it('keeps public JS/HTML free of raw colours', () => {
    expect(scanPublicInlineColors()).toEqual([]);
  });

  it('defines the purple/cyan semantic palette and the type ramp', () => {
    const tokens = read('design-tokens.css');
    for (const token of ['--accent', '--green', '--purple', '--cyan', '--success', '--danger', '--bg-surface']) {
      expect(tokens).toContain(token);
    }
    for (const token of ['--fs-65', '--fs-85', '--fs-90', '--fs-100', '--fs-175', '--fs-225']) {
      expect(tokens).toContain(token);
    }
    expect(tokens).toContain('--color-purple-500: #9d4edd;');
    expect(tokens).toContain('--color-cyan-300: #00f5d4;');
  });

  it('shares card and input bases instead of duplicating their rules', () => {
    const components = read('components.css');
    expect(components).toMatch(/\.card,\s*\.stat-card\s*\{/);
    expect(components).toMatch(/\.form-control,\s*\.input\s*\{/);
    expect(components).toMatch(/\.form-control:focus,\s*\.input:focus\s*\{/);
  });

  it('detects new hardcoded colours and ignores comments', () => {
    expect(findHardcodedColors('a { color: #fff; }').length).toBe(1);
    expect(findHardcodedColors('a { color: rgba(255, 0, 0, 0.5); }').length).toBe(1);
    expect(findHardcodedColors('a { color: rgba(var(--rgb-white), 0.5); }').length).toBe(0);
    expect(findHardcodedColors('/* #fff */ a { color: var(--text-primary); }').length).toBe(0);
  });

  it('detects inline JS/HTML colours without flagging entities or token vars', () => {
    expect(findInlineColors("el.style.color = '#fff';").length).toBe(1);
    expect(findInlineColors('style="background: rgba(0,0,0,.5)"').length).toBe(1);
    expect(findInlineColors('&#10005; &#8942; &#128465;')).toEqual([]);
    expect(findInlineColors('style="background: rgba(var(--rgb-white), 0.5)"')).toEqual([]);
    expect(findInlineColors('var(--color-tour-gold)')).toEqual([]);
  });

  it('honours line and file allowlists with a reason', () => {
    const line = findInlineColors('el.style.color = "#fff"; // token-check-allow: server-provided value');
    expect(line).toHaveLength(1);
    expect(line[0].allowed).toBe(true);

    const file = findInlineColors('// token-check-allow-file: colours supplied by the data layer\nel.style.color = "#fff";');
    expect(file[0].allowed).toBe(true);

    const noReason = findInlineColors('el.style.color = "#fff"; // token-check-allow:');
    expect(noReason[0].allowed).toBe(false);
  });
});
