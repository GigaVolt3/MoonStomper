import { db } from './memoryDb.js';

export function createEvent(eventData) {
  const stmt = db.prepare(`
    INSERT INTO events (id, guild_id, channel_id, message_id, title, description, timestamp, template_id, leader_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    eventData.id,
    eventData.guild_id,
    eventData.channel_id,
    eventData.message_id || null,
    eventData.title,
    eventData.description || '',
    eventData.timestamp,
    eventData.template_id || null,
    eventData.leader_id,
    eventData.status || 'active',
    Date.now()
  );
}

export function updateEvent(eventId, updates) {
  const keys = Object.keys(updates);
  if (keys.length === 0) return;
  const setClauses = keys.map(k => `${k} = ?`).join(', ');
  const values = Object.values(updates);
  values.push(eventId);
  
  const stmt = db.prepare(`UPDATE events SET ${setClauses} WHERE id = ?`);
  stmt.run(...values);
}

export function getEvent(eventId) {
  const stmt = db.prepare(`SELECT * FROM events WHERE id = ?`);
  return stmt.get(eventId);
}

export function getEventsForGuild(guildId) {
  const stmt = db.prepare(`SELECT * FROM events WHERE guild_id = ? ORDER BY timestamp ASC`);
  return stmt.all(guildId);
}

export function deleteEvent(eventId) {
  db.transaction(() => {
    db.prepare(`DELETE FROM event_participants WHERE event_id = ?`).run(eventId);
    db.prepare(`DELETE FROM events WHERE id = ?`).run(eventId);
  })();
}

export function upsertParticipant(participantData) {
  const stmt = db.prepare(`
    INSERT INTO event_participants (id, event_id, user_id, username, status, role_selected, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET 
      status = excluded.status,
      role_selected = excluded.role_selected,
      timestamp = excluded.timestamp,
      username = excluded.username
  `);
  stmt.run(
    `${participantData.event_id}_${participantData.user_id}`,
    participantData.event_id,
    participantData.user_id,
    participantData.username,
    participantData.status,
    participantData.role_selected || null,
    Date.now()
  );
}

export function getParticipants(eventId) {
  const stmt = db.prepare(`SELECT * FROM event_participants WHERE event_id = ? ORDER BY timestamp ASC`);
  return stmt.all(eventId);
}

export function removeParticipant(eventId, userId) {
  const id = `${eventId}_${userId}`;
  const stmt = db.prepare(`DELETE FROM event_participants WHERE id = ?`);
  stmt.run(id);
}

export function saveTemplate(templateData) {
  const stmt = db.prepare(`
    INSERT INTO event_templates (id, guild_id, name, roles_json, layout_config, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET 
      name = excluded.name,
      roles_json = excluded.roles_json,
      layout_config = excluded.layout_config
  `);
  stmt.run(
    templateData.id,
    templateData.guild_id,
    templateData.name,
    JSON.stringify(templateData.roles || []),
    JSON.stringify(templateData.layout_config || {}),
    templateData.created_by,
    Date.now()
  );
}

export function getTemplates(guildId) {
  const stmt = db.prepare(`SELECT * FROM event_templates WHERE guild_id = ? OR guild_id = 'global'`);
  const rows = stmt.all(guildId);
  return rows.map(r => ({
    ...r,
    roles: JSON.parse(r.roles_json),
    layout_config: JSON.parse(r.layout_config)
  }));
}

export function getTemplate(templateId) {
  const stmt = db.prepare(`SELECT * FROM event_templates WHERE id = ?`);
  const row = stmt.get(templateId);
  if (!row) return null;
  return {
    ...row,
    roles: JSON.parse(row.roles_json),
    layout_config: JSON.parse(row.layout_config)
  };
}

export function saveGuildSettings(guildId, settings) {
  const stmt = db.prepare(`
    INSERT INTO event_settings (guild_id, settings_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET 
      settings_json = excluded.settings_json,
      updated_at = excluded.updated_at
  `);
  stmt.run(guildId, JSON.stringify(settings), Date.now());
}

export function getGuildSettings(guildId) {
  const stmt = db.prepare(`SELECT * FROM event_settings WHERE guild_id = ?`);
  const row = stmt.get(guildId);
  if (!row) return {};
  return JSON.parse(row.settings_json);
}
