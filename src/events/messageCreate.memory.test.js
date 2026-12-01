import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, it, expect, afterAll } from 'vitest';
import { db, initializeMemorySchemas, applyMemoryUpdates, getUserMemoryList } from '../database/memoryDb.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, 'messageCreate.js'), 'utf8');

describe('messageCreate does not own memory writes (PRJ-37 #2)', () => {
  it('never imports or calls applyMemoryUpdates', () => {
    expect(source).not.toContain('applyMemoryUpdates');
  });

  it('delegates to the generating module as the single owner', () => {
    expect(source).toContain('runChatWorker');
  });
});

describe('memory writes are idempotent for a retried payload (PRJ-37 #2)', () => {


  const dedupeUser = '999900001111222233';

  afterAll(() => {
    try {
      db.prepare('DELETE FROM user_memories WHERE user_id = ?').run(dedupeUser);
    } catch {  }
  });

  it('stores exactly one fact when the same ADD_USER_FACT is applied twice', () => {
    initializeMemorySchemas();
    db.prepare('DELETE FROM user_memories WHERE user_id = ?').run(dedupeUser);

    applyMemoryUpdates(dedupeUser, 'ADD_USER_FACT: likes jasmine tea', 'DM');
    applyMemoryUpdates(dedupeUser, 'ADD_USER_FACT: likes jasmine tea', 'DM');

    const facts = getUserMemoryList(dedupeUser);
    expect(facts).toHaveLength(1);
    expect(facts[0].toLowerCase()).toBe('likes jasmine tea');
  });
});
