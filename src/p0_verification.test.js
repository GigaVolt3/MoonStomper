import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'libsql';
import { syncTableDiffSmart } from './database/githubDbSync.js';
import { executeStreamRequest, readStreamChunkWithTimeout, STREAM_CHUNK_TIMEOUT_MS } from './utils/modelRouter.js';

describe('P0 Fixes Verification', () => {
  describe('P0-07: Deletion Reconciliation with Composite Primary Keys', () => {
    let db;

    beforeEach(() => {
      db = new Database(':memory:');
      db.exec(`
        CREATE TABLE tournament_matches (
          event_id TEXT,
          match_number INTEGER,
          winner_id TEXT,
          PRIMARY KEY (event_id, match_number)
        );
      `);
    });

    it('reconciles deleted rows in tables with composite primary keys', () => {

      db.prepare('INSERT INTO tournament_matches (event_id, match_number, winner_id) VALUES (?, ?, ?)').run('evt_1', 1, 'p1');
      db.prepare('INSERT INTO tournament_matches (event_id, match_number, winner_id) VALUES (?, ?, ?)').run('evt_1', 2, 'p2');
      db.prepare('INSERT INTO tournament_matches (event_id, match_number, winner_id) VALUES (?, ?, ?)').run('evt_1', 3, 'p3');


      const incoming = [
        { event_id: 'evt_1', match_number: 1, winner_id: 'p1' },
        { event_id: 'evt_1', match_number: 3, winner_id: 'p3_advanced' }
      ];

      syncTableDiffSmart(db, 'tournament_matches', incoming);

      const remaining = db.prepare('SELECT * FROM tournament_matches ORDER BY match_number ASC').all();
      expect(remaining).toHaveLength(2);
      expect(remaining.map(r => r.match_number)).toEqual([1, 3]);
      expect(remaining[1].winner_id).toBe('p3_advanced');
    });

    it('clears all rows when newRows is empty array', () => {
      db.prepare('INSERT INTO tournament_matches (event_id, match_number, winner_id) VALUES (?, ?, ?)').run('evt_1', 1, 'p1');
      db.prepare('INSERT INTO tournament_matches (event_id, match_number, winner_id) VALUES (?, ?, ?)').run('evt_1', 2, 'p2');

      syncTableDiffSmart(db, 'tournament_matches', []);

      const remaining = db.prepare('SELECT * FROM tournament_matches').all();
      expect(remaining).toHaveLength(0);
    });
  });

  describe('P0-05: Stream Activity Timeout Pattern', () => {


    it('rejects a stalled chunk through the production reader', async () => {
      const neverSettles = { read: () => new Promise(() => {}) };
      await expect(readStreamChunkWithTimeout(neverSettles, 100))
        .rejects.toThrow('Stream chunk activity timeout after 0.1s');
    });

    it('clears its deadline once the chunk arrives', async () => {
      vi.useFakeTimers();
      try {
        const fastReader = { read: async () => ({ done: true, value: undefined }) };
        await expect(readStreamChunkWithTimeout(fastReader, 1000))
          .resolves.toEqual({ done: true, value: undefined });


        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('executeStreamRequest aborts the stalled body through the real path', async () => {
      vi.useFakeTimers();
      const realFetch = global.fetch;
      const reader = { read: () => new Promise(() => {}), cancel: vi.fn(async () => {}) };
      global.fetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        body: { getReader: () => reader }
      }));
      try {
        const pending = executeStreamRequest([{ role: 'user', content: 'hi' }], 'test-model', 'test-key');
        const assertion = expect(pending).rejects.toThrow('Stream chunk activity timeout after 15s');
        await vi.advanceTimersByTimeAsync(STREAM_CHUNK_TIMEOUT_MS);
        await assertion;


        expect(reader.cancel).toHaveBeenCalledTimes(1);
      } finally {
        global.fetch = realFetch;
        vi.useRealTimers();
      }
    });
  });
});
