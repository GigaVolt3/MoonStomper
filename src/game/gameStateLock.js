const actionLocks = new Map(); // userId -> { locked: boolean, expiresAt: number }

// Periodic cleanup of expired locks to prevent memory leaks
const EXPIRY_CLEANUP_INTERVAL = 10 * 60 * 1000; // 10 minutes
let cleanupTimer = setInterval(() => {
  const now = Date.now();
  const expired = [];
  for (const [userId, lock] of actionLocks) {
    if (lock.expiresAt <= now) {
      expired.push(userId);
    }
  }
  for (const userId of expired) {
    actionLocks.delete(userId);
  }
}, EXPIRY_CLEANUP_INTERVAL);

// Allow cleanup timer to be stopped on shutdown
export function stopLockCleanup() {
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
}

export function acquireActionLock(userId, timeoutMs = 5 * 60 * 1000) {
  const now = Date.now();
  const lock = actionLocks.get(userId);
  if (lock && lock.expiresAt > now) {
    return false; // Already locked and not expired
  }
  
  actionLocks.set(userId, {
    locked: true,
    expiresAt: now + timeoutMs
  });
  return true;
}

export function releaseActionLock(userId) {
  actionLocks.delete(userId);
}

export function isActionLocked(userId) {
  const now = Date.now();
  const lock = actionLocks.get(userId);
  if (lock && lock.expiresAt > now) {
    return true;
  }
  if (lock) {
    actionLocks.delete(userId); // Clean up expired lock
  }
  return false;
}
