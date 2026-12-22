export const VACATION_DURATIONS = [
  { label: '1 Day',    value: '1 day'   },
  { label: '2 Days',   value: '2 days'  },
  { label: '3 Days',   value: '3 days'  },
  { label: '4 Days',   value: '4 days'  },
  { label: '5 Days',   value: '5 days'  },
  { label: '6 Days',   value: '6 days'  },
  { label: '1 Week',   value: '1 week'  },
  { label: '10 Days',  value: '10 days' },
  { label: '2 Weeks',  value: '2 weeks' },
  { label: '3 Weeks',  value: '3 weeks' },
  { label: '4 Weeks',  value: '4 weeks' }
];









export const MAX_LEAVE_DAYS = 365;
const DEFAULT_LEAVE_DAYS = 3;
const UNIT_DAYS = { d: 1, w: 7, m: 30 };

function daysFromNow(days) {
  const date = new Date();
  date.setDate(date.getDate() + Math.min(Math.max(days, 1), MAX_LEAVE_DAYS));
  return date;
}

/** Turns "5 days", "2 weeks", "1 month" or a date such as "June 25" into the return date. */
export function parseVacationDuration(durationStr) {
  const clean = String(durationStr ?? '').trim().toLowerCase();

  const amount = clean.match(/^(\d+)\s*(d|days?|w|weeks?|mo|months?)$/);
  if (amount) return daysFromNow(Number(amount[1]) * UNIT_DAYS[amount[2][0]]);

  const text = clean.replace(/(\d+)(st|nd|rd|th)/g, '$1');
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    const now = new Date();
    if (!/\b\d{4}\b/.test(text)) {
      // Without a year JavaScript assumes 2001. Use the next time this date comes.
      parsed.setFullYear(now.getFullYear());
      if (parsed < now) parsed.setFullYear(now.getFullYear() + 1);
    }
    if (parsed > now && parsed <= daysFromNow(MAX_LEAVE_DAYS)) return parsed;
  }

  return daysFromNow(DEFAULT_LEAVE_DAYS);
}






export function startVacationScheduler(client) {
  console.log("⏰ [Vacation Scheduler] Progressive DM check-ins disabled. AFK status clears automatically when users message.");
}
