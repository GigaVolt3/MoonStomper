// Pure reward domain logic: dynamic criteria evaluation + recurring
// schedules. No DB, no Discord, no OCR imports - fully unit-testable.
//
// Rewards are never fixed: an admin creates reward items (name, quantity,
// criteria). Criteria are evaluated against locked weekly consensus rows.
// A schedule is an admin-owned template; each occurrence snapshots copies
// of its items into a campaign, so editing a template never alters past
// campaigns.

export const CRITERIA_FIELDS = {
  last_week_activity: { type: 'int', ops: ['>=', '<=', '=', '>', '<'] },
  weekly_activity_table: { type: 'int', ops: ['>=', '<=', '=', '>', '<'] },
  hero_realm_clears: { type: 'int', ops: ['>=', '<=', '=', '>', '<'] },
  level: { type: 'int', ops: ['>=', '<=', '=', '>', '<'] },
  activity_rank: { type: 'int', ops: ['>=', '<=', '=', '>', '<'] },
  position: { type: 'enum', ops: ['=', 'in'] },
  online_status: { type: 'enum', ops: ['='] },
  days_joined_days: { type: 'int', card: true, ops: ['>=', '<=', '=', '>', '<'] },
  weekly_activity_current: { type: 'int', card: true, ops: ['>=', '<=', '=', '>', '<'] },
  weekly_treasure_tokens: { type: 'int', card: true, ops: ['>=', '<=', '=', '>', '<'] },
  total_treasure_tokens: { type: 'int', card: true, ops: ['>=', '<=', '=', '>', '<'] },
  weekly_clears: { type: 'int', card: true, ops: ['>=', '<=', '=', '>', '<'] },
  last_week_clears: { type: 'int', card: true, ops: ['>=', '<=', '=', '>', '<'] },
  highest_floor: { type: 'int', card: true, ops: ['>=', '<=', '=', '>', '<'] },
};

function validationError(errors) {
  const err = new Error(`Validation failed: ${errors.join('; ')}`);
  err.code = 'VALIDATION_FAILED';
  err.errors = errors;
  return err;
}

export function validateCriteria(criteria) {
  const errors = [];
  if (!criteria || typeof criteria !== 'object') {
    return { valid: false, errors: ['criteria must be an object'] };
  }
  const logic = criteria.logic || 'AND';
  if (!['AND', 'OR'].includes(logic)) errors.push('criteria.logic must be AND or OR');
  const conditions = criteria.conditions;
  if (!Array.isArray(conditions) || !conditions.length) {
    return { valid: false, errors: [...errors, 'criteria.conditions must be a non-empty array'] };
  }
  if (conditions.length > 10) errors.push('criteria.conditions max 10');
  const normalized = [];
  conditions.forEach((c, i) => {
    const spec = CRITERIA_FIELDS[c?.field];
    if (!spec) { errors.push(`condition ${i}: unknown field ${String(c?.field)}`); return; }
    if (!spec.ops.includes(c.op)) { errors.push(`condition ${i}: op ${String(c.op)} not allowed for ${c.field}`); return; }
    if (spec.type === 'int') {
      const v = typeof c.value === 'string' && /^-?\d+$/.test(c.value.trim()) ? Number.parseInt(c.value, 10) : c.value;
      if (!Number.isInteger(v)) { errors.push(`condition ${i}: value must be an integer for ${c.field}`); return; }
      normalized.push({ field: c.field, op: c.op, value: v });
    } else if (c.op === 'in') {
      if (!Array.isArray(c.value) || !c.value.length || !c.value.every((x) => typeof x === 'string' && x.trim())) {
        errors.push(`condition ${i}: value must be a non-empty string array for ${c.field}`);
        return;
      }
      normalized.push({ field: c.field, op: c.op, value: c.value.map((x) => x.trim()) });
    } else {
      if (typeof c.value !== 'string' || !c.value.trim()) {
        errors.push(`condition ${i}: value must be a non-empty string for ${c.field}`);
        return;
      }
      normalized.push({ field: c.field, op: c.op, value: c.value.trim() });
    }
  });
  return { valid: errors.length === 0, errors, normalized: { logic, conditions: normalized } };
}

// "Points" come from either screenshot kind: a "last week" table or the
// current "weekly activity" table. A reward rule on either field must work
// with whichever one the guild's screenshots provide.
const POINT_FIELDS = ['last_week_activity', 'weekly_activity_table'];

function fieldValue(row, field) {
  if (!row) return null;
  if (row[field] !== undefined && row[field] !== null) return row[field];
  if (POINT_FIELDS.includes(field)) {
    const other = POINT_FIELDS.find((f) => f !== field);
    if (row[other] !== undefined && row[other] !== null) return row[other];
  }
  if (row.card && row.card[field] !== undefined) return row.card[field];
  return null;
}

function compare(actual, op, expected) {
  switch (op) {
    case '>=': return actual >= expected;
    case '<=': return actual <= expected;
    case '>': return actual > expected;
    case '<': return actual < expected;
    case '=': return actual === expected;
    case 'in': return Array.isArray(expected) && expected.includes(actual);
    default: return false;
  }
}

export function evaluateCriteria(criteria, row) {
  const validation = validateCriteria(criteria);
  if (!validation.valid) {
    return { eligible: false, valid: false, errors: validation.errors, results: [] };
  }
  const { logic, conditions } = validation.normalized;
  const results = conditions.map((c) => {
    const actual = fieldValue(row, c.field);
    const missing = actual === null || actual === undefined;
    return {
      field: c.field,
      op: c.op,
      expected: c.value,
      actual: missing ? null : actual,
      missing,
      pass: missing ? false : compare(actual, c.op, c.value),
    };
  });
  const eligible = logic === 'OR'
    ? results.some((r) => r.pass)
    : results.every((r) => r.pass);
  return { eligible, valid: true, errors: [], results };
}

export function countEligible(criteria, rows = []) {
  let count = 0;
  for (const row of rows || []) {
    if (evaluateCriteria(criteria, row).eligible) count++;
  }
  return count;
}

// ---------------------------------------------------------------------------
// Timezone helpers (Intl only, no date library). Schedule times are wall
// clock times in the schedule timezone; occurrences are stored as instants.
// ---------------------------------------------------------------------------

// Building an Intl.DateTimeFormat is far more expensive than using one, and
// tzParts runs several times per schedule occurrence. Without this cache the
// minute-by-minute reward scheduler kept a 0.15 CPU host busy nonstop.
const _tzFormatters = new Map();
function tzFormatter(timeZone) {
  let f = _tzFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    });
    if (_tzFormatters.size > 200) _tzFormatters.clear();
    _tzFormatters.set(timeZone, f);
  }
  return f;
}

function tzParts(instant, timeZone) {
  const parts = tzFormatter(timeZone).formatToParts(new Date(instant));
  const out = {};
  for (const p of parts) if (p.type !== 'literal') out[p.type] = Number.parseInt(p.value, 10);
  out.hour = out.hour % 24;
  return out;
}

function tzOffsetMs(instant, timeZone) {
  const p = tzParts(instant, timeZone);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallAsUtc - Math.floor(instant / 1000) * 1000;
}

export function zonedWallToInstant(year, month, day, hour, minute, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offset1 = tzOffsetMs(guess, timeZone);
  const first = guess - offset1;
  const offset2 = tzOffsetMs(first, timeZone);
  return new Date(guess - offset2);
}

function isValidTimeZone(tz) {
  try {
    tzFormatter(tz);
    return true;
  } catch {
    return false;
  }
}

function isoWeekdayFromYmd(y, m, d) {
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return ((js + 6) % 7) + 1;
}

function addDaysYmd(y, m, d, delta) {
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function isoWeekKeyFromYmd(y, m, d) {
  const dow = isoWeekdayFromYmd(y, m, d);
  const thursday = addDaysYmd(y, m, d, 4 - dow);
  const year = thursday.year;
  const jan4Dow = isoWeekdayFromYmd(year, 1, 4);
  const firstThursday = addDaysYmd(year, 1, 4, 4 - jan4Dow);
  const t1 = Date.UTC(thursday.year, thursday.month - 1, thursday.day);
  const t0 = Date.UTC(firstThursday.year, firstThursday.month - 1, firstThursday.day);
  const week = 1 + Math.round((t1 - t0) / (7 * 86400000));
  return `${year}-W${String(week).padStart(2, '0')}`;
}

export function parseWeekKey(weekKey) {
  const m = String(weekKey || '').match(/^(\d{4})-W(\d{1,2})$/);
  if (!m) return null;
  return { year: Number.parseInt(m[1], 10), week: Number.parseInt(m[2], 10) };
}

export function weekMondayYmd(weekKey) {
  const parsed = parseWeekKey(weekKey);
  if (!parsed) return null;
  const jan4Dow = isoWeekdayFromYmd(parsed.year, 1, 4);
  const firstMonday = addDaysYmd(parsed.year, 1, 4, -(jan4Dow - 1));
  return addDaysYmd(firstMonday.year, firstMonday.month, firstMonday.day, (parsed.week - 1) * 7);
}

export function shiftWeekKey(weekKey, deltaWeeks) {
  const monday = weekMondayYmd(weekKey);
  if (!monday) return null;
  const shifted = addDaysYmd(monday.year, monday.month, monday.day, deltaWeeks * 7);
  return isoWeekKeyFromYmd(shifted.year, shifted.month, shifted.day);
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function normalizeDeadlineConfig(input = {}) {
  const errors = [];
  const weekday = input.submission_deadline_weekday ?? input.weekday ?? 1;
  const time = input.submission_deadline_time ?? input.time ?? '15:00';
  const timezone = input.submission_deadline_timezone ?? input.timezone ?? 'UTC';
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    errors.push('submission_deadline_weekday must be an integer 0-6 (0=Sunday)');
  }
  if (!TIME_RE.test(String(time))) errors.push('submission_deadline_time must be HH:MM');
  if (!isValidTimeZone(String(timezone))) errors.push(`invalid submission_deadline_timezone: ${timezone}`);
  if (errors.length) throw validationError(errors);
  return { weekday, time: String(time), timezone: String(timezone) };
}

export const DEFAULT_SUBMISSION_DEADLINE = Object.freeze({
  submission_deadline_weekday: 1,
  submission_deadline_time: '15:00',
  submission_deadline_timezone: 'UTC',
});

// Proof submission deadline for an ISO week: configured weekday/time in the
// configured timezone. Default: Monday 15:00 UTC of the FOLLOWING ISO week,
// so a week runs Tuesday 00:00 UTC -> next Monday 15:00 UTC.
export function getSubmissionDeadline(weekKey, config = {}) {
  const cfg = normalizeDeadlineConfig(config);
  const monday = weekMondayYmd(weekKey);
  if (!monday) throw validationError([`invalid week_key: ${weekKey}`]);
  const offsetDays = (cfg.weekday + 6) % 7; // JS weekday 0=Sunday -> ISO offset from Monday
  // Monday is the start of the ISO week; as a deadline it means the Monday
  // AFTER that week (the new cycle then opens on Tuesday).
  const date = addDaysYmd(monday.year, monday.month, monday.day, offsetDays === 0 ? 7 : offsetDays);
  const [hh, mm] = cfg.time.split(':').map((x) => Number.parseInt(x, 10));
  return zonedWallToInstant(date.year, date.month, date.day, hh, mm, cfg.timezone);
}

// Midnight after an instant's local calendar day, in the deadline timezone.
// A new submission week opens the day after the previous deadline (Monday
// 15:00 UTC closes -> Tuesday 00:00 UTC opens).
function midnightAfter(instant, timezone) {
  const wall = tzParts(new Date(instant).getTime(), timezone);
  const next = addDaysYmd(wall.year, wall.month, wall.day, 1);
  return zonedWallToInstant(next.year, next.month, next.day, 0, 0, timezone);
}

export function getSubmissionWindow(weekKey, config = {}) {
  const cfg = normalizeDeadlineConfig(config);
  const previous = shiftWeekKey(weekKey, -1);
  if (!previous) throw validationError([`invalid week_key: ${weekKey}`]);
  return {
    week_key: weekKey,
    opens_at: midnightAfter(getSubmissionDeadline(previous, cfg), cfg.timezone),
    closes_at: getSubmissionDeadline(weekKey, cfg),
  };
}

// The week whose submission window is current at `instant`. The new week
// starts when its Tuesday 00:00 UTC window opens. Until then (including all
// of Monday after the 15:00 deadline) the previous week stays current, so a
// late Monday upload is rejected as closed instead of being filed next week.
export function submissionWeekAt(instant, config = {}) {
  const d = instant instanceof Date ? instant : new Date(instant);
  const calendar = isoWeekKeyFromYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  // The latest week whose window has opened. A deadline before Monday, or a
  // time zone ahead of UTC, opens the next week before the UTC calendar does.
  for (const delta of [1, 0]) {
    const week = shiftWeekKey(calendar, delta);
    if (week && d.getTime() >= getSubmissionWindow(week, config).opens_at.getTime()) return week;
  }
  return shiftWeekKey(calendar, -1) || calendar;
}

// Monday-before-the-deadline grace: "Last Week's Activity" screenshots are
// accepted only on Monday while the closing week is still being collected,
// and they count toward that closing week. No other day accepts them.
export function isLastWeekGraceAt(instant, config = {}) {
  const d = instant instanceof Date ? instant : new Date(instant);
  const cfg = normalizeDeadlineConfig(config);
  let wall;
  try { wall = tzParts(d.getTime(), cfg.timezone); } catch { return false; }
  if (isoWeekdayFromYmd(wall.year, wall.month, wall.day) !== 1) return false;
  const calendar = isoWeekKeyFromYmd(wall.year, wall.month, wall.day);
  const active = submissionWeekAt(d, cfg);
  if (active !== shiftWeekKey(calendar, -1)) return false;
  try { return isSubmissionOpenAt(d, active, cfg); } catch { return false; }
}

// Which activity week a screenshot belongs to. During the Monday grace a
// last-week screenshot is the closing week's data; otherwise last-week
// screenshots roll back one week as before.
export function activityTargetWeek(submissionWeekKey, activityKind, createdAt, config = {}) {
  if (activityKind !== 'last_week') return submissionWeekKey;
  if (createdAt && isLastWeekGraceAt(createdAt, config)) return submissionWeekKey;
  return shiftWeekKey(submissionWeekKey, -1) || submissionWeekKey;
}

export function isSubmissionOpenAt(instant, weekKey, config = {}) {
  const t = instant instanceof Date ? instant.getTime() : new Date(instant).getTime();
  const win = getSubmissionWindow(weekKey, config);
  return t >= win.opens_at.getTime() && t < win.closes_at.getTime();
}

// ---------------------------------------------------------------------------
// Recurring schedules
// ---------------------------------------------------------------------------

export const RECURRENCE_TYPES = ['none', 'daily', 'weekly', 'custom_weekdays', 'monthly_day', 'monthly_weekday'];

export function normalizeSchedule(input = {}) {
  const errors = [];
  const timezone = String(input.timezone || 'UTC');
  if (!isValidTimeZone(timezone)) errors.push(`invalid timezone: ${timezone}`);

  const startAtRaw = input.start_at ?? input.startAt ?? null;
  const startAtMs = startAtRaw instanceof Date ? startAtRaw.getTime()
    : typeof startAtRaw === 'number' ? startAtRaw
    : startAtRaw ? Date.parse(String(startAtRaw)) : NaN;
  if (!Number.isFinite(startAtMs)) errors.push('start_at is required and must be a valid date');

  const recurrenceType = input.recurrence_type || input.recurrenceType || 'none';
  if (!RECURRENCE_TYPES.includes(recurrenceType)) errors.push(`invalid recurrence_type: ${recurrenceType}`);

  const intervalRaw = input.recurrence_interval ?? input.interval ?? 1;
  const interval = Number.parseInt(String(intervalRaw), 10);
  if (!Number.isInteger(interval) || interval < 1 || interval > 52) errors.push('recurrence_interval must be an integer 1-52');

  let weekdays = [];
  const weekdaysRaw = input.recurrence_weekdays || input.weekdays || [];
  if (recurrenceType === 'custom_weekdays') {
    if (!Array.isArray(weekdaysRaw) || !weekdaysRaw.length) errors.push('custom_weekdays requires weekdays array');
    const norm = [...new Set((Array.isArray(weekdaysRaw) ? weekdaysRaw : []).map((d) => {
      const n = Number.parseInt(String(d), 10);
      return n === 0 ? 7 : n; // accept JS Sunday=0 as ISO 7
    }))].filter((n) => Number.isInteger(n) && n >= 1 && n <= 7).sort((a, b) => a - b);
    if (norm.length !== new Set(weekdaysRaw).size && weekdaysRaw.length) {
      // duplicates collapsing is fine; fully invalid handled below
    }
    weekdays = norm;
    if (!weekdays.length) errors.push('weekdays must be integers 1-7 (Mon=1..Sun=7)');
  }

  let runTime = input.run_time || input.runTime || null;
  if (runTime && !TIME_RE.test(String(runTime))) errors.push('run_time must be HH:MM');
  if (!runTime && Number.isFinite(startAtMs) && !errors.length) {
    try {
      const p = tzParts(startAtMs, timezone);
      runTime = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
    } catch { runTime = '00:00'; }
  }

  let startWall = null;
  if (Number.isFinite(startAtMs) && !errors.length) {
    try { startWall = tzParts(startAtMs, timezone); } catch { errors.push('could not resolve start_at in timezone'); }
  }

  let monthlyDay = input.monthly_day_of_month ?? null;
  if (recurrenceType === 'monthly_day') {
    monthlyDay = monthlyDay === null ? startWall?.day : Number.parseInt(String(monthlyDay), 10);
    if (!Number.isInteger(monthlyDay) || monthlyDay < 1 || monthlyDay > 31) errors.push('monthly_day_of_month must be 1-31');
  }
  let monthlyOrdinal = input.monthly_ordinal ?? null;
  let monthlyWeekday = input.monthly_weekday ?? null;
  if (recurrenceType === 'monthly_weekday') {
    monthlyOrdinal = monthlyOrdinal === null ? 1 : Number.parseInt(String(monthlyOrdinal), 10);
    monthlyWeekday = monthlyWeekday === null ? (startWall ? isoWeekdayFromYmd(startWall.year, startWall.month, startWall.day) : null)
      : Number.parseInt(String(monthlyWeekday), 10);
    if (![1, 2, 3, 4, -1].includes(monthlyOrdinal)) errors.push('monthly_ordinal must be 1,2,3,4 or -1 (last)');
    if (!Number.isInteger(monthlyWeekday) || monthlyWeekday < 1 || monthlyWeekday > 7) {
      errors.push('monthly_weekday must be 1-7 (Mon=1..Sun=7)');
    }
  }

  const endAtRaw = input.end_at ?? input.endAt ?? null;
  const endAtMs = endAtRaw === null || endAtRaw === undefined || endAtRaw === ''
    ? null : (endAtRaw instanceof Date ? endAtRaw.getTime() : typeof endAtRaw === 'number' ? endAtRaw : Date.parse(String(endAtRaw)));
  if (endAtMs !== null && !Number.isFinite(endAtMs)) errors.push('end_at must be a valid date');
  if (endAtMs !== null && Number.isFinite(startAtMs) && endAtMs < startAtMs) errors.push('end_at must be >= start_at');

  const maxOccRaw = input.max_occurrences ?? input.maxOccurrences ?? null;
  const maxOccurrences = maxOccRaw === null || maxOccRaw === undefined || maxOccRaw === ''
    ? null : Number.parseInt(String(maxOccRaw), 10);
  if (maxOccurrences !== null && (!Number.isInteger(maxOccurrences) || maxOccurrences < 1)) {
    errors.push('max_occurrences must be a positive integer or null');
  }

  const positiveHours = (v, dflt, name, { nullable = false } = {}) => {
    if (v === undefined || v === null || v === '') return nullable ? null : dflt;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) errors.push(`${name} must be > 0`);
    return n;
  };
  const durationHours = positiveHours(input.duration_hours ?? input.durationHours, 48, 'duration_hours', { nullable: true });
  const reserveExpiryHours = positiveHours(input.reserve_expiry_hours ?? input.reserveExpiryHours, 24, 'reserve_expiry_hours');
  const promotedConfirmHours = positiveHours(input.promoted_confirm_hours ?? input.promotedConfirmHours, 2, 'promoted_confirm_hours');
  let openDelayHours = input.open_delay_hours ?? input.openDelayHours ?? 0;
  openDelayHours = Number(openDelayHours);
  if (!Number.isFinite(openDelayHours) || openDelayHours < 0) errors.push('open_delay_hours must be >= 0');

  let weekOffset = Number.parseInt(String(input.dataset_week_offset_weeks ?? input.datasetWeekOffsetWeeks ?? -1), 10);
  if (!Number.isInteger(weekOffset) || weekOffset < -4 || weekOffset > 4) errors.push('dataset_week_offset_weeks must be an integer -4..4');

  let deadlineCfg;
  try {
    deadlineCfg = normalizeDeadlineConfig({
      submission_deadline_weekday: input.submission_deadline_weekday ?? input.submissionDeadlineWeekday,
      submission_deadline_time: input.submission_deadline_time ?? input.submissionDeadlineTime,
      submission_deadline_timezone: input.submission_deadline_timezone ?? input.submissionDeadlineTimezone,
    });
  } catch (e) {
    errors.push(...(e.errors || [e.message]));
    deadlineCfg = { weekday: 1, time: '15:00', timezone: 'UTC' };
  }

  const snapshotWaitMode = input.snapshot_wait_mode || input.snapshotWaitMode || 'wait';
  if (!['wait', 'skip'].includes(snapshotWaitMode)) errors.push('snapshot_wait_mode must be wait or skip');

  if (errors.length) throw validationError(errors);

  return {
    name: String(input.name || '').trim() || null,
    enabled: input.enabled === undefined ? true : Boolean(input.enabled),
    recurrence_type: recurrenceType,
    recurrence_interval: interval,
    recurrence_weekdays: weekdays,
    monthly_day_of_month: monthlyDay,
    monthly_ordinal: monthlyOrdinal,
    monthly_weekday: monthlyWeekday,
    timezone,
    start_at: startAtMs,
    run_time: runTime,
    end_at: endAtMs,
    max_occurrences: maxOccurrences,
    open_delay_hours: openDelayHours,
    duration_hours: durationHours,
    dataset_week_offset_weeks: weekOffset,
    submission_deadline_weekday: deadlineCfg.weekday,
    submission_deadline_time: deadlineCfg.time,
    submission_deadline_timezone: deadlineCfg.timezone,
    auto_open: Boolean(input.auto_open ?? input.autoOpen ?? false),
    snapshot_wait_mode: snapshotWaitMode,
    allow_multiple_rewards: Boolean(input.allow_multiple_rewards ?? input.allowMultipleRewards ?? false),
    allow_waitlist: input.allow_waitlist === undefined && input.allowWaitlist === undefined
      ? true : Boolean(input.allow_waitlist ?? input.allowWaitlist),
    reserve_expiry_hours: reserveExpiryHours,
    promoted_confirm_hours: promotedConfirmHours,
    confirm_received_required: input.confirm_received_required === undefined && input.confirmReceivedRequired === undefined
      ? true : Boolean(input.confirm_received_required ?? input.confirmReceivedRequired),
    title_template: input.title_template || input.titleTemplate || null,
    description_template: input.description_template || input.descriptionTemplate || null,
  };
}

function* candidateWallDates(schedule, startWall) {
  const type = schedule.recurrence_type;
  const interval = schedule.recurrence_interval || 1;
  const start = { year: startWall.year, month: startWall.month, day: startWall.day };
  if (type === 'none') {
    yield start;
    return;
  }
  if (type === 'daily') {
    for (let k = 0; ; k++) yield addDaysYmd(start.year, start.month, start.day, k * interval);
  } else if (type === 'weekly') {
    for (let k = 0; ; k++) yield addDaysYmd(start.year, start.month, start.day, k * interval * 7);
  } else if (type === 'custom_weekdays') {
    const startMonday = addDaysYmd(start.year, start.month, start.day, -(isoWeekdayFromYmd(start.year, start.month, start.day) - 1));
    const startMondayMs = Date.UTC(startMonday.year, startMonday.month - 1, startMonday.day);
    let cur = { ...start };
    for (let guard = 0; guard < 20000; guard++) {
      const dow = isoWeekdayFromYmd(cur.year, cur.month, cur.day);
      const monday = addDaysYmd(cur.year, cur.month, cur.day, -(dow - 1));
      const weeks = Math.round((Date.UTC(monday.year, monday.month - 1, monday.day) - startMondayMs) / (7 * 86400000));
      if (schedule.recurrence_weekdays.includes(dow) && weeks >= 0 && weeks % interval === 0) yield cur;
      cur = addDaysYmd(cur.year, cur.month, cur.day, 1);
    }
  } else if (type === 'monthly_day') {
    for (let k = 0; ; k++) {
      const total = (start.year * 12 + (start.month - 1)) + k * interval;
      const y = Math.floor(total / 12);
      const m = (total % 12) + 1;
      yield { year: y, month: m, day: Math.min(schedule.monthly_day_of_month, daysInMonth(y, m)) };
    }
  } else if (type === 'monthly_weekday') {
    for (let k = 0; ; k++) {
      const total = (start.year * 12 + (start.month - 1)) + k * interval;
      const y = Math.floor(total / 12);
      const m = (total % 12) + 1;
      const target = schedule.monthly_weekday;
      let day;
      if (schedule.monthly_ordinal === -1) {
        const last = daysInMonth(y, m);
        day = last - ((isoWeekdayFromYmd(y, m, last) - target + 7) % 7);
      } else {
        const firstDow = isoWeekdayFromYmd(y, m, 1);
        day = 1 + ((target - firstDow + 7) % 7) + (schedule.monthly_ordinal - 1) * 7;
        if (day > daysInMonth(y, m)) continue;
      }
      yield { year: y, month: m, day };
    }
  }
}

export function computeOccurrences(scheduleInput, options = {}) {
  const schedule = normalizeSchedule(scheduleInput);
  const fromMs = options.from ? new Date(options.from).getTime() : 0;
  // Occurrences come out in time order, so callers that only need the ones
  // that have already opened can stop the walk at `until`.
  const untilMs = options.until ? new Date(options.until).getTime() : null;
  const count =Math.max(1, Number.parseInt(String(options.count ?? 1), 10) || 1);
  const [hh, mm] = schedule.run_time.split(':').map((x) => Number.parseInt(x, 10));
  const startWall = tzParts(schedule.start_at, schedule.timezone);
  const out = [];
  let index = 0;
  let guard = 0;
  for (const date of candidateWallDates(schedule, startWall)) {
    if (++guard > 20000) break;
    const instant = zonedWallToInstant(date.year, date.month, date.day, hh, mm, schedule.timezone);
    if (instant.getTime() < schedule.start_at) continue;
    index++;
    if (schedule.max_occurrences !== null && index > schedule.max_occurrences) break;
    if (schedule.end_at !== null && instant.getTime() > schedule.end_at) break;
    const opensAt = new Date(instant.getTime() + schedule.open_delay_hours * 3600000);
    if (untilMs !== null && opensAt.getTime() > untilMs) break;
    if (opensAt.getTime() < fromMs) continue;
    const shifted = addDaysYmd(date.year, date.month, date.day, schedule.dataset_week_offset_weeks * 7);
    out.push({
      occurrence_index: index,
      occurrence_at: instant,
      opens_at: opensAt,
      closes_at: schedule.duration_hours === null ? null : new Date(opensAt.getTime() + schedule.duration_hours * 3600000),
      week_key: isoWeekKeyFromYmd(shifted.year, shifted.month, shifted.day),
    });
    if (out.length >= count) break;
  }
  return out;
}

export function nextOccurrence(schedule, fromDate = new Date()) {
  const list = computeOccurrences(schedule, { from: fromDate, count: 1 });
  return list[0] || null;
}

export function applyTemplate(template, values = {}) {
  if (!template) return null;
  return String(template).replace(/\{(\w+)\}/g, (m, key) => (
    values[key] !== undefined && values[key] !== null ? String(values[key]) : m
  ));
}

export function buildCampaignFromSchedule(scheduleInput, occurrence, scheduleItems = [], options = {}) {
  const schedule = normalizeSchedule(scheduleInput);
  const occWall = tzParts(occurrence.occurrence_at, schedule.timezone);
  const pad = (n) => String(n).padStart(2, '0');
  const values = {
    date: `${occWall.year}-${pad(occWall.month)}-${pad(occWall.day)}`,
    week: occurrence.week_key,
    time: `${pad(occWall.hour)}:${pad(occWall.minute)}`,
    guild: options.guildName || '',
    count: occurrence.occurrence_index,
  };
  // Auto-open publishes immediately; applications are evaluated when the
  // weekly snapshot locks. Manual schedules stay draft until opened.
  const status = schedule.auto_open ? 'open' : 'draft';
  return {
    campaign: {
      week_key: occurrence.week_key,
      occurrence_key: `${scheduleInput.id || 'schedule'}:${new Date(occurrence.occurrence_at).getTime()}`,
      title: applyTemplate(schedule.title_template, values) || schedule.name || 'Reward Campaign',
      description: applyTemplate(schedule.description_template, values),
      status,
      opens_at: new Date(occurrence.opens_at).getTime(),
      closes_at: occurrence.closes_at ? new Date(occurrence.closes_at).getTime() : null,
      allow_multiple_rewards: schedule.allow_multiple_rewards,
      allow_waitlist: schedule.allow_waitlist,
      reserve_expiry_hours: schedule.reserve_expiry_hours,
      promoted_confirm_hours: schedule.promoted_confirm_hours,
      confirm_received_required: schedule.confirm_received_required,
    },
    items: (scheduleItems || []).map((item, i) => ({
      name: item.name,
      description: item.description || null,
      quantity: item.quantity,
      criteria: JSON.parse(JSON.stringify(item.criteria || item.criteria_json || {})),
      sort_order: item.sort_order ?? i,
      status: status === 'open' ? 'active' : 'draft',
    })),
  };
}
