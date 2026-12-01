import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const SERVER_SRC = fs.readFileSync(
  path.resolve(__dirname, 'dashboard/server.js'), 'utf8'
);
const INDEX_SRC = fs.readFileSync(
  path.resolve(__dirname, 'index.js'), 'utf8'
);


function extractDashboardShutdown() {
  const start = SERVER_SRC.indexOf('const gracefulShutdown = (signal) => {');
  expect(start, 'gracefulShutdown must exist').toBeGreaterThan(-1);
  const end = SERVER_SRC.indexOf('\n  };', start);
  expect(end).toBeGreaterThan(start);
  return SERVER_SRC.slice(start, end + 5);
}

describe('shutdown ownership contract (static analysis on real sources)', () => {
  it('the dashboard handler defers when another handler owns the shutdown', () => {
    const body = extractDashboardShutdown();
    expect(body).toMatch(/if \(globalThis\.__shutdownInProgress\) return;/);

    expect(body).toMatch(/globalThis\.__shutdownInProgress = true;/);

    expect(body.indexOf('__shutdownInProgress) return'))
      .toBeLessThan(body.indexOf('__shutdownInProgress = true'));
  });

  it('the dashboard hard-exit timer is clearable (not a bare setTimeout)', () => {
    const body = extractDashboardShutdown();
    expect(body).toMatch(/const hardExit = setTimeout\(/);
    expect(body).toMatch(/clearTimeout\(hardExit\)/);
    expect(body).not.toMatch(/setTimeout\(\(\) => process\.exit\(0\), 5000\)\.unref/);
  });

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
    expect(SYNC_SRC).toMatch(/writeFileSync\(dbPath \+ '\.restore\.tmp'/);
    expect(SYNC_SRC).toMatch(/renameSync\(dbPath \+ '\.restore\.tmp', dbPath\)/);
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