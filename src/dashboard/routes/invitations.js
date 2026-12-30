import {
  listInvitations,
  acceptInviteRecord,
  declineInviteRecord,
  cancelInviteRecord,
  extendInviteRecord,
  sendInvitationDm,
} from '../../services/inviteService.js';

// M3/A11: invitations inbox API. Partner and disciple invites are
// persisted in user_invitations (shared with the Discord DM buttons);
// guild join requests reuse the existing server_join_requests endpoints,
// so this route only reads them for the inbox and never changes their
// contract.
function errorStatus(code) {
  if (code === 'not_found') return 404;
  if (code === 'forbidden') return 403;
  if (code === 'expired' || code === 'limit' || code === 'duplicate') return 409;
  return 400;
}

function placeholders(count) {
  return Array.from({ length: count }, () => '?').join(', ');
}

async function namesForUserIds(userIds, memoryAll) {
  const ids = [...new Set((userIds || []).map(String).filter(Boolean))];
  if (!ids.length) return new Map();
  let rows = [];
  try {
    rows = await memoryAll(
      `SELECT user_id, username, profile_data FROM profiles WHERE user_id IN (${placeholders(ids.length)})`,
      ids
    );
  } catch {
    rows = [];
  }
  const names = new Map();
  for (const row of rows || []) {
    let gameName = '';
    try {
      gameName = JSON.parse(row.profile_data || '{}').game_username || '';
    } catch {}
    names.set(String(row.user_id), gameName || row.username || 'Member');
  }
  return names;
}

export function registerInvitationRoutes(app, deps) {
  const {
    requireAuth,
    memoryGet,
    memoryAll,
    memoryRun,
    markTableDirty,
    getClientInstance,
  } = deps;

  const serviceDeps = {
    memoryGet,
    memoryAll,
    memoryRun,
    markTableDirty,
    ...(deps.getProfile ? { getProfile: deps.getProfile } : {}),
    ...(deps.saveProfile ? { saveProfile: deps.saveProfile } : {}),
  };

  async function dmUser(userId, content) {
    try {
      const client = getClientInstance?.();
      if (!client || client.isDummy) return;
      const user = await client.users.fetch(String(userId)).catch(() => null);
      if (user) await user.send(content).catch(() => null);
    } catch {}
  }

  app.get('/api/invitations', requireAuth, async (req, res) => {
    try {
      const userId = String(req.user?.userId || '');
      const inbox = await listInvitations(userId, serviceDeps);
      // The session keeps the servers of the day it was made. Somebody who is no
      // longer an admin there must not see who asks to join.
      const managed = [];
      for (const gid of new Set((Array.isArray(req.user?.managedGuilds) ? req.user.managedGuilds : []).map(String).filter(Boolean))) {
        if (!deps.verifyGuildAdminLive || (await deps.verifyGuildAdminLive(req.user, gid)) === 'ok') managed.push(gid);
      }

      let approvals = [];
      if (managed.length) {
        approvals = await memoryAll(
          `SELECT jr.id, jr.guild_id, jr.user_id, jr.reason, jr.created_at, ga.guild_name
           FROM server_join_requests jr
           LEFT JOIN guild_approval ga ON ga.guild_id = jr.guild_id
           WHERE jr.status = 'pending' AND jr.guild_id IN (${placeholders(managed.length)})
           ORDER BY jr.created_at ASC LIMIT 50`,
          managed
        ) || [];
      }

      const mine = await memoryAll(
        `SELECT jr.id, jr.guild_id, jr.status, jr.reason, jr.decision_reason, jr.invite_url,
                jr.invite_expires_at, jr.created_at, jr.updated_at, ga.guild_name
         FROM server_join_requests jr
         LEFT JOIN guild_approval ga ON ga.guild_id = jr.guild_id
         WHERE jr.user_id = ? ORDER BY jr.created_at DESC LIMIT 20`,
        [userId]
      ) || [];

      const names = await namesForUserIds(approvals.map((row) => row.user_id), memoryAll);
      res.json({
        success: true,
        incoming: inbox.incoming,
        outgoing: inbox.outgoing,
        joinRequests: {
          approvals: approvals.map((row) => ({
            id: String(row.id),
            guildId: String(row.guild_id),
            guildName: row.guild_name || 'Guild',
            userId: String(row.user_id),
            userName: names.get(String(row.user_id)) || 'Member',
            reason: row.reason || '',
            createdAt: Number(row.created_at) || 0,
          })),
          mine: mine.map((row) => ({
            id: String(row.id),
            guildId: String(row.guild_id),
            guildName: row.guild_name || 'Guild',
            status: row.status,
            reason: row.reason || '',
            decisionReason: row.decision_reason || '',
            inviteUrl: row.invite_url || '',
            inviteExpiresAt: Number(row.invite_expires_at) || 0,
            createdAt: Number(row.created_at) || 0,
            updatedAt: Number(row.updated_at) || 0,
          })),
        },
        counts: {
          incoming: inbox.counts.incoming,
          outgoing: inbox.counts.outgoing,
          joinApprovals: approvals.length,
          total: inbox.counts.incoming + approvals.length,
        },
      });
    } catch (err) {
      console.error('[Invitations] list failed:', err?.message || err);
      res.status(500).json({ error: 'Failed to load invitations.' });
    }
  });

  app.post('/api/invitations/:id/accept', requireAuth, async (req, res) => {
    try {
      const result = await acceptInviteRecord({
        inviteId: req.params.id,
        inviteeId: req.user?.userId,
        deps: serviceDeps,
      });
      if (!result.success) {
        return res.status(errorStatus(result.code)).json({ error: result.error, code: result.code });
      }
      if (!result.already) {
        const label = result.type === 'partner' ? 'partner' : 'disciple';
        if (result.inviterId) {
          await dmUser(result.inviterId, `**Request accepted:** <@${req.user?.userId}> accepted your ${label} invitation.`);
        }
      }
      res.json({ success: true, status: 'accepted', already: Boolean(result.already) });
    } catch (err) {
      console.error('[Invitations] accept failed:', err?.message || err);
      res.status(500).json({ error: 'Failed to accept the invitation.' });
    }
  });

  app.post('/api/invitations/:id/decline', requireAuth, async (req, res) => {
    try {
      const result = await declineInviteRecord({
        inviteId: req.params.id,
        inviteeId: req.user?.userId,
        deps: serviceDeps,
      });
      if (!result.success) {
        return res.status(errorStatus(result.code)).json({ error: result.error, code: result.code });
      }
      if (!result.already && result.inviterId) {
        await dmUser(result.inviterId, `**Request declined:** <@${req.user?.userId}> declined your invitation.`);
      }
      res.json({ success: true, status: 'declined', already: Boolean(result.already) });
    } catch (err) {
      console.error('[Invitations] decline failed:', err?.message || err);
      res.status(500).json({ error: 'Failed to decline the invitation.' });
    }
  });

  app.post('/api/invitations/:id/cancel', requireAuth, async (req, res) => {
    try {
      const result = await cancelInviteRecord({
        inviteId: req.params.id,
        inviterId: req.user?.userId,
        deps: serviceDeps,
      });
      if (!result.success) {
        return res.status(errorStatus(result.code)).json({ error: result.error, code: result.code });
      }
      res.json({ success: true, status: 'cancelled' });
    } catch (err) {
      console.error('[Invitations] cancel failed:', err?.message || err);
      res.status(500).json({ error: 'Failed to cancel the invitation.' });
    }
  });

  app.post('/api/invitations/:id/resend', requireAuth, async (req, res) => {
    try {
      const extended = await extendInviteRecord({
        inviteId: req.params.id,
        inviterId: req.user?.userId,
        deps: serviceDeps,
      });
      if (!extended.success) {
        return res.status(errorStatus(extended.code)).json({ error: extended.error, code: extended.code });
      }
      const row = extended.invitation;
      const dm = await sendInvitationDm({
        type: row.type,
        inviterId: String(row.inviter_id),
        inviteeId: String(row.invitee_id),
      });
      res.json({ success: true, status: 'pending', dmSent: dm.sent, warning: dm.sent ? '' : dm.error });
    } catch (err) {
      console.error('[Invitations] resend failed:', err?.message || err);
      res.status(500).json({ error: 'Failed to resend the invitation.' });
    }
  });
}
