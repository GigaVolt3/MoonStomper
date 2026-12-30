import { EventEmitter } from 'events';
import crypto from 'crypto';
import { PermissionFlagsBits } from '../utils/discordConstants.js';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_SERVER_NOTIFICATION_SETTINGS,
  DEFAULT_SERVER_NOTIFICATION_POLICY,
  mergeSettings
} from './notificationDefaults.js';
import { sendFcmPush, isFcmConfigured } from './fcmSender.js';
import { NOTIFICATION_SCHEMA_STATEMENTS, NOTIFICATION_COLUMN_MIGRATIONS } from '../database/schema/features.js';

const FRESH_WINDOW_MS = 10 * 60 * 1000;
let lastNoTokenWarnedAt = 0;
const MAX_PUSH_DEVICES = 10;
const MAX_TOKENS_PER_USER = 5;
const MAX_RECIPIENTS = 1000;
const HISTORY_PREVIEW_LIMIT = 20;

const SUBTYPE_PRIORITY = { mention: 3, reply: 2, everyone: 1, here: 1, dm: 3, announcement: 1, message: 0 };

export const DEFAULT_CHANNEL_LEVEL = 'all';
export const CHANNEL_LEVELS = new Set(['all', 'mentions', 'none']);

function escapeRegex(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const mentionRegexCache = new Map();
const MENTION_REGEX_CACHE_MAX = 5000;
function mentionsRegex(name) {
  const key = String(name || '').toLowerCase();
  let re = mentionRegexCache.get(key);
  if (!re) {
    if (mentionRegexCache.size >= MENTION_REGEX_CACHE_MAX) mentionRegexCache.clear();
    re = new RegExp('(^|[^\\w-])@' + escapeRegex(name) + '($|[^\\w-])', 'i');
    mentionRegexCache.set(key, re);
  }
  return re;
}

// Reasons where the user switched alerts off themselves (master/category/
// server mute or policy). DND and quiet hours are temporary, so those rows
// stay unread instead.
const SWITCHED_OFF_REASONS = new Set([
  'master_disabled', 'category_disabled', 'server_muted', 'server_category_disabled'
]);
export function isSwitchedOffReason(reason) {
  return SWITCHED_OFF_REASONS.has(reason) || String(reason || '').startsWith('server_policy_');
}

function shortHash(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex').slice(0, 12);
}

// Only the same alert again counts as a repeat: same place and same text. Two
// different messages in one conversation are two alerts.
export function dedupeKeyFor({ category = '', subType = '', data = {}, title = '', message = '' } = {}) {
  const cat = categoryKeyFor(subType || category, category || 'mention');
  const sub = String(subType || category || '');
  const conv = data?.conversationId || data?.deepLink?.conversationId;
  const link = data?.deepLink?.url || data?.url;
  const msgId = data?.deepLink?.messageId || data?.messageId;
  const place = conv ? `conv:${conv}` : link ? `url:${link}` : msgId ? `msg:${msgId}` : '';
  return `${cat}|${sub}|${place}|${shortHash(`${title}\n${message}`)}`;
}


export function categoryKeyFor(subType, fallback = 'mention') {
  if (subType === 'reply') return 'reply';
  if (subType === 'dm') return 'dm';
  if (subType === 'announcement') return 'announcement';
  if (subType === 'message') return 'message';
  if (subType === 'events' || subType === 'event') return 'events';
  if (subType === 'tournaments' || subType === 'tournament') return 'tournaments';
  if (subType === 'wiki') return 'wiki';
  if (subType === 'membership_requests' || subType === 'server_join_request') return 'membership_requests';
  if (subType === 'join_request_decisions' || subType === 'join_request_decision') return 'join_request_decisions';
  if (subType === 'system' || subType === 'system_alert') return 'system';
  if (subType === 'app_updates' || subType === 'update') return 'app_updates';
  if (subType === 'everyone' || subType === 'here' || subType === 'mention') return 'mention';
  return fallback;
}

/** Minutes since midnight where the user lives. The server itself runs in UTC. */
function localMinutes(quietHours, now) {
  if (quietHours.timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: String(quietHours.timeZone), hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).formatToParts(now);
      const part = (type) => Number(parts.find(p => p.type === type)?.value);
      return part('hour') * 60 + part('minute');
    } catch { /* unknown zone name, use the offset */ }
  }
  const offset = Number(quietHours.utcOffsetMinutes);
  if (quietHours.utcOffsetMinutes != null && Number.isFinite(offset) && Math.abs(offset) <= 14 * 60) {
    return (now.getUTCHours() * 60 + now.getUTCMinutes() + offset + 1440) % 1440;
  }
  return now.getHours() * 60 + now.getMinutes();
}

function quietHoursActive(smartRules, now) {
  const q = smartRules?.quietHours;
  if (!q?.enabled) return false;
  try {
    const curMinutes = localMinutes(q, now);
    const [sh, sm] = String(q.start || '22:00').split(':').map(Number);
    const [eh, em] = String(q.end || '08:00').split(':').map(Number);
    const startMin = sh * 60 + sm;
    const endMin = eh * 60 + em;
    if (startMin <= endMin) return curMinutes >= startMin && curMinutes < endMin;
    return curMinutes >= startMin || curMinutes < endMin;
  } catch { return false; }
}

export function evaluateDelivery(settings, {
  subType = 'mention',
  priority = 'normal',
  now = new Date(),
  serverPolicy = null,
  serverPreferences = null
} = {}) {
  const s = settings || DEFAULT_NOTIFICATION_SETTINGS;
  const catKey = categoryKeyFor(subType);
  const catCfg = s.categories?.[catKey] || {};
  const isCritical = priority === 'critical' || priority === 'urgent';

  const out = {
    alert: true,
    reason: 'ok',
    inApp: catCfg.inApp !== false && s.inAppEnabled !== false,
    sound: catCfg.sound !== false && s.soundEnabled !== false,
    native: catCfg.native !== false && (s.desktopNativeEnabled !== false || s.mobilePushEnabled !== false)
  };


  if (serverPolicy && typeof serverPolicy === 'object') {
    if (catKey === 'events' && serverPolicy.events_enabled === false) {
      return { ...out, alert: false, reason: 'server_policy_events_disabled' };
    }
    if (catKey === 'tournaments' && serverPolicy.tournaments_enabled === false) {
      return { ...out, alert: false, reason: 'server_policy_tournaments_disabled' };
    }
    if (catKey === 'announcement' && serverPolicy.announcements_enabled === false) {
      return { ...out, alert: false, reason: 'server_policy_announcements_disabled' };
    }
    if (catKey === 'membership_requests' && serverPolicy.membership_requests_enabled === false) {
      return { ...out, alert: false, reason: 'server_policy_membership_requests_disabled' };
    }
  }

  // "Enforced" policy: the server's own categories cannot be switched off by a
  // member. The master switch, do not disturb and quiet hours still work.
  const enforced = serverPolicy?.policyMode === 'forced'
    && ['events', 'tournaments', 'announcement', 'membership_requests'].includes(catKey);

  if (s.masterEnabled === false && !isCritical) {
    return { ...out, alert: false, reason: 'master_disabled' };
  }
  if (catCfg.enabled === false && !isCritical && !enforced) {
    return { ...out, alert: false, reason: 'category_disabled' };
  }
  // The level only decides about the alert: the item still waits in the inbox.
  if (!isCritical && !enforced
    && (catCfg.level === 'none' || (catCfg.level === 'mentions' && catKey !== 'mention' && catKey !== 'reply'))) {
    return { ...out, alert: false, reason: 'category_level' };
  }


  if (serverPreferences && typeof serverPreferences === 'object' && !enforced) {
    if (serverPreferences.muted === true && !isCritical) {
      return { ...out, alert: false, reason: 'server_muted' };
    }
    if (serverPreferences.categories && typeof serverPreferences.categories === 'object') {
      const serverCatVal = serverPreferences.categories[catKey] ?? serverPreferences.categories[subType];
      if (serverCatVal === false && !isCritical) {
        return { ...out, alert: false, reason: 'server_category_disabled' };
      }
    }
  }


  if (s.smartRules?.dnd && !isCritical) {
    return { ...out, alert: false, reason: 'dnd_active' };
  }
  if (quietHoursActive(s.smartRules, now) && !isCritical) {
    return { ...out, alert: false, reason: 'quiet_hours' };
  }

  return out;
}

/**
 * Normalizes a stored per-guild server-preferences row into the shape
 * evaluateDelivery consumes ({ muted, categories: {events|tournaments|
 * announcement|membership_requests|mention: bool} }).
 *
 * Two writers exist: the web dashboard stores {muted, categories:{...}}
 * (DEFAULT_SERVER_NOTIFICATION_SETTINGS shape), while the APK stores flat
 * {isMuted, eventsEnabled, tournamentsEnabled, mentionsEnabled}. Merging
 * keeps both key sets side by side, so reads must accept either — checking
 * only `muted` silently ignored every APK-saved guild mute.
 */
export function normalizeServerPreferences(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const srcCats = (raw.categories && typeof raw.categories === 'object') ? raw.categories : {};
  const pick = (...vals) => {
    for (const v of vals) {
      if (v !== undefined && v !== null) return v;
    }
    return undefined;
  };
  const categories = {};
  const put = (key, ...vals) => {
    const v = pick(...vals);
    if (v !== undefined) categories[key] = v;
  };
  // Flat APK keys first: stored rows are route-merged blobs that also carry
  // the web-shape defaults (e.g. categories.events=true next to an APK-saved
  // eventsEnabled=false), so the explicit flat key must win over defaults.
  put('events', raw.eventsEnabled, srcCats.events);
  put('tournaments', raw.tournamentsEnabled, srcCats.tournaments);
  put('announcement', raw.announcementsEnabled, srcCats.announcement, srcCats.announcements);
  put('membership_requests', raw.membershipRequestsEnabled, raw.membership_requests_enabled, srcCats.membership_requests);
  put('mention', raw.mentionsEnabled, srcCats.mention, srcCats.mentions);
  return {
    muted: raw.muted === true || raw.isMuted === true,
    categories
  };
}

export function createNotificationEngine({
  memoryGet,
  memoryAll,
  memoryRun,
  getClientInstance,
  markTableDirty,
  now = () => new Date(),
  pushSend = sendFcmPush,



  defaultChannelLevel = DEFAULT_CHANNEL_LEVEL,




  isUserActive = () => false
} = {}) {
  const bus = new EventEmitter();
  bus.setMaxListeners(1000);
  let schemaReady = false;
  let lastSchemaCheck = 0;

  function dirty(table) {
    try { markTableDirty?.(table); } catch {}
  }

  async function ensureSchema() {
    const now = Date.now();
    if (schemaReady && now - lastSchemaCheck < 30000) return;
    lastSchemaCheck = now;

    for (const statement of NOTIFICATION_SCHEMA_STATEMENTS) {
      await memoryRun(statement);
    }

    const cols = await memoryAll('PRAGMA table_info(user_notifications)');
    if (!cols || !cols.length) {
      throw new Error('[NotificationEngine] user_notifications is missing after schema migration');
    }
    const names = new Set(cols.map((c) => c.name));
    for (const migration of NOTIFICATION_COLUMN_MIGRATIONS) {
      if (names.has(migration.col)) continue;
      try {
        await memoryRun(migration.sql);
      } catch (e) {
        if (!/duplicate column name/i.test(String(e.message || e))) throw e;
      }
    }
    schemaReady = true;
  }


  function subscribe(userId, listener) {
    const ev = String(userId);
    bus.on(ev, listener);
    return () => bus.off(ev, listener);
  }
  function emitToUser(userId, event) {
    try { bus.emit(String(userId), event); } catch {}
  }







  const openChannels = new Map();
  const OPEN_CHANNEL_MAX_USERS = 5000;
  function openKey(guildId, channelId) {
    return `${String(guildId)}:${String(channelId)}`;
  }
  function isChannelOpen(userId, guildId, channelId) {
    const set = openChannels.get(String(userId));
    return !!set && set.has(openKey(guildId, channelId));
  }
  function markChannelClosed(userId, guildId, channelId) {
    const set = openChannels.get(String(userId));
    if (!set) return { open: false };
    set.delete(openKey(guildId, channelId));
    if (!set.size) openChannels.delete(String(userId));
    return { open: false };
  }
  async function markChannelOpen(userId, guildId, channelId) {
    await ensureSchema();
    const uid = String(userId);
    const gid = String(guildId);
    const cid = String(channelId);

    let set = openChannels.get(uid);
    if (!set) {
      if (openChannels.size >= OPEN_CHANNEL_MAX_USERS) {
        openChannels.delete(openChannels.keys().next().value);
      }
      set = new Set();
      openChannels.set(uid, set);
    }
    set.add(openKey(gid, cid));
    let marked = 0;
    try {
      const r = await memoryRun(
        `UPDATE user_notifications SET is_read = 1
          WHERE user_id = ? AND guild_id = ? AND channel_id = ? AND is_read = 0`,
        [uid, gid, cid]
      );
      marked = Number(r?.changes ?? r?.rowsAffected ?? 0);
    } catch (err) {
      console.warn('[NotificationEngine] markChannelOpen failed:', err.message);
    }
    if (marked > 0) dirty('user_notifications');
    const total = (await getUnreadCounts([uid])).get(uid) || 0;
    emitToUser(uid, { type: 'state', unread: total, marked });
    return { marked, unread: total, open: true };
  }


  async function settingsFor(userIds) {
    const map = new Map();
    if (!userIds.length) return map;
    const placeholders = userIds.map(() => '?').join(',');
    let rows = [];
    try {
      rows = await memoryAll(
        `SELECT user_id, settings_json FROM user_notification_settings WHERE user_id IN (${placeholders})`,
        userIds
      );
    } catch {}
    for (const r of rows || []) {
      let parsed = {};
      try { parsed = JSON.parse(r.settings_json || '{}'); } catch {}
      map.set(r.user_id, mergeSettings(DEFAULT_NOTIFICATION_SETTINGS, parsed));
    }
    return map;
  }

  async function findDedupeRow(uid, category, dedupeKey, windowMs) {
    if (!dedupeKey || !(windowMs > 0)) return null;
    try {
      const rows = await memoryAll(
        `SELECT id, is_read, data_json, created_at FROM user_notifications
          WHERE user_id = ? AND category = ? AND created_at >= ?
          ORDER BY created_at DESC LIMIT 50`,
        [String(uid), String(category), Date.now() - windowMs]
      );
      for (const r of rows || []) {
        let parsed = {};
        try { parsed = JSON.parse(r.data_json || '{}'); } catch {}
        if (parsed.dedupeKey === dedupeKey) return { id: r.id, isRead: Boolean(r.is_read), createdAt: Number(r.created_at) };
      }
    } catch {}
    return null;
  }

  async function countRecentForUser(uid, windowMs = 60000) {
    try {
      const row = await memoryGet(
        'SELECT COUNT(*) AS c FROM user_notifications WHERE user_id = ? AND created_at >= ?',
        [String(uid), Date.now() - windowMs]
      );
      return Number(row?.c || 0);
    } catch { return 0; }
  }

  function canViewChannel(ch, member) {
    // Unknown channel or failed check: say nothing rather than show a private message.
    if (!ch) return false;
    try { return !!ch.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel); }
    catch { return false; }
  }


  async function resolveGuild(guildId) {
    try {
      const client = getClientInstance?.();
      if (!client) return null;
      const cached = client.guilds?.cache?.get(guildId);
      if (cached) return cached;
      if (client.guilds?.fetch) return await client.guilds.fetch(guildId).catch(() => null);
    } catch {}
    return null;
  }








  async function resolveRecipients({ guildId, channelId, text, authorId, replyAuthorId }) {
    const out = new Map();
    const add = (userId, subType) => {
      const uid = String(userId || '');
      if (!uid || uid === String(authorId || '')) return;
      const prio = SUBTYPE_PRIORITY[subType] ?? 1;
      const prev = out.get(uid);
      if (!prev || prio > prev.priority) out.set(uid, { userId: uid, subType, priority: prio });
    };
    if (!guildId) return [];
    const guild = await resolveGuild(guildId);
    if (!guild) return [];
    const channel = guild.channels?.cache?.get(channelId)
      || await Promise.resolve(guild.channels?.fetch?.(channelId)).catch(() => null)
      || null;
    const members = guild.members?.cache;
    if (!members || !members.size) return [];
    const body = String(text || '');
    // Same rule as Discord: only people allowed to ping everyone can do it.
    const author = members.get(String(authorId || ''));
    let mayPingEveryone = false;
    try { mayPingEveryone = Boolean(author && channel?.permissionsFor(author)?.has(PermissionFlagsBits.MentionEveryone)); } catch {}
    const hasEveryone = mayPingEveryone && body.includes('@everyone');
    const hasHere = mayPingEveryone && body.includes('@here');

    if (replyAuthorId) add(replyAuthorId, 'reply');

    if (hasEveryone || hasHere) {
      const subType = hasEveryone ? 'everyone' : 'here';
      for (const [mid, member] of members) {
        if (!canViewChannel(channel, member)) continue;
        if (subType === 'here' && member.presence && member.presence.status === 'offline') continue;
        add(member.id || mid, subType);
      }
    }


    if (body.includes('@')) {
      // Test each role name once, then walk members a single time.
      const mentionedRoles = new Set();
      const roles = guild.roles?.cache;
      if (roles) {
        for (const [rid, role] of roles) {
          if (!role?.name || role.name === '@everyone') continue;
          if (mentionsRegex(role.name).test(body)) mentionedRoles.add(rid);
        }
      }
      for (const [mid, member] of members) {
        if (!canViewChannel(channel, member)) continue;
        const names = [member.displayName, member.user?.username].filter(Boolean);
        const byName = names.some((n) => mentionsRegex(n).test(body));
        const byRole = mentionedRoles.size > 0 && member.roles?.cache
          && [...mentionedRoles].some((rid) => member.roles.cache.has(rid));
        if (byName || byRole) add(member.id || mid, 'mention');
      }
    }




    try {
      const lv = await channelLevelMaps(guildId, channelId);
      for (const [mid, member] of members) {
        if (!canViewChannel(channel, member)) continue;
        const uid = String(member.id || mid);
        if (!uid || uid === String(authorId || '')) continue;
        const lvl = lv.chan.get(uid) || lv.guild.get(uid) || lv.global.get(uid) || defaultChannelLevel;
        if (lvl === 'none') { out.delete(uid); continue; }
        if (lvl === 'all') add(uid, 'message');
      }
    } catch {}

    // Personal mentions come first, so that a large server cannot push them out.
    return [...out.values()].sort((a, b) => b.priority - a.priority).slice(0, MAX_RECIPIENTS);
  }

  function titleFor(subType, channelName) {
    const chan = `#${channelName || 'chat'}`;
    if (subType === 'reply') return `Reply in ${chan}`;
    if (subType === 'message') return `New message in ${chan}`;
    return `Mention in ${chan}`;
  }


  async function onStoredMessage({ guildId, channelId, messageRow, replyAuthorId = null }) {
    const created = [];
    if (!messageRow?.message_id) return created;
    await ensureSchema();
    const createdAt = Number(messageRow.created_at || 0);
    if (!createdAt || createdAt < Date.now() - FRESH_WINDOW_MS) return created;
    const authorId = String(messageRow.author_id || '');
    const text = String(messageRow.content || '');
    if (!text) return created;

    let recipients = [];
    try {
      recipients = await resolveRecipients({ guildId, channelId, text, authorId, replyAuthorId });
    } catch (err) {
      console.warn('[NotificationEngine] recipient resolve failed:', err.message);
      return created;
    }
    if (!recipients.length) return created;


    let mutedRows = [];
    try {
      mutedRows = await memoryAll(
        'SELECT user_id FROM user_channel_mutes WHERE guild_id = ? AND channel_id = ?',
        [String(guildId), String(channelId)]
      );
    } catch {}
    const muted = new Set((mutedRows || []).map((r) => r.user_id));
    const channelLive = recipients.filter((r) => !muted.has(r.userId));
    if (!channelLive.length) return created;

    // Per-guild server preferences (the APK "Mute Entire Server" switch and
    // per-server category toggles). A muted guild drops the row entirely —
    // no badge, no toast, no push — matching channel-mute semantics. The
    // normalized prefs are also passed to evaluateDelivery so per-server
    // category toggles (e.g. mentions) suppress alerts for this guild.
    const guildPrefs = new Map();
    try {
      const placeholders = channelLive.map(() => '?').join(',');
      const prefRows = await memoryAll(
        `SELECT user_id, settings_json FROM user_server_notification_settings
         WHERE guild_id = ? AND user_id IN (${placeholders})`,
        [String(guildId), ...channelLive.map((t) => String(t.userId))]
      );
      for (const r of prefRows || []) {
        try {
          guildPrefs.set(String(r.user_id), normalizeServerPreferences(JSON.parse(r.settings_json || '{}')));
        } catch {}
      }
    } catch {}
    const targets = channelLive.filter((r) => guildPrefs.get(String(r.userId))?.muted !== true);
    if (!targets.length) return created;

    const settingsMap = await settingsFor(targets.map((t) => t.userId));
    let guild = null, channel = null;
    try { guild = await resolveGuild(guildId); channel = guild?.channels?.cache?.get(channelId); } catch {}
    const channelName = channel?.name || 'chat';
    const guildName = guild?.name || null;
    const body = text.length > 200 ? text.slice(0, 200) + '…' : text;
    const ts = Date.now();
    const messageId = String(messageRow.message_id);


    const unreadBefore = await getUnreadCounts(targets.map((t) => String(t.userId)));

    for (const t of targets) {
      const uid = String(t.userId);
      const settings = settingsMap.get(t.userId) || DEFAULT_NOTIFICATION_SETTINGS;
      const priority = t.subType === 'mention' || t.subType === 'reply' ? 'high' : 'normal';
      const delivery = evaluateDelivery(settings, {
        subType: t.subType, priority, now: now(),
        serverPreferences: guildPrefs.get(uid) || null
      });
      const sr = settings.smartRules || {};


      let notify = delivery.alert !== false;
      let suppressed = delivery.alert === false ? 'muted' : null;
      let storeRead = false;
      if (notify && channelId && priority !== 'urgent') {
        if (isChannelOpen(uid, guildId, channelId)) {

          notify = false;
          suppressed = 'channel-open';
          storeRead = true;
        } else if (bus.listenerCount(uid) > 0 && sr.suppressWhenDiscordActive !== false) {



          try {
            if (await isUserActive(uid)) { notify = false; suppressed = 'discord-active'; }
          } catch {}
        }
        if (notify) {
          const cap = Number(sr.pushBacklogCap ?? 5);
          if (cap > 0 && (unreadBefore.get(uid) || 0) >= cap) {
            notify = false;
            suppressed = suppressed || 'backlog';
          }
        }
      }
      // Alerts the user switched off are stored read; DND/quiet stay unread.
      if (settings.historyEnabled === false || (delivery.alert === false && isSwitchedOffReason(delivery.reason))) storeRead = true;
      let pushSuppressed = false;
      if (notify && priority !== 'urgent' && priority !== 'critical') {
        const maxPerMin = Number(sr.rateLimitMaxPerMin);
        if (Number.isFinite(maxPerMin) && maxPerMin > 0) {
          const recent = await countRecentForUser(uid);
          if (recent >= maxPerMin) {
            notify = false;
            suppressed = 'rate_limited';
            pushSuppressed = true;
          }
        }
      }
      const dedupeWindowMs = Number(sr.deduplicateSeconds || 0) * 1000;
      const dedupeKey = `${categoryKeyFor(t.subType)}|${t.subType}|chan:${guildId}:${channelId}|${shortHash(text)}`;
      const id = `n_${guildId}_${channelId}_${messageId}_${t.userId}`;
      const data = {
        dedupeKey,
        subType: t.subType,
        priority,
        sender: {
          id: authorId || null,
          username: messageRow.username || 'Member',
          avatar: messageRow.avatar || null
        },
        guild: { id: String(guildId), name: guildName },
        channel: { id: String(channelId), name: channelName },
        messageId,
        deepLink: { view: 'chat', guildId: String(guildId), channelId: String(channelId), messageId },
        delivery: { ...delivery, alert: notify, suppressed, ...(pushSuppressed ? { pushSuppressed: true } : {}) }
      };
      try {
        const dup = dedupeWindowMs > 0 ? await findDedupeRow(uid, categoryKeyFor(t.subType), dedupeKey, dedupeWindowMs) : null;
        if (dup) {
          // Same alert again inside the window: update the existing row
          // instead of adding a second one. A read row re-alerts, an unread
          // duplicate stays silent.
          const newIsRead = storeRead ? 1 : (dup.isRead && notify ? 0 : (dup.isRead ? 1 : 0));
          await memoryRun(
            `UPDATE user_notifications SET title = ?, message = ?, data_json = ?, created_at = ?, is_read = ?
             WHERE id = ? AND user_id = ?`,
            [
              titleFor(t.subType, channelName),
              `${messageRow.username || 'Member'}: ${body}`,
              JSON.stringify(data), ts, newIsRead, dup.id, t.userId
            ]
          );
          // Re-storing the very same message is a no-op (as before); a
          // duplicate of a different message counts as the updated row.
          if (dup.id !== id) created.push(dup.id);
          dirty('user_notifications');
          if (dup.id !== id && notify && !storeRead && dup.isRead) {
            const clientRow = buildClientRow({
              id: dup.id, user_id: t.userId, category: categoryKeyFor(t.subType),
              title: titleFor(t.subType, channelName),
              message: `${messageRow.username || 'Member'}: ${body}`,
              data_json: JSON.stringify(data), is_read: newIsRead, created_at: ts,
              guild_id: String(guildId), channel_id: String(channelId), message_id: messageId
            });
            emitToUser(t.userId, { type: 'notif', notification: clientRow });
            pushDeliver(t.userId, clientRow).catch(() => {});
          }
          continue;
        }
        const res = await memoryRun(
          `INSERT OR IGNORE INTO user_notifications
            (id, user_id, category, title, message, data_json, is_read, created_at, guild_id, channel_id, message_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            t.userId,
            categoryKeyFor(t.subType),
            titleFor(t.subType, channelName),
            `${messageRow.username || 'Member'}: ${body}`,
            JSON.stringify(data),
            storeRead ? 1 : 0,
            ts,
            String(guildId),
            String(channelId),
            messageId
          ]
        );
        if (res && Number(res.changes ?? res.rowsAffected ?? 0) > 0) {
          created.push(id);
          dirty('user_notifications');
          const clientRow = buildClientRow({
            id, user_id: t.userId, category: categoryKeyFor(t.subType),
            title: titleFor(t.subType, channelName),
            message: `${messageRow.username || 'Member'}: ${body}`,
            data_json: JSON.stringify(data), is_read: storeRead ? 1 : 0, created_at: ts,
            guild_id: String(guildId), channel_id: String(channelId), message_id: messageId
          });


          if (notify) emitToUser(t.userId, { type: 'notif', notification: clientRow });
          pushDeliver(t.userId, clientRow).catch(() => {});
        }
      } catch (err) {
        console.warn('[NotificationEngine] insert failed:', err.message);
      }
    }
    if (created.length) {
      const totals = await getUnreadCounts(targets.map((t) => t.userId));
      for (const [uid, total] of totals) emitToUser(uid, { type: 'state', unread: total });
    }
    return created;
  }


  async function getUnreadCounts(userIds) {
    const map = new Map();
    if (!userIds.length) return map;
    const placeholders = userIds.map(() => '?').join(',');
    let rows = [];
    try {
      rows = await memoryAll(
        `SELECT user_id, COUNT(*) AS count FROM user_notifications
         WHERE user_id IN (${placeholders}) AND is_read = 0 GROUP BY user_id`,
        userIds
      );
    } catch {}
    for (const r of rows || []) map.set(r.user_id, Number(r.count));
    for (const uid of userIds) if (!map.has(uid)) map.set(uid, 0);
    return map;
  }

  function buildClientRow(r) {
    let extra = {};
    try { extra = JSON.parse(r.data_json || '{}'); } catch {}
    return {
      id: r.id,
      guildId: r.guild_id || null,
      channelId: r.channel_id || null,
      category: r.category,
      subType: extra.subType || r.category,
      title: r.title,
      message: r.message,
      isRead: Boolean(r.is_read),
      createdAt: Number(r.created_at),
      timestamp: Number(r.created_at),
      priority: extra.priority || 'normal',
      sender: extra.sender || null,
      guild: extra.guild || null,
      channel: extra.channel || null,
      messageId: extra.messageId || r.message_id || null,
      deepLink: extra.deepLink || null,
      delivery: extra.delivery || { alert: true }
    };
  }

  async function getUnread(userId) {
    await ensureSchema();
    const total = (await getUnreadCounts([String(userId)])).get(String(userId)) || 0;
    let rows = [];
    try {
      rows = await memoryAll(
        `SELECT id, category, title, message, data_json, is_read, created_at, guild_id, channel_id, message_id
         FROM user_notifications WHERE user_id = ? AND is_read = 0 ORDER BY created_at DESC LIMIT ?`,
        [String(userId), HISTORY_PREVIEW_LIMIT]
      );
    } catch {}
    return { total, notifications: (rows || []).map(buildClientRow) };
  }

  async function markRead(userId, { id = null, ids = null, all = false } = {}) {
    await ensureSchema();
    const uid = String(userId);
    let marked = 0;
    try {
      if (all) {
        const r = await memoryRun('UPDATE user_notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0', [uid]);
        marked = Number(r?.changes ?? r?.rowsAffected ?? 0);
      } else if (Array.isArray(ids) && ids.length) {
        const placeholders = ids.map(() => '?').join(',');
        const r = await memoryRun(
          `UPDATE user_notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0 AND id IN (${placeholders})`,
          [uid, ...ids.map(String)]
        );
        marked = Number(r?.changes ?? r?.rowsAffected ?? 0);
      } else if (id) {
        const r = await memoryRun(
          'UPDATE user_notifications SET is_read = 1 WHERE user_id = ? AND id = ? AND is_read = 0',
          [uid, String(id)]
        );
        marked = Number(r?.changes ?? r?.rowsAffected ?? 0);
      }
    } catch (err) {
      console.warn('[NotificationEngine] markRead failed:', err.message);
    }
    if (marked > 0 || all) dirty('user_notifications');
    const total = (await getUnreadCounts([uid])).get(uid) || 0;
    emitToUser(uid, { type: 'state', unread: total, marked });
    return { marked, unread: total };
  }











  async function markChannelRead(userId, { guildId, channelId, lastReadId }) {
    await ensureSchema();
    const uid = String(userId);
    const lastStr = String(lastReadId ?? '').trim();
    if (!/^\d+$/.test(lastStr)) return { marked: 0, lastReadId: '0' };
    try {
      await memoryRun(
        `INSERT INTO beta_channel_reads (user_id, guild_id, channel_id, last_read_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, guild_id, channel_id) DO UPDATE SET
           last_read_id = CASE
             WHEN CAST(excluded.last_read_id AS INTEGER) > CAST(beta_channel_reads.last_read_id AS INTEGER)
             THEN excluded.last_read_id ELSE beta_channel_reads.last_read_id END,
           updated_at = excluded.updated_at`,
        [uid, String(guildId), String(channelId), lastStr, Date.now()]
      );
      dirty('beta_channel_reads');


      const effective = (await memoryGet(
        'SELECT last_read_id FROM beta_channel_reads WHERE user_id = ? AND guild_id = ? AND channel_id = ?',
        [uid, String(guildId), String(channelId)]
      ));
      const storedStr = effective ? String(effective.last_read_id) : lastStr;
      const r = await memoryRun(
        `UPDATE user_notifications SET is_read = 1
         WHERE user_id = ? AND guild_id = ? AND channel_id = ? AND is_read = 0
           AND message_id IS NOT NULL AND CAST(message_id AS INTEGER) <= CAST(? AS INTEGER)`,
        [uid, String(guildId), String(channelId), storedStr]
      );
      const marked = Number(r?.changes ?? r?.rowsAffected ?? 0);
      if (marked > 0) dirty('user_notifications');
      const total = (await getUnreadCounts([uid])).get(uid) || 0;
      emitToUser(uid, { type: 'state', unread: total, marked });
      return { marked, unread: total, lastReadId: storedStr };
    } catch (err) {
      console.warn('[NotificationEngine] markChannelRead failed:', err.message);
      return { marked: 0, lastReadId: lastStr };
    }
  }

  // App-internal DM/call rows have no guild/channel; conversationId lives in
  // data_json (top-level key written by dispatchNotification callers).
  async function markDirectRead(userId, conversationId) {
    await ensureSchema();
    const uid = String(userId);
    const cid = String(conversationId || '');
    if (!cid) return { marked: 0 };
    try {
      const r = await memoryRun(
        `UPDATE user_notifications SET is_read = 1
         WHERE user_id = ? AND is_read = 0 AND category IN ('dm', 'vc_call')
           AND data_json LIKE ?`,
        [uid, `%"conversationId":"${cid}"%`]
      );
      const marked = Number(r?.changes ?? r?.rowsAffected ?? 0);
      if (marked > 0) dirty('user_notifications');
      const total = (await getUnreadCounts([uid])).get(uid) || 0;
      emitToUser(uid, { type: 'state', unread: total, marked });
      return { marked, unread: total };
    } catch (err) {
      console.warn('[NotificationEngine] markDirectRead failed:', err.message);
      return { marked: 0 };
    }
  }

  async function getChannelRead(userId, guildId, channelId) {
    await ensureSchema();
    try {
      const row = await memoryGet(
        'SELECT last_read_id FROM beta_channel_reads WHERE user_id = ? AND guild_id = ? AND channel_id = ?',
        [String(userId), String(guildId), String(channelId)]
      );
      return row ? String(row.last_read_id) : '0';
    } catch { return '0'; }
  }


  async function setChannelMute(userId, { guildId, channelId, muted }) {
    await ensureSchema();
    try {
      if (muted) {
        await memoryRun(
          `INSERT INTO user_channel_mutes (user_id, guild_id, channel_id, muted_at)
           VALUES (?, ?, ?, ?) ON CONFLICT(user_id, guild_id, channel_id) DO NOTHING`,
          [String(userId), String(guildId), String(channelId), Date.now()]
        );
      } else {
        await memoryRun(
          'DELETE FROM user_channel_mutes WHERE user_id = ? AND guild_id = ? AND channel_id = ?',
          [String(userId), String(guildId), String(channelId)]
        );
      }
      dirty('user_channel_mutes');
      return { muted: !!muted };
    } catch (err) {
      console.warn('[NotificationEngine] setChannelMute failed:', err.message);
      return { muted: !!muted, error: true };
    }
  }

  async function listChannelMutes(userId, guildId) {
    await ensureSchema();
    try {
      const rows = await memoryAll(
        guildId
          ? 'SELECT guild_id, channel_id, muted_at FROM user_channel_mutes WHERE user_id = ? AND guild_id = ?'
          : 'SELECT guild_id, channel_id, muted_at FROM user_channel_mutes WHERE user_id = ?',
        guildId ? [String(userId), String(guildId)] : [String(userId)]
      );
      return (rows || []).map((r) => ({ guildId: r.guild_id, channelId: r.channel_id, mutedAt: Number(r.muted_at) }));
    } catch { return []; }
  }







  async function setChannelLevel(userId, { guildId = '*', channelId = '*', level }) {
    await ensureSchema();
    const uid = String(userId);
    const gid = String(guildId || '*');
    const cid = String(channelId || '*');
    try {
      if (!CHANNEL_LEVELS.has(level)) {
        await memoryRun(
          'DELETE FROM user_channel_levels WHERE user_id = ? AND guild_id = ? AND channel_id = ?',
          [uid, gid, cid]
        );
        dirty('user_channel_levels');
        return { level: null };
      }
      await memoryRun(
        `INSERT INTO user_channel_levels (user_id, guild_id, channel_id, level, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, guild_id, channel_id)
         DO UPDATE SET level = excluded.level, updated_at = excluded.updated_at`,
        [uid, gid, cid, String(level), Date.now()]
      );
      dirty('user_channel_levels');
      return { level: String(level) };
    } catch (err) {
      console.warn('[NotificationEngine] setChannelLevel failed:', err.message);
      return { level: String(level), error: true };
    }
  }


  async function getChannelLevel(userId, guildId, channelId) {
    await ensureSchema();
    try {
      const rows = await memoryAll(
        `SELECT guild_id, channel_id, level FROM user_channel_levels
         WHERE user_id = ? AND (
           (guild_id = ? AND channel_id = ?) OR
           (guild_id = ? AND channel_id = '*') OR
           (guild_id = '*' AND channel_id = '*')
         )`,
        [String(userId), String(guildId), String(channelId), String(guildId)]
      );
      let chan = null, serv = null, glob = null;
      for (const r of rows || []) {
        if (r.guild_id === '*') glob = r.level;
        else if (r.channel_id === '*') serv = r.level;
        else chan = r.level;
      }
      return { level: chan || serv || glob || defaultChannelLevel, scope: chan ? 'channel' : (serv ? 'server' : (glob ? 'global' : 'default')) };
    } catch { return { level: defaultChannelLevel, scope: 'default' }; }
  }


  async function listChannelLevels(userId, guildId) {
    await ensureSchema();
    try {
      const rows = await memoryAll(
        guildId
          ? 'SELECT guild_id, channel_id, level, updated_at FROM user_channel_levels WHERE user_id = ? AND guild_id = ?'
          : 'SELECT guild_id, channel_id, level, updated_at FROM user_channel_levels WHERE user_id = ?',
        guildId ? [String(userId), String(guildId)] : [String(userId)]
      );
      return (rows || []).map((r) => ({
        guildId: r.guild_id, channelId: r.channel_id, level: r.level, updatedAt: Number(r.updated_at)
      }));
    } catch { return []; }
  }


  async function channelLevelMaps(guildId, channelId) {
    await ensureSchema();
    const maps = { chan: new Map(), guild: new Map(), global: new Map() };
    try {
      const rows = await memoryAll(
        `SELECT guild_id, channel_id, user_id, level FROM user_channel_levels
         WHERE (guild_id = ? AND channel_id = ?)
            OR (guild_id = ? AND channel_id = '*')
            OR (guild_id = '*' AND channel_id = '*')`,
        [String(guildId), String(channelId), String(guildId)]
      );
      for (const r of rows || []) {
        if (!CHANNEL_LEVELS.has(r.level)) continue;
        const uid = String(r.user_id);
        if (r.guild_id === '*') maps.global.set(uid, r.level);
        else if (r.channel_id === '*') maps.guild.set(uid, r.level);
        else maps.chan.set(uid, r.level);
      }
    } catch {}
    return maps;
  }


  async function registerToken({ userId, platform, token, deviceId = null }) {
    await ensureSchema();
    if (!token || typeof token !== 'string' || token.length < 6 || token.length > 4096) {
      return { ok: false, error: 'invalid_token' };
    }
    const uid = String(userId);
    const plat = String(platform || 'android').slice(0, 32);
    const devId = deviceId ? String(deviceId).slice(0, 128) : null;
    const ts = Date.now();



    // A push token is one installed app. Whoever signed in there last gets its
    // alerts; the person who used the app before must not have theirs shown there.
    try {
      await memoryRun('DELETE FROM user_push_tokens WHERE token = ? AND user_id != ?', [String(token), uid]);
      if (devId) {
        await memoryRun(
          'DELETE FROM user_push_tokens WHERE device_id = ? AND user_id = ? AND token != ?',
          [devId, uid, String(token)]
        );
      }
    } catch {}

    const id = `tok_${uid}_${plat}_${String(token).slice(0, 48)}`;
    await memoryRun(
      `INSERT INTO user_push_tokens (id, user_id, platform, token, device_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET device_id = excluded.device_id, updated_at = excluded.updated_at`,
      [id, uid, plat, String(token), devId, ts, ts]
    );
    // Cap tokens per user, evicting the oldest beyond the limit.
    try {
      await memoryRun(
        `DELETE FROM user_push_tokens WHERE user_id = ? AND id NOT IN (
           SELECT id FROM user_push_tokens WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?
         )`,
        [uid, uid, MAX_TOKENS_PER_USER]
      );
    } catch {}
    dirty('user_push_tokens');
    const preview = token.length > 14 ? `${token.slice(0, 6)}…${token.slice(-4)}` : '***';
    console.log(`[Notifications] push token registered user=${uid} platform=${plat} token=${preview}`);
    return { ok: true };
  }

  async function unregisterToken({ userId, token = null, deviceId = null }) {
    await ensureSchema();
    const uid = String(userId);
    try {
      if (token) {
        await memoryRun('DELETE FROM user_push_tokens WHERE user_id = ? AND token = ?', [uid, String(token)]);
      }
      if (deviceId) {
        await memoryRun('DELETE FROM user_push_tokens WHERE user_id = ? AND device_id = ?', [uid, String(deviceId)]);
      }
      dirty('user_push_tokens');
    } catch {}
    return { ok: true };
  }


  async function listTokens(userId) {
    await ensureSchema();
    try {
      const rs = await memoryAll(
        'SELECT token, platform, device_id, created_at, updated_at FROM user_push_tokens WHERE user_id = ? ORDER BY updated_at DESC',
        [String(userId)]
      );
      return (rs || []).map((r) => ({
        platform: r.platform,
        deviceId: r.device_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        tokenPreview: r.token ? `${String(r.token).slice(0, 8)}…${String(r.token).slice(-6)}` : null
      }));
    } catch {
      return [];
    }
  }


  async function pruneTokens(maxAgeMs = 60 * 24 * 60 * 60 * 1000) {
    try {
      const r = await memoryRun('DELETE FROM user_push_tokens WHERE updated_at < ?', [Date.now() - maxAgeMs]);
      if (Number(r?.changes ?? r?.rowsAffected ?? 0) > 0) dirty('user_push_tokens');
    } catch {}
  }






  async function pushDeliver(userId, row) {
    try {
      if (!row?.id || !row.message) return;
      if (row.delivery && row.delivery.alert === false) return;
      if (row.delivery && row.delivery.pushSuppressed) return;



      if (row.delivery && row.delivery.native === false) return;
      const uid = String(userId);


      let userSettings = null;
      try {
        const sm = await settingsFor([uid]);
        userSettings = sm.get(uid) || DEFAULT_NOTIFICATION_SETTINGS;
      } catch {}
      // Direct/app-internal rows (DMs, private-chat calls) are exempt from the
      // Discord-active and backlog gates below: they have nothing to do with
      // the user's Discord presence and must always reach the phone, like
      // Discord DMs. Dispatched rows are snake_case with subType in data_json.
      let parsedData = {};
      try { parsedData = row.data_json ? JSON.parse(row.data_json) : {}; } catch {}
      const rowSubType = String(row.subType || parsedData.subType || row.category || '');
      const rowPriority = String(row.priority || parsedData.priority || '');
      const rowConversationId = String(
        parsedData.conversationId || parsedData.deepLink?.conversationId || row.conversationId || ''
      );
      const isDirect = rowSubType === 'dm' || rowSubType === 'vc_call';
      if (userSettings) {
        if (userSettings.mobilePushEnabled === false) return;
        // Re-checked against fresh settings: a row created before the user
        // flipped the master switch off must not reach the tray either.
        // (Urgent/critical rows bypass, mirroring evaluateDelivery.)
        if (userSettings.masterEnabled === false && rowPriority !== 'urgent' && rowPriority !== 'critical') return;
        const sr = userSettings.smartRules || {};

        const rowGuildId = row.guildId || row.guild_id;
        const rowChannelId = row.channelId || row.channel_id;
        if (rowChannelId && rowGuildId && isChannelOpen(uid, rowGuildId, rowChannelId)) return;


        if (row.priority !== 'urgent' && rowPriority !== 'urgent' && !isDirect) {
          const cap = Number(sr.pushBacklogCap ?? 5);
          if (cap > 0) {
            try {
              const u = await getUnreadCounts([uid]);
              if ((u.get(uid) || 0) > cap) return;
            } catch {}
          }
        }


        if (!isDirect && sr.suppressWhenDiscordActive !== false && rowChannelId && row.priority !== 'urgent' && rowPriority !== 'urgent') {
          try {
            if (await isUserActive(uid)) return;
          } catch {}
        }
      }
      let tokens = [];
      try {
        const rs = await memoryAll(
          'SELECT token, platform FROM user_push_tokens WHERE user_id = ? ORDER BY updated_at DESC',
          [uid]
        );
      tokens = (rs || []).filter((r) => r.platform === 'android').slice(0, MAX_PUSH_DEVICES);
    } catch { return; }
    if (!tokens.length) {


      const nowTs = Date.now();
      if (nowTs - lastNoTokenWarnedAt > 5 * 60 * 1000) {
        lastNoTokenWarnedAt = nowTs;
        console.warn(`[FCM] no android push token for user ${uid} — push skipped (device not registered)`);
      }
      return;
    }




      const data = {
        payload: JSON.stringify(row),
        notificationId: String(row.id || ''),
        guildId: String(row.guildId || row.guild_id || ''),
        channelId: String(row.channelId || row.channel_id || ''),
        messageId: String(row.messageId || row.message_id || ''),
        deepLink: JSON.stringify(row.deepLink || parsedData.deepLink || null),
        conversationId: rowConversationId,
        subType: rowSubType,
        priority: rowPriority || 'normal'
      };
      for (const t of tokens) {
        const hidden = userSettings?.previewEnabled === false;
        const res = await pushSend({
          token: t.token,
          title: hidden ? 'MoonStomper' : row.title,
          message: hidden ? 'New notification' : row.message,
          hidden,
          data
        });
        if (res && res.invalid) {
          try { await unregisterToken({ userId: uid, token: t.token }); } catch {}
        }
      }
    } catch (err) {
      console.warn('[NotificationEngine] push failed:', err.message);
    }
  }






  async function dispatchNotification({
    userId,
    id = null,
    category = 'system',
    subType = null,
    title = 'Notification',
    message = '',
    data = {},
    priority = 'normal',
    guildId = data?.guildId || null,
    channelId = null
  }) {
    await ensureSchema();
    const uid = String(userId);
    const effectiveSubType = subType || category;


    const globalRow = await memoryGet(
      'SELECT settings_json FROM user_notification_settings WHERE user_id = ?',
      [uid]
    );
    let userSettings = DEFAULT_NOTIFICATION_SETTINGS;
    if (globalRow?.settings_json) {
      try { userSettings = mergeSettings(DEFAULT_NOTIFICATION_SETTINGS, JSON.parse(globalRow.settings_json)); } catch {}
    }


    let serverPolicy = null;
    if (guildId) {
      const polRow = await memoryGet(
        'SELECT policy_json FROM guild_notification_policy WHERE guild_id = ?',
        [String(guildId)]
      );
      if (polRow?.policy_json) {
        try { serverPolicy = mergeSettings(DEFAULT_SERVER_NOTIFICATION_POLICY, JSON.parse(polRow.policy_json)); } catch {}
      }
    }


    let serverPreferences = null;
    if (guildId) {
      const prefRow = await memoryGet(
        'SELECT settings_json FROM user_server_notification_settings WHERE user_id = ? AND guild_id = ?',
        [uid, String(guildId)]
      );
      if (prefRow?.settings_json) {
        try { serverPreferences = normalizeServerPreferences(mergeSettings(DEFAULT_SERVER_NOTIFICATION_SETTINGS, JSON.parse(prefRow.settings_json))); } catch {}
      }
    }


    let delivery = evaluateDelivery(userSettings, {
      subType: effectiveSubType,
      priority,
      now: now(),
      serverPolicy,
      serverPreferences
    });

    const sr = userSettings.smartRules || {};
    const isCritical = priority === 'critical' || priority === 'urgent';
    const dedupeWindowMs = Number(sr.deduplicateSeconds || 0) * 1000;
    const dedupeKey = dedupeKeyFor({ category, subType: effectiveSubType, data, title, message });
    const nowTs = Date.now();

    // Same type+link inside the dedupe window: update the existing row only.
    if (dedupeWindowMs > 0 && !isCritical && delivery.alert !== false) {
      const dup = await findDedupeRow(uid, category, dedupeKey, dedupeWindowMs);
      if (dup) {
        const dupDataStr = JSON.stringify({ ...data, priority, subType: effectiveSubType, dedupeKey, delivery });
        await memoryRun(
          `UPDATE user_notifications SET title = ?, message = ?, data_json = ?, created_at = ?
           WHERE id = ? AND user_id = ?`,
          [title, message, dupDataStr, nowTs, dup.id, uid]
        );
        dirty('user_notifications');
        return { notifId: dup.id, delivery, deduped: true, repeated: true };
      }
    }

    // Over the per-minute rate limit the row is still stored, without a push.
    if (delivery.alert !== false && !isCritical) {
      const maxPerMin = Number(sr.rateLimitMaxPerMin);
      if (Number.isFinite(maxPerMin) && maxPerMin > 0) {
        const recent = await countRecentForUser(uid);
        if (recent >= maxPerMin) {
          delivery = { ...delivery, reason: 'rate_limited', pushSuppressed: true };
        }
      }
    }

    const storeRead = userSettings.historyEnabled === false
      || (delivery.alert === false && isSwitchedOffReason(delivery.reason));
    const notifId = id || `n_${uid}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const dataStr = JSON.stringify({ ...data, priority, subType: effectiveSubType, dedupeKey, delivery });

    const saved = await memoryRun(
      `INSERT OR IGNORE INTO user_notifications (id, user_id, category, title, message, data_json, is_read, created_at, guild_id, channel_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [notifId, uid, category, title, message, dataStr, storeRead ? 1 : 0, nowTs, guildId, channelId]
    );
    // The same event was already announced.
    if (saved && Number(saved.changes ?? saved.rowsAffected ?? 1) === 0) return { notifId, delivery, repeated: true };
    dirty('user_notifications');

    const notifRow = {
      id: notifId,
      user_id: uid,
      category,
      title,
      message,
      data_json: dataStr,
      is_read: storeRead ? 1 : 0,
      created_at: nowTs,
      guild_id: guildId,
      channel_id: channelId,
      delivery
    };

    if (delivery.alert) {
      announce(uid, notifRow).catch(() => {});
    } else {

      emitToUser(uid, { type: 'quiet_notif', notification: notifRow });
      const total = (await getUnreadCounts([uid])).get(uid) || 0;
      emitToUser(uid, { type: 'state', unread: total });
    }

    return { notifId, delivery };
  }



  async function announce(userId, row) {
    const uid = String(userId);
    emitToUser(uid, { type: 'notif', notification: row });
    const total = (await getUnreadCounts([uid])).get(uid) || 0;
    emitToUser(uid, { type: 'state', unread: total });
    pushDeliver(uid, row).catch(() => {});
  }






  // Sends the current unread number to every open page of this person.
  async function refreshUnread(userId) {
    const uid = String(userId);
    const total = (await getUnreadCounts([uid])).get(uid) || 0;
    emitToUser(uid, { type: 'state', unread: total });
    return total;
  }

  async function keepsHistory(userId) {
    const uid = String(userId);
    return (await settingsFor([uid])).get(uid)?.historyEnabled !== false;
  }

  const DAY_MS = 24 * 60 * 60 * 1000;
  function positiveIntEnv(name, fallback) {
    const raw = parseInt(process.env[name] ?? '', 10);
    return Number.isFinite(raw) && raw > 0 ? raw : fallback;
  }
  const NOTIF_RETENTION_OFF = process.env.NOTIF_RETENTION_OFF === '1';
  async function pruneNotifications(maxAgeMs, keepPerUser) {
    await pruneTokens();
    if (NOTIF_RETENTION_OFF) return { pruned: 0, disabled: true };
    await ensureSchema();
    const readRetentionDays = positiveIntEnv('NOTIFICATION_READ_RETENTION_DAYS', 7);
    const retentionDays = positiveIntEnv('NOTIFICATION_RETENTION_DAYS', 30);
    const maxPerUser = positiveIntEnv('NOTIFICATION_MAX_PER_USER', 200);
    const effectiveMaxAgeMs = Number.isFinite(maxAgeMs) && maxAgeMs > 0
      ? maxAgeMs
      : retentionDays * DAY_MS;
    const effectiveKeepPerUser = Number.isFinite(keepPerUser) && keepPerUser > 0
      ? keepPerUser
      : maxPerUser;
    const nowTs = Date.now();
    let pruned = 0;
    try {
      const r = await memoryRun(
        'DELETE FROM user_notifications WHERE is_read = 1 AND created_at < ?',
        [nowTs - readRetentionDays * DAY_MS]
      );
      pruned += Number(r?.changes ?? r?.rowsAffected ?? 0);
    } catch {}
    try {
      const r = await memoryRun(
        'DELETE FROM user_notifications WHERE created_at < ?',
        [nowTs - effectiveMaxAgeMs]
      );
      pruned += Number(r?.changes ?? r?.rowsAffected ?? 0);
    } catch {}
    try {
      const users = await memoryAll('SELECT DISTINCT user_id FROM user_notifications LIMIT 5000');
      for (const u of users || []) {
        const r = await memoryRun(
          `DELETE FROM user_notifications WHERE id IN (
             SELECT id FROM user_notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT -1 OFFSET ?
           )`,
          [u.user_id, effectiveKeepPerUser]
        );
        pruned += Number(r?.changes ?? r?.rowsAffected ?? 0);
      }
    } catch {}
    if (pruned > 0) {
      dirty('user_notifications');
      // Open pages would keep showing the old unread number.
      for (const uid of bus.eventNames().map(String)) await refreshUnread(uid).catch(() => {});
    }
    return { pruned };
  }

  // Run retention at startup and at most every 6h.
  const startupPruneTimer = setTimeout(() => {
    pruneNotifications().catch(() => {});
  }, 0);
  startupPruneTimer.unref?.();
  const pruneTimer = setInterval(() => { pruneNotifications().catch(() => {}); }, 6 * 60 * 60 * 1000);
  pruneTimer.unref?.();

  return {
    ensureSchema,
    subscribe,
    emitToUser,
    markChannelOpen,
    markChannelClosed,
    isChannelOpen,
    announce,
    dispatchNotification,
    evaluateDelivery: (settings, opts) => evaluateDelivery(settings, { ...opts, now: now() }),
    resolveRecipients,
    onStoredMessage,
    getUnread,
    getUnreadCounts,
    markRead,
    markChannelRead,
    markDirectRead,
    refreshUnread,
    keepsHistory,
    getChannelRead,
    setChannelMute,
    listChannelMutes,
    setChannelLevel,
    getChannelLevel,
    listChannelLevels,
    pruneNotifications,
    registerToken,
    unregisterToken,
    listTokens,
    pruneTokens,
    isFcmConfigured: () => isFcmConfigured(),
    buildClientRow
  };
}
