/**
 * Per-user sliding window rate limiter for Discord interactions.
 * Prevents API abuse and ensures fair resource usage.
 */

const userWindows = new Map();
const WINDOW_MS = 1000; // 1 second window
const MAX_REQUESTS = 5;  // max 5 requests per window per user

/**
 * Returns null if allowed, or a rate limit error message string if denied.
 * @param {string} userId - Discord user snowflake
 * @param {number} [maxRequests] - optional override per call
 * @returns {string|null}
 */
export function checkRateLimit(userId, maxRequests = MAX_REQUESTS) {
  const now = Date.now();
  let window = userWindows.get(userId);

  if (!window || now - window.start > WINDOW_MS) {
    // Start a new window
    window = { start: now, count: 0 };
    userWindows.set(userId, window);
  }

  window.count++;
  if (window.count > maxRequests) {
    const retryAfter = Math.ceil((window.start + WINDOW_MS - now) / 1000);
    return `⏳ You're going too fast! Please wait ${retryAfter}s before using another interaction.`;
  }

  return null;
}

/**
 * Reset all rate limiter state (used in tests).
 */
export function resetRateLimiter() {
  userWindows.clear();
}

/**
 * Periodic cleanup of stale entries to prevent memory leaks.
 * Runs every 5 minutes and clears entries not touched in 2+ windows.
 */
setInterval(() => {
  const cutoff = Date.now() - WINDOW_MS * 2;
  for (const [userId, window] of userWindows) {
    if (window.start < cutoff) {
      userWindows.delete(userId);
    }
  }
}, 5 * 60 * 1000).unref();
