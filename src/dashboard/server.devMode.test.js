import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// The strength gate lives at module top level, so it can only be exercised in
// a child process (same shape as server.jwtSecret.test.js).
describe('DEV_MODE production guard', () => {
  it('refuses to boot when DEV_MODE=true with NODE_ENV=production', () => {
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', "await import('./src/dashboard/server.js')"],
      {
        cwd: repoRoot,
        env: {
          ...process.env,
          JWT_SECRET: 'devmode-guard-test-secret-0123456789abcdef',
          DEV_MODE: 'true',
          NODE_ENV: 'production'
        },
        encoding: 'utf8',
        timeout: 60000
      }
    );

    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('DEV_MODE=true is not allowed');
  });
});
