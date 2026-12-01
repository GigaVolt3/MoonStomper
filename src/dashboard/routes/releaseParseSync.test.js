import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as updates from './updates.js';
import * as worker from '../../../cloudflare-worker/worker.js';
import * as publish from '../../../scripts/publish-release.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');

const WORKER_FILE = path.join(ROOT, 'cloudflare-worker', 'worker.js');
const PUBLISH_FILE = path.join(ROOT, 'scripts', 'publish-release.mjs');

// PRJ-92 tripwire. cloudflare-worker/worker.js (single-file Cloudflare deploy)
// and src/dashboard/routes/updates.js (dashboard) intentionally carry
// independent copies of the release-parsing helpers, and
// scripts/publish-release.mjs writes the tags/asset names they must both
// read. If one copy is edited without the others, this file fails.

const SHARED_FUNCTION_NAMES = [
  'parseReleaseTag',
  'isTagApplicable',
  'compareVersions',
  'pickReleaseForPlatform',
  'assetForPlatform',
];

function extractTopLevelFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  if (start === -1) return null;
  const end = source.indexOf('\n}', start);
  if (end === -1) return null;
  return source.slice(start, end + 2);
}

function normalizeBody(body) {
  return body
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|\s)\/\/[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('release parsing stays in sync across worker, dashboard and publish script', () => {
  const workerSource = readFileSync(WORKER_FILE, 'utf8');
  const updatesSource = readFileSync(path.join(HERE, 'updates.js'), 'utf8');
  const publishSource = readFileSync(PUBLISH_FILE, 'utf8');

  it.each(SHARED_FUNCTION_NAMES)('%s is identical in worker.js and routes/updates.js', (name) => {
    const fromWorker = extractTopLevelFunction(workerSource, name);
    const fromUpdates = extractTopLevelFunction(updatesSource, name);
    expect(fromWorker, `cloudflare-worker/worker.js no longer defines ${name}`).not.toBeNull();
    expect(fromUpdates, `src/dashboard/routes/updates.js no longer defines ${name}`).not.toBeNull();
    expect(normalizeBody(fromUpdates)).toBe(normalizeBody(fromWorker));
  });

  it('artifactName agrees with scripts/publish-release.mjs on publishable versions', () => {
    const fromWorker = extractTopLevelFunction(workerSource, 'artifactName');
    const fromPublish = extractTopLevelFunction(publishSource, 'artifactName');
    expect(fromWorker, 'cloudflare-worker/worker.js no longer defines artifactName').not.toBeNull();
    expect(fromPublish, 'scripts/publish-release.mjs no longer defines artifactName').not.toBeNull();
    // The bodies are intentionally different: publish-release.mjs validates the
    // version before stamping (writer-side guard, publish-release.mjs:133),
    // the worker copy trusts tags it already parsed. Pin the shared contract
    // instead: for every version the publish script can emit, both copies
    // must stamp the exact same asset name.
    const plans = [
      ...publish.selectReleases({ pcVersion: '1.0.24', mobileVersion: '1.0.24', scope: 'all' }),
      ...publish.selectReleases({ pcVersion: '1.0.24', mobileVersion: '1.0.23', scope: 'all' }),
    ];
    for (const plan of plans) {
      for (const platform of plan.platforms) {
        expect(worker.artifactName(platform, plan.version))
          .toBe(publish.artifactName(platform, plan.version));
      }
    }
  });

  it('both parseReleaseTag copies agree on the tags publish-release.mjs emits', () => {
    const plans = [
      ...publish.selectReleases({ pcVersion: '1.0.24', mobileVersion: '1.0.24', scope: 'all' }),
      ...publish.selectReleases({ pcVersion: '1.0.24', mobileVersion: '1.0.23', scope: 'all' }),
      ...publish.selectReleases({ pcVersion: '1.0.25', mobileVersion: '1.0.25', scope: 'pc' }),
      ...publish.selectReleases({ pcVersion: '1.0.25', mobileVersion: '1.0.25', scope: 'mobile' }),
    ];

    expect(plans.length).toBeGreaterThanOrEqual(3);

    for (const plan of plans) {
      const fromWorker = worker.parseReleaseTag(plan.tag);
      const fromUpdates = updates.parseReleaseTag(plan.tag);
      expect(fromWorker, `both parsers must accept the publishable tag ${plan.tag}`).not.toBeNull();
      expect(fromUpdates, `worker.js cannot parse the tag publish-release.mjs writes: ${plan.tag}`).toEqual(fromWorker);
      for (const platform of plan.platforms) {
        expect(worker.isTagApplicable(fromWorker, platform), `worker isTagApplicable must accept ${plan.tag} for ${platform}`).toBe(true);
        expect(updates.isTagApplicable(fromUpdates, platform), `updates isTagApplicable must accept ${plan.tag} for ${platform}`).toBe(true);
      }
    }
  });

  it('the asset name publish-release.mjs stamps is the asset both pickers select', () => {
    const releases = [
      { tag_name: 'v1.0.24', draft: false, prerelease: false, assets: [
        { name: 'MoonStomper-Setup-1.0.24.exe' },
        { name: 'MoonStomper-1.0.24.apk' },
        { name: 'MoonStomperChat-Setup (webpage based).exe' },
      ] },
      { tag_name: 'pc-v1.0.24', draft: false, prerelease: false, assets: [
        { name: 'MoonStomper-Setup-1.0.24.exe' },
      ] },
      { tag_name: 'mobile-v1.0.23', draft: false, prerelease: false, assets: [
        { name: 'MoonStomper-1.0.23.apk' },
      ] },
    ];

    for (const platform of ['pc', 'mobile']) {
      const pickedWorker = worker.pickReleaseForPlatform(releases, platform);
      const pickedUpdates = updates.pickReleaseForPlatform(releases, platform);
      expect(pickedWorker, `both pickers must find a ${platform} release`).not.toBeNull();
      expect(pickedUpdates).toEqual(pickedWorker);
      const expectedName = worker.artifactName(platform, pickedWorker.version);
      expect(pickedWorker.asset.name).toBe(expectedName);
    }

    // The picker skips legacy webpage-shell assets in favour of the stamped name.
    expect(worker.assetForPlatform(releases[0], 'pc').name).toBe('MoonStomper-Setup-1.0.24.exe');
    expect(updates.assetForPlatform(releases[0], 'pc').name).toBe('MoonStomper-Setup-1.0.24.exe');
  });

  it('both compareVersions copies rank versions identically', () => {
    const pairs = [
      ['1.0.24', '1.0.23'],
      ['v1.0.24', '1.0.24'],
      ['pc-v1.0.25', 'mobile-v1.0.24'],
      ['1.10.0', '1.9.9'],
      ['1.0.24', '1.0.24'],
    ];
    for (const [a, b] of pairs) {
      expect(worker.compareVersions(a, b)).toBe(updates.compareVersions(a, b));
    }
  });
});
