import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { startTestDashboard } from '../test/helpers/dashboardServer.js';
import { ADSENSE_SCRIPT_SRC, ADSENSE_SCRIPT_TAG, isEligibleAdPage, injectAdsenseScript } from './adsConfig.js';

const h = vi.hoisted(() => {
  const kv = new Map();
  return {
    kv,
    turso: {
      memoryGet: vi.fn(async (sql, args = []) => {
        if (sql.includes('system_stats') && sql.includes('stat_key = ?')) {
          const val = kv.get(args[0]);
          return val !== undefined ? { stat_value: val } : undefined;
        }
        if (sql.includes('system_stats') && sql.includes("'ads_enabled'")) {
          const val = kv.get('ads_enabled');
          return val !== undefined ? { stat_value: val } : undefined;
        }
        return undefined;
      }),
      memoryAll: vi.fn(async () => []),
      memoryRun: vi.fn(async (sql, args = []) => {
        if (sql.includes('system_stats') && sql.includes("'ads_enabled'")) {
          kv.set('ads_enabled', String(args[0]));
        }
        return { rowsAffected: 1, lastInsertRowid: 0n };
      }),
      memoryBatch: vi.fn(async () => ({ success: true })),
      triggerAsyncTursoSync: vi.fn()
    }
  };
});

vi.mock('discord.js', () => ({
  default: { ActivityType: {}, ChannelType: {} },
  ActivityType: {},
  ChannelType: {},
  Routes: {},
  REST: class MockREST {
    setToken() { return this; }
    get() { return []; }
    post() { return {}; }
    delete() { return {}; }
  }
}));

vi.mock('multer', () => {
  class MulterError extends Error {}
  const single = () => (req, res, done) => done();
  const factory = () => ({ single, diskStorage: () => ({}) });
  factory.diskStorage = () => ({});
  factory.MulterError = MulterError;
  return { default: factory, MulterError, diskStorage: () => ({}) };
});

vi.mock('../database/turso.js', () => ({
  getDbMode: () => 'sqlite',
  setDbMode: vi.fn(),
  syncDatabases: vi.fn(),
  isStandaloneTursoMode: () => false,
  getMemoryClient: vi.fn(() => null),
  invalidateTursoCache: vi.fn(),
  memoryGet: h.turso.memoryGet,
  memoryAll: h.turso.memoryAll,
  memoryRun: h.turso.memoryRun,
  memoryBatch: h.turso.memoryBatch,
  getSyncStatus: vi.fn(() => ({})),
  getFullTursoUpdateStatus: vi.fn(),
  getGameClient: vi.fn()
}));

vi.mock('../database/memoryDb.js', () => ({
  db: {
    prepare: () => ({ get: () => null, all: () => [], run: () => ({ changes: 0 }) }),
    exec: () => {}, pragma: () => {}, transaction: (fn) => (...args) => fn(...args)
  },
  triggerAsyncTursoSync: h.turso.triggerAsyncTursoSync
}));

vi.mock('../database/db.js', () => ({
  clearDbCaches: vi.fn(),
  getProfile: vi.fn((userId) => ({ user_id: userId, game_username: 'TesterIGN' }))
}));

vi.mock('../database/githubDbSync.js', () => ({
  getGithubDbSyncStatus: vi.fn(() => ({ configured: false })),
  saveAllGithubTables: vi.fn(async () => ({ success: true })),
  restoreFromGithubStructured: vi.fn(async () => ({ success: true })),
  markTableDirty: vi.fn()
}));

vi.mock('../services/botBridge.js', () => ({
  botBridge: {
    clearCaches: vi.fn(), reloadCommands: vi.fn(), reloadConfig: vi.fn(),
    sendAnnouncement: vi.fn(), syncMemberProfile: vi.fn(), updatePresence: vi.fn()
  }
}));

vi.mock('../utils/syncManager.js', () => ({
  isBotActive: vi.fn(() => false), getBotState: vi.fn(() => 'ACTIVE'),
  getBotRole: vi.fn(() => 'PRIMARY'), getLastHeartbeatTime: vi.fn(() => 0)
}));

vi.mock('../utils/instanceRegistry.js', () => ({
  getCachedPrimaryUrl: vi.fn(() => ''), getCachedStatus: vi.fn(() => 'ok'),
  getSelf: vi.fn(() => null), getClusterStatus: vi.fn(() => ({})),
  getClusterConfig: vi.fn(() => ({ instances: [] })), startClusterMonitor: vi.fn(),
  isSelfPrimary: vi.fn(() => true)
}));

vi.mock('../utils/groqChat.js', () => ({
  generateChatResponse: vi.fn(), generateChatStreamResponse: vi.fn()
}));

const JWT_SECRET = 'ads-toggle-test-secret-0123456789abcdef';
let baseUrl;

const bearer = (token) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });
const signUser = (payload) => jwt.sign(payload, JWT_SECRET);
const ownerToken = () => signUser({ userId: 'owner-1', username: 'Owner', role: 'owner', managedGuilds: [], sharedGuilds: [] });
const adminToken = () => signUser({ userId: 'admin-1', username: 'Admin', role: 'server_admin', managedGuilds: ['g1'], sharedGuilds: ['g1'] });
const userToken = () => signUser({ userId: 'user-1', username: 'User1', role: 'user', managedGuilds: [], sharedGuilds: ['g1'] });

beforeAll(async () => {
  ({ baseUrl } = await startTestDashboard({
    jwtSecret: JWT_SECRET,
    deleteEnv: ['TRUSTED_PROXY_HOPS', 'TRUSTED_CLIENT_IP_HEADER', 'TRUSTED_PROXY_IPS']
  }));
}, 30000);

beforeEach(() => {
  h.kv.clear();
});

describe('adsConfig helpers', () => {
  it('allows eligible public & content routes and excludes chat, admin, and app embeds', () => {
    expect(isEligibleAdPage('/', {}, 'index.html')).toBe(true);
    expect(isEligibleAdPage('/wiki', {}, 'index.html')).toBe(true);
    expect(isEligibleAdPage('/tournaments', {}, 'index.html')).toBe(true);
    expect(isEligibleAdPage('/tournament/evt-1', {}, 'tournament.html')).toBe(true);
    expect(isEligibleAdPage('/roster/evt-1', {}, 'roster.html')).toBe(true);

    expect(isEligibleAdPage('/', { app: '1' }, 'index.html')).toBe(false);
    expect(isEligibleAdPage('/messages', {}, 'messages.html')).toBe(false);
    expect(isEligibleAdPage('/beta/shell.html', {}, 'shell.html')).toBe(false);
    expect(isEligibleAdPage('/wiki-mobile', {}, 'mobile.html')).toBe(false);
    expect(isEligibleAdPage('/owner-controls', {}, 'index.html')).toBe(false);
    expect(isEligibleAdPage('/wiki-admin', {}, 'index.html')).toBe(false);
    expect(isEligibleAdPage('/guild-overview', {}, 'index.html')).toBe(false);
    expect(isEligibleAdPage('/user-chat', {}, 'index.html')).toBe(false);
  });

  it('injects the exact AdSense tag once before </head> only when enabled and eligible', () => {
    const html = '<!DOCTYPE html><html><head><title>Test</title></head><body>Hi</body></html>';
    expect(injectAdsenseScript(html, { enabled: false, reqPath: '/', htmlName: 'index.html' })).toBe(html);
    const injected = injectAdsenseScript(html, { enabled: true, reqPath: '/', htmlName: 'index.html' });
    expect(injected).toContain(ADSENSE_SCRIPT_TAG);
    expect(injected.indexOf(ADSENSE_SCRIPT_TAG)).toBeLessThan(injected.indexOf('</head>'));
    expect(injectAdsenseScript(injected, { enabled: true, reqPath: '/', htmlName: 'index.html' }).match(/adsbygoogle\.js/g)).toHaveLength(1);
    expect(injectAdsenseScript(html, { enabled: true, reqPath: '/owner-controls', htmlName: 'index.html' })).toBe(html);
  });
});

describe('Website AdSense toggle and route gating', () => {
  it('defaults to disabled on startup and omits AdSense script + domains', async () => {
    const statusRes = await fetch(`${baseUrl}/api/bot/status`, { headers: bearer(ownerToken()) });
    expect(statusRes.status).toBe(200);
    expect((await statusRes.json()).adsEnabled).toBe(false);

    const verRes = await fetch(`${baseUrl}/api/system/version`);
    expect(verRes.status).toBe(200);
    expect((await verRes.json()).adsEnabled).toBe(false);

    const homeRes = await fetch(`${baseUrl}/`);
    expect(homeRes.status).toBe(200);
    const homeHtml = await homeRes.text();
    expect(homeHtml).not.toContain(ADSENSE_SCRIPT_SRC);
    const csp = homeRes.headers.get('content-security-policy') || '';
    expect(csp).not.toContain('pagead2.googlesyndication.com');
  });

  it('rejects non-owners, unauthenticated requests, and invalid payloads on /api/bot/control/ads', async () => {
    const unauth = await fetch(`${baseUrl}/api/bot/control/ads`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enable: true })
    });
    expect(unauth.status).toBe(401);

    const member = await fetch(`${baseUrl}/api/bot/control/ads`, {
      method: 'POST',
      headers: bearer(userToken()),
      body: JSON.stringify({ enable: true })
    });
    expect(member.status).toBe(403);

    const guildAdmin = await fetch(`${baseUrl}/api/bot/control/ads`, {
      method: 'POST',
      headers: bearer(adminToken()),
      body: JSON.stringify({ enable: true })
    });
    expect(guildAdmin.status).toBe(403);

    const badBody = await fetch(`${baseUrl}/api/bot/control/ads`, {
      method: 'POST',
      headers: bearer(ownerToken()),
      body: JSON.stringify({ enable: 'yes' })
    });
    expect(badBody.status).toBe(400);
  });

  it('toggles ads website-wide for owner while keeping chat, admin, and app embeds clean', async () => {
    const enableRes = await fetch(`${baseUrl}/api/bot/control/ads`, {
      method: 'POST',
      headers: bearer(ownerToken()),
      body: JSON.stringify({ enable: true })
    });
    expect(enableRes.status).toBe(200);
    const enableJson = await enableRes.json();
    expect(enableJson.success).toBe(true);
    expect(enableJson.adsEnabled).toBe(true);

    const statusRes = await fetch(`${baseUrl}/api/bot/status`, { headers: bearer(ownerToken()) });
    expect((await statusRes.json()).adsEnabled).toBe(true);

    const verRes = await fetch(`${baseUrl}/api/system/version`);
    expect((await verRes.json()).adsEnabled).toBe(true);

    for (const pubPath of ['/', '/wiki', '/tournaments', '/tournament/evt-1', '/roster/evt-1']) {
      const res = await fetch(`${baseUrl}${pubPath}`);
      expect(res.status, pubPath).toBe(200);
      const html = await res.text();
      expect(html, pubPath).toContain(ADSENSE_SCRIPT_TAG);
      const csp = res.headers.get('content-security-policy') || '';
      expect(csp, pubPath).toContain('https://pagead2.googlesyndication.com');
      expect(csp, pubPath).not.toContain('*');
      expect(csp.replace(/'wasm-unsafe-eval'/g, ''), pubPath).not.toContain('unsafe-eval'); // WebAssembly-only allowance for browser OCR
      expect(csp, pubPath).not.toContain("script-src 'self' 'unsafe-inline'");
    }

    // SH3: /wiki-mobile now 301s to the responsive /wiki (ads-eligible there).
    const wikiMobileRes = await fetch(`${baseUrl}/wiki-mobile?page=combat`, { redirect: 'manual' });
    expect(wikiMobileRes.status).toBe(301);
    expect(wikiMobileRes.headers.get('location')).toBe('/wiki?page=combat');

    // SH1: /beta/shell.html 302s to the website root (ads-eligible there).
    const betaShellRes = await fetch(`${baseUrl}/beta/shell.html`, { redirect: 'manual' });
    expect(betaShellRes.status).toBe(302);
    expect(betaShellRes.headers.get('location')).toBe('/');

    for (const excludedPath of ['/?app=1', '/messages', '/owner-controls', '/wiki-admin', '/guild-overview', '/user-chat']) {
      const res = await fetch(`${baseUrl}${excludedPath}`);
      expect(res.status, excludedPath).toBe(200);
      const html = await res.text();
      expect(html, excludedPath).not.toContain(ADSENSE_SCRIPT_SRC);
    }

    const disableRes = await fetch(`${baseUrl}/api/bot/control/ads`, {
      method: 'POST',
      headers: bearer(ownerToken()),
      body: JSON.stringify({ enable: false })
    });
    expect(disableRes.status).toBe(200);
    expect((await disableRes.json()).adsEnabled).toBe(false);

    for (const pubPath of ['/', '/tournament/evt-1', '/roster/evt-1']) {
      const res = await fetch(`${baseUrl}${pubPath}`);
      const html = await res.text();
      expect(html, pubPath).not.toContain(ADSENSE_SCRIPT_SRC);
      const csp = res.headers.get('content-security-policy') || '';
      expect(csp, pubPath).not.toContain('pagead2.googlesyndication.com');
    }
  });
});
