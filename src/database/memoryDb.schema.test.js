import { describe, it, expect } from 'vitest';
import { db, initializeMemorySchemas } from './memoryDb.js';






const CRITICAL = [
  'guild_approval',
  'welcome_dm_sent',
  'contributed_keys',
  'pending_conversations',
  'system_stats',
  'tournament_round_claims',
  'media_chunks',
];

describe('memoryDb schema self-heal', () => {
  it('creates all critical tables from an empty database', () => {
    initializeMemorySchemas();
    for (const t of CRITICAL) {
      const row = db.prepare('SELECT name FROM sqlite_master WHERE type=? AND name=?').get('table', t);
      expect(row?.name, `critical table ${t} must exist after schema init`).toBe(t);
    }

    const cols = db.prepare('PRAGMA table_info(media_chunks)').all();
    expect(cols.map(c => c.name)).toEqual(['media_id', 'chunk_index', 'chunk_data']);
    expect(cols.find(c => c.name === 'chunk_data')?.type).toBe('TEXT');
  });
});
