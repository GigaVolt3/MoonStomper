import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectReleases, platformLabel } from '../../scripts/publish-release.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = path.join(ROOT, 'scripts/version-sync.mjs');

describe('version single source of truth', () => {
  it('derived files match package.json and pubspec.yaml', () => {
    const res = spawnSync(process.execPath, [SCRIPT, '--check'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    const output = `${res.stdout || ''}${res.stderr || ''}`;
    expect(res.status, output).toBe(0);
    expect(output).toMatch(/in sync/);
  });

  it('generates app_version.dart from the mobile version in pubspec.yaml', () => {
    const pubspec = fs.readFileSync(path.join(ROOT, 'moonstomper_app/pubspec.yaml'), 'utf8');
    const match = pubspec.match(/^version:\s*(\d+\.\d+\.\d+)\+(\d+)\s*$/m);
    expect(match, 'pubspec.yaml needs version: X.Y.Z+build').not.toBeNull();

    const dart = fs.readFileSync(
      path.join(ROOT, 'moonstomper_app/lib/core/constants/app_version.dart'),
      'utf8',
    );
    expect(dart).toContain('class AppVersion {');
    expect(dart).toContain(`static const String version = '${match[1]}';`);
    expect(dart).toContain(`static const int buildNumber = ${match[2]};`);
  });
});

describe('release tag selection', () => {
  it('tags a desktop-only release with the desktop namespace and version', () => {
    const [release] = selectReleases({ pcVersion: '1.0.24', mobileVersion: '1.0.23', scope: 'pc' });
    expect(release.tag).toBe('pc-v1.0.24');
    expect(release.platforms).toEqual(['pc']);
    expect(release.title).toMatch(/Desktop/);
  });

  it('tags a mobile-only release with the mobile namespace and version, never the PC version', () => {
    const [release] = selectReleases({ pcVersion: '1.0.24', mobileVersion: '1.0.23', scope: 'mobile' });
    expect(release.tag).toBe('mobile-v1.0.23');
    expect(release.version).toBe('1.0.23');
    expect(release.title).toMatch(/Mobile/);
  });

  it('emits separate releases when the platforms disagree', () => {
    const releases = selectReleases({ pcVersion: '1.0.24', mobileVersion: '1.0.23', scope: 'all' });
    expect(releases.map((r) => r.tag)).toEqual(['mobile-v1.0.23', 'pc-v1.0.24']);
    expect(new Set(releases.map((r) => r.tag)).size).toBe(2);
  });

  it('emits one combined release only when both platforms share a version', () => {
    const releases = selectReleases({ pcVersion: '1.0.24', mobileVersion: '1.0.24', scope: 'all' });
    expect(releases).toHaveLength(1);
    expect(releases[0].tag).toBe('v1.0.24');
    expect(releases[0].platforms.sort()).toEqual(['mobile', 'pc']);
  });

  it('rejects unknown scopes and malformed versions', () => {
    expect(() => selectReleases({ pcVersion: '1.0.24', mobileVersion: '1.0.23', scope: 'web' })).toThrow();
    expect(() => selectReleases({ pcVersion: '1.0', mobileVersion: '1.0.23', scope: 'pc' })).toThrow();
    expect(() => selectReleases({ pcVersion: '1.0.24', mobileVersion: 'v1.0.23', scope: 'all' })).toThrow();
  });

  it('names the platforms that a release carries', () => {
    expect(platformLabel(['pc'])).toMatch(/Desktop/);
    expect(platformLabel(['mobile'])).toMatch(/Mobile/);
    expect(platformLabel(['mobile', 'pc'])).toMatch(/Desktop.*Mobile/);
  });
});
