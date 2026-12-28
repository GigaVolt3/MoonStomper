import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ghMock = vi.hoisted(() => ({
  events: [],
  restoreFromGithubStructured: vi.fn(async () => {
    ghMock.events.push('restore:start');
    await new Promise((r) => setTimeout(r, 15));
    ghMock.events.push('restore:end');
    return { success: true };
  }),
  getDirtyTables: vi.fn(() => []),
  startPriorityDbSyncScheduler: vi.fn(() => {
    ghMock.events.push('scheduler:priority');
  }),
  stopPriorityDbSyncScheduler: vi.fn(),
  startGithubDbBackupScheduler: vi.fn(() => {
    ghMock.events.push('scheduler:backup');
  }),
  stopGithubDbBackupScheduler: vi.fn(),
  getGithubDbFullSyncIntervalMs: vi.fn(() => 86400000),
  flushDirtyTables: vi.fn(async () => []),
  saveAllGithubTables: vi.fn(async () => ({ success: true })),
  waitForSyncIdle: vi.fn(async () => true),
}));

vi.mock('../database/githubDbSync.js', () => ghMock);

const memMock = vi.hoisted(() => ({
  flushChatHistory: vi.fn(() => {
    ghMock.events.push('flushChatHistory');
  }),
}));

vi.mock('../database/memoryDb.js', () => memMock);

const shutdownMock = vi.hoisted(() => ({
  beginShutdown: vi.fn(() => true),
  flushAllBeforeExit: vi.fn(async () => true),
}));

vi.mock('./shutdown.js', () => shutdownMock);

const gitMock = vi.hoisted(() => ({
  getRemotes: vi.fn(async () => [{ name: 'origin' }]),
  fetch: vi.fn(async () => ({})),
  revparse: vi.fn(async (args) => (args[0] === 'HEAD' ? 'localsha' : 'remotesha')),
  pull: vi.fn(async () => ({})),
}));

vi.mock('simple-git', () => ({
  simpleGit: () => gitMock,
}));

const syncManager = await import('./syncManager.js');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'failover-audit-'));
const customDbPath = path.join(tmpDir, 'custom.db');
const origEnv = { ...process.env };

function makeChannel(messages = []) {
  const sent = [];
  const channel = {
    id: 'sync-ch',
    name: 'bot-sync-status',
    type: 0,
    guild: { name: 'TestGuild' },
    permissionsFor: () => ({ has: () => true }),
    send: vi.fn(async (content) => {
      sent.push(content);
      return { id: `sent-${sent.length}`, content, pinned: false, pin: async () => {}, edit: async () => {}, delete: async () => {} };
    }),
    messages: {
      cache: new Map(),
      fetch: vi.fn(async () => messages),
      fetchPins: vi.fn(async () => ({ items: [] })),
    },
    _sent: sent,
  };
  return channel;
}

function makeClient(botId, channel) {
  return {
    user: { id: botId },
    channels: { fetch: async () => channel },
    guilds: { cache: { first: () => null } },
    users: { fetch: async () => null },
  };
}

function hbMsg(id, content, ts) {
  return {
    id,
    content,
    author: { id: `author-${id}` },
    createdTimestamp: ts,
    editedTimestamp: ts,
    pinned: false,
    edit: async () => {},
    delete: async () => {},
    pin: async () => {},
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  ghMock.events.length = 0;
  ghMock.getDirtyTables.mockReturnValue([]);
  delete process.env.RENDER_API_KEY;
  delete process.env.RENDER_SERVICE_ID;
  delete process.env.FAILOVER_WEBHOOK_URL;
  process.env.DISCORD_SYNC_CHANNEL_ID = 'sync-ch';
  fs.writeFileSync(customDbPath, 'sqlite', 'utf8');
  process.env.MEM_DB_PATH = customDbPath;
});

afterEach(() => {
  syncManager.stopSyncManager();
  vi.useRealTimers();
  for (const key of Object.keys(process.env)) {
    if (!(key in origEnv)) delete process.env[key];
  }
  Object.assign(process.env, origEnv);
});

describe('failover leader ranking, clock skew, and restore ordering', () => {
  it('finishes GitHub restore before starting sync schedulers on failover', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    process.env.BOT_ROLE = 'SECONDARY';
    process.env.INSTANCE_ID = 'moonstomper2';

    const stalePrimary = hbMsg('p1', 'PRIMARY_HEARTBEAT:moonstomper: 1', Date.now() - 120000);
    const channel = makeChannel([stalePrimary]);
    await syncManager.startSyncManager(makeClient('bot-2', channel));
    expect(syncManager.getBotState()).toBe('STANDBY');

    // Pass empty-channel grace (>300s) on the 11th 30s interval tick while PRIMARY stays stale.
    await vi.advanceTimersByTimeAsync(330000);
    await vi.waitFor(() => {
      expect(ghMock.events).toContain('scheduler:backup');
    });
    expect(syncManager.getBotState()).toBe('ACTIVE');

    const restoreEndIdx = ghMock.events.indexOf('restore:end');
    const priorityStartIdx = ghMock.events.indexOf('scheduler:priority');
    const backupStartIdx = ghMock.events.indexOf('scheduler:backup');
    expect(restoreEndIdx).toBeGreaterThan(-1);
    expect(priorityStartIdx).toBeGreaterThan(restoreEndIdx);
    expect(backupStartIdx).toBeGreaterThan(restoreEndIdx);
  });

  it('keeps active SECONDARY online when a lower-ranked TERTIARY heartbeat is fresh', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    process.env.BOT_ROLE = 'SECONDARY';
    process.env.INSTANCE_ID = 'moonstomper2';

    const messages = [hbMsg('p1', 'PRIMARY_HEARTBEAT:moonstomper: 1', Date.now() - 120000)];
    const channel = makeChannel(messages);
    await syncManager.startSyncManager(makeClient('bot-2', channel));
    await vi.advanceTimersByTimeAsync(330000);
    expect(syncManager.getBotState()).toBe('ACTIVE');

    // Add a fresh TERTIARY heartbeat — SECONDARY outranks it and stays ACTIVE.
    messages.push(hbMsg('t1', 'TERTIARY_HEARTBEAT:moonstomper3: 2', Date.now() - 1000));
    await vi.advanceTimersByTimeAsync(30000);
    expect(syncManager.getBotState()).toBe('ACTIVE');

    // Now PRIMARY returns fresh — SECONDARY steps down.
    messages.push(hbMsg('p2', 'PRIMARY_HEARTBEAT:moonstomper: 3', Date.now() - 1000));
    await vi.advanceTimersByTimeAsync(30000);
    expect(syncManager.getBotState()).toBe('STANDBY');
  });

  it('breaks equal-role ties by instanceId and accepts heartbeats up to 60s in the future', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    process.env.BOT_ROLE = 'TERTIARY';
    process.env.INSTANCE_ID = 'moonstomper4';

    const messages = [hbMsg('p1', 'PRIMARY_HEARTBEAT:moonstomper: 1', Date.now() - 120000)];
    const channel = makeChannel(messages);
    await syncManager.startSyncManager(makeClient('bot-4', channel));
    await vi.advanceTimersByTimeAsync(330000);
    expect(syncManager.getBotState()).toBe('ACTIVE');

    // Heartbeat 120s in the future (still 90s ahead when the 30s tick fires) is ignored as bogus clock skew.
    messages.push(hbMsg('future-bad', 'TERTIARY_HEARTBEAT:moonstomper3: 2', Date.now() + 120000));
    await vi.advanceTimersByTimeAsync(30000);
    expect(syncManager.getBotState()).toBe('ACTIVE');

    // Heartbeat 85s ahead at push time is about 55s ahead when the 30s tick fires and triggers step-down.
    // Not exactly 60s: the clock also runs in real time, so a busy machine moves the tick a little.
    messages.push(hbMsg('future-ok', 'TERTIARY_HEARTBEAT:moonstomper3: 3', Date.now() + 85000));
    await vi.advanceTimersByTimeAsync(30000);
    expect(syncManager.getBotState()).toBe('STANDBY');
  });
});

describe('shutdown backup honours MEM_DB_PATH, flushes chat history, and protects standbys', () => {
  it('flushes chat history and skips full snapshot on a standby host with no dirty tables', async () => {
    process.env.BOT_ROLE = 'SECONDARY';
    process.env.INSTANCE_ID = 'moonstomper2';
    const channel = makeChannel([hbMsg('p1', 'PRIMARY_HEARTBEAT:moonstomper: 1', Date.now() - 1000)]);
    await syncManager.startSyncManager(makeClient('bot-2', channel));
    expect(syncManager.getBotState()).toBe('STANDBY');

    ghMock.getDirtyTables.mockReturnValue([]);
    await syncManager.executeShutdownBackup();

    expect(memMock.flushChatHistory).toHaveBeenCalledTimes(1);
    expect(ghMock.flushDirtyTables).not.toHaveBeenCalled();
    expect(ghMock.saveAllGithubTables).not.toHaveBeenCalled();
  });

  it('flushes only dirty tables (never full snapshot) on a standby host with dirty writes', async () => {
    process.env.BOT_ROLE = 'SECONDARY';
    process.env.INSTANCE_ID = 'moonstomper2';
    const channel = makeChannel([hbMsg('p1', 'PRIMARY_HEARTBEAT:moonstomper: 1', Date.now() - 1000)]);
    await syncManager.startSyncManager(makeClient('bot-2', channel));
    expect(syncManager.getBotState()).toBe('STANDBY');

    ghMock.getDirtyTables.mockReturnValue(['events']);
    await syncManager.executeShutdownBackup();

    expect(memMock.flushChatHistory).toHaveBeenCalledTimes(1);
    expect(ghMock.flushDirtyTables).toHaveBeenCalledTimes(1);
    expect(ghMock.saveAllGithubTables).not.toHaveBeenCalled();
  });

  it('runs full snapshot after flushing on an active host with custom MEM_DB_PATH', async () => {
    process.env.BOT_ROLE = 'PRIMARY';
    process.env.INSTANCE_ID = 'moonstomper';
    const channel = makeChannel([]);
    await syncManager.startSyncManager(makeClient('bot-1', channel));
    expect(syncManager.getBotState()).toBe('ACTIVE');

    await syncManager.executeShutdownBackup();

    expect(memMock.flushChatHistory).toHaveBeenCalledTimes(1);
    expect(ghMock.flushDirtyTables).toHaveBeenCalledTimes(1);
    expect(ghMock.saveAllGithubTables).toHaveBeenCalledTimes(1);
  });

  it('skips backup when MEM_DB_PATH points to a non-existent file', async () => {
    process.env.MEM_DB_PATH = path.join(tmpDir, 'does-not-exist.db');
    await syncManager.executeShutdownBackup();
    expect(memMock.flushChatHistory).not.toHaveBeenCalled();
    expect(ghMock.flushDirtyTables).not.toHaveBeenCalled();
    expect(ghMock.saveAllGithubTables).not.toHaveBeenCalled();
  });
});

describe('git auto-update restart coordination', () => {
  it('calls beginShutdown and flushAllBeforeExit before exiting', async () => {
    vi.useFakeTimers();
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined);
    process.env.BOT_ROLE = 'PRIMARY';
    process.env.INSTANCE_ID = 'moonstomper';
    const channel = makeChannel([]);
    await syncManager.startSyncManager(makeClient('bot-1', channel));
    expect(syncManager.getBotState()).toBe('ACTIVE');

    await vi.advanceTimersByTimeAsync(120000);
    await vi.waitFor(() => {
      expect(shutdownMock.flushAllBeforeExit).toHaveBeenCalledWith('git-update-restart');
    });

    expect(shutdownMock.beginShutdown).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
    exitSpy.mockRestore();
  });
});

describe('encryption key format', () => {
  it('keeps reading data encrypted with a secret longer than 64 characters', async () => {
    const { encryptApiKey, decryptApiKey } = await import('./crypto.js');
    const before = process.env.ENCRYPTION_SECRET;
    process.env.ENCRYPTION_SECRET = 'ab'.repeat(32);
    const stored = encryptApiKey('gsk_test');
    process.env.ENCRYPTION_SECRET = 'ab'.repeat(40);
    const read = decryptApiKey(stored);
    if (before === undefined) delete process.env.ENCRYPTION_SECRET; else process.env.ENCRYPTION_SECRET = before;
    expect(read).toBe('gsk_test');
  });
});
