import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./githubDbSync.js', () => ({
  isGithubDbConfigured: () => true,
  getGithubDbSyncStatus: () => ({ lastSyncTime: 0 }),
  restoreFromGithubStructured: vi.fn(async () => ({ success: true })),
  pullFromGithub: vi.fn(async () => ({ success: true })),
  saveAllGithubTables: vi.fn(async () => ({ success: true }))
}));

const gh = await import('./githubDbSync.js');
const { syncDatabases, registerLocalDbs } = await import('./turso.js');

function fakeMemoryDb(tableCount) {
  return {
    prepare: () => ({
      get: () => ({ c: tableCount })
    })
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  gh.pullFromGithub.mockResolvedValue({ success: true });
  gh.restoreFromGithubStructured.mockResolvedValue({ success: true });
  gh.saveAllGithubTables.mockResolvedValue({ success: true });
});

describe('syncDatabases boot order', () => {
  it('restores an empty/partial replica before publishing anything', async () => {
    registerLocalDbs(fakeMemoryDb(2), null);

    await syncDatabases();

    expect(gh.restoreFromGithubStructured).toHaveBeenCalledTimes(1);
    expect(gh.pullFromGithub).not.toHaveBeenCalled();
    expect(gh.saveAllGithubTables).toHaveBeenCalledTimes(1);
  });

  it('pulls the GitHub snapshot before pushing a populated replica', async () => {
    registerLocalDbs(fakeMemoryDb(70), null);

    await syncDatabases();

    expect(gh.restoreFromGithubStructured).not.toHaveBeenCalled();
    expect(gh.pullFromGithub).toHaveBeenCalledTimes(1);
    expect(gh.saveAllGithubTables).toHaveBeenCalledTimes(1);

    const pullOrder = gh.pullFromGithub.mock.invocationCallOrder[0];
    const saveOrder = gh.saveAllGithubTables.mock.invocationCallOrder[0];
    expect(pullOrder).toBeLessThan(saveOrder);
  });

  it('does not push when the pull fails, so a stale replica cannot overwrite GitHub', async () => {
    gh.pullFromGithub.mockResolvedValueOnce({ success: false, reason: 'network_timeout' });
    registerLocalDbs(fakeMemoryDb(70), null);

    await syncDatabases();

    expect(gh.pullFromGithub).toHaveBeenCalledTimes(1);
    expect(gh.saveAllGithubTables).not.toHaveBeenCalled();
  });
});
