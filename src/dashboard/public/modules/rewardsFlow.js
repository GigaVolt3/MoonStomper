// Rewards upload flow (R1-R3): shared pure logic for the guided
// Join -> Prepare -> Upload -> Claim stepper. No DOM, no network, no OCR:
// the pick/submit split and the confirm gate live here so web and the
// Flutter mirror (guild_rewards_upload_screen.dart) stay in parity.

export const TIPS_SEEN_KEY = 'gr_tips_seen_v1';
export const SHOW_TIPS_KEY = 'gr_show_tips';

export const REWARD_STEPS = ['Join guild', 'Prepare', 'Upload', 'Claim'];

export const CHECKING_STAGES = ['Opened screenshot', 'Reading the list', 'Finding your name', 'Saving points'];

// Plain-language reason + fix per server verification code (R3).
// Mirrored in Flutter (_reasonFix in guild_rewards_upload_screen.dart).
export const REASON_FIXES = {
  wrong_week_tab: {
    title: 'This looks like the wrong tab.',
    fix: "Open Guild > Activity > Weekly activity (this week), take a full-screen screenshot, then upload again. Last Week's Activity is accepted only on Monday before 15:00 UTC.",
  },
  wrong_week_tab_monday: {
    title: "On Monday before the cutoff, upload 'Last Week's Activity'.",
    fix: "The in-game Weekly Activity tab already reset for the new week, so Monday screenshots with today's points aren't accepted yet. Switch to Last Week's Activity and upload again.",
  },
  duplicate_content: {
    title: 'This screenshot was already submitted this week.',
    fix: 'Upload a new screenshot after your numbers change.',
  },
  claimed_ign_not_in_screenshot: {
    title: "We couldn't find your name in this screenshot.",
    fix: 'Make sure your name is visible in the list and readable, then upload again. If the spelling differs, fix your name below.',
  },
  uid_mismatch_screenshot_owner: {
    title: 'The UID at the bottom of this screenshot does not match your profile UID.',
    fix: 'Check your profile UID, then upload a screenshot taken on your own account.',
  },
  registered_to_different_user: {
    title: 'This game name belongs to a different profile.',
    fix: 'Upload a screenshot showing your own row, or fix your player card name first.',
  },
  submitter_ign_missing: {
    title: 'Add your game name first.',
    fix: 'Set your in-game name on your player card, then upload again.',
  },
  cropped_unreadable: {
    title: "We couldn't read the required details.",
    fix: 'Make sure your row shows your name, level, activity points and realm clears, then upload again.',
  },
  name_not_found: {
    title: "We couldn't find your game name in this screenshot.",
    fix: 'Take a full-screen screenshot of the Weekly activity tab with your name visible, then upload again.',
  },
};

const UNREADABLE_FLAGS = ['activity_missing', 'level_missing', 'hero_clears_missing', 'name_missing'];

export function ownRowFromRows(rows, ign) {
  const key = String(ign || '').trim().toLowerCase();
  if (!key) return null;
  const list = rows || [];
  return list.find((r) => r.matched_name && String(r.matched_name).trim().toLowerCase() === key)
    || list.find((r) => r.name_raw && String(r.name_raw).trim().toLowerCase() === key)
    || null;
}

// Own rows the server returned that still need a name fix (R3 resolver /
// confirm gate). row_index is the stored index the resolve endpoint needs.
export function unresolvedOwnRows(rows, ign) {
  const key = String(ign || '').trim().toLowerCase();
  const out = [];
  (rows || []).forEach((r, i) => {
    const isOwn = key && (
      String(r.matched_user_id || '') !== ''
      || String(r.matched_name || '').trim().toLowerCase() === key
      || String(r.name_raw || '').trim().toLowerCase() === key);
    if (!isOwn) return;
    const flags = Array.isArray(r.flags) ? r.flags : [];
    if (flags.includes('name_unmatched') || !r.matched_user_id) {
      const rawIndex = r.row_index;
      const rowIndex = Number.isInteger(rawIndex) ? rawIndex : (Number.parseInt(rawIndex, 10) >= 0 ? Number.parseInt(rawIndex, 10) : i);
      out.push({ row: r, rowIndex });
    }
  });
  return out;
}

// Problems for the result screen: [{ code, title, fix }]. Only the user's
// own row is ever considered (privacy: the server already filters rows).
export function rewardProblems(report, rows, ign) {
  const problems = [];
  const v = (report && report.verification) || {};
  for (const code of v.reasons || []) {
    const fixed = REASON_FIXES[code];
    if (fixed) problems.push({ code, ...fixed });
  }
  const mine = ownRowFromRows(rows, ign);
  if (mine && (mine.flags || []).some((f) => UNREADABLE_FLAGS.includes(f))) {
    problems.push({ code: 'cropped_unreadable', ...REASON_FIXES.cropped_unreadable });
  }
  if (!mine && !problems.length) {
    problems.push({ code: 'name_not_found', ...REASON_FIXES.name_not_found });
  }
  if (v.status && v.status !== 'verified' && v.status !== 'partial' && !problems.length) {
    problems.push({
      code: 'unverified',
      title: 'We could not verify this screenshot against your profile.',
      fix: 'Make sure your name and activity points are readable in the Guild Roster list, or contact a guild admin.',
    });
  }
  return problems;
}

// Confirm stays disabled while any problem or unresolved name exists (G6).
export function canConfirmReport(report, rows, ign) {
  if (!report || !['awaiting_confirm', 'flagged'].includes(report.status)) return false;
  if (rewardProblems(report, rows, ign).length) return false;
  return unresolvedOwnRows(rows, ign).length === 0;
}

// Score label from activity_kind when the row carries it; otherwise the
// field-presence heuristic the clients used before (G7).
export function pointsLabelForRow(row) {
  if (!row) return 'this week';
  if (row.activity_kind === 'last_week') return 'last week';
  if (row.activity_kind) return 'this week';
  return row.last_week_activity != null ? 'last week' : 'this week';
}

// Stepper states for Join / Prepare / Upload / Claim. Exactly one current
// step (the first not-done one); a rejected join request blocks step 1.
export function rewardStepperStates({ approved, pending, rejected, tipsSeen, hasScore, hasClaim }) {
  if (!approved) {
    return [rejected ? 'blocked' : 'cur', 'todo', 'todo', 'todo'];
  }
  const prepare = tipsSeen || hasScore ? 'done' : 'cur';
  const upload = hasScore ? 'done' : (tipsSeen ? 'cur' : 'todo');
  const claim = hasClaim ? 'done' : (hasScore ? 'cur' : 'todo');
  // Only one current: if Prepare is current, Upload/Claim stay todo.
  if (prepare === 'cur') return ['done', 'cur', 'todo', 'todo'];
  if (upload === 'cur') return ['done', 'done', 'cur', 'todo'];
  return ['done', 'done', upload, claim];
}

// ISO week key (UTC) of a date, e.g. 2026-W50.
export function isoWeekKeyOf(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dayNum + 3);
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const fDay = (firstThu.getUTCDay() + 6) % 7;
  firstThu.setUTCDate(firstThu.getUTCDate() - fDay + 3);
  const week = 1 + Math.round((d - firstThu) / (7 * 86400000));
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

// Same rule as the server's submissionWeekAt: the cycle runs Tuesday 00:00 UTC
// -> Monday 15:00 UTC. Monday (any time) still belongs to last week; the new
// week starts Tuesday 00:00 UTC.
export function submissionWeekKeyAt(date = new Date(), offsetWeeks = 0) {
  const ms = date.getTime() + offsetWeeks * 7 * 86400000;
  const d = new Date(ms);
  if (d.getUTCDay() === 1) {
    return isoWeekKeyOf(new Date(ms - 7 * 86400000));
  }
  return isoWeekKeyOf(d);
}
