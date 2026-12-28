import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  recordEgress,
  getBandwidthStats,
  isStaging,
  isDepleting,
  isExhausted,
  resetBandwidthMeter,
  createBandwidthMiddleware,
  getActiveWorkerTarget,
  getThresholdBytes
} from './bandwidthMeter.js';

import { resetClusterCache } from './instanceRegistry.js';

// Crossing a threshold starts wake-up and handover work in the background.
// Without these mocks the tests would probe the live servers, and logs written
// after the last test would fail the whole run.
vi.mock('./renderLifecycleManager.js', () => ({
  wakeNextStagingNode: vi.fn(async () => ({ awakened: false })),
  handleMonthRolloverClusterReset: vi.fn(async () => {})
}));
vi.mock('./syncManager.js', () => ({ notifyOwner: vi.fn(async () => {}) }));

describe('bandwidthMeter — 5 GB tracking & 500 MB graceful drain', () => {
  const FIVE_GB = 5 * 1024 * 1024 * 1024;
  const FOUR_POINT_FIVE_GB = 4.5 * 1024 * 1024 * 1024;

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network is off in tests'); }));
    delete process.env.INSTANCE_PRIORITY;
    resetClusterCache();
    resetBandwidthMeter(0, FIVE_GB, FOUR_POINT_FIVE_GB);
  });

  afterEach(async () => {
    // Let the background handover finish before the file ends.
    await new Promise((resolve) => setTimeout(resolve, 50));
    vi.unstubAllGlobals();
    delete process.env.INSTANCE_PRIORITY;
    resetClusterCache();
  });

  it('starts clean with 0 bytes and healthy state', () => {
    const stats = getBandwidthStats();
    expect(stats.egressBytes).toBe(0);
    expect(stats.percentageUsed).toBe(0);
    expect(isDepleting()).toBe(false);
    expect(isExhausted()).toBe(false);
    expect(stats.remainingMb).toBe(5120);
  });

  it('accumulates bytes properly', () => {
    recordEgress(1024 * 1024 * 100);
    const stats = getBandwidthStats();
    expect(stats.egressMb).toBe(100);
    expect(stats.remainingMb).toBe(5020);
    expect(isDepleting()).toBe(false);
  });

  it('triggers isDepleting when crossing 4.5 GB threshold for Priority 1 (500 MB buffer remaining)', () => {
    process.env.INSTANCE_PRIORITY = '1';
    resetClusterCache();
    resetBandwidthMeter(0, FIVE_GB);

    const threshold = getThresholdBytes();
    recordEgress(threshold);
    expect(isDepleting()).toBe(true);
    expect(isExhausted()).toBe(false);

    const stats = getBandwidthStats();
    expect(stats.isDepleting).toBe(true);
    expect(stats.isPrimaryDispatcher).toBe(true);
    expect(stats.bufferReservedMb).toBe(500);
    expect(stats.remainingMb).toBe(500);
  });

  it('workers (Priority > 1) utilize 100% capacity and do not deplete early', () => {
    process.env.INSTANCE_PRIORITY = '2';
    resetClusterCache();
    resetBandwidthMeter(0, FIVE_GB);

    recordEgress(FOUR_POINT_FIVE_GB);

    expect(isDepleting()).toBe(false);
    expect(getThresholdBytes()).toBe(FIVE_GB);

    recordEgress(512 * 1024 * 1024);
    expect(isDepleting()).toBe(true);
    expect(isExhausted()).toBe(true);
  });

  it('getActiveWorkerTarget cascades across moonstomper2 -> moonstomper3 -> moonstomper4', () => {
    const self = { id: 'moonstomper', priority: 1 };
    const clusterStatus = {
      targets: [
        { id: 'moonstomper', priority: 1, webTarget: true, alive: true, depleting: true },
        { id: 'moonstomper2', priority: 2, url: 'https://moonstomper2.onrender.com', webTarget: true, alive: true, depleting: false },
        { id: 'moonstomper3', priority: 3, url: 'https://moonstomper3.onrender.com', webTarget: true, alive: true, depleting: false },
        { id: 'moonstomper4', priority: 4, url: 'https://moonstomper4.onrender.com', webTarget: true, alive: true, depleting: false }
      ]
    };


    let target = getActiveWorkerTarget(clusterStatus, self);
    expect(target.id).toBe('moonstomper2');


    clusterStatus.targets[1].depleting = true;
    target = getActiveWorkerTarget(clusterStatus, self);
    expect(target.id).toBe('moonstomper3');


    clusterStatus.targets[2].depleting = true;
    target = getActiveWorkerTarget(clusterStatus, self);
    expect(target.id).toBe('moonstomper4');
  });

  it('triggers isStaging when reaching 95% bandwidth', () => {
    process.env.INSTANCE_PRIORITY = '1';
    resetClusterCache();
    resetBandwidthMeter(0, FIVE_GB);

    const stagingBytes = FIVE_GB * 0.95;
    recordEgress(stagingBytes - 1024 * 1024);
    expect(isStaging()).toBe(false);

    recordEgress(2 * 1024 * 1024);
    expect(isStaging()).toBe(true);
    const stats = getBandwidthStats();
    expect(stats.isStaging).toBe(true);
    expect(stats.percentageUsed).toBeGreaterThanOrEqual(95);
    expect(stats.stagingMb).toBe(4864);
  });

  it('middleware allows exempt paths (/health) even when depleting', async () => {
    recordEgress(FOUR_POINT_FIVE_GB + 1024);
    expect(isDepleting()).toBe(true);

    const middleware = createBandwidthMiddleware();
    const req = { path: '/health', url: '/health' };
    let redirected = false;
    const res = {
      redirect: () => { redirected = true; },
      setHeader: () => {},
      write: vi.fn(),
      end: vi.fn()
    };
    let nextCalled = false;
    const next = () => { nextCalled = true; };

    await middleware(req, res, next);
    expect(redirected).toBe(false);
    expect(nextCalled).toBe(true);
  });
});
