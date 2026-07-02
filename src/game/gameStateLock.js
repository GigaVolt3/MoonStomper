import resourceManager from '../utils/resourceManager.js';

const actionLocks = new Map();
const EXPIRY_CLEANUP_INTERVAL = 10 * 60 * 1000;

// Cleanup scheduled through resource manager — pauses under high load
let stopCleanup = null;

function expireLocks() {
  const now = Date.now();
  const expired = [];
  for (const [userId, lock] of actionLocks) {
    if (lock.expiresAt <= now) expired.push(userId);
  }
  for (const userId of expired) actionLocks.delete(userId);
}

// Start cleanup when resource manager is available
if (resourceManager.start) {
  stopCleanup = resourceManager.scheduleBackgroundTask(expireLocks, EXPIRY_CLEANUP_INTERVAL, {
    priority: 'low',
    label: 'gameStateLock-cleanup',
  });
} else {
  // Fallback if resource manager not started
  const timer = setInterval(expireLocks, EXPIRY_CLEANUP_INTERVAL);
  stopCleanup = () => clearInterval(timer);
}

export function stopLockCleanup() {
  if (stopCleanup) { stopCleanup(); stopCleanup = null; }
}

export function acquireActionLock(userId, timeoutMs = 5 * 60 * 1000) {
  const now = Date.now();
  const lock = actionLocks.get(userId);
  if (lock && lock.expiresAt > now) return false;
  actionLocks.set(userId, { locked: true, expiresAt: now + timeoutMs });
  return true;
}

export function releaseActionLock(userId) {
  actionLocks.delete(userId);
}

export function isActionLocked(userId) {
  const now = Date.now();
  const lock = actionLocks.get(userId);
  if (lock && lock.expiresAt > now) return true;
  if (lock) actionLocks.delete(userId);
  return false;
}
