let isLocked = false;
const queue = [];

export function isDbLocked() {
  return isLocked;
}

export function acquireDbLock() {
  if (isLocked) return false; // Already locked
  isLocked = true;
  console.log('[DbLock] Database lock acquired. Operations will be queued.');
  return true;
}

export function releaseDbLock() {
  isLocked = false;
  console.log('[DbLock] Database lock released. Processing queued operations.');
  // Copy queue to avoid mutation during iteration
  const pending = queue.splice(0);
  for (const entry of pending) {
    if (entry) {
      try {
        entry.resolve();
      } catch (err) {
        console.error('[DbLock] Error resolving queued DB operation:', err.message);
      }
    }
  }
}

export async function waitForDb() {
  if (!isLocked) return;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      console.warn('⚠️ [DbLock] Lock wait timed out after 30s. Throwing error to avoid silent data corruption.');
      const index = queue.findIndex(e => e.resolve === resolve);
      if (index !== -1) {
        queue.splice(index, 1);
      }
      reject(new Error('Database lock wait timed out after 30s'));
    }, 30000);

    queue.push({
      resolve: () => {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

// Reset lock state (for shutdown/cleanup)
export function resetDbLock() {
  isLocked = false;
  const pending = queue.splice(0);
  for (const entry of pending) {
    if (entry) {
      try {
        entry.resolve();
      } catch (err) {
        // Silently skip during reset
      }
    }
  }
}