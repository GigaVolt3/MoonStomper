import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ghMock = vi.hoisted(() => ({
  restoreFromGithubStructured: vi.fn(async () => ({ success: true })),
  getDirtyTables: vi.fn(() => []),
  startPriorityDbSyncScheduler: vi.fn(),
  stopPriorityDbSyncScheduler: vi.fn(),
  startGithubDbBackupScheduler: vi.fn(),
  stopGithubDbBackupScheduler: vi.fn(),
  getGithubDbFullSyncIntervalMs: vi.fn(() => 86400000),
  flushDirtyTables: vi.fn(async () => []),
  saveAllGithubTables: vi.fn(async () => ({ success: true })),
  waitForSyncIdle: vi.fn(async () => true),
}));
vi.mock('../database/githubDbSync.js', () => ghMock);
vi.mock('../database/memoryDb.js', () => ({ flushChatHistory: vi.fn() }));
vi.mock('./shutdown.js', () => ({ beginShutdown: vi.fn(() => true), flushAllBeforeExit: vi.fn(async () => true) }));

const renderControl = vi.hoisted(() => ({ configured: false }));
vi.mock('./renderApi.js', () => ({
  isRenderApiConfigured: () => renderControl.configured,
  getRenderServiceHealth: vi.fn(async () => ({ healthy: false })),
}));
const backupControl = vi.hoisted(() => ({ unsuspended: false }));
vi.mock('./renderLifecycleManager.js', () => ({
  hasUnsuspendedBackupNode: vi.fn(async () => ({ unsuspended: backupControl.unsuspended })),
  RENDER_ACCOUNTS: [],
  OTHER_NODES: [],
  suspendRenderService: vi.fn(),
  resumeRenderService: vi.fn(),
}));
vi.mock('simple-git', () => ({
  simpleGit: () => ({
    getRemotes: async () => [{ name: 'origin' }],
    fetch: async () => ({}),
    revparse: async () => 'sha',
    pull: async () => ({}),
  }),
}));

const syncManager = await import('./syncManager.js');
const origEnv = { ...process.env };

function makeChannel(messages = [], fetchImpl = null) {
  const channel = {
    id: 'sync-ch',
    name: 'bot-sync-status',
    type: 0,
    guild: { name: 'TestGuild' },
    permissionsFor: () => ({ has: () => true }),
    send: vi.fn(async (content) => ({ id: 'sent', content, pinned: true, pin: async () => {}, edit: async () => {}, delete: async () => {} })),
    messages: {
      cache: new Map(),
      fetch: vi.fn(fetchImpl || (async () => messages)),
      fetchPins: vi.fn(async () => ({ items: [] })),
    },
    _messages: messages,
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

function hbMsg(id, content, getAgeMs) {
  return {
    id,
    content,
    author: { id: `author-${id}` },
    get createdTimestamp() { return Date.now() - getAgeMs(); },
    get editedTimestamp() { return Date.now() - getAgeMs(); },
    pinned: false,
    edit: async () => {},
    delete: async () => {},
    pin: async () => {},
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  renderControl.configured = false;
  backupControl.unsuspended = false;
  delete process.env.RENDER_API_KEY;
  delete process.env.DISCORD_SYNC_CHANNEL_ID;
  process.env.BOT_OWNER_ID = '123456789012345678';
});

afterEach(() => {
  syncManager.stopSyncManager();
  vi.useRealTimers();
  for (const key of Object.keys(process.env)) {
    if (!(key in origEnv)) delete process.env[key];
  }
  Object.assign(process.env, origEnv);
});

describe('SYNC-09 rank-based takeover delay and pre-activation heartbeat re-read', () => {
  it('makes a TERTIARY wait longer than a SECONDARY before taking over', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    process.env.BOT_ROLE = 'TERTIARY';
    process.env.INSTANCE_ID = 'moonstomper3';
    let ageMs = 130000; // stale for SECONDARY (120s) but not yet for TERTIARY (150s)
    const stalePrimary = hbMsg('p1', 'PRIMARY_HEARTBEAT:moonstomper: 1', () => ageMs);
    const channel = makeChannel([stalePrimary]);
    process.env.DISCORD_SYNC_CHANNEL_ID = 'sync-ch';

    await syncManager.startSyncManager(makeClient('bot-3', channel));
    await vi.advanceTimersByTimeAsync(330000);
    expect(syncManager.getBotState()).toBe('STANDBY');

    ageMs = 160000;
    await vi.advanceTimersByTimeAsync(30000);
    expect(syncManager.getBotState()).toBe('ACTIVE');
  });

  it('re-reads heartbeats right before activating and defers to a fresh peer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    process.env.BOT_ROLE = 'SECONDARY';
    process.env.INSTANCE_ID = 'moonstomper2';
    const ageMs = 130000;
    const stalePrimary = hbMsg('p1', 'PRIMARY_HEARTBEAT:moonstomper: 1', () => ageMs);
    const freshPeer = hbMsg('p2', 'PRIMARY_HEARTBEAT:moonstomper: 9', () => 1000);
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      return calls >= 13 ? [stalePrimary, freshPeer] : [stalePrimary];
    };
    const channel = makeChannel([], fetchImpl);
    process.env.DISCORD_SYNC_CHANNEL_ID = 'sync-ch';

    await syncManager.startSyncManager(makeClient('bot-2', channel));
    await vi.advanceTimersByTimeAsync(330000);
    expect(calls).toBeGreaterThanOrEqual(13);
    expect(syncManager.getBotState()).toBe('STANDBY');
  });
});

describe('primary without a sync channel', () => {
  it('runs the bot, also while a backup node exists', async () => {
    renderControl.configured = true;
    process.env.BOT_ROLE = 'PRIMARY';
    process.env.INSTANCE_ID = 'moonstomper';
    await syncManager.startSyncManager(makeClient('bot-1', makeChannel([])));
    expect(syncManager.getBotState()).toBe('ACTIVE');
  });
});
