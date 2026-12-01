import { describe, it, expect, vi, beforeEach } from 'vitest';





const h = vi.hoisted(() => {
  const recorded = [];
  const fakeDb = {
    prepare: vi.fn(),
    transaction: (fn) => (...args) => fn(...args)
  };
  return { recorded, fakeDb };
});

vi.mock('./memoryDb.js', () => ({
  db: h.fakeDb,
  triggerAsyncTursoSync: vi.fn()
}));

import { saveEventRolesBatch } from './eventRolesDb.js';

beforeEach(() => {
  h.recorded.length = 0;
  h.fakeDb.prepare.mockReset();
  h.fakeDb.prepare.mockImplementation((sql) => ({
    run: (...args) => h.recorded.push({ sql, args })
  }));
});

describe('saveEventRolesBatch', () => {
  it('deletes existing roles for the target event first', () => {
    saveEventRolesBatch('evt-1', [{ name: 'Tank' }]);
    const del = h.recorded.find(r => r.sql.includes('DELETE FROM event_event_roles'));
    expect(del).toBeTruthy();
    expect(del.args[0]).toBe('evt-1');
  });

  it('generates fresh per-event role ids even when copying from another session', () => {




    const sourceRoles = [
      { id: 'source-event_role_0', name: 'Tank', max_slots: 3 },
      { id: 'source-event_role_1', name: 'Healer', max_slots: 2 }
    ];

    saveEventRolesBatch('dst-event', sourceRoles);

    const inserts = h.recorded.filter(r => r.sql.includes('INSERT INTO event_event_roles'));
    expect(inserts).toHaveLength(2);
    expect(inserts[0].args[0]).toBe('dst-event_role_0');
    expect(inserts[0].args[1]).toBe('dst-event');
    expect(inserts[0].args[3]).toBe('Tank');
    expect(inserts[1].args[0]).toBe('dst-event_role_1');
    expect(inserts[1].args[1]).toBe('dst-event');
    expect(inserts[1].args[3]).toBe('Healer');
  });

  it('keeps slot limits and names when copying', () => {
    saveEventRolesBatch('dst-event', [
      { id: 'src_role_x', name: 'DPS', emoji: '⚔️', max_slots: 10 }
    ]);
    const insert = h.recorded.find(r => r.sql.includes('INSERT INTO event_event_roles'));
    expect(insert.args[3]).toBe('DPS');
    expect(insert.args[4]).toBe('⚔️');
    expect(insert.args[5]).toBe(10);
  });
});
