import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';
import { applySchemaMigrations } from '../database/schema/index.js';
import {
  isCodesEnabled,
  startCodeSyncScheduler,
  stopCodeSyncScheduler,
  syncCodes,
  validateCodesPayload,
  getSyncTimes
} from './codeSyncService.js';

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-sync-test-'));
  const file = path.join(dir, 'test.db');
  const db = new Database(file);
  applySchemaMigrations(db);
  return { dir, db };
}

function makeResponse(status, body, headers = {}) {
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    headers: {
      get(key) {
        const lower = String(key).toLowerCase();
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() === lower) return v;
        }
        return null;
      }
    },
    async text() {
      return textBody;
    }
  };
}

describe('codeSyncService', () => {
  let tmpDir;
  let db;

  beforeEach(() => {
    const setup = makeTempDb();
    tmpDir = setup.dir;
    db = setup.db;
  });

  afterEach(() => {
    stopCodeSyncScheduler();
    try { db.close(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it('is always on and ignores the old CODES_ENABLED variable', () => {
    process.env.CODES_ENABLED = 'false';
    try {
      expect(isCodesEnabled()).toBe(true);
    } finally {
      delete process.env.CODES_ENABLED;
    }
    expect(startCodeSyncScheduler({ initialDelayMs: 60_000, intervalMs: 60_000 })).toBe(true);
  });

  it('handles new, expired, removed codes and emits codes:new once per batch without duplicates', async () => {
    const bus = new EventEmitter();
    const emitted = [];
    bus.on('codes:new', (evt) => emitted.push(evt));

    let t = 1_700_000_000_000;
    const nowFn = () => t;

    const payload1 = {
      updatedAt: '2026-12-12T17:57:01.802Z',
      active: [
        { code: 'CODEA1', addedAt: '2026-12-12T10:00:00Z', verifiedAt: '2026-12-12T10:00:00Z', expiresAt: '2027-01-06T00:00:00Z' },
        { code: 'CODEB2', addedAt: '2026-12-12T11:00:00Z', verifiedAt: '2026-12-12T11:00:00Z', expiresAt: null }
      ],
      expired: [
        { code: 'OLD1', addedAt: '2026-11-01T00:00:00Z', expiredAt: '2026-12-01T00:00:00Z', verifiedAt: '2026-11-01T00:00:00Z' }
      ],
      maintenance: { active: false, notice: null }
    };

    const res1 = await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn,
      retryDelaysMs: [],
      fetchImpl: async () => makeResponse(200, payload1, { ETag: 'W/"v1"' })
    });

    expect(res1.ok).toBe(true);
    expect(res1.added).toBe(2);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].codes.map((c) => c.code)).toEqual(['CODEA1', 'CODEB2']);

    // Idempotent re-run emits nothing
    t += 300_000;
    const res2 = await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn,
      retryDelaysMs: [],
      fetchImpl: async () => makeResponse(200, payload1, { ETag: 'W/"v1"' })
    });
    expect(res2.ok).toBe(true);
    expect(res2.added).toBe(0);
    expect(emitted).toHaveLength(1);

    // CODEA1 expires, OLD1 removed, CODEC3 added
    t += 300_000;
    const payload2 = {
      updatedAt: '2026-12-12T18:10:00.000Z',
      active: [
        { code: 'CODEB2', addedAt: '2026-12-12T11:00:00Z', verifiedAt: '2026-12-12T11:00:00Z', expiresAt: null },
        { code: 'CODEC3', addedAt: '2026-12-12T18:05:00Z', verifiedAt: '2026-12-12T18:05:00Z', expiresAt: '2027-01-10T00:00:00Z' }
      ],
      expired: [
        { code: 'CODEA1', addedAt: '2026-12-12T10:00:00Z', expiredAt: '2026-12-12T18:00:00Z', verifiedAt: '2026-12-12T10:00:00Z' }
      ]
    };

    const res3 = await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn,
      retryDelaysMs: [],
      fetchImpl: async () => makeResponse(200, payload2, { ETag: 'W/"v2"' })
    });
    expect(res3.ok).toBe(true);
    expect(res3.added).toBe(1);
    expect(res3.expired).toBe(1);
    expect(res3.removed).toBe(1);
    expect(emitted).toHaveLength(2);
    expect(emitted[1].codes.map((c) => c.code)).toEqual(['CODEC3']);

    const rows = new Map(db.prepare('SELECT * FROM redeem_codes').all().map((r) => [r.code, r]));
    expect(rows.get('CODEA1').status).toBe('expired');
    expect(rows.get('CODEB2').status).toBe('active');
    expect(rows.get('CODEC3').status).toBe('active');
    expect(rows.get('OLD1').status).toBe('removed');
  });

  it('sends If-None-Match and skips rewriting state on an unchanged 304 without emitting', async () => {
    const bus = new EventEmitter();
    const emitted = [];
    bus.on('codes:new', (evt) => emitted.push(evt));

    let t = 1_700_000_000_000;
    const firstOkAt = t;
    const seenHeaders = [];

    await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn: () => t,
      retryDelaysMs: [],
      fetchImpl: async (_url, init) => {
        seenHeaders.push(init.headers);
        return makeResponse(200, {
          updatedAt: '2026-12-12T17:00:00Z',
          active: [{ code: 'ALPHA' }],
          expired: []
        }, { ETag: 'W/"abc"' });
      }
    });

    t += 300_000;
    const res304 = await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn: () => t,
      retryDelaysMs: [],
      fetchImpl: async (_url, init) => {
        seenHeaders.push(init.headers);
        return makeResponse(304, '');
      }
    });

    expect(seenHeaders[1]['If-None-Match']).toBe('W/"abc"');
    expect(seenHeaders[1]['User-Agent']).toContain('MoonStomperBot/');
    expect(res304.ok).toBe(true);
    expect(res304.notModified).toBe(true);
    expect(emitted).toHaveLength(1);

    const state = db.prepare('SELECT * FROM code_sync_state WHERE id = 1').get();
    expect(state.etag).toBe('W/"abc"');
    expect(state.last_ok_at).toBe(firstOkAt);
    expect(state.stale).toBe(0);
    expect(db.prepare('SELECT code FROM redeem_codes').all().map((r) => r.code)).toEqual(['ALPHA']);
  });

  it('skips flip to stale-empty during maintenance payloads and keeps prior list', async () => {
    const bus = new EventEmitter();
    await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn: () => 1000,
      retryDelaysMs: [],
      fetchImpl: async () => makeResponse(200, {
        active: [{ code: 'KEEPME' }],
        expired: []
      })
    });

    const maintRes = await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn: () => 2000,
      retryDelaysMs: [],
      fetchImpl: async () => makeResponse(200, {
        maintenance: { active: true, notice: 'Scheduled maintenance' },
        active: [],
        expired: []
      })
    });

    expect(maintRes.ok).toBe(true);
    expect(maintRes.maintenance).toBe(true);
    const activeRows = db.prepare("SELECT code FROM redeem_codes WHERE status = 'active'").all();
    expect(activeRows.map((r) => r.code)).toEqual(['KEEPME']);
  });

  it('keeps the codes when the source suddenly returns an empty list', async () => {
    const run = (body, now) => syncCodes({
      db, bus: new EventEmitter(), markDirty: null, nowFn: () => now, retryDelaysMs: [],
      fetchImpl: async () => makeResponse(200, body)
    });
    await run({ active: [{ code: 'KEEPME' }], expired: [] }, 1000);
    const res = await run({ active: [], expired: [] }, 2000);
    expect(res.ok).toBe(false);
    expect(res.stale).toBe(true);
    expect(db.prepare("SELECT code FROM redeem_codes WHERE status = 'active'").all().map((r) => r.code)).toEqual(['KEEPME']);
  });

  it('retries 3 times with backoff on malformed/error payloads, sets stale=1, and preserves prior codes', async () => {
    const bus = new EventEmitter();
    await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn: () => 1000,
      retryDelaysMs: [],
      fetchImpl: async () => makeResponse(200, {
        active: [{ code: 'SURVIVOR' }],
        expired: []
      })
    });

    const sleepCalls = [];
    let attempts = 0;
    const badRes = await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn: () => 5000,
      retryDelaysMs: [10, 20, 40],
      sleepFn: async (ms) => { sleepCalls.push(ms); },
      fetchImpl: async () => {
        attempts++;
        if (attempts === 1) return makeResponse(502, 'bad gateway');
        if (attempts === 2) return makeResponse(200, '{bad json');
        if (attempts === 3) return makeResponse(200, { wrong: 'shape' });
        throw new Error('network down');
      }
    });

    expect(attempts).toBe(4);
    expect(sleepCalls).toEqual([10, 20, 40]);
    expect(badRes.ok).toBe(false);
    expect(badRes.stale).toBe(true);

    const state = db.prepare('SELECT * FROM code_sync_state WHERE id = 1').get();
    expect(state.stale).toBe(1);
    expect(state.last_error).toContain('network down');
    expect(state.last_ok_at).toBe(1000);
    expect(db.prepare("SELECT code FROM redeem_codes WHERE status = 'active'").all().map((r) => r.code)).toEqual(['SURVIVOR']);

    // Recovers on later retry attempt
    let recoveryAttempts = 0;
    const recRes = await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn: () => 9000,
      retryDelaysMs: [5, 10, 20],
      sleepFn: vi.fn(async () => {}),
      fetchImpl: async () => {
        recoveryAttempts++;
        if (recoveryAttempts < 3) return makeResponse(503, 'retry');
        return makeResponse(200, { active: [{ code: 'SURVIVOR' }], expired: [] });
      }
    });

    expect(recoveryAttempts).toBe(3);
    expect(recRes.ok).toBe(true);
    expect(recRes.stale).toBe(false);
    expect(db.prepare('SELECT stale, last_error FROM code_sync_state WHERE id = 1').get()).toMatchObject({ stale: 0, last_error: null });
  });

  it('keeps in-memory sync times fresh on unchanged 304/200 and persists attempt at most hourly', async () => {
    const bus = new EventEmitter();
    let t = 1_700_000_000_000;
    const payload = { updatedAt: '2026-12-12T17:00:00Z', active: [{ code: 'ALPHA' }], expired: [] };
    const dirty = [];
    const opts = (fetchImpl) => ({
      db,
      bus,
      markDirty: (table) => dirty.push(table),
      nowFn: () => t,
      retryDelaysMs: [],
      fetchImpl
    });

    await syncCodes(opts(async () => makeResponse(200, payload, { ETag: 'W/"abc"' })));
    expect(getSyncTimes(db)).toEqual({ lastAttemptAt: t, lastSuccessAt: t });

    // Unchanged 304 shortly after: memory fresh, DB attempt throttled.
    t += 300_000;
    const firstDirty = dirty.length;
    await syncCodes(opts(async () => makeResponse(304, '')));
    expect(getSyncTimes(db)).toEqual({ lastAttemptAt: t, lastSuccessAt: t });
    let state = db.prepare('SELECT * FROM code_sync_state WHERE id = 1').get();
    expect(state.last_attempt_at).toBe(1_700_000_000_000);
    expect(dirty.length).toBe(firstDirty);

    // Unchanged 200 shortly after: memory fresh, DB attempt still throttled.
    t += 300_000;
    await syncCodes(opts(async () => makeResponse(200, payload, { ETag: 'W/"abc"' })));
    expect(getSyncTimes(db)).toEqual({ lastAttemptAt: t, lastSuccessAt: t });
    state = db.prepare('SELECT * FROM code_sync_state WHERE id = 1').get();
    expect(state.last_attempt_at).toBe(1_700_000_000_000);

    // After an hour since persisted attempt, unchanged 304 persists attempt time.
    t += 3_600_000;
    await syncCodes(opts(async () => makeResponse(304, '')));
    expect(getSyncTimes(db)).toEqual({ lastAttemptAt: t, lastSuccessAt: t });
    state = db.prepare('SELECT * FROM code_sync_state WHERE id = 1').get();
    expect(state.last_attempt_at).toBe(t);
    expect(state.last_ok_at).toBe(t);
    expect(dirty).toContain('code_sync_state');
  });

  it('treats missing new ETag/hash as unchanged per COALESCE and skips DB writes', async () => {
    const bus = new EventEmitter();
    let t = 1_700_000_000_000;
    const payload = { updatedAt: '2026-12-12T17:00:00Z', active: [{ code: 'ALPHA' }], expired: [] };
    const dirty = [];
    const opts = (headers) => ({
      db,
      bus,
      markDirty: (table) => dirty.push(table),
      nowFn: () => t,
      retryDelaysMs: [],
      fetchImpl: async () => makeResponse(200, payload, headers)
    });

    await syncCodes(opts({ ETag: 'W/"keep"' }));
    const stateBefore = db.prepare('SELECT etag, payload_hash, last_ok_at FROM code_sync_state WHERE id = 1').get();
    t += 300_000;
    dirty.length = 0;
    await syncCodes(opts({}));

    const stateAfter = db.prepare('SELECT etag, payload_hash, last_ok_at FROM code_sync_state WHERE id = 1').get();
    expect(stateAfter).toMatchObject({ etag: stateBefore.etag, payload_hash: stateBefore.payload_hash, last_ok_at: stateBefore.last_ok_at });
    expect(dirty).not.toContain('code_sync_state');
  });

  it('keeps in-memory sync times across db handles sharing a stable key', async () => {
    const bus = new EventEmitter();
    let t = 1_700_000_000_000;
    const payload = { updatedAt: '2026-12-12T17:00:00Z', active: [{ code: 'ALPHA' }], expired: [] };
    db.name = 'stable-sync-times-test';
    await syncCodes({
      db,
      bus,
      markDirty: null,
      nowFn: () => t,
      retryDelaysMs: [],
      fetchImpl: async () => makeResponse(200, payload, { ETag: 'W/"abc"' })
    });

    const otherHandle = Object.create(db);
    const times = getSyncTimes(otherHandle);
    expect(times).toEqual({ lastAttemptAt: t, lastSuccessAt: t });
  });

  it('validateCodesPayload rejects invalid inputs', () => {
    expect(validateCodesPayload(null).valid).toBe(false);
    expect(validateCodesPayload([]).valid).toBe(false);
    expect(validateCodesPayload({ active: 'nope', expired: [] }).valid).toBe(false);
    expect(validateCodesPayload({ active: [{ code: '' }], expired: [] }).valid).toBe(false);
    expect(validateCodesPayload({ maintenance: true }).maintenance).toBe(true);
  });
});
