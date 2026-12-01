import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');





describe('JWT_SECRET strength gate', () => {
  it('exits before serving when the secret is shorter than 32 characters', () => {
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', "await import('./src/dashboard/server.js')"],
      {
        cwd: repoRoot,
        env: { ...process.env, JWT_SECRET: 'too-short' },
        encoding: 'utf8',
        timeout: 60000,
      }
    );

    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('at least 32 characters');
  });
});
