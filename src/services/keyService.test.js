import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MEM_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-keys-')), 'memory.db');
process.env.ENCRYPTION_SECRET = 'ab'.repeat(32);

vi.mock('../utils/modelRouter.js', () => ({ GROQ_BASE_URL: 'https://groq.test', fetchWithTimeout: vi.fn(async () => ({ ok: true })) }));

let keys;
beforeAll(async () => {
  (await import('../database/memoryDb.js')).initializeMemorySchemas();
  keys = await import('./keyService.js');
}, 30000);

describe('contributed keys', () => {
  it('refuses a key that is already there, also while it is switched off', async () => {
    const first = await keys.validateAndSaveKey('u1', 'one', 'gsk_test_value_1');
    expect(first.success).toBe(true);
    expect((await keys.validateAndSaveKey('u2', 'two', 'gsk_test_value_1')).success).toBe(false);
    keys.toggleKey(first.keyId, 'u1');
    expect((await keys.validateAndSaveKey('u1', 'one', ' gsk_test_value_1 ')).error).toContain('already');
    expect((await keys.validateAndSaveKey('u1', 'one', 'gsk_test_value_2')).success).toBe(true);
  });
});
