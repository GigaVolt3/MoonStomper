/**
 * Global test setup.
 *
 * Runs before ANY test module is imported, which matters for two reasons:
 *
 * 1. githubDbSync resolves its local git-clone store at module-evaluation
 *    time. Tests must set GITHUB_DB_LOCAL_DIR before that module loads, or
 *    they operate on the live `src/database/.github_db_store` — deleting the
 *    production clone, wiping the incremental-sync watermark (forcing a full
 *    restore on next boot) and overwriting real table files with fixtures.
 *
 * 2. Every test worker gets its own store directory, so parallel test files
 *    cannot collide through shared filesystem state.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';



const tmpStore = fs.mkdtempSync(path.join(os.tmpdir(), 'ghdb-store-'));
process.env.GITHUB_DB_LOCAL_DIR = tmpStore;


process.env.GITHUB_DB_TOKEN = process.env.GITHUB_DB_TOKEN || 'ghp_test_token_not_real';
process.env.GITHUB_DB_REPO = process.env.GITHUB_DB_REPO || 'test-owner/test-repo';
process.env.NODE_ENV = 'test';


delete process.env.DISCORD_TOKEN;



const cleanup = () => {
  try {
    fs.rmSync(tmpStore, { recursive: true, force: true });
  } catch {}
};
process.on('exit', cleanup);