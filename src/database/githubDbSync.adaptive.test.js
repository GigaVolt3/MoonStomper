import { describe, it, expect } from 'vitest';
import {
  computeNextFlushDelay,
  ADAPTIVE_FLUSH_DEFAULTS,
  PRIORITY_TABLES,
  getGithubDbFullSyncIntervalMs,
} from './githubDbSync.js';

const NOW = 1_800_000_000_000;
const MIN = 60 * 1000;

describe('adaptive flush decision logic (computeNextFlushDelay)', () => {
  it('returns Infinity when nothing is dirty', () => {
    expect(computeNextFlushDelay({ now: NOW, dirtyTables: [] })).toBe(Infinity);
  });

  it('uses the priority delay (30s) for priority tables and normal delay (60s) otherwise', () => {
    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables: [{ table: 'events', firstDirtyAt: NOW }],
    })).toBe(30000);
    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables: [{ table: 'wiki_pages', firstDirtyAt: NOW }],
    })).toBe(60000);
    // Priority table now vs normal table dirtied 10s ago: priority deadline is earlier.
    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables: [
        { table: 'reward_claims', firstDirtyAt: NOW },
        { table: 'wiki_pages', firstDirtyAt: NOW - 10000 },
      ],
    })).toBe(30000);
    // Once trigger delay has elapsed with no recent commit, flush now.
    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables: [{ table: 'events', firstDirtyAt: NOW - 30000 }],
    })).toBe(0);
  });

  it('applies adaptive min gap tiers by commits in the last 60 minutes', () => {
    const dirtyTables = [{ table: 'wiki_pages', firstDirtyAt: NOW - 120000 }];
    const older = (n) => Array.from({ length: n }, (_, i) => NOW - 10 * MIN - i * 1000);

    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables,
      lastCommitAt: NOW,
      commitTimes: older(5),
    })).toBe(60000);
    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables,
      lastCommitAt: NOW,
      commitTimes: older(10),
    })).toBe(180000);
    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables,
      lastCommitAt: NOW,
      commitTimes: older(19),
    })).toBe(180000);
    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables,
      lastCommitAt: NOW,
      commitTimes: older(20),
    })).toBe(360000);
  });

  it('forces a 600s gap once the rolling 24h daily soft cap is reached', () => {
    // 300 commits spread across 2h..~7h ago: none in the last hour, all within 24h.
    const commits = Array.from({ length: 300 }, (_, i) => NOW - 2 * 60 * MIN - i * 60000);
    const delay = computeNextFlushDelay({
      now: NOW,
      dirtyTables: [{ table: 'wiki_pages', firstDirtyAt: NOW - 120000 }],
      lastCommitAt: NOW,
      commitTimes: commits,
      dailySoftCap: 300,
    });
    expect(delay).toBe(600000);

    // Just under the cap keeps the normal (low-commit) gap.
    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables: [{ table: 'wiki_pages', firstDirtyAt: NOW - 120000 }],
      lastCommitAt: NOW,
      commitTimes: commits.slice(0, 299),
      dailySoftCap: 300,
    })).toBe(60000);

    // Over-cap with a custom cap also wins over the hour tier.
    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables: [{ table: 'wiki_pages', firstDirtyAt: NOW - 120000 }],
      lastCommitAt: NOW,
      commitTimes: Array.from({ length: 25 }, (_, i) => NOW - i * 1000),
      dailySoftCap: 25,
    })).toBe(600000);
  });

  it('hard staleness guarantee flushes immediately ignoring gap/cap', () => {
    const commits = Array.from({ length: 400 }, (_, i) => NOW - i * 3000);
    expect(computeNextFlushDelay({
      now: NOW,
      dirtyTables: [{ table: 'wiki_pages', firstDirtyAt: NOW - ADAPTIVE_FLUSH_DEFAULTS.maxStalenessMs }],
      lastCommitAt: NOW,
      commitTimes: commits,
      dailySoftCap: 300,
    })).toBe(0);
  });

  it('wakes at the staleness deadline even if the gap would wait longer', () => {
    const firstDirtyAt = NOW - (ADAPTIVE_FLUSH_DEFAULTS.maxStalenessMs - 5000);
    const delay = computeNextFlushDelay({
      now: NOW,
      dirtyTables: [{ table: 'wiki_pages', firstDirtyAt }],
      lastCommitAt: NOW,
      commitTimes: Array.from({ length: 30 }, (_, i) => NOW - i * 1000),
      dailySoftCap: 20,
    });
    expect(delay).toBe(5000);
  });

  it('ships priority tables covering events plus accounts/auth/tokens/rewards/economy/redeem/audit', () => {
    for (const table of ['events', 'discord_users', 'user_discord_tokens', 'reward_claims', 'redeem_codes', 'reward_audit_log']) {
      expect(PRIORITY_TABLES.has(table)).toBe(true);
    }
    expect(PRIORITY_TABLES.has('wiki_pages')).toBe(false);
  });

  it('parses GITHUB_DB_SYNC_INTERVAL_MS with positive-int fallback', () => {
    const prev = process.env.GITHUB_DB_SYNC_INTERVAL_MS;
    try {
      delete process.env.GITHUB_DB_SYNC_INTERVAL_MS;
      expect(getGithubDbFullSyncIntervalMs()).toBe(24 * 60 * 60 * 1000);
      process.env.GITHUB_DB_SYNC_INTERVAL_MS = 'not-a-number';
      expect(getGithubDbFullSyncIntervalMs()).toBe(24 * 60 * 60 * 1000);
      process.env.GITHUB_DB_SYNC_INTERVAL_MS = '-1';
      expect(getGithubDbFullSyncIntervalMs()).toBe(24 * 60 * 60 * 1000);
      process.env.GITHUB_DB_SYNC_INTERVAL_MS = '3600000';
      expect(getGithubDbFullSyncIntervalMs()).toBe(3600000);
    } finally {
      if (prev === undefined) delete process.env.GITHUB_DB_SYNC_INTERVAL_MS;
      else process.env.GITHUB_DB_SYNC_INTERVAL_MS = prev;
    }
  });
});
