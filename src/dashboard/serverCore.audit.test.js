import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-core-'));
process.env.MEM_DB_PATH = path.join(dir, 'memory.db');
process.env.ENCRYPTION_SECRET = 'ab'.repeat(32);
process.env.CLUSTER_SYNC_SECRET = 'warmup-secret';
delete process.env.GITHUB_DB_TOKEN;
delete process.env.GROQ_API_KEY;

vi.mock('../utils/activeMemberSync.js', async (original) => ({
  ...(await original()), syncMemberProfileInAllGuilds: vi.fn(async () => {})
}));
const pull = vi.hoisted(() => ({ calls: 0, pushes: 0 }));
vi.mock('../database/githubDbSync.js', async (original) => ({
  ...(await original()),
  pullFromGithub: vi.fn(async () => { pull.calls += 1; return { success: true }; }),
  saveAllGithubTables: vi.fn(async () => { pull.pushes += 1; return { success: true }; })
}));

const SECRET = 'core-test-secret-0123456789abcdef0123456789';
const GUILD = '111111111111111111';
const ADMIN = '222222222222222222';
const PLAYER = '333333333333333333';
const STRANGER = '444444444444444444';
let baseUrl; let db; let memory; let realFetch;

const sign = (payload) => jwt.sign(payload, SECRET, { expiresIn: '1h' });
const admin = () => sign({ userId: ADMIN, username: 'admin', role: 'server_admin', managedGuilds: [GUILD], sharedGuilds: [GUILD] });
const owner = () => sign({ userId: 'owner-1', username: 'owner', role: 'owner', managedGuilds: [], sharedGuilds: [] });
const player = () => sign({ userId: PLAYER, username: 'player', role: 'user', managedGuilds: [], sharedGuilds: [GUILD] });
async function call(route, { token, method = 'GET', body, headers = {} } = {}) {
  const res = await realFetch(baseUrl + route, {
    method, redirect: 'manual',
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, json, text, headers: res.headers };
}

beforeAll(async () => {
  realFetch = globalThis.fetch;
  const { startTestDashboard } = await import('../test/helpers/dashboardServer.js');
  memory = await import('../database/memoryDb.js');
  memory.initializeMemorySchemas();
  db = memory.db;
  const members = new Map([ADMIN, PLAYER].map((id) => [id, {
    id, user: { id, username: `name-${id}`, displayAvatarURL: () => null },
    permissions: { has: () => id === ADMIN }
  }]));
  const guild = {
    id: GUILD, name: 'Guild', memberCount: 2, ownerId: ADMIN, iconURL: () => null,
    members: { cache: members, fetch: async (arg) => {
      const id = typeof arg === 'object' ? arg.user : arg;
      if (members.has(id)) return members.get(id);
      throw Object.assign(new Error('Unknown Member'), { code: 10007 });
    } },
    channels: { cache: new Map() }, roles: { cache: new Map() }
  };
  const client = {
    guilds: { cache: new Map([[GUILD, guild]]) }, channels: { cache: new Map() },
    users: { cache: new Map(), fetch: async () => null }, isReady: () => true, user: { id: 'bot' }
  };
  const { registerClient, setClientInstance } = await import('../utils/clientInstance.js');
  (setClientInstance || registerClient)?.(client);
  ({ baseUrl } = await startTestDashboard({ jwtSecret: SECRET, client }));
}, 40000);

afterAll(() => { globalThis.fetch = realFetch; });

describe('server Groq key', () => {
  it('is stored encrypted, never returned, and still usable by the key pool', async () => {
    const saved = await call(`/api/guild/${GUILD}/settings`, { token: admin(), method: 'POST', body: { config: { groq_api_key: 'gsk_test_server_key_123456' } } });
    expect(saved.status).toBe(200);
    const raw = db.prepare('SELECT config_data FROM guild_config WHERE guild_id = ?').get(GUILD).config_data;
    expect(raw).not.toContain('gsk_test_server_key');
    const overview = await call(`/api/guild/${GUILD}/overview`, { token: admin() });
    expect(overview.status).toBe(200);
    expect(overview.json.config.groq_api_key).toBeUndefined();
    expect(overview.json.config.groq_api_key_set).toBe(true);
    const settings = await call(`/api/guild/${GUILD}/settings`, { token: admin() });
    expect(settings.json.config.groq_api_key_hint.startsWith('gsk_')).toBe(true);
    const { getAPIKeysPool } = await import('../utils/modelRouter.js');
    expect(getAPIKeysPool(GUILD).map((k) => k.key)).toContain('gsk_test_server_key_123456');
  });

  it('keeps working for keys saved as plain text before', async () => {
    const { saveGuildConfig } = await import('../database/db.js');
    saveGuildConfig('999999999999999999', { groq_api_key: 'gsk_old_plain_key' });
    const { getAPIKeysPool } = await import('../utils/modelRouter.js');
    expect(getAPIKeysPool('999999999999999999').map((k) => k.key)).toContain('gsk_old_plain_key');
  });
});

describe('modules', () => {
  it('lets a server admin switch profiles only', async () => {
    db.prepare("INSERT OR REPLACE INTO guild_approval (guild_id, guild_name, status, modules, updated_at) VALUES (?, 'Guild', 'approved', '{\"nameplate\":false,\"ai\":false}', 1)").run(GUILD);
    await call(`/api/guild/${GUILD}/settings`, { token: admin(), method: 'POST', body: { modules: { nameplate: true, ai: true, secret: true } } });
    expect(JSON.parse(db.prepare('SELECT modules FROM guild_approval WHERE guild_id = ?').get(GUILD).modules)).toEqual({ nameplate: true, ai: false });
  });
  it('rejects a module name that is not a plain key', async () => {
    const res = await call(`/api/guild/${GUILD}/request-module`, { token: admin(), method: 'POST', body: { moduleKey: '@everyone hi' } });
    expect(res.status).toBe(400);
  });
});

describe('contributed keys', () => {
  it('toggles and deletes report success, refresh the pool, and respect a revoke', async () => {
    const id = memory.addContributedKey(PLAYER, 'player', 'gsk_contributed_key_1');
    expect(memory.getActiveKeys('groq').some((k) => k.key_id === id)).toBe(true);
    expect((await call('/api/user/keys/toggle', { token: player(), method: 'POST', body: { keyId: id, status: 'DISABLED' } })).status).toBe(200);
    expect(memory.getActiveKeys('groq').some((k) => k.key_id === id)).toBe(false);
    await call('/api/user/keys/toggle', { token: player(), method: 'POST', body: { keyId: id, status: 'ACTIVE' } });
    expect(memory.getActiveKeys('groq').some((k) => k.key_id === id)).toBe(true);
    const listed = await call('/api/owner/keys', { token: owner() });
    expect(listed.json.keys[0].key_hint.startsWith('gsk_')).toBe(true);
    expect(listed.text).not.toContain('gsk_contributed_key_1');
    await call(`/api/owner/keys/${id}/revoke`, { token: owner(), method: 'POST' });
    expect(memory.getActiveKeys('groq').some((k) => k.key_id === id)).toBe(false);
    expect((await call('/api/user/keys/toggle', { token: player(), method: 'POST', body: { keyId: id, status: 'ACTIVE' } })).status).toBe(400);
    expect(db.prepare('SELECT status FROM contributed_keys WHERE key_id = ?').get(id).status).toBe('REVOKED');
    expect((await call(`/api/user/keys/${id}`, { token: player(), method: 'DELETE' })).status).toBe(200);
  });
});

describe('vacation clear', () => {
  it('works for members only and keeps the player name', async () => {
    const { saveProfile, getProfile } = await import('../database/db.js');
    saveProfile(PLAYER, { vacation: { on_vacation: true } }, 'player');
    saveProfile(STRANGER, { vacation: { on_vacation: true } }, 'stranger');
    const other = await call(`/api/guild/${GUILD}/vacation/clear`, { token: admin(), method: 'POST', body: { targetUserId: STRANGER } });
    expect(other.status).toBe(404);
    expect(getProfile(STRANGER).vacation.on_vacation).toBe(true);
    const own = await call(`/api/guild/${GUILD}/vacation/clear`, { token: admin(), method: 'POST', body: { targetUserId: PLAYER } });
    expect(own.status).toBe(200);
    expect(db.prepare('SELECT username FROM profiles WHERE user_id = ?').get(PLAYER).username).not.toBe('admin');
  });
});

describe('sign in', () => {
  const login = async (query = '?next=/wiki') => {
    const res = await call(`/auth/login${query}`);
    const state = new URL(res.headers.get('location')).searchParams.get('state');
    const setCookie = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie().join(', ')
      : (res.headers.get('set-cookie') || '');
    const cookie = setCookie.match(/oauth_state=([^;,]+)/)?.[1] || '';
    return { state, cookie: `oauth_state=${cookie}` };
  };
  it('rejects a state that was used before or is too old', async () => {
    globalThis.fetch = vi.fn(async () => new Response('{}', { status: 400 }));
    try {
      const { state, cookie } = await login();
      const url = `/auth/callback?code=x&state=${encodeURIComponent(state)}`;
      expect((await call(url, { headers: { cookie } })).status).toBe(500);
      expect((await call(url, { headers: { cookie } })).status).toBe(403);
      // The same state without its cookie is also rejected.
      const fresh = await login();
      expect((await call(`/auth/callback?code=x&state=${encodeURIComponent(fresh.state)}`)).status).toBe(403);
      const later = await login();
      const now = Date.now;
      Date.now = () => now() + 11 * 60 * 1000;
      try {
        expect((await call(`/auth/callback?code=x&state=${encodeURIComponent(later.state)}`, { headers: { cookie: later.cookie } })).status).toBe(403);
      } finally { Date.now = now; }
    } finally { globalThis.fetch = realFetch; }
  });
  it('accepts a sign-in that returns to another page', async () => {
    globalThis.fetch = vi.fn(async () => new Response('{}', { status: 400 }));
    try {
      const { state, cookie } = await login('?next=%2Fwiki%2F%3Fpage%3Dx');
      expect((await call(`/auth/callback?code=x&state=${encodeURIComponent(state)}`, { headers: { cookie } })).status).toBe(500);
    } finally { globalThis.fetch = realFetch; }
  });
  it('answers 502 when Discord refuses the server list', async () => {
    globalThis.fetch = vi.fn(async (url) => new Response(JSON.stringify(String(url).endsWith('/token') ? { access_token: 't' } : { message: 'rate limited' }), { status: String(url).endsWith('/token') ? 200 : 429 }));
    try {
      const { state, cookie } = await login();
      expect((await call(`/auth/callback?code=x&state=${encodeURIComponent(state)}`, { headers: { cookie } })).status).toBe(502);
    } finally { globalThis.fetch = realFetch; }
  });
  it('accepts a device code once, also for parallel requests', async () => {
    await call('/auth/device?code=1&format=json');
    db.prepare("INSERT INTO app_link_codes (code, user_id, username, role, managed, shared, created_at) VALUES ('123456789012', ?, 'player', 'user', '[]', '[]', ?)").run(PLAYER, Date.now());
    const results = await Promise.all([1, 2, 3].map(() => call('/auth/device?code=123456789012&format=json')));
    expect(results.map((r) => r.status).sort()).toEqual([200, 401, 401]);
  });
});

describe('limits and warm-up', () => {
  it('caps command history pages', async () => {
    const insert = db.prepare("INSERT INTO command_history (command_name, user_id, username, guild_id, execution_time, success, timestamp) VALUES ('x', '1', 'u', ?, 1, 1, ?)");
    for (let i = 0; i < 3; i++) insert.run(GUILD, i);
    expect((await call(`/api/guild/${GUILD}/commands?limit=-1`, { token: admin() })).json.history).toHaveLength(1);
  });
  it('a warm-up request needs the cluster secret, pulls once, and never pushes', async () => {
    pull.calls = 0; pull.pushes = 0;
    await call('/health?warmup=1');
    await new Promise((r) => setTimeout(r, 100));
    expect(pull).toEqual({ calls: 0, pushes: 0 });
    await call('/health?warmup=1', { headers: { 'x-cluster-secret': 'warmup-secret' } });
    await call('/health?warmup=1', { headers: { 'x-cluster-secret': 'warmup-secret' } });
    await new Promise((r) => setTimeout(r, 100));
    expect(pull).toEqual({ calls: 1, pushes: 0 });
  });
  it('rejects chat messages that are not text', async () => {
    expect((await call('/api/user/chat', { token: player(), method: 'POST', body: { message: 5 } })).status).toBe(400);
  });
});
