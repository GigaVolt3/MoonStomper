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
    const listeners = {};
    const response = {
      on(event, handler) {
        listeners[event] = handler;
        return response;
      },
    };
    callback(response);
    queueMicrotask(() => {
      if (body !== undefined) listeners.data?.(JSON.stringify(body));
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
});
