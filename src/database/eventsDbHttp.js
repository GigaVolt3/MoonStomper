import { memoryGet, memoryAll, memoryRun, memoryBatch } from './turso.js';



const EVENT_UPDATABLE_COLUMNS = new Set([
  'id', 'guild_id', 'channel_id', 'message_id', 'title', 'description',
  'timestamp', 'template_id', 'leader_id', 'status', 'created_at',
  'banner_url', 'start_time', 'end_time', 'reg_open_time', 'reg_close_time',
  'max_participants', 'allow_waitlist', 'require_approval', 'auto_role_id',
  'auto_channel_type', 'custom_messages_json', 'embed_color',
  'recurrence_type', 'recurrence_days', 'recurrence_weeks', 'ping_everyone',
  'channel_config', 'dm_15min_sent', 'announcement_9hr_sent',
  'event_started_sent', 'temp_text_channel_id', 'temp_voice_channel_id',
  'event_type', 'reward', 'winner_count', 'tournament_format', 'winners_json',
  'podium_json', 'series_id', 'updated_at', 'max_lives', 'placement_mode',
  'winners', 'podium',
]);





const LIVE_READ_TTL = 2000;

function parseEventRow(r) {
  if (!r) return null;
  if (r.custom_messages_json) {
    try { r.custom_messages = JSON.parse(r.custom_messages_json); } catch { r.custom_messages = {}; }
  }
  if (r.recurrence_days) {
    try { r.recurrence_days = JSON.parse(r.recurrence_days); } catch { r.recurrence_days = []; }
  }
  if (r.winners_json) {
    try { r.winners = JSON.parse(r.winners_json); } catch { r.winners = []; }
  } else { r.winners = []; }
  if (r.podium_json) {
    try { r.podium = JSON.parse(r.podium_json); } catch { r.podium = {}; }
  } else { r.podium = {}; }
  return r;
}

export async function getEvent(eventId) {
  const row = await memoryGet('SELECT * FROM events WHERE id = ?', [eventId], { ttl: LIVE_READ_TTL });
  return parseEventRow(row);
}

export async function getEvents() {
  const rows = await memoryAll('SELECT * FROM events ORDER BY timestamp ASC');
  return rows.map(parseEventRow);
}

export async function getEventsForGuild(guildId) {
  const rows = await memoryAll('SELECT * FROM events WHERE guild_id = ? ORDER BY timestamp ASC', [guildId]);
  return rows.map(parseEventRow);
}

export async function createEvent(eventData) {
  const runInsert = () => memoryRun(`
    INSERT INTO events (
      id, guild_id, channel_id, message_id, title, description, timestamp, template_id, leader_id, status, created_at,
      banner_url, start_time, end_time, reg_open_time, reg_close_time, max_participants, allow_waitlist, require_approval,
      auto_role_id, auto_channel_type, custom_messages_json, embed_color, recurrence_type, recurrence_days, recurrence_weeks, ping_everyone, channel_config,
      event_type, reward, winner_count, tournament_format, winners_json, series_id, max_lives, placement_mode
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    eventData.id,
    eventData.guild_id,
    eventData.channel_id || '',
    eventData.message_id || null,
    eventData.title,
    eventData.description || '',
    eventData.timestamp || Date.now(),
    eventData.template_id || null,
    eventData.leader_id,
    eventData.status || 'published',
    Date.now(),
    eventData.banner_url || null,
    eventData.start_time || eventData.timestamp || Date.now(),
    eventData.end_time || null,
    eventData.reg_open_time || null,
    eventData.reg_close_time || null,
    eventData.max_participants || 0,
    eventData.allow_waitlist !== undefined ? (eventData.allow_waitlist ? 1 : 0) : 1,
    eventData.require_approval !== undefined ? (eventData.require_approval ? 1 : 0) : 0,
    eventData.auto_role_id || null,
    eventData.auto_channel_type || 'none',
    typeof eventData.custom_messages_json === 'object' ? JSON.stringify(eventData.custom_messages_json) : (eventData.custom_messages_json || null),
    eventData.embed_color || '#5865F2',
    eventData.recurrence_type || 'none',
    typeof eventData.recurrence_days === 'object' ? JSON.stringify(eventData.recurrence_days) : (eventData.recurrence_days || '[]'),
    eventData.recurrence_weeks || 0,
    eventData.ping_everyone !== undefined ? (eventData.ping_everyone ? 1 : 0) : 0,
    typeof eventData.channel_config === 'object' ? JSON.stringify(eventData.channel_config) : (eventData.channel_config || null),
    eventData.event_type || 'standard',
    eventData.reward || null,
    eventData.winner_count || 1,
    eventData.tournament_format || '1v1',
    typeof eventData.winners_json === 'object' ? JSON.stringify(eventData.winners_json) : (eventData.winners_json || '[]'),
    eventData.series_id || eventData.id,
    eventData.max_lives !== undefined ? parseInt(eventData.max_lives, 10) : 1,
    eventData.placement_mode || 'podium_only'
  ]);
  try {
    await runInsert();
  } catch (err) {
    if (err.message && (err.message.includes('has no column') || err.message.includes('no column named'))) {
      console.warn('⚠️ [eventsDbHttp] Missing columns detected in events table, applying schema reconciliation...');
      const colsToEnsure = [
        { name: 'event_type', type: "TEXT DEFAULT 'standard'" },
        { name: 'reward', type: 'TEXT' },
        { name: 'winner_count', type: 'INTEGER DEFAULT 1' },
        { name: 'tournament_format', type: "TEXT DEFAULT '1v1'" },
        { name: 'placement_mode', type: "TEXT DEFAULT 'podium_only'" },
        { name: 'winners_json', type: "TEXT DEFAULT '[]'" },
        { name: 'podium_json', type: "TEXT DEFAULT '{}'" },
        { name: 'series_id', type: 'TEXT' },
        { name: 'max_lives', type: 'INTEGER DEFAULT 1' },
        { name: 'event_started_sent', type: 'INTEGER DEFAULT 0' }
      ];
      for (const c of colsToEnsure) {
        try { await memoryRun(`ALTER TABLE events ADD COLUMN ${c.name} ${c.type}`); } catch {}
      }
      await runInsert();
    } else {
      throw err;
    }
  }
}

export async function updateEvent(eventId, updates) {
  updates.updated_at = Date.now();



  const rejected = Object.keys(updates).filter(k => !EVENT_UPDATABLE_COLUMNS.has(k));
  for (const k of rejected) {
    console.warn(`⚠️ [eventsDbHttp] updateEvent ignored unknown column "${k}"`);
    delete updates[k];
  }
  const keys = Object.keys(updates);
  if (keys.length === 0) return;

  const validKeys = keys.map(k => {
    if (k === 'custom_messages_json' && typeof updates[k] === 'object') updates[k] = JSON.stringify(updates[k]);
    if (k === 'recurrence_days' && typeof updates[k] === 'object') updates[k] = JSON.stringify(updates[k]);
    if (k === 'winners_json' && typeof updates[k] === 'object') updates[k] = JSON.stringify(updates[k]);
    if (k === 'podium_json' && typeof updates[k] === 'object') updates[k] = JSON.stringify(updates[k]);
    return `${k} = ?`;
  });

  const setClauses = validKeys.join(', ');
  const values = Object.values(updates);
  values.push(eventId);

  const runUpdate = () => memoryRun(`UPDATE events SET ${setClauses} WHERE id = ?`, values);
  try {
    await runUpdate();
  } catch (err) {
    if (err.message && (err.message.includes('has no column') || err.message.includes('no such column'))) {
      console.warn('⚠️ [eventsDbHttp] Missing columns in events table during update, applying schema reconciliation...');
      const colsToEnsure = [
        { name: 'event_type', type: "TEXT DEFAULT 'standard'" },
        { name: 'reward', type: 'TEXT' },
        { name: 'winner_count', type: 'INTEGER DEFAULT 1' },
        { name: 'tournament_format', type: "TEXT DEFAULT '1v1'" },
        { name: 'winners_json', type: "TEXT DEFAULT '[]'" },
        { name: 'podium_json', type: "TEXT DEFAULT '{}'" },
        { name: 'series_id', type: 'TEXT' },
        { name: 'max_lives', type: 'INTEGER DEFAULT 1' },
        { name: 'event_started_sent', type: 'INTEGER DEFAULT 0' },
        { name: 'updated_at', type: 'INTEGER' }
      ];
      for (const c of colsToEnsure) {
        try { await memoryRun(`ALTER TABLE events ADD COLUMN ${c.name} ${c.type}`); } catch {}
      }
      await runUpdate();
    } else {
      throw err;
    }
  }
}

export async function deleteEvent(eventId) {
  await memoryBatch([
    { sql: 'DELETE FROM event_form_responses WHERE event_id = ?', args: [eventId] },
    { sql: 'DELETE FROM event_custom_fields WHERE event_id = ?', args: [eventId] },
    { sql: 'DELETE FROM event_teams WHERE event_id = ?', args: [eventId] },
    { sql: 'DELETE FROM event_reminders WHERE event_id = ?', args: [eventId] },
    { sql: 'DELETE FROM event_participants WHERE event_id = ?', args: [eventId] },
    { sql: 'DELETE FROM event_event_roles WHERE event_id = ?', args: [eventId] },
    { sql: 'DELETE FROM tournament_matches WHERE event_id = ?', args: [eventId] },
    { sql: 'DELETE FROM tournament_judges WHERE event_id = ?', args: [eventId] },
    { sql: 'DELETE FROM tournament_round_claims WHERE event_id = ?', args: [eventId] },
    { sql: 'DELETE FROM events WHERE id = ?', args: [eventId] }
  ]);
}

export async function upsertParticipant(participantData) {
  const isHealerVal = participantData.is_healer !== undefined ? (participantData.is_healer ? 1 : 0) : null;
  const roleConfirmedVal = participantData.role_confirmed !== undefined ? (participantData.role_confirmed ? 1 : 0) : null;
  const checkedInVal = participantData.checked_in !== undefined ? (participantData.checked_in ? 1 : 0) : null;

  const doUpsert = () => memoryRun(`
    INSERT INTO event_participants (id, event_id, user_id, username, status, role_selected, timestamp, approval_status, check_in_time, team_id, is_healer, role_confirmed, checked_in)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), COALESCE(?, 0), COALESCE(?, 1))
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status,
      role_selected = excluded.role_selected,
      timestamp = excluded.timestamp,
      username = excluded.username,
      approval_status = excluded.approval_status,
      check_in_time = COALESCE(excluded.check_in_time, event_participants.check_in_time),
      team_id = excluded.team_id,
      is_healer = CASE WHEN ? IS NOT NULL THEN ? ELSE event_participants.is_healer END,
      role_confirmed = CASE WHEN ? IS NOT NULL THEN ? ELSE event_participants.role_confirmed END,
      checked_in = CASE WHEN ? IS NOT NULL THEN ? ELSE event_participants.checked_in END
  `, [
    `${participantData.event_id}_${participantData.user_id}`,
    participantData.event_id,
    participantData.user_id,
    participantData.username,
    participantData.status,
    participantData.role_selected || null,
    Date.now(),
    participantData.approval_status || 'approved',
    participantData.check_in_time || null,
    participantData.team_id || null,
    isHealerVal,
    roleConfirmedVal,
    checkedInVal,
    isHealerVal, isHealerVal,
    roleConfirmedVal, roleConfirmedVal,
    checkedInVal, checkedInVal
  ]);

  try {
    await doUpsert();
  } catch (err) {
    if (err.message && (err.message.includes('has no column') || err.message.includes('no column named'))) {
      try { await memoryRun('ALTER TABLE event_participants ADD COLUMN is_healer INTEGER DEFAULT 0'); } catch {}
      try { await memoryRun('ALTER TABLE event_participants ADD COLUMN role_confirmed INTEGER DEFAULT 0'); } catch {}
      try { await memoryRun('ALTER TABLE event_participants ADD COLUMN checked_in INTEGER DEFAULT 1'); } catch {}
      try { await memoryRun('ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0'); } catch {}
      await doUpsert();
    } else {
      throw err;
    }
  }

  await upsertDiscordUser(participantData.user_id, participantData.username, participantData.ign || '', participantData.game_uid || '');
}

export async function getParticipants(eventId) {
  return memoryAll('SELECT * FROM event_participants WHERE event_id = ? ORDER BY timestamp ASC', [eventId], { ttl: LIVE_READ_TTL });
}

export async function getRecentParticipantsForEvent(eventId, days = 14) {
  const event = await getEvent(eventId);
  const seriesId = event?.series_id || eventId;
  const cutoff = Date.now() - (days * 86400000);
  return memoryAll(`
    SELECT DISTINCT p.user_id, p.username
    FROM event_participants p
    JOIN events e ON p.event_id = e.id
    WHERE (p.event_id = ? OR e.series_id = ? OR e.id = ?)
      AND p.timestamp >= ?
  `, [eventId, seriesId, seriesId, cutoff]);
}

export async function removeParticipant(eventId, userId) {
  await memoryRun('DELETE FROM event_participants WHERE id = ?', [`${eventId}_${userId}`]);
}

export async function updateParticipantApproval(eventId, userId, approvalStatus, checkInTime = null) {
  const id = `${eventId}_${userId}`;
  if (checkInTime !== null) {
    await memoryRun('UPDATE event_participants SET approval_status = ?, check_in_time = ? WHERE id = ?', [approvalStatus, checkInTime, id]);
  } else {
    await memoryRun('UPDATE event_participants SET approval_status = ? WHERE id = ?', [approvalStatus, id]);
  }
}

export async function promoteFromWaitlist(eventId) {
  const nextWaitlisted = await memoryGet(`
    SELECT * FROM event_participants
    WHERE event_id = ? AND status = 'waitlist'
    ORDER BY timestamp ASC LIMIT 1
  `, [eventId]);

  if (nextWaitlisted) {
    await memoryRun(`
      UPDATE event_participants
      SET status = 'accepted', approval_status = 'approved', timestamp = ?
      WHERE id = ?
    `, [Date.now(), nextWaitlisted.id]);
    return nextWaitlisted;
  }
  return null;
}



export async function saveCustomField(fieldData) {
  await memoryRun(`
    INSERT INTO event_custom_fields (id, event_id, field_key, label, field_type, options_json, required, validation_rules_json, order_index)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      field_key = excluded.field_key,
      label = excluded.label,
      field_type = excluded.field_type,
      options_json = excluded.options_json,
      required = excluded.required,
      validation_rules_json = excluded.validation_rules_json,
      order_index = excluded.order_index
  `, [
    fieldData.id,
    fieldData.event_id,
    fieldData.field_key,
    fieldData.label,
    fieldData.field_type,
    typeof fieldData.options === 'object' ? JSON.stringify(fieldData.options) : (fieldData.options_json || null),
    fieldData.required ? 1 : 0,
    typeof fieldData.validation_rules === 'object' ? JSON.stringify(fieldData.validation_rules) : (fieldData.validation_rules_json || null),
    fieldData.order_index || 0
  ]);
}

export async function getCustomFields(eventId) {
  const rows = await memoryAll('SELECT * FROM event_custom_fields WHERE event_id = ? ORDER BY order_index ASC', [eventId]);
  return rows.map(r => ({
    ...r,
    options: r.options_json ? JSON.parse(r.options_json) : [],
    validation_rules: r.validation_rules_json ? JSON.parse(r.validation_rules_json) : {}
  }));
}

export async function saveCustomFieldsBatch(eventId, fieldsArr) {
  const statements = [{ sql: 'DELETE FROM event_custom_fields WHERE event_id = ?', args: [eventId] }];
  for (let i = 0; i < fieldsArr.length; i++) {
    const f = fieldsArr[i];
    statements.push({
      sql: `
        INSERT INTO event_custom_fields (id, event_id, field_key, label, field_type, options_json, required, validation_rules_json, order_index)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          field_key = excluded.field_key, label = excluded.label, field_type = excluded.field_type,
          options_json = excluded.options_json, required = excluded.required,
          validation_rules_json = excluded.validation_rules_json, order_index = excluded.order_index
      `,
      args: [
        f.id || `${eventId}_field_${i}`,
        eventId,
        f.field_key || `field_${i}`,
        f.label || `Field ${i + 1}`,
        f.field_type || 'text',
        JSON.stringify(f.options || []),
        f.required ? 1 : 0,
        JSON.stringify(f.validation_rules || {}),
        i
      ]
    });
  }
  await memoryBatch(statements);
}

export async function deleteCustomField(fieldId) {
  await memoryRun('DELETE FROM event_custom_fields WHERE id = ?', [fieldId]);
}



export async function saveFormResponse(responseData) {
  const id = `${responseData.event_id}_${responseData.user_id}_${responseData.field_id}`;
  await memoryRun(`
    INSERT INTO event_form_responses (id, event_id, user_id, field_id, response_value, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      response_value = excluded.response_value,
      timestamp = excluded.timestamp
  `, [id, responseData.event_id, responseData.user_id, responseData.field_id, String(responseData.response_value || ''), Date.now()]);
}

export async function getFormResponses(eventId) {
  return memoryAll('SELECT * FROM event_form_responses WHERE event_id = ?', [eventId]);
}

export async function getFormResponsesForUser(eventId, userId) {
  return memoryAll('SELECT * FROM event_form_responses WHERE event_id = ? AND user_id = ?', [eventId, userId]);
}



export async function saveTeam(teamData) {
  await memoryRun(`
    INSERT INTO event_teams (id, event_id, team_name, captain_id, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      team_name = excluded.team_name,
      captain_id = excluded.captain_id
  `, [teamData.id, teamData.event_id, teamData.team_name, teamData.captain_id, Date.now()]);
}

export async function getTeams(eventId) {
  return memoryAll('SELECT * FROM event_teams WHERE event_id = ? ORDER BY created_at ASC', [eventId]);
}



export async function saveReminder(reminderData) {
  await memoryRun(`
    INSERT INTO event_reminders (id, event_id, remind_at, target_role_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `, [reminderData.id, reminderData.event_id, reminderData.remind_at, reminderData.target_role_id || null, 'pending', Date.now()]);
}

export async function getPendingReminders() {
  return memoryAll("SELECT * FROM event_reminders WHERE status = 'pending' AND remind_at <= ?", [Date.now()]);
}

export async function markReminderSent(reminderId) {
  await memoryRun("UPDATE event_reminders SET status = 'sent' WHERE id = ?", [reminderId]);
}



export async function saveTemplate(templateData) {
  await memoryRun(`
    INSERT INTO event_templates (id, guild_id, name, roles_json, layout_config, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      roles_json = excluded.roles_json,
      layout_config = excluded.layout_config
  `, [
    templateData.id,
    templateData.guild_id,
    templateData.name,
    JSON.stringify(templateData.roles || []),
    JSON.stringify(templateData.layout_config || {}),
    templateData.created_by,
    Date.now()
  ]);
}

export async function getTemplates(guildId) {
  const rows = await memoryAll("SELECT * FROM event_templates WHERE guild_id = ? OR guild_id = 'global'", [guildId]);
  return rows.map(r => ({ ...r, roles: JSON.parse(r.roles_json), layout_config: JSON.parse(r.layout_config) }));
}

export async function getTemplate(templateId) {
  const row = await memoryGet('SELECT * FROM event_templates WHERE id = ?', [templateId]);
  if (!row) return null;
  return { ...row, roles: JSON.parse(row.roles_json), layout_config: JSON.parse(row.layout_config) };
}

export async function saveGuildSettings(guildId, settings) {
  await memoryRun(`
    INSERT INTO event_settings (guild_id, settings_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET
      settings_json = excluded.settings_json,
      updated_at = excluded.updated_at
  `, [guildId, JSON.stringify(settings), Date.now()]);
}

export async function getGuildSettings(guildId) {
  const row = await memoryGet('SELECT * FROM event_settings WHERE guild_id = ?', [guildId]);
  if (!row) return {};
  return JSON.parse(row.settings_json);
}



export async function addTournamentJudge(eventId, userId, assignedBy) {
  await memoryRun(`
    INSERT INTO tournament_judges (event_id, user_id, assigned_by, created_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(event_id, user_id) DO NOTHING
  `, [eventId, userId, assignedBy, Date.now()]);
}

export async function removeTournamentJudge(eventId, userId) {
  await memoryRun('DELETE FROM tournament_judges WHERE event_id = ? AND user_id = ?', [eventId, userId]);
}

export async function getTournamentJudges(eventId) {
  const rows = await memoryAll('SELECT user_id FROM tournament_judges WHERE event_id = ?', [eventId], { ttl: LIVE_READ_TTL });
  return rows.map(r => r.user_id);
}

export async function isTournamentJudge(eventId, userId) {
  const row = await memoryGet('SELECT 1 FROM tournament_judges WHERE event_id = ? AND user_id = ?', [eventId, userId]);
  return !!row;
}

export async function createTournamentMatch(matchData) {
  const now = Date.now();
  const cooldownUntil = matchData.cooldown_until || 0;
  const isPlacementMatch = matchData.is_placement_match ? 1 : 0;
  const doInsert = () => memoryRun(`
    INSERT INTO tournament_matches (id, event_id, match_number, round, player_ids_json, winner_id, status, declared_by, created_at, updated_at, cooldown_until, is_placement_match)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      player_ids_json = excluded.player_ids_json,
      winner_id = excluded.winner_id,
      status = excluded.status,
      declared_by = excluded.declared_by,
      updated_at = excluded.updated_at,
      cooldown_until = excluded.cooldown_until,
      is_placement_match = excluded.is_placement_match
    WHERE excluded.updated_at >= tournament_matches.updated_at
  `, [
    matchData.id, matchData.event_id, matchData.match_number, matchData.round || 1,
    JSON.stringify(matchData.player_ids || []), matchData.winner_id || null,
    matchData.status || 'pending', matchData.declared_by || null, now, now, cooldownUntil, isPlacementMatch
  ]);
  try {
    await doInsert();
  } catch (err) {
    if (err.message && (err.message.includes('has no column') || err.message.includes('no column named'))) {
      try { await memoryRun('ALTER TABLE tournament_matches ADD COLUMN cooldown_until INTEGER DEFAULT 0'); } catch {}
      try { await memoryRun('ALTER TABLE tournament_matches ADD COLUMN is_placement_match INTEGER DEFAULT 0'); } catch {}
      await doInsert();
    } else {
      throw err;
    }
  }
}

export async function clearPlacementMatches(eventId) {
  try {
    await memoryRun('DELETE FROM tournament_matches WHERE event_id = ? AND is_placement_match = 1', [eventId]);
    try { await memoryRun('ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0'); } catch {}
    await memoryRun('UPDATE event_participants SET final_placement = 0 WHERE event_id = ?', [eventId]);
  } catch (err) {
    console.error('❌ [eventsDbHttp] Failed to clear placement matches:', err);
  }
}

export async function updateParticipantPlacement(eventId, userId, placementRank) {
  try { await memoryRun('ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0'); } catch {}
  try {
    await memoryRun('UPDATE event_participants SET final_placement = ? WHERE event_id = ? AND user_id = ?', [placementRank, eventId, userId]);
  } catch (err) {
    console.error('❌ [eventsDbHttp] Failed to update participant placement:', err);
  }
}

export async function updateParticipantStatus(eventId, userId, status) {
  try {
    await memoryRun('UPDATE event_participants SET status = ? WHERE event_id = ? AND user_id = ?', [status, eventId, userId]);
  } catch (err) {
    console.error('❌ [eventsDbHttp] Failed to update participant status:', err);
  }
}

export async function updateMatchCooldown(matchId, cooldownUntil = 0) {
  try {
    await memoryRun('UPDATE tournament_matches SET cooldown_until = ?, updated_at = ? WHERE id = ?', [cooldownUntil, Date.now(), matchId]);
  } catch (err) {
    console.error('❌ [eventsDbHttp] Failed to update match cooldown:', err);
  }
}

export async function getTournamentMatches(eventId) {
  const rows = await memoryAll('SELECT * FROM tournament_matches WHERE event_id = ? ORDER BY match_number ASC', [eventId], { ttl: LIVE_READ_TTL });
  return rows.map(r => ({ ...r, player_ids: JSON.parse(r.player_ids_json || '[]') }));
}

export async function updateMatchWinner(matchId, winnerId, declaredBy) {
  await memoryRun("UPDATE tournament_matches SET winner_id = ?, status = 'completed', declared_by = ?, updated_at = ? WHERE id = ?", [winnerId, declaredBy, Date.now(), matchId]);
}

export async function cancelTournamentMatch(matchId, declaredBy) {
  await memoryRun("UPDATE tournament_matches SET winner_id = NULL, status = 'cancelled', declared_by = ?, updated_at = ? WHERE id = ?", [declaredBy, Date.now(), matchId]);
}

export async function resetMatchWinner(matchId) {
  await memoryRun("UPDATE tournament_matches SET winner_id = NULL, status = 'pending', declared_by = NULL, updated_at = ? WHERE id = ?", [Date.now(), matchId]);
}

export async function clearTournamentMatches(eventId) {
  await memoryRun('DELETE FROM tournament_matches WHERE event_id = ?', [eventId]);
  try { await memoryRun('ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0'); } catch {}
  await memoryRun('UPDATE event_participants SET final_placement = 0 WHERE event_id = ?', [eventId]);
}

export async function clearTournamentMatchesFromRound(eventId, roundNum) {
  await memoryRun('DELETE FROM tournament_matches WHERE event_id = ? AND round >= ?', [eventId, roundNum]);
}



export async function logRoleChange(eventId, userId, originalRole, finalRole, changedBy) {
  try {
    await memoryRun(`
      CREATE TABLE IF NOT EXISTS event_role_audit_logs (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        original_role TEXT NOT NULL,
        final_role TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        changed_at INTEGER NOT NULL
      )
    `);
    const id = `audit_${eventId}_${userId}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    await memoryRun(`
      INSERT INTO event_role_audit_logs (id, event_id, user_id, original_role, final_role, changed_by, changed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [id, eventId, userId, String(originalRole), String(finalRole), changedBy, Date.now()]);
  } catch (err) {
    console.error('❌ [eventsDbHttp] Failed to log role change audit:', err);
  }
}

export async function getRoleAuditLogs(eventId) {
  try {
    return await memoryAll('SELECT * FROM event_role_audit_logs WHERE event_id = ? ORDER BY changed_at DESC', [eventId]);
  } catch {
    return [];
  }
}



export async function upsertDiscordUser(userId, username, ign = '', gameUid = '', avatarUrl = '') {
  if (!userId) return;
  try {
    await memoryRun(`
      INSERT INTO discord_users (user_id, username, ign, game_uid, avatar_url, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        username   = CASE WHEN excluded.username != '' THEN excluded.username ELSE discord_users.username END,
        ign        = CASE WHEN excluded.ign     != '' THEN excluded.ign     ELSE discord_users.ign END,
        game_uid   = CASE WHEN excluded.game_uid != '' THEN excluded.game_uid ELSE discord_users.game_uid END,
        avatar_url = CASE WHEN excluded.avatar_url != '' THEN excluded.avatar_url ELSE discord_users.avatar_url END,
        updated_at = excluded.updated_at
    `, [userId, username || '', ign || '', gameUid || '', avatarUrl || '', Date.now()]);
  } catch (e) {
    if (!e.message.includes('no such table')) {
      console.warn('[discord_users] upsert error:', e.message);
    }
  }
}

export async function getDiscordUser(userId) {
  if (!userId) return null;
  try {
    return (await memoryGet('SELECT * FROM discord_users WHERE user_id = ?', [userId])) || null;
  } catch (e) { return null; }
}

export async function getDiscordUsersMap(userIds) {
  const map = new Map();
  if (!userIds || userIds.length === 0) return map;
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (uniqueIds.length === 0) return map;
  try {
    const placeholders = uniqueIds.map(() => '?').join(',');
    const rows = await memoryAll(`SELECT * FROM discord_users WHERE user_id IN (${placeholders})`, uniqueIds);
    for (const row of rows) map.set(row.user_id, row);
  } catch (e) {  }
  return map;
}






export async function repairSeriesEventRoles() {
  const { getEventRoles, saveEventRolesBatch, saveEventRole } = await import('./eventRolesDbHttp.js');
  try {



    const rows = await memoryAll(`
      SELECT id, series_id, recurrence_type, start_time, timestamp
      FROM events
      WHERE recurrence_type IS NOT NULL AND recurrence_type != 'none'
    `);
    if (!rows || rows.length === 0) return;




    let validStickerIds = new Set();
    try {
      validStickerIds = new Set((await memoryAll('SELECT id FROM custom_stickers')).map(r => r.id));
    } catch {}
    const isDanglingSticker = (emoji) => {
      if (!emoji || !String(emoji).startsWith('/api/stickers/')) return false;
      const id = String(emoji).split('/')[3] || '';
      return !validStickerIds.has(id);
    };






    const emojiByName = new Map();
    const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    try {
      const tplRows = await memoryAll('SELECT roles_json FROM event_templates');
      for (const tpl of tplRows) {
        let roles = [];
        try { roles = JSON.parse(tpl.roles_json || '[]'); } catch {}
        for (const r of roles) {
          if (r && r.name && r.emoji && /^https?:\/\//.test(r.emoji) && !emojiByName.has(slugify(r.name))) {
            emojiByName.set(slugify(r.name), r.emoji);
          }
        }
      }
      const emojiRows = await memoryAll("SELECT name, image_url FROM custom_stickers WHERE kind = 'emoji'");
      for (const s of emojiRows) {
        if (s.name && s.image_url && /^https?:\/\//.test(s.image_url) && !emojiByName.has(slugify(s.name))) {
          emojiByName.set(slugify(s.name), s.image_url);
        }
      }
    } catch {}

    const seriesMap = new Map();
    for (const r of rows) {
      const key = r.series_id || r.id;
      if (!seriesMap.has(key)) seriesMap.set(key, []);
      seriesMap.get(key).push(r);
    }

    let fixed = 0;
    let emojiFixed = 0;
    for (const members of seriesMap.values()) {
      members.sort((a, b) => ((b.start_time || b.timestamp) || 0) - ((a.start_time || a.timestamp) || 0));
      let referenceRoles = null;
      for (const m of members) {
        const roles = await getEventRoles(m.id);
        if (roles && roles.length > 0) {
          referenceRoles = roles;
          break;
        }
      }
      if (!referenceRoles) continue;
      const refByName = new Map(referenceRoles.map(r => [String(r.name || '').trim().toLowerCase(), r]));

      for (const m of members) {
        const roles = await getEventRoles(m.id);
        if (!roles || roles.length === 0) {
          await saveEventRolesBatch(m.id, referenceRoles);
          fixed++;
          continue;
        }
        for (const role of roles) {
          const emoji = role.emoji;
          const isLocalUrl = emoji && (String(emoji).startsWith('/uploads/') || String(emoji).startsWith('/api/stickers/'));
          if (!isLocalUrl && !isDanglingSticker(emoji)) continue;
          let replacement = emojiByName.get(slugify(role.name)) || emojiByName.get(String(role.name || '').trim().toLowerCase());
          if (!replacement) {
            const ref = refByName.get(String(role.name || '').trim().toLowerCase());
            if (ref && ref.emoji && /^https?:\/\//.test(ref.emoji)) replacement = ref.emoji;
            else if (isDanglingSticker(emoji)) replacement = '';
          }
          if (replacement !== undefined && replacement !== emoji) {
            await saveEventRole({ ...role, emoji: replacement });
            emojiFixed++;
          }
        }
      }
    }
    if (fixed > 0) {
      console.log(`[eventsDbHttp] Series role repair: synced roles to ${fixed} session(s).`);
    }
    if (emojiFixed > 0) {
      console.log(`[eventsDbHttp] Series role repair: fixed ${emojiFixed} dangling sticker icon(s).`);
    }
  } catch (err) {
    console.warn('[eventsDbHttp] Series role repair skipped:', err.message);
  }
}


setTimeout(() => {
  repairSeriesEventRoles().catch(err => console.warn('[eventsDbHttp] Series role repair failed:', err.message));
}, 15000);

export async function cloneEventMetadata(oldEventId, newEventId) {
  try {
    const customFields = await getCustomFields(oldEventId);
    for (const field of customFields) {
      await saveCustomField({
        id: `${newEventId}_cf_${Math.random().toString(36).substring(2, 7)}`,
        event_id: newEventId,
        label: field.label,
        field_type: field.field_type,
        options: field.options,
        required: field.required
      });
    }
    const { getEventRoles, saveEventRolesBatch } = await import('./eventRolesDbHttp.js');
    const roles = await getEventRoles(oldEventId);
    if (roles && roles.length > 0) {
      await saveEventRolesBatch(newEventId, roles);
    }
  } catch (err) {
    console.error(`⚠️ [eventsDbHttp] Failed to clone metadata from ${oldEventId} to ${newEventId}:`, err.message);
  }
}
