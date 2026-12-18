// Shared date normalisation / ordering for dated website lists.
// Past/historical lists are newest first; upcoming/future lists are soonest
// first; mixed lists put upcoming first (soonest) then past (newest first).
// Values may be ms numbers, seconds, or ISO strings; ties break by id.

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

// ISO week key like 2026-W50 -> ms at Monday 00:00 UTC of that week.
export function weekKeyMs(value) {
  const match = /^(\d{4})-W(\d{1,2})$/i.exec(String(value || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (!Number.isFinite(year) || !Number.isFinite(week) || week < 1 || week > 53) return null;
  const jan4 = Date.UTC(year, 0, 4);
  const monday = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * 86400000;
  return monday + (week - 1) * 7 * 86400000;
}

export function firstDateMs(item, keys) {
  if (!item || typeof item !== 'object') return 0;
  for (const key of keys) {
    const ms = parseDateMs(item[key]);
    if (ms !== null) return ms;
  }
  return 0;
}

// Rewards campaigns: closes date/week key first, then timestamps.
export function campaignTimeMs(item) {
  if (!item || typeof item !== 'object') return 0;
  const closes = parseDateMs(item.closes_at ?? item.closesAt);
  if (closes !== null) return closes;
  const week = weekKeyMs(item.week_key ?? item.weekKey);
  if (week !== null) return week;
  return firstDateMs(item, ['created_at', 'createdAt', 'timestamp', 'updated_at', 'updatedAt']);
}

function itemId(item) {
  const raw = item?.id ?? item?.code ?? item?.key_id ?? item?.week_key ?? item?.slug ?? '';
  return String(raw);
}

function compareIds(a, b) {
  return itemId(a).localeCompare(itemId(b));
}

export function compareNewestFirst(getTime, getId = itemId) {
  return (a, b) => {
    const diff = (Number(getTime(b)) || 0) - (Number(getTime(a)) || 0);
    return diff || String(getId(a) ?? '').localeCompare(String(getId(b) ?? ''));
  };
}

export function compareSoonestFirst(getTime, getId = itemId) {
  return (a, b) => {
    const diff = (Number(getTime(a)) || 0) - (Number(getTime(b)) || 0);
    return diff || String(getId(a) ?? '').localeCompare(String(getId(b) ?? ''));
  };
}

export function sortNewestFirst(items, getTime, getId = itemId) {
  return (Array.isArray(items) ? items.slice() : []).sort(compareNewestFirst(getTime, getId));
}

export function sortSoonestFirst(items, getTime, getId = itemId) {
  return (Array.isArray(items) ? items.slice() : []).sort(compareSoonestFirst(getTime, getId));
}

export function sortUpcomingThenPast(items, isPast, getTime, getId = itemId) {
  const list = Array.isArray(items) ? items.slice() : [];
  const upcoming = [];
  const past = [];
  for (const item of list) {
    if (isPast(item)) past.push(item);
    else upcoming.push(item);
  }
  return sortSoonestFirst(upcoming, getTime, getId).concat(sortNewestFirst(past, getTime, getId));
}
