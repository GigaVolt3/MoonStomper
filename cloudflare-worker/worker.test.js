import test from 'node:test';
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';

import worker, {
  parseReleaseTag,
  normalizePlatform,
  isTagApplicable,
  artifactName,
  assetForVersion,
  parseVersion,
  parseReleasePin,
  resolveInstallerAsset,
  matchInstallerRoute,
  matchUpdateGatewayRoute,
  isValidAssetSegment,
  isVersionedImmutableFilename,
  buildAndroidManifestPayload,
  buildWindowsFeedPayload,
  pickReleaseForPlatform,
  pickHighestRelease,
  compareVersions,
  handleMediaDelivery,
  verifyMediaSignature,
  fetchWithTimeout,
  isGitHubStorageUrl,
} from './worker.js';

import {
  artifactName as publisherArtifactName,
  assetBlock,
  selectReleases,
} from '../scripts/publish-release.mjs';

const exe = (version = '1.0.24', size = 111) => ({ name: `MoonStomper-Setup-${version}.exe`, size });
const apk = (version = '1.0.23', size = 222) => ({ name: `MoonStomper-${version}.apk`, size });
const release = (tag, assets, extra = {}) => ({
  tag_name: tag,
  name: tag,
  body: `notes for ${tag}`,
  published_at: '2026-11-27T00:00:00Z',
  draft: false,
  prerelease: false,
  assets,
  ...extra,
});

test('parseReleaseTag strips pc-/mobile- prefixes and a leading v', () => {
  assert.deepEqual(parseReleaseTag('v1.0.24'), { platform: null, version: '1.0.24' });
  assert.deepEqual(parseReleaseTag('pc-v1.0.24'), { platform: 'pc', version: '1.0.24' });
  assert.deepEqual(parseReleaseTag('mobile-v1.0.23'), { platform: 'mobile', version: '1.0.23' });
  assert.equal(parseReleaseTag('garbage'), null);
  assert.equal(parseReleaseTag(''), null);
});

test('platform tags only apply to their own platform; plain tags apply to both', () => {
  assert.equal(isTagApplicable(parseReleaseTag('pc-v1.0.24'), 'pc'), true);
  assert.equal(isTagApplicable(parseReleaseTag('pc-v1.0.24'), 'mobile'), false);
  assert.equal(isTagApplicable(parseReleaseTag('mobile-v1.0.23'), 'mobile'), true);
  assert.equal(isTagApplicable(parseReleaseTag('mobile-v1.0.23'), 'windows'), false);
  assert.equal(isTagApplicable(parseReleaseTag('v1.0.24'), 'pc'), true);
  assert.equal(isTagApplicable(parseReleaseTag('v1.0.24'), 'android'), true);
  assert.equal(normalizePlatform('windows'), 'pc');
  assert.equal(normalizePlatform('android'), 'mobile');
});

test('a newer mobile-only release is not served to /pc and vice versa', () => {
  const releases = [
    release('mobile-v1.0.25', [apk('1.0.25', 250)]),
    release('pc-v1.0.24', [exe('1.0.24', 240)]),
    release('v1.0.23', [exe('1.0.23', 230), apk('1.0.23', 231)]),
  ];

  const desktop = pickReleaseForPlatform(releases, 'pc');
  assert.equal(desktop.version, '1.0.24');
  assert.equal(desktop.asset.name, 'MoonStomper-Setup-1.0.24.exe');

  const mobile = pickReleaseForPlatform(releases, 'mobile');
  assert.equal(mobile.version, '1.0.25');
  assert.equal(mobile.asset.name, 'MoonStomper-1.0.25.apk');
});

test('the /version fallback returns a bare version, not the prefixed tag', () => {
  const releases = [
    release('mobile-v1.0.25', [apk('1.0.25', 250)]),
    release('pc-v1.0.24', [exe('1.0.24', 240)]),
  ];

  const highest = pickHighestRelease(releases);
  assert.equal(highest.version, '1.0.25');
  assert.equal(highest.platform, 'mobile');
  assert.doesNotMatch(highest.version, /^(pc|mobile)-/);

  const desktop = pickReleaseForPlatform(releases, 'pc');
  assert.equal(desktop.version, '1.0.24');
  assert.doesNotMatch(desktop.version, /^(pc|mobile)-/);
});

test('legacy plain-v releases still serve both routes', () => {
  const releases = [release('v1.0.23', [exe('1.0.23', 230), apk('1.0.23', 231)])];
  assert.equal(pickReleaseForPlatform(releases, 'pc').version, '1.0.23');
  assert.equal(pickReleaseForPlatform(releases, 'mobile').version, '1.0.23');
});

test('drafts, prereleases and asset-less releases are skipped', () => {
  const releases = [
    release('pc-v1.0.26', [exe('1.0.26', 260)], { draft: true }),
    release('pc-v1.0.25', [exe('1.0.25', 250)], { prerelease: true }),
    release('pc-v1.0.24', [apk('1.0.24', 240)]),
    release('pc-v1.0.23', [exe('1.0.23', 230)]),
  ];
  assert.equal(pickReleaseForPlatform(releases, 'pc').version, '1.0.23');
});

test('versions compare numerically', () => {
  assert.equal(compareVersions('1.0.10', '1.0.9'), 1);
  assert.equal(compareVersions('pc-v1.0.10', '1.0.10'), 0);
  assert.equal(compareVersions('1.0.9', '1.0.10'), -1);
  const releases = [release('pc-v1.0.9', [exe('1.0.9')]), release('pc-v1.0.10', [exe('1.0.10')])];
  assert.equal(pickReleaseForPlatform(releases, 'pc').version, '1.0.10');
});



test('asset names carry the version for both platforms, including a suffix', () => {
  assert.equal(artifactName('pc', '1.0.24'), 'MoonStomper-Setup-1.0.24.exe');
  assert.equal(artifactName('mobile', '1.0.23'), 'MoonStomper-1.0.23.apk');
  assert.equal(artifactName('mobile', '1.0.24-beta.1'), 'MoonStomper-1.0.24-beta.1.apk');
  assert.equal(artifactName('pc', '1.0.24-rc.2+build.7'), 'MoonStomper-Setup-1.0.24-rc.2+build.7.exe');
  assert.throws(() => artifactName('ios', '1.0.24'));
});

test('the publisher and the Worker derive the same name', () => {
  for (const platform of ['pc', 'mobile']) {
    for (const version of ['1.0.23', '1.0.24', '2.0.0-beta.1']) {
      assert.equal(artifactName(platform, version), publisherArtifactName(platform, version));
    }
  }
});

test('two different versions can never produce the same filename', () => {
  const versions = ['1.0.9', '1.0.10', '1.0.23', '1.0.24', '1.0.24-beta.1', '1.0.25'];
  for (const platform of ['pc', 'mobile']) {
    const names = versions.map((version) => artifactName(platform, version));
    assert.equal(new Set(names).size, names.length);


    const crossPlatform = names.concat(versions.map((version) => artifactName(
      platform === 'pc' ? 'mobile' : 'pc', version)));
    assert.equal(new Set(crossPlatform).size, crossPlatform.length);
  }


  const tags = ['pc', 'mobile'].flatMap((scope) => selectReleases({
    pcVersion: '1.0.23', mobileVersion: '1.0.23', scope,
  }).map((r) => r.tag));
  assert.equal(new Set(tags).size, tags.length);
});

test('assetForVersion prefers the versioned name and tolerates legacy names', () => {
  const mixed = release('pc-v1.0.24', [
    { name: 'MoonStomper-Setup.exe', size: 1 },
    { name: 'MoonStomper-Setup-1.0.24.exe', size: 2 },
  ]);
  assert.equal(assetForVersion(mixed, 'pc', '1.0.24').size, 2);

  const legacy = release('v1.0.23', [{ name: 'MoonStomper-Setup.exe', size: 3 }]);
  assert.equal(assetForVersion(legacy, 'pc', '1.0.23').size, 3);

  const none = release('pc-v1.0.24', [{ name: 'MoonStomper-1.0.24.apk', size: 4 }]);
  assert.equal(assetForVersion(none, 'pc', '1.0.24'), null);
});

test('release notes name each versioned file with its own digest', () => {
  const block = assetBlock([
    { name: 'MoonStomper-Setup-1.0.24.exe', size: 25473024, sha256: 'a'.repeat(64) },
    { name: 'MoonStomper-1.0.23.apk', size: 100998708, sha256: 'b'.repeat(64) },
  ]);

  assert.match(block, /`MoonStomper-Setup-1\.0\.24\.exe`/);
  assert.match(block, /`MoonStomper-1\.0\.23\.apk`/);
  assert.match(block, /SHA-256: `a{64}`/);
  assert.match(block, /SHA-256: `b{64}`/);
  assert.ok(block.indexOf('MoonStomper-Setup-1.0.24.exe') < block.indexOf('a'.repeat(64)));
});



const catalogue = [
  release('mobile-v1.0.25', [apk('1.0.25', 250)]),
  release('pc-v1.0.24', [exe('1.0.24', 240)]),
  release('pc-v1.0.23', [exe('1.0.23', 230)]),
  release('v1.0.22', [exe('1.0.22', 220), apk('1.0.22', 221)]),
];

test('an explicit version resolves exactly that release', () => {
  const rolledBack = resolveInstallerAsset(catalogue, 'pc', '1.0.23');
  assert.equal(rolledBack.version, '1.0.23');
  assert.equal(rolledBack.asset.name, 'MoonStomper-Setup-1.0.23.exe');

  const latest = resolveInstallerAsset(catalogue, 'pc', 'pc-v1.0.24');
  assert.equal(latest.version, '1.0.24');

  const mobile = resolveInstallerAsset(catalogue, 'mobile', '1.0.22');
  assert.equal(mobile.version, '1.0.22');
  assert.equal(mobile.asset.name, 'MoonStomper-1.0.22.apk');
});

test('a version with no build 404s instead of falling through', () => {
  const missing = resolveInstallerAsset(catalogue, 'pc', '1.0.99');
  assert.match(missing.error, /No published pc release for version 1\.0\.99/);

  const wrongPlatform = resolveInstallerAsset(catalogue, 'pc', '1.0.25');
  assert.match(wrongPlatform.error, /No published pc release for version 1\.0\.25/);

  const garbage = resolveInstallerAsset(catalogue, 'pc', 'latest');
  assert.match(garbage.error, /Invalid version/);
});

test('a rollback pin serves the pinned older version, not the newest', () => {
  const pinned = resolveInstallerAsset(catalogue, 'pc', null, '1.0.23');
  assert.equal(pinned.version, '1.0.23');
  assert.equal(pinned.asset.size, 230);

  const pinnedMobile = resolveInstallerAsset(catalogue, 'mobile', null, '1.0.22');
  assert.equal(pinnedMobile.version, '1.0.22');

  const badPin = resolveInstallerAsset(catalogue, 'pc', null, '0.9.0');
  assert.match(badPin.error, /No published pc release for version 0\.9\.0/);


  const override = resolveInstallerAsset(catalogue, 'pc', '1.0.24', '1.0.23');
  assert.equal(override.version, '1.0.24');
});

test('with no version and no pin the highest applicable release wins', () => {
  assert.equal(resolveInstallerAsset(catalogue, 'pc').version, '1.0.24');
  assert.equal(resolveInstallerAsset(catalogue, 'mobile').version, '1.0.25');
});

test('RELEASE_PIN accepts JSON and the compact form, and ignores junk', () => {
  assert.deepEqual(parseReleasePin('{"pc":"1.0.23","mobile":"1.0.22"}'), { pc: '1.0.23', mobile: '1.0.22' });
  assert.deepEqual(parseReleasePin('pc=1.0.23,mobile=1.0.22'), { pc: '1.0.23', mobile: '1.0.22' });
  assert.deepEqual(parseReleasePin('pc: 1.0.23'), { pc: '1.0.23' });
  assert.deepEqual(parseReleasePin('{"pc":"nonsense"}'), {});
  assert.deepEqual(parseReleasePin('{not json'), {});
  assert.deepEqual(parseReleasePin(''), {});
  assert.deepEqual(parseReleasePin(undefined), {});
});

test('parseVersion accepts the tag/version shapes it may be handed', () => {
  assert.deepEqual(parseVersion('1.0.24'), { version: '1.0.24' });
  assert.deepEqual(parseVersion('v1.0.24'), { version: '1.0.24' });
  assert.deepEqual(parseVersion('pc-v1.0.24'), { version: '1.0.24' });
  assert.equal(parseVersion('1.0'), null);
  assert.equal(parseVersion(''), null);
  assert.equal(parseVersion(null), null);
});

test('installer routes accept the stable, sub-path and query shapes', () => {
  const url = (search = '') => new URL(`https://example.test/pc${search}`);

  assert.deepEqual(matchInstallerRoute('/pc', url()), { platform: 'pc', version: null });
  assert.deepEqual(matchInstallerRoute('/mobile', url()), { platform: 'mobile', version: null });
  assert.deepEqual(matchInstallerRoute('/pc/1.0.23', url()), { platform: 'pc', version: '1.0.23' });
  assert.deepEqual(matchInstallerRoute('/mobile/1.0.23/', url()), { platform: 'mobile', version: '1.0.23' });
  assert.deepEqual(matchInstallerRoute('/pc', url('?v=1.0.23')), { platform: 'pc', version: '1.0.23' });
  assert.deepEqual(matchInstallerRoute('/pc', url('?version=1.0.23')), { platform: 'pc', version: '1.0.23' });
  assert.equal(matchInstallerRoute('/pcs', url()), null);
  assert.equal(matchInstallerRoute('/version', url()), null);
});

test('private media fails closed (503) when MEDIA_PROXY_SIGNING_SECRET is unset', async () => {
  const originalCaches = globalThis.caches;
  globalThis.caches = { default: { match: async () => null } };
  try {
    const res = await handleMediaDelivery(
      new Request('https://example.test/v1/media/abc?token=whatever'),
      {},
      null,
      'abc'
    );
    assert.equal(res.status, 503);
    const body = JSON.parse(await res.text());
    assert.match(body.error, /MEDIA_PROXY_SIGNING_SECRET/);
  } finally {
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('a private file is refused without a token, whichever part of its name is in the address', async () => {
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  const id = 'm_1700000000000_a1b2c3d4e5f6';
  const release = [{ assets: [
    { name: `${id}__private__photo.png`, url: 'https://api.github.com/asset/1', content_type: 'image/png' },
    { name: 'm_1700000000001_ffffffffffff__open.png', url: 'https://api.github.com/asset/2', content_type: 'image/png' },
  ] }];
  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async (url) => (String(url).includes('/releases?')
    ? new Response(JSON.stringify(release), { status: 200 })
    : new Response('bytes', { status: 200 }));
  const ctx = { waitUntil() {} };
  const get = (mediaId) => handleMediaDelivery(new Request(`https://example.test/v1/media/${mediaId}`), {}, ctx, mediaId);
  try {
    for (const address of [id, `${id}__private`, `${id}__private__photo.png`]) {
      const res = await get(address);
      assert.equal(res.status, 403, address);
      assert.equal(res.headers.get('Cache-Control'), 'no-store');
    }
    assert.equal((await get('m_1700000000001_ffffffffffff')).status, 200);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('a half-written percent code in the address is answered, not thrown', async () => {
  const res = await worker.fetch(new Request('https://example.test/v1/media/%E0%A4%A'), {}, { waitUntil() {} });
  assert.equal(res.status, 400);
  assert.deepEqual(matchInstallerRoute('/pc/%E0%A4%A', new URL('https://example.test/pc/x')), { platform: 'pc', version: null });
});

test('verifyMediaSignature: valid token passes; wrong-length, malformed and wrong-secret tokens fail', async () => {
  const secret = 'test-signing-secret';
  const mediaId = 'media-abc';
  const userId = 'user-1';
  const exp = String(Math.floor(Date.now() / 1000) + 3600);
  const payload = `${mediaId}:${userId}:${exp}`;
  const hmac = nodeCrypto.createHmac('sha256', secret).update(payload).digest('hex');
  const token = Buffer.from(`${payload}:${hmac}`).toString('base64url');

  assert.equal(await verifyMediaSignature(mediaId, token, secret), true);
  assert.equal(await verifyMediaSignature('other-media', token, secret), false);

  const shortHmac = Buffer.from(`${payload}:${hmac.slice(0, 32)}`).toString('base64url');
  assert.equal(await verifyMediaSignature(mediaId, shortHmac, secret), false);

  const longHmac = Buffer.from(`${payload}:${hmac}ff`).toString('base64url');
  assert.equal(await verifyMediaSignature(mediaId, longHmac, secret), false);

  assert.equal(await verifyMediaSignature(mediaId, Buffer.from('a:b:c').toString('base64url'), secret), false);
  assert.equal(await verifyMediaSignature(mediaId, '!!!not-base64!!!', secret), false);
  assert.equal(await verifyMediaSignature(mediaId, '', secret), false);
  assert.equal(await verifyMediaSignature(mediaId, null, secret), false);

  const otherHmac = nodeCrypto.createHmac('sha256', 'a-different-secret').update(payload).digest('hex');
  const otherToken = Buffer.from(`${payload}:${otherHmac}`).toString('base64url');
  assert.equal(await verifyMediaSignature(mediaId, otherToken, secret), false);
});

test('differential gateway routes validate filenames and reject traversal/garbage', () => {
  const mkUrl = (path) => new URL(`https://moonstepdownload.voltz-01.workers.dev${path}`);

  assert.deepEqual(
    matchUpdateGatewayRoute('/android/manifest.json', mkUrl('/android/manifest.json?v=1.0.31')),
    { kind: 'android_manifest', version: '1.0.31' },
  );
  assert.deepEqual(
    matchUpdateGatewayRoute('/windows/releases.win.json', mkUrl('/windows/releases.win.json')),
    { kind: 'windows_feed', version: null },
  );
  assert.deepEqual(
    matchUpdateGatewayRoute(
      '/android/patches/MoonStomper-1.0.30-to-1.0.31.bsdiff',
      mkUrl('/android/patches/MoonStomper-1.0.30-to-1.0.31.bsdiff'),
    ),
    { kind: 'android_patch', filename: 'MoonStomper-1.0.30-to-1.0.31.bsdiff', version: '1.0.31' },
  );
  assert.deepEqual(
    matchUpdateGatewayRoute(
      '/windows/packages/MoonStomper-1.0.31-delta.nupkg',
      mkUrl('/windows/packages/MoonStomper-1.0.31-delta.nupkg'),
    ),
    { kind: 'windows_package', filename: 'MoonStomper-1.0.31-delta.nupkg', version: '1.0.31' },
  );
  assert.deepEqual(
    matchUpdateGatewayRoute(
      '/windows/MoonStomper-win-Portable.zip',
      mkUrl('/windows/MoonStomper-win-Portable.zip'),
    ),
    { kind: 'windows_package', filename: 'MoonStomper-win-Portable.zip', version: null },
  );

  // Reject path traversal and arbitrary filenames
  assert.equal(isValidAssetSegment('../secret.txt'), false);
  assert.equal(isValidAssetSegment('%2e%2e%2fsecret.txt'), false);
  assert.ok(matchUpdateGatewayRoute('/android/patches/..%2fbad.bsdiff', mkUrl('/android/patches/..%2fbad.bsdiff')).error);
  assert.ok(matchUpdateGatewayRoute('/android/patches/not-a-patch.exe', mkUrl('/android/patches/not-a-patch.exe')).error);
  assert.ok(matchUpdateGatewayRoute('/windows/packages/evil.ps1', mkUrl('/windows/packages/evil.ps1')).error);

  assert.equal(isVersionedImmutableFilename('MoonStomper-1.0.30-to-1.0.31.bsdiff'), true);
  assert.equal(isVersionedImmutableFilename('MoonStomper-1.0.31-delta.nupkg'), true);
  assert.equal(isVersionedImmutableFilename('MoonStomper-win-Setup.exe'), false);
});

test('buildAndroidManifestPayload rewrites URLs to Worker gateway and aggregates skipped-version patches', () => {
  const apkSha = 'a'.repeat(64);
  const patch1Sha = 'b'.repeat(64);
  const patch0Sha = 'c'.repeat(64);

  const rel31 = release('v1.0.31', [
    { name: 'MoonStomper-1.0.31.apk', size: 100000000 },
    { name: 'MoonStomper-1.0.30-to-1.0.31.bsdiff', size: 5000000 },
  ], {
    body: `- \`MoonStomper-1.0.31.apk\` (95.4 MB)\n  SHA-256: \`${apkSha}\`\n- \`MoonStomper-1.0.30-to-1.0.31.bsdiff\` (4.8 MB)\n  SHA-256: \`${patch1Sha}\``,
  });
  const rel30 = release('v1.0.30', [
    { name: 'MoonStomper-1.0.30.apk', size: 99000000 },
    { name: 'MoonStomper-1.0.29-to-1.0.30.bsdiff', size: 4000000 },
  ]);

  const resolved = resolveInstallerAsset([rel31, rel30], 'mobile');
  const manifest = buildAndroidManifestPayload({
    origin: 'https://moonstepdownload.voltz-01.workers.dev',
    resolved,
    releaseManifestJson: {
      packageId: 'com.moonstomper.chat',
      versionCode: 10159,
      signingCertSha256: 'd'.repeat(64),
      full: { fileName: 'MoonStomper-1.0.31.apk', size: 100000000, sha256: apkSha },
      patches: [
        {
          fromVersion: '1.0.30',
          toVersion: '1.0.31',
          fileName: 'MoonStomper-1.0.30-to-1.0.31.bsdiff',
          size: 5000000,
          sha256: patch1Sha,
          targetSha256: apkSha,
        },
      ],
    },
    extraManifests: [
      {
        version: '1.0.30',
        json: {
          patches: [
            {
              fromVersion: '1.0.29',
              toVersion: '1.0.30',
              fileName: 'MoonStomper-1.0.29-to-1.0.30.bsdiff',
              size: 4000000,
              sha256: patch0Sha,
            },
          ],
        },
      },
    ],
    releases: [rel31, rel30],
  });

  assert.equal(manifest.latestVersion, '1.0.31');
  assert.equal(manifest.full.url, 'https://moonstepdownload.voltz-01.workers.dev/android/apks/MoonStomper-1.0.31.apk');
  assert.equal(manifest.patches.length, 2);
  assert.equal(manifest.patches[0].url, 'https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.30-to-1.0.31.bsdiff');
  assert.equal(manifest.patches[1].url, 'https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.29-to-1.0.30.bsdiff');
});

test('a file goes straight to GitHub, and through the Worker when the device asks again', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const patchBytes = new TextEncoder().encode('BSDIFF40_PARTIAL_CHUNK_TEST');
  const patchSha = 'e'.repeat(64);
  const seenAuth = [];

  const kept = new Map();
  globalThis.caches = {
    default: {
      match: async (key) => kept.get(typeof key === 'string' ? key : key.url)?.clone() ?? undefined,
      put: async (key, res) => { kept.set(typeof key === 'string' ? key : key.url, res); },
      delete: async (key) => kept.delete(typeof key === 'string' ? key : key.url),
    },
  };

  globalThis.fetch = async (input, init = {}) => {
    const u = typeof input === 'string' ? input : input.url;
    if (u === 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases?per_page=25') {
      return new Response(JSON.stringify([
        release('v1.0.31', [
          {
            name: 'MoonStomper-1.0.30-to-1.0.31.bsdiff',
            size: patchBytes.length,
            url: 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases/assets/999',
          },
        ], {
          body: `- \`MoonStomper-1.0.30-to-1.0.31.bsdiff\` (0.1 MB)\n  SHA-256: \`${patchSha}\``,
        }),
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u === 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases/assets/999') {
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://objects.githubusercontent.com/private-cdn/patch.bsdiff' },
      });
    }
    if (u === 'https://objects.githubusercontent.com/private-cdn/patch.bsdiff') {
      seenAuth.push(init.headers instanceof Headers ? init.headers.get('Range') : null);
      return new Response(patchBytes.slice(5), {
        status: 206,
        headers: {
          'Content-Range': `bytes 5-${patchBytes.length - 1}/${patchBytes.length}`,
          'Content-Length': String(patchBytes.length - 5),
          'x-github-request-id': 'secret-internal-id',
        },
      });
    }
    throw new Error(`Unexpected fetch URL: ${u}`);
  };

  try {
    const ask = (range, ip = '192.0.2.1', method = 'GET') => worker.fetch(
      new Request('https://moonstepdownload.voltz-01.workers.dev/android/patches/MoonStomper-1.0.30-to-1.0.31.bsdiff', {
        method,
        headers: { Range: range, 'cf-connecting-ip': ip },
      }),
      { GITHUB_MEDIA_TOKEN: 'ghp_super_secret' },
      { waitUntil: () => {} },
    );

    const direct = await ask('bytes=5-');
    assert.equal(direct.status, 302);
    assert.equal(direct.headers.get('Location'), 'https://objects.githubusercontent.com/private-cdn/patch.bsdiff');
    assert.equal(direct.headers.get('Cache-Control'), 'no-store');
    assert.equal(direct.headers.get('X-Checksum-Sha256'), patchSha);
    assert.equal(JSON.stringify([...direct.headers]).includes('ghp_super_secret'), false);
    assert.deepEqual(seenAuth, []);
    // Another device, or the next part after a break, is not a second try.
    assert.equal((await ask('bytes=5-', '192.0.2.2')).status, 302);
    assert.equal((await ask('bytes=9-')).status, 302);

    const res = await ask('bytes=5-');
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('Accept-Ranges'), 'bytes');
    assert.equal(res.headers.get('Content-Range'), `bytes 5-${patchBytes.length - 1}/${patchBytes.length}`);
    assert.equal(res.headers.get('X-Checksum-Sha256'), patchSha);
    assert.equal(res.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
    assert.equal(res.headers.get('x-github-request-id'), null);
    assert.deepEqual(seenAuth, ['bytes=5-']);
    const bodyText = await res.text();
    assert.equal(bodyText, new TextDecoder().decode(patchBytes.slice(5)));
    assert.equal(bodyText.includes('ghp_super_secret'), false);
    // Only that one retry. The next person behind the same address goes direct.
    assert.equal((await ask('bytes=5-')).status, 302);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('only addresses of the GitHub storage are given out', () => {
  assert.equal(isGitHubStorageUrl('https://release-assets.githubusercontent.com/a?sig=x'), true);
  assert.equal(isGitHubStorageUrl('https://objects.githubusercontent.com/a'), true);
  for (const other of [
    'https://api.github.com/repos/a/b/releases/assets/1',
    'http://objects.githubusercontent.com/a',
    'https://objects.githubusercontent.com.example.test/a',
    'https://token@objects.githubusercontent.com/a',
    '/relative', '', null,
  ]) assert.equal(isGitHubStorageUrl(other), false, String(other));
});

test('buildWindowsFeedPayload merges Velopack feeds and rewrites package URLs', () => {
  const rel31 = release('pc-v1.0.31', [
    { name: 'MoonStomper-win-Setup.exe', size: 26000000 },
    { name: 'MoonStomper-win-Portable.zip', size: 25500000 },
    { name: 'MoonStomper-1.0.31-full.nupkg', size: 25000000 },
    { name: 'MoonStomper-1.0.31-delta.nupkg', size: 1200000 },
  ]);
  const resolved = resolveInstallerAsset([rel31], 'pc');
  const feed = buildWindowsFeedPayload({
    origin: 'https://moonstepdownload.voltz-01.workers.dev',
    resolved,
    feedEntries: [
      {
        version: '1.0.31',
        feed: {
          Assets: [
            { PackageId: 'MoonStomper', Version: '1.0.31', Type: 'Full', FileName: 'MoonStomper-1.0.31-full.nupkg', Size: 25000000, SHA256: 'a'.repeat(64) },
            { PackageId: 'MoonStomper', Version: '1.0.31', Type: 'Delta', FileName: 'MoonStomper-1.0.31-delta.nupkg', Size: 1200000, SHA256: 'b'.repeat(64) },
            { PackageId: 'MoonStomper', Version: '1.0.30', Type: 'Full', FileName: 'MoonStomper-1.0.30-full.nupkg', Size: 24900000, SHA256: 'c'.repeat(64) },
          ],
        },
      },
    ],
  });

  assert.equal(feed.latestVersion, '1.0.31');
  assert.equal(feed.Assets.length, 3);
  assert.equal(feed.Assets[0].FileName, 'MoonStomper-1.0.31-full.nupkg');
  assert.equal(feed.Assets[1].url, 'https://moonstepdownload.voltz-01.workers.dev/windows/packages/MoonStomper-1.0.31-delta.nupkg');
  assert.match(feed.setup.url, /\/windows\/packages\/MoonStomper-win-Setup\.exe/);
  assert.match(feed.portable.url, /\/windows\/packages\/MoonStomper-win-Portable\.zip/);
});

test('Worker caches Android manifest and asset JSONs in parallel and strips auth on CDN redirects', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const store = new Map();
  const fetchUrls = [];
  const authTargets = [];

  globalThis.caches = {
    default: {
      match: async (req) => {
        const key = typeof req === 'string' ? req : req.url;
        const hit = store.get(key);
        return hit ? hit.clone() : null;
      },
      put: async (req, res) => {
        const key = typeof req === 'string' ? req : req.url;
        store.set(key, res.clone());
      },
    },
  };

  globalThis.fetch = async (input, init = {}) => {
    const u = typeof input === 'string' ? input : input.url;
    fetchUrls.push(u);
    const hasAuth =
      (init.headers instanceof Headers && init.headers.has('Authorization')) ||
      (init.headers && !Array.isArray(init.headers) && Boolean(init.headers.Authorization));
    if (hasAuth) authTargets.push(new URL(u).hostname);

    if (u === 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases?per_page=25') {
      return new Response(JSON.stringify([
        release('v1.0.54', [
          { name: 'MoonStomper-1.0.54.apk', size: 100, url: 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases/assets/10' },
          { name: 'update-manifest.android.json', size: 50, updated_at: '2026-12-14T14:00:00Z', url: 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases/assets/11' },
        ]),
        release('v1.0.52', [
          { name: 'MoonStomper-1.0.52.apk', size: 99, url: 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases/assets/20' },
          { name: 'update-manifest.android.json', size: 50, updated_at: '2026-12-14T12:00:00Z', url: 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases/assets/21' },
        ]),
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u === 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases/assets/11') {
      return new Response(null, { status: 302, headers: { Location: 'https://release-assets.githubusercontent.com/m54.json' } });
    }
    if (u === 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases/assets/21') {
      return new Response(null, { status: 302, headers: { Location: 'https://release-assets.githubusercontent.com/m52.json' } });
    }
    if (u === 'https://release-assets.githubusercontent.com/m54.json') {
      return new Response(JSON.stringify({
        packageId: 'com.moonstomper.chat',
        versionCode: 10182,
        full: { fileName: 'MoonStomper-1.0.54.apk', size: 100, sha256: 'a'.repeat(64) },
        patches: [{ fromVersion: '1.0.52', toVersion: '1.0.54', fileName: 'MoonStomper-1.0.52-to-1.0.54.bsdiff', size: 10, sha256: 'b'.repeat(64) }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u === 'https://release-assets.githubusercontent.com/m52.json') {
      return new Response(JSON.stringify({
        patches: [{ fromVersion: '1.0.51', toVersion: '1.0.52', fileName: 'MoonStomper-1.0.51-to-1.0.52.bsdiff', size: 10, sha256: 'c'.repeat(64) }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u === 'https://api.github.com/repos/GigaVolt3/MoonStomper/releases/assets/10') {
      return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected fetch URL: ${u}`);
  };

  try {
    const ctx = { waitUntil: (p) => p };
    const env = { GITHUB_MEDIA_TOKEN: 'ghp_secret' };

    const first = await worker.fetch(new Request('https://moonstepdownload.voltz-01.workers.dev/android/manifest.json'), env, ctx);
    assert.equal(first.status, 200);
    const body1 = await first.json();
    assert.equal(body1.latestVersion, '1.0.54');
    assert.equal(body1.patches.length, 2);

    // Token must only ever be sent to api.github.com, never CDN redirects
    assert.ok(authTargets.every((host) => host === 'api.github.com'));

    const callsAfterFirst = fetchUrls.length;
    const second = await worker.fetch(new Request('https://moonstepdownload.voltz-01.workers.dev/android/manifest.json'), env, ctx);
    assert.equal(second.status, 200);
    const body2 = await second.json();
    assert.equal(body2.latestVersion, '1.0.54');
    assert.equal(fetchUrls.length, callsAfterFirst);

    // Upstream 404 during asset redirect must fail cleanly without double-fetching
    const errRes = await worker.fetch(
      new Request('https://moonstepdownload.voltz-01.workers.dev/android/apks/MoonStomper-1.0.54.apk'),
      env,
      ctx,
    );
    assert.equal(errRes.status, 404);
    assert.equal(fetchUrls.filter((u) => u.endsWith('/assets/10')).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('fetchWithTimeout aborts a hung upstream fetch', async () => {
  const hangingFetch = (_url, opts) => new Promise((_resolve, reject) => {
    opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  await assert.rejects(
    fetchWithTimeout('https://example.com/slow', {}, 20, hangingFetch),
    /aborted/,
  );
});
