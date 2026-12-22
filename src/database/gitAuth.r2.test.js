import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-gitauth-'));
process.env.GITHUB_DB_LOCAL_DIR = path.join(tmpDir, 'store');
process.env.GITHUB_DB_REPO = 'owner/repo';
process.env.GITHUB_DB_TOKEN = 'ghp_secret_token_do_not_leak';
process.env.GITHUB_DB_BRANCH = 'main';
process.env.MOONSTOMPER_BETA_CHAT_DB = path.join(tmpDir, 'beta.db');

const capture = vi.hoisted(() => ({
  configs: [],
  cloneUrls: [],
  remoteArgs: [],
  addRemoteArgs: [],
}));

const gitMock = vi.hoisted(() => ({
  clone: async (url) => { capture.cloneUrls.push(url); return {}; },
  fetch: async () => ({}),
  reset: async () => ({}),
  add: async () => {},
  status: async () => ({ files: [{ path: 'tables/t.json' }], staged: ['tables/t.json'] }),
  commit: async () => {},
  push: async () => {},
  revparse: async () => 'sha-1',
  remote: async (args) => { capture.remoteArgs.push(args); return {}; },
  addRemote: async (...args) => { capture.addRemoteArgs.push(args); return {}; },
  checkoutLocalBranch: async () => ({}),
  addConfig: async () => ({}),
  init: async () => ({}),
}));
vi.mock('simple-git', () => ({
  simpleGit: (...args) => {
    const first = args[0];
    const options = (first && typeof first === 'object') ? first : (args[1] || {});
    if (options.config) capture.configs.push(options.config);
    return gitMock;
  },
  default: (...args) => {
    const first = args[0];
    const options = (first && typeof first === 'object') ? first : (args[1] || {});
    if (options.config) capture.configs.push(options.config);
    return gitMock;
  },
}));

const gh = await import('./githubDbSync.js');

describe('SYNC-26 git token is passed per-command, never stored in remote URL', () => {
  beforeEach(() => {
    capture.configs.length = 0;
    capture.cloneUrls.length = 0;
    capture.remoteArgs.length = 0;
    capture.addRemoteArgs.length = 0;
    fs.mkdirSync(gh.LOCAL_STORE_DIR, { recursive: true });
    process.env.GITHUB_DB_LOCAL_DIR = path.join(tmpDir, `store-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    process.env.GITHUB_DB_LOCAL_DIR = path.join(tmpDir, 'store');
  });

  afterEach(() => {
    try { fs.rmSync(path.join(gh.LOCAL_STORE_DIR, '.git'), { recursive: true, force: true }); } catch {}
  });

  it('uses a plain https remote URL and an extraHeader config option', async () => {
    try { fs.rmSync(path.join(gh.LOCAL_STORE_DIR, '.git'), { recursive: true, force: true }); } catch {}
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t (id TEXT PRIMARY KEY)');
    db.prepare('INSERT INTO t VALUES (?)').run('a');
    const res = await gh.pushTablesToGithub(['t'], db);
    db.close();
    expect(res.success).toBe(true);
    expect(capture.cloneUrls).toContain('https://github.com/owner/repo.git');
    expect(capture.cloneUrls.join(' ')).not.toContain('ghp_secret_token_do_not_leak');
    const allConfigValues = capture.configs.flat().join(' ');
    const expectedHeader = Buffer.from('x-access-token:ghp_secret_token_do_not_leak').toString('base64');
    expect(allConfigValues).toContain(`http.https://github.com/.extraheader=AUTHORIZATION: basic ${expectedHeader}`);
  });

  it('rewrites an existing credential-bearing remote URL to the plain URL', async () => {
    fs.mkdirSync(path.join(gh.LOCAL_STORE_DIR, '.git'), { recursive: true });
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t (id TEXT PRIMARY KEY)');
    db.prepare('INSERT INTO t VALUES (?)').run('a');
    await gh.pushTablesToGithub(['t'], db);
    db.close();
    const setUrls = capture.remoteArgs.filter(a => Array.isArray(a) && a[0] === 'set-url');
    expect(setUrls.length).toBeGreaterThan(0);
    expect(setUrls[0][2]).toBe('https://github.com/owner/repo.git');
    expect(JSON.stringify(setUrls)).not.toContain('ghp_secret_token_do_not_leak');
  });
});
