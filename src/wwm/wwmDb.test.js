import { describe, it, expect, vi } from 'vitest';
import { createWwmDb } from './wwmDb.js';

describe('wwmDb self-healing', () => {
  it('recreates WWM tables and retries when a table was dropped', async () => {
    let tablesExist = false;
    const created = [];
    const run = vi.fn(async (sql) => {
      if (/^CREATE/i.test(sql.trim())) { created.push(sql); tablesExist = true; return { changes: 0 }; }
      if (!tablesExist) throw new Error('SQLITE_ERROR: no such table: wwm_link');
      return { changes: 1 };
    });
    const get = vi.fn(async () => {
      if (!tablesExist) throw new Error('no such table: wwm_link');
      return null;
    });
    const db = createWwmDb({ get, all: vi.fn(async () => []), run });
    await expect(db.getLink('u1')).resolves.toBeNull();
    expect(created.some(s => /wwm_build/.test(s))).toBe(true);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('rethrows unrelated errors', async () => {
    const db = createWwmDb({ get: async () => { throw new Error('disk I/O error'); }, all: async () => [], run: async () => ({}) });
    await expect(db.getLink('u1')).rejects.toThrow('disk I/O error');
  });
});
