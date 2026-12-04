export function isNavigationStale(navId, currentSeq, signal = null) {
  if (navId !== currentSeq) return true;
  return signal ? signal.aborted === true : false;
}
