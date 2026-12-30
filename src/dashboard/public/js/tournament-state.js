// Is a tournament running, or can nobody join any more? Pure rules shared by
// Home and the tournament list, so both always say the same about it.
import { parseDateMs } from '../modules/eventSort.js';

const DAY = 86400000;

// The server keeps a tournament on "published" while it is played; the matches
// tell whether it has begun.
export function isTournamentRunning(t) {
  const s = String(t?.status || '').toLowerCase();
  return s === 'in_progress' || s === 'live' || ((s === 'published' || s === 'active') && Number(t.match_count) > 0);
}

export function isTournamentClosed(t, now = Date.now()) {
  const s = String(t?.status || '').toLowerCase();
  if (s === 'completed' || s === 'ended' || s === 'archived' || s === 'cancelled' || s === 'deleted') return true;
  if (isTournamentRunning(t)) return false;
  const startMs = parseDateMs(t?.start_time);
  const startedDayAgo = startMs !== null && startMs > 0 && startMs < now - DAY;
  if (s === 'active' && startedDayAgo) return true;
  // Without matches the organiser has not begun yet: late players may still
  // join until the sign-up deadline, as on the tournament's own page.
  const closesMs = parseDateMs(t?.reg_close_time);
  if (closesMs !== null && closesMs > 0) return closesMs < now;
  return startedDayAgo;
}
