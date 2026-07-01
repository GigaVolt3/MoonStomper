const actionLocks = new Map(); // userId -> { locked: boolean, expiresAt: number }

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
