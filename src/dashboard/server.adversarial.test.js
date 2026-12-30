import { getClusterSecret } from '../utils/clusterHosts.js';
import { createHash } from 'node:crypto';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { startTestDashboard } from '../test/helpers/dashboardServer.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';













const h = vi.hoisted(() => ({
  rest: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  turso: {
    memoryGet: vi.fn(),
    memoryAll: vi.fn(),
    memoryRun: vi.fn(),
    memoryBatch: vi.fn(),
    triggerAsyncTursoSync: vi.fn()
  }
}));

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
  isSelfPrimary: vi.fn(() => false)
}));
vi.mock('../utils/groqChat.js', () => ({
  generateChatResponse: vi.fn(), generateChatStreamResponse: vi.fn()
}));
vi.mock('../utils/uploadUtils.js', () => ({
  ALLOWED_MEDIA_EXTS: ['png'],
  ALLOWED_STICKER_EXTS: ['png'],
  allowedExtension: (name, list) => {
    const ext = String(name || '').toLowerCase().split('.').pop();
    return list.includes(ext) ? ext : null;
  },
  randomFilename: (ext) => 'test-' + Date.now() + ext,
  sanitizeName: (name, fallback, max) => String(name || fallback || '').trim().slice(0, max || 60) || fallback || 'x',
  resolveUploadedFile: vi.fn(),
  UploadValidationError: class UploadValidationError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
  }
}));

const JWT_SECRET = 'adversarial-test-secret-0123456789abcdef';
let baseUrl;

const DOTTED_CHECKOUT = process.cwd().split(/[\\/]/).some((segment) => segment.startsWith('.'));

beforeAll(async () => {
  ({ baseUrl } = await startTestDashboard({
    jwtSecret: JWT_SECRET,
    deleteEnv: ['TRUSTED_PROXY_HOPS', 'TRUSTED_CLIENT_IP_HEADER', 'TRUSTED_PROXY_IPS']
  }));
}, 30000);

beforeEach(() => {
  h.turso.memoryGet.mockReset().mockResolvedValue(undefined);
  h.turso.memoryAll.mockReset().mockResolvedValue([]);
  h.turso.memoryRun.mockReset().mockResolvedValue(undefined);
  h.turso.memoryBatch.mockReset().mockResolvedValue({ success: true });
  h.turso.triggerAsyncTursoSync.mockReset();
});

const bearer = (token) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });
const signUser = (payload) => jwt.sign(payload, JWT_SECRET);
const ownerToken = () => signUser({ userId: 'owner-1', username: 'Owner', role: 'owner', managedGuilds: [], sharedGuilds: [] });
const userToken = () => signUser({ userId: 'user-1', username: 'User1', role: 'user', managedGuilds: [], sharedGuilds: ['guild-1'] });



describe('unhandled route errors', () => {
  it('return JSON 500 (never HTML / stack traces) when an async handler rejects', async () => {
    h.turso.memoryAll.mockRejectedValue(new Error('boom: sensitive internal detail'));
    const res = await fetch(`${baseUrl}/api/wiki/guides`);
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = JSON.parse(text);
    expect(body.error).toBe('Internal server error');

    expect(text).not.toContain('boom');
    expect(text).not.toContain('at ');
  });
});



describe('PUT /api/wiki/users/:userId/role', () => {
  it('fully replaces prior role rows (delete + insert), never INSERT OR REPLACE', async () => {
    const res = await fetch(`${baseUrl}/api/wiki/users/target-9/role`, {
      method: 'PUT',
      headers: bearer(ownerToken()),
      body: JSON.stringify({ wiki_role: 'contributor' })
    });
    expect(res.status).toBe(200);
    expect(h.turso.memoryBatch).toHaveBeenCalledTimes(1);
    const stmts = h.turso.memoryBatch.mock.calls[0][0];
    expect(Array.isArray(stmts)).toBe(true);
    expect(stmts[0].sql).toContain('DELETE FROM wiki_user_roles WHERE user_id = ?');
    expect(stmts[0].args).toEqual(['target-9']);
    expect(stmts[1].sql).toContain('INSERT INTO wiki_user_roles');
    expect(stmts[1].args[1]).toBe('contributor');
  });

  it('rejects invalid role names', async () => {
    const res = await fetch(`${baseUrl}/api/wiki/users/target-9/role`, {
      method: 'PUT',
      headers: bearer(ownerToken()),
      body: JSON.stringify({ wiki_role: 'super_admin' })
    });
    expect(res.status).toBe(400);
    expect(h.turso.memoryBatch).not.toHaveBeenCalled();
  });
});



describe('requireWikiRole middleware', () => {

  async function makeAuthMiddleware() {
    const Database = (await import('libsql')).default;
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE wiki_user_roles (
      user_id TEXT NOT NULL,
      wiki_role TEXT NOT NULL,
      granted_by TEXT NOT NULL,
      granted_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, wiki_role)
    )`);
    const insert = db.prepare('INSERT INTO wiki_user_roles VALUES (?, ?, ?, ?)');
    return {
      db,
      insert,
      middleware: (await import('./middleware/auth.js')).createAuthMiddleware({
        JWT_SECRET,
        memoryDb: null,
        discordAuthCache: { get: () => false, set: () => {} },
        getClientInstance: () => null,
        tursoHelpers: { memoryGet: async (sql, args) => db.prepare(sql).get(...args) }
      })
    };
  }

  async function run(mw, token) {
    const req = { headers: { authorization: `Bearer ${token}` }, cookies: {} };
    const res = {
      statusCode: null, body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; },
      clearCookie() {}
    };
    let nextCalled = false;
    await mw(req, res, () => { nextCalled = true; });
    return { nextCalled, statusCode: res.statusCode };
  }

  it('demotion takes effect even when stale higher-role rows exist (latest grant wins)', async () => {
    const { db, insert, middleware } = await makeAuthMiddleware();
    const token = jwt.sign({ userId: 'u-demote', username: 'D', role: 'user' }, JWT_SECRET);



    insert.run('u-demote', 'admin', 'boss', 1000);
    insert.run('u-demote', 'viewer', 'boss', 2000);
    const r1 = await run(middleware.requireWikiRole('moderator'), token);
    expect(r1.nextCalled).toBe(false);
    expect(r1.statusCode).toBe(403);


    insert.run('u-demote', 'moderator', 'boss', 3000);
    const r2 = await run(middleware.requireWikiRole('moderator'), token);
    expect(r2.nextCalled).toBe(true);
    db.close();
  });

  it('promotion takes effect when the newest row grants a higher role', async () => {
    const { db, insert, middleware } = await makeAuthMiddleware();
    const token = jwt.sign({ userId: 'u-promote', username: 'P', role: 'user' }, JWT_SECRET);
    insert.run('u-promote', 'viewer', 'boss', 1000);
    insert.run('u-promote', 'trusted_editor', 'boss', 2000);
    const r = await run(middleware.requireWikiRole('trusted_editor'), token);
    expect(r.nextCalled).toBe(true);
    const r2 = await run(middleware.requireWikiRole('moderator'), token);
    expect(r2.nextCalled).toBe(false);
    expect(r2.statusCode).toBe(403);
    db.close();
  });
});



describe('/auth/test-login', () => {



  it('is off by default: DEMO_LOGIN_ENABLED must be set to true', async () => {
    expect(process.env.DEV_MODE).toBeUndefined();
    expect(process.env.DEMO_LOGIN_ENABLED).toBeUndefined();
    const res = await fetch(`${baseUrl}/auth/test-login`, { method: 'POST' });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/disabled/i);
    expect(res.headers.get('set-cookie') || '').not.toContain('jwt_token=');
  });

  it('mints a short-lived read-only demo session when DEMO_LOGIN_ENABLED=true', async () => {
    process.env.DEMO_LOGIN_ENABLED = 'true';
    try {
      const res = await fetch(`${baseUrl}/auth/test-login`, { method: 'POST' });
      expect(res.status).toBe(200);
      expect((await res.json()).success).toBe(true);
      const cookie = res.headers.get('set-cookie') || '';
      expect(cookie).toContain('jwt_token=');
      expect(cookie.toLowerCase()).toContain('httponly');
      const token = cookie.split('jwt_token=')[1].split(';')[0];
      const decoded = jwt.verify(token, JWT_SECRET);
      expect(decoded.isTestUser).toBe(true);
      expect(decoded.role).toBe('user');
      expect(decoded.sharedGuilds).toEqual([]);
      expect(decoded.managedGuilds).toEqual([]);
      expect(decoded.exp - decoded.iat).toBe(600);
    } finally {
      delete process.env.DEMO_LOGIN_ENABLED;
    }
  });

  it('keeps a demo session read-only when a broken Bearer header is added', async () => {
    const demo = jwt.sign({ userId: 'test-1', username: 'test-1', role: 'user', isTestUser: true, managedGuilds: [], sharedGuilds: [] }, JWT_SECRET, { expiresIn: '10m' });
    for (const authorization of [undefined, 'Bearer not-a-token']) {
      const res = await fetch(`${baseUrl}/api/wiki/pages/pg1/edit-request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: `jwt_token=${demo}`, ...(authorization ? { authorization } : {}) },
        body: JSON.stringify({ new_content: 'x' }),
      });
      expect(res.status).toBe(403);
      expect((await res.json()).isTestUser).toBe(true);
    }
  });

  it('mints no tenant access: a demo token carrying a guild claim cannot open a guild stream', async () => {
    process.env.DEMO_LOGIN_ENABLED = 'true';
    const login = await fetch(`${baseUrl}/auth/test-login`, { method: 'POST' });
    delete process.env.DEMO_LOGIN_ENABLED;
    expect(login.status).toBe(200);
    const { token, user } = await login.json();
    expect(token).toBeTruthy();
    expect(user.sharedGuilds).toEqual([]);




    const legacy = jwt.sign({
      userId: 'test-legacy', username: 'test-legacy', role: 'user', isTestUser: true,
      managedGuilds: [], sharedGuilds: ['guild-1'],
    }, JWT_SECRET, { expiresIn: '10m' });

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const res = await fetch(`${baseUrl}/api/beta/stream?guild=guild-1&channel=chan-1`, {
        headers: { authorization: `Bearer ${legacy}` },
        signal: ctrl.signal,
      });


      expect(res.status).toBe(503);
    } finally {
      clearTimeout(timer);
      ctrl.abort();
    }
  });

  it('stays off when DEMO_LOGIN_ENABLED is unset or not true', async () => {
    for (const value of [undefined, 'false', '1', 'TRUE']) {
      if (value === undefined) delete process.env.DEMO_LOGIN_ENABLED;
      else process.env.DEMO_LOGIN_ENABLED = value;
      const res = await fetch(`${baseUrl}/auth/test-login`, { method: 'POST' });
      expect(res.status, `DEMO_LOGIN_ENABLED=${value}`).toBe(403);
      expect((await res.json()).error).toMatch(/disabled/i);
    }
    delete process.env.DEMO_LOGIN_ENABLED;
  });

  it('keeps the privileged dev login gated by DEV_MODE', async () => {
    const res = await fetch(`${baseUrl}/api/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role: 'owner' })
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('set-cookie') || '').not.toContain('jwt_token=');
  });
});

describe('demo-mode write block', () => {




  async function getTestToken() {
    const jwt = (await import('jsonwebtoken')).default;
    return jwt.sign(
      { userId: 'test-unit', username: 'test-unit', role: 'user', isTestUser: true, managedGuilds: [], sharedGuilds: [] },
      process.env.JWT_SECRET,
      { expiresIn: '10m' }
    );
  }

  it('blocks writes sent with the cookie AND with the same token as Bearer', async () => {
    const token = await getTestToken();
    expect(token).toBeTruthy();

    const cookieRes = await fetch(`${baseUrl}/api/user/vacation/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `jwt_token=${token}` },
      body: JSON.stringify({ duration: '2 days' })
    });
    expect(cookieRes.status).toBe(403);
    expect((await cookieRes.json()).isTestUser).toBe(true);


    const bearerRes = await fetch(`${baseUrl}/api/user/vacation/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ duration: '2 days' })
    });
    expect(bearerRes.status).toBe(403);
    expect((await bearerRes.json()).isTestUser).toBe(true);
  });

  it('allows demo sessions through to the AI chat endpoint', async () => {
    const token = await getTestToken();
    const res = await fetch(`${baseUrl}/api/user/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `jwt_token=${token}` },
      body: JSON.stringify({ message: '', mode: 'chat' })
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/message or image required/i);
  });
});



describe('request body limits', () => {
  async function guestCookie(forwardedFor = '203.0.113.90') {
    const res = await fetch(`${baseUrl}/api/user/chat/history`, {
      headers: { 'x-forwarded-for': forwardedFor },
    });
    expect(res.status).toBe(200);
    const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
    expect(cookie).toContain('ms_guest=');
    return cookie;
  }

  it('rejects a cookie-less chat POST with 401 BEFORE the JSON body is parsed', async () => {
    const res = await fetch(`${baseUrl}/api/user/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.93' },


      body: '{'
    });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toMatch(/chat session/i);
  });

  it('rejects a 4MB chat image with 413 while the body still fits the parser', async () => {
    const cookie = await guestCookie('203.0.113.94');
    const image = 'data:image/png;base64,' + 'A'.repeat(4 * 1024 * 1024);
    const res = await fetch(`${baseUrl}/api/user/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ message: 'look', image, mode: 'wiki' })
    });
    expect(res.status).toBe(413);
    expect((await res.json()).error).toMatch(/image is too large/i);
  }, 30000);

  it('rate limits the same guest across different IPs', async () => {
    const cookie = await guestCookie('203.0.113.95');
    let limited = false;
    for (let i = 0; i < 36; i++) {
      const res = await fetch(`${baseUrl}/api/user/chat`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          'x-forwarded-for': `198.51.100.${i + 1}`,
        },
        body: '{}'
      });
      if (res.status === 429) { limited = true; break; }
    }
    expect(limited).toBe(true);
  }, 60000);

  it('rejects oversized JSON on regular API routes with 413', async () => {
    const big = 'x'.repeat(3 * 1024 * 1024);
    const res = await fetch(`${baseUrl}/api/user/profile/update`, {
      method: 'POST',
      headers: bearer(userToken()),
      body: JSON.stringify({ nickname: big })
    });
    expect([413, 400]).toContain(res.status);
    const text = await res.text();
    try { expect(JSON.parse(text).error).toBeTruthy(); } catch { expect.fail('non-JSON error response'); }
  });

  it('still accepts small payloads on the same routes', async () => {
    const res = await fetch(`${baseUrl}/api/user/profile/update`, {
      method: 'POST',
      headers: bearer(userToken()),
      body: JSON.stringify({ nickname: 'small' })
    });
    expect(res.status).not.toBe(413);
  });
});



describe('PUT /api/wiki/pages/:id optimistic concurrency', () => {
  const page = { id: 'pg1', slug: 'pg1', title: 'T', locked: 0, version: 5, content: 'old', content_blocks: null };

  it('returns 409 when expected_version does not match the stored version', async () => {
    h.turso.memoryGet.mockResolvedValue(page);
    const res = await fetch(`${baseUrl}/api/wiki/pages/pg1`, {
      method: 'PUT',
      headers: bearer(signUser({ userId: 'owner-1', username: 'Ed', role: 'owner' })),
      body: JSON.stringify({ content: 'new', reason: 'x', expected_version: 4 })
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.current_version).toBe(5);
    expect(h.turso.memoryBatch).not.toHaveBeenCalled();
  });

  it('proceeds when expected_version matches', async () => {
    h.turso.memoryGet.mockResolvedValue(page);
    const res = await fetch(`${baseUrl}/api/wiki/pages/pg1`, {
      method: 'PUT',
      headers: bearer(signUser({ userId: 'owner-1', username: 'Ed', role: 'owner' })),
      body: JSON.stringify({ content: 'new', reason: 'x', expected_version: 5 })
    });
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
    expect(h.turso.memoryBatch).toHaveBeenCalled();
  });
});



describe('wiki edit-request / approve base_version conflicts (W1)', () => {
  const pageRow = { id: 'pg1', slug: 'pg1', title: 'T', locked: 0, version: 5, content: 'old', content_blocks: null };

  function mockChangeAndPage(change) {
    h.turso.memoryGet.mockImplementation(async (sql) => {
      if (String(sql).includes('guide_changes')) return change;
      if (String(sql).includes('guide_pages')) return pageRow;
      return undefined;
    });
  }

  it('rejects a stale edit-request submit with 409 and writes nothing', async () => {
    h.turso.memoryGet.mockResolvedValue({ ...pageRow, status: 'published' });
    const res = await fetch(`${baseUrl}/api/wiki/pages/pg1/edit-request`, {
      method: 'POST',
      headers: bearer(signUser({ userId: 'user-9', username: 'Sub', role: 'user' })),
      body: JSON.stringify({ new_content: 'draft', reason: 'x', base_version: 4 })
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.current_version).toBe(5);
    expect(body.base_version).toBe(4);
    expect(h.turso.memoryRun).not.toHaveBeenCalled();
  });

  it('stores base_version on a matching submit', async () => {
    h.turso.memoryGet.mockResolvedValue({ ...pageRow, status: 'published' });
    const res = await fetch(`${baseUrl}/api/wiki/pages/pg1/edit-request`, {
      method: 'POST',
      headers: bearer(signUser({ userId: 'user-9', username: 'Sub', role: 'user' })),
      body: JSON.stringify({ new_content: 'draft', reason: 'x', base_version: 5 })
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.base_version).toBe(5);
    expect(h.turso.memoryRun).toHaveBeenCalledTimes(1);
    const [sql, args] = h.turso.memoryRun.mock.calls[0];
    expect(String(sql)).toContain('base_version');
    expect(args).toContain(5);
  });

  it('defaults stored base_version to the live version when the client sends none', async () => {
    h.turso.memoryGet.mockResolvedValue({ ...pageRow, status: 'published' });
    const res = await fetch(`${baseUrl}/api/wiki/pages/pg1/edit-request`, {
      method: 'POST',
      headers: bearer(signUser({ userId: 'user-9', username: 'Sub', role: 'user' })),
      body: JSON.stringify({ new_content: 'draft', reason: 'x' })
    });
    expect(res.status).toBe(200);
    expect((await res.json()).base_version).toBe(5);
  });

  it('returns 409 on stale approve and leaves the change PENDING (no writes)', async () => {
    mockChangeAndPage({ id: 'chg-1', status: 'PENDING', guide_id: 'pg1', user_id: 'user-9', username: 'Sub', new_content: 'draft', new_content_blocks: null, base_version: 3, change_reason: 'x' });
    const res = await fetch(`${baseUrl}/api/wiki/changes/chg-1/approve`, {
      method: 'POST',
      headers: bearer(ownerToken())
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.current_version).toBe(5);
    expect(body.base_version).toBe(3);
    expect(h.turso.memoryRun).not.toHaveBeenCalled();
    expect(h.turso.memoryBatch).not.toHaveBeenCalled();
  });

  it('approves when base_version matches the live version', async () => {
    mockChangeAndPage({ id: 'chg-2', status: 'PENDING', guide_id: 'pg1', user_id: 'user-9', username: 'Sub', new_content: 'draft', new_content_blocks: null, base_version: 5, change_reason: 'x' });
    const res = await fetch(`${baseUrl}/api/wiki/changes/chg-2/approve`, {
      method: 'POST',
      headers: bearer(ownerToken())
    });
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
    expect(h.turso.memoryBatch).toHaveBeenCalledTimes(1);
  });

  it('still approves legacy rows with a null base_version', async () => {
    mockChangeAndPage({ id: 'chg-3', status: 'PENDING', guide_id: 'pg1', user_id: 'user-9', username: 'Sub', new_content: 'draft', new_content_blocks: null, base_version: null, change_reason: 'x' });
    const res = await fetch(`${baseUrl}/api/wiki/changes/chg-3/approve`, {
      method: 'POST',
      headers: bearer(ownerToken())
    });
    expect(res.status).toBe(200);
    expect(h.turso.memoryBatch).toHaveBeenCalledTimes(1);
  });
});



describe('POST /api/user-events/:eventId/register', () => {
  it('rejects arbitrary status strings that would poison roster counters', async () => {
    const res = await fetch(`${baseUrl}/api/user-events/evt-1/register`, {
      method: 'POST',
      headers: bearer(userToken()),
      body: JSON.stringify({ status: '<img src=x onerror=alert(1)>' })
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('Invalid status');
  });

  it('accepts legitimate statuses', async () => {
    const res = await fetch(`${baseUrl}/api/user-events/evt-1/register`, {
      method: 'POST',
      headers: bearer(userToken()),
      body: JSON.stringify({ status: 'tentative' })
    });


    expect([404, 200]).toContain(res.status);
  });
});



describe('WebSocket upgrade origin enforcement', () => {
  it('refuses upgrades with a foreign Origin header', async () => {
    const { WebSocket } = await import('ws');
    const evil = await new Promise((resolve) => {
      const sock = new WebSocket(`ws://127.0.0.1:${new URL(baseUrl).port}/ws`, {
        headers: { origin: 'https://evil.example' }
      });
      sock.on('unexpected-response', (_req, res) => resolve(res.statusCode));
      sock.on('error', () => resolve('error'));
      sock.on('open', () => resolve('open'));
    });
    expect(evil).toBe(403);
  });

  it('allows same-origin upgrades for a valid owner session', async () => {
    const { WebSocket } = await import('ws');
    const port = new URL(baseUrl).port;
    const outcome = await new Promise((resolve) => {
      const sock = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
        headers: {
          origin: `http://127.0.0.1:${port}`,
          cookie: `jwt_token=${signUser({ userId: 'owner-1', username: 'O', role: 'owner' })}`
        }
      });
      sock.on('open', () => { sock.close(); resolve('open'); });
      sock.on('unexpected-response', (_req, res) => resolve(res.statusCode));
      sock.on('error', (e) => resolve('error:' + e.message));
    });
    expect(outcome).toBe('open');
  }, 10000);
});



describe('API 404 contract', () => {
  it('unknown endpoints return JSON, never HTML', async () => {
    const res = await fetch(`${baseUrl}/api/definitely/not/here`);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect((await res.json()).status).toBe(404);
  });
});



describe('static asset path traversal', () => {
  it('does not serve source files from outside public/', async () => {




    const res = await fetch(`${baseUrl}/../../../src/web-core.js`);
    const text = await res.text();
    expect(text).not.toContain("import 'dotenv/config'");
    expect(text).not.toContain('export');
  });

  it('does not leak the .env file', async () => {
    const res = await fetch(`${baseUrl}/../../../.env`);
    const text = await res.text();
    expect(text).not.toContain('JWT_SECRET=');
    expect(text).not.toContain('DISCORD_TOKEN=');
  });

  it('still serves legitimate assets from public/', async () => {
    const res = await fetch(`${baseUrl}/core.js`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('const State');
  });
});


describe('/api/cluster/db-snapshot peer auth', () => {
  it('rejects a wrong shared secret with 403', async () => {
    const res = await fetch(`${baseUrl}/api/cluster/db-snapshot`, {
      headers: { 'x-cluster-secret': 'definitely-wrong-secret' }
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain('Unauthorized');
  });

  it('fails closed with 503 when no secret is configured', async () => {
    const prevCluster = process.env.CLUSTER_SYNC_SECRET;
    const prevJwt = process.env.JWT_SECRET;
    delete process.env.CLUSTER_SYNC_SECRET;
    delete process.env.JWT_SECRET;
    try {
      const res = await fetch(`${baseUrl}/api/cluster/db-snapshot`, {
        headers: { 'x-cluster-secret': 'anything' }
      });
      expect(res.status).toBe(503);
    } finally {
      if (prevCluster !== undefined) process.env.CLUSTER_SYNC_SECRET = prevCluster;
      if (prevJwt !== undefined) process.env.JWT_SECRET = prevJwt;
    }
  });

  it('owner-gated cluster routes reject non-owners', async () => {
    const res = await fetch(`${baseUrl}/api/cluster/telemetry`, {
      headers: bearer(userToken())
    });
    expect(res.status).toBe(403);
  });
});



describe('/api/bot/control contract', () => {
  it('rejects unknown actions with 400 (owner)', async () => {
    const res = await fetch(`${baseUrl}/api/bot/control/no-such-action`, {
      method: 'POST',
      headers: bearer(ownerToken()),
      body: JSON.stringify({})
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('Unknown action');
  });

  it('rejects non-owners on owner-only actions', async () => {
    const res = await fetch(`${baseUrl}/api/bot/control/reload-config`, {
      method: 'POST',
      headers: bearer(userToken()),
      body: JSON.stringify({})
    });
    expect(res.status).toBe(403);
  });

  it('rejects unauthenticated callers', async () => {
    const res = await fetch(`${baseUrl}/api/bot/control/clear-cache`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({})
    });
    expect(res.status).toBe(401);
  });

  it('rejects empty announcements with 400 before touching Discord', async () => {
    const res = await fetch(`${baseUrl}/api/bot/control/announcement`, {
      method: 'POST',
      headers: bearer(ownerToken()),
      body: JSON.stringify({ messageText: '' })
    });
    expect(res.status).toBe(400);
  });

  it('rejects overlong announcements with 400', async () => {
    const res = await fetch(`${baseUrl}/api/bot/control/announcement`, {
      method: 'POST',
      headers: bearer(ownerToken()),
      body: JSON.stringify({ messageText: 'x'.repeat(2001) })
    });
    expect(res.status).toBe(400);
  });
});

describe('/api/owner/console/exec gate', () => {
  it('is disabled without explicit opt-in (403), even for the owner', async () => {
    const res = await fetch(`${baseUrl}/api/owner/console/exec`, {
      method: 'POST',
      headers: bearer(ownerToken()),
      body: JSON.stringify({ command: 'whoami' })
    });
    expect(res.status).toBe(403);
  });

  it('rejects non-owners regardless of the gate', async () => {
    const res = await fetch(`${baseUrl}/api/owner/console/exec`, {
      method: 'POST',
      headers: bearer(userToken()),
      body: JSON.stringify({ command: 'whoami' })
    });
    expect(res.status).toBe(403);
  });
});

describe('/api/system/stats auth', () => {
  it('rejects non-owners', async () => {
    const res = await fetch(`${baseUrl}/api/system/stats`, {
      headers: bearer(userToken())
    });
    expect(res.status).toBe(403);
  });

  it('returns version + runtime block for the owner', async () => {
    const res = await fetch(`${baseUrl}/api/system/stats`, {
      headers: bearer(ownerToken())
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.version).toMatchObject({ source: expect.any(String) });
    if (data.version.source === 'git') {
      expect(data.version.short).toMatch(/^[0-9a-f]{7,10}$/);
      expect(data.version.timestamp).toEqual(expect.any(Number));
    }
    expect(data.runtime).toMatchObject({
      uptimeSec: expect.any(Number),
      heapUsedMB: expect.any(Number),
      env: expect.any(String),
      dbMode: expect.any(String)
    });
  });
});



describe('concurrent owner mutations', () => {
  it('handles concurrent maintenance toggles without lost writes', async () => {
    const bodies = Array.from({ length: 5 }, (_, i) =>
      fetch(`${baseUrl}/api/bot/control/maintenance`, {
        method: 'POST',
        headers: bearer(ownerToken()),
        body: JSON.stringify({ enable: i % 2 === 0 })
      })
    );
    const results = await Promise.all(bodies);
    expect(results.every(r => r.status === 200)).toBe(true);

    expect(h.turso.memoryRun.mock.calls.length).toBe(5);
  });
});

describe('sensitive database reads', () => {

  it('rejects non-owners from database stats', async () => {
    const res = await fetch(`${baseUrl}/api/database/stats`, {
      headers: bearer(userToken())
    });
    expect(res.status).toBe(403);
  });

  it('rejects non-owners from table export', async () => {
    const res = await fetch(`${baseUrl}/api/database/export/sqlite/profiles`, {
      headers: bearer(userToken())
    });
    expect(res.status).toBe(403);
  });
});



describe('wiki page author authorization', () => {
  const ownPage = { id: 'page-1', slug: 'my-page', title: 'My Page', created_by: 'user-1' };

  it('lets the author delete their own page', async () => {
    h.turso.memoryGet
      .mockResolvedValueOnce(ownPage)
      .mockResolvedValueOnce(null);
    const res = await fetch(`${baseUrl}/api/wiki/pages/page-1`, {
      method: 'DELETE',
      headers: bearer(userToken())
    });
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
  });

  it('blocks a non-author from deleting someone else\'s page', async () => {
    h.turso.memoryGet
      .mockResolvedValueOnce({ ...ownPage, created_by: 'someone-else' })
      .mockResolvedValueOnce(null);
    const res = await fetch(`${baseUrl}/api/wiki/pages/page-1`, {
      method: 'DELETE',
      headers: bearer(userToken())
    });
    expect(res.status).toBe(403);
  });
});


describe('/api/bot/status live facts', () => {
  it('reports the package.json version and a real dbMode', async () => {
    const { createRequire } = await import('module');
    const require = createRequire(import.meta.url);
    const pkg = require('../../package.json');
    const res = await fetch(`${baseUrl}/api/bot/status`, {
      headers: bearer(ownerToken())
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.version).toBe(pkg.version);
    expect(typeof data.dbMode).toBe('string');
    expect(data.githubDb).toMatchObject({ configured: expect.any(Boolean) });
    expect(typeof data.uptime).toBe('number');
  });
});


describe('/auth/login next handling', () => {
  const manual = { redirect: 'manual' };

  it('stores a safe same-origin target for post-login return', async () => {
    const res = await fetch(`${baseUrl}/auth/login?next=${encodeURIComponent('/guild-events?guild=123')}`, manual);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('discord.com');
    const cookies = res.headers.getSetCookie ? res.headers.getSetCookie().join(';') : (res.headers.get('set-cookie') || '');
    expect(cookies).toContain('oauth_next=');
  });

  it('refuses to store an off-origin target (no open redirect)', async () => {
    const res = await fetch(`${baseUrl}/auth/login?next=${encodeURIComponent('https://evil.example/phish')}`, manual);
    expect(res.status).toBe(302);
    const cookies = res.headers.getSetCookie ? res.headers.getSetCookie().join(';') : (res.headers.get('set-cookie') || '');
    expect(cookies).not.toContain('oauth_next=https');
  });
});


describe('/api/user/chat/history pagination', () => {

  const rowsDesc = (n) => Array.from({ length: n }, (_, i) => {
    const t = n - 1 - i;
    return { role: t % 2 ? 'assistant' : 'user', content: `msg-${t}`, timestamp: 1000 + t, model_used: 'groq' };
  });

  it('caps page size and reports hasMore', async () => {
    h.turso.memoryAll.mockResolvedValueOnce(rowsDesc(5));
    const res = await fetch(`${baseUrl}/api/user/chat/history?limit=2`, {
      headers: bearer(ownerToken())
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.history).toHaveLength(2);
    expect(data.hasMore).toBe(true);
  });

  it('returns oldest-first order within a page', async () => {
    h.turso.memoryAll.mockResolvedValueOnce(rowsDesc(3));
    const res = await fetch(`${baseUrl}/api/user/chat/history?limit=100`, {
      headers: bearer(ownerToken())
    });
    const data = await res.json();
    expect(data.hasMore).toBe(false);
    expect(data.history.map(m => m.content)).toEqual(['msg-0', 'msg-1', 'msg-2']);
  });
});



describe('/api/cluster/nodes auth + validation', () => {
  it('rejects non-owners from details, logs and restart', async () => {
    for (const [method, path] of [
      ['GET', '/api/cluster/nodes/moonstomper/details'],
      ['GET', '/api/cluster/nodes/moonstomper/logs?minutes=5'],
      ['POST', '/api/cluster/restart/moonstomper']
    ]) {
      const res = await fetch(`${baseUrl}${path}`, { method, headers: bearer(userToken()) });
      expect(res.status).toBe(403);
    }
  });

  it('returns 404 for unknown nodes without touching the Render API', async () => {
    for (const [method, path] of [
      ['GET', '/api/cluster/nodes/no-such-node/details'],
      ['GET', '/api/cluster/nodes/no-such-node/logs'],
      ['POST', '/api/cluster/restart/no-such-node']
    ]) {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { ...bearer(ownerToken()), 'content-type': 'application/json' }
      });
      expect(res.status).toBe(404);
    }
  });
});







describe('/api/user/chat stream liveness', () => {
  it('delivers chunk + done events for a wiki-mode message', async () => {
    const realFetch = global.fetch;
    global.fetch = vi.fn().mockRejectedValue(new Error('no provider in test'));
    try {
      const res = await realFetch(`${baseUrl}/api/user/chat`, {
        method: 'POST',
        headers: { ...bearer(ownerToken()), 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'zzq-no-such-wiki-topic-zzq', mode: 'wiki' })
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const text = await res.text();
      const events = text.split('\n\n').filter(b => b.startsWith('data: '));
      expect(events.length).toBeGreaterThan(0);
      const last = JSON.parse(events[events.length - 1].slice(6));
      expect(last.type).toBe('done');
    } finally {
      global.fetch = realFetch;
    }
  });
});


describe('Voice bridge AudioWorklet CSP & static asset', () => {
  it('serves CSP with blob: allowed in script-src and worker-src for AudioWorklet', async () => {
    const res = await fetch(`${baseUrl}/health`);
    const csp = res.headers.get('content-security-policy') || '';
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' blob:");
    expect(csp).toContain("worker-src 'self' blob:");

    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
  });

  it('serves /beta/bridge-worklet.js statically with javascript content-type', async () => {
    const res = await fetch(`${baseUrl}/beta/bridge-worklet.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/javascript');
    const text = await res.text();
    expect(text).toContain('MoonBridgeTap');
    expect(text).toContain('MoonBridgePlay');
  });
});







describe('PRJ-45 third-party script integrity & CSP', () => {
  const html = fs.readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');

  it('every remote dashboard script carries sha384 SRI + crossorigin', () => {
    const tags = [...html.matchAll(/<script\b[^>]*\bsrc="https?:\/\/[^"]+"[^>]*>/gi)].map(m => m[0]);
    for (const tag of tags) {
      expect(tag).toMatch(/\bintegrity="sha384-[A-Za-z0-9+/=]+"/);
      expect(tag).toMatch(/\bcrossorigin="anonymous"/);
    }



    const remote = [...html.matchAll(/<script\b[^>]*\bsrc="(https?:\/\/[^"]+)"/gi)].map(m => m[1]);
    expect(remote).toHaveLength(0);
  });

  it('hosts the pinned lucide build itself, byte-identical to the former CDN file', () => {
    expect(html).toContain('src="/vendor/lucide-0.460.0.min.js"');
    const file = fs.readFileSync(new URL('./public/vendor/lucide-0.460.0.min.js', import.meta.url));
    const hash = createHash('sha384').update(file).digest('base64');
    expect(hash).toBe('ieG+IKD0d/ZPXyCBTMVAbqsQdns8QGJR/e26WMw7M4fkaI/rHcS/YIoi+ah9WGge');
  });

  it('loads ace same-origin and keeps marked/diff SRI-pinned in the wiki loader', () => {
    const remote = [...html.matchAll(/<script\b[^>]*\bsrc="(https?:\/\/[^"]+)"/gi)].map(m => m[1]);
    expect(remote).toHaveLength(0);
    expect(html).not.toMatch(/cdn\.jsdelivr\.net|marked@|diff@/);
    expect(html).not.toContain('src="/vendor/ace/ace.js"');
    for (const file of ['ace.js', 'mode-json.js', 'theme-tomorrow_night_eighties.js', 'worker-json.js', 'LICENSE']) {
      expect(fs.existsSync(new URL(`./public/vendor/ace/${file}`, import.meta.url))).toBe(true);
    }


    const loader = fs.readFileSync(new URL('./public/js/wiki-vendor.js', import.meta.url), 'utf8');
    for (const [url, hash] of [
      ['https://cdn.jsdelivr.net/npm/marked@9.1.6/marked.min.js', 'sha384-odPBjvtXVM/5hOYIr3A1dB+flh0c3wAT3bSesIOqEGmyUA4JoKf/YTWy0XKOYAY7'],
      ['https://cdn.jsdelivr.net/npm/diff@5.2.0/dist/diff.min.js', 'sha384-lJJVaUgxmk/PVfQnAsGN1QuJZrE+n6bg2EMu33yVZOJ2av/3UzTHbmnPCI7ENJYa'],
    ]) {
      expect(loader).toContain(url);
      expect(loader).toContain(hash);
    }
    expect(loader).toContain("script.crossOrigin = 'anonymous'");
    expect(loader).toContain("const ACE_URL = '/vendor/ace/ace.js';");
  });

  it('serves the vendored ace bundle from the same origin', async () => {
    for (const file of ['ace.js', 'mode-json.js', 'theme-tomorrow_night_eighties.js', 'worker-json.js']) {
      const res = await fetch(`${baseUrl}/vendor/ace/${file}`);
      expect(res.status, file).toBe(200);
      expect(res.headers.get('content-type'), file).toContain('javascript');
    }
  });

  it('serves self-hosted client OCR bundles, wasm, and tessdata from the same origin', async () => {
    const checks = [
      ['/vendor/ocr/tesseract/tesseract.esm.min.js', 'javascript'],
      ['/vendor/ocr/tesseract/worker.min.js', 'javascript'],
      ['/vendor/ocr/tesseract-core/tesseract-core-simd-lstm.wasm.js', 'javascript'],
      ['/vendor/ocr/ort/ort.wasm.min.mjs', 'javascript'],
      ['/vendor/ocr/ort/ort-wasm-simd-threaded.mjs', 'javascript'],
      ['/vendor/ocr/ort/ort-wasm-simd-threaded.wasm', 'application/wasm'],
      ['/vendor/ocr/tessdata/eng.traineddata.gz', 'application/gzip'],
      ['/vendor/ocr/tessdata/kor.traineddata.gz', 'application/gzip'],
    ];
    for (const [assetPath, expectedType] of checks) {
      const res = await fetch(`${baseUrl}${assetPath}`);
      expect(res.status, assetPath).toBe(200);
      expect(res.headers.get('content-type'), assetPath).toContain(expectedType);
    }
    const trav = await fetch(`${baseUrl}/vendor/ocr/tessdata/..%2f..%2fpackage.json`);
    expect(trav.status).toBe(404);
  });

  it('CSP is explicit: no unsafe-eval, no wildcard hosts, named image hosts', async () => {
    const res = await fetch(`${baseUrl}/health`);
    const csp = res.headers.get('content-security-policy') || '';
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' blob: https://unpkg.com https://cdn.jsdelivr.net https://static.cloudflareinsights.com");
    expect(csp.replace(/'wasm-unsafe-eval'/g, '')).not.toContain('unsafe-eval'); // wasm-only allowance for browser OCR
    expect(csp).not.toContain('*');


    expect(csp).toContain("img-src 'self' data: blob: https: https://cdn.discordapp.com https://media.discordapp.net");
    expect(csp).toContain("frame-src 'self' https://www.youtube.com https://player.twitch.tv");
  });
});




describe('/downloads/:filename path traversal', () => {
  it('refuses encoded ../ traversal to a repo-root file', async () => {
    const res = await fetch(`${baseUrl}/downloads/..%2f..%2fpackage.json`);
    expect(res.status).toBe(404);


    expect(res.headers.get('content-type') || '').toContain('application/json');
    const text = await res.text();
    expect(text).not.toContain('"name": "moonstomper"');
    expect(text).not.toContain('"version": "1.0.23"');
  });

  it('refuses a doubly-encoded dot segment traversal (%2e%2e%2f)', async () => {
    const res = await fetch(`${baseUrl}/downloads/%2e%2e%2f%2e%2e%2fpackage.json`);
    expect(res.status).toBe(404);
    const text = await res.text();
    expect(text).not.toContain('"name": "moonstomper"');
  });

  it('refuses a backslash-separated traversal', async () => {
    const res = await fetch(`${baseUrl}/downloads/..%5c..%5cpackage.json`);
    expect(res.status).toBe(404);
  });

  it('refuses traversal to a file that exists just outside the root', async () => {
    const res = await fetch(`${baseUrl}/downloads/..%2fREADME.md`);
    expect(res.status).toBe(404);
    const text = await res.text();
    expect(text).not.toContain('# MoonStomper');
  });

  it('refuses an absolute path outside the root', async () => {
    const res = await fetch(`${baseUrl}/downloads/%2fetc%2fpasswd`);
    expect(res.status).toBe(404);
  });

  it.skipIf(DOTTED_CHECKOUT)('still serves a legitimate file from the download directory', async () => {
    const res = await fetch(`${baseUrl}/downloads/app.manifest`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition') || '').toContain('app.manifest');
    expect(await res.text()).toContain('assembly');
  });

  it('answers a missing name with the same 404 shape', async () => {
    const res = await fetch(`${baseUrl}/downloads/no-such-file.bin`);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type') || '').toContain('application/json');
  });
});

describe('legacy download compat paths are gone', () => {
  it('/api/downloads/info exposes no legacy fields', async () => {
    const res = await fetch(`${baseUrl}/api/downloads/info`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).not.toHaveProperty('legacy_pc');
    expect(body).not.toHaveProperty('legacy_mobile');
    expect(body.pc).toBeDefined();
    expect(body.mobile).toBeDefined();
  });

  it('refuses the removed legacy-pc/legacy-mobile direct targets', async () => {
    for (const target of ['legacy-pc', 'legacy-mobile']) {
      const res = await fetch(`${baseUrl}/downloads/direct/${target}`);
      expect(res.status, `target=${target}`).toBe(404);
    }
  });
});

describe('/downloads symlink escape (PRJ-71)', () => {
  const betaPc = fileURLToPath(new URL('../../beta/pc', import.meta.url));
  const SECRET = 'outside-root-secret-do-not-serve';

  it('refuses a symlink inside beta/pc that points outside the download root', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-download-escape-'));
    const secretFile = path.join(outside, 'secret.txt');
    fs.writeFileSync(secretFile, SECRET);

    const base = `qa-escape-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    let linkPath = null;
    let request = null;
    try {
      try {
        linkPath = path.join(betaPc, `${base}.txt`);
        fs.symlinkSync(secretFile, linkPath, 'file');
        request = `${base}.txt`;
      } catch (err) {
        if (!['EPERM', 'EACCES', 'UNKNOWN', 'EINVAL'].includes(err.code)) throw err;
        linkPath = path.join(betaPc, base);
        fs.symlinkSync(outside, linkPath, 'junction');
        request = `${base}%2fsecret.txt`;
      }

      const res = await fetch(`${baseUrl}/downloads/${request}`);
      expect(res.status).toBe(404);
      expect(res.headers.get('content-type') || '').toContain('application/json');
      expect(await res.text()).not.toContain(SECRET);
    } finally {
      if (linkPath) fs.rmSync(linkPath, { force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('direct route refuses encoded traversal and only serves its fixed targets', async () => {
    const traversal = await fetch(`${baseUrl}/downloads/direct/..%2f..%2fpackage.json`);
    expect(traversal.status).toBe(404);
    expect(traversal.headers.get('content-type') || '').toContain('application/json');
    expect(await traversal.text()).not.toContain('"name": "moonstomper"');

    const arbitrary = await fetch(`${baseUrl}/downloads/direct/app.manifest`);
    expect(arbitrary.status).toBe(404);
  });
});






describe('trusted client identity', () => {
  it('buckets rate limits per edge-appended client, and a forged prefix cannot reset the bucket', async () => {
    const ip = '203.0.113.51';
    for (let i = 0; i < 30; i++) {
      const res = await fetch(`${baseUrl}/auth/probe-${i}`, {
        headers: { 'x-forwarded-for': `10.1.0.${i % 250}, ${ip}` },
      });
      expect(res.status).not.toBe(429);
    }


    const spoofed = await fetch(`${baseUrl}/auth/probe-after`, {
      headers: { 'x-forwarded-for': `9.9.9.9, ${ip}` },
    });
    expect(spoofed.status).toBe(429);


    const otherClient = await fetch(`${baseUrl}/auth/probe-other`, {
      headers: { 'x-forwarded-for': '203.0.113.52' },
    });
    expect(otherClient.status).not.toBe(429);
    expect(otherClient.headers.get('content-type') || '').toContain('application/json');
  }, 30000);

  it('gives two cookie-less requests from the SAME source IP different guest histories', async () => {
    const channelFor = async (forwardedFor) => {
      h.turso.memoryAll.mockClear();
      const res = await fetch(`${baseUrl}/api/user/chat/history`, {
        headers: { 'x-forwarded-for': forwardedFor },
      });
      expect(res.status).toBe(200);
      const historyCall = h.turso.memoryAll.mock.calls.find(([, args]) => Array.isArray(args) && String(args[0]).startsWith('web-chat-guest_'));
      expect(historyCall, 'guest history query should key on a guest channel').toBeTruthy();
      return {
        channel: historyCall[1][0],
        cookie: (res.headers.get('set-cookie') || '').split(';')[0],
      };
    };

    const a = await channelFor('203.0.113.61');
    const b = await channelFor('203.0.113.61');

    expect(a.channel).toMatch(/^web-chat-guest_[0-9a-f]{16}$/);
    expect(a.channel).not.toBe(b.channel);
    expect(a.cookie).toContain('ms_guest=');
    expect(a.cookie).not.toBe(b.cookie);
  }, 30000);

  it('keeps a guest history across an IP change when the signed cookie is presented', async () => {
    const first = await fetch(`${baseUrl}/api/user/chat/history`, {
      headers: { 'x-forwarded-for': '203.0.113.71' },
    });
    expect(first.status).toBe(200);
    const cookie = (first.headers.get('set-cookie') || '').split(';')[0];
    expect(cookie).toContain('ms_guest=');
    const firstCall = h.turso.memoryAll.mock.calls.find(([, args]) => Array.isArray(args) && String(args[0]).startsWith('web-chat-guest_'));
    expect(firstCall).toBeTruthy();
    const channel = firstCall[1][0];

    h.turso.memoryAll.mockClear();
    const second = await fetch(`${baseUrl}/api/user/chat/history`, {
      headers: { cookie, 'x-forwarded-for': '198.51.100.99' },
    });
    expect(second.status).toBe(200);
    const secondCall = h.turso.memoryAll.mock.calls.find(([, args]) => Array.isArray(args) && String(args[0]).startsWith('web-chat-guest_'));
    expect(secondCall).toBeTruthy();
    expect(secondCall[1][0]).toBe(channel);

    expect(second.headers.get('set-cookie') || '').not.toContain('ms_guest=');
  }, 30000);

  it('rejects a forged guest cookie instead of letting it pick a tenant', async () => {
    const res = await fetch(`${baseUrl}/api/user/chat/history`, {
      headers: {
        cookie: 'ms_guest=guest_0123456789abcdef.forged-signature',
        'x-forwarded-for': '203.0.113.72',
      },
    });
    expect(res.status).toBe(200);
    const historyCall = h.turso.memoryAll.mock.calls.find(([, args]) => Array.isArray(args) && String(args[0]).startsWith('web-chat-guest_'));
    expect(historyCall).toBeTruthy();
    expect(historyCall[1][0]).not.toContain('0123456789abcdef');
    expect((res.headers.get('set-cookie') || '')).toContain('ms_guest=');
  }, 30000);
});

describe('auth limiter scope', () => {
  it('does not rate-limit the /auth/user session check', async () => {
    for (let i = 0; i < 40; i++) {
      const res = await fetch(`${baseUrl}/auth/user`);
      expect(res.status, `attempt ${i + 1}`).toBe(200);
    }
  }, 30000);
});

describe('/api/rum payload shape', () => {
  it('accepts the sample array the SPA beacons', async () => {
    const res = await fetch(`${baseUrl}/api/rum`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([
        { metric: 'lcp', value: 1234, path: '/' },
        { metric: 'inp', value: 12, path: '/' }
      ])
    });
    expect(res.status).toBe(204);
  });

  it('still accepts a single sample and rejects empty or malformed beacons', async () => {
    const single = await fetch(`${baseUrl}/api/rum`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ metric: 'lcp', value: 99, path: '/' })
    });
    expect(single.status).toBe(204);

    const bad = await fetch(`${baseUrl}/api/rum`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([{ metric: 'lcp', value: 'not-a-number' }])
    });
    expect(bad.status).toBe(400);
  });
});

describe('cluster info disclosure (/health, /api/instance)', () => {
  it('redacts /health for anonymous clients and grants no CORS', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(null);
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.databases.memory).toBe(true);
    expect(body.instance).toHaveProperty('id');
    expect(body.instance).not.toHaveProperty('url');
    expect(body.cluster).toBeUndefined();
    expect(body.bandwidth).toBeUndefined();
    expect(body.sync).toBeUndefined();
    expect(body.githubDb).toBeUndefined();
    expect(body.redacted).toBe(true);
  });

  it('serves the full /health payload to cluster peers', async () => {
    const res = await fetch(`${baseUrl}/health`, { headers: { origin: baseUrl, 'x-cluster-secret': getClusterSecret() } });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(baseUrl);
    const body = await res.json();
    expect(body.cluster).toBeDefined();
    expect(body.instance).toHaveProperty('url');
    expect(body.redacted).toBeUndefined();
  });

  it('no longer reflects a foreign Origin into CORS on /health', async () => {
    const res = await fetch(`${baseUrl}/health`, { headers: { origin: 'https://evil.example' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(null);
    const body = await res.json();
    expect(body.cluster).toBeUndefined();
    expect(body.redacted).toBe(true);
  });

  it('honors CLUSTER_INFO_ORIGINS for /health', async () => {
    process.env.CLUSTER_INFO_ORIGINS = 'https://ops.example.com';
    try {
      const res = await fetch(`${baseUrl}/health`, { headers: { origin: 'https://ops.example.com' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('https://ops.example.com');
      expect((await res.json()).cluster).toBeDefined();
    } finally {
      delete process.env.CLUSTER_INFO_ORIGINS;
    }
  });

  it('redacts /api/instance for anonymous clients', async () => {
    const res = await fetch(`${baseUrl}/api/instance`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.servedBy).toBeDefined();
    expect(typeof body.selfIsPrimary).toBe('boolean');
    expect(body.redacted).toBe(true);
    expect(body.cluster).toBeUndefined();
    expect(body.sync).toBeUndefined();
    expect(body.bandwidth).toBeUndefined();
  });

  it('serves the full /api/instance payload to cluster peers only', async () => {
    expect((await (await fetch(`${baseUrl}/api/instance`, { headers: { origin: baseUrl } })).json()).redacted).toBe(true);
    const res = await fetch(`${baseUrl}/api/instance`, { headers: { 'x-cluster-secret': getClusterSecret() } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.cluster).toBeDefined();
    expect(body.servedBy).toBeDefined();
    expect(body.redacted).toBeUndefined();
  });
});
