import { describe, it, expect, beforeEach, afterEach } from 'vitest';






describe('syncManager — executeShutdownBackup durability', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.GITHUB_DB_REPO;
    delete process.env.GITHUB_DB_TOKEN;
    delete process.env.GITHUB_DB_BRANCH;
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('resolves without throwing when GitHub sync is unconfigured', async () => {
    const m = await import('./syncManager.js');
    await expect(m.executeShutdownBackup()).resolves.toBeUndefined();
  });

  it('githubDbSync exports the snapshot fn the shutdown path uses', async () => {
    const gh = await import('../database/githubDbSync.js');
    expect(typeof gh.saveAllGithubTables).toBe('function');
    expect(gh.saveGithubDbSnapshot).toBeUndefined();
  });
});
