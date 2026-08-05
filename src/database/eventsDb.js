import { db, triggerAsyncTursoSync } from './memoryDb.js';

export function createEvent(eventData) {
  const runInsert = () => {
    const stmt = db.prepare(`
      INSERT INTO events (
        id, guild_id, channel_id, message_id, title, description, timestamp, template_id, leader_id, status, created_at,
        banner_url, start_time, end_time, reg_open_time, reg_close_time, max_participants, allow_waitlist, require_approval,
        auto_role_id, auto_channel_type, custom_messages_json, embed_color, recurrence_type, recurrence_days, recurrence_weeks, ping_everyone, channel_config,
        event_type, reward, winner_count, tournament_format, winners_json, series_id, max_lives, placement_mode
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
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
    );
  };

  try {
    runInsert();
  } catch (err) {
    if (err.message && (err.message.includes('has no column') || err.message.includes('no column named'))) {
      console.warn('⚠️ [eventsDb] Missing columns detected in events table, applying schema reconciliation...');
      const colsToEnsure = [
        { name: 'event_type', type: "TEXT DEFAULT 'standard'" },
        { name: 'reward', type: "TEXT" },
        { name: 'winner_count', type: "INTEGER DEFAULT 1" },
        { name: 'tournament_format', type: "TEXT DEFAULT '1v1'" },
        { name: 'placement_mode', type: "TEXT DEFAULT 'podium_only'" },
        { name: 'winners_json', type: "TEXT DEFAULT '[]'" },
        { name: 'podium_json', type: "TEXT DEFAULT '{}'" },
        { name: 'series_id', type: "TEXT" },
        { name: 'max_lives', type: "INTEGER DEFAULT 1" },
        { name: 'event_started_sent', type: "INTEGER DEFAULT 0" },
        { name: 'bracket_seed', type: "TEXT" }
      ];
      for (const c of colsToEnsure) {
        try { db.exec(`ALTER TABLE events ADD COLUMN ${c.name} ${c.type}`); } catch (_) {}
      }
      runInsert();
      triggerAsyncTursoSync();
    } else {
      throw err;
    }
  }
}

export function updateEvent(eventId, updates) {
  updates.updated_at = Date.now();
  const keys = Object.keys(updates);
  if (keys.length === 0) return;

  const validKeys = keys.map(k => {
    if (k === 'custom_messages_json' && typeof updates[k] === 'object') {
      updates[k] = JSON.stringify(updates[k]);
    }
    if (k === 'recurrence_days' && typeof updates[k] === 'object') {
      updates[k] = JSON.stringify(updates[k]);
    }
    if (k === 'winners_json' && typeof updates[k] === 'object') {
      updates[k] = JSON.stringify(updates[k]);
    }
    if (k === 'podium_json' && typeof updates[k] === 'object') {
      updates[k] = JSON.stringify(updates[k]);
    }
    return `${k} = ?`;
  });

  const setClauses = validKeys.join(', ');
  const values = Object.values(updates);
  values.push(eventId);

  const runUpdate = () => {
    const stmt = db.prepare(`UPDATE events SET ${setClauses} WHERE id = ?`);
    stmt.run(...values);
  };

  try {
    runUpdate();
  } catch (err) {
    if (err.message && (err.message.includes('has no column') || err.message.includes('no such column'))) {
      console.warn('⚠️ [eventsDb] Missing columns in events table during update, applying schema reconciliation...');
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
        { name: 'bracket_seed', type: 'TEXT' },
        { name: 'updated_at', type: 'INTEGER' }
      ];
      for (const c of colsToEnsure) {
        try { db.exec(`ALTER TABLE events ADD COLUMN ${c.name} ${c.type}`); } catch (_) {}
      }
      runUpdate();
    } else {
      throw err;
    }
  }
  triggerAsyncTursoSync();
}

export function getEvent(eventId) {
  const stmt = db.prepare(`SELECT * FROM events WHERE id = ?`);
  const row = stmt.get(eventId);
  if (!row) return null;
  if (row.custom_messages_json) {
    try { row.custom_messages = JSON.parse(row.custom_messages_json); } catch (_) { row.custom_messages = {}; }
  }
  if (row.recurrence_days) {
    try { row.recurrence_days = JSON.parse(row.recurrence_days); } catch (_) { row.recurrence_days = []; }
  }
  if (row.winners_json) {
    try { row.winners = JSON.parse(row.winners_json); } catch (_) { row.winners = []; }
  } else { row.winners = []; }
  if (row.podium_json) {
    try { row.podium = JSON.parse(row.podium_json); } catch (_) { row.podium = {}; }
  } else { row.podium = {}; }
  return row;
}

export function getEvents() {
  const stmt = db.prepare(`SELECT * FROM events ORDER BY timestamp ASC`);
  const rows = stmt.all();
  return rows.map(r => {
    if (r.custom_messages_json) {
      try { r.custom_messages = JSON.parse(r.custom_messages_json); } catch (_) { r.custom_messages = {}; }
    }
    if (r.recurrence_days) {
      try { r.recurrence_days = JSON.parse(r.recurrence_days); } catch (_) { r.recurrence_days = []; }
    }
    return r;
  });
}

export function getEventsForGuild(guildId) {
  const stmt = db.prepare(`SELECT * FROM events WHERE guild_id = ? ORDER BY timestamp ASC`);
  const rows = stmt.all(guildId);
  return rows.map(r => {
    if (r.custom_messages_json) {
      try { r.custom_messages = JSON.parse(r.custom_messages_json); } catch (_) { r.custom_messages = {}; }
    }
    return r;
  });
}

export function deleteEvent(eventId) {
  db.transaction(() => {
    db.prepare(`DELETE FROM event_form_responses WHERE event_id = ?`).run(eventId);
    db.prepare(`DELETE FROM event_custom_fields WHERE event_id = ?`).run(eventId);
    db.prepare(`DELETE FROM event_teams WHERE event_id = ?`).run(eventId);
    db.prepare(`DELETE FROM event_reminders WHERE event_id = ?`).run(eventId);
    db.prepare(`DELETE FROM event_participants WHERE event_id = ?`).run(eventId);
    db.prepare(`DELETE FROM events WHERE id = ?`).run(eventId);
  })();
}

export function upsertParticipant(participantData) {
  const isHealerVal = participantData.is_healer !== undefined ? (participantData.is_healer ? 1 : 0) : null;
  const roleConfirmedVal = participantData.role_confirmed !== undefined ? (participantData.role_confirmed ? 1 : 0) : null;
  const checkedInVal = participantData.checked_in !== undefined ? (participantData.checked_in ? 1 : 0) : null;

  const doUpsert = () => {
    const stmt = db.prepare(`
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
    `);
    stmt.run(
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
    );
  };

  try {
    doUpsert();
  } catch (err) {
    if (err.message && (err.message.includes('has no column') || err.message.includes('no column named'))) {
      try { db.exec("ALTER TABLE event_participants ADD COLUMN is_healer INTEGER DEFAULT 0;"); } catch (_) {}
      try { db.exec("ALTER TABLE event_participants ADD COLUMN role_confirmed INTEGER DEFAULT 0;"); } catch (_) {}
      try { db.exec("ALTER TABLE event_participants ADD COLUMN checked_in INTEGER DEFAULT 1;"); } catch (_) {}
      try { db.exec("ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0;"); } catch (_) {}
      doUpsert();
    } else {
      throw err;
    }
  }

  // Keep discord_users cache in sync & push to Turso
  upsertDiscordUser(participantData.user_id, participantData.username, participantData.ign || '');
  triggerAsyncTursoSync();
}

const ensureRoleAuditTable = () => {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS event_role_audit_logs (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        original_role TEXT NOT NULL,
        final_role TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        changed_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_role_audit_event ON event_role_audit_logs(event_id);
    `);
  } catch (_) {}
};

export function logRoleChange(eventId, userId, originalRole, finalRole, changedBy) {
  try {
    ensureRoleAuditTable();
    const id = `audit_${eventId}_${userId}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    db.prepare(`
      INSERT INTO event_role_audit_logs (id, event_id, user_id, original_role, final_role, changed_by, changed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, eventId, userId, String(originalRole), String(finalRole), changedBy, Date.now());
  } catch (err) {
    console.error('❌ Failed to log role change audit:', err);
  }
}

export function getRoleAuditLogs(eventId) {
  try {
    ensureRoleAuditTable();
    return db.prepare(`SELECT * FROM event_role_audit_logs WHERE event_id = ? ORDER BY changed_at DESC`).all(eventId);
  } catch (_) {
    return [];
  }
}

const ensureRoundClaimTable = () => {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tournament_round_claims (
        event_id TEXT NOT NULL,
        round INTEGER NOT NULL,
        claimed_by TEXT,
        claimed_at INTEGER NOT NULL,
        PRIMARY KEY (event_id, round)
      );
    `);
  } catch (_) {}
};

/**
 * Atomically claims the right to generate `round` for an event.
 *
 * The bot and the dashboard run as separate processes, so a read-then-write
 * "does round N+1 exist yet?" check is a race: two concurrent winner
 * declarations can both read "no" and both generate the round, doubling every
 * match. The PRIMARY KEY makes the INSERT itself the mutual exclusion — exactly
 * one caller can insert a given (event_id, round), and the loser is told so.
 *
 * @returns {boolean} true if this caller owns the generation of that round
 */
export function claimRoundAdvance(eventId, round, claimedBy = null) {
  ensureRoundClaimTable();
  try {
    db.prepare(`
      INSERT INTO tournament_round_claims (event_id, round, claimed_by, claimed_at)
      VALUES (?, ?, ?, ?)
    `).run(String(eventId), parseInt(round, 10), claimedBy ? String(claimedBy) : null, Date.now());
    return true;
  } catch (err) {
    if (err.message && (err.message.includes('UNIQUE') || err.message.includes('PRIMARY KEY'))) {
      return false;
    }
    // Any other failure (missing table, disk error) must not deadlock the
    // bracket — fall back to letting the caller proceed under the in-code
    // dedup guard rather than stalling the tournament.
    console.error('❌ [eventsDb] Round claim failed, proceeding unguarded:', err.message);
    return true;
  }
}

/**
 * Drops round claims at or above `fromRound` so a restarted bracket can
 * regenerate those rounds. Called whenever matches are cleared.
 */
export function releaseRoundClaims(eventId, fromRound = 0) {
  ensureRoundClaimTable();
  try {
    db.prepare(`DELETE FROM tournament_round_claims WHERE event_id = ? AND round >= ?`)
      .run(String(eventId), parseInt(fromRound, 10) || 0);
  } catch (err) {
    console.error('❌ [eventsDb] Failed to release round claims:', err.message);
  }
}

export function getParticipants(eventId) {
  const stmt = db.prepare(`SELECT * FROM event_participants WHERE event_id = ? ORDER BY timestamp ASC`);
  return stmt.all(eventId);
}

export function getRecentParticipantsForEvent(eventId, days = 14) {
  const event = getEvent(eventId);
  const seriesId = event?.series_id || eventId;
  const cutoff = Date.now() - (days * 86400000);
  const stmt = db.prepare(`
    SELECT DISTINCT p.user_id, p.username 
    FROM event_participants p
    JOIN events e ON p.event_id = e.id
    WHERE (p.event_id = ? OR e.series_id = ? OR e.id = ?) 
      AND p.timestamp >= ?
  `);
  return stmt.all(eventId, seriesId, seriesId, cutoff);
}

export function removeParticipant(eventId, userId) {
  const id = `${eventId}_${userId}`;
  const stmt = db.prepare(`DELETE FROM event_participants WHERE id = ?`);
  stmt.run(id);
}

export function updateParticipantApproval(eventId, userId, approvalStatus, checkInTime = null) {
  const id = `${eventId}_${userId}`;
  if (checkInTime !== null) {
    const stmt = db.prepare(`UPDATE event_participants SET approval_status = ?, check_in_time = ? WHERE id = ?`);
    stmt.run(approvalStatus, checkInTime, id);
  } else {
    const stmt = db.prepare(`UPDATE event_participants SET approval_status = ? WHERE id = ?`);
    stmt.run(approvalStatus, id);
  }
}

export function promoteFromWaitlist(eventId) {
  return db.transaction(() => {
    const nextWaitlisted = db.prepare(`
      SELECT * FROM event_participants 
      WHERE event_id = ? AND status = 'waitlist' 
      ORDER BY timestamp ASC LIMIT 1
    `).get(eventId);

    if (nextWaitlisted) {
      db.prepare(`
        UPDATE event_participants 
        SET status = 'accepted', approval_status = 'approved', timestamp = ? 
        WHERE id = ?
      `).run(Date.now(), nextWaitlisted.id);
      return nextWaitlisted;
    }
    return null;
  })();
}

// ── Dynamic Custom Fields ───────────────────────────────────────────────────

export function saveCustomField(fieldData) {
  const stmt = db.prepare(`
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
  `);
  stmt.run(
    fieldData.id,
    fieldData.event_id,
    fieldData.field_key,
    fieldData.label,
    fieldData.field_type,
    typeof fieldData.options === 'object' ? JSON.stringify(fieldData.options) : (fieldData.options_json || null),
    fieldData.required ? 1 : 0,
    typeof fieldData.validation_rules === 'object' ? JSON.stringify(fieldData.validation_rules) : (fieldData.validation_rules_json || null),
    fieldData.order_index || 0
  );
}

export function getCustomFields(eventId) {
  const stmt = db.prepare(`SELECT * FROM event_custom_fields WHERE event_id = ? ORDER BY order_index ASC`);
  const rows = stmt.all(eventId);
  return rows.map(r => ({
    ...r,
    options: r.options_json ? JSON.parse(r.options_json) : [],
    validation_rules: r.validation_rules_json ? JSON.parse(r.validation_rules_json) : {}
  }));
}

export function saveCustomFieldsBatch(eventId, fieldsArr) {
  db.transaction(() => {
    db.prepare(`DELETE FROM event_custom_fields WHERE event_id = ?`).run(eventId);
    for (let i = 0; i < fieldsArr.length; i++) {
      const f = fieldsArr[i];
      saveCustomField({
        id: f.id || `${eventId}_field_${i}`,
        event_id: eventId,
        field_key: f.field_key || `field_${i}`,
        label: f.label || `Field ${i+1}`,
        field_type: f.field_type || 'text',
        options: f.options || [],
        required: f.required ? 1 : 0,
        validation_rules: f.validation_rules || {},
        order_index: i
      });
    }
  })();
}

export function deleteCustomField(fieldId) {
  db.prepare(`DELETE FROM event_custom_fields WHERE id = ?`).run(fieldId);
}

// ── Form Responses ─────────────────────────────────────────────────────────

export function saveFormResponse(responseData) {
  const id = `${responseData.event_id}_${responseData.user_id}_${responseData.field_id}`;
  const stmt = db.prepare(`
    INSERT INTO event_form_responses (id, event_id, user_id, field_id, response_value, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      response_value = excluded.response_value,
      timestamp = excluded.timestamp
  `);
  stmt.run(
    id,
    responseData.event_id,
    responseData.user_id,
    responseData.field_id,
    String(responseData.response_value || ''),
    Date.now()
  );
}

export function getFormResponses(eventId) {
  const stmt = db.prepare(`SELECT * FROM event_form_responses WHERE event_id = ?`);
  return stmt.all(eventId);
}

export function getFormResponsesForUser(eventId, userId) {
  const stmt = db.prepare(`SELECT * FROM event_form_responses WHERE event_id = ? AND user_id = ?`);
  return stmt.all(eventId, userId);
}

// ── Teams ──────────────────────────────────────────────────────────────────

export function saveTeam(teamData) {
  const stmt = db.prepare(`
    INSERT INTO event_teams (id, event_id, team_name, captain_id, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      team_name = excluded.team_name,
      captain_id = excluded.captain_id
  `);
  stmt.run(
    teamData.id,
    teamData.event_id,
    teamData.team_name,
    teamData.captain_id,
    Date.now()
  );
}

export function getTeams(eventId) {
  const stmt = db.prepare(`SELECT * FROM event_teams WHERE event_id = ? ORDER BY created_at ASC`);
  return stmt.all(eventId);
}

// ── Reminders ──────────────────────────────────────────────────────────────

export function saveReminder(reminderData) {
  const stmt = db.prepare(`
    INSERT INTO event_reminders (id, event_id, remind_at, target_role_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    reminderData.id,
    reminderData.event_id,
    reminderData.remind_at,
    reminderData.target_role_id || null,
    'pending',
    Date.now()
  );
}

export function getPendingReminders() {
  const stmt = db.prepare(`SELECT * FROM event_reminders WHERE status = 'pending' AND remind_at <= ?`);
  return stmt.all(Date.now());
}

export function markReminderSent(reminderId) {
  db.prepare(`UPDATE event_reminders SET status = 'sent' WHERE id = ?`).run(reminderId);
}

// ── Templates & Guild Settings ──────────────────────────────────────────────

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

// ── Tournament & Giveaway Database Operations ───────────────────────────────

export function addTournamentJudge(eventId, userId, assignedBy) {
  const stmt = db.prepare(`
    INSERT INTO tournament_judges (event_id, user_id, assigned_by, created_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(event_id, user_id) DO NOTHING
  `);
  stmt.run(eventId, userId, assignedBy, Date.now());
  triggerAsyncTursoSync();
}

export function removeTournamentJudge(eventId, userId) {
  const stmt = db.prepare(`DELETE FROM tournament_judges WHERE event_id = ? AND user_id = ?`);
  stmt.run(eventId, userId);
  triggerAsyncTursoSync();
}

export function getTournamentJudges(eventId) {
  const stmt = db.prepare(`SELECT user_id FROM tournament_judges WHERE event_id = ?`);
  return stmt.all(eventId).map(r => r.user_id);
}

export function isTournamentJudge(eventId, userId) {
  const stmt = db.prepare(`SELECT 1 FROM tournament_judges WHERE event_id = ? AND user_id = ?`);
  return !!stmt.get(eventId, userId);
}

export function createTournamentMatch(matchData) {
  const now = Date.now();
  const cooldownUntil = matchData.cooldown_until || 0;
  const isPlacementMatch = matchData.is_placement_match ? 1 : 0;
  const doInsert = () => {
    const stmt = db.prepare(`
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
    `);
    stmt.run(
      matchData.id,
      matchData.event_id,
      matchData.match_number,
      matchData.round || 1,
      JSON.stringify(matchData.player_ids || []),
      matchData.winner_id || null,
      matchData.status || 'pending',
      matchData.declared_by || null,
      now,
      now,
      cooldownUntil,
      isPlacementMatch
    );
  };

  try {
    doInsert();
  } catch (err) {
    if (err.message && (err.message.includes('has no column') || err.message.includes('no column named'))) {
      try { db.exec("ALTER TABLE tournament_matches ADD COLUMN cooldown_until INTEGER DEFAULT 0;"); } catch (_) {}
      try { db.exec("ALTER TABLE tournament_matches ADD COLUMN is_placement_match INTEGER DEFAULT 0;"); } catch (_) {}
      doInsert();
    } else {
      throw err;
    }
  }

  triggerAsyncTursoSync();
}

export function clearPlacementMatches(eventId) {
  try {
    const stmt = db.prepare(`DELETE FROM tournament_matches WHERE event_id = ? AND is_placement_match = 1`);
    stmt.run(eventId);
    try { db.exec("ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0;"); } catch (_) {}
    const resetStmt = db.prepare(`UPDATE event_participants SET final_placement = 0 WHERE event_id = ?`);
    resetStmt.run(eventId);
    triggerAsyncTursoSync();
  } catch (err) {
    console.error('❌ Failed to clear placement matches:', err);
  }
}

export function updateParticipantPlacement(eventId, userId, placementRank) {
  try { db.exec("ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0;"); } catch (_) {}
  try {
    const stmt = db.prepare(`UPDATE event_participants SET final_placement = ? WHERE event_id = ? AND user_id = ?`);
    stmt.run(placementRank, eventId, userId);
    triggerAsyncTursoSync();
  } catch (err) {
    console.error('❌ Failed to update participant placement:', err);
  }
}

export function updateParticipantStatus(eventId, userId, status) {
  try {
    const stmt = db.prepare(`UPDATE event_participants SET status = ? WHERE event_id = ? AND user_id = ?`);
    stmt.run(status, eventId, userId);
    triggerAsyncTursoSync();
  } catch (err) {
    console.error('❌ Failed to update participant status:', err);
  }
}

export function updateMatchCooldown(matchId, cooldownUntil = 0) {
  try {
    const stmt = db.prepare(`UPDATE tournament_matches SET cooldown_until = ?, updated_at = ? WHERE id = ?`);
    stmt.run(cooldownUntil, Date.now(), matchId);
    triggerAsyncTursoSync();
  } catch (err) {
    console.error('❌ Failed to update match cooldown:', err);
  }
}

export function getTournamentMatches(eventId) {
  const stmt = db.prepare(`SELECT * FROM tournament_matches WHERE event_id = ? ORDER BY match_number ASC`);
  const rows = stmt.all(eventId);
  return rows.map(r => ({
    ...r,
    player_ids: JSON.parse(r.player_ids_json || '[]')
  }));
}

export function updateMatchWinner(matchId, winnerId, declaredBy) {
  const stmt = db.prepare(`
    UPDATE tournament_matches SET winner_id = ?, status = 'completed', declared_by = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(winnerId, declaredBy, Date.now(), matchId);
  triggerAsyncTursoSync();
}

export function cancelTournamentMatch(matchId, declaredBy) {
  const stmt = db.prepare(`
    UPDATE tournament_matches SET winner_id = NULL, status = 'cancelled', declared_by = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(declaredBy, Date.now(), matchId);
  triggerAsyncTursoSync();
}

export function resetMatchWinner(matchId) {
  const stmt = db.prepare(`
    UPDATE tournament_matches SET winner_id = NULL, status = 'pending', declared_by = NULL, updated_at = ? WHERE id = ?
  `);
  stmt.run(Date.now(), matchId);
  triggerAsyncTursoSync();
}

export function clearTournamentMatches(eventId) {
  const stmt = db.prepare(`DELETE FROM tournament_matches WHERE event_id = ?`);
  stmt.run(eventId);
  try { db.exec("ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0;"); } catch (_) {}
  const resetStmt = db.prepare(`UPDATE event_participants SET final_placement = 0 WHERE event_id = ?`);
  resetStmt.run(eventId);
  triggerAsyncTursoSync();
}

export function clearTournamentMatchesFromRound(eventId, roundNum) {
  const stmt = db.prepare(`DELETE FROM tournament_matches WHERE event_id = ? AND round >= ?`);
  stmt.run(eventId, roundNum);
  triggerAsyncTursoSync();
}

// ── Discord User Identity Cache ───────────────────────────────────────────
// Flat table for fast lookups of Discord ID → username + IGN + avatar
// without needing to JSON-parse the profile blob on every API call.

export function upsertDiscordUser(userId, username, ign = '', avatarUrl = '') {
  if (!userId) return;
  try {
    const stmt = db.prepare(`
      INSERT INTO discord_users (user_id, username, ign, avatar_url, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        username    = CASE WHEN excluded.username != '' THEN excluded.username ELSE discord_users.username END,
        ign         = CASE WHEN excluded.ign     != '' THEN excluded.ign     ELSE discord_users.ign END,
        avatar_url  = CASE WHEN excluded.avatar_url != '' THEN excluded.avatar_url ELSE discord_users.avatar_url END,
        updated_at  = excluded.updated_at
    `);
    stmt.run(userId, username || '', ign || '', avatarUrl || '', Date.now());
  } catch (e) {
    // Silently skip — table may not exist yet on first boot before schema init
    if (!e.message.includes('no such table')) {
      console.warn('[discord_users] upsert error:', e.message);
    }
  }
}

export function getDiscordUser(userId) {
  if (!userId) return null;
  try {
    return db.prepare(`SELECT * FROM discord_users WHERE user_id = ?`).get(userId) || null;
  } catch (e) { return null; }
}

/**
 * Bulk fetch discord_users rows for an array of user IDs.
 * Returns a Map<userId, { username, ign, avatar_url }> for O(1) lookups.
 */
export function getDiscordUsersMap(userIds) {
  const map = new Map();
  if (!userIds || userIds.length === 0) return map;
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (uniqueIds.length === 0) return map;
  try {
    const placeholders = uniqueIds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT * FROM discord_users WHERE user_id IN (${placeholders})`).all(...uniqueIds);
    for (const row of rows) map.set(row.user_id, row);
  } catch (e) { /* silently return partial map */ }
  return map;
}

/**
 * Backfill discord_users from the profiles table and event_participants.
 * Should be called once at bot startup after schema init.
 */
export function backfillDiscordUsersFromProfiles() {
  try {
    // From profiles table — extract game_username + username
    const profiles = db.prepare(`
      SELECT user_id, username, json_extract(profile_data, '$.game_username') as ign
      FROM profiles
    `).all();

    const upsertStmt = db.prepare(`
      INSERT INTO discord_users (user_id, username, ign, avatar_url, updated_at)
      VALUES (?, ?, ?, '', ?)
      ON CONFLICT(user_id) DO UPDATE SET
        username   = CASE WHEN excluded.username != '' THEN excluded.username ELSE discord_users.username END,
        ign        = CASE WHEN excluded.ign != '' THEN excluded.ign ELSE discord_users.ign END,
        updated_at = excluded.updated_at
    `);

    const now = Date.now();
    for (const p of profiles) {
      try {
        upsertStmt.run(p.user_id, p.username || '', p.ign || '', now);
      } catch (_) {}
    }

    // Also pick up any participant usernames not yet in discord_users
    const participants = db.prepare(`
      SELECT DISTINCT user_id, username FROM event_participants
      WHERE user_id NOT IN (SELECT user_id FROM discord_users)
    `).all();

    for (const p of participants) {
      try {
        upsertStmt.run(p.user_id, p.username || '', '', now);
      } catch (_) {}
    }

    console.log(`[discord_users] Backfill complete: ${profiles.length} profiles, ${participants.length} new participants indexed.`);
  } catch (e) {
    if (!e.message.includes('no such table')) {
      console.warn('[discord_users] Backfill warning:', e.message);
    }
  }
}

// Auto-run backfill 5 seconds after boot to ensure initial sync completes cleanly first
setTimeout(() => {
  backfillDiscordUsersFromProfiles();
}, 5000);

export async function cloneEventMetadata(oldEventId, newEventId) {
  try {
    const customFields = getCustomFields(oldEventId);
    for (const field of customFields) {
      saveCustomField({
        id: `${newEventId}_cf_${Math.random().toString(36).substring(2, 7)}`,
        event_id: newEventId,
        label: field.label,
        field_type: field.field_type,
        options: field.options,
        required: field.required
      });
    }

    const { getEventRoles, saveEventRolesBatch } = await import('./eventRolesDb.js');
    const roles = getEventRoles(oldEventId);
    if (roles && roles.length > 0) {
      saveEventRolesBatch(newEventId, roles);
    }
  } catch (err) {
    console.error(`⚠️ [eventsDb] Failed to clone metadata from ${oldEventId} to ${newEventId}:`, err.message);
  }
}


