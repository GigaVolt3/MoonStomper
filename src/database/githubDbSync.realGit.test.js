import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The other sync tests replace git with a stand-in. A wrong `git reset` passed
// them for weeks while every real save failed. This one uses real git with a
// repository in a folder, and allows no request to GitHub's REST API.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-real-git-'));
const remote = path.join(dir, 'remote.git');
const otherServer = path.join(dir, 'other-server');
const cleanEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, ...args) => execFileSync('git', [
  '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'core.autocrlf=false', ...args,
], { cwd, encoding: 'utf8', env: cleanEnv, stdio: ['ignore', 'pipe', 'pipe'] });

process.env.MEM_DB_PATH = path.join(dir, 'memory.db');
process.env.GITHUB_DB_LOCAL_DIR = path.join(dir, 'store');
process.env.GITHUB_DB_REPO = 'test/backup';
process.env.GITHUB_DB_TOKEN = 'not-a-real-token';
process.env.GITHUB_DB_BRANCH = 'main';

// Everything is the real library and the real git. Only the address of the
// repository is a folder, so nothing leaves this computer.
vi.mock('simple-git', async (importOriginal) => {
  const real = await importOriginal();
  const toFolder = (value) => (value === 'https://github.com/test/backup.git' ? globalThis.__testRemote : value);
  const simpleGit = (...options) => {
    const client = real.simpleGit(...options);
    for (const name of ['clone', 'addRemote', 'remote']) {
      const original = client[name].bind(client);
      client[name] = (...args) => original(...args.map((arg) => (Array.isArray(arg) ? arg.map(toFolder) : toFolder(arg))));
    }
    return client;
  };
  return { ...real, simpleGit, default: simpleGit };
});
globalThis.__testRemote = remote;

const restCalls = [];
vi.stubGlobal('fetch', async (url) => {
  if (String(url).includes('api.github.com')) restCalls.push(String(url));
  return new Response('{}', { status: 500 });
});

const { db, initializeMemorySchemas, closeDb } = await import('./memoryDb.js');
const sync = await import('./githubDbSync.js');

const useCode = (account, code) => db.prepare(
  "INSERT OR REPLACE INTO code_usage (account_id, code, state, marked_at, source) VALUES (?, ?, 'used', 1, 'app')"
).run(account, code);
const localCodes = () => db.prepare('SELECT code FROM code_usage ORDER BY code').all().map((r) => r.code);
const savedCodes = () => JSON.parse(git(remote, 'show', 'main:tables/code_usage.json')).map((r) => r.code).sort();
const commits = () => Number(git(remote, 'rev-list', '--count', 'main').trim());

beforeAll(() => {
  initializeMemorySchemas();
  fs.mkdirSync(remote);
  git(remote, 'init', '--bare', '--initial-branch=main', '.');
  git(dir, 'clone', '-q', remote, otherServer);
  fs.mkdirSync(path.join(otherServer, 'tables'));
  fs.writeFileSync(path.join(otherServer, 'tables', 'code_usage.json'), '[]\n');
  git(otherServer, 'add', '.');
  git(otherServer, 'commit', '-q', '-m', 'start');
  git(otherServer, 'push', '-q', 'origin', 'HEAD:main');
});

beforeEach(() => { restCalls.length = 0; });

afterAll(async () => {
  vi.unstubAllGlobals();
  delete globalThis.__testRemote;
  try { await closeDb(); } catch {}
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
});

describe('saving and loading with real git', () => {
  it('saves again and again without the REST API', async () => {
    for (const code of ['FIRST', 'SECOND', 'THIRD']) {
      useCode('me', code);
      const before = commits();
      const result = await sync.pushTablesToGithub(['code_usage']);
      expect(result).toMatchObject({ success: true, committed: true });
      expect(commits()).toBe(before + 1);
    }
    expect(savedCodes()).toEqual(['FIRST', 'SECOND', 'THIRD']);
    expect(restCalls).toEqual([]);
  });

  it('saves when an interrupted save left changed files behind', async () => {
    fs.writeFileSync(path.join(process.env.GITHUB_DB_LOCAL_DIR, 'tables', 'code_usage.json'), 'half a fi');
    useCode('me', 'FOURTH');
    expect(await sync.pushTablesToGithub(['code_usage'])).toMatchObject({ success: true, committed: true });
    expect(savedCodes()).toContain('FOURTH');
    expect(restCalls).toEqual([]);
  });

  it('loads what the old server saved while this one was starting', async () => {
    sync.setPersistedLastCommitSha(git(remote, 'rev-parse', 'main').trim());
    git(otherServer, 'pull', '-q', 'origin', 'main');
    const file = path.join(otherServer, 'tables', 'code_usage.json');
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify([...rows, { ...rows[0], code: 'LAST_MINUTE' }]));
    git(otherServer, 'commit', '-q', '-am', 'final save');
    git(otherServer, 'push', '-q', 'origin', 'HEAD:main');

    // Meanwhile someone already uses this server.
    useCode('me', 'NEW_HERE');
    sync.markTableDirty('code_usage');

    expect(await sync.pullFromGithub()).toMatchObject({ success: true });
    expect(localCodes()).toEqual(['FIRST', 'FOURTH', 'LAST_MINUTE', 'NEW_HERE', 'SECOND', 'THIRD']);
    expect(savedCodes()).toEqual(['FIRST', 'FOURTH', 'LAST_MINUTE', 'NEW_HERE', 'SECOND', 'THIRD']);
    expect(restCalls).toEqual([]);
  });

  it('keeps both sides when the old server writes its final save over a newer one', async () => {
    git(otherServer, 'pull', '-q', 'origin', 'main');
    useCode('me', 'SAVED_HERE');
    sync.setPersistedLastCommitSha(git(remote, 'rev-parse', 'main').trim());
    expect(await sync.pushTablesToGithub(['code_usage'])).toMatchObject({ success: true });
    // The old server does not know SAVED_HERE and replaces the file.
    git(otherServer, 'pull', '-q', 'origin', 'main');
    const file = path.join(otherServer, 'tables', 'code_usage.json');
    const rows = JSON.parse(fs.readFileSync(file, 'utf8')).filter((r) => r.code !== 'SAVED_HERE');
    fs.writeFileSync(file, JSON.stringify([...rows, { ...rows[0], code: 'OLD_SERVER' }]));
    git(otherServer, 'commit', '-q', '-am', 'late final save');
    git(otherServer, 'push', '-q', 'origin', 'HEAD:main');

    expect(await sync.pullFromGithub({ addOnly: true })).toMatchObject({ success: true });
    expect(localCodes()).toEqual(expect.arrayContaining(['SAVED_HERE', 'OLD_SERVER']));
    expect(savedCodes()).toEqual(expect.arrayContaining(['SAVED_HERE', 'OLD_SERVER']));
    expect(restCalls).toEqual([]);
  });

  it('removes old notifications from the backup too, although that is more than half', async () => {
    const add = db.prepare(`INSERT INTO user_notifications (id, user_id, category, title, message, data_json, is_read, created_at)
      VALUES (?, 'me', 'message', 't', 'm', '{}', 0, ?)`);
    db.transaction(() => { for (let i = 0; i < 90; i++) add.run(`n${i}`, i); })();
    expect(await sync.saveAllGithubTables()).toMatchObject({ success: true });
    const saved = () => git(remote, 'grep', '-c', '"user_id":"me"', 'main', '--', 'tables/user_notifications*')
      .trim().split('\n').reduce((sum, line) => sum + Number(line.split(':').pop()), 0);
    expect(saved()).toBe(90);
    process.env.GHDB_MAX_NOTIFICATION_ROWS = '20';
    try {
      expect(await sync.saveAllGithubTables()).toMatchObject({ success: true });
    } finally {
      delete process.env.GHDB_MAX_NOTIFICATION_ROWS;
    }
    expect(saved()).toBe(20);
  });

  it('a development server loads, but never saves', async () => {
    const before = git(remote, 'rev-parse', 'main');
    process.env.GITHUB_DB_READ_ONLY = 'true';
    try {
      useCode('me', 'ONLY_ON_THIS_PC');
      sync.markTableDirty('code_usage');
      const refused = { success: false, reason: 'read_only' };
      expect(await sync.flushDirtyTables()).toMatchObject(refused);
      expect(await sync.pushTablesToGithub(['code_usage'])).toMatchObject(refused);
      expect(await sync.saveAllGithubTables()).toMatchObject(refused);
      expect(await sync.syncTableToGithub('code_usage')).toMatchObject(refused);
      expect((await import('./appChatGithubSync.js').then((m) => m.syncAppChatBackupNow({ force: true })))).toMatchObject(refused);
      expect((await sync.pullFromGithub()).success).toBe(true);
    } finally {
      delete process.env.GITHUB_DB_READ_ONLY;
    }
    expect(git(remote, 'rev-parse', 'main')).toBe(before);
  });

  it('writes a full save', async () => {
    useCode('me', 'FULL_SAVE');
    expect(await sync.saveAllGithubTables()).toMatchObject({ success: true });
    expect(savedCodes()).toContain('FULL_SAVE');
    expect(git(remote, 'ls-tree', '--name-only', 'main')).toContain('schema.sql');
    expect(restCalls).toEqual([]);
  });
});
