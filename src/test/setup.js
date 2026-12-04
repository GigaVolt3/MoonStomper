import fs from 'fs';
import os from 'os';
import path from 'path';



const tmpStore = fs.mkdtempSync(path.join(os.tmpdir(), 'ghdb-store-'));
process.env.GITHUB_DB_LOCAL_DIR = tmpStore;

process.env.MEM_DB_PATH = path.join(tmpStore, 'memory.db');


process.env.GITHUB_DB_TOKEN = process.env.GITHUB_DB_TOKEN || 'ghp_test_token_not_real';
process.env.GITHUB_DB_REPO = process.env.GITHUB_DB_REPO || 'test-owner/test-repo';
process.env.BOT_OWNER_ID = process.env.BOT_OWNER_ID || 'owner-1';
process.env.NODE_ENV = 'test';


delete process.env.DISCORD_TOKEN;



const cleanup = () => {
  try {
    fs.rmSync(tmpStore, { recursive: true, force: true });
  } catch {}
};
process.on('exit', cleanup);