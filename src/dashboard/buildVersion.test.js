import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MEM_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-build-')), 'memory.db');
process.env.RENDER_GIT_COMMIT = 'abcdef0123456789abcdef0123456789abcdef01';

describe('files of a deployment', () => {
  it('carry the commit, so a restart does not download them again', async () => {
    const { startTestDashboard } = await import('../test/helpers/dashboardServer.js');
    const { baseUrl } = await startTestDashboard({ jwtSecret: 'build-test-secret-0123456789abcdef0123456789' });
    const commit = 'abcdef012345';
    expect(await (await fetch(baseUrl)).text()).toContain(`/app.js?v=${commit}`);
    const file = await fetch(`${baseUrl}/app.js?v=${commit}`);
    expect(file.headers.get('cache-control')).toContain('immutable');
    expect(await file.text()).toContain(`./core.js?v=${commit}`);
    expect((await fetch(`${baseUrl}/app.js?v=older`)).headers.get('cache-control')).toBe('no-cache, must-revalidate');
    expect((await fetch(`${baseUrl}/api/system/version`).then((r) => r.json())).version).toBe(commit);
  }, 40000);
});
