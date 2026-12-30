import { db, triggerAsyncTursoSync } from './memoryDb.js';
import { markTableDirty } from './githubDbSync.js';
import { isHealerRoleName } from '../utils/healerRole.js';
import { randomUUID } from 'node:crypto';

function safeJsonParse(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function createEvent(eventData) {
  markTableDirty('events');
  const runInsert = () => {
    const stmt = db.prepare(`
      INSERT INTO events (
        id, guild_id, channel_id, message_id, title, description, timestamp, template_id, leader_id, status, created_at,
        banner_url, start_time, end_time, reg_open_time, reg_close_time, max_participants, allow_waitlist, require_approval,
        auto_role_id, auto_channel_type, custom_messages_json, embed_color, recurrence_type, recurrence_days, recurrence_weeks, ping_everyone, channel_config,
        event_type, reward, winner_count, tournament_format, winners_json, series_id, max_lives, placement_mode, team_mode
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      (eventData.custom_messages_json && typeof eventData.custom_messages_json === 'object') ? JSON.stringify(eventData.custom_messages_json) : (eventData.custom_messages_json || null),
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
      eventData.placement_mode || 'podium_only',
      eventData.team_mode === 'fixed' ? 'fixed' : 'random'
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
        { name: 'team_mode', type: "TEXT DEFAULT 'random'" },
        { name: 'placement_mode', type: "TEXT DEFAULT 'podium_only'" },
        { name: 'winners_json', type: "TEXT DEFAULT '[]'" },
        { name: 'podium_json', type: "TEXT DEFAULT '{}'" },
        { name: 'series_id', type: "TEXT" },
        { name: 'max_lives', type: "INTEGER DEFAULT 1" },
        { name: 'event_started_sent', type: "INTEGER DEFAULT 0" }
      ];
      for (const c of colsToEnsure) {
        try { db.exec(`ALTER TABLE events ADD COLUMN ${c.name} ${c.type}`); } catch {}
      }
      runInsert();
      triggerAsyncTursoSync();
    } else {
      throw err;
    }
  }
}








const EVENT_UPDATABLE_COLUMNS = new Set([
  'id', 'guild_id', 'channel_id', 'message_id', 'title', 'description',
  'timestamp', 'template_id', 'leader_id', 'status', 'created_at',
  'banner_url', 'start_time', 'end_time', 'reg_open_time', 'reg_close_time',
  'max_participants', 'allow_waitlist', 'require_approval', 'auto_role_id',
  'auto_channel_type', 'custom_messages_json', 'embed_color',
  'recurrence_type', 'recurrence_days', 'recurrence_weeks', 'ping_everyone',
  'channel_config', 'dm_15min_sent', 'announcement_9hr_sent',
  'event_started_sent', 'temp_text_channel_id', 'temp_voice_channel_id',
  'event_type', 'reward', 'winner_count', 'tournament_format', 'team_mode', 'winners_json',
  'podium_json', 'series_id', 'updated_at', 'max_lives', 'placement_mode',


]);

export function updateEvent(eventId, rawUpdates) {
  const updates = { ...(rawUpdates || {}) };
  markTableDirty('events');
  updates.updated_at = Date.now();


  const rejected = Object.keys(updates).filter(k => !EVENT_UPDATABLE_COLUMNS.has(k));
  for (const k of rejected) {
    console.warn(`⚠️ [eventsDb] updateEvent ignored unknown column "${k}"`);
    delete updates[k];
  }
  const keys = Object.keys(updates);
  if (keys.length === 0) return;

  const validKeys = keys.map(k => {
    if (k === 'custom_messages_json' && updates[k] && typeof updates[k] === 'object') {
      updates[k] = JSON.stringify(updates[k]);
    }
    if (k === 'recurrence_days' && updates[k] && typeof updates[k] === 'object') {
      updates[k] = JSON.stringify(updates[k]);
    }
    if (k === 'channel_config' && updates[k] && typeof updates[k] === 'object') {
      updates[k] = JSON.stringify(updates[k]);
    }
    if (k === 'winners_json' && updates[k] && typeof updates[k] === 'object') {
      updates[k] = JSON.stringify(updates[k]);
    }
    if (k === 'podium_json' && updates[k] && typeof updates[k] === 'object') {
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
        { name: 'team_mode', type: "TEXT DEFAULT 'random'" },
        { name: 'winners_json', type: "TEXT DEFAULT '[]'" },
        { name: 'podium_json', type: "TEXT DEFAULT '{}'" },
        { name: 'series_id', type: 'TEXT' },
        { name: 'max_lives', type: 'INTEGER DEFAULT 1' },
        { name: 'event_started_sent', type: 'INTEGER DEFAULT 0' },
        { name: 'updated_at', type: 'INTEGER' }
      ];
      for (const c of colsToEnsure) {
        try { db.exec(`ALTER TABLE events ADD COLUMN ${c.name} ${c.type}`); } catch {}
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
    try { row.custom_messages = JSON.parse(row.custom_messages_json); } catch { row.custom_messages = {}; }
  }
  if (row.recurrence_days) {
    try { row.recurrence_days = JSON.parse(row.recurrence_days); } catch { row.recurrence_days = []; }
  }
  if (row.winners_json) {
    try { row.winners = JSON.parse(row.winners_json); } catch { row.winners = []; }
  } else { row.winners = []; }
  row.team_mode = row.team_mode === 'fixed' ? 'fixed' : 'random';
  if (row.podium_json) {
    try { row.podium = JSON.parse(row.podium_json); } catch { row.podium = {}; }
  } else { row.podium = {}; }
  // Legacy 'draft' rows (e.g. re-imported by GitHub restore) are published on read; never write here.
  if (row.status === 'draft') row.status = 'published';
  return row;
}















export function getPublishedEvents() {
  // Legacy 'draft' rows are normalized to 'published' by parseEventRows on read.
  const stmt = db.prepare(`SELECT * FROM events WHERE status IN ('published', 'draft') ORDER BY timestamp ASC`);
  return parseEventRows(stmt.all());
}







export function getEndedEventsWithTempChannels(now) {
  const stmt = db.prepare(`
    SELECT * FROM events
    WHERE COALESCE(NULLIF(end_time, 0), COALESCE(NULLIF(start_time, 0), timestamp) + 7200000) <= ?
      AND (
        (temp_text_channel_id IS NOT NULL AND temp_text_channel_id != '')
        OR (temp_voice_channel_id IS NOT NULL AND temp_voice_channel_id != '')
      )
  `);
  return parseEventRows(stmt.all(now));
}







export function findEventBySeriesAndStart(seriesId, startTime, excludeId = null) {
  if (excludeId) {
    const stmt = db.prepare(`SELECT * FROM events WHERE series_id = ? AND start_time = ? AND id != ? LIMIT 1`);
    return stmt.get(seriesId, startTime, excludeId) || null;
  }
  const stmt = db.prepare(`SELECT * FROM events WHERE series_id = ? AND start_time = ? LIMIT 1`);
  return stmt.get(seriesId, startTime) || null;
}

export function getRecurringEventSeries() {
  const stmt = db.prepare(`
    SELECT * FROM events
    WHERE recurrence_type IS NOT NULL AND recurrence_type != 'none'
      AND status != 'deleted' AND status != 'cancelled'
    ORDER BY timestamp ASC
  `);
  return parseEventRows(stmt.all());
}

function parseEventRows(rows) {
  return rows.map(r => {
    if (r.custom_messages_json) {
      try { r.custom_messages = JSON.parse(r.custom_messages_json); } catch { r.custom_messages = {}; }
    }
    if (r.recurrence_days) {
      try { r.recurrence_days = JSON.parse(r.recurrence_days); } catch { r.recurrence_days = []; }
    }
    if (r.winners_json) {
      try { r.winners = JSON.parse(r.winners_json); } catch { r.winners = []; }
    } else { r.winners = []; }
    r.team_mode = r.team_mode === 'fixed' ? 'fixed' : 'random';
    if (r.podium_json) {
      try { r.podium = JSON.parse(r.podium_json); } catch { r.podium = {}; }
    } else { r.podium = {}; }
    // Legacy 'draft' rows (e.g. re-imported by GitHub restore) are published on read; never write here.
    if (r.status === 'draft') r.status = 'published';
    return r;
  });
}

export function getEvents() {
  const stmt = db.prepare(`SELECT * FROM events ORDER BY timestamp ASC`);
  return parseEventRows(stmt.all());
}

export function getEventsForGuild(guildId) {
  const stmt = db.prepare(`SELECT * FROM events WHERE guild_id = ? ORDER BY timestamp ASC`);
  return parseEventRows(stmt.all(guildId));
}

export const EVENT_CHILD_TABLES = [
  { table: 'event_form_responses' },
  { table: 'event_custom_fields' },
  { table: 'event_teams' },
  { table: 'event_reminders' },
  { table: 'event_participants' },
  { table: 'event_event_roles' },
  { table: 'event_role_audit_logs', tolerant: true, dirty: false },
  { table: 'event_audit_logs', tolerant: true, dirty: false },
  { table: 'tournament_matches' },
  { table: 'tournament_judges' },
  { table: 'tournament_round_claims' }
];

export function deleteEvent(eventId) {
  markTableDirty('events');
  for (const { table, dirty = true } of EVENT_CHILD_TABLES) {
    if (dirty) markTableDirty(table);
  }
  db.transaction(() => {
    for (const { table, tolerant } of EVENT_CHILD_TABLES) {
      if (tolerant) {
        try { db.prepare(`DELETE FROM ${table} WHERE event_id = ?`).run(eventId); } catch {}
      } else {
        db.prepare(`DELETE FROM ${table} WHERE event_id = ?`).run(eventId);
      }
    }
    db.prepare(`DELETE FROM events WHERE id = ?`).run(eventId);
  })();
}

export function upsertParticipant(participantData) {
  markTableDirty('event_participants');
  const isHealerVal = participantData.is_healer !== undefined ? (participantData.is_healer ? 1 : 0) : null;
  const roleConfirmedVal = participantData.role_confirmed !== undefined ? (participantData.role_confirmed ? 1 : 0) : null;
  const checkedInVal = participantData.checked_in !== undefined ? (participantData.checked_in ? 1 : 0) : null;
  const clearCheckInVal = participantData.clear_check_in_time ? 1 : 0;

  const noteVal = participantData.note !== undefined ? String(participantData.note ?? '') : null;

  const doUpsert = () => {
    const stmt = db.prepare(`
      INSERT INTO event_participants (id, event_id, user_id, username, status, role_selected, timestamp, approval_status, check_in_time, team_id, is_healer, role_confirmed, checked_in, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), COALESCE(?, 0), COALESCE(?, 1), COALESCE(?, ''))
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        role_selected = excluded.role_selected,
        timestamp = excluded.timestamp,
        username = excluded.username,
        approval_status = excluded.approval_status,
        check_in_time = CASE WHEN ? = 1 THEN NULL ELSE COALESCE(excluded.check_in_time, event_participants.check_in_time) END,
        team_id = excluded.team_id,
        is_healer = CASE WHEN ? IS NOT NULL THEN ? ELSE event_participants.is_healer END,
        role_confirmed = CASE WHEN ? IS NOT NULL THEN ? ELSE event_participants.role_confirmed END,
        checked_in = CASE WHEN ? IS NOT NULL THEN ? ELSE event_participants.checked_in END,
        note = CASE WHEN ? IS NOT NULL THEN ? ELSE event_participants.note END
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
      noteVal,
      clearCheckInVal,
      isHealerVal, isHealerVal,
      roleConfirmedVal, roleConfirmedVal,
      checkedInVal, checkedInVal,
      noteVal, noteVal
    );
  };

  try {
    doUpsert();
  } catch (err) {
    if (err.message && (err.message.includes('has no column') || err.message.includes('no column named'))) {
      try { db.exec("ALTER TABLE event_participants ADD COLUMN is_healer INTEGER DEFAULT 0;"); } catch {}
      try { db.exec("ALTER TABLE event_participants ADD COLUMN role_confirmed INTEGER DEFAULT 0;"); } catch {}
      try { db.exec("ALTER TABLE event_participants ADD COLUMN checked_in INTEGER DEFAULT 1;"); } catch {}
      try { db.exec("ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0;"); } catch {}
      try { db.exec("ALTER TABLE event_participants ADD COLUMN note TEXT DEFAULT '';"); } catch {}
      doUpsert();
    } else {
      throw err;
    }
  }


  const discordName = participantData.discord_username !== undefined
    ? participantData.discord_username
    : participantData.username;
  upsertDiscordUser(participantData.user_id, discordName, participantData.ign || '', participantData.game_uid || '');
  triggerAsyncTursoSync();
}

export function completeGiveawayEvent(eventId, winners) {
  const winnersJson = typeof winners === 'string' ? winners : JSON.stringify(winners || []);
  const stmt = db.prepare(`
    UPDATE events
    SET winners_json = ?, status = 'completed', updated_at = ?
    WHERE id = ? AND status NOT IN ('cancelled', 'deleted')
      AND (status != 'completed' OR winners_json IS NULL OR winners_json IN ('', '[]'))
  `);
  const info = stmt.run(winnersJson, Date.now(), eventId);
  if (info.changes > 0) {
    markTableDirty('events');
    triggerAsyncTursoSync();
    return true;
  }
  return false;
}

function isBracketStartedInTx(eventId) {
  try {
    const rows = db.prepare(`SELECT player_ids_json FROM tournament_matches WHERE event_id = ?`).all(eventId);
    return rows.some(r => {
      const players = safeJsonParse(r.player_ids_json, []);
      return !Array.isArray(players) || !players.every(p => String(p).toUpperCase().includes('BYE'));
    });
  } catch {
    return false;
  }
}

// Seats taken by everyone except one player: the limit counts only people who
// are accepted and approved.
function takenSeatsInTx(eventId, exceptUserId = '', role = null) {
  const row = db.prepare(`
    SELECT COUNT(*) AS cnt FROM event_participants
    WHERE event_id = ? AND user_id != ? AND status = 'accepted'
      AND (approval_status IS NULL OR approval_status = 'approved')
      ${role ? 'AND role_selected = ?' : ''}
  `).get(...[eventId, String(exceptUserId), ...(role ? [role] : [])]);
  return row ? Number(row.cnt) : 0;
}

function promoteFromWaitlistInTx(eventId) {
  const event = db.prepare(`SELECT * FROM events WHERE id = ?`).get(eventId);
  if (!event || ['completed', 'cancelled', 'deleted', 'paused'].includes(event.status)) {
    return null;
  }
  // Nobody can join a bracket that is already running.
  if (event.event_type === 'tournament' && isBracketStartedInTx(eventId)) return null;

  const acceptedCount = takenSeatsInTx(eventId);
  if (event.max_participants > 0 && acceptedCount >= event.max_participants) {
    return null;
  }

  const roleCapMap = new Map();
  try {
    const roles = db.prepare(`SELECT name, max_slots FROM event_event_roles WHERE event_id = ?`).all(eventId);
    for (const r of roles) {
      roleCapMap.set(r.name, parseInt(r.max_slots, 10) || 0);
    }
  } catch {}

  const candidates = db.prepare(`
    SELECT * FROM event_participants
    WHERE event_id = ? AND status = 'waitlist'
    ORDER BY timestamp ASC
  `).all(eventId);

  const countRoleStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM event_participants
    WHERE event_id = ? AND role_selected = ? AND status = 'accepted' AND (approval_status IS NULL OR approval_status = 'approved')
  `);

  for (const candidate of candidates) {
    if (candidate.approval_status === 'rejected') continue;
    if (candidate.role_selected && roleCapMap.has(candidate.role_selected)) {
      const cap = roleCapMap.get(candidate.role_selected);
      if (cap > 0) {
        const takenRow = countRoleStmt.get(eventId, candidate.role_selected);
        if ((takenRow ? Number(takenRow.cnt) : 0) >= cap) continue;
      }
    }
    const newApproval = event.require_approval
      ? (candidate.approval_status === 'approved' ? 'approved' : 'pending')
      : 'approved';
    db.prepare(`
      UPDATE event_participants
      SET status = 'accepted', approval_status = ?, timestamp = ?
      WHERE id = ?
    `).run(newApproval, Date.now(), candidate.id);
    return { ...candidate, status: 'accepted', approval_status: newApproval };
  }
  return null;
}

export function registerParticipantTx(eventId, userId, options = {}) {
  const now = options.now ?? Date.now();
  const status = options.status || 'accepted';
  const roleSelected = options.role_selected || null;

  const outcome = db.transaction(() => {
    const event = db.prepare(`SELECT * FROM events WHERE id = ?`).get(eventId);
    if (!event) return { ok: false, code: 'not_found', statusCode: 404, error: 'Event not found' };

    if (event.status === 'completed' || event.status === 'cancelled' || event.status === 'deleted') {
      return { ok: false, code: 'closed', statusCode: 400, error: `This event is ${event.status}. Registration is closed.` };
    }
    if (event.status === 'paused') {
      return { ok: false, code: 'paused', statusCode: 400, error: 'This event is paused. Registration is temporarily closed.' };
    }

    const isWithdrawing = status === 'absent' || status === 'declined';
    if (!isWithdrawing) {
      if (event.reg_open_time && now < event.reg_open_time) {
        return { ok: false, code: 'not_open', statusCode: 400, error: 'Registration has not opened yet.' };
      }
      if (event.reg_close_time && now > event.reg_close_time) {
        return { ok: false, code: 'closed', statusCode: 400, error: 'Registration has closed.' };
      }
    }

    const rowId = `${eventId}_${userId}`;
    const existing = db.prepare(`SELECT * FROM event_participants WHERE id = ?`).get(rowId) || null;
    const bracketStarted = event.event_type === 'tournament' ? isBracketStartedInTx(eventId) : false;

    let finalStatus = status;
    let approvalStatus = existing?.approval_status === 'approved'
      ? 'approved'
      : (event.require_approval ? 'pending' : 'approved');

    if (status === 'accepted') {
      if (event.event_type === 'tournament' && !(existing && existing.status === 'accepted') && bracketStarted) {
        return {
          ok: false,
          code: 'bracket_started',
          statusCode: 400,
          error: 'Tournament has already started — the bracket is generated. New competitors can no longer join.'
        };
      }

      const acceptedRow = db.prepare(`
        SELECT COUNT(*) AS cnt FROM event_participants
        WHERE event_id = ? AND user_id != ? AND status = 'accepted' AND (approval_status IS NULL OR approval_status = 'approved')
      `).get(eventId, String(userId));
      const acceptedCount = acceptedRow ? Number(acceptedRow.cnt) : 0;
      let isFull = event.max_participants > 0 && acceptedCount >= event.max_participants;

      if (roleSelected) {
        const targetRole = db.prepare(`SELECT max_slots FROM event_event_roles WHERE event_id = ? AND name = ?`).get(eventId, roleSelected);
        if (targetRole && parseInt(targetRole.max_slots, 10) > 0) {
          const roleRow = db.prepare(`
            SELECT COUNT(*) AS cnt FROM event_participants
            WHERE event_id = ? AND user_id != ? AND role_selected = ? AND status = 'accepted' AND (approval_status IS NULL OR approval_status = 'approved')
          `).get(eventId, String(userId), roleSelected);
          if ((roleRow ? Number(roleRow.cnt) : 0) >= parseInt(targetRole.max_slots, 10)) {
            isFull = true;
          }
        }
      }

      if (isFull) {
        if (event.allow_waitlist) {
          finalStatus = 'waitlist';
        } else {
          return { ok: false, code: 'full', statusCode: 400, error: 'Event capacity reached.' };
        }
      }
    }

    const is3v3 = event.event_type === 'tournament' && (event.tournament_format || '') === '3v3';
    const resolvedTeamId = !is3v3
      ? (existing?.team_id || null)
      : (options.team_id !== undefined ? (String(options.team_id || '').trim().replace(/\s+/g, ' ').slice(0, 30) || null) : (existing?.team_id || null));

    const canSetHealer = Boolean(options.allowHealerOverride) || (!existing?.role_confirmed && !bracketStarted);
    let resolvedIsHealer;
    if (!is3v3 || !canSetHealer) {
      resolvedIsHealer = undefined;
    } else if (options.is_healer !== undefined) {
      resolvedIsHealer = (options.is_healer === true || options.is_healer === 1 || options.is_healer === '1') ? 1 : 0;
    } else if (roleSelected) {
      resolvedIsHealer = isHealerRoleName(roleSelected) ? 1 : 0;
    } else {
      resolvedIsHealer = undefined;
    }

    const isHealerVal = resolvedIsHealer !== undefined ? resolvedIsHealer : null;
    const roleConfirmedVal = options.role_confirmed !== undefined ? (options.role_confirmed ? 1 : 0) : null;
    const checkedInVal = options.checked_in !== undefined ? (options.checked_in ? 1 : 0) : null;
    const noteVal = options.note !== undefined ? String(options.note ?? '') : null;

    db.prepare(`
      INSERT INTO event_participants (id, event_id, user_id, username, status, role_selected, timestamp, approval_status, check_in_time, team_id, is_healer, role_confirmed, checked_in, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), COALESCE(?, 0), COALESCE(?, 1), COALESCE(?, ''))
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
        checked_in = CASE WHEN ? IS NOT NULL THEN ? ELSE event_participants.checked_in END,
        note = CASE WHEN ? IS NOT NULL THEN ? ELSE event_participants.note END
    `).run(
      rowId,
      eventId,
      String(userId),
      options.username || 'Member',
      finalStatus,
      roleSelected,
      // The queue is ordered by this time: changing a note or an answer must not
      // send somebody to the back of the waitlist.
      existing?.status === finalStatus && existing.timestamp ? existing.timestamp : now,
      approvalStatus,
      options.check_in_time || null,
      resolvedTeamId,
      isHealerVal,
      roleConfirmedVal,
      checkedInVal,
      noteVal,
      isHealerVal, isHealerVal,
      roleConfirmedVal, roleConfirmedVal,
      checkedInVal, checkedInVal,
      noteVal, noteVal
    );

    // Leaving, or changing to another role, frees a place for the waitlist.
    const freedApprovedSeat = Boolean(
      existing &&
      existing.status === 'accepted' &&
      (existing.approval_status || 'approved') === 'approved' &&
      (finalStatus !== 'accepted' || (existing.role_selected || null) !== roleSelected)
    );
    const promoted = freedApprovedSeat ? promoteFromWaitlistInTx(eventId) : null;

    return { ok: true, status: finalStatus, approval_status: approvalStatus, promoted, existing, event };
  })();

  if (outcome.ok) {
    markTableDirty('event_participants');
    const discordName = options.discord_username !== undefined ? options.discord_username : (options.username || '');
    upsertDiscordUser(String(userId), discordName, options.ign || '', options.game_uid || '');
    triggerAsyncTursoSync();
  }
  return outcome;
}

export function cancelParticipantTx(eventId, userId) {
  const outcome = db.transaction(() => {
    const event = db.prepare(`SELECT * FROM events WHERE id = ?`).get(eventId);
    if (!event) return { ok: false, code: 'not_found', statusCode: 404, error: 'Event not found' };
    if (event.status === 'completed' || event.status === 'cancelled' || event.status === 'deleted') {
      return { ok: false, code: 'closed', statusCode: 400, error: `This event is ${event.status}. Registration cannot be cancelled.` };
    }

    const rowId = `${eventId}_${userId}`;
    const existing = db.prepare(`SELECT * FROM event_participants WHERE id = ?`).get(rowId) || null;
    if (existing && event.event_type === 'tournament' && isBracketStartedInTx(eventId)) {
      // The bracket knows this player. Without the row they would be paired
      // again in every later round; marked absent they are left out.
      db.prepare(`UPDATE event_participants SET status = 'absent' WHERE id = ?`).run(rowId);
    } else if (existing) {
      db.prepare(`DELETE FROM event_participants WHERE id = ?`).run(rowId);
    }

    const freedApprovedSeat = Boolean(
      existing &&
      existing.status === 'accepted' &&
      (existing.approval_status || 'approved') === 'approved'
    );
    const promoted = freedApprovedSeat ? promoteFromWaitlistInTx(eventId) : null;
    return { ok: true, removed: existing, promoted, event };
  })();

  if (outcome.ok && (outcome.removed || outcome.promoted)) {
    markTableDirty('event_participants');
    triggerAsyncTursoSync();
  }
  return outcome;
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
  } catch {}
};

export function logRoleChange(eventId, userId, originalRole, finalRole, changedBy) {
  try {
    ensureRoleAuditTable();
    const id = `audit_${eventId}_${userId}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    db.prepare(`
      INSERT INTO event_role_audit_logs (id, event_id, user_id, original_role, final_role, changed_by, changed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, eventId, userId, String(originalRole), String(finalRole), changedBy, Date.now());
    markTableDirty('event_role_audit_logs');
  } catch (err) {
    console.error('❌ Failed to log role change audit:', err);
  }
}

export function getRoleAuditLogs(eventId) {
  try {
    ensureRoleAuditTable();
    return db.prepare(`SELECT * FROM event_role_audit_logs WHERE event_id = ? ORDER BY changed_at DESC`).all(eventId);
  } catch {
    return [];
  }
}

// Generic organizer action log (restart, end, no-contest, re-open, draws).
// Kept local-only like the role audit table so older replicas never see an
// unknown synced table.
const ensureEventAuditTable = () => {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS event_audit_logs (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        actor_id TEXT,
        actor_name TEXT,
        action TEXT NOT NULL,
        detail TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_event_audit_event ON event_audit_logs(event_id);
    `);
  } catch {}
};

export function logEventAction(eventId, actor, action, detail = '') {
  try {
    ensureEventAuditTable();
    const id = `event_audit_${eventId}_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    db.prepare(`
      INSERT INTO event_audit_logs (id, event_id, actor_id, actor_name, action, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      eventId,
      String(actor?.id || actor?.userId || ''),
      String(actor?.name || actor?.username || 'Host/Admin'),
      String(action || 'action'),
      String(detail || ''),
      Date.now()
    );
    markTableDirty('event_audit_logs');
  } catch (err) {
    console.error('❌ Failed to log event action:', err.message);
  }
}

export function getEventAuditLogs(eventId, limit = 40) {
  try {
    ensureEventAuditTable();
    return db.prepare(`SELECT * FROM event_audit_logs WHERE event_id = ? ORDER BY created_at DESC LIMIT ?`).all(eventId, limit);
  } catch {
    return [];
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
  markTableDirty('event_participants');
  const id = `${eventId}_${userId}`;
  const stmt = db.prepare(`DELETE FROM event_participants WHERE id = ?`);
  stmt.run(id);
}

export function updateParticipantApproval(eventId, userId, approvalStatus, checkInTime) {
  markTableDirty('event_participants');
  const id = `${eventId}_${userId}`;
  // G14: undefined preserves the stored timestamp; explicit null clears it.
  if (checkInTime === undefined) {
    const stmt = db.prepare(`UPDATE event_participants SET approval_status = ? WHERE id = ?`);
    stmt.run(approvalStatus, id);
  } else {
    const stmt = db.prepare(`UPDATE event_participants SET approval_status = ?, check_in_time = ?, checked_in = ? WHERE id = ?`);
    // 3v3 teams are built from checked_in, so both fields must agree.
    stmt.run(approvalStatus, checkInTime, checkInTime ? 1 : 0, id);
  }
}

export function promoteFromWaitlist(eventId) {
  const promoted = db.transaction(() => promoteFromWaitlistInTx(eventId))();
  if (promoted) {
    markTableDirty('event_participants');
    triggerAsyncTursoSync();
  }
  return promoted;
}

/**
 * Gives every free place to the waitlist, e.g. after the limit was raised, a
 * paused event went on or someone was turned down. Returns who moved up.
 */
export function fillFromWaitlist(eventId) {
  const promoted = db.transaction(() => {
    const event = db.prepare(`SELECT max_participants FROM events WHERE id = ?`).get(eventId);
    const max = Number(event?.max_participants) || 0;
    // People who still need approval do not take a seat, so count the places.
    const free = max > 0 ? max - takenSeatsInTx(eventId) : Infinity;
    const moved = [];
    while (moved.length < free) {
      const next = promoteFromWaitlistInTx(eventId);
      if (!next) break;
      moved.push(next);
    }
    return moved;
  })();
  if (promoted.length > 0) {
    markTableDirty('event_participants');
    triggerAsyncTursoSync();
  }
  return promoted;
}

/**
 * Is there room to approve this player? People who wait for approval are not
 * counted in the limit, so without this check a leader could overfill the event.
 */
export function approvalBlockedReason(eventId, userId) {
  const event = db.prepare(`SELECT * FROM events WHERE id = ?`).get(eventId);
  const row = db.prepare(`SELECT * FROM event_participants WHERE id = ?`).get(`${eventId}_${userId}`);
  if (!event || !row || row.status !== 'accepted' || (row.approval_status || 'approved') === 'approved') return null;
  const max = Number(event.max_participants) || 0;
  if (max > 0 && takenSeatsInTx(eventId, userId) >= max) {
    return `This event is full (${max} of ${max}). Raise the limit or remove someone first.`;
  }
  if (row.role_selected) {
    const role = db.prepare(`SELECT max_slots FROM event_event_roles WHERE event_id = ? AND name = ?`).get(eventId, row.role_selected);
    const slots = parseInt(role?.max_slots, 10) || 0;
    if (slots > 0 && takenSeatsInTx(eventId, userId, row.role_selected) >= slots) {
      return `All ${slots} places for ${row.role_selected} are taken. Raise the limit for this role or remove someone first.`;
    }
  }
  return null;
}



export function saveCustomField(fieldData) {
  markTableDirty('event_custom_fields');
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
    WHERE event_custom_fields.event_id = excluded.event_id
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
    options: safeJsonParse(r.options_json, []),
    validation_rules: safeJsonParse(r.validation_rules_json, {})
  }));
}

export function saveCustomFieldsBatch(eventId, fieldsArr) {
  markTableDirty('event_custom_fields');
  db.transaction(() => {
    // An id is only kept when it already belongs to this event. Ids come from
    // the browser: one of another event would overwrite that event's field, and
    // a reused one would show old answers under a new question.
    const known = new Set(db.prepare(`SELECT id FROM event_custom_fields WHERE event_id = ?`).all(eventId).map(r => String(r.id)));
    db.prepare(`DELETE FROM event_custom_fields WHERE event_id = ?`).run(eventId);
    for (let i = 0; i < fieldsArr.length; i++) {
      const f = fieldsArr[i];
      const keepsId = f.id && known.delete(String(f.id));
      saveCustomField({
        id: keepsId ? f.id : `${eventId}_field_${randomUUID().slice(0, 8)}`,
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
  markTableDirty('event_custom_fields');
  db.prepare(`DELETE FROM event_custom_fields WHERE id = ?`).run(fieldId);
}



export function saveFormResponse(responseData) {
  markTableDirty('event_form_responses');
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



export function saveTeam(teamData) {
  markTableDirty('event_teams');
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



export function saveReminder(reminderData) {
  markTableDirty('event_reminders');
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

export function getEventReminders(eventId) {
  const stmt = db.prepare(`SELECT id, event_id, remind_at, target_role_id, status, created_at FROM event_reminders WHERE event_id = ? ORDER BY remind_at ASC, created_at ASC, id ASC`);
  return stmt.all(eventId);
}

export function replacePendingEventReminders(eventId, rows = []) {
  markTableDirty('event_reminders');
  const list = Array.isArray(rows) ? rows : [];
  db.transaction(() => {
    db.prepare(`DELETE FROM event_reminders WHERE event_id = ? AND status = 'pending'`).run(eventId);
    const insert = db.prepare(`
      INSERT INTO event_reminders (id, event_id, remind_at, target_role_id, status, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?)
    `);
    const now = Date.now();
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      insert.run(
        r.id || `${eventId}_rem_${now}_${i}`,
        eventId,
        Number(r.remind_at),
        r.target_role_id || null,
        r.created_at || now
      );
    }
  })();
}

export function getPendingReminders() {
  const stmt = db.prepare(`SELECT * FROM event_reminders WHERE status = 'pending' AND remind_at <= ?`);
  return stmt.all(Date.now());
}

/** Marks a pending reminder as sent. Returns false when another run already took it. */
export function claimReminder(reminderId) {
  const info = db.prepare(`UPDATE event_reminders SET status = 'sent' WHERE id = ? AND status = 'pending'`).run(reminderId);
  if (info.changes > 0) markTableDirty('event_reminders');
  return info.changes > 0;
}

/** Puts a claimed reminder back when it could not be delivered. */
export function releaseReminder(reminderId) {
  db.prepare(`UPDATE event_reminders SET status = 'pending' WHERE id = ?`).run(reminderId);
  markTableDirty('event_reminders');
}

export function markReminderSent(reminderId) {
  markTableDirty('event_reminders');
  db.prepare(`UPDATE event_reminders SET status = 'sent' WHERE id = ?`).run(reminderId);
}



export function saveTemplate(templateData) {
  markTableDirty('event_templates');
  const stmt = db.prepare(`
    INSERT INTO event_templates (id, guild_id, name, roles_json, layout_config, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      roles_json = excluded.roles_json,
      layout_config = excluded.layout_config
    WHERE event_templates.guild_id = excluded.guild_id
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
    roles: safeJsonParse(r.roles_json, []),
    layout_config: safeJsonParse(r.layout_config, {})
  }));
}

export function getTemplate(templateId) {
  const stmt = db.prepare(`SELECT * FROM event_templates WHERE id = ?`);
  const row = stmt.get(templateId);
  if (!row) return null;
  return {
    ...row,
    roles: safeJsonParse(row.roles_json, []),
    layout_config: safeJsonParse(row.layout_config, {})
  };
}

export function saveGuildSettings(guildId, settings) {
  markTableDirty('event_settings');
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
  return safeJsonParse(row.settings_json, {});
}



export function addTournamentJudge(eventId, userId, assignedBy) {
  markTableDirty('tournament_judges');
  const stmt = db.prepare(`
    INSERT INTO tournament_judges (event_id, user_id, assigned_by, created_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(event_id, user_id) DO NOTHING
  `);
  stmt.run(eventId, userId, assignedBy, Date.now());
  triggerAsyncTursoSync();
}

export function removeTournamentJudge(eventId, userId) {
  markTableDirty('tournament_judges');
  const info = db.prepare(`DELETE FROM tournament_judges WHERE event_id = ? AND user_id = ?`).run(eventId, userId);
  triggerAsyncTursoSync();
  return info.changes > 0;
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
  markTableDirty('tournament_matches');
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
      try { db.exec("ALTER TABLE tournament_matches ADD COLUMN cooldown_until INTEGER DEFAULT 0;"); } catch {}
      try { db.exec("ALTER TABLE tournament_matches ADD COLUMN is_placement_match INTEGER DEFAULT 0;"); } catch {}
      doInsert();
    } else {
      throw err;
    }
  }

  triggerAsyncTursoSync();
}

export function clearPlacementMatches(eventId) {
  markTableDirty('tournament_matches');
  markTableDirty('event_participants');
  try {
    db.transaction(() => {
      db.prepare(`DELETE FROM tournament_matches WHERE event_id = ? AND is_placement_match = 1`).run(eventId);
      db.prepare(`UPDATE event_participants SET final_placement = 0 WHERE event_id = ?`).run(eventId);
    })();
    triggerAsyncTursoSync();
  } catch (err) {
    console.error('❌ Failed to clear placement matches:', err);
  }
}

export function updateParticipantPlacement(eventId, userId, placementRank) {
  markTableDirty('event_participants');
  try { db.exec("ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0;"); } catch {}
  try {
    const stmt = db.prepare(`UPDATE event_participants SET final_placement = ? WHERE event_id = ? AND user_id = ?`);
    stmt.run(placementRank, eventId, userId);
    triggerAsyncTursoSync();
  } catch (err) {
    console.error('❌ Failed to update participant placement:', err);
  }
}

export function updateParticipantStatus(eventId, userId, status) {
  markTableDirty('event_participants');
  try {
    const stmt = db.prepare(`UPDATE event_participants SET status = ? WHERE event_id = ? AND user_id = ?`);
    stmt.run(status, eventId, userId);
    triggerAsyncTursoSync();
  } catch (err) {
    console.error('❌ Failed to update participant status:', err);
  }
}

export function updateMatchCooldown(matchId, cooldownUntil = 0, eventId = null) {
  try {
    const info = eventId !== null && eventId !== undefined
      ? db.prepare(`UPDATE tournament_matches SET cooldown_until = ?, updated_at = ? WHERE id = ? AND event_id = ?`).run(cooldownUntil, Date.now(), matchId, eventId)
      : db.prepare(`UPDATE tournament_matches SET cooldown_until = ?, updated_at = ? WHERE id = ?`).run(cooldownUntil, Date.now(), matchId);
    if (info.changes > 0) {
      markTableDirty('tournament_matches');
      triggerAsyncTursoSync();
    }
    return info.changes;
  } catch (err) {
    console.error('❌ Failed to update match cooldown:', err);
    return 0;
  }
}

export function getTournamentMatches(eventId) {
  const stmt = db.prepare(`SELECT * FROM tournament_matches WHERE event_id = ? ORDER BY match_number ASC`);
  const rows = stmt.all(eventId);
  return rows.map(r => ({
    ...r,
    player_ids: safeJsonParse(r.player_ids_json || '[]', [])
  }));
}

export function updateMatchWinner(matchId, winnerId, declaredBy) {
  const stmt = db.prepare(`
    UPDATE tournament_matches SET winner_id = ?, status = 'completed', declared_by = ?, updated_at = ? WHERE id = ? AND status = 'pending'
  `);
  const info = stmt.run(winnerId, declaredBy, Date.now(), matchId);
  if (info.changes > 0) {
    markTableDirty('tournament_matches');
    triggerAsyncTursoSync();
  }
  return info.changes;
}

export function cancelTournamentMatch(matchId, declaredBy) {
  const stmt = db.prepare(`
    UPDATE tournament_matches SET winner_id = NULL, status = 'cancelled', declared_by = ?, updated_at = ? WHERE id = ? AND status = 'pending'
  `);
  const info = stmt.run(declaredBy, Date.now(), matchId);
  if (info.changes > 0) {
    markTableDirty('tournament_matches');
    triggerAsyncTursoSync();
  }
  return info.changes;
}

export function resetMatchWinner(matchId) {
  markTableDirty('tournament_matches');
  const stmt = db.prepare(`
    UPDATE tournament_matches SET winner_id = NULL, status = 'pending', declared_by = NULL, updated_at = ? WHERE id = ?
  `);
  stmt.run(Date.now(), matchId);
  triggerAsyncTursoSync();
}

export function clearTournamentMatches(eventId) {
  markTableDirty('tournament_matches');
  markTableDirty('event_participants');
  db.transaction(() => {
    db.prepare(`DELETE FROM tournament_matches WHERE event_id = ?`).run(eventId);
    db.prepare(`UPDATE event_participants SET final_placement = 0 WHERE event_id = ?`).run(eventId);
  })();
  triggerAsyncTursoSync();
}

export function clearTournamentMatchesFromRound(eventId, roundNum) {
  markTableDirty('tournament_matches');
  const stmt = db.prepare(`DELETE FROM tournament_matches WHERE event_id = ? AND round >= ?`);
  stmt.run(eventId, roundNum);
  triggerAsyncTursoSync();
}





function mergeDiscordUser(existing, username, ign, gameUid, avatarUrl) {
  const prev = existing || {};
  return {
    username: username || prev.username || '',
    ign: ign || prev.ign || '',
    game_uid: gameUid || prev.game_uid || '',
    avatar_url: avatarUrl || prev.avatar_url || ''
  };
}

function discordUserRowUnchanged(existing, next) {
  if (!existing) return false;
  return (existing.username || '') === next.username
    && (existing.ign || '') === next.ign
    && (existing.game_uid || '') === next.game_uid
    && (existing.avatar_url || '') === next.avatar_url;
}

export function upsertDiscordUsers(entries = []) {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  try {
    const now = Date.now();
    let changed = 0;
    db.transaction(() => {
      const selectStmt = db.prepare(
        `SELECT username, ign, game_uid, avatar_url FROM discord_users WHERE user_id = ?`
      );
      const upsertStmt = db.prepare(`
        INSERT INTO discord_users (user_id, username, ign, game_uid, avatar_url, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          username   = excluded.username,
          ign        = excluded.ign,
          game_uid   = excluded.game_uid,
          avatar_url = excluded.avatar_url,
          updated_at = excluded.updated_at
      `);
      for (const e of entries) {
        const userId = e && (e.userId ?? e.user_id);
        if (!userId) continue;
        const existing = selectStmt.get(userId) || null;
        const next = mergeDiscordUser(
          existing,
          e.username || '',
          e.ign || '',
          e.gameUid ?? e.game_uid ?? '',
          e.avatarUrl ?? e.avatar_url ?? ''
        );
        if (discordUserRowUnchanged(existing, next)) continue;
        upsertStmt.run(userId, next.username, next.ign, next.game_uid, next.avatar_url, now);
        changed++;
      }
    })();
    if (changed > 0) {
      markTableDirty('discord_users');
    }
    return changed;
  } catch (e) {
    if (!e.message.includes('no such table')) {
      console.warn('[discord_users] upsert error:', e.message);
    }
    return 0;
  }
}

export function upsertDiscordUser(userId, username, ign = '', gameUid = '', avatarUrl = '') {
  if (!userId) return false;
  return upsertDiscordUsers([{ userId, username, ign, gameUid, avatarUrl }]) > 0;
}

export function getDiscordUser(userId) {
  if (!userId) return null;
  try {
    return db.prepare(`SELECT * FROM discord_users WHERE user_id = ?`).get(userId) || null;
  } catch (e) { return null; }
}





export function getDiscordUsersMap(userIds) {
  const map = new Map();
  if (!userIds || userIds.length === 0) return map;
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (uniqueIds.length === 0) return map;
  try {
    const placeholders = uniqueIds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT * FROM discord_users WHERE user_id IN (${placeholders})`).all(...uniqueIds);
    for (const row of rows) map.set(row.user_id, row);
  } catch (e) {  }
  return map;
}





export function backfillDiscordUsersFromProfiles() {
  try {

    const profiles = db.prepare(`
      SELECT user_id, username, json_extract(profile_data, '$.game_username') as ign, json_extract(profile_data, '$.game_uid') as uid
      FROM profiles
    `).all();

    const upsertStmt = db.prepare(`
      INSERT INTO discord_users (user_id, username, ign, game_uid, avatar_url, updated_at)
      VALUES (?, ?, ?, ?, '', ?)
      ON CONFLICT(user_id) DO UPDATE SET
        username   = CASE WHEN excluded.username != '' THEN excluded.username ELSE discord_users.username END,
        ign        = CASE WHEN excluded.ign != '' THEN excluded.ign ELSE discord_users.ign END,
        game_uid   = CASE WHEN excluded.game_uid != '' THEN excluded.game_uid ELSE discord_users.game_uid END,
        updated_at = excluded.updated_at
      WHERE (excluded.username != '' AND excluded.username IS NOT discord_users.username)
         OR (excluded.ign != '' AND excluded.ign IS NOT discord_users.ign)
         OR (excluded.game_uid != '' AND excluded.game_uid IS NOT discord_users.game_uid)
    `);

    const now = Date.now();
    let changed = 0;
    for (const p of profiles) {
      try {
        const info = upsertStmt.run(p.user_id, p.username || '', p.ign || '', p.uid || '', now);
        if (info?.changes > 0) changed++;
      } catch {}
    }


    const participants = db.prepare(`
      SELECT DISTINCT user_id, username FROM event_participants
      WHERE user_id NOT IN (SELECT user_id FROM discord_users)
    `).all();

    for (const p of participants) {
      try {
        const info = upsertStmt.run(p.user_id, p.username || '', '', '', now);
        if (info?.changes > 0) changed++;
      } catch {}
    }

    if (changed > 0) {
      markTableDirty('discord_users');
    }
    console.log(`[discord_users] Backfill complete: ${profiles.length} profiles, ${participants.length} new participants indexed.`);
  } catch (e) {
    if (!e.message.includes('no such table')) {
      console.warn('[discord_users] Backfill warning:', e.message);
    }
  }
}


const discordBackfillTimer = setTimeout(() => {
  backfillDiscordUsersFromProfiles();
  repairSeriesEventRoles().catch(err => console.warn('[eventsDb] Series role repair failed:', err.message));
}, 15000);
discordBackfillTimer.unref?.();













export async function repairSeriesEventRoles() {
  const { getEventRoles, saveEventRolesBatch, saveEventRole } = await import('./eventRolesDb.js');
  try {



    const rows = db.prepare(`
      SELECT id, series_id, recurrence_type, start_time, timestamp
      FROM events
      WHERE recurrence_type IS NOT NULL AND recurrence_type != 'none'
    `).all();
    if (!rows || rows.length === 0) return;




    const validStickerIds = new Set(
      db.prepare('SELECT id FROM custom_stickers').all().map(r => r.id)
    );
    const isDanglingSticker = (emoji) => {
      if (!emoji || !String(emoji).startsWith('/api/stickers/')) return false;
      const id = String(emoji).split('/')[3] || '';
      return !validStickerIds.has(id);
    };







    const emojiByName = new Map();
    const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    try {
      for (const tpl of db.prepare('SELECT roles_json FROM event_templates').all()) {
        let roles = [];
        try { roles = JSON.parse(tpl.roles_json || '[]'); } catch {}
        for (const r of roles) {
          if (r && r.name && r.emoji && /^https?:\/\//.test(r.emoji) && !emojiByName.has(slugify(r.name))) {
            emojiByName.set(slugify(r.name), r.emoji);
          }
        }
      }
      for (const s of db.prepare("SELECT name, image_url FROM custom_stickers WHERE kind = 'emoji'").all()) {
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
        const roles = getEventRoles(m.id);
        if (roles && roles.length > 0) {
          referenceRoles = roles;
          break;
        }
      }
      if (!referenceRoles) continue;
      const refByName = new Map(referenceRoles.map(r => [String(r.name || '').trim().toLowerCase(), r]));

      for (const m of members) {
        const roles = getEventRoles(m.id);
        if (!roles || roles.length === 0) {
          saveEventRolesBatch(m.id, referenceRoles);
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
            saveEventRole({ ...role, emoji: replacement });
            emojiFixed++;
          }
        }
      }
    }
    if (fixed > 0) {
      console.log(`[eventsDb] Series role repair: synced roles to ${fixed} session(s).`);
    }
    if (emojiFixed > 0) {
      console.log(`[eventsDb] Series role repair: fixed ${emojiFixed} dangling sticker icon(s).`);
    }
  } catch (err) {
    console.warn('[eventsDb] Series role repair skipped:', err.message);
  }
}

export async function cloneEventMetadata(oldEventId, newEventId) {
  try {
    const customFields = getCustomFields(oldEventId);
    for (let i = 0; i < customFields.length; i++) {
      const field = customFields[i];
      saveCustomField({
        id: `${newEventId}_cf_${Math.random().toString(36).substring(2, 7)}`,
        event_id: newEventId,
        field_key: field.field_key || `field_${i}`,
        label: field.label,
        field_type: field.field_type,
        options: field.options,
        required: field.required,
        validation_rules: field.validation_rules || {},
        order_index: field.order_index ?? i
      });
    }
  } catch (err) {
    console.error(`⚠️ [eventsDb] Failed to clone custom fields from ${oldEventId} to ${newEventId}:`, err.message);
  }

  try {
    for (const userId of getTournamentJudges(oldEventId)) {
      addTournamentJudge(newEventId, userId, 'series');
    }
  } catch (err) {
    console.error(`⚠️ [eventsDb] Failed to clone judges from ${oldEventId} to ${newEventId}:`, err.message);
  }

  try {
    const { getEventRoles, saveEventRolesBatch } = await import('./eventRolesDb.js');
    const roles = getEventRoles(oldEventId);
    if (roles && roles.length > 0) {
      saveEventRolesBatch(newEventId, roles);
    }
  } catch (err) {
    console.error(`⚠️ [eventsDb] Failed to clone roles from ${oldEventId} to ${newEventId}:`, err.message);
  }
}
