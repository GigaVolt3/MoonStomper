import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';
import { applySchemaMigrations } from '../../database/schema/index.js';
import { registerCodeRoutes } from './codes.js';

let tmpDir;
let db;
let server;
let baseUrl;
let enabledFlag = true;
let fakeNow = 1_700_000_000_000;
let syncMockResult = { ok: true, added: 1, expired: 0, removed: 0 };

function startServer(app) {
  return new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
}

async function reqJson(user, pathname, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (user) {
    headers['x-test-user'] = typeof user === 'string' ? user : user.id;
    if (typeof user === 'object' && user.role) headers['x-test-role'] = user.role;
  }
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(baseUrl + pathname, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  let data = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, headers: res.headers, data };
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codes-routes-test-'));
  db = new Database(path.join(tmpDir, 'test.db'));
  applySchemaMigrations(db);

  const app = express();
  const requireAppAccount = (req, res, next) => {
    const uid = req.headers['x-test-user'];
    if (!uid) return res.status(401).json({ error: 'Sign in required.', code: 'NO_SESSION' });
    req.appUser = { discord_user_id: String(uid) };
    next();
  };
  const optionalAppAccount = (req, _res, next) => {
    const uid = req.headers['x-test-user'];
    req.appUser = uid ? { discord_user_id: String(uid) } : null;
    next();
  };
  const requireOwner = (req, res, next) => {
    const uid = req.headers['x-test-user'];
    if (!uid) return res.status(401).json({ error: 'Sign in required.' });
    if (req.headers['x-test-role'] !== 'owner') {
      return res.status(403).json({ error: 'Forbidden' });
    }
    req.user = { userId: String(uid), role: 'owner' };
    next();
  };

  registerCodeRoutes(app, {
    requireAppAccount,
    optionalAppAccount,
    requireOwner,
    db,
    isEnabled: () => enabledFlag,
    markDirty: null,
    nowFn: () => fakeNow,
    reportCooldownMs: 60_000,
    syncCodesFn: async () => syncMockResult
  });

  await startServer(app);
});

beforeEach(() => {
  enabledFlag = true;
  fakeNow += 120_000;
  db.exec('DELETE FROM code_usage; DELETE FROM redeem_codes; DELETE FROM code_sync_state;');
  db.prepare(`
    INSERT INTO redeem_codes (code, status, added_at, verified_at, expires_at, expired_at, source, first_seen_at, last_synced_at)
    VALUES
      ('ACTIVE1', 'active', '2026-12-12T10:00:00Z', '2026-12-12T10:00:00Z', '2027-01-06T00:00:00Z', NULL, 'yar.gg', 1000, 1000),
      ('ACTIVE2', 'active', '2026-12-11T10:00:00Z', '2026-12-11T10:00:00Z', NULL, NULL, 'yar.gg', 900, 1000),
      ('OLDEXP',  'expired', '2026-11-01T10:00:00Z', '2026-11-01T10:00:00Z', NULL, '2026-12-01T00:00:00Z', 'yar.gg', 500, 1000),
      ('GONE1',   'removed', '2026-10-01T10:00:00Z', NULL, NULL, NULL, 'yar.gg', 400, 1000)
  `).run();
  db.prepare(`
    INSERT INTO code_sync_state (id, etag, payload_hash, last_ok_at, last_attempt_at, stale, last_error)
    VALUES (1, 'W/"1"', 'hash1', 1000, 1000, 0, NULL)
  `).run();
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  try { db.close(); } catch {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

describe('codes REST routes', () => {
  it('gates all endpoints behind CODES_ENABLED', async () => {
    enabledFlag = false;
    const r1 = await reqJson(null, '/api/codes');
    const r2 = await reqJson('u1', '/api/codes/ACTIVE1/used', { method: 'POST' });
    const r3 = await reqJson({ id: 'owner1', role: 'owner' }, '/api/owner/codes/sync', { method: 'POST' });
    expect(r1.status).toBe(503);
    expect(r1.data.code).toBe('CODES_DISABLED');
    expect(r2.status).toBe(503);
    expect(r3.status).toBe(503);
  });

  it('requires app account for mutations and returns 404 for unknown codes', async () => {
    const unauthMark = await reqJson(null, '/api/codes/ACTIVE1/used', { method: 'POST' });
    const unauthUnmark = await reqJson(null, '/api/codes/ACTIVE1/used', { method: 'DELETE' });
    const unauthReport = await reqJson(null, '/api/codes/ACTIVE1/report', { method: 'POST' });
    expect(unauthMark.status).toBe(401);
    expect(unauthMark.data.code).toBe('NO_SESSION');
    expect(unauthUnmark.status).toBe(401);
    expect(unauthReport.status).toBe(401);

    const unknownMark = await reqJson('u1', '/api/codes/DOESNOTEXIST/used', { method: 'POST' });
    const unknownReport = await reqJson('u1', '/api/codes/DOESNOTEXIST/report', { method: 'POST' });
    const removedMark = await reqJson('u1', '/api/codes/GONE1/used', { method: 'POST' });
    expect(unknownMark.status).toBe(404);
    expect(unknownReport.status).toBe(404);
    expect(removedMark.status).toBe(404);
  });

  it('isolates usage state per account, supports idempotent mark/unmark, and computes aggregate stats', async () => {
    const m1 = await reqJson('acct-a', '/api/codes/ACTIVE1/used', { method: 'POST', body: { source: 'web' } });
    const m2 = await reqJson('acct-a', '/api/codes/ACTIVE1/used', { method: 'POST', body: { source: 'app' } });
    expect(m1.status).toBe(200);
    expect(m2.status).toBe(200);
    expect(m2.data.source).toBe('app');

    // Account B marks ACTIVE2
    await reqJson('acct-b', '/api/codes/ACTIVE2/used', { method: 'POST', body: { source: 'app' } });

    const listA = await reqJson('acct-a', '/api/codes?status=active');
    const listB = await reqJson('acct-b', '/api/codes?status=active');
    const listAnon = await reqJson(null, '/api/codes?status=active');

    expect(listA.data.codes.find((c) => c.code === 'ACTIVE1').usageState).toBe('used');
    expect(listA.data.codes.find((c) => c.code === 'ACTIVE2').usageState).toBeNull();
    expect(listB.data.codes.find((c) => c.code === 'ACTIVE1').usageState).toBeNull();
    expect(listB.data.codes.find((c) => c.code === 'ACTIVE2').usageState).toBe('used');
    expect(listAnon.data.authenticated).toBe(false);
    expect(listAnon.data.codes.every((c) => c.usageState === null)).toBe(true);

    const statsA = await reqJson('acct-a', '/api/codes/stats');
    expect(statsA.status).toBe(200);
    expect(statsA.data).toMatchObject({
      used: 1,
      left: 1,
      total: 2,
      expiredTotal: 1,
      aggregateUsersUsed: 2
    });

    const statsAnon = await reqJson(null, '/api/codes/stats');
    expect(statsAnon.data).toMatchObject({
      authenticated: false,
      used: 0,
      left: 2,
      total: 2,
      aggregateUsersUsed: 2
    });

    // Idempotent unmark
    const del1 = await reqJson('acct-a', '/api/codes/ACTIVE1/used', { method: 'DELETE' });
    const del2 = await reqJson('acct-a', '/api/codes/ACTIVE1/used', { method: 'DELETE' });
    expect(del1.status).toBe(200);
    expect(del1.data.removed).toBe(true);
    expect(del2.status).toBe(200);
    expect(del2.data.removed).toBe(false);
  });

  it('supports ETag 304 and invalidates ETag when usage or query changes', async () => {
    const first = await reqJson('acct-e', '/api/codes');
    expect(first.status).toBe(200);
    const etag = first.headers.get('etag');
    expect(etag).toBeTruthy();

    const cached = await reqJson('acct-e', '/api/codes', { headers: { 'If-None-Match': etag } });
    expect(cached.status).toBe(304);

    // Mutate usage -> ETag changes
    await reqJson('acct-e', '/api/codes/ACTIVE1/used', { method: 'POST', body: { source: 'web' } });
    const afterMark = await reqJson('acct-e', '/api/codes', { headers: { 'If-None-Match': etag } });
    expect(afterMark.status).toBe(200);
    expect(afterMark.headers.get('etag')).not.toBe(etag);
  });

  it('enforces 1/min/account rate limit on report expired', async () => {
    const r1 = await reqJson('acct-r1', '/api/codes/ACTIVE1/report', { method: 'POST', body: { source: 'web' } });
    expect(r1.status).toBe(200);
    expect(r1.data.state).toBe('reported_expired');

    const r2 = await reqJson('acct-r1', '/api/codes/ACTIVE2/report', { method: 'POST' });
    expect(r2.status).toBe(429);
    expect(r2.data.code).toBe('RATE_LIMITED');
    expect(Number(r2.headers.get('retry-after'))).toBeGreaterThan(0);

    // Separate account is not blocked
    const rOther = await reqJson('acct-r2', '/api/codes/ACTIVE2/report', { method: 'POST' });
    expect(rOther.status).toBe(200);

    // Advance clock >= 60s -> allowed again
    fakeNow += 61_000;
    const r3 = await reqJson('acct-r1', '/api/codes/ACTIVE2/report', { method: 'POST' });
    expect(r3.status).toBe(200);
  });

  it('supports search query and status filter, and owner-only manual sync', async () => {
    const qRes = await reqJson(null, '/api/codes?status=all&q=exp');
    expect(qRes.status).toBe(200);
    expect(qRes.data.codes.map((c) => c.code)).toEqual(['OLDEXP']);

    const badStatus = await reqJson(null, '/api/codes?status=bogus');
    expect(badStatus.status).toBe(400);

    const nonOwnerSync = await reqJson({ id: 'u1', role: 'user' }, '/api/owner/codes/sync', { method: 'POST' });
    expect(nonOwnerSync.status).toBe(403);

    const ownerSync = await reqJson({ id: 'o1', role: 'owner' }, '/api/owner/codes/sync', { method: 'POST' });
    expect(ownerSync.status).toBe(200);
    expect(ownerSync.data).toMatchObject({ ok: true, added: 1 });
  });
});
