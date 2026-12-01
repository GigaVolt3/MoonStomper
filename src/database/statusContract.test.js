import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// PRJ-78 contracts, pinning the drift class the card fixed:
// 1. contributed_keys: the DB layer's own writer seeds the uppercase enum the
//    dashboard counts (owner.js filters k.status === 'ACTIVE'; server.js
//    counts status = 'ACTIVE'). The old lowercase 'active' filter always
//    zeroed the keys metric.
// 2. guide_changes: live writers INSERT 'PENDING' and reviewers set
//    APPROVED/REJECTED; the wiki admin stats count pending edits with
//    status = 'PENDING'. The only lowercase 'pending' reader lived in the
//    dead /api/dashboard/initial route.
// 3. guild_approval: member counts come from the Discord cache, not this
//    table - the only member_count query was the dead route's SELECT against
//    a column that does not exist.

const script = `
const { initializeMemorySchemas, db, addContributedKey } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();

const keyId = addContributedKey('owner-1', 'Owner', 'contract-test-key-value', 'groq');
const keyRow = db.prepare('SELECT status FROM contributed_keys WHERE key_id = ?').get(keyId);
if (!keyRow || keyRow.status !== 'ACTIVE') { console.error('contributed_keys writer status: ' + (keyRow && keyRow.status)); process.exit(1); }
const activeCount = db.prepare("SELECT COUNT(*) as c FROM contributed_keys WHERE status = 'ACTIVE'").get().c;
if (activeCount !== 1) { console.error('ACTIVE count ' + activeCount); process.exit(2); }

db.prepare("INSERT INTO guide_changes (id, guide_id, user_id, username, new_content, change_reason, status, created_at) VALUES ('chg-contract', 'page-1', 'u1', 'Editor', 'draft', 'contract', 'PENDING', ?)").run(Date.now());
const pending = db.prepare("SELECT COUNT(*) as c FROM guide_changes WHERE status = 'PENDING'").get().c;
if (pending !== 1) { console.error('PENDING count ' + pending); process.exit(3); }
const lowercase = db.prepare("SELECT COUNT(*) as c FROM guide_changes WHERE status = 'pending'").get().c;
if (lowercase !== 0) { console.error('unexpected lowercase rows ' + lowercase); process.exit(4); }

const cols = db.prepare('PRAGMA table_info(guild_approval)').all().map(c => c.name);
for (const required of ['guild_id', 'guild_name', 'status', 'approved_by', 'modules', 'updated_at']) {
  if (!cols.includes(required)) { console.error('guild_approval missing column ' + required); process.exit(5); }
}
if (cols.includes('member_count')) { console.error('guild_approval gained member_count - repoint the memberCount metric and update this contract'); process.exit(6); }

process.exit(0);
`;

function runContractScript(childEnv = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-status-contract-'));
  try {
    return spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: repoRoot,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        MEM_DB_PATH: path.join(tmpDir, 'memory.db'),
        GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb'),
        ...childEnv
      },
      encoding: 'utf8',
      timeout: 60000
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe('status/schema contracts', () => {
  it('DB writers produce the enums the dashboard reads', () => {
    const result = runContractScript({ ENCRYPTION_SECRET: '0123456789abcdef'.repeat(4) });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  });

  it('owner.js counts active keys with the uppercase enum the DB writes', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'src/dashboard/routes/owner.js'), 'utf8');
    expect(src).toContain("k.status === 'ACTIVE'");
    expect(src).not.toContain("k.status === 'active'");
  });

  it('the dead /api/dashboard/initial route stays deleted', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'src/dashboard/server.js'), 'utf8');
    expect(src).not.toContain("app.get('/api/dashboard/initial'");
    expect(src).not.toContain('member_count FROM guild_approval');
  });

  it('command_history aggregation stays consolidated in utils/commandMetrics.js', () => {
    const server = fs.readFileSync(path.join(repoRoot, 'src/dashboard/server.js'), 'utf8');
    expect(server).not.toContain('GROUP BY command_name');
    expect(server).not.toContain('SUM(CASE WHEN success');
    const mystats = fs.readFileSync(path.join(repoRoot, 'src/commands/mystats.js'), 'utf8');
    expect(mystats).not.toContain('FROM command_history');
  });
});
