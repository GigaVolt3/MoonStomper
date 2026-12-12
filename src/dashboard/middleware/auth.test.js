import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { createAuthMiddleware } from './auth.js';

const JWT_SECRET = 'auth-middleware-test-secret-0123456789';
const OWNER_ID = 'owner-1';
const TTL_MS = 60 * 1000;

const savedEnv = {};
const ENV_KEYS = ['DEV_MODE', 'DISCORD_ADMIN_AUTH'];

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  vi.restoreAllMocks();
});

function sign(payload) {
  return jwt.sign(payload, JWT_SECRET);
}

const adminToken = (overrides = {}) => sign({
  userId: 'admin-1',
  username: 'Admin',
  role: 'server_admin',
  managedGuilds: ['guild-1'],
  sharedGuilds: [],
  ...overrides
});

const ownerToken = () => sign({
  userId: OWNER_ID,
  username: 'Owner',
  role: 'owner',
  managedGuilds: [],
  sharedGuilds: []
});

function makeCache(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get: vi.fn((key) => map.get(key)),
    set: vi.fn((key, value) => { map.set(key, value); })
  };
}

function makeRes() {
  const res = { statusCode: 200, body: undefined, cleared: false };
  res.status = vi.fn((code) => { res.statusCode = code; return res; });
  res.json = vi.fn((payload) => { res.body = payload; return res; });
  res.clearCookie = vi.fn(() => { res.cleared = true; return res; });
  return res;
}

function makeReq(token, params = {}) {
  return {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    cookies: {},
    params
  };
}


function makeClient(guilds = {}, { dummy = false } = {}) {
  const cache = new Map();
  for (const [guildId, fetchImpl] of Object.entries(guilds)) {
    cache.set(guildId, { members: { fetch: vi.fn(fetchImpl) } });
  }
  return { isDummy: dummy, guilds: { cache } };
}

const administrator = { permissions: { has: (perm) => perm === 'Administrator' } };
const plainMember = { permissions: { has: () => false } };

function build({ client = null, cache = makeCache(), memoryGet = null } = {}) {
  return createAuthMiddleware({
    JWT_SECRET,
    memoryDb: {},
    discordAuthCache: cache,
    getClientInstance: () => client,
    OWNER_ID,
    tursoHelpers: memoryGet ? { memoryGet } : {}
  });
}

async function run(middleware, req) {
  const res = makeRes();
  const next = vi.fn();
  await middleware(req, res, next);
  return { res, next };
}

describe('requireServerAdmin — fail closed without a live client', () => {
  it('denies with 503 when no Discord client is attached', async () => {
    const { requireServerAdmin } = build({ client: null });
    const { res, next } = await run(requireServerAdmin, makeReq(adminToken()));
    expect(res.statusCode).toBe(503);
    expect(res.body.error).toMatch(/Could not verify/i);
    expect(next).not.toHaveBeenCalled();
  });

  it('denies with 503 when the attached client is a dummy standby client', async () => {
    const { requireServerAdmin } = build({ client: makeClient({}, { dummy: true }) });
    const { res, next } = await run(requireServerAdmin, makeReq(adminToken()));
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it('denies with 401 for an invalid token before any client decision', async () => {
    const { requireServerAdmin } = build({ client: null });
    const { res, next } = await run(requireServerAdmin, makeReq('not-a-jwt'));
    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('allows the owner with no client (claim is bound to BOT_OWNER_ID)', async () => {
    const { requireServerAdmin } = build({ client: null });
    const { res, next } = await run(requireServerAdmin, makeReq(ownerToken()));
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
  });

  it('keeps DEV_MODE=true working with no client', async () => {
    process.env.DEV_MODE = 'true';
    const { requireServerAdmin } = build({ client: null });
    const { res, next } = await run(requireServerAdmin, makeReq(adminToken()));
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
  });
});

describe('requireServerAdmin — explicit escape hatch', () => {
  it('allows unverified access only when DISCORD_ADMIN_AUTH=allow-unverified, with boot and per-request warnings', async () => {
    process.env.DISCORD_ADMIN_AUTH = 'allow-unverified';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { requireServerAdmin } = build({ client: null });

    expect(warn.mock.calls.some(([msg]) => String(msg).includes('DISCORD_ADMIN_AUTH=allow-unverified'))).toBe(true);

    const { res, next } = await run(requireServerAdmin, makeReq(adminToken()));
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);

    expect(warn.mock.calls.some(([msg]) => String(msg).includes('granting server_admin access without a live Discord verification'))).toBe(true);
  });

  it('still denies a definitive live "not an administrator" even with the hatch on', async () => {
    process.env.DISCORD_ADMIN_AUTH = 'allow-unverified';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = makeClient({ 'guild-1': async () => plainMember });
    const { requireServerAdmin } = build({ client });
    const { res, next } = await run(requireServerAdmin, makeReq(adminToken()));
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('does not let the hatch cover a live-client lookup error (client is present, so fail closed)', async () => {
    process.env.DISCORD_ADMIN_AUTH = 'allow-unverified';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = makeClient({
      'guild-1': async () => { throw new Error('Discord unavailable'); }
    });
    const { requireServerAdmin } = build({ client });
    const { res, next } = await run(requireServerAdmin, makeReq(adminToken()));
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('requireServerAdmin — live verification and TTL cache', () => {
  it('allows a live administrator and caches a timestamped verification', async () => {
    const cache = makeCache();
    const client = makeClient({ 'guild-1': async () => administrator });
    const { requireServerAdmin } = build({ client, cache });
    const { res, next } = await run(requireServerAdmin, makeReq(adminToken()));

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
    expect(client.guilds.cache.get('guild-1').members.fetch).toHaveBeenCalledWith('admin-1');
    const entry = cache.map.get('admin-1_guild-1');
    expect(entry).toEqual({ verifiedAt: expect.any(Number) });
    expect(entry).not.toBe(true);
  });

  it('denies a live client that reports the user is no longer an administrator', async () => {
    const client = makeClient({ 'guild-1': async () => plainMember });
    const { requireServerAdmin } = build({ client });
    const { res, next } = await run(requireServerAdmin, makeReq(adminToken()));
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('treats Unknown Member as a definitive denial (403, not 503)', async () => {
    const client = makeClient({
      'guild-1': async () => { const e = new Error('Unknown Member'); e.code = 10007; throw e; }
    });
    const { requireServerAdmin } = build({ client });
    const { res, next } = await run(requireServerAdmin, makeReq(adminToken()));
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when the live lookup itself errors', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = makeClient({
      'guild-1': async () => { const e = new Error('Discord unavailable'); e.code = 50013; throw e; }
    });
    const { requireServerAdmin } = build({ client });
    const { res, next } = await run(requireServerAdmin, makeReq(adminToken()));
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it('does not call Discord again for a cache entry inside the TTL', async () => {
    const cache = makeCache({ 'admin-1_guild-1': { verifiedAt: Date.now() - 1000 } });
    const client = makeClient({ 'guild-1': async () => administrator });
    const { requireServerAdmin } = build({ client, cache });
    const { next } = await run(requireServerAdmin, makeReq(adminToken()));

    expect(next).toHaveBeenCalledTimes(1);
    expect(client.guilds.cache.get('guild-1').members.fetch).not.toHaveBeenCalled();
  });

  it('re-verifies and refreshes a cache entry older than the TTL', async () => {
    const stale = { verifiedAt: Date.now() - TTL_MS - 5000 };
    const cache = makeCache({ 'admin-1_guild-1': stale });
    const client = makeClient({ 'guild-1': async () => administrator });
    const { requireServerAdmin } = build({ client, cache });
    const { next } = await run(requireServerAdmin, makeReq(adminToken()));

    expect(next).toHaveBeenCalledTimes(1);
    expect(client.guilds.cache.get('guild-1').members.fetch).toHaveBeenCalledTimes(1);
    expect(cache.map.get('admin-1_guild-1').verifiedAt).toBeGreaterThan(stale.verifiedAt);
  });

  it('treats a legacy bare-true cache entry as stale and re-verifies it', async () => {
    const cache = makeCache({ 'admin-1_guild-1': true });
    const client = makeClient({ 'guild-1': async () => administrator });
    const { requireServerAdmin } = build({ client, cache });
    const { next } = await run(requireServerAdmin, makeReq(adminToken()));

    expect(next).toHaveBeenCalledTimes(1);
    expect(client.guilds.cache.get('guild-1').members.fetch).toHaveBeenCalledTimes(1);
    expect(cache.map.get('admin-1_guild-1').verifiedAt).toEqual(expect.any(Number));
  });
});

describe('requireGuildAccess — fail closed without a live client', () => {
  it('denies with 503 when no Discord client is attached', async () => {
    const { requireGuildAccess } = build({ client: null });
    const { res, next } = await run(requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it('denies with 503 for a dummy standby client', async () => {
    const { requireGuildAccess } = build({ client: makeClient({}, { dummy: true }) });
    const { res, next } = await run(requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it('allows the owner with no client', async () => {
    const { requireGuildAccess } = build({ client: null });
    const { res, next } = await run(requireGuildAccess, makeReq(ownerToken(), { guildId: 'guild-1' }));
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
  });

  it('keeps DEV_MODE=true working with no client', async () => {
    process.env.DEV_MODE = 'true';
    const { requireGuildAccess } = build({ client: null });
    const { next } = await run(requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('still rejects a guild the token does not manage before any client check', async () => {
    const { requireGuildAccess } = build({ client: null });
    const { res, next } = await run(requireGuildAccess, makeReq(adminToken(), { guildId: 'other-guild' }));
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('allows unverified access only with the escape hatch, warning per request', async () => {
    process.env.DISCORD_ADMIN_AUTH = 'allow-unverified';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { requireGuildAccess } = build({ client: null });
    const { res, next } = await run(requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
    expect(warn.mock.calls.some(([msg]) => String(msg).includes('granting access to guild guild-1 without a live Discord verification'))).toBe(true);
  });

  it('does not let the hatch cover a live-client lookup error', async () => {
    process.env.DISCORD_ADMIN_AUTH = 'allow-unverified';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = makeClient({
      'guild-1': async () => { throw new Error('Discord unavailable'); }
    });
    const { requireGuildAccess } = build({ client });
    const { res, next } = await run(requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('requireGuildAccess — live verification and TTL cache', () => {
  it('allows a live administrator and caches the verification timestamp', async () => {
    const cache = makeCache();
    const client = makeClient({ 'guild-1': async () => administrator });
    const { requireGuildAccess } = build({ client, cache });
    const { res, next } = await run(requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
    expect(cache.map.get('admin-1_guild-1')).toEqual({ verifiedAt: expect.any(Number) });
  });

  it('denies a live client that reports the user is no longer an administrator', async () => {
    const client = makeClient({ 'guild-1': async () => plainMember });
    const { requireGuildAccess } = build({ client });
    const { res, next } = await run(requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('denies with 403 when the bot is not in the guild', async () => {
    const client = makeClient({});
    const { requireGuildAccess } = build({ client });
    const { res, next } = await run(requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));
    expect(res.statusCode).toBe(403);
    expect(res.body.error).toMatch(/do not have permission/i);
    expect(next).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when the live lookup errors', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = makeClient({
      'guild-1': async () => { throw new Error('Discord unavailable'); }
    });
    const { requireGuildAccess } = build({ client });
    const { res, next } = await run(requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it('does not call Discord for a fresh cache hit, but does for a stale one', async () => {
    const freshCache = makeCache({ 'admin-1_guild-1': { verifiedAt: Date.now() - 1000 } });
    const freshClient = makeClient({ 'guild-1': async () => administrator });
    const freshMw = build({ client: freshClient, cache: freshCache });
    let result = await run(freshMw.requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));
    expect(result.next).toHaveBeenCalledTimes(1);
    expect(freshClient.guilds.cache.get('guild-1').members.fetch).not.toHaveBeenCalled();

    const staleCache = makeCache({ 'admin-1_guild-1': { verifiedAt: Date.now() - TTL_MS - 1000 } });
    const staleClient = makeClient({ 'guild-1': async () => administrator });
    const staleMw = build({ client: staleClient, cache: staleCache });
    result = await run(staleMw.requireGuildAccess, makeReq(adminToken(), { guildId: 'guild-1' }));
    expect(result.next).toHaveBeenCalledTimes(1);
    expect(staleClient.guilds.cache.get('guild-1').members.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('requireWikiRole — server_admin uses the same live check', () => {
  const wikiAdminToken = () => sign({
    userId: 'admin-1',
    username: 'Admin',
    role: 'server_admin',
    managedGuilds: ['guild-1'],
    sharedGuilds: []
  });
  const wikiUserToken = () => sign({ userId: 'user-1', role: 'user', managedGuilds: [], sharedGuilds: [] });

  it('denies with 503 when no Discord client is attached (server_admin)', async () => {
    const memoryGet = vi.fn();
    const { requireWikiRole } = build({ client: null, memoryGet });
    const { res, next } = await run(
      requireWikiRole('admin'),
      makeReq(wikiAdminToken(), { guildId: 'guild-1' })
    );
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();

    expect(memoryGet).not.toHaveBeenCalled();
  });

  it('denies with 503 for a dummy standby client (server_admin)', async () => {
    const { requireWikiRole } = build({ client: makeClient({}, { dummy: true }) });
    const { res, next } = await run(requireWikiRole('admin'), makeReq(wikiAdminToken()));
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it('allows unverified server_admin only with the hatch, warning per request', async () => {
    process.env.DISCORD_ADMIN_AUTH = 'allow-unverified';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { requireWikiRole } = build({ client: null });
    const { res, next } = await run(requireWikiRole('admin'), makeReq(wikiAdminToken()));
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
    expect(warn.mock.calls.some(([msg]) => String(msg).includes('granting wiki admin access without a live Discord verification'))).toBe(true);
  });

  it('allows a live administrator and caches a verifiedAt entry', async () => {
    const cache = makeCache();
    const client = makeClient({ 'guild-1': async () => administrator });
    const { requireWikiRole } = build({ client, cache });
    const { res, next } = await run(requireWikiRole('admin'), makeReq(wikiAdminToken()));

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
    expect(cache.map.get('admin-1_guild-1')).toEqual({ verifiedAt: expect.any(Number) });
  });

  it('denies a live client that reports the user is no longer an administrator', async () => {
    const client = makeClient({ 'guild-1': async () => plainMember });
    const { requireWikiRole } = build({ client });
    const { res, next } = await run(requireWikiRole('admin'), makeReq(wikiAdminToken()));
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when the live lookup errors', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = makeClient({
      'guild-1': async () => { throw new Error('Discord unavailable'); }
    });
    const { requireWikiRole } = build({ client });
    const { res, next } = await run(requireWikiRole('admin'), makeReq(wikiAdminToken()));
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it('uses a fresh cache hit without calling Discord, and re-verifies a stale one', async () => {
    const freshCache = makeCache({ 'admin-1_guild-1': { verifiedAt: Date.now() - 1000 } });
    const freshClient = makeClient({ 'guild-1': async () => administrator });
    let result = await run(
      build({ client: freshClient, cache: freshCache }).requireWikiRole('admin'),
      makeReq(wikiAdminToken())
    );
    expect(result.next).toHaveBeenCalledTimes(1);
    expect(freshClient.guilds.cache.get('guild-1').members.fetch).not.toHaveBeenCalled();

    const staleCache = makeCache({ 'admin-1_guild-1': { verifiedAt: Date.now() - TTL_MS - 1000 } });
    const staleClient = makeClient({ 'guild-1': async () => administrator });
    result = await run(
      build({ client: staleClient, cache: staleCache }).requireWikiRole('admin'),
      makeReq(wikiAdminToken())
    );
    expect(result.next).toHaveBeenCalledTimes(1);
    expect(staleClient.guilds.cache.get('guild-1').members.fetch).toHaveBeenCalledTimes(1);
    expect(staleCache.map.get('admin-1_guild-1').verifiedAt).toBeGreaterThan(Date.now() - TTL_MS);
  });

  it('allows the owner with no client', async () => {
    const { requireWikiRole } = build({ client: null });
    const { res, next } = await run(requireWikiRole('admin'), makeReq(ownerToken()));
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
  });

  it('keeps DEV_MODE=true working with no client', async () => {
    process.env.DEV_MODE = 'true';
    const { requireWikiRole } = build({ client: null });
    const { next } = await run(requireWikiRole('admin'), makeReq(wikiAdminToken()));
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('still authorizes a non-admin token from its wiki role row at the right level', async () => {
    const memoryGet = vi.fn(async () => ({ wiki_role: 'moderator' }));
    const { requireWikiRole } = build({ client: null, memoryGet });
    const token = wikiUserToken();


    let result = await run(requireWikiRole('moderator'), makeReq(token));
    expect(result.next).toHaveBeenCalledTimes(1);
    expect(result.res.statusCode).toBe(200);

    result = await run(requireWikiRole('admin'), makeReq(token));
    expect(result.next).not.toHaveBeenCalled();
    expect(result.res.statusCode).toBe(403);


    result = await run(requireWikiRole('contributor'), makeReq(token));
    expect(result.next).toHaveBeenCalledTimes(1);
  });

  it('defaults an unknown non-admin to contributor for the hierarchy check', async () => {
    const memoryGet = vi.fn(async () => null);
    const { requireWikiRole } = build({ client: null, memoryGet });

    let result = await run(requireWikiRole('contributor'), makeReq(wikiUserToken()));
    expect(result.next).toHaveBeenCalledTimes(1);

    result = await run(requireWikiRole('trusted_editor'), makeReq(wikiUserToken()));
    expect(result.next).not.toHaveBeenCalled();
    expect(result.res.statusCode).toBe(403);
  });
});
