import { describe, it, expect, vi, beforeEach } from 'vitest';

const { ghGet } = vi.hoisted(() => ({ ghGet: vi.fn() }));

vi.mock('node:https', () => ({
  default: { get: ghGet },
  get: ghGet,
}));

const {
  registerUpdateRoutes,
  parseReleaseTag,
  normalizePlatform,
  isTagApplicable,
  pickReleaseForPlatform,
  compareVersions,
  shaForAsset,
} = await import('./updates.js');

const exe = (size = 111) => ({ name: 'MoonStomper-Setup.exe', size });
const apk = (size = 222) => ({ name: 'MoonStomper.apk', size });

function release(tag, assets, extra = {}) {
  return {
    tag_name: tag,
    name: tag,
    body: `notes for ${tag}`,
    published_at: '2026-11-27T00:00:00Z',
    draft: false,
    prerelease: false,
    assets,
    ...extra,
  };
}


function answerWith(body) {
  ghGet.mockImplementation((_target, callback) => {
    const resolved = typeof body === 'function' ? body(String(_target)) : body;
    const listeners = {};
    const response = {
      on(event, handler) {
        listeners[event] = handler;
        return response;
      },
    };
    callback(response);
    queueMicrotask(() => {
      if (resolved !== undefined) listeners.data?.(JSON.stringify(resolved));
      listeners.end?.();
    });
    return { on() {} };
  });
}

beforeEach(() => {
  ghGet.mockReset();
});

describe('parseReleaseTag', () => {
  it('accepts plain and platform-prefixed tags', () => {
    expect(parseReleaseTag('v1.0.24')).toEqual({ platform: null, version: '1.0.24' });
    expect(parseReleaseTag('1.0.24')).toEqual({ platform: null, version: '1.0.24' });
    expect(parseReleaseTag('pc-v1.0.24')).toEqual({ platform: 'pc', version: '1.0.24' });
    expect(parseReleaseTag('mobile-v1.0.23')).toEqual({ platform: 'mobile', version: '1.0.23' });
    expect(parseReleaseTag('MOBILE-V1.0.23')).toEqual({ platform: 'mobile', version: '1.0.23' });
  });

  it('rejects anything that is not a release version', () => {
    for (const bad of ['', 'nightly', 'v1.0', 'v1.0.24-mobile', 'release-1.0.24', 'v1.0.24-rc1', null, undefined, 42]) {
      expect(parseReleaseTag(bad), String(bad)).toBeNull();
    }
  });
});

describe('platform applicability', () => {
  it('applies platform tags only to that platform and plain tags to both', () => {
    expect(isTagApplicable(parseReleaseTag('pc-v1.0.24'), 'windows')).toBe(true);
    expect(isTagApplicable(parseReleaseTag('pc-v1.0.24'), 'android')).toBe(false);
    expect(isTagApplicable(parseReleaseTag('mobile-v1.0.23'), 'android')).toBe(true);
    expect(isTagApplicable(parseReleaseTag('mobile-v1.0.23'), 'windows')).toBe(false);
    expect(isTagApplicable(parseReleaseTag('v1.0.23'), 'windows')).toBe(true);
    expect(isTagApplicable(parseReleaseTag('v1.0.23'), 'android')).toBe(true);
  });

  it('normalises platform aliases', () => {
    expect(normalizePlatform('windows')).toBe('pc');
    expect(normalizePlatform('win32')).toBe('pc');
    expect(normalizePlatform('android')).toBe('mobile');
    expect(normalizePlatform(undefined)).toBe('pc');
  });
});

describe('shaForAsset', () => {
  const APK_SHA = 'b13d4b9bc2d604787155d65093453cbd846ff85f32675ed5e1def40439dec6ad';
  const EXE_SHA = '36b9d8aa83dcfda6e22fa8a62bb33fe074d877e63141869a3523a4b2369cd8bb';
  const multiBody = [
    '**Platform:** Desktop (Windows) + Mobile (Android)',
    '',
    '**Assets**',
    '- `MoonStomper-1.0.25.apk` (96.5 MB)',
    `  SHA-256: \`${APK_SHA}\``,
    '- `MoonStomper-Setup-1.0.25.exe` (24.4 MB)',
    `  SHA-256: \`${EXE_SHA}\``,
  ].join('\n');

  it('returns the digest that belongs to the requested asset, not the first one listed', () => {
    expect(shaForAsset(multiBody, 'MoonStomper-Setup-1.0.25.exe')).toBe(EXE_SHA);
    expect(shaForAsset(multiBody, 'MoonStomper-1.0.25.apk')).toBe(APK_SHA);
  });

  it('still resolves a body that carries only one digest', () => {
    expect(shaForAsset(`- \`MoonStomper-1.0.25.apk\` (96.5 MB)\n  SHA-256: \`${APK_SHA}\``, 'MoonStomper-1.0.25.apk')).toBe(APK_SHA);
  });

  it('refuses to guess when several digests exist and none match the asset', () => {
    expect(shaForAsset(multiBody, 'MoonStomper-9.9.9.apk')).toBeNull();
    expect(shaForAsset('', 'MoonStomper-1.0.25.apk')).toBeNull();
    expect(shaForAsset(multiBody, undefined)).toBeNull();
  });
});

describe('pickReleaseForPlatform', () => {
  const releases = [
    release('mobile-v1.0.25', [apk(250)]),
    release('pc-v1.0.24', [exe(240)]),
    release('v1.0.23', [exe(230), apk(231)]),
  ];

  it('never lets a newer mobile-only release satisfy a desktop check', () => {
    const picked = pickReleaseForPlatform(releases, 'windows');
    expect(picked.version).toBe('1.0.24');
    expect(picked.asset.size).toBe(240);
  });

  it('and never lets a newer desktop release satisfy a mobile check', () => {
    const picked = pickReleaseForPlatform(releases, 'android');
    expect(picked.version).toBe('1.0.25');
    expect(picked.asset.size).toBe(250);
  });

  it('accepts a legacy plain-v release for both platforms', () => {
    const legacyOnly = [release('v1.0.23', [exe(230), apk(231)])];
    expect(pickReleaseForPlatform(legacyOnly, 'windows').version).toBe('1.0.23');
    expect(pickReleaseForPlatform(legacyOnly, 'android').version).toBe('1.0.23');
  });

  it('skips drafts, prereleases and releases with no asset for the platform', () => {
    const list = [
      release('pc-v1.0.26', [exe(260)], { draft: true }),
      release('pc-v1.0.25', [exe(250)], { prerelease: true }),
      release('pc-v1.0.24', [apk(240)]),
      release('pc-v1.0.23', [exe(230)]),
    ];
    expect(pickReleaseForPlatform(list, 'windows').version).toBe('1.0.23');
  });

  it('compares versions numerically, not as strings', () => {
    const list = [release('pc-v1.0.9', [exe()]), release('pc-v1.0.10', [exe()])];
    expect(pickReleaseForPlatform(list, 'windows').version).toBe('1.0.10');
    expect(compareVersions('1.0.10', '1.0.9')).toBe(1);
    expect(compareVersions('pc-v1.0.10', '1.0.10')).toBe(0);
  });
});

describe('GET /api/version/check', () => {
  const releases = [
    release('mobile-v1.0.25', [apk(250)]),
    release('pc-v1.0.24', [exe(240)]),
    release('v1.0.23', [exe(230), apk(231)]),
  ];

  function bootRoute() {
    const routes = {};
    registerUpdateRoutes({ get: (route, handler) => { routes[route] = handler; } });
    return routes['/api/version/check'];
  }

  it('answers a desktop client with the desktop release, not the newest mobile one', async () => {
    answerWith(releases);
    const handler = bootRoute();
    const res = { json: vi.fn() };

    await handler({ query: { platform: 'windows', currentVersion: '1.0.23', force: '1' } }, res);

    const payload = res.json.mock.calls[0][0];
    expect(payload.latestVersion).toBe('1.0.24');
    expect(payload.updateAvailable).toBe(true);
    expect(payload.fileSize).toBe(240);
    expect(payload.releaseNotes).toBe('notes for pc-v1.0.24');
    expect(payload.downloadUrl).toMatch(/\/pc$/);
  });

  it('answers an android client with the mobile release', async () => {
    answerWith(releases);
    const handler = bootRoute();
    const res = { json: vi.fn() };

    await handler({ query: { platform: 'android', currentVersion: '1.0.23', force: '1' } }, res);

    const payload = res.json.mock.calls[0][0];
    expect(payload.latestVersion).toBe('1.0.25');
    expect(payload.fileSize).toBe(250);
    expect(payload.downloadUrl).toMatch(/\/mobile$/);
  });

  it('reports the digest of the asset each platform actually downloads', async () => {
    const apkSha = 'a'.repeat(64);
    const exeSha = 'b'.repeat(64);
    const body = [
      '**Assets**',
      '- `MoonStomper.apk` (222 MB)',
      `  SHA-256: \`${apkSha}\``,
      '- `MoonStomper-Setup.exe` (111 MB)',
      `  SHA-256: \`${exeSha}\``,
    ].join('\n');
    answerWith([release('v1.0.25', [apk(222), exe(111)], { body })]);

    const handler = bootRoute();

    const desktop = { json: vi.fn() };
    await handler({ query: { platform: 'windows', currentVersion: '1.0.24', force: '1' } }, desktop);
    expect(desktop.json.mock.calls[0][0].sha256).toBe(exeSha);

    const mobile = { json: vi.fn() };
    await handler({ query: { platform: 'android', currentVersion: '1.0.24', force: '1' } }, mobile);
    expect(mobile.json.mock.calls[0][0].sha256).toBe(apkSha);
  });

  it('enriches differential patch/Velopack metadata and mandatory update flags dynamically', async () => {
    const apkSha = 'a'.repeat(64);
    const patchSha = 'c'.repeat(64);
    const fullNupkgSha = 'd'.repeat(64);
    const deltaNupkgSha = 'e'.repeat(64);

    const mobileBody = [
      '[MANDATORY]',
      'Min-Supported-Version: 1.0.25',
      `- \`MoonStomper-1.0.31.apk\` (95 MB)`,
      `  SHA-256: \`${apkSha}\``,
      `- \`MoonStomper-1.0.30-to-1.0.31.bsdiff\` (4 MB)`,
      `  SHA-256: \`${patchSha}\``,
    ].join('\n');

    const pcBody = [
      `- \`MoonStomper-win-Setup.exe\` (25 MB)`,
      `  SHA-256: \`${'f'.repeat(64)}\``,
      `- \`MoonStomper-1.0.31-full.nupkg\` (25 MB)`,
      `  SHA-256: \`${fullNupkgSha}\``,
      `- \`MoonStomper-1.0.31-delta.nupkg\` (1 MB)`,
      `  SHA-256: \`${deltaNupkgSha}\``,
    ].join('\n');

    answerWith([
      release('mobile-v1.0.31', [
        { name: 'MoonStomper-1.0.31.apk', size: 95000000 },
        { name: 'MoonStomper-1.0.30-to-1.0.31.bsdiff', size: 4000000 },
      ], { body: mobileBody }),
      release('pc-v1.0.31', [
        { name: 'MoonStomper-win-Setup.exe', size: 25000000 },
        { name: 'MoonStomper-1.0.31-full.nupkg', size: 25000000 },
        { name: 'MoonStomper-1.0.31-delta.nupkg', size: 1000000 },
      ], { body: pcBody }),
    ]);

    const handler = bootRoute();

    const mobileRes = { json: vi.fn() };
    await handler({ query: { platform: 'android', currentVersion: '1.0.30', force: '1' } }, mobileRes);
    const mobilePayload = mobileRes.json.mock.calls[0][0];
    expect(mobilePayload.isMandatory).toBe(true);
    expect(mobilePayload.minSupportedVersion).toBe('1.0.25');
    expect(mobilePayload.differential.engine).toBe('bsdiff4');
    expect(mobilePayload.differential.patches).toHaveLength(1);
    expect(mobilePayload.differential.patches[0].fromVersion).toBe('1.0.30');
    expect(mobilePayload.differential.patches[0].sha256).toBe(patchSha);

    const pcRes = { json: vi.fn() };
    await handler({ query: { platform: 'windows', currentVersion: '1.0.30', force: '1' } }, pcRes);
    const pcPayload = pcRes.json.mock.calls[0][0];
    expect(pcPayload.differential.engine).toBe('velopack');
    expect(pcPayload.differential.velopackAssets).toHaveLength(2);
    expect(pcPayload.differential.fullPackage.SHA256).toBe(fullNupkgSha);
  });

  it('says the server could not be reached instead of offering a version nobody confirmed', async () => {
    // GitHub and the worker both answer without a usable release.
    answerWith({ message: 'Not Found' });
    const handlers = {};
    registerUpdateRoutes({ get: (route, handler) => { handlers[route] = handler; } });
    let body = null;
    await handlers['/api/version/check'](
      { query: { platform: 'android', currentVersion: '0.0.1', force: '1' } },
      { json: (sent) => { body = sent; } },
    );
    expect(body).toMatchObject({ updateAvailable: false, latestVersion: '0.0.1' });
    expect(body.error).toMatch(/could not reach/i);
  });

  it('builds differential metadata from the worker fallback when the GitHub API pickup fails', async () => {
    // Regression: in production the GitHub API call can fail (private repo,
    // no effective token on the host). The manifest then advertised
    // latestVersion correctly but differential stayed null, so Android and
    // Windows clients always planned full downloads despite published
    // patches/deltas. The worker manifests must fill the gap.
    const apkSha = 'a'.repeat(64);
    const patchSha = 'c'.repeat(64);
    const fullNupkgSha = 'd'.repeat(64);
    const certSha = 'e'.repeat(64);

    const mobileBody = [
      `- \`MoonStomper-1.0.31.apk\` (95 MB)`,
      `  SHA-256: \`${apkSha}\``,
    ].join('\n');
    const pcBody = [
      `- \`MoonStomper-win-Setup.exe\` (25 MB)`,
      `  SHA-256: \`${'f'.repeat(64)}\``,
      `- \`MoonStomper-1.0.31-full.nupkg\` (25 MB)`,
      `  SHA-256: \`${fullNupkgSha}\``,
    ].join('\n');

    const workerMobile = {
      tag: 'v1.0.31', version: '1.0.31', platform: 'mobile', body: mobileBody,
      assets: [{ name: 'MoonStomper-1.0.31.apk', size: 95000000 }],
    };
    const workerPc = {
      tag: 'v1.0.31', version: '1.0.31', platform: 'pc', body: pcBody,
      assets: [
        { name: 'MoonStomper-win-Setup.exe', size: 25000000 },
        { name: 'MoonStomper-1.0.31-full.nupkg', size: 25000000 },
        { name: 'MoonStomper-1.0.31-delta.nupkg', size: 1000000 },
      ],
    };
    const androidManifest = {
      latestVersion: '1.0.31',
      versionCode: 10159,
      packageId: 'com.moonstomper.chat',
      signingCertSha256: certSha,
      full: { version: '1.0.31', fileName: 'MoonStomper-1.0.31.apk', size: 95000000, sha256: apkSha },
      patches: [{
        fromVersion: '1.0.30', toVersion: '1.0.31',
        fileName: 'MoonStomper-1.0.30-to-1.0.31.bsdiff',
        size: 4000000, sha256: patchSha, targetSha256: apkSha,
      }],
    };
    const winFeed = {
      Assets: [
        { PackageId: 'MoonStomper', Version: '1.0.31', Type: 'Full', FileName: 'MoonStomper-1.0.31-full.nupkg', Size: 25000000, SHA256: fullNupkgSha },
        { PackageId: 'MoonStomper', Version: '1.0.31', Type: 'Delta', FileName: 'MoonStomper-1.0.31-delta.nupkg', Size: 1000000, SHA256: '0'.repeat(64) },
      ],
    };

    answerWith((target) => {
      if (target.includes('api.github.com')) return { message: 'Not Found' };
      if (target.includes('/version?platform=mobile')) return workerMobile;
      if (target.includes('/version?platform=pc')) return workerPc;
      if (target.includes('/android/manifest.json')) return androidManifest;
      if (target.includes('/windows/releases.win.json')) return winFeed;
      return undefined;
    });

    const handler = bootRoute();

    const mobileRes = { json: vi.fn() };
    await handler({ query: { platform: 'android', currentVersion: '1.0.30', force: '1' } }, mobileRes);
    const mobilePayload = mobileRes.json.mock.calls[0][0];
    expect(mobilePayload.latestVersion).toBe('1.0.31');
    expect(mobilePayload.differential).not.toBeNull();
    expect(mobilePayload.differential.engine).toBe('bsdiff4');
    expect(mobilePayload.differential.patches).toHaveLength(1);
    expect(mobilePayload.differential.patches[0].fromVersion).toBe('1.0.30');
    expect(mobilePayload.differential.patches[0].url).toContain('/android/patches/MoonStomper-1.0.30-to-1.0.31.bsdiff');
    expect(mobilePayload.differential.full.url).toContain('/android/apks/MoonStomper-1.0.31.apk');

    const pcRes = { json: vi.fn() };
    await handler({ query: { platform: 'windows', currentVersion: '1.0.30', force: '1' } }, pcRes);
    const pcPayload = pcRes.json.mock.calls[0][0];
    expect(pcPayload.differential).not.toBeNull();
    expect(pcPayload.differential.engine).toBe('velopack');
    expect(pcPayload.differential.velopackAssets).toHaveLength(2);
    expect(pcPayload.differential.fullPackage.SHA256).toBe(fullNupkgSha);
    expect(pcPayload.differential.velopackAssets[0].url).toContain('/windows/packages/MoonStomper-1.0.31-full.nupkg');
  });
});
