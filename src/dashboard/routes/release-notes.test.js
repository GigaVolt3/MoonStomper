import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseChangelog, validateReleaseNotes } from '../../../scripts/check-release-notes.mjs';
import { buildBody } from '../../../scripts/sync-release-notes.mjs';
import { releaseBody } from '../../../scripts/publish-release.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const CHANGELOG = readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
const PKG_VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

describe('user-facing release notes', () => {
  it('keeps every historical release user-friendly and consistently formatted', () => {
    const { releases, errors } = validateReleaseNotes(CHANGELOG);
    expect(errors).toEqual([]);
    expect(releases.length).toBeGreaterThanOrEqual(29);
    // Newest changelog entry must match the shipped package version (this
    // assertion previously hardcoded '1.0.31' and rotted on every release).
    expect(releases[0].version).toBe(PKG_VERSION);
    expect(releases.at(-1).version).toBe('1.0.3');
  });

  it('exposes only the five user-facing categories', () => {
    for (const release of parseChangelog(CHANGELOG)) {
      const headings = [...release.body.matchAll(/^###\s+(.+)$/gm)].map((m) => m[1].trim());
      expect(headings.length).toBeGreaterThan(0);
      for (const heading of headings) {
        expect(heading).toMatch(/^(✨ New Features|🚀 Improvements|🐛 Bug Fixes|🎨 UI & Experience|⚡ Performance)$/);
      }
    }
  });

  it('rejects technical wording and unknown categories', () => {
    const bad = [
      '# Changelog',
      '## [1.0.1] - 2026-01-01',
      '### 🛠️ Internal',
      '- Refactored the API endpoint and added a SHA-256 checksum.',
      '- Fixed a thing without punctuation',
    ].join('\n');
    const { errors } = validateReleaseNotes(bad);
    expect(errors.join('\n')).toMatch(/unknown section/);
    expect(errors.join('\n')).toMatch(/developer-only wording/);
    expect(errors.join('\n')).toMatch(/must end with a period/);
  });

  it('puts user notes before collapsible download details in release bodies', () => {
    const body = releaseBody({
      platforms: ['mobile', 'pc'],
      notes: '### ✨ New Features\n- Faster updates.',
      assets: [{ name: 'MoonStomper-1.0.31.apk', size: 1024, sha256: 'a'.repeat(64) }],
    });
    expect(body.indexOf('Faster updates.')).toBeLessThan(body.indexOf('<details>'));
    expect(body.indexOf('<details>')).toBeLessThan(body.indexOf('SHA-256'));
    expect(body).toContain('<summary>Download details</summary>');
  });

  it('keeps historical asset checksums and is idempotent when re-synced', () => {
    const oldBody = [
      '**Platform:** Desktop (Windows) + Mobile (Android)',
      '',
      '**Assets**',
      '- `MoonStomper-1.0.31.apk` (97.7 MB)',
      '  SHA-256: `' + 'a'.repeat(64) + '`',
      '',
      '### Added',
      '- **Technical wording.**',
    ].join('\n');
    const notes = '### ✨ New Features\n- Faster updates.';
    const once = buildBody({ oldBody, notes });
    const twice = buildBody({ oldBody: once, notes });

    expect(once).toContain('SHA-256');
    expect(once.indexOf('Faster updates.')).toBeLessThan(once.indexOf('<details>'));
    expect(twice).toBe(once);
  });
});
