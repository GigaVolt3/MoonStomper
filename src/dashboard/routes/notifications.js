import { deny } from './routeHelpers.js';
/**
 * notifications.js — Centralized Notification, Discovery & Overlay API Routes
 *
 * Handles persistent global notification settings, server-specific notification
 * preferences, server administrative notification policies, server discovery,
 * and server membership join-request workflows.
 */

import crypto from 'crypto';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_SERVER_NOTIFICATION_SETTINGS,
  DEFAULT_SERVER_NOTIFICATION_POLICY,
  DEFAULT_JOINING_POLICY,
  normalizeSettingsInput,
  mergeSettings
} from '../../services/notificationDefaults.js';
import { createNotificationEngine } from '../../services/notificationEngine.js';
import { PermissionFlagsBits } from '../../utils/discordConstants.js';

export {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_SERVER_NOTIFICATION_SETTINGS,
  DEFAULT_SERVER_NOTIFICATION_POLICY,
  DEFAULT_JOINING_POLICY,
  normalizeSettingsInput,
  mergeSettings
};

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


  app.get('/api/guild/:guildId/notifications/preferences', requireAuth, async (req, res) => {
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

  app.post('/api/guild/:guildId/notifications/preferences', requireAuth, handleSaveServerPreferences);
  safePut('/api/guild/:guildId/notifications/preferences', requireAuth, handleSaveServerPreferences);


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
      res.json({ success: true, policy, updatedAt: row?.updated_at || null });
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
      const merged = mergeSettings(mergeSettings(DEFAULT_SERVER_NOTIFICATION_POLICY, current), raw);
      const now = Date.now();
      const policyStr = JSON.stringify(merged);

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
      const rulesText = String(req.body?.rules_text || '');
      const autoChannelId = String(req.body?.auto_invite_channel_id || '');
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
          const existing = guildMap.get(gid) || { id: gid, name: g.name, icon: null };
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

        servers.push({
          id: s.id,
          name: s.name,
          icon: s.icon,
          memberCount: s.memberCount,
          botPresent: s.botPresent,
          joiningPolicy: p?.policy || DEFAULT_JOINING_POLICY,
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

      res.json({ success: true, servers });
    } catch (err) {
      console.error('[Servers] Discover error:', err);
      res.status(500).json({ error: 'Failed to discover servers' });
    }
  });


  app.post('/api/servers/:guildId/join-request', requireAuth, async (req, res) => {
    try {
      const { guildId } = req.params;
      const userId = req.user.userId;
      const reason = String(req.body?.reason || '').trim();


      const polRow = await memoryGet(
        'SELECT policy, auto_invite_channel_id FROM guild_joining_policy WHERE guild_id = ?',
        [guildId]
      );
      const policy = polRow?.policy || DEFAULT_JOINING_POLICY;

      if (policy === 'disable_joining') {
        return deny(res, 403, 'This server is currently not accepting new members.');
      }


      const existing = await memoryGet(
        "SELECT id, status FROM server_join_requests WHERE guild_id = ? AND user_id = ? AND status = 'pending'",
        [guildId, userId]
      );
      if (existing) {
        return res.status(409).json({ error: 'You already have a pending join request for this server.' });
      }

      const botClient = deps.getClientInstance?.() || null;
      const targetGuild = botClient?.guilds?.cache?.get(guildId);
      const guildName = targetGuild?.name || 'Discord Server';
      const now = Date.now();
      const requestId = crypto.randomUUID();

      if (policy === 'allow_automatically') {
        let inviteUrl = null;
        try {
          if (targetGuild) {
            let targetChannel = null;
            if (polRow?.auto_invite_channel_id) {
              targetChannel = targetGuild.channels?.cache?.get(polRow.auto_invite_channel_id);
            }
            if (!targetChannel) {
              targetChannel = targetGuild.channels?.cache?.find(c =>
                c.isTextBased && !c.isVoiceBased?.() &&
                c.permissionsFor(targetGuild.members.me)?.has(PermissionFlagsBits.CreateInstantInvite)
              );
            }
            if (!targetChannel) {
              targetChannel = targetGuild.channels?.cache?.find(c =>
                c.permissionsFor(targetGuild.members.me)?.has(PermissionFlagsBits.CreateInstantInvite)
              );
            }
            if (targetChannel && typeof targetChannel.createInvite === 'function') {
              const inv = await targetChannel.createInvite({
                maxAge: 86400,
                maxUses: 1,
                unique: true,
                reason: `Automatic membership join for ${req.user.username || userId}`
              });
              inviteUrl = inv?.url || null;
            }
          }
        } catch (invErr) {
          console.warn('[Join Request] Auto-invite creation warning:', invErr.message);
        }

        const expiresAt = now + 86400000;
        await memoryRun(
          `INSERT INTO server_join_requests (id, guild_id, user_id, status, reason, decision_by, decision_reason, invite_url, invite_expires_at, created_at, updated_at)
           VALUES (?, ?, ?, 'approved', ?, 'system', 'Automatically approved', ?, ?, ?, ?)`,
          [requestId, guildId, userId, reason, inviteUrl, expiresAt, now, now]
        );
        try { markTableDirty?.('server_join_requests'); } catch {}

        try {
          await engine.dispatchNotification({
            userId,
            category: 'join_request_decisions',
            subType: 'join_request_decision',
            title: `Joined ${guildName}`,
            message: `You have been automatically approved to join ${guildName}! Click below to accept the invitation.`,
            data: { guildId, inviteUrl, status: 'approved' },
            priority: 'normal'
          });
        } catch {}

        return res.json({
          success: true,
          status: 'approved',
          inviteUrl,
          message: 'Your join request was automatically approved!'
        });
      }


      await memoryRun(
        `INSERT INTO server_join_requests (id, guild_id, user_id, status, reason, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
        [requestId, guildId, userId, reason, now, now]
      );
      try { markTableDirty?.('server_join_requests'); } catch {}

      try {
        const requesterName = req.user.username || 'A wanderer';
        const appRow = await memoryGet('SELECT approved_by FROM guild_approval WHERE guild_id = ?', [guildId]);
        if (appRow?.approved_by) {
          await engine.dispatchNotification({
            userId: appRow.approved_by,
            category: 'membership_requests',
            subType: 'membership_requests',
            title: `New Join Request: ${guildName}`,
            message: `${requesterName} requested to join ${guildName}.${reason ? ` Note: "${reason}"` : ''}`,
            data: { guildId, requestId, requesterUserId: userId },
            priority: 'normal'
          });
        }
      } catch {}

      res.json({
        success: true,
        status: 'pending',
        requestId,
        message: 'Your request has been submitted to server administrators for review.'
      });
    } catch (err) {
      console.error('[Servers] Join request submission failed:', err);
      res.status(500).json({ error: 'Failed to submit join request' });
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

      let inviteUrl = null;
      try {
        if (targetGuild) {
          let targetChannel = targetGuild.channels?.cache?.find(c =>
            c.isTextBased && !c.isVoiceBased?.() &&
            c.permissionsFor(targetGuild.members.me)?.has(PermissionFlagsBits.CreateInstantInvite)
          );
          if (!targetChannel) {
            targetChannel = targetGuild.channels?.cache?.find(c =>
              c.permissionsFor(targetGuild.members.me)?.has(PermissionFlagsBits.CreateInstantInvite)
            );
          }
          if (targetChannel && typeof targetChannel.createInvite === 'function') {
            const inv = await targetChannel.createInvite({
              maxAge: 86400,
              maxUses: 1,
              unique: true,
              reason: `Approved membership request for user ${requestRow.user_id}`
            });
            inviteUrl = inv?.url || null;
          }
        }
      } catch (invErr) {
        console.warn('[Join Request] Invite generation warning:', invErr.message);
      }

      const now = Date.now();
      const expiresAt = now + 86400000;
      await memoryRun(
        `UPDATE server_join_requests
         SET status = 'approved', decision_by = ?, decision_reason = ?, invite_url = ?, invite_expires_at = ?, updated_at = ?
         WHERE id = ?`,
        [req.user.userId, req.body?.reason || 'Approved by administrator', inviteUrl, expiresAt, now, requestId]
      );
      try { markTableDirty?.('server_join_requests'); } catch {}

      try {
        await engine.dispatchNotification({
          userId: requestRow.user_id,
          category: 'join_request_decisions',
          subType: 'join_request_decision',
          title: `Membership Approved: ${guildName}`,
          message: `Your request to join ${guildName} has been approved! Use your invitation link to join.`,
          data: { guildId, requestId, inviteUrl, status: 'approved' },
          priority: 'normal'
        });
      } catch {}

      res.json({ success: true, status: 'approved', inviteUrl });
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
      const reason = req.body?.reason || 'Declined by administrator';
      await memoryRun(
        `UPDATE server_join_requests
         SET status = 'rejected', decision_by = ?, decision_reason = ?, updated_at = ?
         WHERE id = ?`,
        [req.user.userId, reason, now, requestId]
      );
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
      await memoryRun(
        "UPDATE server_join_requests SET status = 'cancelled', updated_at = ? WHERE id = ?",
        [now, requestId]
      );
      try { markTableDirty?.('server_join_requests'); } catch {}
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to cancel join request' });
    }
  });


  app.get('/api/notifications/history', requireAuth, async (req, res) => {
    try {
      const userId = req.user.userId;
      const limit = Math.max(1, Math.min(100, parseInt(req.query.limit || '50', 10)));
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


      const unreadRow = await memoryGet(
        'SELECT COUNT(*) as count FROM user_notifications WHERE user_id = ? AND is_read = 0',
        [userId]
      );
      const unreadCount = unreadRow ? Number(unreadRow.count) : 0;

      res.json({
        success: true,
        notifications,
        unreadCount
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
      const { id, all } = req.body || req.query || {};

      if (all || (!id && req.method === 'DELETE')) {
        await memoryRun('DELETE FROM user_notifications WHERE user_id = ?', [userId]);
      } else if (id) {
        await memoryRun('DELETE FROM user_notifications WHERE user_id = ? AND id = ?', [userId, id]);
      }

      try { markTableDirty?.('user_notifications'); } catch {}
      res.json({ success: true });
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
        }
      };

      const template = sampleData[category] || sampleData.mention;
      const notifId = 'notif_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);

      const notification = {
        id: notifId,
        category,
        subType: template.subType,
        title: template.title,
        message: template.message,
        sender: template.sender,
        actions: template.actions || [{ id: 'view', label: 'View', action: 'view', style: 'primary' }],
        timestamp: Date.now(),
        priority: category === 'vc_call' ? 'urgent' : 'normal',
        read: false
      };


      const extraJson = JSON.stringify({
        subType: notification.subType,
        sender: notification.sender,
        actions: notification.actions,
        priority: notification.priority
      });

      await memoryRun(
        `INSERT INTO user_notifications (id, user_id, category, title, message, data_json, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
        [notifId, userId, category, notification.title, notification.message, extraJson, notification.timestamp]
      );
      try { markTableDirty?.('user_notifications'); } catch {}
      await engine.announce(userId, {
        ...notification,
        guildId: null,
        channelId: null,
        isRead: false,
        createdAt: notification.timestamp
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
      if (recipientId !== String(req.user.userId) && req.user.role !== 'owner' && req.user.role !== 'server_admin') {
        return deny(res, 403, 'Cannot send notifications to other users');
      }
      const timestamp = Date.now();

      const extraJson = JSON.stringify({
        subType,
        sender: { id: req.user.userId, username: req.user.username },
        actions,
        priority,
        deepLink
      });

      await memoryRun(
        `INSERT INTO user_notifications (id, user_id, category, title, message, data_json, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
        [notifId, recipientId, category, title, message, extraJson, timestamp]
      );
      try { markTableDirty?.('user_notifications'); } catch {}
      await engine.announce(recipientId, {
        id: notifId,
        category,
        subType,
        title,
        message,
        sender: { id: req.user.userId, username: req.user.username },
        actions,
        priority,
        deepLink,
        guildId: null,
        channelId: null,
        isRead: false,
        createdAt: timestamp,
        timestamp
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





  app.get('/api/notifications/stream', requireAuth, async (req, res) => {
    const userId = String(req.user.userId);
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
      try { res.write(': ping\n\n'); res.flush?.(); } catch {}
    }, 15000);
    hb.unref?.();

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(hb);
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
