import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// memoryDb.js opens its DB at module-evaluation time, so this runs in a child
// process. MEM_DB_PATH points it at a throwaway file: the test never reads or
// writes a developer's src/database/memory.db and exercises the fresh-disk
// path where the missing tournament_round_claims table used to crash deletes.
const script = `
const { initializeMemorySchemas, db } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();

const info = db.prepare('PRAGMA table_info(tournament_round_claims)').all();
const columns = info.map(c => c.name);
if (JSON.stringify(columns) !== JSON.stringify(['event_id', 'round', 'claimed_by', 'claimed_at'])) process.exit(2);

const byName = Object.fromEntries(info.map(c => [c.name, c]));
if (byName.event_id.type !== 'TEXT' || byName.event_id.notnull !== 1 || byName.event_id.pk !== 1) process.exit(3);
if (byName.round.type !== 'INTEGER' || byName.round.notnull !== 1 || byName.round.pk !== 2) process.exit(3);
if (byName.claimed_at.type !== 'INTEGER' || byName.claimed_at.notnull !== 1) process.exit(3);

const { createEvent, deleteEvent } = await import('./src/database/eventsDb.js');
const eventId = 'delete_event_regression_' + Date.now();
createEvent({
  id: eventId,
  guild_id: 'test_guild',
  title: 'Delete event regression',
  leader_id: 'test_leader',
  event_type: 'tournament',
  status: 'published'
});
deleteEvent(eventId);

if (db.prepare('SELECT id FROM events WHERE id = ?').get(eventId)) process.exit(4);
db.prepare('DELETE FROM tournament_round_claims WHERE event_id = ?').run('schema_probe');
process.exit(0);
`;

describe('eventsDb.deleteEvent on a fresh schema', () => {
  it('has tournament_round_claims and completes the cascade delete', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-delete-event-'));
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: repoRoot,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          MEM_DB_PATH: path.join(tmpDir, 'memory.db'),
          GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb')
        },
        encoding: 'utf8',
        timeout: 60000
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('cascades through every registered child table and the registry matches the live schema', () => {
    const registryScript = `
const { initializeMemorySchemas, db } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();

const { createEvent, deleteEvent, EVENT_CHILD_TABLES } = await import('./src/database/eventsDb.js');

// Anti-miss contract: every schema table with an event_id column must be
// registered, so a newly added event table cannot silently escape the cascade.
const registry = EVENT_CHILD_TABLES.map(e => e.table).sort();
const schemaTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
  .map(r => r.name)
  .filter(name => db.prepare('PRAGMA table_info(' + JSON.stringify(name) + ')').all().some(c => c.name === 'event_id'))
  .sort();
if (JSON.stringify(schemaTables) !== JSON.stringify(registry)) {
  console.error('schema/registry mismatch: ' + JSON.stringify({ schemaTables, registry }));
  process.exit(10);
}

// Seed one probe row in every child table (required columns only), then
// delete the event and assert every table is emptied for it.
const eventId = 'registry_cascade_' + Date.now();
createEvent({
  id: eventId,
  guild_id: 'test_guild',
  title: 'Registry cascade',
  leader_id: 'test_leader',
  event_type: 'tournament',
  status: 'published'
});
for (const { table } of EVENT_CHILD_TABLES) {
  const cols = db.prepare('PRAGMA table_info(' + JSON.stringify(table) + ')').all();
  const names = ['event_id'];
  const marks = ['?'];
  const values = [eventId];
  for (const c of cols) {
    if (c.name === 'event_id') continue;
    if (!c.pk && !c.notnull) continue;
    const type = String(c.type).toUpperCase();
    names.push(c.name);
    marks.push('?');
    values.push(type.includes('INT') ? 1 : (type.includes('REAL') || type.includes('NUM') || type.includes('FLOA') || type.includes('DOUB')) ? 0.5 : 'probe_' + c.name);
  }
  db.prepare('INSERT INTO ' + JSON.stringify(table) + ' (' + names.join(', ') + ') VALUES (' + marks.join(', ') + ')').run(...values);
}

deleteEvent(eventId);

if (db.prepare('SELECT id FROM events WHERE id = ?').get(eventId)) process.exit(11);
for (const { table } of EVENT_CHILD_TABLES) {
  const left = db.prepare('SELECT COUNT(*) AS c FROM ' + JSON.stringify(table) + ' WHERE event_id = ?').get(eventId).c;
  if (left !== 0) { console.error('leftover rows in ' + table); process.exit(12); }
}
process.exit(0);
`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-delete-event-'));
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', registryScript], {
        cwd: repoRoot,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          MEM_DB_PATH: path.join(tmpDir, 'memory.db'),
          GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb')
        },
        encoding: 'utf8',
        timeout: 60000
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
