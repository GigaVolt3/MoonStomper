import {
  DEFAULT_SUBMISSION_DEADLINE, getSubmissionDeadline, submissionWeekAt, weekMondayYmd,
} from '../../services/rewardEngine.js';

const LEGACY_WEEKDAY = 0;
const LEGACY_TIME = '18:00';
// Tuesday 00:00 -> next Monday 15:00 = 6 days 15 hours.
const CYCLE_DURATION_HOURS = 159;

function nextCycleStart(deadline) {
  const y = deadline.getUTCFullYear();
  const m = deadline.getUTCMonth();
  const d = deadline.getUTCDate();
  // New cycle opens the day after the Monday 15:00 deadline: Tuesday 00:00 UTC.
  return new Date(Date.UTC(y, m, d + 1, 0, 0, 0, 0));
}

/**
 * Data migration for the Tuesday -> Monday 15:00 UTC reward cycle.
 *
 * Existing schedules still carry the old Sunday 18:00 default and start on
 * Sunday night. Move those to a Tuesday 00:00 start with the Monday 15:00
 * deadline. Campaigns that still close in the future get their own week's new
 * deadline so the closing round stays open through Monday 15:00.
 *
 * Idempotent: rows already on the new timing are not selected again.
 */
export function migrateWeeklyRewardTiming(handle, { now = new Date() } = {}) {
  const nowMs = now.getTime();
  const active = submissionWeekAt(now, DEFAULT_SUBMISSION_DEADLINE);
  if (!active) return { schedules: 0, campaigns: 0 };
  // The next repeat always starts on the Tuesday after the active week's
  // Monday deadline. After Monday 15:00 the active week is still the closing
  // one until Tuesday 00:00, so this does not jump into the next week early.
  const activeDeadline = getSubmissionDeadline(active, DEFAULT_SUBMISSION_DEADLINE);
  const nextStart = nextCycleStart(activeDeadline);
  const nextStartMs = nextStart.getTime();
  const updatedAt = Date.now();

  const schedules = handle.prepare(`
    SELECT id, recurrence_type, run_time, duration_hours
    FROM reward_schedules
    WHERE submission_deadline_weekday = ?
      AND submission_deadline_time = ?
  `).all(LEGACY_WEEKDAY, LEGACY_TIME) || [];

  for (const schedule of schedules) {
    const legacyRun = schedule.run_time === '18:01'
      || schedule.run_time === '18:00'
      || (schedule.duration_hours != null && Math.abs(Number(schedule.duration_hours) - 167.98) < 0.2);
    if (schedule.recurrence_type === 'weekly' && legacyRun) {
      handle.prepare(`
        UPDATE reward_schedules
        SET submission_deadline_weekday = 1,
            submission_deadline_time = '15:00',
            submission_deadline_timezone = 'UTC',
            start_at = ?, run_time = '00:00', duration_hours = ?,
            next_run_at = ?, updated_at = ?
        WHERE id = ?
      `).run(nextStartMs, CYCLE_DURATION_HOURS, nextStartMs, updatedAt, schedule.id);
    } else {
      handle.prepare(`
        UPDATE reward_schedules
        SET submission_deadline_weekday = 1,
            submission_deadline_time = '15:00',
            submission_deadline_timezone = 'UTC',
            updated_at = ?
        WHERE id = ?
      `).run(updatedAt, schedule.id);
    }
  }

  const campaigns = handle.prepare(`
    SELECT id, week_key, opens_at, closes_at
    FROM reward_campaigns
    WHERE status IN ('draft', 'open', 'distributing')
      AND (closes_at IS NULL OR closes_at > ?)
  `).all(nowMs) || [];

  for (const campaign of campaigns) {
    let closesAt;
    try {
      closesAt = getSubmissionDeadline(campaign.week_key, DEFAULT_SUBMISSION_DEADLINE);
    } catch {
      continue;
    }
    // A campaign for the closing week (or older) ends at the active week's
    // Monday 15:00 deadline. Only a genuine next-week campaign keeps its own
    // later deadline; migration must never push the closing week into the
    // week that starts Tuesday.
    if (String(campaign.week_key) <= String(active)) closesAt = activeDeadline;
    const closeMs = closesAt.getTime();
    let opensAt = campaign.opens_at == null ? null : Number(campaign.opens_at);
    const wm = weekMondayYmd(campaign.week_key);
    if (wm) {
      // Event rounds open on the Tuesday of their ISO week.
      opensAt = Date.UTC(wm.year, wm.month - 1, wm.day + 1);
    }
    if (opensAt != null && opensAt >= closeMs) opensAt = closeMs - 60 * 60 * 1000;
    handle.prepare(`
      UPDATE reward_campaigns
      SET closes_at = ?,
          opens_at = CASE
            WHEN opens_at IS NULL THEN ?
            WHEN opens_at >= ? THEN ?
            ELSE opens_at
          END,
          updated_at = ?
      WHERE id = ?
    `).run(closeMs, opensAt, closeMs, opensAt, updatedAt, campaign.id);
  }

  return { schedules: schedules.length, campaigns: campaigns.length };
}

// Repair campaigns whose stored opens_at is at/after closes_at (left behind
// when older migrations kept an existing opens_at while moving closes_at
// earlier): open them the normal cycle duration before they close.
export function repairRewardCampaignOpensAt(handle) {
  const result = handle.prepare(`
    UPDATE reward_campaigns
    SET opens_at = closes_at - ?,
        updated_at = ?
    WHERE closes_at IS NOT NULL
      AND opens_at IS NOT NULL
      AND opens_at >= closes_at
  `).run(CYCLE_DURATION_HOURS * 60 * 60 * 1000, Date.now());
  return { campaigns: result?.changes || 0 };
}
