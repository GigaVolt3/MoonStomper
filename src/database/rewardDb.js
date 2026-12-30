import { randomUUID } from 'node:crypto';
import { db } from './memoryDb.js';
import { markTableDirty } from './githubDbSync.js';
import {
  validateCriteria,
  evaluateCriteria,
  countEligible,
  normalizeSchedule,
  computeOccurrences,
  nextOccurrence,
  buildCampaignFromSchedule,
  getSubmissionWindow,
} from '../services/rewardEngine.js';

// Persistence for guild activity rewards. Every query is guild-scoped:
// a caller must always pass the Discord guild_id it is acting on behalf of.

const HOUR_MS = 3600000;

function dirty(...tables) {
  for (const t of tables) {
    try { markTableDirty(t); } catch {}
  }
}

function fail(code, message, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function parseJson(text, fallback) {
  if (text === null || text === undefined) return fallback;
  if (typeof text === 'object') return text;
  try { return JSON.parse(text); } catch { return fallback; }
}

function boolInt(v) { return v ? 1 : 0; }

function parseScheduleRow(row) {
  if (!row) return null;
  return {
    ...row,
    enabled: Boolean(row.enabled),
    recurrence_weekdays: parseJson(row.recurrence_weekdays_json, []),
    auto_open: Boolean(row.auto_open),
    allow_multiple_rewards: Boolean(row.allow_multiple_rewards),
    allow_waitlist: Boolean(row.allow_waitlist),
    confirm_received_required: Boolean(row.confirm_received_required),
  };
}

function parseCampaignRow(row) {
  if (!row) return null;
  return {
    ...row,
    allow_multiple_rewards: Boolean(row.allow_multiple_rewards),
    allow_waitlist: Boolean(row.allow_waitlist),
    confirm_received_required: Boolean(row.confirm_received_required),
  };
}

function parseItemRow(row) {
  if (!row) return null;
  return { ...row, criteria: parseJson(row.criteria_json, {}) };
}

function parseClaimRow(row) {
  if (!row) return null;
  return { ...row, eligibility_snapshot: parseJson(row.eligibility_snapshot_json, null) };
}

function weeklyConsensusFlags(weekly) {
  if (!weekly) return [];
  let flags = weekly.consensus_flags;
  if (flags === undefined || flags === null) flags = parseJson(weekly.consensus_flags_json, []);
  if (typeof flags === 'string') flags = parseJson(flags, []);
  return Array.isArray(flags) ? flags : [];
}

// A claim resting on a row with disagreement/client-only flags or failed
// verification is a request a leader must confirm, not an automatic reservation.
function rowNeedsLeaderConfirmation(weekly) {
  if (!weekly) return false;
  // Two people reading a different guild position says nothing about activity.
  if (weeklyConsensusFlags(weekly).some((flag) => flag !== 'position_disagreement')) return true;
  // "partial" only means the UID was not readable, and a leader has already
  // accepted such a screenshot. A UID of somebody else is another matter.
  return weekly.verification_status === 'mismatch';
}

function audit({ guildId, campaignId = null, rewardItemId = null, claimId = null, reportId = null, actorId = null, actorRole = 'admin', action, targetUserId = null, beforeStatus = null, afterStatus = null, reason = null, metadata = null }) {
  db.prepare(`
    INSERT INTO reward_audit_log (
      id, guild_id, campaign_id, reward_item_id, claim_id, report_id,
      actor_id, actor_role, action, target_user_id,
      before_status, after_status, reason, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(), guildId, campaignId, rewardItemId, claimId, reportId,
    actorId, actorRole, action, targetUserId,
    beforeStatus, afterStatus, reason,
    metadata ? JSON.stringify(metadata) : null, Date.now(),
  );
}

// ---------------------------------------------------------------------------
// Per-user main guild preference (one guild selected as main)
// ---------------------------------------------------------------------------

export function getMainGuildId(userId) {
  try {
    const row = db.prepare('SELECT main_guild_id FROM user_guild_preferences WHERE user_id = ?').get(String(userId));
    return row?.main_guild_id || null;
  } catch {
    return null;
  }
}

export function setMainGuildId(userId, guildId) {
  const now = Date.now();
  db.prepare(`
    INSERT INTO user_guild_preferences (user_id, main_guild_id, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET main_guild_id = excluded.main_guild_id, updated_at = excluded.updated_at
  `).run(String(userId), String(guildId), now);
  dirty('user_guild_preferences');
  return String(guildId);
}

// ---------------------------------------------------------------------------
// Guild membership approval: a user participates (submit/claim) only after
// the guild owner/admin accepts them as a guild member for rewards.
// ---------------------------------------------------------------------------

export function getGuildMembership(guildId, userId) {
  if (!guildId || !userId) return null;
  return db.prepare('SELECT * FROM guild_memberships WHERE guild_id = ? AND user_id = ?').get(String(guildId), String(userId)) || null;
}

// Display name for claims whose ign_registered snapshot was never filled:
// pre-lock applications and not-yet-qualified claims insert NULL until the
// weekly snapshot locks. Resolve from the weekly row, the player profile,
// then the membership snapshot so admin lists never show raw Discord IDs.
function resolveClaimIgn(guildId, userId) {
  try {
    if (guildId) {
      const w = db.prepare('SELECT ign_registered FROM guild_activity_weekly WHERE guild_id = ? AND user_id = ? AND ign_registered IS NOT NULL ORDER BY week_key DESC LIMIT 1')
        .get(String(guildId), String(userId));
      if (w?.ign_registered) return w.ign_registered;
    }
    const p = db.prepare('SELECT profile_data FROM profiles WHERE user_id = ?').get(String(userId));
    const ign = p ? parseJson(p.profile_data, {})?.game_username : null;
    if (ign) return ign;
    const m = guildId ? getGuildMembership(guildId, userId) : null;
    return m?.ign_snapshot || null;
  } catch {
    return null;
  }
}

function enrichClaimIgn(claim) {
  if (!claim || claim.ign_registered) return claim;
  const ign = resolveClaimIgn(claim.guild_id, claim.user_id);
  return ign ? { ...claim, ign_registered: ign } : claim;
}

export function isApprovedGuildMember(guildId, userId) {
  const row = getGuildMembership(guildId, userId);
  return Boolean(row && row.status === 'approved');
}

export function requestGuildMembership(guildId, userId, ign = null, actorId = null) {
  const now = Date.now();
  const existing = getGuildMembership(guildId, userId);
  if (existing && existing.status === 'approved') return existing;
  let saved = null;
  db.transaction(() => {
    if (existing) {
      db.prepare(`
        UPDATE guild_memberships
        SET ign_snapshot = COALESCE(?, ign_snapshot), status = 'pending',
            requested_at = ?, reviewed_by = NULL, reviewed_at = NULL, review_reason = NULL, updated_at = ?
        WHERE id = ?
      `).run(ign || null, now, now, existing.id);
    } else {
      db.prepare(`
        INSERT INTO guild_memberships (
          id, guild_id, user_id, ign_snapshot, status, requested_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)
      `).run(randomUUID(), String(guildId), String(userId), ign || null, now, now, now);
    }
    audit({
      guildId, actorId: actorId || userId, actorRole: 'player', action: 'membership_requested',
      targetUserId: String(userId), afterStatus: 'pending', metadata: { ign: ign || null },
    });
    saved = getGuildMembership(guildId, userId);
  })();
  dirty('guild_memberships', 'reward_audit_log');
  return saved;
}

export function reviewGuildMembership(guildId, userId, { approve, reason = null } = {}, actorId = null, actorRole = 'admin') {
  const existing = getGuildMembership(guildId, userId);
  if (!existing) throw fail('NOT_FOUND', 'membership request not found');
  // Pressing the same decision twice changes nothing; a leader may still
  // change a decision (accept someone who was rejected, or remove someone).
  if (existing.status === (approve ? 'approved' : 'rejected')) {
    return { ...existing, transitioned: false };
  }
  const now = Date.now();
  const status = approve ? 'approved' : 'rejected';
  db.prepare(`
    UPDATE guild_memberships SET status = ?, reviewed_by = ?, reviewed_at = ?, review_reason = ?, updated_at = ?
    WHERE guild_id = ? AND user_id = ?
  `).run(status, actorId, now, reason, now, String(guildId), String(userId));
  audit({
    guildId, actorId, actorRole, action: approve ? 'membership_approved' : 'membership_rejected',
    targetUserId: String(userId), beforeStatus: existing.status, afterStatus: status, reason,
  });
  dirty('guild_memberships', 'reward_audit_log');
  // Someone who is no longer a member must not keep a place on the list.
  if (!approve && existing.status === 'approved') {
    const open = db.prepare(`
      SELECT id FROM reward_claims WHERE guild_id = ? AND user_id = ?
        AND status IN ('applied', 'not_eligible', 'waitlisted', 'reserved', 'pending_confirmation')
    `).all(String(guildId), String(userId)) || [];
    for (const claim of open) {
      try { releaseClaim(claim.id, String(guildId), actorId, actorRole, { reason: 'left_guild' }); } catch (err) {
        console.warn(`[rewards] could not release claim ${claim.id}:`, err.message);
      }
    }
  }
  return { ...getGuildMembership(guildId, userId), transitioned: true };
}

export function listGuildMemberships(guildId, { status = null } = {}) {
  const sql = status
    ? 'SELECT * FROM guild_memberships WHERE guild_id = ? AND status = ? ORDER BY requested_at ASC'
    : 'SELECT * FROM guild_memberships WHERE guild_id = ? ORDER BY requested_at ASC';
  return status
    ? (db.prepare(sql).all(String(guildId), status) || [])
    : (db.prepare(sql).all(String(guildId)) || []);
}

// ---------------------------------------------------------------------------
// Weekly consensus snapshot helpers (consumed by rewards)
// ---------------------------------------------------------------------------

export function saveWeeklyConsensusRows(guildId, weekKey, rows, actorId = null, { inTransaction = false, submissionWeek = null, keepLocked = false } = {}) {
  const now = Date.now();
  let saved = 0;
  const run = () => {
    for (const r of rows || []) {
      const userId = r.user_id || r.userId || null;
      const ign = r.ign_registered || r.ign || null;
      const existing = userId
        ? db.prepare('SELECT id, consensus_status FROM guild_activity_weekly WHERE guild_id = ? AND week_key = ? AND user_id = ?').get(guildId, weekKey, userId)
        : (ign
            ? db.prepare('SELECT id, consensus_status FROM guild_activity_weekly WHERE guild_id = ? AND week_key = ? AND user_id IS NULL AND lower(trim(ign_registered)) = lower(trim(?))').get(guildId, weekKey, ign)
            : null);
      if (existing && existing.consensus_status === 'locked') {
        // Final points stay as they are; only players without any are added.
        if (keepLocked) continue;
        throw fail('WEEK_LOCKED', `Weekly snapshot ${weekKey} is locked`);
      }
      const values = [
        r.ign_registered || r.ign || null,
        r.position || null,
        r.level ?? null,
        r.online_status || null,
        r.last_week_activity ?? null,
        r.weekly_activity_table ?? null,
        r.hero_realm_clears ?? null,
        r.activity_rank ?? null,
        r.card ? JSON.stringify(r.card) : (r.card_json || null),
        r.verification_status || null,
        now,
        JSON.stringify(r.consensus_flags || []),
      ];
      if (existing) {
        db.prepare(`
          UPDATE guild_activity_weekly SET
            ign_registered = ?, position = ?, level = ?, online_status = ?,
            last_week_activity = ?, weekly_activity_table = ?, hero_realm_clears = ?,
            activity_rank = ?, card_json = ?, verification_status = ?, updated_at = ?,
            consensus_flags_json = ?, distinct_submitters = ?, agreeing_reports = ?,
            source_report_ids_json = ?
          WHERE id = ?
        `).run(...values, r.distinct_submitters ?? 0, r.agreeing_reports ?? 0,
          JSON.stringify(r.source_report_ids || []), existing.id);
      } else {
        db.prepare(`
          INSERT INTO guild_activity_weekly (
            id, guild_id, week_key, user_id, ign_registered, position, level,
            online_status, last_week_activity, weekly_activity_table,
            hero_realm_clears, activity_rank, card_json, consensus_status,
            snapshot_version, distinct_submitters, agreeing_reports,
            source_report_ids_json, verification_status, updated_at, consensus_flags_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 0, ?, ?, ?, ?, ?, ?)
        `).run(
          randomUUID(), guildId, weekKey, userId,
          values[0], values[1], values[2], values[3], values[4], values[5], values[6], values[7], values[8],
          r.distinct_submitters ?? 0, r.agreeing_reports ?? 0,
          JSON.stringify(r.source_report_ids || []), values[9], now, values[11],
        );
      }
      saved++;
    }
    // Draft rows for players absent from this rebuild are stale; drop them.
    // Locked rows are never deleted here. One activity week can be filled from
    // two submission weeks, so a draft that still rests on an accepted report
    // of the other submission week stays.
    const restsOnOtherWeek = (d) => {
      if (!submissionWeek) return false;
      let ids;
      try { ids = JSON.parse(d.source_report_ids_json || '[]'); } catch { ids = []; }
      return ids.some((id) => {
        const report = db.prepare('SELECT status, week_key FROM guild_activity_reports WHERE id = ? AND guild_id = ?').get(String(id), guildId);
        return report?.status === 'accepted' && report.week_key !== submissionWeek;
      });
    };
    const keepUsers = new Set((rows || []).map((r) => String(r.user_id || r.userId || '')).filter(Boolean));
    const keepIgns = new Set((rows || []).map((r) => String(r.ign_registered || r.ign || '').trim().toLowerCase()).filter(Boolean));
    const drafts = db.prepare("SELECT id, user_id, ign_registered, source_report_ids_json FROM guild_activity_weekly WHERE guild_id = ? AND week_key = ? AND consensus_status = 'draft'").all(guildId, weekKey) || [];
    for (const d of drafts) {
      const keep = (d.user_id && keepUsers.has(String(d.user_id)))
        || (!d.user_id && keepIgns.has(String(d.ign_registered || '').trim().toLowerCase()));
      if (!keep && !restsOnOtherWeek(d)) db.prepare('DELETE FROM guild_activity_weekly WHERE id = ?').run(d.id);
    }
    if (saved) {
      audit({ guildId, actorId, action: 'weekly_consensus_saved', afterStatus: 'draft', metadata: { week_key: weekKey, rows: saved } });
    }
  };
  if (inTransaction) run();
  else db.transaction(run)();
  dirty('guild_activity_weekly', 'reward_audit_log');
  return saved;
}

export function getLockedSnapshotVersion(guildId, weekKey) {
  const row = db.prepare(`
    SELECT COALESCE(MAX(snapshot_version), 0) AS v FROM guild_activity_weekly
    WHERE guild_id = ? AND week_key = ? AND consensus_status = 'locked'
  `).get(guildId, weekKey);
  return row?.v || 0;
}

export function hasLockedSnapshot(guildId, weekKey) {
  return getLockedSnapshotVersion(guildId, weekKey) > 0;
}

// Reports that already count, or still can once the player or a leader acts.
const USABLE_REPORT_STATUSES = ['queued', 'processing', 'awaiting_confirm', 'flagged', 'accepted'];

/**
 * Can anyone still get a reward that is judged on this week's points?
 * saved: the points are final. upload_open: screenshots are still taken.
 * reports: screenshots on file that count or can still be accepted.
 * With none of the three, nobody can ever qualify.
 */
export function getWeekPointsState(guildId, weekKey, { config = {}, now = new Date() } = {}) {
  const saved = hasLockedSnapshot(guildId, weekKey);
  let uploadOpen = false;
  try { uploadOpen = now.getTime() < getSubmissionWindow(weekKey, config).closes_at.getTime(); } catch {}
  const reports = db.prepare(`
    SELECT COUNT(*) AS c FROM guild_activity_reports
    WHERE guild_id = ? AND week_key = ? AND status IN (${USABLE_REPORT_STATUSES.map(() => '?').join(',')})
  `).get(guildId, weekKey, ...USABLE_REPORT_STATUSES)?.c || 0;
  return { week_key: weekKey, saved, upload_open: uploadOpen, reports, possible: saved || uploadOpen || reports > 0 };
}

export function lockWeeklySnapshot(guildId, weekKey, actorId = null, actorRole = 'admin', { inTransaction = false } = {}) {
  let version = 0;
  let count = 0;
  const run = () => {
    version = getLockedSnapshotVersion(guildId, weekKey) + 1;
    const res = db.prepare(`
      UPDATE guild_activity_weekly
      SET consensus_status = 'locked', snapshot_version = ?, locked_at = ?, updated_at = ?
      WHERE guild_id = ? AND week_key = ? AND consensus_status = 'draft'
    `).run(version, Date.now(), Date.now(), guildId, weekKey);
    count = res.changes || 0;
    if (!count) throw fail('NO_DRAFT_ROWS', `No draft weekly rows to lock for ${weekKey}`);
    audit({ guildId, actorId, actorRole, action: 'weekly_snapshot_locked', afterStatus: 'locked', metadata: { week_key: weekKey, snapshot_version: version, rows: count } });
    // Applications collected before lock are evaluated now, in
    // application-time order per reward item (FCFS).
    evaluateAppliedClaimsTx(guildId, weekKey, version, actorId);
  };
  if (inTransaction) run();
  else db.transaction(run)();
  dirty('guild_activity_weekly', 'reward_audit_log');
  return { version, count };
}

function evaluateAppliedClaimsTx(guildId, weekKey, version, actorId = 'system', onlyCampaignId = null) {
  const now = Date.now();
  // A round that ended before its week was saved has not been judged yet. Its
  // players would otherwise stay on "applied" for good.
  const campaigns = (db.prepare(`
    SELECT * FROM reward_campaigns
    WHERE guild_id = ? AND week_key = ?
      AND (status IN ('open', 'distributing') OR (status = 'closed' AND snapshot_version IS NULL))
  `).all(guildId, weekKey) || []).map(parseCampaignRow)
    .filter((c) => !onlyCampaignId || c.id === onlyCampaignId);
  let evaluated = 0;
  for (const campaign of campaigns) {
    db.prepare('UPDATE reward_campaigns SET snapshot_version = ?, updated_at = ? WHERE id = ?').run(version, now, campaign.id);
    for (const item of listRewardItems(campaign.id, guildId)) {
      const applied = (db.prepare(`
        SELECT * FROM reward_claims
        WHERE reward_item_id = ? AND guild_id = ?
          AND (status = 'applied' OR (status = 'not_eligible' AND queue_kind = 'applied'))
        ORDER BY claimed_at ASC
      `).all(item.id, guildId) || []).map(parseClaimRow);
      if (!applied.length) continue;
      let slotsUsed = slotConsumingCount(item.id);
      for (const claim of applied) {
        const weekly = db.prepare(`
          SELECT * FROM guild_activity_weekly
          WHERE guild_id = ? AND week_key = ? AND user_id = ? AND consensus_status = 'locked'
          ORDER BY snapshot_version DESC LIMIT 1
        `).get(guildId, weekKey, claim.user_id);
        let status;
        let reason = null;
        let slotNumber = null;
        let expiresAt = null;
        let queueKind = claim.queue_kind;
        let snapshot = null;
        if (!weekly) {
          status = 'not_eligible';
          reason = 'no_locked_activity';
        } else {
          const weeklyForEval = { ...weekly, card: parseJson(weekly.card_json, null) };
          const evaluation = evaluateCriteria(item.criteria, weeklyForEval);
          const priorSnapshot = claim.eligibility_snapshot || {};
          const needsLeaderConfirmation = rowNeedsLeaderConfirmation(weekly);
          snapshot = {
            week_key: weekKey,
            snapshot_version: weekly.snapshot_version,
            ign_registered: weekly.ign_registered,
            values: {
              last_week_activity: weekly.last_week_activity,
              weekly_activity_table: weekly.weekly_activity_table,
              hero_realm_clears: weekly.hero_realm_clears,
              level: weekly.level,
              position: weekly.position,
              activity_rank: weekly.activity_rank,
              card: weeklyForEval.card,
            },
            consensus_flags: weeklyConsensusFlags(weekly),
            verification_status: weekly.verification_status || null,
            requires_leader_confirmation: needsLeaderConfirmation,
            evaluation,
          };
          if (priorSnapshot.manual_override_reason) snapshot.manual_override_reason = priorSnapshot.manual_override_reason;
          const membership = getGuildMembership(guildId, claim.user_id);
          if (claim.source !== 'admin_claim' && (!membership || membership.status !== 'approved')) {
            status = 'not_eligible';
            reason = 'not_guild_member';
          } else if (!evaluation.eligible) {
            status = 'not_eligible';
            reason = 'criteria_not_met';
          } else if (needsLeaderConfirmation) {
            status = 'applied';
            queueKind = 'applied';
            reason = 'flagged_row_requires_leader_confirmation';
          } else if (slotsUsed < item.quantity) {
            status = 'reserved';
            queueKind = 'slot';
            slotNumber = nextFreeSlotNumber(item.id, item.quantity);
            slotsUsed++;
            expiresAt = now + (campaign.reserve_expiry_hours || 24) * HOUR_MS;
          } else if (campaign.status === 'closed') {
            // The round is over and every slot is taken: no slot can free up.
            status = 'expired';
            reason = 'campaign_closed';
          } else {
            // Every slot is marked/taken: keep the application as standby.
            // FCFS order applies across waitlist/standby; the first in line is
            // promoted if a slot frees up before the campaign closes.
            status = 'waitlisted';
            queueKind = campaign.allow_waitlist ? 'waitlist' : 'standby';
          }
        }
        db.prepare(`
          UPDATE reward_claims
          SET status = ?, queue_kind = ?, slot_number = ?, reserved_expires_at = ?,
              ign_registered = COALESCE(?, ign_registered),
              eligibility_snapshot_json = COALESCE(?, eligibility_snapshot_json)
          WHERE id = ?
        `).run(status, queueKind, slotNumber, expiresAt, weekly?.ign_registered || null, snapshot ? JSON.stringify(snapshot) : null, claim.id);
        if (status === 'expired') {
          db.prepare("UPDATE reward_claims SET released_by = 'system', released_at = ?, release_reason = ? WHERE id = ?").run(now, reason, claim.id);
        }
        audit({
          guildId, campaignId: campaign.id, rewardItemId: item.id, claimId: claim.id,
          actorId, actorRole: 'system',
          action: status === 'reserved' ? 'claim_reserved'
            : status === 'waitlisted' ? (queueKind === 'standby' ? 'claim_standby' : 'claim_waitlisted')
              : status === 'applied' ? 'claim_pending_confirmation'
                : status === 'expired' ? 'claim_expired' : 'claim_not_eligible',
          targetUserId: claim.user_id, beforeStatus: claim.status, afterStatus: status, reason,
          metadata: {
            slot_number: slotNumber, queue_kind: queueKind,
            snapshot_version: weekly?.snapshot_version ?? version,
            ...(claim.eligibility_snapshot?.manual_override_reason ? { override_reason: claim.eligibility_snapshot.manual_override_reason } : {}),
          },
        });
        evaluated++;
      }
    }
  }
  return evaluated;
}

export function evaluateAppliedClaimsForCampaign(campaignId, guildId, actorId = 'system') {
  const campaign = getCampaign(campaignId, guildId);
  if (!campaign) throw fail('NOT_FOUND', 'campaign not found');
  const version = getLockedSnapshotVersion(guildId, campaign.week_key);
  if (!version) return { evaluated: 0, reason: 'snapshot_not_locked' };
  let evaluated = 0;
  db.transaction(() => {
    evaluated = evaluateAppliedClaimsTx(guildId, campaign.week_key, version, actorId, campaignId);
  })();
  dirty('reward_claims', 'reward_campaigns', 'reward_audit_log');
  return { evaluated, version };
}

export function listWeeklyRows(guildId, weekKey, { lockedOnly = false } = {}) {
  const rows = lockedOnly
    ? db.prepare('SELECT * FROM guild_activity_weekly WHERE guild_id = ? AND week_key = ? AND consensus_status = \'locked\' ORDER BY activity_rank ASC, ign_registered ASC').all(guildId, weekKey)
    : db.prepare('SELECT * FROM guild_activity_weekly WHERE guild_id = ? AND week_key = ? ORDER BY activity_rank ASC, ign_registered ASC').all(guildId, weekKey);
  return (rows || []).map((r) => ({ ...r, card: parseJson(r.card_json, null), consensus_flags: parseJson(r.consensus_flags_json, []) }));
}

function latestLockedWeeklyRows(guildId, weekKey) {
  const locked = listWeeklyRows(guildId, weekKey, { lockedOnly: true });
  const latestByKey = new Map();
  for (const r of locked) {
    const key = r.user_id ? `u:${r.user_id}` : `ign:${String(r.ign_registered || r.id).trim().toLowerCase()}`;
    const prev = latestByKey.get(key);
    if (!prev || (r.snapshot_version || 0) > (prev.snapshot_version || 0)) {
      latestByKey.set(key, r);
    }
  }
  return [...latestByKey.values()];
}

// ---------------------------------------------------------------------------
// Schedules (recurring templates)
// ---------------------------------------------------------------------------

const SCHEDULE_COLUMNS = [
  'name', 'enabled', 'recurrence_type', 'recurrence_interval', 'recurrence_weekdays_json',
  'monthly_day_of_month', 'monthly_ordinal', 'monthly_weekday', 'timezone', 'start_at',
  'run_time', 'end_at', 'max_occurrences', 'open_delay_hours', 'duration_hours',
  'dataset_week_offset_weeks', 'submission_deadline_weekday', 'submission_deadline_time',
  'submission_deadline_timezone', 'auto_open', 'snapshot_wait_mode',
  'allow_multiple_rewards', 'allow_waitlist', 'reserve_expiry_hours',
  'promoted_confirm_hours', 'confirm_received_required', 'title_template',
  'description_template',
];

function scheduleValues(s) {
  return [
    s.name, boolInt(s.enabled), s.recurrence_type, s.recurrence_interval,
    JSON.stringify(s.recurrence_weekdays || []),
    s.monthly_day_of_month, s.monthly_ordinal, s.monthly_weekday, s.timezone,
    s.start_at, s.run_time, s.end_at, s.max_occurrences,
    s.open_delay_hours, s.duration_hours, s.dataset_week_offset_weeks,
    s.submission_deadline_weekday, s.submission_deadline_time, s.submission_deadline_timezone,
    boolInt(s.auto_open), s.snapshot_wait_mode,
    boolInt(s.allow_multiple_rewards), boolInt(s.allow_waitlist),
    s.reserve_expiry_hours, s.promoted_confirm_hours, boolInt(s.confirm_received_required),
    s.title_template, s.description_template,
  ];
}

function scheduleInputFromRow(row) {
  return {
    ...row,
    recurrence_weekdays: parseJson(row.recurrence_weekdays_json, []),
    start_at: row.start_at,
    end_at: row.end_at,
  };
}

export function getSchedule(scheduleId, guildId) {
  return parseScheduleRow(db.prepare('SELECT * FROM reward_schedules WHERE id = ? AND guild_id = ?').get(scheduleId, guildId));
}

export function listSchedules(guildId) {
  return (db.prepare('SELECT * FROM reward_schedules WHERE guild_id = ? ORDER BY created_at DESC').all(guildId) || []).map(parseScheduleRow);
}

function validateTemplateItems(items) {
  const errors = [];
  (items || []).forEach((item, i) => {
    if (!item?.name || !String(item.name).trim()) errors.push(`item ${i}: name required`);
    const q = Number.parseInt(String(item?.quantity ?? ''), 10);
    if (!Number.isInteger(q) || q < 1) errors.push(`item ${i}: quantity must be a positive integer`);
    const v = validateCriteria(item?.criteria);
    if (!v.valid) errors.push(`item ${i}: ${v.errors.join('; ')}`);
  });
  if (errors.length) throw fail('VALIDATION_FAILED', errors.join('; '), { errors });
  return (items || []).map((item, idx) => ({
    name: String(item.name).trim(),
    description: item.description || null,
    quantity: Number.parseInt(String(item.quantity), 10),
    criteria: validateCriteria(item.criteria).normalized,
    sort_order: item.sort_order ?? idx,
  }));
}

export function createSchedule(guildId, data, actorId = null, actorRole = 'admin') {
  const schedule = normalizeSchedule(data);
  if (!schedule.name) throw fail('VALIDATION_FAILED', 'schedule name required', { errors: ['name required'] });
  const items = validateTemplateItems(data.items || []);
  const id = randomUUID();
  const now = Date.now();
  const next = nextOccurrence(schedule, new Date(Math.min(now, schedule.start_at)));
  db.transaction(() => {
    db.prepare(`
      INSERT INTO reward_schedules (
        id, guild_id, ${SCHEDULE_COLUMNS.join(', ')},
        occurrence_count, last_generated_at, next_run_at, created_by, updated_by, created_at, updated_at
      ) VALUES (${['?', '?', ...SCHEDULE_COLUMNS.map(() => '?'), '?', '?', '?', '?', '?', '?', '?'].join(', ')})
    `).run(
      id, guildId, ...scheduleValues(schedule),
      0, null, next ? next.opens_at.getTime() : null, actorId, actorId, now, now,
    );
    const stmt = db.prepare(`
      INSERT INTO reward_schedule_items (id, schedule_id, guild_id, name, description, quantity, criteria_json, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of items) {
      stmt.run(randomUUID(), id, guildId, item.name, item.description, item.quantity, JSON.stringify(item.criteria), item.sort_order, now);
    }
    audit({ guildId, actorId, actorRole, action: 'schedule_created', metadata: { schedule_id: id, items: items.length } });
  })();
  dirty('reward_schedules', 'reward_schedule_items', 'reward_audit_log');
  return getSchedule(id, guildId);
}

export function listScheduleItems(scheduleId, guildId) {
  return (db.prepare('SELECT * FROM reward_schedule_items WHERE schedule_id = ? AND guild_id = ? ORDER BY sort_order ASC, created_at ASC').all(scheduleId, guildId) || []).map(parseItemRow);
}

export function replaceScheduleItems(scheduleId, guildId, items, actorId = null, actorRole = 'admin') {
  const schedule = getSchedule(scheduleId, guildId);
  if (!schedule) throw fail('NOT_FOUND', 'schedule not found');
  const validated = validateTemplateItems(items);
  const now = Date.now();
  db.transaction(() => {
    db.prepare('DELETE FROM reward_schedule_items WHERE schedule_id = ? AND guild_id = ?').run(scheduleId, guildId);
    const stmt = db.prepare(`
      INSERT INTO reward_schedule_items (id, schedule_id, guild_id, name, description, quantity, criteria_json, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of validated) {
      stmt.run(randomUUID(), scheduleId, guildId, item.name, item.description, item.quantity, JSON.stringify(item.criteria), item.sort_order, now);
    }
    db.prepare('UPDATE reward_schedules SET updated_by = ?, updated_at = ? WHERE id = ?').run(actorId, now, scheduleId);
    audit({ guildId, actorId, actorRole, action: 'schedule_items_replaced', metadata: { schedule_id: scheduleId, items: validated.length } });
  })();
  dirty('reward_schedule_items', 'reward_schedules', 'reward_audit_log');
  return listScheduleItems(scheduleId, guildId);
}

export function updateSchedule(scheduleId, guildId, patch, actorId = null, actorRole = 'admin') {
  const current = getSchedule(scheduleId, guildId);
  if (!current) throw fail('NOT_FOUND', 'schedule not found');
  const merged = normalizeSchedule({ ...scheduleInputFromRow(current), ...patch });
  if (!merged.name) merged.name = current.name;
  const next = nextOccurrence(merged, new Date());
  const now = Date.now();
  db.transaction(() => {
    db.prepare(`
      UPDATE reward_schedules SET
        name = ?, enabled = ?, recurrence_type = ?, recurrence_interval = ?,
        recurrence_weekdays_json = ?, monthly_day_of_month = ?, monthly_ordinal = ?,
        monthly_weekday = ?, timezone = ?, start_at = ?, run_time = ?, end_at = ?,
        max_occurrences = ?, open_delay_hours = ?, duration_hours = ?,
        dataset_week_offset_weeks = ?, submission_deadline_weekday = ?,
        submission_deadline_time = ?, submission_deadline_timezone = ?,
        auto_open = ?, snapshot_wait_mode = ?, allow_multiple_rewards = ?,
        allow_waitlist = ?, reserve_expiry_hours = ?, promoted_confirm_hours = ?,
        confirm_received_required = ?, title_template = ?, description_template = ?,
        next_run_at = ?, updated_by = ?, updated_at = ?
      WHERE id = ? AND guild_id = ?
    `).run(...scheduleValues(merged), next ? next.opens_at.getTime() : null, actorId, now, scheduleId, guildId);
    audit({ guildId, actorId, actorRole, action: 'schedule_updated', metadata: { schedule_id: scheduleId } });
  })();
  dirty('reward_schedules', 'reward_audit_log');
  return getSchedule(scheduleId, guildId);
}

export function setScheduleEnabled(scheduleId, guildId, enabled, actorId = null, actorRole = 'admin') {
  const schedule = getSchedule(scheduleId, guildId);
  if (!schedule) throw fail('NOT_FOUND', 'schedule not found');
  const now = Date.now();
  const next = enabled ? nextOccurrence(scheduleInputFromRow(schedule), new Date()) : null;
  db.prepare('UPDATE reward_schedules SET enabled = ?, next_run_at = ?, updated_by = ?, updated_at = ? WHERE id = ? AND guild_id = ?')
    .run(boolInt(enabled), next ? next.opens_at.getTime() : null, actorId, now, scheduleId, guildId);
  audit({ guildId, actorId, actorRole, action: enabled ? 'schedule_enabled' : 'schedule_paused', metadata: { schedule_id: scheduleId } });
  dirty('reward_schedules', 'reward_audit_log');
  return getSchedule(scheduleId, guildId);
}

/** Stop a repeating reward: removes the schedule and its templates. Campaigns already made stay. */
export function deleteSchedule(scheduleId, guildId, actorId = null, actorRole = 'admin') {
  const schedule = getSchedule(scheduleId, guildId);
  if (!schedule) throw fail('NOT_FOUND', 'schedule not found');
  db.transaction(() => {
    db.prepare('DELETE FROM reward_schedule_items WHERE schedule_id = ?').run(scheduleId);
    db.prepare('DELETE FROM reward_schedules WHERE id = ? AND guild_id = ?').run(scheduleId, guildId);
    audit({ guildId, actorId, actorRole, action: 'schedule_deleted', metadata: { schedule_id: scheduleId, name: schedule.name } });
  })();
  dirty('reward_schedules', 'reward_schedule_items', 'reward_audit_log');
  return { deleted: true, scheduleId };
}

// ---------------------------------------------------------------------------
// Campaigns + reward items
// ---------------------------------------------------------------------------

export function getCampaign(campaignId, guildId) {
  return parseCampaignRow(db.prepare('SELECT * FROM reward_campaigns WHERE id = ? AND guild_id = ?').get(campaignId, guildId));
}

export function listCampaigns(guildId, { weekKey = null, status = null } = {}) {
  let sql = 'SELECT * FROM reward_campaigns WHERE guild_id = ?';
  const params = [guildId];
  if (weekKey) { sql += ' AND week_key = ?'; params.push(weekKey); }
  if (status) { sql += ' AND status = ?'; params.push(status); }
  sql += ' ORDER BY created_at DESC';
  return (db.prepare(sql).all(...params) || []).map(parseCampaignRow);
}

export function listRewardItems(campaignId, guildId) {
  return (db.prepare('SELECT * FROM reward_items WHERE campaign_id = ? AND guild_id = ? ORDER BY sort_order ASC, created_at ASC').all(campaignId, guildId) || []).map(parseItemRow);
}

export function getRewardItemById(itemId, guildId) {
  if (!guildId) {
    return parseItemRow(db.prepare('SELECT * FROM reward_items WHERE id = ?').get(itemId));
  }
  return getRewardItem(itemId, guildId);
}

export function setCampaignAnnouncement(campaignId, guildId, channelId, messageId) {
  db.prepare('UPDATE reward_campaigns SET channel_id = ?, message_id = ?, updated_at = ? WHERE id = ? AND guild_id = ?')
    .run(channelId, messageId, Date.now(), campaignId, guildId);
  dirty('reward_campaigns');
}

function getRewardItem(itemId, guildId) {
  return parseItemRow(db.prepare('SELECT * FROM reward_items WHERE id = ? AND guild_id = ?').get(itemId, guildId));
}

function insertRewardItems(campaignId, guildId, items, status, actorId, now) {
  const stmt = db.prepare(`
    INSERT INTO reward_items (
      id, campaign_id, guild_id, name, description, quantity,
      criteria_json, sort_order, status, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const ids = [];
  for (const item of items) {
    const id = randomUUID();
    stmt.run(id, campaignId, guildId, item.name, item.description || null, item.quantity, JSON.stringify(item.criteria), item.sort_order ?? 0, status, actorId, now, now);
    ids.push(id);
  }
  return ids;
}

export function createCampaign(guildId, data, actorId = null, actorRole = 'admin') {
  if (!data?.title || !String(data.title).trim()) throw fail('VALIDATION_FAILED', 'campaign title required');
  if (!data?.weekKey) throw fail('VALIDATION_FAILED', 'weekKey required');
  const items = validateTemplateItems(data.items || []);
  const status = data.status === 'open' ? 'open' : 'draft';
  // Open campaigns may collect applications before the weekly snapshot
  // locks; eligibility is evaluated at lock time (see claimReward).
  const id = randomUUID();
  const now = Date.now();
  // Open campaigns stay claimable for a 7-day claim window by default so
  // previous-week rewards remain listed for members on following days.
  const closesAt = data.closesAt ?? (status === 'open' ? now + 7 * 24 * HOUR_MS : null);
  db.transaction(() => {
    db.prepare(`
      INSERT INTO reward_campaigns (
        id, guild_id, week_key, snapshot_version, schedule_id, occurrence_key,
        title, description, status, allow_multiple_rewards, allow_waitlist,
        reserve_expiry_hours, promoted_confirm_hours, confirm_received_required,
        opens_at, closes_at, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, guildId, data.weekKey, data.snapshotVersion ?? null, null, null,
      String(data.title).trim(), data.description || null, status,
      boolInt(data.allowMultipleRewards || false), boolInt(data.allowWaitlist !== false),
      data.reserveExpiryHours ?? 24, data.promotedConfirmHours ?? 2,
      boolInt(data.confirmReceivedRequired !== false),
      data.opensAt ?? null, closesAt, actorId, now, now,
    );
    insertRewardItems(id, guildId, items, status === 'open' ? 'active' : 'draft', actorId, now);
    audit({ guildId, campaignId: id, actorId, actorRole, action: 'campaign_created', afterStatus: status, metadata: { week_key: data.weekKey, items: items.length } });
  })();
  dirty('reward_campaigns', 'reward_items', 'reward_audit_log');
  return getCampaign(id, guildId);
}

// Event start/end for a whole reward round. Leaders edit these from the
// reward form; every reward in the campaign shares the same window.
export function updateCampaign(campaignId, guildId, patch, actorId = null, actorRole = 'admin') {
  const campaign = getCampaign(campaignId, guildId);
  if (!campaign) throw fail('NOT_FOUND', 'campaign not found');
  if (['closed', 'completed', 'cancelled'].includes(campaign.status)) {
    throw fail('INVALID_STATE', `campaign is ${campaign.status}`);
  }
  const toMs = (value, name) => {
    if (value === null || value === undefined || value === '') return null;
    const ms = value instanceof Date ? value.getTime()
      : typeof value === 'number' ? value : Date.parse(String(value));
    if (!Number.isFinite(ms)) throw fail('VALIDATION_FAILED', `${name} must be a valid date`);
    return ms;
  };
  const opensAt = patch?.opensAt !== undefined ? toMs(patch.opensAt, 'opensAt') : campaign.opens_at;
  const closesAt = patch?.closesAt !== undefined ? toMs(patch.closesAt, 'closesAt') : campaign.closes_at;
  if (opensAt !== null && closesAt !== null && closesAt <= opensAt) {
    throw fail('VALIDATION_FAILED', 'Event end must be after event start');
  }
  const now = Date.now();
  db.prepare('UPDATE reward_campaigns SET opens_at = ?, closes_at = ?, updated_at = ? WHERE id = ? AND guild_id = ?')
    .run(opensAt, closesAt, now, campaignId, guildId);
  audit({
    guildId, campaignId, actorId, actorRole, action: 'campaign_updated',
    metadata: { opens_at: opensAt, closes_at: closesAt },
  });
  dirty('reward_campaigns', 'reward_audit_log');
  return getCampaign(campaignId, guildId);
}

export function openCampaign(campaignId, guildId, actorId = null, actorRole = 'admin') {
  let opened = null;
  db.transaction(() => {
    const campaign = getCampaign(campaignId, guildId);
    if (!campaign) throw fail('NOT_FOUND', 'campaign not found');
    if (campaign.status !== 'draft') throw fail('INVALID_STATE', `campaign status is ${campaign.status}`);
    const version = getLockedSnapshotVersion(guildId, campaign.week_key);
    const now = Date.now();
    db.prepare('UPDATE reward_campaigns SET status = ?, snapshot_version = ?, opens_at = COALESCE(opens_at, ?), closes_at = COALESCE(closes_at, ?), updated_at = ? WHERE id = ?')
      .run('open', campaign.snapshot_version || version || null, now, now + 7 * 24 * HOUR_MS, now, campaignId);
    db.prepare('UPDATE reward_items SET status = \'active\', updated_at = ? WHERE campaign_id = ? AND status = \'draft\'').run(now, campaignId);
    audit({ guildId, campaignId, actorId, actorRole, action: 'campaign_opened', beforeStatus: 'draft', afterStatus: 'open', metadata: { snapshot_version: version } });
    opened = getCampaign(campaignId, guildId);
  })();
  dirty('reward_campaigns', 'reward_items', 'reward_audit_log');
  return opened;
}

export function addRewardItem(campaignId, guildId, item, actorId = null, actorRole = 'admin') {
  const campaign = getCampaign(campaignId, guildId);
  if (!campaign) throw fail('NOT_FOUND', 'campaign not found');
  if (['closed', 'completed', 'cancelled'].includes(campaign.status)) {
    throw fail('INVALID_STATE', `campaign is ${campaign.status}`);
  }
  const [validated] = validateTemplateItems([{ ...item, sort_order: item.sort_order ?? 999 }]);
  const id = randomUUID();
  const now = Date.now();
  db.prepare(`
    INSERT INTO reward_items (
      id, campaign_id, guild_id, name, description, quantity,
      criteria_json, sort_order, status, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, campaignId, guildId, validated.name, validated.description, validated.quantity,
    JSON.stringify(validated.criteria), validated.sort_order,
    item.status === 'paused' ? 'paused' : (campaign.status === 'open' ? 'active' : 'draft'), actorId, now, now,
  );
  audit({ guildId, campaignId, rewardItemId: id, actorId, actorRole, action: 'reward_item_added', metadata: { name: validated.name, quantity: validated.quantity } });
  dirty('reward_items', 'reward_audit_log');
  return getRewardItem(id, guildId);
}

const SELF_WITHDRAWN = 'self_withdrawn';
const SLOT_CONSUMING_STATUSES = ['reserved', 'pending_confirmation', 'distributed', 'received'];
// Everyone who is on the item's list. "Left" in announcements follows
// registrations (applied included), not only slots already reserved.
const REGISTERED_STATUSES = ['applied', 'reserved', 'pending_confirmation', 'waitlisted', 'distributed', 'received'];
const ACTIVE_CLAIM_STATUSES = [...SLOT_CONSUMING_STATUSES, 'waitlisted', 'applied'];

function slotConsumingCount(itemId) {
  const row = db.prepare(`
    SELECT COUNT(*) AS c FROM reward_claims
    WHERE reward_item_id = ? AND status IN (${SLOT_CONSUMING_STATUSES.map(() => '?').join(',')})
  `).get(itemId, ...SLOT_CONSUMING_STATUSES);
  return row?.c || 0;
}

function nextFreeSlotNumber(itemId, quantity = 0) {
  const rows = db.prepare(`
    SELECT slot_number FROM reward_claims
    WHERE reward_item_id = ? AND status IN (${SLOT_CONSUMING_STATUSES.map(() => '?').join(',')})
      AND slot_number IS NOT NULL
  `).all(itemId, ...SLOT_CONSUMING_STATUSES) || [];
  const used = new Set(rows.map((r) => Number(r.slot_number)).filter((n) => Number.isInteger(n) && n >= 1));
  let slot = 1;
  const max = Math.max(Number(quantity) || 0, used.size + 1);
  while (slot <= max && used.has(slot)) slot++;
  return slot;
}

export function updateRewardItem(itemId, guildId, patch, actorId = null, actorRole = 'admin') {
  const item = getRewardItem(itemId, guildId);
  if (!item) throw fail('NOT_FOUND', 'reward item not found');
  const campaign = getCampaign(item.campaign_id, guildId);
  if (['closed', 'completed', 'cancelled'].includes(campaign.status)) {
    throw fail('INVALID_STATE', `campaign is ${campaign.status}`);
  }
  const activeClaims = db.prepare(`
    SELECT COUNT(*) AS c FROM reward_claims WHERE reward_item_id = ? AND status IN (${ACTIVE_CLAIM_STATUSES.map(() => '?').join(',')})
  `).get(itemId, ...ACTIVE_CLAIM_STATUSES)?.c || 0;
  if (patch.criteria !== undefined && activeClaims > 0) {
    throw fail('CRITERIA_LOCKED', 'criteria cannot change after claims exist on this item');
  }
  if (patch.quantity !== undefined) {
    const q = Number.parseInt(String(patch.quantity), 10);
    if (!Number.isInteger(q) || q < 1) throw fail('VALIDATION_FAILED', 'quantity must be a positive integer');
    if (q < slotConsumingCount(itemId)) throw fail('QUANTITY_BELOW_CLAIMED', 'quantity cannot be below slot-consuming claims');
  }
  let criteriaJson = item.criteria_json;
  if (patch.criteria !== undefined) {
    const v = validateCriteria(patch.criteria);
    if (!v.valid) throw fail('VALIDATION_FAILED', v.errors.join('; '), { errors: v.errors });
    criteriaJson = JSON.stringify(v.normalized);
  }
  const now = Date.now();
  const newQuantity = patch.quantity !== undefined ? Number.parseInt(String(patch.quantity), 10) : item.quantity;
  db.transaction(() => {
    db.prepare(`
      UPDATE reward_items SET
        name = ?, description = ?, quantity = ?, criteria_json = ?, sort_order = ?, status = ?, updated_at = ?
      WHERE id = ? AND guild_id = ?
    `).run(
      patch.name !== undefined ? String(patch.name) : item.name,
      patch.description !== undefined ? patch.description : item.description,
      newQuantity,
      criteriaJson,
      patch.sort_order !== undefined ? patch.sort_order : item.sort_order,
      patch.status !== undefined ? patch.status : item.status,
      now, itemId, guildId,
    );
    audit({ guildId, campaignId: item.campaign_id, rewardItemId: itemId, actorId, actorRole, action: 'reward_item_updated', metadata: { patch: Object.keys(patch) } });
    // Growth frees slots: promote waitlisted claims into them right away.
    if (campaign && !['closed', 'completed', 'cancelled'].includes(campaign.status)) {
      while (slotConsumingCount(itemId) < newQuantity) {
        if (!promoteNextInTx(itemId, guildId, campaign, now, actorId)) break;
      }
    }
  })();
  dirty('reward_items', 'reward_audit_log', 'reward_claims');
  return getRewardItem(itemId, guildId);
}

export function deleteRewardItem(itemId, guildId, actorId = null, actorRole = 'admin') {
  const item = getRewardItem(itemId, guildId);
  if (!item) throw fail('NOT_FOUND', 'reward item not found');
  // Rewards already handed out stay as history. Everything else players
  // ticked is dropped together with the reward.
  const handedOut = db.prepare("SELECT COUNT(*) AS c FROM reward_claims WHERE reward_item_id = ? AND status IN ('distributed', 'received')").get(itemId)?.c || 0;
  if (handedOut > 0) {
    throw fail('ITEM_HAS_CLAIMS', `This reward was already handed out to ${handedOut} player(s), so it stays in the history.`);
  }
  db.transaction(() => {
    db.prepare('DELETE FROM reward_claims WHERE reward_item_id = ? AND guild_id = ?').run(itemId, guildId);
    db.prepare('DELETE FROM reward_items WHERE id = ? AND guild_id = ?').run(itemId, guildId);
    audit({
      guildId, campaignId: item.campaign_id, rewardItemId: itemId, actorId, actorRole,
      action: 'reward_item_deleted', metadata: { name: item.name, quantity: item.quantity },
    });
  })();
  dirty('reward_claims', 'reward_items', 'reward_audit_log');
  return { deleted: true, itemId };
}

export function clearGuildRewardData(guildId, actorId = null, actorRole = 'admin') {
  const counts = {};
  db.transaction(() => {
    counts.claims = db.prepare('DELETE FROM reward_claims WHERE guild_id = ?').run(guildId).changes || 0;
    counts.items = db.prepare('DELETE FROM reward_items WHERE guild_id = ?').run(guildId).changes || 0;
    counts.campaigns = db.prepare('DELETE FROM reward_campaigns WHERE guild_id = ?').run(guildId).changes || 0;
    counts.scheduleItems = db.prepare('DELETE FROM reward_schedule_items WHERE guild_id = ?').run(guildId).changes || 0;
    counts.schedules = db.prepare('DELETE FROM reward_schedules WHERE guild_id = ?').run(guildId).changes || 0;
    // Screenshot submissions and the weekly scores built from them, so a
    // fresh OCR upload starts from an empty slate.
    counts.reportRows = db.prepare('DELETE FROM guild_activity_report_rows WHERE guild_id = ?').run(guildId).changes || 0;
    counts.reports = db.prepare('DELETE FROM guild_activity_reports WHERE guild_id = ?').run(guildId).changes || 0;
    counts.weekly = db.prepare('DELETE FROM guild_activity_weekly WHERE guild_id = ?').run(guildId).changes || 0;
    counts.audit = db.prepare(`
      DELETE FROM reward_audit_log
      WHERE guild_id = ? AND (
        campaign_id IS NOT NULL
        OR report_id IS NOT NULL
        OR action LIKE 'campaign\\_%' ESCAPE '\\'
        OR action LIKE 'claim\\_%' ESCAPE '\\'
        OR action LIKE 'schedule\\_%' ESCAPE '\\'
        OR action LIKE 'reward_item\\_%' ESCAPE '\\'
      )
    `).run(guildId).changes || 0;
    audit({ guildId, actorId, actorRole, action: 'rewards_cleared', metadata: counts });
  })();
  dirty('reward_claims', 'reward_items', 'reward_campaigns', 'reward_schedule_items', 'reward_schedules', 'reward_audit_log',
    'guild_activity_reports', 'guild_activity_report_rows', 'guild_activity_weekly');
  return counts;
}

export function countEligibleForItem(itemId, guildId) {
  const item = getRewardItem(itemId, guildId);
  if (!item) throw fail('NOT_FOUND', 'reward item not found');
  const campaign = getCampaign(item.campaign_id, guildId);
  const rows = latestLockedWeeklyRows(guildId, campaign.week_key);
  return countEligible(item.criteria, rows);
}

// ---------------------------------------------------------------------------
// Claims (FCFS)
// ---------------------------------------------------------------------------

function attachWaitlistPositions(claimRows) {
  const byItem = new Map();
  const sorted = [...claimRows].sort((a, b) => a.claimed_at - b.claimed_at);
  for (const c of sorted) {
    if (c.status !== 'waitlisted') continue;
    const arr = byItem.get(c.reward_item_id) || [];
    arr.push(c.id);
    byItem.set(c.reward_item_id, arr);
  }
  return claimRows.map((c) => {
    if (c.status !== 'waitlisted') return { ...c, waitlist_position: null };
    return { ...c, waitlist_position: (byItem.get(c.reward_item_id) || []).indexOf(c.id) + 1 };
  });
}

export function claimReward({ campaignId, itemId, guildId, userId, actorId = null, bypassMembership = false, reason = null }) {
  let result = null;
  db.transaction(() => {
    const now = Date.now();
    const manualReason = bypassMembership ? (String(reason || '').trim() || 'no reason given') : null;
    const claimSource = bypassMembership ? 'admin_claim' : 'self';
    const claimActorRole = bypassMembership ? 'admin' : 'player';
    const campaign = getCampaign(campaignId, guildId);
    if (!campaign) throw fail('NOT_FOUND', 'campaign not found');
    const item = getRewardItem(itemId, guildId);
    if (!item || item.campaign_id !== campaignId) throw fail('NOT_FOUND', 'reward item not found');
    if (!['open', 'distributing'].includes(campaign.status)) throw fail('CAMPAIGN_NOT_OPEN', `campaign status is ${campaign.status}`);
    if (item.status !== 'active') throw fail('ITEM_NOT_ACTIVE', `reward item status is ${item.status}`);
    if (campaign.opens_at && now < campaign.opens_at) throw fail('CAMPAIGN_NOT_OPEN', 'campaign has not opened yet');
    if (campaign.closes_at && now > campaign.closes_at) throw fail('CAMPAIGN_CLOSED', 'campaign has closed');

    let existing = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE reward_item_id = ? AND user_id = ?').get(itemId, userId));
    if (existing && existing.status === 'released' && existing.release_reason === SELF_WITHDRAWN) {
      // The player opted out earlier and now wants it again: start fresh.
      db.prepare('DELETE FROM reward_claims WHERE id = ?').run(existing.id);
      existing = null;
    }
    if (existing) {
      result = { claim: existing, existing: true };
      return;
    }

    const lockedVersion = getLockedSnapshotVersion(guildId, campaign.week_key);
    let weekly = null;
    let weeklyForEval = null;
    let evaluation = null;

    const checkAllowMultiple = () => {
      if (!campaign.allow_multiple_rewards) {
        const held = db.prepare(`
          SELECT COUNT(*) AS c FROM reward_claims
          WHERE campaign_id = ? AND user_id = ? AND status IN (${ACTIVE_CLAIM_STATUSES.map(() => '?').join(',')})
        `).get(campaignId, userId, ...ACTIVE_CLAIM_STATUSES)?.c || 0;
        if (held > 0) throw fail('ALREADY_HAS_REWARD', 'campaign allows only one reward per player');
      }
    };
    const checkMembership = () => {
      if (bypassMembership) return;
      const membership = getGuildMembership(guildId, userId);
      if (!membership || membership.status !== 'approved') {
        throw fail('NOT_GUILD_MEMBER', 'Guild leader must accept you as a guild member before you can reserve rewards.', {
          membershipStatus: membership?.status || 'none',
        });
      }
    };

    if (!lockedVersion) {
      // Pre-lock application: record intent now. Eligibility is evaluated
      // when the weekly snapshot locks (evaluateAppliedClaimsTx), in
      // application-time order per reward item.
      checkMembership();
      checkAllowMultiple();
      const appliedClaimId = randomUUID();
      db.prepare(`
        INSERT INTO reward_claims (
          id, campaign_id, reward_item_id, guild_id, user_id, ign_registered,
          eligibility_snapshot_json, status, queue_kind, slot_number, source,
          claimed_at, reserved_expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'applied', 'applied', NULL, ?, ?, NULL)
      `).run(
        appliedClaimId, campaignId, itemId, guildId, userId, resolveClaimIgn(guildId, userId),
        JSON.stringify({
          pending_evaluation: true, week_key: campaign.week_key, criteria: item.criteria,
          ...(manualReason ? { manual_override_reason: manualReason } : {}),
        }),
        claimSource, now,
      );
      audit({
        guildId, campaignId, rewardItemId: itemId, claimId: appliedClaimId,
        actorId: actorId || userId, actorRole: claimActorRole, action: 'claim_applied',
        targetUserId: userId, afterStatus: 'applied', reason: manualReason,
        metadata: manualReason ? { manual_override_reason: manualReason } : null,
      });
      result = {
        claim: parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ?').get(appliedClaimId)),
        existing: false,
      };
      return;
    }

    weekly = db.prepare(`
      SELECT * FROM guild_activity_weekly
      WHERE guild_id = ? AND week_key = ? AND user_id = ? AND consensus_status = 'locked'
      ORDER BY snapshot_version DESC LIMIT 1
    `).get(guildId, campaign.week_key, userId);
    if (weekly) {
      weeklyForEval = { ...weekly, card: parseJson(weekly.card_json, null) };
      evaluation = evaluateCriteria(item.criteria, weeklyForEval);
      if (!evaluation.valid) throw fail('INVALID_CRITERIA', evaluation.errors.join('; '), { evaluation });
    }
    if (!weekly || !evaluation.eligible) {
      // The player still wants this reward: keep their name on the list.
      // It is re-evaluated whenever a newer snapshot locks (e.g. after they
      // upload a better screenshot), so they can qualify later.
      checkMembership();
      checkAllowMultiple();
      const waitId = randomUUID();
      const reason = weekly ? 'criteria_not_met' : 'no_locked_activity';
      db.prepare(`
        INSERT INTO reward_claims (
          id, campaign_id, reward_item_id, guild_id, user_id, ign_registered,
          eligibility_snapshot_json, status, queue_kind, slot_number, source,
          claimed_at, reserved_expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'not_eligible', 'applied', NULL, ?, ?, NULL)
      `).run(
        waitId, campaignId, itemId, guildId, userId, weekly?.ign_registered || resolveClaimIgn(guildId, userId),
        JSON.stringify({
          week_key: campaign.week_key, wants_reward: true, reason, evaluation,
          ...(manualReason ? { manual_override_reason: manualReason } : {}),
        }),
        claimSource, now,
      );
      audit({
        guildId, campaignId, rewardItemId: itemId, claimId: waitId,
        actorId: actorId || userId, actorRole: claimActorRole, action: 'claim_wanted_not_qualified',
        targetUserId: userId, afterStatus: 'not_eligible', reason,
        metadata: manualReason ? { manual_override_reason: manualReason } : null,
      });
      result = { claim: parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ?').get(waitId)), existing: false, notQualified: true };
      return;
    }

    // Guild membership gate: owner/admin must have accepted this user as a
    // guild member before a slot/waitlist place can be reserved. Manual
    // admin assignments pass bypassMembership with an audit reason.
    checkMembership();
    if (campaign.snapshot_version !== lockedVersion) {
      db.prepare('UPDATE reward_campaigns SET snapshot_version = ?, updated_at = ? WHERE id = ?').run(lockedVersion, now, campaignId);
    }

    if (!campaign.allow_multiple_rewards) {
      const held = db.prepare(`
        SELECT COUNT(*) AS c FROM reward_claims
        WHERE campaign_id = ? AND user_id = ? AND status IN (${ACTIVE_CLAIM_STATUSES.map(() => '?').join(',')})
      `).get(campaignId, userId, ...ACTIVE_CLAIM_STATUSES)?.c || 0;
      if (held > 0) throw fail('ALREADY_HAS_REWARD', 'campaign allows only one reward per player');
    }

    const slotCount = slotConsumingCount(itemId);
    const claimId = randomUUID();
    const needsLeaderConfirmation = rowNeedsLeaderConfirmation(weekly);
    const eligibleSnapshot = {
      week_key: campaign.week_key,
      snapshot_version: weekly.snapshot_version,
      ign_registered: weekly.ign_registered,
      values: {
        last_week_activity: weekly.last_week_activity,
        weekly_activity_table: weekly.weekly_activity_table,
        hero_realm_clears: weekly.hero_realm_clears,
        level: weekly.level,
        position: weekly.position,
        activity_rank: weekly.activity_rank,
        card: weeklyForEval.card,
      },
      consensus_flags: weeklyConsensusFlags(weekly),
      verification_status: weekly.verification_status || null,
      requires_leader_confirmation: needsLeaderConfirmation,
      ...(manualReason ? { manual_override_reason: manualReason } : {}),
      evaluation,
    };
    let status;
    let queueKind;
    let slotNumber = null;
    let expiresAt = null;
    if (needsLeaderConfirmation) {
      // Flagged row (disagreement, client-only source, failed verification):
      // keep as a request for a leader to confirm instead of reserving now.
      status = 'applied';
      queueKind = 'applied';
    } else if (slotCount < item.quantity) {
      status = 'reserved';
      queueKind = 'slot';
      slotNumber = nextFreeSlotNumber(itemId, item.quantity);
      expiresAt = now + (campaign.reserve_expiry_hours || 24) * HOUR_MS;
    } else {
      // All slots are already taken or marked as awarded. The player can still
      // apply; they join the standby queue and get next priority if a slot is
      // released, expires, or a holder is disqualified before close.
      status = 'waitlisted';
      queueKind = campaign.allow_waitlist ? 'waitlist' : 'standby';
    }
    db.prepare(`
      INSERT INTO reward_claims (
        id, campaign_id, reward_item_id, guild_id, user_id, ign_registered,
        eligibility_snapshot_json, status, queue_kind, slot_number, source,
        claimed_at, reserved_expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      claimId, campaignId, itemId, guildId, userId, weekly.ign_registered,
      JSON.stringify(eligibleSnapshot), status, queueKind, slotNumber,
      claimSource, now, expiresAt,
    );
    audit({
      guildId, campaignId, rewardItemId: itemId, claimId,
      actorId: actorId || userId, actorRole: claimActorRole,
      action: status === 'reserved' ? 'claim_reserved'
        : status === 'applied' ? 'claim_pending_confirmation'
          : queueKind === 'standby' ? 'claim_standby' : 'claim_waitlisted',
      targetUserId: userId, afterStatus: status,
      reason: status === 'applied' ? 'flagged_row_requires_leader_confirmation' : manualReason,
      metadata: {
        slot_number: slotNumber, queue_kind: queueKind,
        ...(manualReason ? { manual_override_reason: manualReason } : {}),
        ...(status === 'applied' ? { requires_leader_confirmation: true, consensus_flags: eligibleSnapshot.consensus_flags } : {}),
      },
    });
    const claim = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ?').get(claimId));
    result = {
      claim,
      existing: false,
      ...(needsLeaderConfirmation ? {
        requiresLeaderConfirmation: true,
        message: 'A guild leader needs to confirm this reward first.',
      } : {}),
    };
  })();
  dirty('reward_claims', 'reward_audit_log');
  return result;
}

export function listClaims(campaignId, guildId, { itemId = null, status = null, userId = null } = {}) {
  let sql = 'SELECT * FROM reward_claims WHERE campaign_id = ? AND guild_id = ?';
  const params = [campaignId, guildId];
  if (itemId) { sql += ' AND reward_item_id = ?'; params.push(itemId); }
  if (status) { sql += ' AND status = ?'; params.push(status); }
  if (userId) { sql += ' AND user_id = ?'; params.push(userId); }
  sql += ' ORDER BY claimed_at ASC';
  const rows = (db.prepare(sql).all(...params) || []).map(parseClaimRow);
  // Waitlist positions must be computed over all waitlisted for the item.
  const allWait = (db.prepare('SELECT * FROM reward_claims WHERE campaign_id = ? AND guild_id = ? AND status = \'waitlisted\' ORDER BY claimed_at ASC').all(campaignId, guildId) || []).map(parseClaimRow);
  const withPos = attachWaitlistPositions([...rows, ...allWait.filter((w) => !rows.some((r) => r.id === w.id))]);
  return withPos.filter((c) => rows.some((r) => r.id === c.id)).map(enrichClaimIgn);
}

export function getClaim(claimId, guildId) {
  const claim = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ? AND guild_id = ?').get(claimId, guildId));
  if (!claim) return null;
  return listClaims(claim.campaign_id, guildId, { userId: claim.user_id }).find((c) => c.id === claimId) || claim;
}

function promoteNextInTx(itemId, guildId, campaign, now, actorId) {
  // Standby is always available, even when the campaign-level waitlist is
  // disabled: if every slot was marked/taken, the queue still moves up when a
  // slot frees before close.
  const next = parseClaimRow(db.prepare(`
    SELECT * FROM reward_claims
    WHERE reward_item_id = ? AND guild_id = ? AND status = 'waitlisted'
    ORDER BY claimed_at ASC LIMIT 1
  `).get(itemId, guildId));
  if (!next) return null;
  const expiresAt = now + (campaign.promoted_confirm_hours || 2) * HOUR_MS;
  const item = getRewardItem(itemId, guildId);
  db.prepare(`
    UPDATE reward_claims SET status = 'pending_confirmation', queue_kind = 'slot',
      slot_number = ?, promoted_at = ?, reserved_expires_at = ?
    WHERE id = ?
  `).run(
    nextFreeSlotNumber(itemId, item?.quantity || 0), now, expiresAt, next.id,
  );
  audit({
    guildId, campaignId: next.campaign_id, rewardItemId: itemId, claimId: next.id,
    actorId, actorRole: 'system', action: 'claim_promoted',
    targetUserId: next.user_id, beforeStatus: 'waitlisted', afterStatus: 'pending_confirmation',
  });
  return parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ?').get(next.id));
}

export function releaseClaim(claimId, guildId, actorId = null, actorRole = 'admin', { reason = null, disqualify = false, expired = false } = {}) {
  let result = null;
  db.transaction(() => {
    const now = Date.now();
    const claim = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ? AND guild_id = ?').get(claimId, guildId));
    if (!claim) throw fail('NOT_FOUND', 'claim not found');
    const preGiven = ['reserved', 'pending_confirmation', 'waitlisted', 'applied', 'not_eligible'];
    const releasable = (disqualify || expired) ? preGiven : [...preGiven, 'distributed', 'received'];
    if (!releasable.includes(claim.status)) {
      throw fail('INVALID_STATE', `cannot release claim in status ${claim.status}`);
    }
    const campaign = getCampaign(claim.campaign_id, guildId);
    const item = getRewardItem(claim.reward_item_id, guildId);
    const newStatus = disqualify ? 'disqualified' : expired ? 'expired' : 'released';
    const wasSlot = SLOT_CONSUMING_STATUSES.includes(claim.status);
    if (disqualify) {
      db.prepare('UPDATE reward_claims SET status = ?, disqualified_by = ?, disqualified_at = ?, disqualify_reason = ?, reserved_expires_at = NULL WHERE id = ?')
        .run(newStatus, actorId, now, reason, claimId);
    } else {
      db.prepare('UPDATE reward_claims SET status = ?, released_by = ?, released_at = ?, release_reason = ?, reserved_expires_at = NULL WHERE id = ?')
        .run(newStatus, actorId, now, reason, claimId);
    }
    audit({
      guildId, campaignId: claim.campaign_id, rewardItemId: claim.reward_item_id, claimId,
      actorId, actorRole, action: disqualify ? 'claim_disqualified' : expired ? 'claim_expired' : 'claim_released',
      targetUserId: claim.user_id, beforeStatus: claim.status, afterStatus: newStatus, reason,
    });
    let promoted = null;
    const campaignClosed = !campaign || ['closed', 'completed', 'cancelled'].includes(campaign.status)
      || (campaign.closes_at && now > campaign.closes_at);
    // A leader can hand out more than planned; then the freed place is not free.
    if (wasSlot && item && campaign && !campaignClosed && slotConsumingCount(item.id) < item.quantity) {
      promoted = promoteNextInTx(item.id, guildId, campaign, now, actorId);
    }
    result = {
      claim: parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ?').get(claimId)),
      promoted,
    };
  })();
  dirty('reward_claims', 'reward_audit_log');
  return result;
}

/**
 * A player opts out of a reward they ticked earlier, even when they qualify.
 * Only their own claim, and only before it is handed out.
 */
export function withdrawClaim(claimId, guildId, userId) {
  const current = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ? AND guild_id = ? AND user_id = ?').get(claimId, guildId, userId));
  if (!current) throw fail('NOT_FOUND', 'claim not found for this user');
  if (['distributed', 'received'].includes(current.status)) {
    throw fail('INVALID_STATE', `cannot withdraw claim in status ${current.status}`);
  }
  return releaseClaim(claimId, guildId, userId, 'player', { reason: SELF_WITHDRAWN });
}

export function markDistributed(claimId, guildId, actorId = null, actorRole = 'admin') {
  let claim = null;
  db.transaction(() => {
    const now = Date.now();
    const current = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ? AND guild_id = ?').get(claimId, guildId));
    if (!current) throw fail('NOT_FOUND', 'claim not found');
    // A leader may also hand a reward out by hand before the week is judged
    // (applied / waitlisted / not_eligible). That manual override must not
    // switch an open campaign to distributing, or other members could no
    // longer pick rewards for the running week.
    const slotStates = ['reserved', 'pending_confirmation'];
    const manualStates = ['applied', 'waitlisted', 'not_eligible'];
    if (!slotStates.includes(current.status) && !manualStates.includes(current.status)) {
      throw fail('INVALID_STATE', `cannot distribute claim in status ${current.status}`);
    }
    db.prepare('UPDATE reward_claims SET status = \'distributed\', distributed_by = ?, distributed_at = ?, reserved_expires_at = NULL WHERE id = ?')
      .run(actorId, now, claimId);
    if (slotStates.includes(current.status)) {
      db.prepare('UPDATE reward_campaigns SET status = \'distributing\', updated_at = ? WHERE id = ? AND status = \'open\'').run(now, current.campaign_id);
    }
    audit({
      guildId, campaignId: current.campaign_id, rewardItemId: current.reward_item_id, claimId,
      actorId, actorRole, action: 'claim_distributed', targetUserId: current.user_id,
      beforeStatus: current.status, afterStatus: 'distributed',
      metadata: slotStates.includes(current.status) ? null : { manual: true },
    });
    claim = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ?').get(claimId));
  })();
  dirty('reward_claims', 'reward_campaigns', 'reward_audit_log');
  return claim;
}

/**
 * Leader undoes "rewarded": the claim goes back to the status it had right
 * before it was marked given (read from the audit log), else `reserved`.
 */
export function undoDistributed(claimId, guildId, actorId = null, actorRole = 'admin') {
  let claim = null;
  db.transaction(() => {
    const current = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ? AND guild_id = ?').get(claimId, guildId));
    if (!current) throw fail('NOT_FOUND', 'claim not found');
    if (!['distributed', 'received'].includes(current.status)) {
      throw fail('INVALID_STATE', `claim is not marked as given (status ${current.status})`);
    }
    const last = db.prepare(`
      SELECT before_status FROM reward_audit_log
      WHERE claim_id = ? AND guild_id = ? AND action = 'claim_distributed'
      ORDER BY created_at DESC LIMIT 1
    `).get(claimId, guildId);
    const allowed = ['reserved', 'pending_confirmation', 'applied', 'waitlisted', 'not_eligible'];
    const back = allowed.includes(last?.before_status) ? last.before_status : 'reserved';
    // A held place needs an end again, or it would stay blocked for good.
    const campaign = getCampaign(current.campaign_id, guildId);
    const holdHours = back === 'reserved' ? (campaign?.reserve_expiry_hours || 24)
      : back === 'pending_confirmation' ? (campaign?.promoted_confirm_hours || 2) : 0;
    db.prepare('UPDATE reward_claims SET status = ?, distributed_by = NULL, distributed_at = NULL, received_confirmed_at = NULL, reserved_expires_at = ? WHERE id = ?')
      .run(back, holdHours ? Date.now() + holdHours * HOUR_MS : null, claimId);
    audit({
      guildId, campaignId: current.campaign_id, rewardItemId: current.reward_item_id, claimId,
      actorId, actorRole, action: 'claim_distribution_undone', targetUserId: current.user_id,
      beforeStatus: current.status, afterStatus: back,
    });
    claim = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ?').get(claimId));
  })();
  dirty('reward_claims', 'reward_audit_log');
  return claim;
}

export function confirmReceived(claimId, guildId, userId) {
  const current = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ? AND guild_id = ? AND user_id = ?').get(claimId, guildId, userId));
  if (!current) throw fail('NOT_FOUND', 'claim not found for this user');
  if (current.status !== 'distributed') throw fail('INVALID_STATE', `cannot confirm receipt in status ${current.status}`);
  const now = Date.now();
  db.prepare('UPDATE reward_claims SET status = \'received\', received_confirmed_at = ? WHERE id = ?').run(now, claimId);
  audit({
    guildId, campaignId: current.campaign_id, rewardItemId: current.reward_item_id, claimId,
    actorId: userId, actorRole: 'player', action: 'claim_received', targetUserId: userId,
    beforeStatus: 'distributed', afterStatus: 'received',
  });
  dirty('reward_claims', 'reward_audit_log');
  return parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ?').get(claimId));
}

export function confirmPromotion(claimId, guildId, userId) {
  let claim = null;
  db.transaction(() => {
    const now = Date.now();
    const current = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ? AND guild_id = ? AND user_id = ?').get(claimId, guildId, userId));
    if (!current) throw fail('NOT_FOUND', 'claim not found for this user');
    if (current.status !== 'pending_confirmation') throw fail('INVALID_STATE', `claim status is ${current.status}`);
    if (current.reserved_expires_at && now > current.reserved_expires_at) {
      throw fail('CLAIM_EXPIRED', 'promotion window has expired');
    }
    const campaign = getCampaign(current.campaign_id, guildId);
    if (!campaign || ['closed', 'completed', 'cancelled'].includes(campaign.status)
      || (campaign.closes_at && now > campaign.closes_at)) {
      throw fail('CAMPAIGN_CLOSED', 'campaign has closed');
    }
    const expiresAt = now + (campaign?.reserve_expiry_hours || 24) * HOUR_MS;
    db.prepare('UPDATE reward_claims SET status = \'reserved\', reserved_expires_at = ? WHERE id = ?').run(expiresAt, claimId);
    audit({
      guildId, campaignId: current.campaign_id, rewardItemId: current.reward_item_id, claimId,
      actorId: userId, actorRole: 'player', action: 'promotion_confirmed', targetUserId: userId,
      beforeStatus: 'pending_confirmation', afterStatus: 'reserved',
    });
    claim = parseClaimRow(db.prepare('SELECT * FROM reward_claims WHERE id = ?').get(claimId));
  })();
  dirty('reward_claims', 'reward_audit_log');
  return claim;
}

export function expireDueClaims({ now = new Date() } = {}) {
  const nowMs = now.getTime();
  const due = db.prepare(`
    SELECT id, guild_id FROM reward_claims
    WHERE status IN ('reserved', 'pending_confirmation')
      AND reserved_expires_at IS NOT NULL AND reserved_expires_at <= ?
    ORDER BY reserved_expires_at ASC LIMIT 200
  `).all(nowMs) || [];
  let expired = 0;
  for (const row of due) {
    try {
      releaseClaim(row.id, row.guild_id, 'system', 'system', { expired: true, reason: 'expiry_window_passed' });
      expired++;
    } catch {}
  }
  if (expired > 0) dirty('reward_claims', 'reward_audit_log');
  return expired;
}

export function closeDueCampaigns({ now = new Date() } = {}) {
  const nowMs = now.getTime();
  const rows = db.prepare(`
    SELECT id, guild_id FROM reward_campaigns
    WHERE status IN ('open', 'distributing') AND closes_at IS NOT NULL AND closes_at <= ?
  `).all(nowMs) || [];
  let ended = 0;
  for (const r of rows) {
    db.transaction(() => {
      const campaign = parseCampaignRow(db.prepare('SELECT * FROM reward_campaigns WHERE id = ? AND guild_id = ?').get(r.id, r.guild_id));
      if (!campaign || !['open', 'distributing'].includes(campaign.status)) return;
      db.prepare('UPDATE reward_campaigns SET status = \'closed\', updated_at = ? WHERE id = ?').run(nowMs, r.id);
      audit({ guildId: r.guild_id, campaignId: r.id, actorId: 'system', actorRole: 'system', action: 'campaign_closed_deadline', beforeStatus: campaign.status, afterStatus: 'closed' });
      // Unanswered promotion offers and waitlists end on close; reserved
      // slots stay so leaders can still hand them out.
      const claims = db.prepare(`
        SELECT * FROM reward_claims
        WHERE campaign_id = ? AND guild_id = ? AND status IN ('waitlisted', 'pending_confirmation')
      `).all(r.id, r.guild_id) || [];
      for (const c of claims) {
        db.prepare(`
          UPDATE reward_claims
          SET status = 'expired', released_by = ?, released_at = ?, release_reason = 'campaign_closed',
              reserved_expires_at = NULL
          WHERE id = ?
        `).run('system', nowMs, c.id);
        audit({
          guildId: r.guild_id, campaignId: r.id, rewardItemId: c.reward_item_id, claimId: c.id,
          actorId: 'system', actorRole: 'system', action: 'claim_expired',
          targetUserId: c.user_id, beforeStatus: c.status, afterStatus: 'expired',
          reason: 'campaign_closed',
        });
        ended++;
      }
    })();
  }
  if (rows.length || ended) dirty('reward_campaigns', 'reward_claims', 'reward_audit_log');
  return rows.length;
}

// ---------------------------------------------------------------------------
// Recurring generation
// ---------------------------------------------------------------------------

/** Why a schedule opened no round, in words for the admin who asked for one. */
export const NO_ROUND_REASONS = {
  paused: 'This schedule is paused. Resume it first.',
  not_started: 'The first round of this schedule has not started yet.',
  exists: 'The current round of this schedule was already created.',
  points_not_saved: 'No round was created: the points of that week are not saved yet, and this schedule skips weeks without saved points.',
  nobody_can_qualify: 'No round was created: nobody has points for the week these rewards are judged on, and uploads for that week are closed.',
};

export function generateCampaignsForSchedule(scheduleId, guildId, { now = new Date(), snapshotLockedForWeek = null, onSkip = () => {} } = {}) {
  const skip = (reason) => { onSkip(reason); return []; };
  const schedule = getSchedule(scheduleId, guildId);
  if (!schedule) throw fail('NOT_FOUND', 'schedule not found');
  if (!schedule.enabled) return skip('paused');
  const normalized = normalizeSchedule(scheduleInputFromRow(schedule));
  // Only the occurrences that have already opened matter here. Walking 10,000
  // future occurrences of an open-ended schedule every scheduler tick (60s)
  // kept the free Render instance at its CPU cap.
  const due = computeOccurrences(normalized, { from: new Date(normalized.start_at), until: now, count: 10000 });
  if (!due.length) return skip('not_started');
  const occurrence = due[due.length - 1];
  const occurrenceKey = `${scheduleId}:${occurrence.occurrence_at.getTime()}`;
  const existing = db.prepare('SELECT id FROM reward_campaigns WHERE guild_id = ? AND occurrence_key = ?').get(guildId, occurrenceKey);
  const next = nextOccurrence(normalized, new Date(now.getTime() + 1000));
  if (existing) {
    // Runs every minute. Writing an unchanged row would upload the table to GitHub each time.
    const nextRunAt = next ? next.opens_at.getTime() : null;
    const info = db.prepare(`
      UPDATE reward_schedules SET next_run_at = ?, occurrence_count = ?, updated_at = ?
      WHERE id = ? AND (next_run_at IS NOT ? OR occurrence_count IS NOT ?)
    `).run(nextRunAt, occurrence.occurrence_index, Date.now(), scheduleId, nextRunAt, occurrence.occurrence_index);
    if (info.changes > 0) dirty('reward_schedules');
    return skip('exists');
  }
  const locked = snapshotLockedForWeek
    ? Boolean(snapshotLockedForWeek(occurrence.week_key))
    : hasLockedSnapshot(guildId, occurrence.week_key);
  if (normalized.snapshot_wait_mode === 'skip' && normalized.auto_open && !locked) {
    db.transaction(() => {
      db.prepare('UPDATE reward_schedules SET occurrence_count = ?, last_generated_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?')
        .run(occurrence.occurrence_index, now.getTime(), next ? next.opens_at.getTime() : null, now.getTime(), scheduleId);
      audit({ guildId, actorId: 'system', actorRole: 'system', action: 'schedule_occurrence_skipped', metadata: { schedule_id: scheduleId, occurrence_key: occurrenceKey, week_key: occurrence.week_key } });
    })();
    dirty('reward_schedules', 'reward_audit_log');
    return skip('points_not_saved');
  }
  // Nobody uploaded for the week these rewards are judged on, and it is too
  // late to do so: an open round would only collect wishes nobody can get.
  // Nothing is recorded, so the round still opens if points turn up later.
  if (!locked && !snapshotLockedForWeek
    && !getWeekPointsState(guildId, occurrence.week_key, { config: schedule, now }).possible) return skip('nobody_can_qualify');
  const items = listScheduleItems(scheduleId, guildId);
  const built = buildCampaignFromSchedule(
    { ...scheduleInputFromRow(schedule), id: scheduleId },
    occurrence,
    items,
    { snapshotLocked: locked },
  );
  const campaignId = randomUUID();
  const nowMs = Date.now();
  db.transaction(() => {
    db.prepare(`
      INSERT INTO reward_campaigns (
        id, guild_id, week_key, snapshot_version, schedule_id, occurrence_key,
        title, description, status, allow_multiple_rewards, allow_waitlist,
        reserve_expiry_hours, promoted_confirm_hours, confirm_received_required,
        opens_at, closes_at, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'system', ?, ?)
    `).run(
      campaignId, guildId, built.campaign.week_key,
      locked ? getLockedSnapshotVersion(guildId, built.campaign.week_key) : null,
      scheduleId, occurrenceKey,
      built.campaign.title, built.campaign.description, built.campaign.status,
      boolInt(built.campaign.allow_multiple_rewards), boolInt(built.campaign.allow_waitlist),
      built.campaign.reserve_expiry_hours, built.campaign.promoted_confirm_hours,
      boolInt(built.campaign.confirm_received_required),
      built.campaign.opens_at, built.campaign.closes_at, nowMs, nowMs,
    );
    insertRewardItems(campaignId, guildId, built.items, built.campaign.status === 'open' ? 'active' : 'draft', 'system', nowMs);
    db.prepare('UPDATE reward_schedules SET occurrence_count = ?, last_generated_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?')
      .run(occurrence.occurrence_index, now.getTime(), next ? next.opens_at.getTime() : null, nowMs, scheduleId);
    audit({ guildId, campaignId, actorId: 'system', actorRole: 'system', action: 'campaign_generated', afterStatus: built.campaign.status, metadata: { schedule_id: scheduleId, occurrence_key: occurrenceKey, week_key: occurrence.week_key } });
  })();
  dirty('reward_campaigns', 'reward_items', 'reward_schedules', 'reward_audit_log');
  return [getCampaign(campaignId, guildId)];
}

export function generateDueCampaigns({ now = new Date() } = {}) {
  const schedules = db.prepare('SELECT id, guild_id FROM reward_schedules WHERE enabled = 1').all() || [];
  const generated = [];
  for (const s of schedules) {
    try {
      generated.push(...generateCampaignsForSchedule(s.id, s.guild_id, { now }));
    } catch {}
  }
  return generated;
}

export function runRewardScheduler({ now = new Date() } = {}) {
  const campaigns = generateDueCampaigns({ now });
  const closed = closeDueCampaigns({ now });
  const expired = expireDueClaims({ now });
  return { generated: campaigns.length, closed, expired };
}

// ---------------------------------------------------------------------------
// Counters + export
// ---------------------------------------------------------------------------

export function getCampaignCounters(campaignId, guildId) {
  const campaign = getCampaign(campaignId, guildId);
  if (!campaign) throw fail('NOT_FOUND', 'campaign not found');
  const items = listRewardItems(campaignId, guildId);
  const weeklyRows = latestLockedWeeklyRows(guildId, campaign.week_key);
  const perItem = items.map((item) => {
    const counts = {};
    const rows = db.prepare('SELECT status, COUNT(*) AS c FROM reward_claims WHERE reward_item_id = ? GROUP BY status').all(item.id) || [];
    for (const r of rows) counts[r.status] = r.c;
    return {
      item,
      eligible: countEligible(item.criteria, weeklyRows),
      quantity: item.quantity,
      counts,
      registered: REGISTERED_STATUSES.reduce((s, st) => s + (counts[st] || 0), 0),
      remaining: Math.max(0, item.quantity - REGISTERED_STATUSES.reduce((s, st) => s + (counts[st] || 0), 0)),
    };
  });
  const totals = { eligible_union: 0 };
  const eligibleUsers = new Set();
  for (const row of weeklyRows) {
    if (items.some((item) => evaluateCriteria(item.criteria, row).eligible)) eligibleUsers.add(row.user_id || row.ign_registered);
  }
  totals.eligible_union = eligibleUsers.size;
  return { campaign, items: perItem, totals };
}

function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportClaimsCsv(campaignId, guildId) {
  const claims = listClaims(campaignId, guildId);
  const items = new Map(listRewardItems(campaignId, guildId).map((i) => [i.id, i.name]));
  const header = ['reward_item', 'user_id', 'ign', 'status', 'queue_kind', 'slot_number', 'waitlist_position', 'claimed_at', 'distributed_at', 'received_confirmed_at'];
  const lines = [header.join(',')];
  for (const c of claims) {
    lines.push([
      items.get(c.reward_item_id) || c.reward_item_id,
      c.user_id,
      c.ign_registered || '',
      c.status,
      c.queue_kind,
      c.slot_number ?? '',
      c.waitlist_position ?? '',
      c.claimed_at ? new Date(c.claimed_at).toISOString() : '',
      c.distributed_at ? new Date(c.distributed_at).toISOString() : '',
      c.received_confirmed_at ? new Date(c.received_confirmed_at).toISOString() : '',
    ].map(csvEscape).join(','));
  }
  return lines.join('\n');
}
