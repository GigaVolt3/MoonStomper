import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MEM_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-memcmd-')), 'memory.db');
let mem;

beforeAll(async () => {
  mem = await import('./memoryDb.js');
  mem.initializeMemorySchemas();
}, 30000);

describe('numbered memory commands', () => {
  it('uses the numbers shown to the model for every command of one answer', () => {
    mem.saveUserMemoryList('u1', ['alpha one', 'bravo two', 'charlie three', 'delta four']);
    mem.applyMemoryUpdates('u1', 'DELETE_USER_FACT: 1\nDELETE_USER_FACT: 3\nUPDATE_USER_FACT: 4 | echo five', 'DM');
    expect(mem.getUserMemoryList('u1')).toEqual(['bravo two', 'echo five']);
  });

  it('lets only managers change or delete server facts', () => {
    mem.saveServerMemoryList('g1', ['Raid is Friday', 'Leader is Bo']);
    mem.applyMemoryUpdates('u1', 'DELETE_SERVER_FACT: 1\nCLEAR_SERVER_FACT', 'g1');
    expect(mem.getServerMemoryList('g1')).toHaveLength(2);
    mem.applyMemoryUpdates('u1', 'DELETE_SERVER_FACT: 1', 'g1', { canManageServerFacts: true });
    expect(mem.getServerMemoryList('g1')).toEqual(['Leader is Bo']);
  });
});
