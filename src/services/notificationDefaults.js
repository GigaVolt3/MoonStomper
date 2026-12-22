export const DEFAULT_NOTIFICATION_SETTINGS = {
  masterEnabled: true,
  inAppEnabled: true,
  desktopNativeEnabled: true,
  mobilePushEnabled: true,
  soundEnabled: true,
  soundVolume: 0.8,
  badgeEnabled: true,
  historyEnabled: true,
  previewEnabled: true,
  autoDismiss: true,
  durationSeconds: 5,
  maxVisible: 5,
  position: 'bottom-right',
  appearance: {
    compact: false,
    showAvatar: true,
    showTimestamp: true,
    theme: 'dark',
    transparency: 0.92,
    animations: true
  },
  voiceOverlay: {
    enabled: true,
    inAppEnabled: true,
    systemPiPEnabled: true,
    onlyWhenConnected: true,
    showChannel: true,
    showServer: true,
    showAvatars: true,
    showMicStatus: true,
    showDeafenStatus: true,
    showSpeaking: true,
    showQuality: true,
    showCount: true,
    autoCollapse: true,
    rememberPosition: true,
    edgeSnapping: true,
    opacity: 0.95,
    size: 'medium',
    position: { x: null, y: null }
  },
  smartRules: {
    dnd: false,
    quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: '', utcOffsetMinutes: null },
    muteActiveChannel: true,

    suppressWhenDiscordActive: true,



    pushBacklogCap: 5,
    deduplicateSeconds: 10,
    rateLimitMaxPerMin: 20
  },
  categories: {
    dm: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    mention: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    message: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    reply: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    reaction: { enabled: true, sound: false, native: false, inApp: true, level: 'all' },
    vc_call: { enabled: true, sound: true, native: true, inApp: true, level: 'urgent' },
    vc_activity: { enabled: true, sound: false, native: false, inApp: true, level: 'important' },
    announcement: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    events: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    tournaments: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    wiki: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    membership_requests: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    join_request_decisions: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    system: { enabled: true, sound: true, native: true, inApp: true, level: 'important' },
    app_updates: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    friend_request: { enabled: true, sound: true, native: true, inApp: true, level: 'all' }
  }
};


export const DEFAULT_SERVER_NOTIFICATION_SETTINGS = {
  muted: false,
  categories: {
    events: true,
    tournaments: true,
    announcements: true,
    membership_requests: true,
    mentions: true
  }
};


export const DEFAULT_SERVER_NOTIFICATION_POLICY = {
  events_enabled: true,
  tournaments_enabled: true,
  announcements_enabled: true,
  membership_requests_enabled: true,
  admin_channel_id: null
};


export const DEFAULT_JOINING_POLICY = 'request_to_join';





const HH_MM = /^([01]?\d|2[0-3]):[0-5]\d$/;

export function isValidHHMM(value) {
  return typeof value === 'string' && HH_MM.test(value.trim());
}

// Returns an error string, or null when quiet-hours settings are usable.
// Malformed times would otherwise silently never trigger.
export function validateQuietHours(q) {
  if (!q || typeof q !== 'object') return null;
  if (q.start !== undefined && !isValidHHMM(q.start)) return 'quietHours.start must be HH:MM';
  if (q.end !== undefined && !isValidHHMM(q.end)) return 'quietHours.end must be HH:MM';
  if (q.timeZone) {
    try { Intl.DateTimeFormat(undefined, { timeZone: String(q.timeZone) }); }
    catch { return 'quietHours.timeZone is not a valid IANA time zone'; }
  }
  if (q.utcOffsetMinutes != null) {
    const n = Number(q.utcOffsetMinutes);
    if (!Number.isFinite(n) || Math.abs(n) > 14 * 60) return 'quietHours.utcOffsetMinutes is out of range';
  }
  return null;
}

export function normalizeSettingsInput(input) {
  if (!input || typeof input !== 'object') return {};
  const normalized = { ...input };


  if (input.enabled !== undefined && normalized.masterEnabled === undefined) {
    normalized.masterEnabled = Boolean(input.enabled);
  }
  if (input.in_app_enabled !== undefined && normalized.inAppEnabled === undefined) {
    normalized.inAppEnabled = Boolean(input.in_app_enabled);
  }
  if (input.sound_enabled !== undefined && normalized.soundEnabled === undefined) {
    normalized.soundEnabled = Boolean(input.sound_enabled);
  }
  if (input.push_enabled !== undefined && normalized.mobilePushEnabled === undefined) {
    normalized.mobilePushEnabled = Boolean(input.push_enabled);
  }
  if (input.desktop_native_enabled !== undefined && normalized.desktopNativeEnabled === undefined) {
    normalized.desktopNativeEnabled = Boolean(input.desktop_native_enabled);
  }


  if (input.dnd_enabled !== undefined) {
    normalized.smartRules = {
      ...(normalized.smartRules || {}),
      dnd: Boolean(input.dnd_enabled)
    };
  }


  if (input.categories && typeof input.categories === 'object') {
    normalized.categories = { ...(normalized.categories || {}) };
    const cats = input.categories;
    if (cats.guild_mentions !== undefined) {
      normalized.categories.mention = typeof cats.guild_mentions === 'boolean' ? { enabled: cats.guild_mentions } : cats.guild_mentions;
    }
    if (cats.direct_messages !== undefined) {
      normalized.categories.dm = typeof cats.direct_messages === 'boolean' ? { enabled: cats.direct_messages } : cats.direct_messages;
    }
    if (cats.event_reminders !== undefined) {
      normalized.categories.events = typeof cats.event_reminders === 'boolean' ? { enabled: cats.event_reminders } : cats.event_reminders;
    }
    if (cats.vacation_updates !== undefined) {
      normalized.categories.system = typeof cats.vacation_updates === 'boolean' ? { enabled: cats.vacation_updates } : cats.vacation_updates;
    }
    if (cats.system_alerts !== undefined) {
      normalized.categories.system = typeof cats.system_alerts === 'boolean' ? { enabled: cats.system_alerts } : cats.system_alerts;
    }
  }

  return normalized;
}


export function mergeSettings(defaults, overrides) {
  if (!overrides || typeof overrides !== 'object') return JSON.parse(JSON.stringify(defaults));
  const result = Array.isArray(defaults) ? [...defaults] : { ...defaults };
  for (const [key, val] of Object.entries(overrides)) {
    if (val !== null && typeof val === 'object' && !Array.isArray(val) && key in defaults && typeof defaults[key] === 'object') {
      result[key] = mergeSettings(defaults[key], val);
    } else if (val !== undefined) {
      result[key] = val;
    }
  }
  return result;
}
