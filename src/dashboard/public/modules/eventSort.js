// Shared date normalisation / ordering for event, tournament, roster and
// match-history lists in the dashboard. Past/historical lists are newest
// first; upcoming lists are soonest first; mixed lists put upcoming first
// (soonest) then past (newest first). Ties break stably by id.

export function parseDateMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (!Number.isFinite(num)) return null;
      return num < 1e12 ? num * 1000 : num;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function getItemTimeMs(item) {
  if (!item || typeof item !== 'object') return 0;
  for (const key of ['start_time', 'timestamp', 'created_at', 'updated_at', 'changed_at']) {
    const ms = parseDateMs(item[key]);
    if (ms !== null) return ms;
  }
  return 0;
}

export function participantTimeMs(item) {
  if (!item || typeof item !== 'object') return 0;
  for (const key of ['timestamp', 'created_at', 'updated_at']) {
    const ms = parseDateMs(item[key]);
    if (ms !== null) return ms;
  }
  return 0;
}

function compareIds(a, b) {
  return String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
}

export function compareNewestFirst(getTime = getItemTimeMs) {
  return (a, b) => (getTime(b) - getTime(a)) || compareIds(a, b);
}

export function compareSoonestFirst(getTime = getItemTimeMs) {
  return (a, b) => (getTime(a) - getTime(b)) || compareIds(a, b);
}

export function sortNewestFirst(items, getTime = getItemTimeMs) {
  return (Array.isArray(items) ? items.slice() : []).sort(compareNewestFirst(getTime));
}

export function sortSoonestFirst(items, getTime = getItemTimeMs) {
  return (Array.isArray(items) ? items.slice() : []).sort(compareSoonestFirst(getTime));
}

// Mixed "All" lists: upcoming first (soonest first), then past (newest first).
export function sortUpcomingThenPast(items, isPast, getTime = getItemTimeMs) {
  const list = Array.isArray(items) ? items.slice() : [];
  const upcoming = [];
  const past = [];
  for (const item of list) {
    if (isPast(item)) past.push(item);
    else upcoming.push(item);
  }
  upcoming.sort(compareSoonestFirst(getTime));
  past.sort(compareNewestFirst(getTime));
  return upcoming.concat(past);
}
