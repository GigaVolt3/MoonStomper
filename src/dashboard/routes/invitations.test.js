import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'libsql';
import { registerInvitationRoutes } from './invitations.js';
import { INVITATIONS_SCHEMA_STATEMENTS } from '../../database/schema/features.js';

function makeApp() {
  const routes = { get: {}, post: {} };
  const app = {
    get: (path, ...handlers) => { routes.get[path] = handlers; },
    post: (path, ...handlers) => { routes.post[path] = handlers; },
  };
  return { app, routes };
}

function invoke(routes, method, path, { user = {}, params = {}, body = {} } = {}) {
  const handlers = routes[method][path];
  if (!handlers) throw new Error(`missing ${method} ${path}`);
  const handler = handlers[handlers.length - 1];
  return new Promise((resolve) => {
    const req = { user, params, body, query: {} };
    const res = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; resolve(this); },
    };
    handler(req, res);
  });
}

const A = '111111111111111111';
const B = '222222222222222222';
const ADMIN = '999999999999999999';

function makeHarness() {
  const db = new Database(':memory:');
  for (const statement of INVITATIONS_SCHEMA_STATEMENTS) db.exec(statement);
  db.exec(`
    CREATE TABLE profiles (user_id TEXT PRIMARY KEY, username TEXT NOT NULL, profile_data TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE guild_approval (guild_id TEXT PRIMARY KEY, guild_name TEXT NOT NULL, status TEXT NOT NULL, approved_by TEXT, modules TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE server_join_requests (
      id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      reason TEXT DEFAULT '', decision_by TEXT, decision_reason TEXT, invite_url TEXT, invite_expires_at INTEGER,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
  `);
  db.prepare('INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES (?, ?, ?, ?)')
    .run(A, 'alpha', JSON.stringify({ game_username: 'Alpha', sect: 'None', partners: [], disciples: [] }), Date.now());
  db.prepare('INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES (?, ?, ?, ?)')
    .run(B, 'beta', JSON.stringify({ game_username: 'Beta', sect: 'None', partners: [], disciples: [] }), Date.now());
  db.prepare('INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES (?, ?, ?, ?)')
    .run(ADMIN, 'admin', JSON.stringify({ game_username: 'Admin', sect: 'None', partners: [], disciples: [] }), Date.now());
  db.prepare('INSERT INTO guild_approval (guild_id, guild_name, status, modules, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run('g1', 'Jade Lotus', 'approved', '{}', Date.now());
  const profile = (id) => {
    const row = db.prepare('SELECT profile_data FROM profiles WHERE user_id = ?').get(id);
    return row ? JSON.parse(row.profile_data) : { username: id, sect: 'None', partners: [], disciples: [] };
  };
  const deps = {
    requireAuth: (req, _res, next) => next?.(),
    memoryGet: async (sql, args = []) => db.prepare(sql).get(...args),
    memoryAll: async (sql, args = []) => db.prepare(sql).all(...args),
    memoryRun: async (sql, args = []) => ({ rowsAffected: Number(db.prepare(sql).run(...args).changes) || 0 }),
    getProfile: (id) => profile(id),
    saveProfile: (id, data) => {
      const next = { ...profile(id), ...data };
      db.prepare('UPDATE profiles SET profile_data = ? WHERE user_id = ?').run(JSON.stringify(next), id);
      return next;
    },
    markTableDirty: () => {},
    getClientInstance: () => null,
  };
  return { db, deps };
}

describe('invitations route', () => {
  let h;
  let routes;
  beforeEach(() => {
    h = makeHarness();
    const made = makeApp();
    routes = made.routes;
    registerInvitationRoutes(made.app, h.deps);
  });

  it('returns incoming, outgoing and join requests for the inbox', async () => {
    h.db.prepare(`INSERT INTO server_join_requests (id, guild_id, user_id, status, reason, created_at, updated_at)
      VALUES ('r1', 'g1', ?, 'pending', 'Healer main', ?, ?)`).run(B, Date.now(), Date.now());
    h.db.prepare(`INSERT INTO server_join_requests (id, guild_id, user_id, status, reason, created_at, updated_at)
      VALUES ('r2', 'g1', ?, 'pending', 'Applied yesterday', ?, ?)`).run(ADMIN, Date.now() - 86400000, Date.now());
    await h.deps.memoryRun(
      `INSERT INTO user_invitations (id, type, inviter_id, invitee_id, status, message, created_at, updated_at, expires_at)
       VALUES ('i1', 'partner', ?, ?, 'pending', '', ?, ?, ?)`,
      [A, B, Date.now(), Date.now(), Date.now() + 86400000]
    );

    const res = await invoke(routes, 'get', '/api/invitations', {
      user: { userId: B, managedGuilds: ['g1'] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.incoming).toHaveLength(1);
    expect(res.body.incoming[0].inviter.name).toBe('Alpha');
    expect(res.body.joinRequests.approvals).toHaveLength(2);
    expect(res.body.joinRequests.approvals.map((r) => r.guildName)).toEqual(['Jade Lotus', 'Jade Lotus']);
    expect(res.body.counts.joinApprovals).toBe(2);
  });

  it('hides join requests from someone who is no longer an admin there', async () => {
    h.db.prepare(`INSERT INTO server_join_requests (id, guild_id, user_id, status, reason, created_at, updated_at)
      VALUES ('r1', 'g1', ?, 'pending', 'Healer main', ?, ?)`).run(B, Date.now(), Date.now());
    const checked = [];
    let answer = 'ok';
    const made = makeApp();
    registerInvitationRoutes(made.app, { ...h.deps, verifyGuildAdminLive: async (_user, gid) => { checked.push(gid); return answer; } });
    const ask = () => invoke(made.routes, 'get', '/api/invitations', { user: { userId: ADMIN, managedGuilds: ['g1'] } });
    expect((await ask()).body.joinRequests.approvals).toHaveLength(1);
    answer = 'denied';
    const res = await ask();
    expect(res.statusCode).toBe(200);
    expect(res.body.joinRequests.approvals).toHaveLength(0);
    expect(res.body.counts.joinApprovals).toBe(0);
    expect(checked).toEqual(['g1', 'g1']);
  });

  it('accepts an invite through the API and updates the sender view', async () => {
    await h.deps.memoryRun(
      `INSERT INTO user_invitations (id, type, inviter_id, invitee_id, status, message, created_at, updated_at, expires_at)
       VALUES ('i2', 'disciple', ?, ?, 'pending', '', ?, ?, ?)`,
      [A, B, Date.now(), Date.now(), Date.now() + 86400000]
    );
    const accepted = await invoke(routes, 'post', '/api/invitations/:id/accept', {
      user: { userId: B }, params: { id: 'i2' },
    });
    expect(accepted.body).toMatchObject({ success: true, status: 'accepted' });

    const sender = await invoke(routes, 'get', '/api/invitations', { user: { userId: A } });
    expect(sender.body.outgoing[0].status).toBe('accepted');
  });

  it('refuses an invite addressed to someone else', async () => {
    await h.deps.memoryRun(
      `INSERT INTO user_invitations (id, type, inviter_id, invitee_id, status, message, created_at, updated_at, expires_at)
       VALUES ('i3', 'partner', ?, ?, 'pending', '', ?, ?, ?)`,
      [A, B, Date.now(), Date.now(), Date.now() + 86400000]
    );
    const res = await invoke(routes, 'post', '/api/invitations/:id/accept', {
      user: { userId: ADMIN }, params: { id: 'i3' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('cancels a pending invite for its sender', async () => {
    await h.deps.memoryRun(
      `INSERT INTO user_invitations (id, type, inviter_id, invitee_id, status, message, created_at, updated_at, expires_at)
       VALUES ('i4', 'partner', ?, ?, 'pending', '', ?, ?, ?)`,
      [A, B, Date.now(), Date.now(), Date.now() + 86400000]
    );
    const res = await invoke(routes, 'post', '/api/invitations/:id/cancel', {
      user: { userId: A }, params: { id: 'i4' },
    });
    expect(res.body).toMatchObject({ success: true, status: 'cancelled' });
  });
});
