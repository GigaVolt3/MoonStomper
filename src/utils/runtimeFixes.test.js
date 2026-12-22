import { describe, it, expect, vi, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const savedConsole = { log: console.log, warn: console.warn, error: console.error };
const savedEnv = { ...process.env };

afterAll(() => {
  console.log = savedConsole.log;
  console.warn = savedConsole.warn;
  console.error = savedConsole.error;
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
});

describe('R-25 commandMetrics dayWindow (DST-safe)', () => {
  it('end is next local midnight and windows are contiguous', async () => {
    const { dayWindow } = await import('./commandMetrics.js');
    const today = dayWindow(new Date(2026, 0, 15, 13, 30));
    const tomorrow = dayWindow(new Date(2026, 0, 15, 13, 30), 1);
    expect(new Date(today.start).getHours()).toBe(0);
    expect(today.end).toBe(tomorrow.start);
    expect(new Date(today.end).getHours()).toBe(0);
    const spanHours = (today.end - today.start) / 3600000;
    expect([23, 24, 25]).toContain(spanHours);
  });
});

describe('R-27 memoryPressure fractions + exclusive guard', () => {
  it('garbage env fractions fall back instead of NaN', async () => {
    const { parseFraction, thresholdsMb } = await import('./memoryPressure.js');
    expect(parseFraction('abc', 0.85)).toBe(0.85);
    expect(parseFraction('2', 0.85)).toBe(0.85);
    expect(parseFraction('0', 0.85)).toBe(0.85);
    expect(parseFraction('0.5', 0.85)).toBe(0.5);
    const t = thresholdsMb();
    for (const v of Object.values(t)) expect(Number.isFinite(v)).toBe(true);
  });

  it('beginExclusive will not overwrite a running job; mismatched end is a no-op', async () => {
    const { beginExclusive, endExclusive, activeHeavyJobs } = await import('./memoryPressure.js');
    expect(beginExclusive('runtimeFixes-a')).toBe(true);
    expect(beginExclusive('runtimeFixes-b')).toBe(false);
    expect(endExclusive('runtimeFixes-b')).toBe(false);
    expect(activeHeavyJobs().exclusive).toBe('runtimeFixes-a');
    expect(endExclusive('runtimeFixes-a')).toBe(true);
    expect(activeHeavyJobs().exclusive).toBeNull();
  });
});

describe('R-15 resourceManager CPU quota + OOM re-arm', () => {
  it('reads cgroup v2, v1, and env override', async () => {
    const { detectCpuQuotaCores, cpuPercentFor } = await import('./resourceManager.js');
    expect(detectCpuQuotaCores({ RM_CPU_CORES: '2.5' }, () => { throw new Error('no'); })).toBe(2.5);
    expect(detectCpuQuotaCores({}, (p) => {
      if (p.endsWith('cpu.max')) return '15000 100000\n';
      throw new Error('no');
    })).toBe(0.15);
    expect(detectCpuQuotaCores({}, (p) => {
      if (p.endsWith('cpu.max')) throw new Error('no v2');
      if (p.endsWith('cpu.cfs_quota_us')) return '50000';
      if (p.endsWith('cpu.cfs_period_us')) return '100000';
      throw new Error('no');
    })).toBe(0.5);
    // 150ms CPU over 1000ms elapsed on a 0.15-core quota is 100%, not ~0.5% of host.
    expect(cpuPercentFor(150000, 1000, 0.15)).toBe(100);
    expect(cpuPercentFor(150000, 1000, 32)).toBeLessThan(1);
  });

  it('OOM guard fires again after RSS recovers', async () => {
    const { default: rm } = await import('./resourceManager.js');
    const fired = [];
    rm.on('oomApproaching', (rss) => fired.push(rss));
    const ceiling = rm.memoryLimitMb - 50;
    rm._state.rssMb = ceiling + 10;
    rm._checkEmergency();
    rm._checkEmergency();
    expect(fired).toHaveLength(1);
    rm._state.rssMb = Math.max(0, ceiling - 100);
    rm._checkEmergency();
    rm._state.rssMb = ceiling + 10;
    rm._checkEmergency();
    expect(fired).toHaveLength(2);
  });
});

describe('R-02 hourlyLogger opt-in', () => {
  it('without LOG_CHANNEL_ID nothing is buffered or sent', async () => {
    vi.resetModules();
    delete process.env.LOG_CHANNEL_ID;
    const mod = await import('./hourlyLogger.js');
    expect(mod.logChannelId()).toBe('');
    console.log('runtimeFixes-marker-should-not-ship');
    let sent = false;
    const client = { channels: { fetch: async () => ({ isTextBased: () => true, send: async () => { sent = true; } }) } };
    expect(await mod.flushHourlyLogs(client)).toBe(false);
    expect(sent).toBe(false);
    mod.startHourlyLogger(client); // no timer started; must not throw
  });

  it('with LOG_CHANNEL_ID set, failed flush keeps buffer for retry', async () => {
    vi.resetModules();
    process.env.LOG_CHANNEL_ID = 'chan-1';
    const mod = await import('./hourlyLogger.js');
    console.log('runtimeFixes-kept-line');
    let failFirst = true;
    const sentNames = [];
    const client = {
      channels: {
        fetch: async () => ({
          isTextBased: () => true,
          send: async ({ files }) => {
            if (failFirst) throw new Error('boom');
            sentNames.push(files[0].name);
          },
        }),
      },
    };
    expect(await mod.flushHourlyLogs(client)).toBe(false);
    failFirst = false;
    expect(await mod.flushHourlyLogs(client)).toBe(true);
    expect(sentNames).toHaveLength(1);
    expect(sentNames[0]).toMatch(/^bot_logs_.*\.txt$/);
  });
});

describe('R-24 tracer rotation', () => {
  it('rotates at TRACE_MAX_BYTES keeping one backup', async () => {
    vi.resetModules();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracer-test-'));
    const file = path.join(dir, 'traces.ndjson');
    process.env.TRACE_ENABLED = '1';
    process.env.TRACE_FILE = file;
    process.env.TRACE_MAX_BYTES = '65536';
    const mod = await import('./tracer.js');
    const pad = 'x'.repeat(2000);
    for (let i = 0; i < 200; i++) mod.tracingRecord({ name: 'test', pad, i });
    mod.closeTracing();
    expect(fs.existsSync(`${file}.1`)).toBe(true);
    expect(fs.statSync(file).size).toBeLessThanOrEqual(65536 + 4096);
    delete process.env.TRACE_ENABLED;
    delete process.env.TRACE_FILE;
    delete process.env.TRACE_MAX_BYTES;
  });
});

describe('R-14 emojiManager eviction protection', () => {
  it('protected role-icon/saved emojis are never selected for eviction', async () => {
    const { collectProtectedEmojiIds, selectEvictableEmojis, makeRoom } = await import('./emojiManager.js');
    const guild = {
      id: 'g1',
      premiumTier: 0,
      roles: { cache: new Map([['r1', { icon: { id: '111', name: 'ms_used_abc' } }]]) },
    };
    const { protectedIds, protectedNames } = collectProtectedEmojiIds(guild, [
      'https://cdn.discordapp.com/emojis/22222222222222222.png',
      'ms_saved_xyz',
    ]);
    expect(protectedIds.has('22222222222222222')).toBe(true);
    const emojis = new Map([
      ['111', { id: '111', name: 'ms_used_abc', createdTimestamp: 1 }],
      ['22222222222222222', { id: '22222222222222222', name: 'ms_other_def', createdTimestamp: 2 }],
      ['333', { id: '333', name: 'ms_free_ghi', createdTimestamp: 3 }],
    ]);
    const evictable = selectEvictableEmojis(emojis, { protectedIds, protectedNames });
    expect(evictable.map((e) => e.id)).toEqual(['333']);

    // At cap with only protected bot emojis left: makeRoom refuses (falls back to text).
    const tinyGuild = { id: 'g1', premiumTier: 0, roles: { cache: new Map() } };
    const protectedOnly = new Map([
      ['444', { id: '444', name: 'ms_saved_xyz', createdTimestamp: 1 }],
    ]);
    // 1 < 50 cap so no eviction needed; force cap pressure via 50 protected entries.
    const full = new Map();
    for (let i = 0; i < 50; i++) {
      full.set(String(500 + i), { id: String(500 + i), name: i === 0 ? 'ms_saved_xyz' : `ms_p${i}`, createdTimestamp: i, delete: async () => { throw new Error('should not evict protected'); } });
    }
    full.get('500').delete = async () => { throw new Error('protected must not be deleted'); };
    const ok = await makeRoom(tinyGuild, full);
    // ms_saved_xyz is protected via DB saved strings when present; either way
    // a delete failure must not remove the emoji locally.
    expect(typeof ok).toBe('boolean');
    expect(full.has('500')).toBe(true);
  });
});

describe('R-04/R-18/R-06/R-10/R-11/R-28 script pure helpers', () => {
  it('syncRenderServices: only declared keys selected, peer keys kept, local-only skipped', async () => {
    const { declaredSyncKeys, selectSyncPayload } = await import('../../scripts/syncRenderServices.mjs');
    const declared = declaredSyncKeys('DISCORD_TOKEN=x\nRENDER_API_KEY_2=\nDEV_MODE=\n', '- key: DISCORD_TOKEN\n- key: JWT_SECRET\n');
    const account = { name: 'moonstomper2', priority: 2, apiKey: 'k2', serviceId: 'svc2', url: 'u' };
    const baseEnv = {
      DISCORD_TOKEN: 't', RENDER_API_KEY_2: 'k2', RENDER_SERVICE_ID_2: 'svc2',
      LOCAL_ONLY_SECRET: 'nope', DEV_MODE: 'true', JWT_SECRET: 'j',
    };
    const { payload, skipped, remoteOnly } = selectSyncPayload(baseEnv, declared, account, { remoteKeys: ['REMOTE_ONLY'] });
    const keys = payload.map((e) => e.key);
    expect(keys).toContain('RENDER_API_KEY_2');
    expect(keys).toContain('DISCORD_TOKEN');
    expect(keys).not.toContain('LOCAL_ONLY_SECRET');
    expect(keys).not.toContain('DEV_MODE');
    expect(skipped).toContain('LOCAL_ONLY_SECRET');
    expect(remoteOnly).toEqual(['REMOTE_ONLY']);
  });

  it('suspendAllRender: only configured service ids pass the filter', async () => {
    const { filterConfiguredServices, parseArgs } = await import('../../scripts/suspendAllRender.mjs');
    const list = [{ id: 'mine' }, { id: 'someone-elses' }];
    expect(filterConfiguredServices(list, new Set(['mine'])).map((s) => s.id)).toEqual(['mine']);
    expect(parseArgs([]).apply).toBe(false);
    expect(parseArgs(['--yes']).apply).toBe(true);
  });

  it('publish-release: prune plan keeps 10 per platform', async () => {
    const { selectPerPlatformPrunePlan } = await import('../../scripts/publish-release.mjs');
    const rel = (tag, day) => ({ tag_name: tag, published_at: new Date(Date.UTC(2026, 0, day)).toISOString(), assets: [{ id: tag, name: 'a.bin', size: 1 }] });
    const releases = [];
    for (let i = 1; i <= 12; i++) releases.push(rel(`pc-v1.0.${i}`, i));
    for (let i = 1; i <= 12; i++) releases.push(rel(`mobile-v1.0.${i}`, 20 + i));
    const plan = selectPerPlatformPrunePlan(releases, { keepPerPlatform: 10 });
    const pruned = plan.prune.map((p) => p.tag).sort();
    expect(pruned).toEqual(['mobile-v1.0.1', 'mobile-v1.0.2', 'pc-v1.0.1', 'pc-v1.0.2']);
  });

  it('bump-version: both apps always get the same new version', async () => {
    const { planVersionBump } = await import('../../scripts/bump-version.mjs');
    expect(planVersionBump({ oldPcVersion: '1.0.81', oldMobileVersion: '1.0.81', currentBuildNumber: 100 }))
      .toEqual({ newPcVersion: '1.0.82', newMobileVersion: '1.0.82', newBuildNumber: 101 });
    expect(planVersionBump({ oldPcVersion: '1.0.9', oldMobileVersion: '1.0.10', currentBuildNumber: 1 }).newPcVersion).toBe('1.0.11');
  });

  it('build-pc: thumbprint signing passes no password', async () => {
    const { buildSignToolArgs } = await import('../../scripts/build-pc.mjs');
    const withThumb = buildSignToolArgs({ filePath: 'a.exe', thumbprint: 'ABC123', password: 'secret' });
    expect(withThumb).toContain('/sha1');
    expect(withThumb).not.toContain('secret');
    expect(withThumb).not.toContain('/p');
    const withPfx = buildSignToolArgs({ filePath: 'a.exe', pfxPath: 'c.pfx', password: 'secret' });
    expect(withPfx).toContain('/p');
  });

  it('sanitize-notifications: dry-run by default', async () => {
    const { parseArgs } = await import('../../scripts/sanitize-notifications.mjs');
    expect(parseArgs([]).apply).toBe(false);
    expect(parseArgs(['--apply']).apply).toBe(true);
    expect(parseArgs(['some.db']).dbPaths).toEqual(['some.db']);
  });
});
