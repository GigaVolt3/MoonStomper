import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  prewarmWorkerTargets,
  startWorkerPrewarmLoop,
  stopWorkerPrewarmLoop,
  startSyncManager,
  stopSyncManager
} from './syncManager.js';





const bw = vi.hoisted(() => ({
  getBandwidthStats: vi.fn(),
  getActiveWorkerTarget: vi.fn()
}));
const reg = vi.hoisted(() => ({
  getSelf: vi.fn(() => ({ id: 'moonstomper', priority: 1 })),
  getClusterStatus: vi.fn(async () => ({ targets: [] })),
  probeAll: vi.fn(async () => {})
}));

vi.mock('./bandwidthMeter.js', () => bw);
vi.mock('./instanceRegistry.js', () => reg);

const WORKER_URL = 'https://moonstomper2.onrender.com';



const WORKER_TARGET = { id: 'moonstomper2', url: WORKER_URL, priority: 2 };

function stats(over = {}) {
  return {
    isDepleting: true,
    isExhausted: false,
    isStaging: false,
    remainingMb: 450,
    egressMb: 4670,
    maxMb: 5120,
    ...over
  };
}

async function becomeActivePrimary() {
  await startSyncManager({
    user: { id: 'bot-1' },
    guilds: { cache: { first: () => null } },
    channels: { fetch: async () => null }
  });
}

describe('syncManager — Worker Pre-Warm Engine (500MB Remaining)', () => {
  let originalFetch;

  beforeEach(async () => {
    originalFetch = global.fetch;
    process.env.INSTANCE_PRIORITY = '1';
    process.env.INSTANCE_ID = 'moonstomper';
    process.env.BOT_ROLE = 'PRIMARY';
    delete process.env.DISCORD_SYNC_CHANNEL_ID;
    delete process.env.DISCORD_TEST_GUILD_ID;
    delete process.env.WORKER_PREWARM_INTERVAL_MS;
    vi.clearAllMocks();
    await becomeActivePrimary();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    stopWorkerPrewarmLoop();
    stopSyncManager();
    vi.useRealTimers();
    delete process.env.INSTANCE_PRIORITY;
    delete process.env.INSTANCE_ID;
    delete process.env.BOT_ROLE;
  });

  it('pings the next worker /health exactly once while depleting', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: 'ok' }) });
    global.fetch = fetchMock;
    bw.getBandwidthStats.mockReturnValue(stats());
    bw.getActiveWorkerTarget.mockReturnValue(WORKER_TARGET);
    reg.getClusterStatus.mockResolvedValue({ targets: [{ id: 'moonstomper2' }] });

    await prewarmWorkerTargets();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(`${WORKER_URL}/health`);
    expect(options.headers['User-Agent']).toContain('Worker-Prewarm');
  });

  it('does nothing while bandwidth is healthy', async () => {
    const fetchMock = vi.fn();
    global.fetch = fetchMock;
    bw.getBandwidthStats.mockReturnValue(stats({ isDepleting: false, remainingMb: 2048 }));

    await prewarmWorkerTargets();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(reg.getClusterStatus).not.toHaveBeenCalled();
    expect(bw.getActiveWorkerTarget).not.toHaveBeenCalled();
  });

  it('pre-warms when the node is already exhausted', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = fetchMock;
    bw.getBandwidthStats.mockReturnValue(stats({ isDepleting: false, isExhausted: true, remainingMb: 0 }));
    bw.getActiveWorkerTarget.mockReturnValue(WORKER_TARGET);

    await prewarmWorkerTargets();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`${WORKER_URL}/health`);
  });

  it('does not fetch when the worker pool is empty', async () => {
    const fetchMock = vi.fn();
    global.fetch = fetchMock;
    bw.getBandwidthStats.mockReturnValue(stats());
    bw.getActiveWorkerTarget.mockReturnValue(null);

    await prewarmWorkerTargets();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(reg.probeAll).not.toHaveBeenCalled();
  });

  it('skips pre-warm with a warning when the target has no url', async () => {
    const fetchMock = vi.fn();
    global.fetch = fetchMock;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    bw.getBandwidthStats.mockReturnValue(stats());
    bw.getActiveWorkerTarget.mockReturnValue({ id: 'moonstomper2', url: '', priority: 2 });

    await prewarmWorkerTargets();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(reg.probeAll).not.toHaveBeenCalled();
    expect(warn.mock.calls.some(([msg]) => String(msg).includes('has no url; skipping pre-warm'))).toBe(true);
    warn.mockRestore();
  });

  it('re-probes the cluster when the pre-warm ping fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    bw.getBandwidthStats.mockReturnValue(stats());
    bw.getActiveWorkerTarget.mockReturnValue(WORKER_TARGET);

    await prewarmWorkerTargets();

    expect(reg.probeAll).toHaveBeenCalledTimes(1);
  });

  it('startWorkerPrewarmLoop runs at boot delay and on its interval, once', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = fetchMock;
    bw.getBandwidthStats.mockReturnValue(stats());
    bw.getActiveWorkerTarget.mockReturnValue(WORKER_TARGET);

    startWorkerPrewarmLoop();
    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(4000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);


    startWorkerPrewarmLoop();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    stopWorkerPrewarmLoop();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
