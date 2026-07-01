let isLocked = false;
const queue = [];

export function isDbLocked() {
  return isLocked;
}

export function acquireDbLock() {
  isLocked = true;
  console.log('[DbLock] Database lock acquired. Operations will be queued.');
}

export function releaseDbLock() {
  isLocked = false;
  console.log('[DbLock] Database lock released. Processing queued operations.');
  while (queue.length > 0) {
    const resolve = queue.shift();
    if (resolve) {
      try {
        resolve();
      } catch (err) {
        console.error('[DbLock] Error resolving queued DB operation:', err.message);
      }
    }
  }
}

export async function waitForDb() {
  if (!isLocked) return;
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      console.warn('⚠️ [DbLock] Lock wait timed out after 30s. Force-releasing execution.');
      const index = queue.indexOf(resolve);
      if (index !== -1) {
        queue.splice(index, 1);
      }
      resolve();
    }, 30000);

    queue.push(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
