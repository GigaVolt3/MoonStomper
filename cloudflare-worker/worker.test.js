import test from 'node:test';
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';

import {
  parseReleaseTag,
  normalizePlatform,
  isTagApplicable,
  assetForPlatform,
  artifactName,
  assetForVersion,
  parseVersion,
  parseReleasePin,
  resolveInstallerAsset,
  matchInstallerRoute,
  pickReleaseForPlatform,
  pickHighestRelease,
  compareVersions,
  handleMediaDelivery,
  verifyMediaSignature,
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
