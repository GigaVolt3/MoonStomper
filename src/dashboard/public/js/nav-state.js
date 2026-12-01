// Pure navigation stale-state decision. Extracted from app.js so the rule can
// be executed in tests without a DOM; app.js still owns the counters and the
// AbortController.
export function isNavigationStale(navId, currentSeq, signal = null) {
  if (navId !== currentSeq) return true;
  return signal ? signal.aborted === true : false;
}
