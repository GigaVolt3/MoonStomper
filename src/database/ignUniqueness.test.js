import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const script = `
const { initializeMemorySchemas } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();
const { saveProfile, findIgnOwner, findUidOwner, ignKey } = await import('./src/database/db.js');
const fail = (n, m) => { console.error('FAIL ' + n + ': ' + m); process.exit(1); };
if (ignKey('Volt-Z') !== ignKey(' volt z ') || ignKey('ＶＯＬＴ＿Ｚ') !== ignKey('Volt-Z')) fail(1, 'key normalisation');
if (ignKey('Mei零') === ignKey('Mei')) fail(2, 'CJK must stay significant');
saveProfile('u1', { game_username: 'Volt-Z', game_uid: '0019608928' }, 'one');
let code = null;
try { saveProfile('u2', { game_username: 'volt z' }, 'two'); } catch (e) { code = e.code; }
if (code !== 'IGN_TAKEN') fail(3, 'case/separator duplicate must be rejected, got ' + code);
code = null;
try { saveProfile('u2', { game_uid: '0019608928' }, 'two'); } catch (e) { code = e.code; }
if (code !== 'UID_TAKEN') fail(4, 'duplicate UID must be rejected, got ' + code);
saveProfile('u2', { game_username: 'XiaoMing', game_uid: '1111111111' }, 'two');
// Same user re-saving own values (and re-casing them) is fine.
saveProfile('u1', { game_username: 'VOLT-Z' }, 'one');
if (findIgnOwner('volt-z') !== 'u1' || findIgnOwner('volt-z', 'u1') !== null) fail(5, 'owner lookup');
if (findUidOwner('0019608928') !== 'u1') fail(6, 'uid owner lookup');
process.exit(0);
`;

describe('IGN and UID are unique project-wide', () => {
  it('rejects duplicate in-game names (loose key) and UIDs, allows own re-save', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-ign-'));
    try {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: repoRoot,
        env: { ...process.env, NODE_ENV: 'test', MEM_DB_PATH: path.join(tmp, 'memory.db'), GITHUB_DB_LOCAL_DIR: path.join(tmp, 'ghdb') },
        encoding: 'utf8',
        timeout: 60000,
      });
      expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 90000);
});
