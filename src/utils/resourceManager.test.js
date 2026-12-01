import { describe, it, expect, vi, afterEach } from 'vitest';
import resourceManager, { MEMORY_LIMIT_MB, isPrimaryHost, memCheckpoint } from './resourceManager.js';

afterEach(() => vi.restoreAllMocks());

describe('resourceManager', () => {
  it('derives a positive memory budget', () => {
    expect(MEMORY_LIMIT_MB).toBeGreaterThan(0);
    expect(resourceManager.memoryLimitMb).toBe(MEMORY_LIMIT_MB);
  });

  it('starts in the normal zone with no emergency and an empty queue', () => {
    expect(resourceManager.zone).toBe('normal');
    expect(resourceManager.isNormal).toBe(true);
    expect(resourceManager.emergency).toBe(false);
    expect(resourceManager.queueLength).toBe(0);
    expect(resourceManager.workerCount).toBeGreaterThanOrEqual(1);
  });

  it('exposes the queue length setter used by workers', () => {
    resourceManager.queueLength = 7;
    expect(resourceManager.queueLength).toBe(7);
    resourceManager.queueLength = 0;
  });

  it('isPrimaryHost reflects INSTANCE_PRIORITY=1', () => {
    expect(isPrimaryHost()).toBe(parseInt(process.env.INSTANCE_PRIORITY || '', 10) === 1);
  });

  it('memCheckpoint logs the label and memory figures', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    memCheckpoint('qa-checkpoint');
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain('qa-checkpoint');
    expect(String(log.mock.calls[0][0])).toContain('RSS');
  });
});
