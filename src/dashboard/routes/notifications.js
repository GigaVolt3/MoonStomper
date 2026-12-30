import { deny } from './routeHelpers.js';

import crypto from 'crypto';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_SERVER_NOTIFICATION_SETTINGS,
  DEFAULT_SERVER_NOTIFICATION_POLICY,
  DEFAULT_JOINING_POLICY,
  normalizeSettingsInput,
  mergeSettings,
  validateQuietHours
} from '../../services/notificationDefaults.js';
import { createNotificationEngine } from '../../services/notificationEngine.js';
import { PermissionFlagsBits } from '../../utils/discordConstants.js';
import { decryptApiKey, encryptApiKey } from '../../utils/crypto.js';
import { isSessionRevoked } from '../../database/appChatDb.js';

export {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_SERVER_NOTIFICATION_SETTINGS,
  DEFAULT_SERVER_NOTIFICATION_POLICY,
  DEFAULT_JOINING_POLICY,
  normalizeSettingsInput,
  mergeSettings
};

const MAX_STREAMS_PER_USER = 8;
const MAX_STREAMS_TOTAL = 1000;
const MAX_SETTINGS_JSON_CHARS = 32_000;
const MAX_RULES_TEXT_CHARS = 4000;

// The app's admin screen and the website use different names for the same four
// switches. Whichever name a client sends, both are stored and returned.
const POLICY_NAMES = {
  eventsEnabled: 'events_enabled',
  tournamentsEnabled: 'tournaments_enabled',
  adminJoinRequestsEnabled: 'membership_requests_enabled',
  systemAnnouncementsEnabled: 'announcements_enabled'
};

function zoneOffsetMinutes(timeZone, at = new Date()) {
  try {
    const wall = new Date(at.toLocaleString('en-US', { timeZone, hour12: false }).replace(', 24:', ', 00:') + ' UTC');
    return Math.round((wall - at) / 60000);
  } catch { return null; }
}

function syncPolicyNames(policy, sent = {}) {
  for (const [camel, snake] of Object.entries(POLICY_NAMES)) {
    if (typeof sent[camel] === 'boolean') policy[snake] = sent[camel];
    policy[camel] = policy[snake] !== false;
  }
  return policy;
}

export function registerNotificationRoutes(app, deps) {
  const { requireAuth, optionalAuth, requireGuildAccess, memoryGet, memoryAll, memoryRun, markTableDirty } = deps;
  const engine = deps.engine || createNotificationEngine({
    memoryGet,
    memoryAll,
    memoryRun,
    markTableDirty,
    getClientInstance: deps.getClientInstance || (() => null)
  });

  const guildAuth = requireGuildAccess || requireAuth;

  // Personal preferences for one server: any member of it, not only its admins.
  async function requireServerMember(req, res, next) {
    const guildId = String(req.params.guildId || '');
    const user = req.user || {};
    if (user.role === 'owner') return next();
    if ([...(user.sharedGuilds || []), ...(user.managedGuilds || [])].map(String).includes(guildId)) return next();
    const guild = deps.getClientInstance?.()?.guilds?.cache?.get?.(guildId);
    const userId = String(user.userId || '');
    const member = guild && userId
      ? guild.members?.cache?.get?.(userId) || await guild.members?.fetch?.(userId).catch(() => null)
      : null;
    if (member) return next();
    return res.status(403).json({ error: 'You are not a member of this server.' });
  }

  // --- Discovery join helpers -------------------------------------------------
  // Bot-add requires the user's stored Discord OAuth token (guilds.join
  // scope, saved encrypted at login). Returns null when unavailable (user
  // has not re-logged in since the scope was added) — callers then fall
  // back to a single-use invite link, which always works.
  const discordRefreshInflight = new Map();

  function getStoredDiscordAccessToken(userId) {
    const key = String(userId);
    let pending = discordRefreshInflight.get(key);
    if (!pending) {
      pending = loadStoredDiscordAccessToken(userId).finally(() => {
        discordRefreshInflight.delete(key);
      });
      discordRefreshInflight.set(key, pending);
    }
    return pending;
  }

  async function loadStoredDiscordAccessToken(userId) {
    try {
      const row = await memoryGet(
        'SELECT access_token_enc, refresh_token_enc, expires_at FROM user_discord_tokens WHERE user_id = ?',
        [userId]
      );
      if (!row?.access_token_enc) return null;
      let accessToken = decryptApiKey(row.access_token_enc);
      const expiringSoon = row.expires_at && Number(row.expires_at) < Date.now() + 60000;
      if (expiringSoon && row.refresh_token_enc) {
        try {
          const refreshToken = decryptApiKey(row.refresh_token_enc);
          const resp = await fetch('https://discord.com/api/v10/oauth2/token', {
            method: 'POST',
            signal: AbortSignal.timeout(10000),
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              client_id: process.env.DISCORD_CLIENT_ID,
              client_secret: process.env.DISCORD_CLIENT_SECRET,
              grant_type: 'refresh_token',
              refresh_token: refreshToken
            })
          });
          if (resp.ok) {
            const tokenData = await resp.json();
            accessToken = tokenData.access_token;
            // Conditional on the refresh token we presented: if another
            // refresh already rotated it, do not clobber the newer row.
            const upd = await memoryRun(
              `UPDATE user_discord_tokens SET access_token_enc = ?, refresh_token_enc = ?, expires_at = ?, updated_at = ?
               WHERE user_id = ? AND refresh_token_enc = ?`,
              [
                encryptApiKey(tokenData.access_token),
                tokenData.refresh_token ? encryptApiKey(tokenData.refresh_token) : row.refresh_token_enc,
                Date.now() + ((Number(tokenData.expires_in) || 0) * 1000),
                Date.now(),
                userId,
                row.refresh_token_enc
              ]
            );
            if (upd && Number(upd.changes ?? upd.rowsAffected ?? 1) === 0) {
              const fresh = await memoryGet(
                'SELECT access_token_enc, expires_at FROM user_discord_tokens WHERE user_id = ?',
                [userId]
              );
              if (fresh?.access_token_enc) {
                const freshToken = decryptApiKey(fresh.access_token_enc);
                if (freshToken && (!fresh.expires_at || Number(fresh.expires_at) > Date.now())) {
                  accessToken = freshToken;
                }
              }
            }
          } else if (row.expires_at && Number(row.expires_at) < Date.now()) {
            return null;
          }
        } catch (refreshErr) {
          console.warn('[Join] Discord token refresh failed:', refreshErr.message);
          if (row.expires_at && Number(row.expires_at) < Date.now()) return null;
        }
      }
      return accessToken || null;
    } catch (err) {
      console.warn('[Join] Failed to load stored Discord token:', err.message);
      return null;
    }
  }

  async function tryBotAddMemberToGuild(guild, userId) {
    if (!guild || typeof guild.members?.add !== 'function') return { added: false };
    try {
      if (guild.members.cache?.has?.(userId)) return { added: false, alreadyMember: true };
    } catch {}
    const accessToken = await getStoredDiscordAccessToken(userId);
    if (!accessToken) return { added: false, noToken: true };
    try {
      await guild.members.add(userId, { accessToken });
      return { added: true };
    } catch (err) {
      console.warn(`[Join] Bot could not add user ${userId} to guild ${guild.id}:`, err.message);
      return { added: false, error: 'Could not add the user to the server.' };
    }
  }

  async function createJoinInviteUrl(guild, autoInviteChannelId, reasonText) {
    if (!guild) return null;
    try {
      let targetChannel = null;
      if (autoInviteChannelId) {
        targetChannel = guild.channels?.cache?.get?.(autoInviteChannelId) || null;
      }
      const allChannels = typeof guild.channels?.cache?.values === 'function'
        ? [...guild.channels.cache.values()]
        : [];
      if (!targetChannel) {
        targetChannel = allChannels.find(c =>
          c.isTextBased && !c.isVoiceBased?.() &&
          c.permissionsFor?.(guild.members?.me)?.has?.(PermissionFlagsBits.CreateInstantInvite)
        ) || null;
      }
      if (!targetChannel) {
        targetChannel = allChannels.find(c =>
          c.permissionsFor?.(guild.members?.me)?.has?.(PermissionFlagsBits.CreateInstantInvite)
        ) || null;
      }
      if (targetChannel && typeof targetChannel.createInvite === 'function') {
        const inv = await targetChannel.createInvite({
          maxAge: 86400,
          maxUses: 1,
          unique: true,
          reason: reasonText
        });
        return inv?.url || null;
      }
    } catch (invErr) {
      console.warn('[Join] Invite generation warning:', invErr.message);
    }
    return null;
  }

  // Notify everyone who can act on a request (Discord owner, admins with
  // ManageGuild/Administrator in the bot cache, and the MoonStomper guild
  // approver) in-app, plus a Discord DM to the server owner.
  async function notifyMembershipRequestOwners({ guild, guildId, guildName, requesterName, requesterUserId, reason, requestId }) {
    const recipientIds = new Set();
    if (guild?.ownerId) recipientIds.add(String(guild.ownerId));
    try {
      const appRow = await memoryGet('SELECT approved_by FROM guild_approval WHERE guild_id = ?', [guildId]);
      if (appRow?.approved_by) recipientIds.add(String(appRow.approved_by));
    } catch {}
    try {
      const members = guild?.members?.cache;
      const values = typeof members?.values === 'function' ? [...members.values()] : [];
      for (const m of values) {
        if (recipientIds.size >= 10) break;
        const perms = m?.permissions;
        const hasAdmin = typeof perms?.has === 'function'
          ? (perms.has(PermissionFlagsBits.Administrator) || perms.has(PermissionFlagsBits.ManageGuild))
          : false;
        if (hasAdmin && m?.id) recipientIds.add(String(m.id));
      }
    } catch {}

    for (const recipientId of recipientIds) {
      try {
        await engine.dispatchNotification({
          userId: recipientId,
          category: 'membership_requests',
          subType: 'membership_requests',
          title: `New Join Request: ${guildName}`,
          message: `${requesterName} requested to join ${guildName}.${reason ? ` Note: "${reason}"` : ''}`,
          data: { guildId, requestId, requesterUserId },
          priority: 'normal'
        });
      } catch {}
    }

    if (guild?.ownerId) {
      try {
        const botClient = deps.getClientInstance?.() || null;
        const ownerUser = botClient?.users?.cache?.get?.(String(guild.ownerId))
          || await botClient?.users?.fetch?.(String(guild.ownerId)).catch(() => null);
        if (typeof ownerUser?.send === 'function') {
          await ownerUser.send(
            `🌙 **MoonStomper join request for ${guildName}**\n` +
            `${requesterName} wants to join your server.${reason ? `\nNote: "${reason}"` : ''}\n` +
            `Approve or decline in MoonStomper → Server Admin → Joining & Requests. ` +
            `On approval the bot adds them to the server automatically (or sends them an invite if direct add is unavailable).`
          );
        }
      } catch {}
    }
    return [...recipientIds];
  }


  app.get('/api/notifications/settings', requireAuth, async (req, res) => {
    try {
      const userId = req.user.userId;
      const row = await memoryGet(
        'SELECT settings_json, updated_at FROM user_notification_settings WHERE user_id = ?',
        [userId]
      );
      if (!row || !row.settings_json) {
        return res.json({
          success: true,
          settings: DEFAULT_NOTIFICATION_SETTINGS,
          updatedAt: null
        });
      }
      let userSettings = {};
      try {
        userSettings = JSON.parse(row.settings_json);
      } catch {
        userSettings = {};
      }
      const merged = mergeSettings(DEFAULT_NOTIFICATION_SETTINGS, userSettings);
      res.json({
        success: true,
        settings: merged,
        updatedAt: row.updated_at
      });
    } catch (err) {
      console.error('[Notifications] Failed to load settings:', err);
      res.status(500).json({ error: 'Failed to load notification settings' });
    }
  });


  const handleSaveSettings = async (req, res) => {
    try {
      const userId = req.user.userId;
      const rawInput = req.body?.settings || req.body || {};
      const newSettings = normalizeSettingsInput(rawInput);


      const row = await memoryGet(
        'SELECT settings_json FROM user_notification_settings WHERE user_id = ?',
        [userId]
      );
      let current = {};
      if (row && row.settings_json) {
        try { current = JSON.parse(row.settings_json); } catch {}
      }


      const merged = mergeSettings(mergeSettings(DEFAULT_NOTIFICATION_SETTINGS, current), newSettings);


      if (typeof merged.durationSeconds === 'number') {
        merged.durationSeconds = Math.max(1, Math.min(60, merged.durationSeconds));
      }
      if (typeof merged.soundVolume === 'number') {
        merged.soundVolume = Math.max(0, Math.min(1, merged.soundVolume));
      }
      if (typeof merged.maxVisible === 'number') {
        merged.maxVisible = Math.max(1, Math.min(20, merged.maxVisible));
      }
      const allowedPositions = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];
      if (!allowedPositions.includes(merged.position)) {
        merged.position = 'bottom-right';
      }
      const quiet = merged.smartRules?.quietHours;
      // The app only sends its offset. A time zone saved earlier on the website
      // must not win when the person has since moved to another one.
      const sentOffset = newSettings.smartRules?.quietHours?.utcOffsetMinutes;
      if (quiet?.timeZone && sentOffset != null && zoneOffsetMinutes(quiet.timeZone) !== Number(sentOffset)) {
        quiet.timeZone = '';
      }
      const quietError = validateQuietHours(quiet);
      if (quietError) {
        return res.status(400).json({ success: false, error: quietError, code: 'VALIDATION_FAILED' });
      }

      const now = Date.now();
      const settingsStr = JSON.stringify(merged);

      await memoryRun(
        `INSERT INTO user_notification_settings (user_id, settings_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`,
        [userId, settingsStr, now]
      );

      try { markTableDirty?.('user_notification_settings'); } catch {}

      res.json({
        success: true,
        settings: merged,
        updatedAt: now
      });
    } catch (err) {
      console.error('[Notifications] Failed to save settings:', err);
      res.status(500).json({ error: 'Failed to save notification settings' });
    }
  };

  const safePut = (path, ...handlers) => {
    if (typeof app.put === 'function') app.put(path, ...handlers);
  };

  app.post('/api/notifications/settings', requireAuth, handleSaveSettings);
  safePut('/api/notifications/settings', requireAuth, handleSaveSettings);


  app.post('/api/notifications/settings/reset', requireAuth, async (req, res) => {
    try {
      const userId = req.user.userId;
      const now = Date.now();
      const settingsStr = JSON.stringify(DEFAULT_NOTIFICATION_SETTINGS);
      await memoryRun(
        `INSERT INTO user_notification_settings (user_id, settings_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`,
        [userId, settingsStr, now]
      );
      try { markTableDirty?.('user_notification_settings'); } catch {}
      res.json({
        success: true,
        settings: DEFAULT_NOTIFICATION_SETTINGS,
        updatedAt: now
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to reset settings' });
    }
  });


  app.get('/api/guild/:guildId/notifications/preferences', requireAuth, requireServerMember, async (req, res) => {
    try {
      const { guildId } = req.params;
      const userId = req.user.userId;
      const row = await memoryGet(
        'SELECT settings_json, updated_at FROM user_server_notification_settings WHERE user_id = ? AND guild_id = ?',
        [userId, guildId]
      );
      let prefs = DEFAULT_SERVER_NOTIFICATION_SETTINGS;
      if (row && row.settings_json) {
        try { prefs = mergeSettings(DEFAULT_SERVER_NOTIFICATION_SETTINGS, JSON.parse(row.settings_json)); } catch {}
      }
      res.json({ success: true, preferences: prefs, updatedAt: row?.updated_at || null });
    } catch (err) {
      console.error('[Notifications] Failed to get server preferences:', err);
      res.status(500).json({ error: 'Failed to load server notification preferences' });
    }
  });


  const handleSaveServerPreferences = async (req, res) => {
    try {
      const { guildId } = req.params;
      const userId = req.user.userId;
      const raw = req.body?.preferences || req.body || {};

      const row = await memoryGet(
        'SELECT settings_json FROM user_server_notification_settings WHERE user_id = ? AND guild_id = ?',
        [userId, guildId]
      );
      let current = {};
      if (row && row.settings_json) {
        try { current = JSON.parse(row.settings_json); } catch {}
      }

      const merged = mergeSettings(mergeSettings(DEFAULT_SERVER_NOTIFICATION_SETTINGS, current), raw);
      const now = Date.now();
      const settingsStr = JSON.stringify(merged);
      if (settingsStr.length > MAX_SETTINGS_JSON_CHARS) return res.status(413).json({ error: 'These settings are too large to save.' });

      await memoryRun(
        `INSERT INTO user_server_notification_settings (user_id, guild_id, settings_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, guild_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`,
        [userId, guildId, settingsStr, now]
      );

      try { markTableDirty?.('user_server_notification_settings'); } catch {}
      res.json({ success: true, preferences: merged, updatedAt: now });
    } catch (err) {
      console.error('[Notifications] Failed to save server preferences:', err);
      res.status(500).json({ error: 'Failed to save server notification preferences' });
    }
  };

  app.post('/api/guild/:guildId/notifications/preferences', requireAuth, requireServerMember, handleSaveServerPreferences);
  safePut('/api/guild/:guildId/notifications/preferences', requireAuth, requireServerMember, handleSaveServerPreferences);


  app.get('/api/guild/:guildId/notifications/policy', guildAuth, async (req, res) => {
    try {
      const { guildId } = req.params;
      const row = await memoryGet(
        'SELECT policy_json, updated_at FROM guild_notification_policy WHERE guild_id = ?',
        [guildId]
      );
      let policy = DEFAULT_SERVER_NOTIFICATION_POLICY;
      if (row && row.policy_json) {
        try { policy = mergeSettings(DEFAULT_SERVER_NOTIFICATION_POLICY, JSON.parse(row.policy_json)); } catch {}
      }
      res.json({ success: true, policy: syncPolicyNames({ ...policy }), updatedAt: row?.updated_at || null });
    } catch (err) {
      console.error('[Notifications] Failed to get server policy:', err);
      res.status(500).json({ error: 'Failed to load server notification policy' });
    }
  });


  const handleSaveServerPolicy = async (req, res) => {
    try {
      const { guildId } = req.params;
      const raw = req.body?.policy || req.body || {};
      const row = await memoryGet(
        'SELECT policy_json FROM guild_notification_policy WHERE guild_id = ?',
        [guildId]
      );
      let current = {};
      if (row && row.policy_json) {
        try { current = JSON.parse(row.policy_json); } catch {}
      }
      const merged = syncPolicyNames(mergeSettings(mergeSettings(DEFAULT_SERVER_NOTIFICATION_POLICY, current), raw), raw);
      const now = Date.now();
      const policyStr = JSON.stringify(merged);
      if (policyStr.length > MAX_SETTINGS_JSON_CHARS) return res.status(413).json({ error: 'These settings are too large to save.' });

      await memoryRun(
        `INSERT INTO guild_notification_policy (guild_id, policy_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET policy_json = excluded.policy_json, updated_at = excluded.updated_at`,
        [guildId, policyStr, now]
      );

      try { markTableDirty?.('guild_notification_policy'); } catch {}
      res.json({ success: true, policy: merged, updatedAt: now });
    } catch (err) {
      console.error('[Notifications] Failed to save server policy:', err);
      res.status(500).json({ error: 'Failed to save server notification policy' });
    }
  };

  app.post('/api/guild/:guildId/notifications/policy', guildAuth, handleSaveServerPolicy);
  safePut('/api/guild/:guildId/notifications/policy', guildAuth, handleSaveServerPolicy);


  app.get('/api/guild/:guildId/joining-policy', guildAuth, async (req, res) => {
    try {
      const { guildId } = req.params;
      const row = await memoryGet(
        'SELECT policy, rules_text, auto_invite_channel_id, updated_at FROM guild_joining_policy WHERE guild_id = ?',
        [guildId]
      );
      res.json({
        success: true,
        policy: row?.policy || DEFAULT_JOINING_POLICY,
        rules_text: row?.rules_text || '',
        auto_invite_channel_id: row?.auto_invite_channel_id || '',
        updatedAt: row?.updated_at || null
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load joining policy' });
    }
  });


  const handleSaveJoiningPolicy = async (req, res) => {
    try {
      const { guildId } = req.params;
      const policy = req.body?.policy || DEFAULT_JOINING_POLICY;
      const validPolicies = ['request_to_join', 'allow_automatically', 'disable_joining'];
      if (!validPolicies.includes(policy)) {
        return res.status(400).json({ error: 'Invalid policy. Must be request_to_join, allow_automatically, or disable_joining.' });
      }
      // Older app versions send only the rule itself. What is not sent stays.
      const saved = await memoryGet(
        'SELECT rules_text, auto_invite_channel_id FROM guild_joining_policy WHERE guild_id = ?',
        [guildId]
      );
      const rulesText = String(req.body?.rules_text ?? saved?.rules_text ?? '');
      const autoChannelId = String(req.body?.auto_invite_channel_id ?? saved?.auto_invite_channel_id ?? '');
      if (rulesText.length > MAX_RULES_TEXT_CHARS) {
        return res.status(400).json({ error: `Rules can have at most ${MAX_RULES_TEXT_CHARS} characters.` });
      }
      if (autoChannelId && !/^[\w-]{1,64}$/.test(autoChannelId)) {
        return res.status(400).json({ error: 'Choose a valid invite channel.' });
      }
      const now = Date.now();

      await memoryRun(
        `INSERT INTO guild_joining_policy (guild_id, policy, rules_text, auto_invite_channel_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET policy = excluded.policy, rules_text = excluded.rules_text, auto_invite_channel_id = excluded.auto_invite_channel_id, updated_at = excluded.updated_at`,
        [guildId, policy, rulesText, autoChannelId, now]
      );

      try { markTableDirty?.('guild_joining_policy'); } catch {}
      res.json({
        success: true,
        policy,
        rules_text: rulesText,
        auto_invite_channel_id: autoChannelId,
        updatedAt: now
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to save joining policy' });
    }
  };

  app.post('/api/guild/:guildId/joining-policy', guildAuth, handleSaveJoiningPolicy);
  safePut('/api/guild/:guildId/joining-policy', guildAuth, handleSaveJoiningPolicy);


  app.get('/api/servers/discover', optionalAuth, async (req, res) => {
    try {
      const botClient = deps.getClientInstance?.() || null;

      const approvedRows = await memoryAll(
        "SELECT guild_id, guild_name, guild_icon, modules FROM guild_approval WHERE status = 'approved'"
      ) || [];

      const guildMap = new Map();
      for (const row of approvedRows) {
        guildMap.set(row.guild_id, {
          id: row.guild_id,
          name: row.guild_name,
          icon: row.guild_icon || null,
          memberCount: 0,
          botPresent: false
        });
      }


      if (botClient && botClient.guilds && botClient.guilds.cache) {
        for (const [gid, g] of botClient.guilds.cache.entries()) {
          // Only approved guilds appear in discovery — a guild the bot merely
          // sits in must never leak into the list before approval.
          const existing = guildMap.get(gid);
          if (!existing) continue;
          existing.name = g.name;
          existing.memberCount = g.memberCount || 0;
          existing.botPresent = true;
          if (typeof g.iconURL === 'function') existing.icon = g.iconURL();
          guildMap.set(gid, existing);
        }
      }


      const policies = await memoryAll('SELECT guild_id, policy, rules_text FROM guild_joining_policy') || [];
      const policyMap = new Map(policies.map(p => [p.guild_id, p]));


      const userId = req.user?.userId;
      let userRequests = [];
      if (userId) {
        userRequests = await memoryAll(
          'SELECT id, guild_id, status, invite_url, invite_expires_at, created_at FROM server_join_requests WHERE user_id = ? ORDER BY created_at DESC',
          [userId]
        ) || [];
      }
      const userReqByGuild = new Map();
      for (const ur of userRequests) {
        if (!userReqByGuild.has(ur.guild_id)) {
          userReqByGuild.set(ur.guild_id, ur);
        }
      }

      const userGuilds = req.user?.guilds ? new Set(req.user.guilds.map(g => String(g.id))) : new Set();

      const servers = [];
      for (const [gid, s] of guildMap.entries()) {
        const p = policyMap.get(gid);
        const reqInfo = userReqByGuild.get(gid);
        const isMember = userGuilds.has(gid) || (Boolean(botClient?.guilds?.cache?.get(gid)?.members?.cache?.has(userId)));
        const policy = p?.policy || DEFAULT_JOINING_POLICY;
        // Clients (web + Flutter) key off userStatus/requestId and
        // joiningPolicy.policy — emit that shape, keep legacy fields too.
        const userStatus = isMember ? 'member' : (reqInfo?.status || 'none');

        servers.push({
          id: s.id,
          name: s.name,
          icon: s.icon,
          memberCount: s.memberCount,
          botPresent: s.botPresent,
          joiningPolicy: { policy, rulesText: p?.rules_text || '' },
          userStatus,
          requestId: reqInfo?.status === 'pending' ? reqInfo.id : (reqInfo?.id || null),
          rules: p?.rules_text || '',
          hasJoined: isMember,
          myRequest: reqInfo ? {
            id: reqInfo.id,
            status: reqInfo.status,
            inviteUrl: (reqInfo.status === 'approved' && (!reqInfo.invite_expires_at || reqInfo.invite_expires_at > Date.now())) ? reqInfo.invite_url : null,
            createdAt: reqInfo.created_at
          } : null
        });
      }

      const policyRank = { allow_automatically: 0, request_to_join: 1, disable_joining: 2 };
      servers.sort((a, b) =>
        ((policyRank[a.joiningPolicy.policy] ?? 1) - (policyRank[b.joiningPolicy.policy] ?? 1)) ||
        ((b.memberCount || 0) - (a.memberCount || 0))
      );

      res.json({ success: true, servers });
    } catch (err) {
      console.error('[Servers] Discover error:', err);
      res.status(500).json({ error: 'Failed to discover servers' });
    }
  });


  // One join request per person and server at a time: adding the member and
  // creating the invite both wait on Discord, so a double tap would do it twice.
  const joinRequestsInFlight = new Set();
  app.post('/api/servers/:guildId/join-request', requireAuth, async (req, res) => {
    const flightKey = `${req.params.guildId}:${req.user.userId}`;
    if (joinRequestsInFlight.has(flightKey)) {
      return res.status(409).json({ error: 'Your request is already being sent.' });
    }
    joinRequestsInFlight.add(flightKey);
    try {
      const { guildId } = req.params;
      const userId = req.user.userId;
      const reason = String(req.body?.reason || '').trim().slice(0, 500);


      const polRow = await memoryGet(
        'SELECT policy, auto_invite_channel_id FROM guild_joining_policy WHERE guild_id = ?',
        [guildId]
      );
      const policy = polRow?.policy || DEFAULT_JOINING_POLICY;

      if (policy === 'disable_joining') {
        return deny(res, 403, 'This server is currently not accepting new members.');
      }


      const approvedGuild = await memoryGet(
        "SELECT guild_id FROM guild_approval WHERE guild_id = ? AND status = 'approved'",
        [guildId]
      );
      if (!approvedGuild) {
        return res.status(404).json({ error: 'Server not found in discovery.' });
      }

      const botClient = deps.getClientInstance?.() || null;
      const targetGuild = botClient?.guilds?.cache?.get(guildId);
      const guildName = targetGuild?.name || 'Discord Server';

      const alreadyMember = (req.user.guilds || []).some(g => String(g.id) === String(guildId))
        || Boolean(targetGuild?.members?.cache?.has?.(userId));
      if (alreadyMember) {
        return res.status(409).json({ success: false, status: 'member', error: 'You are already a member of this server.' });
      }

      const latest = await memoryGet(
        'SELECT id, status, invite_url, invite_expires_at FROM server_join_requests WHERE guild_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1',
        [guildId, userId]
      );
      if (latest?.status === 'pending') {
        return res.status(409).json({ error: 'You already have a pending join request for this server.' });
      }
      if (latest?.status === 'approved' && (!latest.invite_expires_at || latest.invite_expires_at > Date.now())) {
        const addAttempt = await tryBotAddMemberToGuild(targetGuild, userId);
        return res.json({
          success: true,
          status: 'approved',
          added: Boolean(addAttempt.added || addAttempt.alreadyMember),
          inviteUrl: addAttempt.added ? null : latest.invite_url,
          message: 'Your join request was already approved.'
        });
      }

      const now = Date.now();
      const requestId = crypto.randomUUID();

      if (policy === 'allow_automatically') {
        const addAttempt = await tryBotAddMemberToGuild(targetGuild, userId);
        const inviteUrl = (addAttempt.added || addAttempt.alreadyMember)
          ? null
          : await createJoinInviteUrl(targetGuild, polRow?.auto_invite_channel_id, `Automatic membership join for ${req.user.username || userId}`);

        const expiresAt = now + 86400000;
        await memoryRun(
          `INSERT INTO server_join_requests (id, guild_id, user_id, status, reason, decision_by, decision_reason, invite_url, invite_expires_at, created_at, updated_at)
           VALUES (?, ?, ?, 'approved', ?, 'system', ?, ?, ?, ?, ?)`,
          [requestId, guildId, userId, reason, (addAttempt.added || addAttempt.alreadyMember) ? 'Automatically approved — added by bot' : 'Automatically approved', inviteUrl, expiresAt, now, now]
        );
        try { markTableDirty?.('server_join_requests'); } catch {}

        try {
          await engine.dispatchNotification({
            userId,
            category: 'join_request_decisions',
            subType: 'join_request_decision',
            title: `Joined ${guildName}`,
            message: (addAttempt.added || addAttempt.alreadyMember)
              ? `You have been added to ${guildName}!`
              : `You have been automatically approved to join ${guildName}! Open your invitation to join.`,
            data: { guildId, inviteUrl, added: Boolean(addAttempt.added || addAttempt.alreadyMember), status: 'approved' },
            priority: 'normal'
          });
        } catch {}

        return res.json({
          success: true,
          status: 'approved',
          added: Boolean(addAttempt.added || addAttempt.alreadyMember),
          inviteUrl,
          message: (addAttempt.added || addAttempt.alreadyMember)
            ? `You have been added to ${guildName}!`
            : 'Your join request was automatically approved!'
        });
      }


      const inserted = await memoryRun(
        `INSERT INTO server_join_requests (id, guild_id, user_id, status, reason, created_at, updated_at)
         SELECT ?, ?, ?, 'pending', ?, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM server_join_requests WHERE guild_id = ? AND user_id = ? AND status = 'pending')`,
        [requestId, guildId, userId, reason, now, now, guildId, userId]
      );
      if (inserted && Number(inserted.changes ?? inserted.rowsAffected ?? 1) === 0) {
        return res.status(409).json({ error: 'You already have a pending join request for this server.' });
      }
      try { markTableDirty?.('server_join_requests'); } catch {}

      await notifyMembershipRequestOwners({
        guild: targetGuild,
        guildId,
        guildName,
        requesterName: req.user.username || 'A wanderer',
        requesterUserId: userId,
        reason,
        requestId
      });

      res.json({
        success: true,
        status: 'pending',
        requestId,
        message: 'Your request has been submitted to server administrators for review.'
      });
    } catch (err) {
      console.error('[Servers] Join request submission failed:', err);
      res.status(500).json({ error: 'Failed to submit join request' });
    } finally {
      joinRequestsInFlight.delete(flightKey);
    }
  });


  app.get('/api/guild/:guildId/join-requests', guildAuth, async (req, res) => {
    try {
      const { guildId } = req.params;
      const statusFilter = req.query.status;
      let sql = 'SELECT id, guild_id, user_id, status, reason, decision_by, decision_reason, invite_url, invite_expires_at, created_at, updated_at FROM server_join_requests WHERE guild_id = ?';
      const args = [guildId];
      if (statusFilter && statusFilter !== 'all') {
        sql += ' AND status = ?';
        args.push(statusFilter);
      }
      sql += ' ORDER BY created_at DESC LIMIT 100';
      const rows = await memoryAll(sql, args) || [];

      const userIds = [...new Set(rows.map(r => r.user_id))];
      let profileMap = new Map();
      if (userIds.length > 0) {
        const placeholders = userIds.map(() => '?').join(',');
        const profiles = await memoryAll(`SELECT user_id, username, profile_data FROM profiles WHERE user_id IN (${placeholders})`, userIds) || [];
        for (const p of profiles) {
          let data = {};
          try { data = JSON.parse(p.profile_data); } catch {}
          profileMap.set(p.user_id, { username: p.username, ign: data.game_username || null, avatar: data.avatar || null });
        }
      }

      const requests = rows.map(r => ({
        id: r.id,
        guildId: r.guild_id,
        userId: r.user_id,
        status: r.status,
        reason: r.reason,
        decisionBy: r.decision_by,
        decisionReason: r.decision_reason,
        inviteUrl: r.invite_url,
        inviteExpiresAt: r.invite_expires_at,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        requester: profileMap.get(r.user_id) || { username: r.user_id, ign: null, avatar: null }
      }));

      res.json({ success: true, requests });
    } catch (err) {
      console.error('[Servers] Failed to fetch guild join requests:', err);
      res.status(500).json({ error: 'Failed to fetch join requests' });
    }
  });


  app.post('/api/guild/:guildId/join-requests/:requestId/approve', guildAuth, async (req, res) => {
    try {
      const { guildId, requestId } = req.params;
      const requestRow = await memoryGet(
        'SELECT id, guild_id, user_id, status FROM server_join_requests WHERE id = ? AND guild_id = ?',
        [requestId, guildId]
      );
      if (!requestRow) {
        return res.status(404).json({ error: 'Join request not found' });
      }
      if (requestRow.status !== 'pending') {
        return res.status(400).json({ error: `Request is already ${requestRow.status}` });
      }

      const botClient = deps.getClientInstance?.() || null;
      const targetGuild = botClient?.guilds?.cache?.get(guildId);
      const guildName = targetGuild?.name || 'Discord Server';

      // Claimed first, so that two clicks cannot add, invite and notify twice.
      const claimed = await memoryRun(
        "UPDATE server_join_requests SET status = 'approved', decision_by = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
        [req.user.userId, Date.now(), requestId]
      );
      if (claimed && Number(claimed.changes ?? claimed.rowsAffected ?? 1) === 0) {
        return res.status(409).json({ error: 'This request was already decided.' });
      }

      // Bot-add first (user consented guilds.join at login); invite fallback.
      const addAttempt = await tryBotAddMemberToGuild(targetGuild, requestRow.user_id);
      const botAdded = Boolean(addAttempt.added || addAttempt.alreadyMember);
      let inviteUrl = null;
      if (!botAdded) {
        const polRow = await memoryGet(
          'SELECT auto_invite_channel_id FROM guild_joining_policy WHERE guild_id = ?',
          [guildId]
        ).catch(() => null);
        inviteUrl = await createJoinInviteUrl(
          targetGuild,
          polRow?.auto_invite_channel_id,
          `Approved membership request for user ${requestRow.user_id}`
        );
      }

      const now = Date.now();
      const expiresAt = now + 86400000;
      const baseDecisionReason = String(req.body?.reason || 'Approved by administrator').slice(0, 500);
      await memoryRun(
        `UPDATE server_join_requests
         SET status = 'approved', decision_by = ?, decision_reason = ?, invite_url = ?, invite_expires_at = ?, updated_at = ?
         WHERE id = ?`,
        [req.user.userId, botAdded ? `${baseDecisionReason} (added by bot)` : baseDecisionReason, inviteUrl, expiresAt, now, requestId]
      );
      try { markTableDirty?.('server_join_requests'); } catch {}

      try {
        await engine.dispatchNotification({
          userId: requestRow.user_id,
          category: 'join_request_decisions',
          subType: 'join_request_decision',
          title: `Membership Approved: ${guildName}`,
          message: botAdded
            ? `Your request to join ${guildName} was approved — you have been added to the server!`
            : `Your request to join ${guildName} has been approved! Use your invitation link to join.`,
          data: { guildId, requestId, inviteUrl, added: botAdded, status: 'approved' },
          priority: 'normal'
        });
      } catch {}

      res.json({ success: true, status: 'approved', added: botAdded, inviteUrl });
    } catch (err) {
      console.error('[Servers] Approve join request failed:', err);
      res.status(500).json({ error: 'Failed to approve join request' });
    }
  });


  app.post('/api/guild/:guildId/join-requests/:requestId/reject', guildAuth, async (req, res) => {
    try {
      const { guildId, requestId } = req.params;
      const requestRow = await memoryGet(
        'SELECT id, guild_id, user_id, status FROM server_join_requests WHERE id = ? AND guild_id = ?',
        [requestId, guildId]
      );
      if (!requestRow) {
        return res.status(404).json({ error: 'Join request not found' });
      }
      if (requestRow.status !== 'pending') {
        return res.status(400).json({ error: `Request is already ${requestRow.status}` });
      }

      const botClient = deps.getClientInstance?.() || null;
      const targetGuild = botClient?.guilds?.cache?.get(guildId);
      const guildName = targetGuild?.name || 'Discord Server';

      const now = Date.now();
      const reason = String(req.body?.reason || 'Declined by administrator').slice(0, 500);
      const claimed = await memoryRun(
        `UPDATE server_join_requests
         SET status = 'rejected', decision_by = ?, decision_reason = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'`,
        [req.user.userId, reason, now, requestId]
      );
      if (claimed && Number(claimed.changes ?? claimed.rowsAffected ?? 1) === 0) {
        return res.status(409).json({ error: 'This request was already decided.' });
      }
      try { markTableDirty?.('server_join_requests'); } catch {}

      try {
        await engine.dispatchNotification({
          userId: requestRow.user_id,
          category: 'join_request_decisions',
          subType: 'join_request_decision',
          title: `Membership Request Declined: ${guildName}`,
          message: `Your request to join ${guildName} was not approved.${reason ? ` Reason: ${reason}` : ''}`,
          data: { guildId, requestId, status: 'rejected' },
          priority: 'normal'
        });
      } catch {}

      res.json({ success: true, status: 'rejected' });
    } catch (err) {
      console.error('[Servers] Reject join request failed:', err);
      res.status(500).json({ error: 'Failed to reject join request' });
    }
  });


  app.get('/api/servers/my-requests', requireAuth, async (req, res) => {
    try {
      const userId = req.user.userId;
      const rows = await memoryAll(
        'SELECT id, guild_id, status, reason, decision_by, decision_reason, invite_url, invite_expires_at, created_at, updated_at FROM server_join_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
        [userId]
      ) || [];
      res.json({ success: true, requests: rows });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load your join requests' });
    }
  });


  app.post('/api/servers/requests/:requestId/cancel', requireAuth, async (req, res) => {
    try {
      const { requestId } = req.params;
      const userId = req.user.userId;
      const row = await memoryGet(
        'SELECT id, status FROM server_join_requests WHERE id = ? AND user_id = ?',
        [requestId, userId]
      );
      if (!row) return res.status(404).json({ error: 'Request not found' });
      if (row.status !== 'pending') return res.status(400).json({ error: `Cannot cancel a ${row.status} request` });

      const now = Date.now();
      // An approval can land between the check above and this write.
      const cancelled = await memoryRun(
        "UPDATE server_join_requests SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'pending'",
        [now, requestId]
      );
      if (cancelled && Number(cancelled.changes ?? cancelled.rowsAffected ?? 1) === 0) {
        return res.status(409).json({ error: 'This request was already answered. Reload to see the decision.' });
      }
      try { markTableDirty?.('server_join_requests'); } catch {}
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to cancel join request' });
    }
  });


  app.get('/api/notifications/history', requireAuth, async (req, res) => {
    try {
      const userId = req.user.userId;
      const limit = Math.max(1, Math.min(100, parseInt(req.query.limit || '50', 10) || 50));
      if (!(await engine.keepsHistory(userId))) {
        return res.json({ success: true, notifications: [], unread: 0, historyEnabled: false });
      }
      const category = req.query.category;

      let sql = 'SELECT id, category, title, message, data_json, is_read, created_at FROM user_notifications WHERE user_id = ?';
      const args = [userId];

      if (category && category !== 'all') {
        sql += ' AND category = ?';
        args.push(category);
      }
      sql += ' ORDER BY created_at DESC LIMIT ?';
      args.push(limit);

      const rows = await memoryAll(sql, args);
      const notifications = (rows || []).map(r => {
        let extra = {};
        try { extra = JSON.parse(r.data_json); } catch {}
        return {
          id: r.id,
          category: r.category,
          title: r.title,
          message: r.message,
          isRead: Boolean(r.is_read),
          createdAt: r.created_at,
          ...extra
        };
      });


      const unread = (await engine.getUnreadCounts([String(userId)])).get(String(userId)) || 0;

      res.json({
        success: true,
        notifications,
        unread
      });
    } catch (err) {
      console.error('[Notifications] Failed to fetch history:', err);
      res.status(500).json({ error: 'Failed to fetch notifications' });
    }
  });


  app.post('/api/notifications/history/read', requireAuth, async (req, res) => {
    try {
      const userId = req.user.userId;
      const { id, ids, all } = req.body || {};

      if (!all && !id && !(Array.isArray(ids) && ids.length)) {
        return res.status(400).json({ error: 'Specify notification id, ids, or all: true' });
      }

      const result = await engine.markRead(userId, {
        id: id || null,
        ids: Array.isArray(ids) && ids.length ? ids : null,
        all: Boolean(all)
      });
      try { markTableDirty?.('user_notifications'); } catch {}
      res.json({ success: true, marked: result.marked, unread: result.unread });
    } catch (err) {
      res.status(500).json({ error: 'Failed to mark notifications as read' });
    }
  });


  app.delete('/api/notifications/history', requireAuth, async (req, res) => {
    try {
      const userId = req.user.userId;
      // A client may send the id in the address and an empty JSON body.
      const id = req.body?.id ?? req.query?.id;
      // The phone app clears its inbox by sending nothing at all. An id that is
      // there but empty is a mistake and must not wipe the inbox.
      const emptyId = !id && [req.body, req.query].some((src) => src && 'id' in src);
      const all = String(req.body?.all ?? req.query?.all ?? !id) === 'true';
      if (!all && !id || (emptyId && !(req.body?.all ?? req.query?.all))) {
        return res.status(400).json({ error: 'Specify notification id or all: true' });
      }

      if (all) {
        await memoryRun('DELETE FROM user_notifications WHERE user_id = ?', [userId]);
      } else {
        await memoryRun('DELETE FROM user_notifications WHERE user_id = ? AND id = ?', [userId, id]);
      }

      try { markTableDirty?.('user_notifications'); } catch {}
      const unread = await engine.refreshUnread(userId);
      res.json({ success: true, unread });
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete notifications' });
    }
  });


  app.post('/api/notifications/test', requireAuth, async (req, res) => {
    try {
      const userId = req.user.userId;
      const username = req.user.username || 'Member';
      const category = (req.body || {}).category || 'mention';

      const sampleData = {
        mention: {
          title: '#general mention',
          message: `@${username} Hey! Checking out the new floating voice overlay and notification system!`,
          subType: 'mention',
          sender: { username: 'GigaVolt', avatar: null }
        },
        dm: {
          title: 'Direct Message',
          message: 'Can you hop into vc(beta) for a quick sound check?',
          subType: 'dm',
          sender: { username: 'NightBlade', avatar: null }
        },
        vc_call: {
          title: 'Incoming Voice Call',
          message: 'NightBlade invited you to join vc(beta)',
          subType: 'vc_call',
          sender: { username: 'NightBlade', avatar: null },
          actions: [
            { id: 'join', label: 'Join VC', action: 'join_vc', style: 'primary' },
            { id: 'decline', label: 'Decline', action: 'dismiss', style: 'secondary' }
          ]
        },
        announcement: {
          title: '📢 MoonStomper Update',
          message: 'Version 1.0.0 notification & floating overlay system is now active!',
          subType: 'announcement',
          sender: { username: 'System', avatar: null }
        },
        system: {
          title: 'Test Push Notification',
          message: 'Real-time notification pipeline verified end to end.',
          subType: 'system',
          sender: { username: 'System', avatar: null }
        }
      };

      const template = sampleData[category] || sampleData.mention;
      const notifId = 'notif_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);

      // Honor caller-provided title/message (Flutter test button sends its
      // own copy; ignoring it showed the canned mention template instead).
      const customTitle = typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 200) : null;
      const customMessage = typeof req.body?.message === 'string' && req.body.message.trim() ? req.body.message.trim().slice(0, 1000) : null;

      const notification = {
        id: notifId,
        category,
        subType: template.subType,
        title: customTitle || template.title,
        message: customMessage || template.message,
        sender: template.sender,
        actions: template.actions || [{ id: 'view', label: 'View', action: 'view', style: 'primary' }],
        timestamp: Date.now(),
        priority: category === 'vc_call' ? 'urgent' : 'normal',
        read: false
      };


      await engine.dispatchNotification({
        userId,
        id: notifId,
        category,
        subType: notification.subType,
        title: notification.title,
        message: notification.message,
        data: {
          sender: notification.sender,
          actions: notification.actions
        },
        priority: notification.priority
      });

      res.json({
        success: true,
        notification
      });
    } catch (err) {
      console.error('[Notifications] Failed to generate test notification:', err);
      res.status(500).json({ error: 'Failed to generate test notification' });
    }
  });


  app.post('/api/notifications/send', requireAuth, async (req, res) => {
    try {
      const { targetUserId, category = 'application', title, message, subType = 'system', actions = [], priority = 'normal', deepLink = null } = req.body;
      if (!title || !message) {
        return res.status(400).json({ error: 'Title and message are required' });
      }

      const notifId = 'notif_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);







      const recipientId = targetUserId ? String(targetUserId) : req.user.userId;
      // Only the bot owner may write to other people. Being an admin of some
      // server says nothing about the person who would receive this.
      const isOwner = req.user.role === 'owner';
      if (recipientId !== String(req.user.userId) && !isOwner) {
        return deny(res, 403, 'Cannot send notifications to other users');
      }

      await engine.dispatchNotification({
        userId: recipientId,
        id: notifId,
        category,
        subType,
        title: String(title).slice(0, 200),
        message: String(message).slice(0, 2000),
        data: {
          sender: { id: req.user.userId, username: req.user.username },
          actions: Array.isArray(actions) ? actions.slice(0, 5) : [],
          deepLink
        },
        priority: isOwner ? priority : 'normal'
      });

      res.json({
        success: true,
        notificationId: notifId
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to send notification' });
    }
  });


  app.get('/api/notifications/unread', requireAuth, async (req, res) => {
    try {
      const unread = await engine.getUnread(req.user.userId);
      res.json({
        success: true,
        unread: unread.total,
        notifications: unread.notifications
      });
    } catch (err) {
      console.error('[Notifications] Failed to load unread:', err);
      res.status(500).json({ error: 'Failed to load unread notifications' });
    }
  });





  const openStreams = new Map();
  let openStreamCount = 0;
  app.get('/api/notifications/stream', requireAuth, async (req, res) => {
    const userId = String(req.user.userId);
    // Each open page holds a timer and a listener. The oldest page gives way.
    const mine = openStreams.get(userId) || [];
    const full = openStreamCount >= MAX_STREAMS_TOTAL;
    if (full && mine.length === 0) {
      return res.status(503).json({ error: 'Too many live connections. Alerts still arrive when you reload.' });
    }
    // When the server is full, a new page takes the place of the person's oldest one.
    while (mine.length >= (full ? 1 : MAX_STREAMS_PER_USER)) mine.shift().end();
    openStreamCount++;
    mine.push(res);
    openStreams.set(userId, mine);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    const write = (payload) => {
      if (closed || res.writableEnded) return;
      try { res.write(`data: ${JSON.stringify(payload)}\n\n`); res.flush?.(); } catch {}
    };
    const unsubscribe = engine.subscribe(userId, write);

    const hb = setInterval(() => {
      if (closed || res.writableEnded) return;
      // Signed out on this or another device: a page left open stops here.
      if (isSessionRevoked(req.user)) { try { res.end(); } catch {} cleanup(); return; }
      try { res.write(': ping\n\n'); res.flush?.(); } catch {}
    }, 15000);
    hb.unref?.();

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(hb);
      openStreamCount--;
      const left = (openStreams.get(userId) || []).filter((stream) => stream !== res);
      if (left.length) openStreams.set(userId, left); else openStreams.delete(userId);
      try { unsubscribe(); } catch {}
    };
    req.on('close', cleanup);
    res.on('close', cleanup);

    req.on('error', cleanup);
    res.on('error', cleanup);


    try {
      const unread = await engine.getUnread(userId);
      write({ type: 'state', unread: unread.total });
    } catch {}
    write({ type: 'ready' });
  });


  app.get('/api/notifications/channel-read', requireAuth, async (req, res) => {
    try {
      const guildId = String(req.query.guild || '');
      const channelId = String(req.query.channel || '');
      if (!guildId || !channelId) return res.status(400).json({ error: 'guild + channel required' });
      const lastReadId = await engine.getChannelRead(req.user.userId, guildId, channelId);
      res.json({ success: true, lastReadId });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load channel read state' });
    }
  });

  app.post('/api/notifications/channel-read', requireAuth, async (req, res) => {
    try {
      const { guildId, channelId, lastReadId } = req.body || {};
      if (!guildId || !channelId || lastReadId === undefined || lastReadId === null) {
        return res.status(400).json({ error: 'guildId + channelId + lastReadId required' });
      }
      const result = await engine.markChannelRead(req.user.userId, {
        guildId: String(guildId),
        channelId: String(channelId),
        lastReadId: String(lastReadId)
      });
      try { markTableDirty?.('user_notifications'); } catch {}
      try { markTableDirty?.('beta_channel_reads'); } catch {}
      res.json({ success: true, marked: result.marked, lastReadId: result.lastReadId });
    } catch (err) {
      console.error('[Notifications] Failed to set channel read:', err);
      res.status(500).json({ error: 'Failed to set channel read state' });
    }
  });


  app.get('/api/notifications/mutes', requireAuth, async (req, res) => {
    try {
      const mutes = await engine.listChannelMutes(req.user.userId);
      res.json({ success: true, mutes });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load mutes' });
    }
  });

  app.delete('/api/notifications/mutes', requireAuth, async (req, res) => {
    try {
      const guildId = String(req.body?.guild || req.query.guild || '');
      const channelId = String(req.body?.channel || req.query.channel || '');
      if (!guildId || !channelId) return res.status(400).json({ error: 'guild + channel required' });
      await engine.setChannelMute(req.user.userId, { guildId, channelId, muted: false });
      try { markTableDirty?.('user_channel_mutes'); } catch {}
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to unmute channel' });
    }
  });

  app.post('/api/notifications/mutes', requireAuth, async (req, res) => {
    try {
      const { guildId, channelId, muted = true } = req.body || {};
      if (!guildId || !channelId) return res.status(400).json({ error: 'guildId + channelId required' });
      const result = await engine.setChannelMute(req.user.userId, {
        guildId: String(guildId),
        channelId: String(channelId),
        muted: Boolean(muted)
      });
      try { markTableDirty?.('user_channel_mutes'); } catch {}
      res.json({ success: true, muted: result.muted });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update channel mute' });
    }
  });


  app.get('/api/notifications/levels', requireAuth, async (req, res) => {
    try {
      const guildId = String(req.query.guild || '');
      const levels = await engine.listChannelLevels(req.user.userId, guildId || undefined);
      let effective = null;
      const channelId = String(req.query.channel || '');
      if (guildId && channelId) effective = await engine.getChannelLevel(req.user.userId, guildId, channelId);
      res.json({ success: true, levels, effective });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load notification levels' });
    }
  });

  app.post('/api/notifications/levels', requireAuth, async (req, res) => {
    try {
      const { guildId = '*', channelId = '*', level } = req.body || {};
      if (!level || (level !== 'default' && !['all', 'mentions', 'none'].includes(level))) {
        return res.status(400).json({ error: "level must be 'all' | 'mentions' | 'none' | 'default'" });
      }
      const result = await engine.setChannelLevel(req.user.userId, {
        guildId: String(guildId),
        channelId: String(channelId),
        level
      });
      try { markTableDirty?.('user_channel_levels'); } catch {}
      res.json({ success: true, level: result.level });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update notification level' });
    }
  });

  app.delete('/api/notifications/levels', requireAuth, async (req, res) => {
    try {
      const guildId = String(req.body?.guild || req.query.guild || '*');
      const channelId = String(req.body?.channel || req.query.channel || '*');
      await engine.setChannelLevel(req.user.userId, { guildId, channelId, level: 'default' });
      try { markTableDirty?.('user_channel_levels'); } catch {}
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to clear notification level' });
    }
  });




  app.get('/api/notifications/diag', requireAuth, async (req, res) => {
    try {
      const tokens = await engine.listTokens(req.user.userId);
      res.json({
        fcmConfigured: engine.isFcmConfigured ? engine.isFcmConfigured() : false,
        tokenCount: tokens.length,
        tokens: tokens.map((t) => ({
          platform: t.platform || 'android',
          deviceId: t.deviceId || null,
          updatedAt: t.updatedAt || null,
          tokenPreview: t.tokenPreview || null
        }))
      });
    } catch (err) {
      console.error('[Notifications] Diagnostics failed:', err);
      res.status(500).json({ error: 'Diagnostics unavailable' });
    }
  });

  app.get('/api/notifications/tokens', requireAuth, async (req, res) => {
    try {
      const tokens = await engine.listTokens(req.user.userId);
      res.json({ tokens, count: tokens.length });
    } catch (err) {
      console.error('[Notifications] Failed to list tokens:', err);
      res.status(500).json({ error: 'Failed to list push tokens' });
    }
  });

  app.post('/api/notifications/tokens', requireAuth, async (req, res) => {
    try {
      const { token, platform = 'android', deviceId = null } = req.body || {};
      if (!token || typeof token !== 'string' || token.length < 8) {
        return res.status(400).json({ error: 'token required' });
      }
      const reg = await engine.registerToken({
        userId: req.user.userId,
        token: token.slice(0, 4096),
        platform: String(platform).slice(0, 32),
        deviceId: deviceId ? String(deviceId).slice(0, 128) : null
      });
      if (!reg.ok) return res.status(400).json({ error: reg.error || 'registration failed' });
      try { markTableDirty?.('user_push_tokens'); } catch {}
      res.json({ success: true });
    } catch (err) {
      console.error('[Notifications] Failed to register token:', err);
      res.status(500).json({ error: 'Failed to register push token' });
    }
  });

  app.delete('/api/notifications/tokens', requireAuth, async (req, res) => {
    try {
      const token = req.body?.token || req.query.token;
      const deviceId = req.body?.deviceId || req.query.deviceId;
      if (!token && !deviceId) return res.status(400).json({ error: 'token or deviceId required' });
      await engine.unregisterToken({
        userId: req.user.userId,
        token: token ? String(token) : null,
        deviceId: deviceId ? String(deviceId) : null
      });
      try { markTableDirty?.('user_push_tokens'); } catch {}
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to unregister push token' });
    }
  });
}
