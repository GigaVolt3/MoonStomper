import { db } from './memoryDb.js';

// ── Guild Role Library ─────────────────────────────────────────────────────
// A guild can save a library of reusable role definitions (Tank, Healer, etc.)
// These are later attached to specific events.

export function saveGuildRole(roleData) {
  const stmt = db.prepare(`
    INSERT INTO event_guild_roles (id, guild_id, name, emoji, color, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      emoji = excluded.emoji,
      color = excluded.color
  `);
  stmt.run(
    roleData.id,
    roleData.guild_id,
    roleData.name,
    roleData.emoji || null,
    roleData.color || null,
    Date.now()
  );
}

export function getGuildRoles(guildId) {
  const stmt = db.prepare(`SELECT * FROM event_guild_roles WHERE guild_id = ? ORDER BY created_at ASC`);
  return stmt.all(guildId);
}

export function deleteGuildRole(roleId) {
  db.prepare(`DELETE FROM event_guild_roles WHERE id = ?`).run(roleId);
}

// ── Per-Event Active Roles ─────────────────────────────────────────────────
// When creating/editing an event, specific roles from the guild library are
// attached to that event with optional slot limits.

export function saveEventRole(eventRoleData) {
  const stmt = db.prepare(`
    INSERT INTO event_event_roles (id, event_id, guild_role_id, name, emoji, max_slots, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      emoji = excluded.emoji,
      max_slots = excluded.max_slots,
      sort_order = excluded.sort_order
  `);
  stmt.run(
    eventRoleData.id,
    eventRoleData.event_id,
    eventRoleData.guild_role_id || null,
    eventRoleData.name,
    eventRoleData.emoji || null,
    eventRoleData.max_slots || 0,
    eventRoleData.sort_order || 0
  );
}

export function getEventRoles(eventId) {
  const stmt = db.prepare(`SELECT * FROM event_event_roles WHERE event_id = ? ORDER BY sort_order ASC`);
  return stmt.all(eventId);
}

export function saveEventRolesBatch(eventId, rolesArr) {
  db.transaction(() => {
    db.prepare(`DELETE FROM event_event_roles WHERE event_id = ?`).run(eventId);
    for (let i = 0; i < rolesArr.length; i++) {
      const r = rolesArr[i];
      saveEventRole({
        id: r.id || `${eventId}_role_${i}`,
        event_id: eventId,
        guild_role_id: r.guild_role_id || null,
        name: r.name || `Role ${i + 1}`,
        emoji: r.emoji || null,
        max_slots: parseInt(r.max_slots, 10) || 0,
        sort_order: i
      });
    }
  })();
}

export function deleteEventRole(id) {
  db.prepare(`DELETE FROM event_event_roles WHERE id = ?`).run(id);
}
