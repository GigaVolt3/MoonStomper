import { randomUUID, createHash } from 'node:crypto';
import { db } from './memoryDb.js';
import { markTableDirty } from './githubDbSync.js';
import { computeWeeklyConsensus } from '../services/guildActivityConsensus.js';
import { getSubmissionWindow, isSubmissionOpenAt, shiftWeekKey, submissionWeekAt, activityTargetWeek, getSubmissionDeadline } from '../services/rewardEngine.js';
import { saveWeeklyConsensusRows, lockWeeklySnapshot, hasLockedSnapshot } from './rewardDb.js';
import { getBasicMetadataList } from './db.js';
import { readGuildActivityImage } from '../services/guildActivityImageStore.js';
import { matchRegisteredName } from '../services/guildActivityExtractor.js';

// Global IGN registry from registered MoonStomper profiles.
// Entries: {userId (Discord), name (IGN), uid (game UID when registered)}.
export function getGlobalIgnRegistry() {
  try {
    const rows = getBasicMetadataList() || [];
    return rows
      .filter((r) => r.game_username && String(r.game_username).trim() !== '')
      .map((r) => ({
        userId: String(r.user_id),
        name: String(r.game_username),
        uid: r.game_uid ? String(r.game_uid).replace(/[^0-9]/g, '') || null : null,
      }));
  } catch {
    return [];
  }
}

function dirty(...tables) {
  for (const t of tables) {
    try { markTableDirty(t); } catch {}
  }
}

function parseJson(text, fallback) {
  if (text === null || text === undefined) return fallback;
  if (typeof text === 'object') return text;
  try { return JSON.parse(text); } catch { return fallback; }
}

function auditReport({ guildId, reportId, actorId, actorRole = 'admin', action, reason = null, metadata = null }) {
  db.prepare(`
    INSERT INTO reward_audit_log (
      id, guild_id, campaign_id, reward_item_id, claim_id, report_id,
      actor_id, actor_role, action, target_user_id,
      before_status, after_status, reason, metadata_json, created_at
    ) VALUES (?, ?, NULL, NULL, NULL, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)
  `).run(randomUUID(), guildId, reportId, actorId, actorRole, action, reason, metadata ? JSON.stringify(metadata) : null, Date.now());
}

export function findReportByHash(guildId, imageSha256) {
  if (!imageSha256) return null;
  return db.prepare(`
    SELECT * FROM guild_activity_reports
    WHERE guild_id = ? AND image_sha256 = ? AND status NOT IN ('withdrawn', 'rejected')
    ORDER BY created_at ASC LIMIT 1
  `).get(guildId, imageSha256) || null;
}

// Fingerprint of what a screenshot says (not its bytes), so a re-encoded,
// resized or re-screenshotted copy of the same table is still caught.
export function contentFingerprint(rows) {
  const parts = (rows || [])
    .map((r) => [
      String(r.matched_uid || r.name_raw || '').trim().toLowerCase(),
      r.activity_value ?? r.last_week_activity ?? r.weekly_activity_table ?? '',
      r.hero_realm_clears ?? '',
      r.level ?? '',
    ].join('|'))
    .filter((p) => p.replace(/\|/g, '') !== '')
    .sort();
  if (parts.length < 4) return null;
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}

// Same table content already on file for this week (any submitter).
export function findReportByContent(guildId, weekKey, fingerprint, excludeId = null) {
  if (!fingerprint) return null;
  const candidates = db.prepare(`
    SELECT * FROM guild_activity_reports
    WHERE guild_id = ? AND week_key = ? AND id != ?
      AND status IN ('awaiting_confirm', 'flagged', 'accepted')
    ORDER BY created_at ASC
  `).all(guildId, weekKey, excludeId || '');
  for (const rep of candidates) {
    const rows = db.prepare('SELECT * FROM guild_activity_report_rows WHERE report_id = ?').all(rep.id);
    if (contentFingerprint(rows) === fingerprint) return rep;
  }
  return null;
}

export function createPendingReport({ guildId, weekKey, submittedBy, source = 'website', claimedIgn = null, claimedUid = null, imageSha256 = null, imageStorageRef = null }) {
  const id = randomUUID();
  const now = Date.now();
  db.prepare(`
    INSERT INTO guild_activity_reports (
      id, guild_id, week_key, submitted_by, source, processing_location, trust_level,
      image_sha256, image_storage_ref, verification_json, status, created_at
    ) VALUES (?, ?, ?, ?, ?, 'server', 'server_extracted', ?, ?, ?, 'queued', ?)
  `).run(
    id, guildId, weekKey, submittedBy || null, source, imageSha256, imageStorageRef,
    JSON.stringify({ status: 'pending', claimed_ign: claimedIgn, claimed_uid: claimedUid }),
    now,
  );
  dirty('guild_activity_reports');
  return id;
}

function insertReportRows(reportId, guildId, weekKey, rows) {
  const stmt = db.prepare(`
    INSERT INTO guild_activity_report_rows (
      id, report_id, guild_id, week_key, row_index, name_raw, matched_user_id,
      matched_uid, name_match_confidence, position, level, online_status,
      online_raw, activity_kind, activity_value, last_week_activity,
      weekly_activity_table, hero_realm_clears, is_selected, card_json,
      confidence_json, flags_json, debug_tokens_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const r of rows || []) {
    stmt.run(
      randomUUID(), reportId, guildId, weekKey, r.row_index ?? 0,
      r.name_raw || null, r.matched_user_id || null, r.matched_uid || null,
      r.name_match_confidence ?? null, r.position || null, r.level ?? null,
      r.online_status || null, r.online_raw || null, r.activity_kind || null,
      r.activity_value ?? null, r.last_week_activity ?? null,
      r.weekly_activity_table ?? null, r.hero_realm_clears ?? null,
      r.is_selected ? 1 : 0,
      r.card ? JSON.stringify(r.card) : null,
      r.confidence ? JSON.stringify(r.confidence) : null,
      JSON.stringify(r.flags || []),
      r.debug_tokens ? JSON.stringify(r.debug_tokens) : null,
    );
  }
}

export function saveExtractorReport(report, { guildId, submittedBy = null, source = null, imageStorageRef = null, status = 'awaiting_confirm', existingId = null } = {}) {
  const duplicate = !existingId && report.image_sha256
    ? findReportByHash(guildId, report.image_sha256)
    : null;
  if (duplicate) return { reportId: duplicate.id, duplicate: true };

  const reportId = existingId || randomUUID();
  const now = Date.now();
  const clientRead = report.trust_level === 'client_extracted' || report.processing_location === 'client';
  const ownerId = report.submitted_by || submittedBy;
  // Rows about other players in a device-read report are only hints.
  const rows = (report.rows || []).map((r) => {
    if (!clientRead || !r || typeof r !== 'object') return r;
    const own = ownerId && r.matched_user_id && String(r.matched_user_id) === String(ownerId);
    if (own) return r;
    const flags = Array.isArray(r.flags) ? r.flags : [];
    return flags.includes('client_only_source') ? r : { ...r, flags: [...flags, 'client_only_source'] };
  });
  const confVals = rows.map((r) => r.confidence?.activity).filter((v) => Number.isFinite(v));
  const overallConfidence = confVals.length
    ? Math.round(confVals.reduce((s, v) => s + v, 0) / confVals.length)
    : null;
  // An update keeps the week the pending report was created in.
  const existingWeek = existingId ? getReport(reportId, guildId)?.week_key : null;
  const effectiveWeek = existingWeek || report.week_key;
  db.transaction(() => {
    if (existingId) {
      db.prepare(`
        UPDATE guild_activity_reports SET
          submitted_by = COALESCE(?, submitted_by), source = ?,
          processing_location = ?, trust_level = ?,
          extractor_engine = ?, extractor_version = ?, template_profile = ?,
          image_sha256 = ?, image_storage_ref = COALESCE(?, image_storage_ref),
          raw_extraction_json = ?, overall_confidence = ?, verification_json = ?,
          status = ?, supersedes_report_id = ?
        WHERE id = ? AND guild_id = ?
      `).run(
        submittedBy, source || report.source || 'website',
        report.processing_location || 'server', report.trust_level || 'server_extracted',
        report.extractor?.engine || null, report.extractor?.version || null,
        report.extractor?.template_profile || null,
        report.image_sha256, imageStorageRef,
        JSON.stringify({ ...report, rows, week_key: effectiveWeek }), overallConfidence,
        report.verification ? JSON.stringify(report.verification) : null,
        status, report.supersedes_report_id || null,
        reportId, guildId,
      );
      db.prepare('DELETE FROM guild_activity_report_rows WHERE report_id = ?').run(reportId);
    } else {
      db.prepare(`
        INSERT INTO guild_activity_reports (
          id, guild_id, week_key, submitted_by, source, processing_location, trust_level,
          extractor_engine, extractor_version, template_profile, image_sha256,
          image_storage_ref, raw_extraction_json, overall_confidence,
          verification_json, status, supersedes_report_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        reportId, guildId, report.week_key, submittedBy, source || report.source || 'website',
        report.processing_location || 'server', report.trust_level || 'server_extracted',
        report.extractor?.engine || null, report.extractor?.version || null,
        report.extractor?.template_profile || null,
        report.image_sha256, imageStorageRef,
        JSON.stringify({ ...report, rows }), overallConfidence,
        report.verification ? JSON.stringify(report.verification) : null,
        status, report.supersedes_report_id || null, now,
      );
    }
    insertReportRows(reportId, guildId, effectiveWeek, rows);
  })();
  dirty('guild_activity_reports', 'guild_activity_report_rows');
  return { reportId, duplicate: false };
}

export function saveClientReport({
  guildId, weekKey, submittedBy, source = 'app', extraction, imageSha256, imageStorageRef = null, status = 'awaiting_confirm',
}) {
  // Client-extracted (app/exe): server stores + validates, never OCRs.
  // Hash binding is the caller's proof extraction came from this image.
  if (!extraction || !Array.isArray(extraction.rows) || !extraction.rows.length) {
    const err = new Error('extraction.rows required');
    err.code = 'VALIDATION_FAILED';
    throw err;
  }
  if (!imageSha256 || (extraction.image_sha256 && extraction.image_sha256 !== imageSha256)) {
    const err = new Error('extraction image hash does not match uploaded image');
    err.code = 'HASH_MISMATCH';
    throw err;
  }
  // Client rows are untrusted: validate shapes/ranges, ignore any client
  // matched identity, and re-match names against the registry here.
  const registry = getGlobalIgnRegistry();
  const numericOk = (v, max) => v === null || v === undefined || (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= max);
  const rows = extraction.rows.map((r, i) => {
    if (!r || typeof r !== 'object' || typeof r.name_raw !== 'string' || !r.name_raw.trim() || r.name_raw.length > 80) {
      const err = new Error(`extraction row ${i} needs a name`);
      err.code = 'VALIDATION_FAILED';
      throw err;
    }
    for (const [field, max] of [['activity_value', 10000000], ['last_week_activity', 10000000], ['weekly_activity_table', 10000000], ['hero_realm_clears', 1000000], ['level', 10000]]) {
      if (!numericOk(r[field], max)) {
        const err = new Error(`extraction row ${i} field ${field} is out of range`);
        err.code = 'VALIDATION_FAILED';
        throw err;
      }
    }
    const m = matchRegisteredName(r.name_raw, registry);
    return {
      ...r,
      matched_user_id: m.matched ? m.matchedUserId : null,
      matched_name: m.matched ? m.matchedName : null,
      matched_uid: m.matched ? (m.matchedUid || null) : null,
    };
  });
  const duplicate = findReportByHash(guildId, imageSha256);
  if (duplicate) return { reportId: duplicate.id, duplicate: true };
  const reportLike = {
    ...extraction,
    week_key: weekKey,
    guild_id: guildId,
    source,
    processing_location: 'client',
    trust_level: 'client_extracted',
    image_sha256: imageSha256,
    submitted_by: submittedBy,
    supersedes_report_id: extraction.supersedes_report_id || null,
    verification: extraction.verification || null,
    extractor: extraction.extractor || { engine: 'client', version: null, template_profile: extraction.template_profile || null },
    rows,
  };
  return saveExtractorReport(reportLike, { guildId, submittedBy, source, imageStorageRef, status });
}

function parseReportRow(row) {
  if (!row) return null;
  return {
    ...row,
    verification: parseJson(row.verification_json, null),
    raw_extraction: parseJson(row.raw_extraction_json, null),
  };
}

function parseReportDataRow(row) {
  if (!row) return null;
  return {
    ...row,
    card: parseJson(row.card_json, null),
    confidence: parseJson(row.confidence_json, null),
    flags: parseJson(row.flags_json, []),
    debug_tokens: parseJson(row.debug_tokens_json, null),
    is_selected: Boolean(row.is_selected),
  };
}

export function getReport(reportId, guildId) {
  return parseReportRow(db.prepare('SELECT * FROM guild_activity_reports WHERE id = ? AND guild_id = ?').get(reportId, guildId));
}

export function getReportWithRows(reportId, guildId) {
  const report = getReport(reportId, guildId);
  if (!report) return null;
  const rows = (db.prepare('SELECT * FROM guild_activity_report_rows WHERE report_id = ? ORDER BY row_index ASC').all(reportId) || []).map(parseReportDataRow);
  return { report, rows };
}

export function listReports(guildId, { weekKey = null, status = null, submittedBy = null, limit = 50 } = {}) {
  let sql = 'SELECT * FROM guild_activity_reports WHERE guild_id = ?';
  const params = [guildId];
  if (weekKey) { sql += ' AND week_key = ?'; params.push(weekKey); }
  if (status) { sql += ' AND status = ?'; params.push(status); }
  if (submittedBy) { sql += ' AND submitted_by = ?'; params.push(submittedBy); }
  sql += ' ORDER BY created_at DESC LIMIT ?';
  params.push(Math.min(200, Math.max(1, Number.parseInt(String(limit), 10) || 50)));
  return (db.prepare(sql).all(...params) || []).map(parseReportRow);
}

export function updateReportStatus(reportId, guildId, status) {
  db.prepare('UPDATE guild_activity_reports SET status = ? WHERE id = ? AND guild_id = ?').run(status, reportId, guildId);
  dirty('guild_activity_reports');
}

export function acceptReport(reportId, guildId, actorId = null, actorRole = 'admin') {
  let accepted = null;
  db.transaction(() => {
    const report = getReport(reportId, guildId);
    if (!report) throw Object.assign(new Error('report not found'), { code: 'NOT_FOUND' });
    if (report.status === 'queued' || !['awaiting_confirm', 'flagged'].includes(report.status)) {
      throw Object.assign(new Error(`cannot accept report in status ${report.status}`), { code: 'INVALID_STATE' });
    }
    const isAdminAccept = ['admin', 'owner'].includes(actorRole);
    // A submitter may only confirm a report that passed verification.
    // Flagged reports need an admin accept instead.
    if (!isAdminAccept && !(report.status === 'awaiting_confirm' && report.verification?.status === 'verified')) {
      throw Object.assign(new Error('report has not passed verification; a guild admin must accept it'), { code: 'INVALID_STATE' });
    }
    const now = Date.now();
    // Supersede the submitter's previous accepted report for the same
    // submission week when this report declares it.
    if (report.supersedes_report_id) {
      db.prepare(`
        UPDATE guild_activity_reports SET status = 'superseded', superseded_by_report_id = ?
        WHERE id = ? AND guild_id = ? AND status = 'accepted'
      `).run(reportId, report.supersedes_report_id, guildId);
    }
    db.prepare('UPDATE guild_activity_reports SET status = \'accepted\', accepted_at = ? WHERE id = ? AND guild_id = ?')
      .run(now, reportId, guildId);
    auditReport({ guildId, reportId, actorId, actorRole, action: 'report_accepted', afterStatus: 'accepted' });
    accepted = getReport(reportId, guildId);
  })();
  dirty('guild_activity_reports', 'reward_audit_log');
  return accepted;
}

export function withdrawReport(reportId, guildId, actorId, { isAdmin = false, reason = null } = {}) {
  const report = getReport(reportId, guildId);
  if (!report) throw Object.assign(new Error('report not found'), { code: 'NOT_FOUND' });
  if (!isAdmin && String(report.submitted_by || '') !== String(actorId)) {
    throw Object.assign(new Error('only the submitter or an admin can withdraw this report'), { code: 'FORBIDDEN' });
  }
  if (['withdrawn', 'superseded', 'rejected'].includes(report.status)) {
    throw Object.assign(new Error(`cannot withdraw report in status ${report.status}`), { code: 'INVALID_STATE' });
  }
  const now = Date.now();
  db.prepare(`
    UPDATE guild_activity_reports
    SET status = 'withdrawn', withdrawn_by = ?, withdrawn_at = ?, withdraw_reason = ?
    WHERE id = ? AND guild_id = ?
  `).run(actorId, now, reason, reportId, guildId);
  auditReport({ guildId, reportId, actorId, actorRole: isAdmin ? 'admin' : 'player', action: 'report_withdrawn', reason });
  dirty('guild_activity_reports', 'reward_audit_log');
  return getReport(reportId, guildId);
}

// Resolve an extracted row whose name did not auto-match the registry
// (submitter/admin picks the correct registered player). The raw OCR name
// stays in name_raw; matched identity columns are filled for consensus.
export function resolveReportRow(reportId, guildId, rowIndex, { matchedUserId, matchedName, matchedUid = null, nameConfidence = 100, isAdmin = false } = {}, actorId = null) {
  if (!matchedUserId && !matchedName) {
    throw Object.assign(new Error('matchedUserId or matchedName required'), { code: 'VALIDATION_FAILED' });
  }
  const report = getReport(reportId, guildId);
  if (!report) throw Object.assign(new Error('report not found'), { code: 'NOT_FOUND' });
  // Non-admins edit only before acceptance; admins may fix accepted rows.
  if (!isAdmin && !['awaiting_confirm', 'flagged', 'queued'].includes(report.status)) {
    throw Object.assign(new Error(`cannot resolve rows on a report in status ${report.status}`), { code: 'INVALID_STATE' });
  }
  if (isAdmin && ['withdrawn', 'rejected', 'superseded'].includes(report.status)) {
    throw Object.assign(new Error(`cannot resolve rows on a report in status ${report.status}`), { code: 'INVALID_STATE' });
  }
  const row = parseReportDataRow(
    db.prepare('SELECT * FROM guild_activity_report_rows WHERE report_id = ? AND row_index = ?').get(reportId, rowIndex),
  );
  if (!row) throw Object.assign(new Error('report row not found'), { code: 'NOT_FOUND' });
  if (!isAdmin) {
    // Non-admins resolve by registered name only, on an unmatched row.
    if (matchedUid) {
      throw Object.assign(new Error('only a guild admin can set a uid directly'), { code: 'FORBIDDEN' });
    }
    if (row.matched_user_id) {
      throw Object.assign(new Error('row is already matched'), { code: 'INVALID_STATE' });
    }
    if (!matchedName) {
      throw Object.assign(new Error('matchedName required'), { code: 'VALIDATION_FAILED' });
    }
    // Resolve the name against the registry here; a caller-supplied
    // user id without a name match is never trusted.
    const m = matchRegisteredName(matchedName, getGlobalIgnRegistry());
    if (!m.matched) {
      throw Object.assign(new Error('that name does not match a registered guild member'), { code: 'VALIDATION_FAILED' });
    }
    matchedUserId = m.matchedUserId;
    matchedName = m.matchedName;
    matchedUid = m.matchedUid || null;
  }
  const flags = (row.flags || []).filter((f) => f !== 'name_unmatched' && f !== 'name_missing');
  flags.push('name_resolved_manual');
  db.prepare(`
    UPDATE guild_activity_report_rows
    SET matched_user_id = ?, matched_uid = ?, name_match_confidence = ?, flags_json = ?
    WHERE report_id = ? AND row_index = ?
  `).run(matchedUserId || null, matchedUid || null, nameConfidence, JSON.stringify(flags), reportId, rowIndex);
  auditReport({
    guildId, reportId, actorId, actorRole: 'admin', action: 'report_row_resolved',
    metadata: { row_index: rowIndex, matched_user_id: matchedUserId || null, matched_name: matchedName || null },
  });
  dirty('guild_activity_report_rows', 'reward_audit_log');
  return parseReportDataRow(
    db.prepare('SELECT * FROM guild_activity_report_rows WHERE report_id = ? AND row_index = ?').get(reportId, rowIndex),
  );
}

// On-demand server re-OCR audit for client-extracted reports (the only
// server OCR applied to app/exe submissions, and only when an admin calls
// it). Compares stored client rows against a fresh server extraction of
// the stored original image; mismatches are persisted into verification.
export async function auditClientReportWithReocr(reportId, guildId, options = {}) {
  const report = getReport(reportId, guildId);
  if (!report) throw Object.assign(new Error('report not found'), { code: 'NOT_FOUND' });
  const buffer = await readGuildActivityImage(report.image_storage_ref);
  if (!buffer) return { status: 'image_unavailable', reportId };
  const { extractGuildScreenshot, nameSimilarity } = await import('../services/guildActivityExtractor.js');
  const result = await extractGuildScreenshot(buffer, {
    guildId,
    submittedBy: report.submitted_by,
    source: report.source,
    submitterIgn: report.verification?.claimed_ign || null,
    submitterUid: report.verification?.claimed_uid || null,
    registry: getGlobalIgnRegistry(),
    engWorkerFactory: options.engWorkerFactory,
    cjkWorkerFactory: options.cjkWorkerFactory,
    memoryGate: false,
  });
  if (['rejected', 'failed_retry', 'deferred_memory'].includes(result.status)) {
    return { status: 'reocr_failed', reportId, reasons: result.reasons };
  }
  const stored = getReportWithRows(reportId, guildId);
  const reByIndex = new Map((result.report.rows || []).map((r) => [r.row_index, r]));
  const mismatches = [];
  for (const row of stored?.rows || []) {
    const re = reByIndex.get(row.row_index);
    if (!re) continue;
    if (row.name_raw && re.name_raw && nameSimilarity(row.name_raw, re.name_raw) < 0.86) {
      mismatches.push({ row_index: row.row_index, field: 'name_raw', client: row.name_raw, reocr: re.name_raw });
    }
    for (const field of ['position', 'level', 'activity_value', 'hero_realm_clears', 'last_week_activity', 'weekly_activity_table']) {
      const a = row[field];
      const b = re[field];
      if (a !== null && a !== undefined && b !== null && b !== undefined && String(a) !== String(b)) {
        mismatches.push({ row_index: row.row_index, field, client: a, reocr: b });
      }
    }
  }
  const status = mismatches.length ? 'mismatch' : 'match';
  db.transaction(() => {
    const fresh = getReport(reportId, guildId);
    if (!fresh) throw Object.assign(new Error('report not found'), { code: 'NOT_FOUND' });
    const mergedVerification = {
      ...(fresh.verification || {}),
      audit_reocr: { status, at: Date.now(), by: options.actorId || 'system', mismatches },
    };
    db.prepare('UPDATE guild_activity_reports SET verification_json = ? WHERE id = ? AND guild_id = ?')
      .run(JSON.stringify(mergedVerification), reportId, guildId);
    auditReport({
      guildId, reportId, actorId: options.actorId || 'system', actorRole: options.actorRole || 'admin',
      action: 'report_reocr_audit', afterStatus: status, metadata: { mismatches: mismatches.length },
    });
  })();
  dirty('guild_activity_reports', 'reward_audit_log');
  return { status, reportId, mismatches, reocr_status: result.status };
}

// `statuses` defaults to accepted only (reward scoring). The roster view also
// passes flagged/awaiting_confirm so a screenshot whose UID did not match its
// submitter still enriches the roster (never the reward points).
export function listAcceptedReports(guildId, submissionWeekKey, statuses = ['accepted']) {
  const list = (Array.isArray(statuses) && statuses.length ? statuses : ['accepted']).filter((x) => /^[a-z_]+$/.test(String(x)));
  const reports = (db.prepare(`
    SELECT * FROM guild_activity_reports
    WHERE guild_id = ? AND week_key = ? AND status IN (${list.map(() => '?').join(',')})
    ORDER BY created_at ASC
  `).all(guildId, submissionWeekKey, ...list) || []).map(parseReportRow);
  return reports.map((report) => {
    const rows = (db.prepare('SELECT * FROM guild_activity_report_rows WHERE report_id = ? ORDER BY row_index ASC').all(report.id) || []).map(parseReportDataRow);
    return { report, rows };
  });
}

// Effective submission deadline for one guild: guild_config keys if set,
// else the earliest enabled schedule's deadline config (a fixed ordering so
// the choice does not drift during the week), else the system default
// (Monday 15:00 UTC). Upload windows, snapshot building, locking and
// late-report filing all use this same config.
const DEADLINE_REFERENCE_WEEK = '2026-W01';

export function resolveGuildDeadline(guildId) {
  let config = null;
  let source = 'default';
  let scheduleId = null;
  try {
    const row = db.prepare('SELECT config_data FROM guild_config WHERE guild_id = ?').get(String(guildId));
    const gc = row ? JSON.parse(row.config_data) : null;
    if (gc?.submission_deadline_time) {
      config = {
        submission_deadline_weekday: gc.submission_deadline_weekday,
        submission_deadline_time: gc.submission_deadline_time,
        submission_deadline_timezone: gc.submission_deadline_timezone,
      };
      source = 'guild_config';
    }
  } catch {}
  if (!config) {
    try {
      const rows = db.prepare(`
        SELECT id, submission_deadline_weekday, submission_deadline_time, submission_deadline_timezone
        FROM reward_schedules WHERE guild_id = ? AND enabled = 1 ORDER BY id ASC
      `).all(String(guildId)) || [];
      let best = null;
      for (const s of rows) {
        const c = {
          submission_deadline_weekday: s.submission_deadline_weekday,
          submission_deadline_time: s.submission_deadline_time,
          submission_deadline_timezone: s.submission_deadline_timezone,
        };
        let t;
        try {
          t = getSubmissionDeadline(DEADLINE_REFERENCE_WEEK, c).getTime();
        } catch {
          continue;
        }
        if (!best || t < best.t || (t === best.t && String(s.id) < String(best.scheduleId))) {
          best = { t, cfg: c, scheduleId: s.id };
        }
      }
      if (best) {
        config = best.cfg;
        source = 'schedule';
        scheduleId = best.scheduleId;
      }
    } catch {}
  }
  if (!config) {
    config = { submission_deadline_weekday: 1, submission_deadline_time: '15:00', submission_deadline_timezone: 'UTC' };
  }
  return { config, source, scheduleId };
}

export function resolveGuildDeadlineConfig(guildId, options = {}) {
  return resolveGuildDeadline(guildId, options).config;
}

// Build weekly consensus snapshot(s) from accepted reports of one submission
// week. Activity week attribution: last_week reports count toward the previous
// ISO week, weekly_current reports toward the submission week. During the
// Monday-before-deadline grace a last-week screenshot is the closing week's
// data. Reports submitted outside the submission window (effective guild
// deadline, default Monday 15:00 UTC) are excluded and counted.
export function buildWeeklySnapshot(guildId, submissionWeekKey, options = {}) {
  const deadlineConfig = options.deadlineConfig && Object.keys(options.deadlineConfig).length
    ? options.deadlineConfig
    : resolveGuildDeadlineConfig(guildId);
  const entries = listAcceptedReports(guildId, submissionWeekKey);
  const itemsByTarget = new Map();
  let excludedLate = 0;
  for (const { report, rows } of entries) {
    if (!isSubmissionOpenAt(new Date(report.created_at), submissionWeekKey, deadlineConfig)) {
      excludedLate++;
      continue;
    }
    const raw = report.raw_extraction || {};
    const activityKind = raw.page?.activity_kind || rows[0]?.activity_kind || 'unknown';
    const targetWeek = activityTargetWeek(submissionWeekKey, activityKind, report.created_at, deadlineConfig);
    if (!itemsByTarget.has(targetWeek)) itemsByTarget.set(targetWeek, []);
    for (const row of rows) {
      itemsByTarget.get(targetWeek).push({
        reportId: report.id,
        submittedBy: report.submitted_by,
        submittedAt: report.created_at,
        trustLevel: report.trust_level,
        verificationStatus: report.verification?.status || null,
        activityKind,
        row,
      });
    }
  }

  const summaries = [];
  const saveOptions = { inTransaction: Boolean(options.inTransaction), submissionWeek: submissionWeekKey, keepLocked: Boolean(options.keepLocked) };
  // Reports of this submission week can fill this week and the one before.
  // Visit both, so drafts of a withdrawn report are cleared as well.
  for (const week of [submissionWeekKey, shiftWeekKey(submissionWeekKey, -1)]) {
    if (!itemsByTarget.has(week)) itemsByTarget.set(week, []);
  }
  for (const [targetWeek, items] of itemsByTarget) {
    const consensusRows = computeWeeklyConsensus(items);
    if (!consensusRows.length) {
      try {
        saveWeeklyConsensusRows(guildId, targetWeek, [], options.actorId || null, saveOptions);
        if (items.length) summaries.push({ week_key: targetWeek, rows: 0, locked_version: null });
      } catch (err) {
        summaries.push({ week_key: targetWeek, rows: 0, locked_version: null, error: err.code || err.message });
      }
      continue;
    }
    let saved = 0;
    try {
      saved = saveWeeklyConsensusRows(guildId, targetWeek, consensusRows, options.actorId || null, saveOptions);
    } catch (err) {
      summaries.push({ week_key: targetWeek, rows: 0, locked_version: null, error: err.code || err.message });
      continue;
    }
    let lockedVersion = null;
    if (options.lock) {
      try {
        lockedVersion = lockWeeklySnapshot(guildId, targetWeek, options.actorId || null, options.actorRole || 'admin', { inTransaction: Boolean(options.inTransaction) }).version;
      } catch {}
    }
    summaries.push({ week_key: targetWeek, rows: saved, locked_version: lockedVersion });
  }
  return { submission_week: submissionWeekKey, reports: entries.length, excluded_late: excludedLate, targets: summaries };
}

/**
 * A leader accepted a screenshot. While its week is open it is counted at the
 * end like every other one. After that the points are final already, so the
 * players it adds are saved now and their rewards judged at once.
 * Returns { open, added }.
 */
export function countAcceptedReport(report, actorId = null) {
  const config = resolveGuildDeadlineConfig(report.guild_id);
  if (isSubmissionOpenAt(new Date(), report.week_key, config)) return { open: true, added: 0 };
  const built = buildWeeklySnapshot(report.guild_id, report.week_key, { deadlineConfig: config, lock: true, keepLocked: true, actorId });
  return { open: false, added: built.targets.reduce((n, t) => n + (t.locked_version ? t.rows : 0), 0) };
}

export function autoBuildAndLockDueWeeks(guildId, { now = new Date(), deadlineConfig = null, actorId = 'system' } = {}) {
  const results = [];
  const effective = deadlineConfig && Object.keys(deadlineConfig).length
    ? deadlineConfig
    : resolveGuildDeadlineConfig(guildId, { now });
  const currentWeek = submissionWeekAt(now, effective);
  const candidates = [currentWeek, shiftWeekKey(currentWeek, -1)];
  for (const submissionWeek of candidates) {
    if (!submissionWeek) continue;
    const win = getSubmissionWindow(submissionWeek, effective);
    if (now.getTime() < win.closes_at.getTime()) continue;
    const targets = [submissionWeek, shiftWeekKey(submissionWeek, -1)];
    if (targets.every((w) => hasLockedSnapshot(guildId, w))) continue;
    const built = buildWeeklySnapshot(guildId, submissionWeek, { deadlineConfig: effective, lock: true, actorId });
    if (built.reports > 0) results.push(built);
  }
  return results;
}

// Screenshots uploaded after a week's deadline used to be filed under that
// (finished) calendar week, where the snapshot builder rejects them as late,
// so a new upload after the deadline never reached the new week. Move every
// report created after the next week's window opened into that next week.
// Idempotent: a report already in the right week is untouched, and a report
// whose image is already filed in the next week is left alone.
export function refileLateReports({ deadlineConfig = {} } = {}) {
  let moved = 0;
  const explicitConfig = deadlineConfig && Object.keys(deadlineConfig).length ? deadlineConfig : null;
  const cfgByGuild = Object.create(null);
  const configFor = (guildId) => {
    if (explicitConfig) return explicitConfig;
    const key = String(guildId);
    if (!cfgByGuild[key]) cfgByGuild[key] = resolveGuildDeadlineConfig(key);
    return cfgByGuild[key];
  };
  const reports = db.prepare(`
    SELECT id, guild_id, week_key, created_at, image_sha256 FROM guild_activity_reports
    WHERE status IN ('accepted', 'awaiting_confirm', 'flagged')
  `).all() || [];
  for (const r of reports) {
    const next = shiftWeekKey(r.week_key, 1);
    if (!next || !r.created_at) continue;
    const opensAt = getSubmissionWindow(next, configFor(r.guild_id)).opens_at.getTime();
    if (Number(r.created_at) < opensAt) continue;
    if (r.image_sha256) {
      const twin = db.prepare('SELECT id FROM guild_activity_reports WHERE guild_id = ? AND image_sha256 = ? AND week_key = ? AND id != ?')
        .get(r.guild_id, r.image_sha256, next, r.id);
      if (twin) continue;
    }
    db.transaction(() => {
      db.prepare('UPDATE guild_activity_reports SET week_key = ? WHERE id = ?').run(next, r.id);
      db.prepare('UPDATE guild_activity_report_rows SET week_key = ? WHERE report_id = ?').run(next, r.id);
    })();
    moved++;
  }
  if (moved) dirty('guild_activity_reports', 'guild_activity_report_rows');
  return moved;
}

// One-boot correction for the Tuesday->Monday 15:00 cycle. Reports filed
// under the old Sunday 18:00 rule can sit one week ahead (Monday uploads were
// stored in the next ISO week). Re-file the active/previous/next weeks by the
// new boundary, then rebuild those weekly snapshots from accepted reports.
// Idempotent: once every report sits in its correct week this is a no-op.
export function reconcileWeeklyTiming({ now = new Date(), deadlineConfig = {}, actorId = 'system' } = {}) {
  const active = submissionWeekAt(now, deadlineConfig);
  if (!active) return { moved: 0, rebuilt: [] };
  const weeks = [shiftWeekKey(active, -1), active, shiftWeekKey(active, 1)].filter(Boolean);
  const placeholders = weeks.map(() => '?').join(',');
  const reports = db.prepare(`
    SELECT id, guild_id, week_key, created_at, image_sha256
    FROM guild_activity_reports
    WHERE week_key IN (${placeholders})
      AND status IN ('accepted', 'awaiting_confirm', 'flagged')
  `).all(...weeks) || [];
  const moves = [];
  for (const report of reports) {
    if (!report.created_at) continue;
    const target = submissionWeekAt(new Date(Number(report.created_at)), deadlineConfig);
    if (!target || target === report.week_key || !weeks.includes(target)) continue;
    if (report.image_sha256) {
      const twin = db.prepare(
        "SELECT id FROM guild_activity_reports WHERE guild_id = ? AND image_sha256 = ? AND week_key = ? AND id != ? AND status NOT IN ('withdrawn', 'rejected')",
      ).get(report.guild_id, report.image_sha256, target, report.id);
      if (twin) continue;
    }
    db.transaction(() => {
      db.prepare('UPDATE guild_activity_reports SET week_key = ? WHERE id = ?').run(target, report.id);
      db.prepare('UPDATE guild_activity_report_rows SET week_key = ? WHERE report_id = ?').run(target, report.id);
    })();
    moves.push({ guildId: String(report.guild_id), from: report.week_key, to: target });
  }
  if (!moves.length) return { moved: 0, rebuilt: [] };
  dirty('guild_activity_reports', 'guild_activity_report_rows');

  const byGuild = new Map();
  for (const move of moves) {
    if (!byGuild.has(move.guildId)) byGuild.set(move.guildId, new Set());
    byGuild.get(move.guildId).add(move.from);
    byGuild.get(move.guildId).add(move.to);
  }
  const rebuilt = [];
  for (const [guildId, weekSet] of byGuild) {
    for (const weekKey of [...weekSet].sort()) {
      const accepted = db.prepare(
        "SELECT COUNT(*) AS c FROM guild_activity_reports WHERE guild_id = ? AND week_key = ? AND status = 'accepted'",
      ).get(guildId, weekKey)?.c || 0;
      if (!accepted) continue;
      try {
        const built = db.transaction(() => {
          const hadLocked = db.prepare(
            "SELECT COUNT(*) AS c FROM guild_activity_weekly WHERE guild_id = ? AND week_key = ? AND consensus_status = 'locked'",
          ).get(guildId, weekKey)?.c || 0;
          db.prepare('DELETE FROM guild_activity_weekly WHERE guild_id = ? AND week_key = ?').run(guildId, weekKey);
          const res = buildWeeklySnapshot(guildId, weekKey, { deadlineConfig, lock: true, actorId, inTransaction: true });
          if (hadLocked > 0) {
            const hasError = Array.isArray(res.targets) && res.targets.some((t) => t.error);
            const hasReplacement = Array.isArray(res.targets) && res.targets.some((t) => t.rows > 0 && !t.error);
            const replacementLocked = db.prepare(
              "SELECT COUNT(*) AS c FROM guild_activity_weekly WHERE guild_id = ? AND week_key = ? AND consensus_status = 'locked'",
            ).get(guildId, weekKey)?.c || 0;
            if (hasError || !hasReplacement || replacementLocked === 0) {
              throw Object.assign(new Error(`no replacement locked snapshot built for ${weekKey}`), { code: 'NO_REPLACEMENT' });
            }
          }
          return res;
        })();
        rebuilt.push({ guildId, weekKey, ...built });
      } catch (err) {
        console.error(`[reward-timing] rebuild failed for ${guildId} ${weekKey}:`, err.message);
      }
    }
  }
  if (rebuilt.length) dirty('guild_activity_weekly', 'reward_audit_log');
  return { moved: moves.length, moves, rebuilt };
}
