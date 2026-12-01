const userWindows = new Map();
const WINDOW_MS = 1000;
const MAX_REQUESTS = 5;







export function checkRateLimit(userId, maxRequests = MAX_REQUESTS) {
  const now = Date.now();
  let window = userWindows.get(userId);

  if (!window || now - window.start > WINDOW_MS) {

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




export function resetRateLimiter() {
  userWindows.clear();
}





setInterval(() => {
  const cutoff = Date.now() - WINDOW_MS * 2;
  for (const [userId, window] of userWindows) {
    if (window.start < cutoff) {
      userWindows.delete(userId);
    }
  }
}, 5 * 60 * 1000).unref();
