// Async HTTP-backed variants of the eventRolesDb functions, used by the
// dashboard web process in standalone Turso mode. Mirrors eventRolesDb.js SQL.
import { memoryRun, memoryAll, memoryBatch } from './turso.js';

export async function saveGuildRole(roleData) {
  await memoryRun(`
    INSERT INTO event_guild_roles (id, guild_id, name, emoji, color, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      emoji = excluded.emoji,
      color = excluded.color
  `, [roleData.id, roleData.guild_id, roleData.name, roleData.emoji || null, roleData.color || null, Date.now()]);
}

export async function getGuildRoles(guildId) {
  return memoryAll('SELECT * FROM event_guild_roles WHERE guild_id = ? ORDER BY created_at ASC', [guildId]);
}

export async function deleteGuildRole(roleId) {
  await memoryRun('DELETE FROM event_guild_roles WHERE id = ?', [roleId]);
}

export async function saveEventRole(eventRoleData) {
  await memoryRun(`
    INSERT INTO event_event_roles (id, event_id, guild_role_id, name, emoji, max_slots, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      emoji = excluded.emoji,
      max_slots = excluded.max_slots,
      sort_order = excluded.sort_order
  `, [
    eventRoleData.id,
    eventRoleData.event_id,
    eventRoleData.guild_role_id || null,
    eventRoleData.name,
    eventRoleData.emoji || null,
    eventRoleData.max_slots || 0,
    eventRoleData.sort_order || 0
  ]);
}

export async function getEventRoles(eventId) {
  return memoryAll('SELECT * FROM event_event_roles WHERE event_id = ? ORDER BY sort_order ASC', [eventId]);
}

export async function saveEventRolesBatch(eventId, rolesArr) {
  const statements = [{ sql: 'DELETE FROM event_event_roles WHERE event_id = ?', args: [eventId] }];
  for (let i = 0; i < rolesArr.length; i++) {
    const r = rolesArr[i];
    statements.push({
      sql: `
        INSERT INTO event_event_roles (id, event_id, guild_role_id, name, emoji, max_slots, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name, emoji = excluded.emoji, max_slots = excluded.max_slots, sort_order = excluded.sort_order
      `,
      args: [
        r.id || `${eventId}_role_${i}`,
        eventId,
        r.guild_role_id || null,
        r.name || `Role ${i + 1}`,
        r.emoji || null,
        parseInt(r.max_slots, 10) || 0,
        i
      ]
    });
  }
  await memoryBatch(statements);
}

export async function deleteEventRole(id) {
  await memoryRun('DELETE FROM event_event_roles WHERE id = ?', [id]);
}
