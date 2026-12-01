import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { LOCAL_STORE_DIR } from './githubDbSync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REAL_STORE_DIR = path.resolve(__dirname, '.github_db_store');

describe('githubDbSync — store isolation', () => {
  it('resolves the store from GITHUB_DB_LOCAL_DIR, not the production path', () => {
    expect(process.env.GITHUB_DB_LOCAL_DIR).toBeTruthy();
    expect(LOCAL_STORE_DIR.startsWith(os.tmpdir())).toBe(true);
    expect(LOCAL_STORE_DIR).not.toBe(REAL_STORE_DIR);
  });

  it('never deletes the production store directory', () => {




    expect(LOCAL_STORE_DIR).not.toBe(REAL_STORE_DIR);
  });

  it('the isolated store is writable and disposable', () => {
    const probe = path.join(LOCAL_STORE_DIR, 'isolation-probe.tmp');
    fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
    fs.writeFileSync(probe, 'x');
    expect(fs.existsSync(probe)).toBe(true);
    fs.rmSync(probe, { force: true });
  });

  it('leaves the production store untouched when the suite runs', () => {


    if (!fs.existsSync(REAL_STORE_DIR)) return;



    const tablesDir = path.join(REAL_STORE_DIR, 'tables');
    if (!fs.existsSync(tablesDir)) return;
    const leaked = fs.readdirSync(tablesDir).filter((f) => /^t\d*\.json$/.test(f));
    expect(leaked).toEqual([]);
  });
});