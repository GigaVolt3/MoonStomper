export function beginShutdown(globalObj = globalThis) {
  if (globalObj.__shutdownInProgress) return false;
  globalObj.__shutdownInProgress = true;
  return true;
}

// Idempotent, re-entrancy-guarded flush coordinator shared by every exit
// path (signals, uncaughtException, OOM, owner restart, git-update restart).
// Production callers pass no deps and get: main-DB GitHub backup
// (executeShutdownBackup) + appChat shutdown flush, then DB close, all
// bounded by budgetMs. Tests inject flushMain/flushAppChat spies.
let exitFlushPromise = null;

export function flushAllBeforeExit(reason = 'exit', deps = {}) {
  if (exitFlushPromise) return exitFlushPromise;
  exitFlushPromise = (async () => {
    // Render allows maxShutdownDelaySeconds (render.yaml) after SIGTERM.
    const budgetMs = deps.budgetMs ?? (parseInt(process.env.SHUTDOWN_BACKUP_BUDGET_MS || '', 10) || 25000);
    // Main-DB backup and the app-accounts snapshot run in parallel so a slow
    // main backup cannot starve the accounts upload of its time budget.
    const flushMainTask = async () => {
      if (typeof deps.flushMain === 'function') {
        await deps.flushMain(reason).catch(() => null);
      } else {
        try {
          const m = await import('./syncManager.js');
          await m.executeShutdownBackup();
        } catch {}
      }
    };
    const flushAppChatTask = async () => {
      if (typeof deps.flushAppChat === 'function') {
        await deps.flushAppChat(reason).catch(() => null);
      } else {
        try {
          const m = await import('../database/appChatGithubSync.js');
          await m.flushAppChatOnShutdown({ timeoutMs: m.SHUTDOWN_FLUSH_TIMEOUT_MS });
        } catch {}
      }
    };
    const flushImagesTask = async () => {
      if (typeof deps.flushImages === 'function') {
        await deps.flushImages(reason).catch(() => null);
      } else {
        try {
          const m = await import('../services/guildActivityImageStore.js');
          if (m.pendingImageMirrorCount?.()) await m.flushPendingImageMirrors();
        } catch {}
      }
    };
    const doFlush = async () => {
      await Promise.all([flushMainTask(), flushAppChatTask(), flushImagesTask()]);
    };
    let flushed = true;
    try {
      const raced = await Promise.race([
        doFlush().then(() => true),
        new Promise((resolve) => {
          const t = setTimeout(() => resolve(false), budgetMs);
          t?.unref?.();
        }),
      ]);
      flushed = raced;
      if (!raced) {
        console.error(`[Shutdown] flushAllBeforeExit(${reason}) exceeded ${budgetMs}ms budget — exiting anyway.`);
      }
    } catch {}

    const shouldClose = deps.closeAll !== undefined
      ? deps.closeAll
      : !(typeof deps.flushMain === 'function' || typeof deps.flushAppChat === 'function');
    if (shouldClose) {
      try {
        const m = await import('../database/memoryDb.js');
        await m.closeDb();
      } catch {}
      try {
        const m = await import('../database/appChatDb.js');
        m.closeAppDb();
      } catch {}
      try {
        const m = await import('../database/turso.js');
        m.closeClients();
      } catch {}
    }
    return flushed;
  })();
  return exitFlushPromise;
}

export function _resetExitFlushForTests() {
  exitFlushPromise = null;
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
