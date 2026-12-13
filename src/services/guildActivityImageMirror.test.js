import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The GitHub copy is the only one that survives a Render deploy, so a failed
// upload (GitHub rate-limit pause) must be kept and retried, not dropped.
const commitGithubBinary = vi.fn();
vi.mock('../database/githubDbSync.js', () => ({
  isGithubDbConfigured: () => true,
  commitGithubBinary: (...args) => commitGithubBinary(...args),
  fetchGithubBinary: async () => null,
}));
vi.mock('../utils/githubRateGuard.js', () => ({
  getGithubRateState: () => ({ pausedUntil: null }),
}));

const { saveGuildActivityImage, flushPendingImageMirrors, pendingImageMirrorCount } = await import('./guildActivityImageStore.js');

describe('guild activity image GitHub copy retry', () => {
  let tmp;
  const saved = {};
  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ga-mirror-'));
    process.env.GUILD_ACTIVITY_IMAGE_DIR = tmp;
    for (const k of ['VITEST', 'NODE_ENV', 'MOONSTOMPER_DISABLE_AUTO_SYNC']) { saved[k] = process.env[k]; delete process.env[k]; }
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    delete process.env.GUILD_ACTIVITY_IMAGE_DIR;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('keeps a failed upload and saves it on the next retry', async () => {
    commitGithubBinary.mockRejectedValueOnce(new Error('GitHub binary commit failed (503): github_rate_paused'));
    const ref = await saveGuildActivityImage(Buffer.from('img-bytes'), 'guild-9', 'deadbeef');
    expect(ref).toBe('local:guilds/guild-9/deadbeef.png');
    await vi.waitFor(() => expect(pendingImageMirrorCount()).toBe(1));

    commitGithubBinary.mockResolvedValueOnce({ success: true });
    expect(await flushPendingImageMirrors()).toBe(0);
    expect(commitGithubBinary).toHaveBeenLastCalledWith('guild-activity-images/guild-9/deadbeef.png', expect.any(Buffer), expect.any(String));
  });
});
