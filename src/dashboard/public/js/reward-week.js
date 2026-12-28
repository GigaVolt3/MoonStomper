// One place that decides which week a score or a reward belongs to.
// Rewards are judged on the points of their own week, so a score may only be
// shown as "this week" or compared with a reward when the weeks are the same.

const DAY_MS = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Monday 00:00 UTC of a week key like 2026-W50, or null. */
function weekStartMs(key) {
  const m = /^(\d{4})-W(\d{2})$/.exec(String(key || ''));
  if (!m) return null;
  const jan4 = Date.UTC(Number(m[1]), 0, 4);
  return jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS + (Number(m[2]) - 1) * 7 * DAY_MS;
}

/** "7–13 Dec", "28 Dec – 3 Jan"; the year is added when it is not this year. */
export function weekRangeText(key, now = new Date()) {
  const start = weekStartMs(key);
  if (start === null) return String(key || '');
  const a = new Date(start);
  const b = new Date(start + 6 * DAY_MS);
  const year = b.getUTCFullYear() === now.getUTCFullYear() || a.getUTCFullYear() === now.getUTCFullYear()
    ? '' : ` ${b.getUTCFullYear()}`;
  const end = `${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}${year}`;
  return a.getUTCMonth() === b.getUTCMonth()
    ? `${a.getUTCDate()}–${end}`
    : `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]} – ${end}`;
}

/** "This week (21–27 Dec)", "Last week (14–20 Dec)", otherwise "7–13 Dec". */
export function weekText(key, currentWeek, now = new Date()) {
  const range = weekRangeText(key, now);
  const start = weekStartMs(key);
  const current = weekStartMs(currentWeek);
  if (start === null || current === null) return range;
  if (start === current) return `This week (${range})`;
  if (start === current - 7 * DAY_MS) return `Last week (${range})`;
  return range;
}

/** Points of a weekly row, or null when the row carries none. */
export function pointsOfRow(row) {
  return row?.last_week_activity ?? row?.weekly_activity_table ?? null;
}

/** The player's own row for one week from the my-status answer, or null. */
export function rowForWeek(status, week) {
  if (!week) return null;
  const rows = [...(status?.saved_weeks || []), status?.weekly, status?.current];
  return rows.find((r) => r && r.week_key === week && pointsOfRow(r) !== null) || null;
}

/** Newest row the player has from before the running week, or null. */
export function earlierRow(status) {
  const current = status?.current_week || '';
  return [...(status?.saved_weeks || []), status?.weekly]
    .filter((r) => r && pointsOfRow(r) !== null && r.week_key && r.week_key < current)
    .sort((a, b) => String(b.week_key).localeCompare(String(a.week_key)))[0] || null;
}

/**
 * Did the player send a screenshot that counts, or may still count, this week?
 * One that waits for the player's own "Correct, submit" is not sent yet.
 */
export function uploadedThisWeek(status) {
  if (!status) return false;
  if (rowForWeek(status, status.current_week)) return true;
  return (status.reports || []).some((r) => r?.week_key === status.current_week
    && ['queued', 'processing', 'flagged', 'accepted'].includes(r.status));
}

const ACTIVE_CLAIMS = ['not_eligible', 'applied', 'reserved', 'pending_confirmation', 'waitlisted', 'distributed', 'received'];

/** Claims of rounds that are open now. A reward from an old round is history. */
export function hasOpenRoundClaim(claims) {
  return (claims || []).some((c) => ACTIVE_CLAIMS.includes(c?.status) && c.round_open !== false);
}

/**
 * What one round means for this player.
 * state: 'judged' points are final, 'collecting' uploads still count,
 * 'checking' a leader must accept screenshots first, 'empty' nobody has points.
 */
export function roundInfo(campaign, row) {
  const dates = weekRangeText(campaign?.week_key);
  const p = campaign?.points;
  if (!p || p.saved) {
    return {
      state: 'judged', canPick: true,
      note: row ? '' : `You have no saved points for ${dates}, so you do not qualify in this round.`,
    };
  }
  if (p.upload_open) {
    return { state: 'collecting', canPick: true, note: `Points for ${dates} are still being collected. Results come when the week closes.` };
  }
  if (p.reports > 0) {
    return { state: 'checking', canPick: true, note: `A leader still has to check the screenshots for ${dates}.` };
  }
  return {
    state: 'empty', canPick: false,
    note: `Nobody uploaded points for ${dates}, so these rewards cannot be given. Upload this week's screenshot to be in the next round.`,
  };
}

/** The same round, told to a leader. */
export function leaderRoundNote(campaign) {
  const dates = weekRangeText(campaign?.week_key);
  const p = campaign?.points;
  if (!p || p.saved) return `Judged on the points of ${dates}.`;
  if (p.upload_open) return `Judged on the points of ${dates}. Members can still upload.`;
  if (p.reports > 0) return `${p.reports} screenshot${p.reports === 1 ? '' : 's'} for ${dates} still need${p.reports === 1 ? 's' : ''} your check in All players. Nobody qualifies before that.`;
  return `Nobody uploaded points for ${dates}, so nobody can get these rewards. The next round opens by itself.`;
}

/** Text for a choice in a round that is over. */
export function pastClaimText(status) {
  switch (status) {
    case 'received': return 'You received it.';
    case 'distributed': return 'Handed out to you.';
    case 'reserved': return 'You won it. A leader still has to hand it out.';
    case 'waitlisted':
    case 'pending_confirmation':
    case 'expired': return 'Not given. All rewards went to others.';
    default: return 'Not given in this round.';
  }
}
