import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-r2-'));
process.env.MEM_DB_PATH = path.join(dir, 'memory.db');
process.env.GITHUB_DB_LOCAL_DIR = path.join(dir, 'ghdb');
delete process.env.GITHUB_DB_TOKEN;
delete process.env.GROQ_API_KEY;

const SECRET = 'r2-test-secret-0123456789abcdef0123456789';
let base;
let db;
let serverMod;

const sign = (payload) => jwt.sign(payload, SECRET, { expiresIn: '1h' });
const ADMIN_TOKEN = () => sign({ userId: 'admin-1', username: 'Admin', role: 'server_admin', managedGuilds: ['g1'], sharedGuilds: [] });
const OWNER_TOKEN = () => sign({ userId: 'owner-1', username: 'Owner', role: 'owner', managedGuilds: [], sharedGuilds: [] });

function insertLinkCode(code, userId = 'u9', username = 'DeviceUser') {
  db.prepare(
    'INSERT INTO app_link_codes (code, user_id, username, avatar, role, managed, shared, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(code, userId, username, null, 'user', '[]', '[]', Date.now());
}

beforeAll(async () => {
  process.env.CLUSTER_SYNC_SECRET = 'test-cluster-secret';
  const memory = await import('../database/memoryDb.js');
  memory.initializeMemorySchemas();
  db = memory.db;
  const { startTestDashboard } = await import('../test/helpers/dashboardServer.js');
  base = (await startTestDashboard({ jwtSecret: SECRET })).baseUrl;
  serverMod = await import('./server.js');
  const { APP_LINK_CODES_SCHEMA_SQL } = await import('../database/schema/features.js');
  db.exec(APP_LINK_CODES_SCHEMA_SQL);
}, 60000);

describe('OAuth state (SA-06)', () => {
  it('requires the exact cookie, is single-use, and expires', () => {
    const used = new Map();
    const state = serverMod.createOAuthState('/wiki');
    expect(serverMod.checkOAuthState(state, state, used)).toEqual({ ok: true, next: '/wiki' });
    // replay
    expect(serverMod.checkOAuthState(state, state, used).ok).toBe(false);
    // missing cookie
    const s2 = serverMod.createOAuthState('');
    expect(serverMod.checkOAuthState(s2, undefined, used).ok).toBe(false);
    // mismatched cookie
    const s3 = serverMod.createOAuthState('');
    expect(serverMod.checkOAuthState(s3, 'nope', used).ok).toBe(false);
    // expired (issued 11 minutes ago)
    const old = serverMod.createOAuthState('', Date.now() - 11 * 60 * 1000);
    expect(serverMod.checkOAuthState(old, old, used).ok).toBe(false);
  });
});

describe('event time parsing (SC-22)', () => {
  it('reads naive times as UTC unless a zone/offset is supplied', () => {
    expect(serverMod.parseEventTimeValue('2026-08-01T18:00')).toBe(Date.UTC(2026, 7, 1, 18, 0));
    expect(serverMod.parseEventTimeValue('2026-08-01T18:00', { utcOffsetMinutes: 330 }))
      .toBe(Date.UTC(2026, 7, 1, 12, 30));
    expect(serverMod.parseEventTimeValue('2026-08-01T18:00', { timeZone: 'Asia/Kolkata' }))
      .toBe(Date.UTC(2026, 7, 1, 12, 30));
    expect(serverMod.parseEventTimeValue('2026-08-01T18:00:00Z')).toBe(Date.UTC(2026, 7, 1, 18, 0));
    expect(serverMod.parseEventTimeValue('2026-02-30T18:00')).toBeNull();
  });
});

describe('cluster secret (SYNC-07)', () => {
  it('accepts only the configured header value', () => {
    expect(serverMod.hasValidClusterSecret({ headers: { 'x-cluster-secret': 'test-cluster-secret' } })).toBe(true);
    expect(serverMod.hasValidClusterSecret({ headers: {} })).toBe(false);
    expect(serverMod.hasValidClusterSecret({ headers: { 'x-cluster-secret': 'wrong' } })).toBe(false);
  });
});

describe('device link codes (SA-07)', () => {
  it('browser GET shows a confirmation page and does not sign in', async () => {
    insertLinkCode('111111111111');
    const res = await fetch(`${base}/auth/device?code=111111111111`, { redirect: 'manual' });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('DeviceUser');
    expect(body).toContain('/auth/device/confirm');
    expect(res.headers.get('set-cookie') || '').not.toContain('jwt_token=');
    expect(db.prepare('SELECT code FROM app_link_codes WHERE code = ?').get('111111111111')).toBeTruthy();

    // Cross-origin confirm is rejected and the code survives.
    const bad = await fetch(`${base}/auth/device/confirm`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' },
      body: 'code=111111111111&next=%2F'
    });
    expect(bad.status).toBe(403);
    expect(db.prepare('SELECT code FROM app_link_codes WHERE code = ?').get('111111111111')).toBeTruthy();

    // Same-origin confirm signs in exactly once.
    const good = await fetch(`${base}/auth/device/confirm`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
      body: 'code=111111111111&next=%2F'
    });
    expect(good.status).toBe(302);
    expect(good.headers.get('set-cookie') || '').toContain('jwt_token=');
    expect(db.prepare('SELECT code FROM app_link_codes WHERE code = ?').get('111111111111')).toBeUndefined();
  });

  it('following a link never signs in, even when it asks for JSON', async () => {
    insertLinkCode('333333333333');
    const { get } = await import('node:http');
    const res = await new Promise((resolve, reject) => {
      get(`${base}/auth/device?code=333333333333&format=json`, { headers: { 'sec-fetch-mode': 'navigate' } }, (r) => { r.resume(); resolve(r); }).on('error', reject);
    });
    expect(String(res.headers['set-cookie'] || '')).not.toContain('jwt_token=');
    expect(db.prepare('SELECT code FROM app_link_codes WHERE code = ?').get('333333333333')).toBeTruthy();
  });

  it('JSON exchange still works and a code mints only once', async () => {
    insertLinkCode('222222222222');
    const results = await Promise.all([1, 2].map(() =>
      fetch(`${base}/auth/device?code=222222222222&format=json`).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))
    ));
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(results.find((r) => r.status === 200).body.token).toBeTruthy();
  });
});

describe('401 for signed-out mutations (SC-37)', () => {
  it('returns 401, not 403, without a session', async () => {
    const end = await fetch(`${base}/api/tournament/some-event/end`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(end.status).toBe(401);
    const bump = await fetch(`${base}/api/system/bump-cache-version`, { method: 'POST' });
    expect(bump.status).toBe(401);
    const sync = await fetch(`${base}/api/system/sync-status`);
    expect(sync.status).toBe(401);
  });
});

describe('wiki effective role (SA-29)', () => {
  it('server_admin without a row is contributor; bot owner is admin', async () => {
    const asAdmin = await fetch(`${base}/api/wiki/users/role`, { headers: { authorization: `Bearer ${ADMIN_TOKEN()}` } });
    const adminBody = await asAdmin.json();
    expect(adminBody.role).toBe('contributor');
    expect(adminBody.isOwner).toBe(false);

    const asOwner = await fetch(`${base}/api/wiki/users/role`, { headers: { authorization: `Bearer ${OWNER_TOKEN()}` } });
    expect((await asOwner.json()).role).toBe('admin');
  });
});

describe('app-login loopback (SA-26)', () => {
  it('navigates top-level to loopback instead of fetching it', () => {
    const src = fs.readFileSync(path.join(__dirname, 'public/js/app-login.js'), 'utf8');
    expect(src).toContain('location.replace');
    expect(src).not.toContain("fetch('http://127.0.0.1:'");
    expect(src).toContain('1025');
  });
});
