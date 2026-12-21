import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  recordPresence,
  recordMessageActivity,
  isUserActive,
  primeFromClient,
  refreshPushTokenPresences,
  startPresenceRefreshScheduler,
  stopPresenceRefreshSchedulerForTests,
  setPresenceDb,
  prunePresenceMapsForTests,
  resetPresenceForTests
} from './discordPresence.js';

function fakeDb() {
  const rows = new Map();
  const tokens = [];
  const run = vi.fn(async (sql, params = []) => {
    if (sql.includes('CREATE TABLE')) return undefined;
    if (sql.includes('INSERT INTO user_presence')) {
      rows.set(params[0], { status: params[1], updated_at: params[2] });
      return undefined;
    }
    if (sql.includes('DELETE FROM user_presence')) {
      if (params[0]) rows.delete(params[0]);
      return undefined;
    }
    return undefined;
  });
  const all = vi.fn(async (sql, params = []) => {
    if (sql.includes('SELECT status, updated_at')) {
      const r = rows.get(params[0]);
      return r ? [{ status: r.status, updated_at: r.updated_at }] : [];
    }
    if (sql.includes('user_push_tokens')) {
      return tokens.map((user_id) => ({ user_id }));
    }
    return [];
  });
  return { rows, tokens, run, all };
}

describe('discordPresence', () => {
  let db;

  beforeEach(() => {
    db = fakeDb();
    setPresenceDb(db.run, db.all);
    resetPresenceForTests();
  });

  afterEach(() => {
    resetPresenceForTests();
  });

  describe('recordPresence → isUserActive (same-process Map)', () => {
    it('online → active', async () => {
      recordPresence('u1', 'online');
      await expect(isUserActive('u1')).resolves.toBe(true);
    });

    it.each(['idle', 'dnd'])('%s → active', async (status) => {
      recordPresence('u1', status);
      await expect(isUserActive('u1')).resolves.toBe(true);
    });

    it('offline → not active', async () => {
      recordPresence('u1', 'online');
      recordPresence('u1', 'offline');
      await expect(isUserActive('u1')).resolves.toBe(false);
    });

    it('invisible → not active', async () => {
      recordPresence('u1', 'invisible');
      await expect(isUserActive('u1')).resolves.toBe(false);
    });

    it('unknown user → false (fail-open)', async () => {
      await expect(isUserActive('nobody')).resolves.toBe(false);
    });

    it('empty / missing userId is a no-op', async () => {
      recordPresence('', 'online');
      recordPresence(null, 'online');
      await expect(isUserActive('')).resolves.toBe(false);
    });
  });

  describe('message-derived activity (Map-only, short TTL)', () => {
    it('counts as active within 15 min, expires after (no table row)', async () => {






      recordMessageActivity('u1');
      const now = Date.now();
      await expect(isUserActive('u1', { now })).resolves.toBe(true);
      expect(db.rows.has('u1')).toBe(false);
      await expect(isUserActive('u1', { now: now + 15 * 60 * 1000 + 1 })).resolves.toBe(false);
    });

    it('ignores empty ids', () => {
      expect(() => recordMessageActivity('')).not.toThrow();
      expect(() => recordMessageActivity(null)).not.toThrow();
    });

    it('a newer presenceUpdate overwrites message activity with the 1h window', async () => {
      const now = Date.now();
      recordMessageActivity('u1');
      recordPresence('u1', 'idle');
      await expect(isUserActive('u1', { now: now + 59 * 60 * 1000 })).resolves.toBe(true);
    });
  });

  describe('mirror to user_presence table', () => {
    it('active presence upserts a row', async () => {
      recordPresence('u1', 'online');
      await vi.waitFor(() => expect(db.rows.has('u1')).toBe(true));
      expect(db.rows.get('u1').status).toBe('online');
    });

    it('offline is remembered in memory and row is deleted immediately on a single event', async () => {
      recordPresence('u1', 'online');
      await vi.waitFor(() => expect(db.rows.has('u1')).toBe(true));
      recordPresence('u1', 'offline');
      await expect(isUserActive('u1')).resolves.toBe(false);
      await vi.waitFor(() => expect(db.rows.has('u1')).toBe(false));
    });

    it('online → offline bypasses 30 min throttle and persists immediately (cross-process safe)', async () => {
      let now = 1_000_000;
      const spy = vi.spyOn(Date, 'now').mockImplementation(() => now);
      try {
        recordPresence('u1', 'online');
        await vi.waitFor(() => expect(db.rows.has('u1')).toBe(true));
        now += 60 * 1000;
        recordPresence('u1', 'offline');
        await vi.waitFor(() => expect(db.rows.has('u1')).toBe(false));

        // Simulate restart / another process: clear in-memory maps and verify DB fallback sees offline
        resetPresenceForTests();
        await expect(isUserActive('u1', { now })).resolves.toBe(false);
      } finally {
        spy.mockRestore();
      }
    });

    it('unchanged online status refreshes updated_at after >30 min but not within 30 min', async () => {
      let now = 1_000_000;
      const spy = vi.spyOn(Date, 'now').mockImplementation(() => now);
      try {
        recordPresence('u1', 'online');
        await vi.waitFor(() => expect(db.rows.get('u1')?.updated_at).toBe(1_000_000));
        const initialWrites = db.run.mock.calls.filter(([sql]) => sql.includes('INSERT INTO user_presence')).length;

        now += 29 * 60 * 1000;
        recordPresence('u1', 'online');
        await new Promise((r) => setTimeout(r, 10));
        expect(db.rows.get('u1').updated_at).toBe(1_000_000);
        const midWrites = db.run.mock.calls.filter(([sql]) => sql.includes('INSERT INTO user_presence')).length;
        expect(midWrites).toBe(initialWrites);

        now += 2 * 60 * 1000;
        recordPresence('u1', 'online');
        await vi.waitFor(() => expect(db.rows.get('u1').updated_at).toBe(now));
        const afterWrites = db.run.mock.calls.filter(([sql]) => sql.includes('INSERT INTO user_presence')).length;
        expect(afterWrites).toBe(initialWrites + 1);
      } finally {
        spy.mockRestore();
      }
    });

    it('re-upsert updates status + timestamp after the 30 min persist window', async () => {
      let now = Date.now();
      const spy = vi.spyOn(Date, 'now').mockImplementation(() => now);
      try {
        recordPresence('u1', 'online');
        await vi.waitFor(() => expect(db.rows.has('u1')).toBe(true));
        now += 31 * 60 * 1000;
        recordPresence('u1', 'idle');
        await vi.waitFor(() => expect(db.rows.get('u1').status).toBe('idle'));
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('cross-process path (Map miss → table read)', () => {
    it('fresh active row in table → true', async () => {
      db.rows.set('u1', { status: 'online', updated_at: Date.now() });
      await expect(isUserActive('u1')).resolves.toBe(true);

      await expect(isUserActive('u1')).resolves.toBe(true);
      expect(db.all).toHaveBeenCalledTimes(1);
    });

    it('fresh offline row in table → false', async () => {
      db.rows.set('u1', { status: 'offline', updated_at: Date.now() });
      await expect(isUserActive('u1')).resolves.toBe(false);
    });

    it('stale row beyond TTL → false + row deleted', async () => {
      db.rows.set('u1', { status: 'online', updated_at: Date.now() - 2 * 60 * 60 * 1000 });
      await expect(isUserActive('u1')).resolves.toBe(false);
      await vi.waitFor(() => expect(db.rows.has('u1')).toBe(false));
    });



    it('default TTL boundary: 59m fresh → true, 61m stale → false', async () => {
      const now = Date.now();
      db.rows.set('u1', { status: 'online', updated_at: now - 59 * 60 * 1000 });
      await expect(isUserActive('u1', { now })).resolves.toBe(true);
      resetPresenceForTests();
      db.rows.set('u1', { status: 'online', updated_at: now - 61 * 60 * 1000 });
      await expect(isUserActive('u1', { now })).resolves.toBe(false);
      await vi.waitFor(() => expect(db.rows.has('u1')).toBe(false));
    });

    it('TTL boundary: opts.now beyond ttl → false', async () => {
      const at = 1_000_000;
      recordPresence('u1', 'online');
      await vi.waitFor(() => expect(db.rows.has('u1')).toBe(true));

      resetPresenceForTests();
      db.rows.set('u1', { status: 'online', updated_at: at });
      await expect(isUserActive('u1', { now: at + 60 * 60 * 1000 + 1, ttlMs: 60 * 60 * 1000 })).resolves.toBe(false);
      await expect(isUserActive('u2', { now: at + 60 * 60 * 1000, ttlMs: 60 * 60 * 1000 })).resolves.toBe(false);
    });

    it('db error → false (fail-open, never throws)', async () => {
      setPresenceDb(async () => { throw new Error('db down'); }, async () => { throw new Error('db down'); });
      await expect(isUserActive('u1')).resolves.toBe(false);
    });

    it('mirror failure does not throw from recordPresence', async () => {
      setPresenceDb(async () => { throw new Error('db down'); }, async () => []);
      expect(() => recordPresence('u1', 'online')).not.toThrow();
      await expect(isUserActive('u1')).resolves.toBe(true);
    });
  });

  describe('primeFromClient', () => {
    it('seeds active presences from the client cache', () => {
      const client = {
        guilds: {
          cache: new Map([
            ['g1', {
              presences: {
                cache: new Map([
                  ['u1', { userId: 'u1', status: 'online' }],
                  ['u2', { userId: 'u2', status: 'idle' }],
                  ['u3', { userId: 'u3', status: 'offline' }],
                  ['u4', { member: { id: 'u4' }, status: 'dnd' }]
                ])
              }
            }]
          ])
        }
      };
      primeFromClient(client);
      return Promise.all([
        isUserActive('u1').then((v) => expect(v).toBe(true)),
        isUserActive('u2').then((v) => expect(v).toBe(true)),
        isUserActive('u3').then((v) => expect(v).toBe(false)),
        isUserActive('u4').then((v) => expect(v).toBe(true))
      ]);
    });

    it('tolerates a missing/empty client', () => {
      expect(() => primeFromClient(null)).not.toThrow();
      expect(() => primeFromClient({})).not.toThrow();
    });
  });

  describe('refreshPushTokenPresences (steady-online gap — pushes while online)', () => {
    const memberMap = (entries) => new Map(entries.map(([id, status]) => [
      id, { id, presence: status ? { status } : null }
    ]));
    const guildClient = (fetchMock) => ({
      guilds: { cache: new Map([['g1', { members: { fetch: fetchMock } }]]) }
    });

    beforeEach(() => {
      stopPresenceRefreshSchedulerForTests();
    });

    afterEach(() => {
      stopPresenceRefreshSchedulerForTests();
    });

    it('seeds active presences for push-token holders only', async () => {
      db.tokens.push('u1', 'u2');
      const fetchMock = vi.fn(async () => memberMap([['u1', 'online'], ['u2', 'idle']]));
      const res = await refreshPushTokenPresences(guildClient(fetchMock));
      expect(res.refreshed).toBe(2);
      await expect(isUserActive('u1')).resolves.toBe(true);
      await expect(isUserActive('u2')).resolves.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('ignores offline presences (no suppression for offline users)', async () => {
      db.tokens.push('u1');
      const fetchMock = vi.fn(async () => memberMap([['u1', 'offline']]));
      const res = await refreshPushTokenPresences(guildClient(fetchMock));
      expect(res.refreshed).toBe(0);
      await expect(isUserActive('u1')).resolves.toBe(false);
    });

    it('single-flight: concurrent refreshes share one fetch', async () => {
      db.tokens.push('u1');
      let calls = 0;
      const fetchMock = vi.fn(async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 20));
        return memberMap([['u1', 'online']]);
      });
      const client = guildClient(fetchMock);
      await Promise.all([refreshPushTokenPresences(client), refreshPushTokenPresences(client)]);
      expect(calls).toBe(1);
    });

    it('no push tokens → no fetch', async () => {
      const fetchMock = vi.fn();
      await refreshPushTokenPresences(guildClient(fetchMock));
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('scheduler starts once and stops cleanly', () => {
      const client = guildClient(vi.fn());
      const t1 = startPresenceRefreshScheduler(client, 60000);
      const t2 = startPresenceRefreshScheduler(client, 60000);
      expect(t2).toBe(t1);
      stopPresenceRefreshSchedulerForTests();
      const t3 = startPresenceRefreshScheduler(client, 60000);
      expect(t3).not.toBe(t1);
      stopPresenceRefreshSchedulerForTests();
    });
  });

  describe('regression fixes', () => {
    it('serializes mirror() writes per user so slow INSERT cannot overwrite later DELETE', async () => {
      const ops = [];
      const slowDb = fakeDb();
      const origRun = slowDb.run;
      setPresenceDb(async (sql, params = []) => {
        if (sql.includes('INSERT INTO user_presence')) {
          ops.push('INSERT:start');
          await new Promise((r) => setTimeout(r, 25));
          ops.push('INSERT:end');
        } else if (sql.includes('DELETE FROM user_presence')) {
          ops.push('DELETE');
        }
        return origRun(sql, params);
      }, slowDb.all);

      recordPresence('u1', 'online');
      recordPresence('u1', 'offline');

      await vi.waitFor(() => expect(ops).toEqual(['INSERT:start', 'INSERT:end', 'DELETE']));
      expect(slowDb.rows.has('u1')).toBe(false);
    });

    it('clears persistedPresence when isUserActive deletes a stale DB row', async () => {
      let now = 1_000_000;
      const spy = vi.spyOn(Date, 'now').mockImplementation(() => now);
      try {
        recordPresence('u1', 'online');
        await vi.waitFor(() => expect(db.rows.has('u1')).toBe(true));

        now += 10 * 60 * 1000;
        await expect(isUserActive('u1', { now, ttlMs: 5 * 60 * 1000 })).resolves.toBe(false);
        expect(db.rows.has('u1')).toBe(false);

        recordPresence('u1', 'online');
        await vi.waitFor(() => expect(db.rows.has('u1')).toBe(true));
      } finally {
        spy.mockRestore();
      }
    });

    it('prunes offlineAt entries older than 2h and caps offlineAt at 10000 entries', async () => {
      let now = 1_000_000;
      const spy = vi.spyOn(Date, 'now').mockImplementation(() => now);
      try {
        recordPresence('u-ttl', 'offline');
        db.rows.set('u-ttl', { status: 'online', updated_at: now + 90 * 60 * 1000 });

        prunePresenceMapsForTests(now + 90 * 60 * 1000);
        await expect(isUserActive('u-ttl', { now: now + 90 * 60 * 1000, ttlMs: 3 * 60 * 60 * 1000 })).resolves.toBe(false);

        const after2h = now + 2 * 60 * 60 * 1000 + 1;
        db.rows.set('u-ttl', { status: 'online', updated_at: after2h });
        prunePresenceMapsForTests(after2h);
        await expect(isUserActive('u-ttl', { now: after2h, ttlMs: 3 * 60 * 60 * 1000 })).resolves.toBe(true);

        resetPresenceForTests();
        for (let i = 0; i < 10005; i++) {
          recordPresence(`u${i}`, 'offline');
        }
        await vi.waitFor(() => expect(db.run).toHaveBeenCalled());
        prunePresenceMapsForTests(now);

        db.rows.set('u0', { status: 'online', updated_at: now });
        db.rows.set('u10004', { status: 'online', updated_at: now });
        await expect(isUserActive('u0', { now })).resolves.toBe(true);
        await expect(isUserActive('u10004', { now })).resolves.toBe(false);
      } finally {
        spy.mockRestore();
      }
    });
  });
});
