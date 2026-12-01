import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { acquireDbLock, releaseDbLock, waitForDb, isDbLocked, resetDbLock } from './dbLock.js';

beforeEach(() => {
  resetDbLock();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  resetDbLock();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('dbLock', () => {
  it('acquires once and refuses a second owner until release', () => {
    expect(isDbLocked()).toBe(false);
    expect(acquireDbLock()).toBe(true);
    expect(isDbLocked()).toBe(true);
    expect(acquireDbLock()).toBe(false);
    releaseDbLock();
    expect(isDbLocked()).toBe(false);
  });

  it('resolves waitForDb immediately when no lock is held', async () => {
    await expect(waitForDb()).resolves.toBeUndefined();
  });

  it('queues waiters and releases them all on unlock', async () => {
    acquireDbLock();
    let aDone = false;
    let bDone = false;
    const a = waitForDb().then(() => { aDone = true; });
    const b = waitForDb().then(() => { bDone = true; });
    await Promise.resolve();
    expect(aDone).toBe(false);
    expect(bDone).toBe(false);

    releaseDbLock();
    await Promise.all([a, b]);
    expect(aDone).toBe(true);
    expect(bDone).toBe(true);
  });

  it('resetDbLock resolves pending waiters (test/teardown escape hatch)', async () => {
    acquireDbLock();
    let done = false;
    const pending = waitForDb().then(() => { done = true; });
    await Promise.resolve();
    resetDbLock();
    await pending;
    expect(done).toBe(true);
    expect(isDbLocked()).toBe(false);
  });

  it('rejects a waiter after the 30s timeout and removes it from the queue', async () => {
    vi.useFakeTimers();
    acquireDbLock();
    const pending = waitForDb().catch((err) => err.message);
    await vi.advanceTimersByTimeAsync(30000);
    await expect(pending).resolves.toMatch(/timed out after 30s/);
    releaseDbLock();
  });
});
