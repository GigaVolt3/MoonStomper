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









export function parseVacationDuration(durationStr) {
  const clean = durationStr.trim().toLowerCase();


  const dayMatch = clean.match(/^(\d+)\s*(d|day|days)$/);
  if (dayMatch) {
    const days = parseInt(dayMatch[1]);
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d;
  }


  const weekMatch = clean.match(/^(\d+)\s*(w|week|weeks)$/);
  if (weekMatch) {
    const weeks = parseInt(weekMatch[1]);
    const d = new Date();
    d.setDate(d.getDate() + (weeks * 7));
    return d;
  }


  let normalized = clean.replace(/(\d+)(st|nd|rd|th)/g, '$1');
  const parsed = Date.parse(normalized);
  if (!isNaN(parsed)) {
    const d = new Date(parsed);
    const now = new Date();
    if (d < now) {
      if (!normalized.includes(String(now.getFullYear()))) {
        d.setFullYear(now.getFullYear() + 1);
      }
    }
    return d;
  }


  const fallback = new Date();
  fallback.setDate(fallback.getDate() + 3);
  return fallback;
}






export function startVacationScheduler(client) {
  console.log("⏰ [Vacation Scheduler] Progressive DM check-ins disabled. AFK status clears automatically when users message.");
}
