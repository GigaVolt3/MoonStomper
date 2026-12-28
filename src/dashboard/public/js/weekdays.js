// The server repeats events on UTC weekdays, while people pick the day on their
// own calendar. Near midnight those differ: 2 AM Sunday in India is still
// Saturday in UTC. These two functions translate between them.

export const WEEKDAY_IDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function asList(days) {
  if (Array.isArray(days)) return days;
  // Some answers carry the stored text, e.g. '["Sat","Sun"]'.
  try { const parsed = JSON.parse(days); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
}

function move(days, by) {
  const picked = new Set(asList(days)
    .map((d) => WEEKDAY_IDS.indexOf(String(d).slice(0, 3)))
    .filter((i) => i >= 0)
    .map((i) => WEEKDAY_IDS[(i + by + 7) % 7]));
  // Monday first, as in the editor.
  return [...WEEKDAY_IDS.slice(1), 'Sun'].filter((d) => picked.has(d));
}

/** How many days UTC is ahead (1) or behind (-1) of the local calendar at this start. */
function dayDifference(startMs, offsetMinutes) {
  const ms = Number(startMs);
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  const offset = offsetMinutes ?? new Date(ms).getTimezoneOffset();
  const day = 86400000;
  return Math.floor(ms / day) - Math.floor((ms - offset * 60000) / day);
}

export function weekdaysToUtc(days, startMs, offsetMinutes) {
  return move(days, dayDifference(startMs, offsetMinutes));
}

export function weekdaysToLocal(days, startMs, offsetMinutes) {
  return move(days, -dayDifference(startMs, offsetMinutes));
}
