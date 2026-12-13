import { describe, it, expect, beforeEach } from 'vitest';
import {
  PENDING_MAX_AGE_MS,
  savePendingReport,
  readPendingReport,
  clearPendingReport,
  isPendingReportStale,
  enqueueUpload,
  listQueued,
  removeQueued,
  readDraft,
} from './rewardsOfflineStore.js';

// The store falls back to an in-memory backend when localStorage/IndexedDB
// are absent (as in Node), so the resume/queue contract is testable here.

beforeEach(() => {
  clearPendingReport();
});

describe('rewards pending report (R4/G9)', () => {
  it('round-trips the guild id and report id', () => {
    const saved = savePendingReport({ guildId: 'g1', reportId: 'r1', savedAt: 1000 });
    expect(saved).toEqual({ guildId: 'g1', reportId: 'r1', savedAt: 1000 });
    expect(readPendingReport('g1', { now: 2000 })).toEqual(saved);
  });

  it('only resumes the guild it was saved for', () => {
    savePendingReport({ guildId: 'g1', reportId: 'r1', savedAt: 1000 });
    expect(readPendingReport('g2', { now: 2000 })).toBeNull();
    expect(readPendingReport(null, { now: 2000 })?.reportId).toBe('r1');
  });

  it('drops a saved report after the week window and clears it', () => {
    savePendingReport({ guildId: 'g1', reportId: 'r1', savedAt: 1000 });
    expect(readPendingReport('g1', { now: 1000 + PENDING_MAX_AGE_MS + 1 })).toBeNull();
    expect(readPendingReport('g1', { now: 2000 })).toBeNull();
  });

  it('treats malformed or missing entries as stale', () => {
    expect(isPendingReportStale(null)).toBe(true);
    expect(isPendingReportStale({ reportId: 'r1' })).toBe(true);
    expect(isPendingReportStale({ reportId: 'r1', savedAt: 1000 }, 2000)).toBe(false);
  });
});

describe('rewards offline queue without IndexedDB', () => {
  it('degrades to no-op instead of throwing', async () => {
    expect(await enqueueUpload({ guildId: 'g1', blob: { size: 1 } })).toBeNull();
    expect(await listQueued('g1')).toEqual([]);
    expect(await removeQueued('q1')).toBe(false);
    expect(await readDraft('g1')).toBeNull();
  });
});
