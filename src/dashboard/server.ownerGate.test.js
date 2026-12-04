import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('BOT_OWNER_ID boot gate', () => {
  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['whitespace-only', '   ']
  ])('refuses to boot when BOT_OWNER_ID is %s', (_label, value) => {
    const env = {
      ...process.env,
      JWT_SECRET: 'owner-gate-test-secret-0123456789abcdef',
      NODE_ENV: 'test'
    };
    delete env.BOT_OWNER_ID;
    delete env.DEV_MODE;
    if (value !== undefined) env.BOT_OWNER_ID = value;

    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', "await import('./src/dashboard/server.js')"],
      {
        cwd: repoRoot,
        env,
        encoding: 'utf8',
        timeout: 60000
      }
    );

    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('BOT_OWNER_ID is empty');
  });
});
