// Pure shutdown decisions shared by the dashboard handler. Keeping the gate
// and hard-exit timer here lets tests execute them with fakes instead of
// slicing server.js source text.
export function beginShutdown(globalObj = globalThis) {
  if (globalObj.__shutdownInProgress) return false;
  globalObj.__shutdownInProgress = true;
  return true;
}

export function armHardExit({
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  exit = (code) => process.exit(code),
  delayMs = 5000
} = {}) {
  const timer = setTimeoutFn(() => exit(0), delayMs);
  timer?.unref?.();
  return () => clearTimeoutFn(timer);
}
