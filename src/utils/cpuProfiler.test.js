import { describe, it, expect, afterEach } from 'vitest';
import {
  summarizeCpuProfile,
  diffProcessCpu,
  captureCpuDiagnostics,
  startCpuDiagnostics,
  stopCpuDiagnostics,
} from './cpuProfiler.js';

afterEach(() => {
  stopCpuDiagnostics();
  delete process.env.CPU_PROFILE_LOG;
});

describe('summarizeCpuProfile', () => {
  it('ranks functions by self time and separates idle', () => {
    const profile = {
      nodes: [
        { id: 1, callFrame: { functionName: '(root)', url: '' } },
        { id: 2, callFrame: { functionName: 'streamTableToJson', url: 'file:///app/src/database/githubDbSync.js', lineNumber: 161 } },
        { id: 3, callFrame: { functionName: '(idle)', url: '' } },
      ],
      samples: [2, 2, 3, 2],
      timeDeltas: [1000, 1000, 5000, 1000],
    };
    const s = summarizeCpuProfile(profile, 5);
    expect(s.sampledMs).toBe(8);
    expect(s.busyMs).toBe(3);
    expect(s.top[0]).toEqual({ fn: '(idle)', ms: 5, pct: 62.5 });
    expect(s.top[1].fn).toBe('streamTableToJson src/database/githubDbSync.js:162');
  });

  it('handles an empty profile', () => {
    expect(summarizeCpuProfile({}, 5)).toEqual({ sampledMs: 0, busyMs: 0, top: [] });
  });
});

describe('diffProcessCpu', () => {
  it('reports CPU seconds per process over the window', () => {
    const before = new Map([['10', { pid: '10', comm: 'node', ticks: 100 }]]);
    const after = new Map([
      ['10', { pid: '10', comm: 'node', ticks: 250 }],
      ['22', { pid: '22', comm: 'git', ticks: 50 }],
    ]);
    const d = diffProcessCpu(before, after, 20000);
    expect(d.totalCpuSec).toBe(2);
    expect(d.avgCpu).toBe(0.1);
    expect(d.top[0]).toMatchObject({ pid: 10, comm: 'node', cpuSec: 1.5, newProcess: false });
    expect(d.top[1]).toMatchObject({ pid: 22, comm: 'git', cpuSec: 0.5, newProcess: true });
  });

  it('returns null without /proc data', () => {
    expect(diffProcessCpu(null, null, 1000)).toBeNull();
  });
});

describe('captureCpuDiagnostics', () => {
  it('captures a short real profile', async () => {
    const d = await captureCpuDiagnostics({ durationMs: 300, top: 5 });
    expect(d.windowMs).toBeGreaterThanOrEqual(250);
    expect(Array.isArray(d.js.top)).toBe(true);
    expect(d.js.top.length).toBeLessThanOrEqual(5);
  });
});

describe('startCpuDiagnostics', () => {
  it('stays off outside Render unless asked', () => {
    const prev = process.env.RENDER;
    delete process.env.RENDER;
    try {
      expect(startCpuDiagnostics()).toBe(false);
      process.env.CPU_PROFILE_LOG = '1';
      expect(startCpuDiagnostics({ firstDelayMs: 60_000 })).toBe(true);
    } finally {
      if (prev !== undefined) process.env.RENDER = prev;
    }
  });

  it('can be turned off on Render', () => {
    const prev = process.env.RENDER;
    process.env.RENDER = 'true';
    process.env.CPU_PROFILE_LOG = '0';
    try {
      expect(startCpuDiagnostics()).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.RENDER; else process.env.RENDER = prev;
    }
  });
});
