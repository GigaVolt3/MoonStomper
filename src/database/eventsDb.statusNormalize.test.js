import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const script = `
const { initializeMemorySchemas, db } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();

const { createEvent, getEvent, getEvents, getEventsForGuild } = await import('./src/database/eventsDb.js');
const eventId = 'legacy_draft_read_' + Date.now();
createEvent({
  id: eventId,
  guild_id: 'test_guild',
  title: 'Restored draft event',
  leader_id: 'test_leader',
  event_type: 'tournament',
  status: 'draft'
});

if (getEvent(eventId).status !== 'published') process.exit(2);
if (!getEvents().some(e => e.id === eventId && e.status === 'published')) process.exit(3);
if (!getEventsForGuild('test_guild').some(e => e.id === eventId && e.status === 'published')) process.exit(4);

// Read path must not rewrite the stored row.
const raw = db.prepare('SELECT status FROM events WHERE id = ?').get(eventId);
if (!raw || raw.status !== 'draft') process.exit(5);
process.exit(0);
`;

describe('eventsDb legacy draft status normalization on read', () => {
  it('maps stored draft rows to published without writing to the database', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-draft-read-'));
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
});
