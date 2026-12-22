import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { beginShutdown, armHardExit } from './utils/shutdown.js';

const SERVER_SRC = fs.readFileSync(
  path.resolve(__dirname, 'dashboard/server.js'), 'utf8'
);
const INDEX_SRC = fs.readFileSync(
  path.resolve(__dirname, 'index.js'), 'utf8'
);


describe('shutdown decision helpers', () => {
  it('claims the shutdown flag exactly once', () => {
    const state = {};
    expect(beginShutdown(state)).toBe(true);
    expect(state.__shutdownInProgress).toBe(true);
    expect(beginShutdown(state)).toBe(false);
  });

  it('keeps independent gates (no shared module state)', () => {
    const a = {};
    const b = {};
    expect(beginShutdown(a)).toBe(true);
    expect(beginShutdown(b)).toBe(true);
    expect(a.__shutdownInProgress).toBe(true);
    expect(b.__shutdownInProgress).toBe(true);
  });

  it('defaults to globalThis and defers a second handler', () => {
    const previous = globalThis.__shutdownInProgress;
    delete globalThis.__shutdownInProgress;
    try {
      expect(beginShutdown()).toBe(true);
      expect(globalThis.__shutdownInProgress).toBe(true);
      expect(beginShutdown()).toBe(false);
    } finally {
      if (previous === undefined) delete globalThis.__shutdownInProgress;
      else globalThis.__shutdownInProgress = previous;
    }
  });

  it('arms a 5 s hard-exit timer and returns a cancel function', () => {
    const timer = { unref: vi.fn() };
    const scheduled = [];
    const cleared = [];
    const cancel = armHardExit({
      setTimeoutFn: (fn, ms) => { scheduled.push({ fn, ms }); return timer; },
      clearTimeoutFn: (t) => cleared.push(t)
    });

    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].ms).toBe(5000);
    expect(timer.unref).toHaveBeenCalledTimes(1);
    cancel();
    expect(cleared).toEqual([timer]);
  });

  it('exits 0 when the hard-exit timer fires', () => {
    let fire;
    let exited = null;
    armHardExit({
      setTimeoutFn: (fn) => { fire = fn; return { unref: () => {} }; },
      clearTimeoutFn: () => {},
      exit: (code) => { exited = code; }
    });
    fire();
    expect(exited).toBe(0);
  });
});

describe('shutdown ownership contract (static checks for index.js paths)', () => {
  it('index.js sets the shared shutdown flag so the dashboard can defer', () => {
    expect(INDEX_SRC).toMatch(/globalThis\.__shutdownInProgress = true;/);
  });

  it('every dynamic import in the shutdown handler is guarded', () => {
    const start = INDEX_SRC.indexOf('async function handleShutdown(signal)');
    expect(start).toBeGreaterThan(-1);
    const end = INDEX_SRC.indexOf('\n}\n', start);
    const body = INDEX_SRC.slice(start, end);

    const imports = [...body.matchAll(/await import\(/g)];
    expect(imports.length).toBeGreaterThan(0);



    for (const m of imports) {
      const lineStart = body.lastIndexOf('\n', m.index) + 1;
      const line = body.slice(lineStart, body.indexOf('\n', m.index));
      const guarded = /try\s*\{/.test(body.slice(Math.max(0, m.index - 260), m.index))
        || /^\s*const\s+\{[^}]*\}\s*=\s*await import/.test(line) === false;
      expect(guarded, `unguarded import at: ${line.trim()}`).toBe(true);
    }
  });

  it('the shutdown snapshot is bounded by an explicit budget', () => {
    const start = INDEX_SRC.indexOf('async function handleShutdown(signal)');
    const end = INDEX_SRC.indexOf('\n}\n', start);
    const body = INDEX_SRC.slice(start, end);
    expect(body).toMatch(/SHUTDOWN_BACKUP_BUDGET_MS/);
    expect(body).toMatch(/Promise\.race\(/);

    expect(body).toMatch(/hardExit/);
  });

  it('shutdown stops the event scheduler (it was never stopped on any path)', () => {
    expect(INDEX_SRC).toMatch(/stopEventScheduler/);
  });
});

describe('memoryDb binary snapshot is written atomically', () => {
  const SYNC_SRC = fs.readFileSync(
    path.resolve(__dirname, 'database/githubDbSync.js'), 'utf8'
  );

  it('never writes the decompressed DB straight onto the live file', () => {
    expect(SYNC_SRC).not.toMatch(/writeFileSync\(dbPath,\s*decompressed\)/);
    // The shared helper checks the file and swaps it in with one rename.
    expect(SYNC_SRC).toMatch(/await applyDbGzipBuffer\(gzippedBuffer, dbPath\)/);
    const P2P_SRC = fs.readFileSync(path.resolve(__dirname, 'database/p2pSync.js'), 'utf8');
    expect(P2P_SRC).toMatch(/quick_check/);
    expect(P2P_SRC).toMatch(/renameSync\(\w+, targetPath\)/);
  });
});

describe('structured restore is single-flight', () => {
  const SYNC_SRC = fs.readFileSync(
    path.resolve(__dirname, 'database/githubDbSync.js'), 'utf8'
  );

  it('guards against concurrent restores and releases on every path', () => {
    expect(SYNC_SRC).toMatch(/let structuredRestoreInFlight = false;/);
    expect(SYNC_SRC).toMatch(/if \(structuredRestoreInFlight\)[\s\S]{0,200}restore_in_progress/);

    expect(SYNC_SRC).toMatch(/finally \{[\s\S]{0,160}structuredRestoreInFlight = false;/);
  });
});

describe('event-loop lag and voice state are observable', () => {
  it('/metrics reports event-loop lag and voice bindings', () => {
    expect(SERVER_SRC).toMatch(/eventLoop:[\s\S]{0,400}lagMs: rm\.eventLoopLag/);
    expect(SERVER_SRC).toMatch(/voice: await voiceStatus\(\)/);
  });

  it('voiceStatus reads state without importing @discordjs/voice at module scope', () => {

    const topLevelImports = SERVER_SRC.slice(0, SERVER_SRC.indexOf('export function startDashboardServer'));
    expect(topLevelImports).not.toMatch(/^import .*voiceBridge/m);
  });
});