import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const commitGithubBinary = vi.fn();
vi.mock('../database/githubDbSync.js', () => ({
  isGithubDbConfigured: () => true,
  commitGithubBinary: (...args) => commitGithubBinary(...args),
  fetchGithubBinary: async () => null,
}));
vi.mock('../utils/githubRateGuard.js', () => ({
  getGithubRateState: () => ({ pausedUntil: null }),
}));

const {
  saveGuildActivityImage, flushPendingImageMirrors, pendingImageMirrorCount,
} = await import('./guildActivityImageStore.js');

describe('pending image mirror queue persistence', () => {
  let tmp;
  const saved = {};
  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ga-queue-'));
    process.env.GUILD_ACTIVITY_IMAGE_DIR = tmp;
    for (const k of ['VITEST', 'NODE_ENV', 'MOONSTOMPER_DISABLE_AUTO_SYNC']) { saved[k] = process.env[k]; delete process.env[k]; }
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    delete process.env.GUILD_ACTIVITY_IMAGE_DIR;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('persists paths only, keeps more than 40 entries, and drains after GitHub recovers', async () => {
    commitGithubBinary.mockRejectedValue(new Error('GitHub binary commit failed (503): github_rate_paused'));
    for (let i = 0; i < 45; i += 1) {
      await saveGuildActivityImage(Buffer.from(`image-${i}`), 'guild-overflow', `dead${String(i).padStart(4, '0')}`);
    }
    await vi.waitFor(() => expect(pendingImageMirrorCount()).toBe(45));
    const queueFile = path.join(tmp, '.pending-mirrors.json');
    const persisted = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
    expect(persisted).toHaveLength(45);
    expect(persisted.every((e) => !('buffer' in e))).toBe(true);
    expect(persisted.every((e) => e.relPath && e.guild === 'guild-overflow' && e.nextAttemptAt > 0)).toBe(true);

    commitGithubBinary.mockResolvedValue({ success: true });
    expect(await flushPendingImageMirrors()).toBe(0);
    expect(pendingImageMirrorCount()).toBe(0);
    expect(JSON.parse(fs.readFileSync(queueFile, 'utf8'))).toEqual([]);
  });

  it('timer flush skips entries still in back-off; shutdown flush tries all', async () => {
    const queueFile = path.join(tmp, '.pending-mirrors.json');
    const dir = path.join(tmp, 'guilds', 'guild-due');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'due0001.png'), 'due-bytes');
    fs.writeFileSync(path.join(dir, 'wait0002.png'), 'wait-bytes');
    const now = Date.now();
    fs.writeFileSync(queueFile, JSON.stringify([
      { key: 'guild-activity-images/guild-due/wait0002.png', guild: 'guild-due', file: 'wait0002.png', relPath: 'guilds/guild-due/wait0002.png', attempts: 1, nextAttemptAt: now + 3600000, lastError: null, failed: false },
      { key: 'guild-activity-images/guild-due/due0001.png', guild: 'guild-due', file: 'due0001.png', relPath: 'guilds/guild-due/due0001.png', attempts: 1, nextAttemptAt: now - 1000, lastError: null, failed: false },
    ]));
    commitGithubBinary.mockClear();
    commitGithubBinary.mockResolvedValue({ success: true });
    vi.resetModules();
    const fresh = await import('./guildActivityImageStore.js');
    expect(fresh.pendingImageMirrorCount()).toBe(2);
    expect(await fresh.flushPendingImageMirrors({ force: false })).toBe(1);
    expect(commitGithubBinary).toHaveBeenCalledTimes(1);
    expect(commitGithubBinary.mock.calls[0][0]).toContain('due0001.png');
    expect(fresh.pendingImageMirrorCount()).toBe(1);
    expect(await fresh.flushPendingImageMirrors()).toBe(0);
    expect(commitGithubBinary.mock.calls[1][0]).toContain('wait0002.png');
  });

  it('resumes persisted entries after a restart when an image is read', async () => {
    const queueFile = path.join(tmp, '.pending-mirrors.json');
    const dir = path.join(tmp, 'guilds', 'guild-resume');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'resume0001.png'), 'resume-bytes');
    const now = Date.now();
    fs.writeFileSync(queueFile, JSON.stringify([
      { key: 'guild-activity-images/guild-resume/resume0001.png', guild: 'guild-resume', file: 'resume0001.png', relPath: 'guilds/guild-resume/resume0001.png', attempts: 1, nextAttemptAt: now - 1000, lastError: null, failed: false },
    ]));
    commitGithubBinary.mockClear();
    commitGithubBinary.mockResolvedValue({ success: true });
    vi.resetModules();
    const fresh = await import('./guildActivityImageStore.js');
    const buf = await fresh.readGuildActivityImage('local:guilds/guild-resume/resume0001.png');
    expect(buf.toString()).toBe('resume-bytes');
    await vi.waitFor(() => expect(commitGithubBinary).toHaveBeenCalledWith(
      'guild-activity-images/guild-resume/resume0001.png', expect.any(Buffer), expect.any(String),
    ));
    await vi.waitFor(() => expect(fresh.pendingImageMirrorCount()).toBe(0));
  });
});
