import { saveProfile, getProfile } from '../database/db.js';
import { eventBus, Events } from './eventBus.js';
import {
  validatePartnerInvite, deliverPartnerInvite,
  validateDiscipleInvite, deliverDiscipleInvite
} from './inviteService.js';
import { getClient } from '../utils/clientInstance.js';
import { queueDiscordSync } from './discordSyncQueue.js';

const SNOWFLAKE_REGEX = /^\d{17,20}$/;

/**
 * Shared Profile Logic for both Discord Bot and Website Dashboard.
 * Ensures identical validation rules across both platforms.
 *
 * Ordering contract: every validation and every database write happens
 * synchronously before this function returns. Discord side effects (invite
 * DMs, removal notices, roster/role mirroring) are queued and run afterwards,
 * so the caller's response time never depends on Discord.
 */

/** Queues a "you were removed" DM. Failure to deliver must not affect the save. */
function queueRemovalNotice(userId, targetId, username, relation) {
  queueDiscordSync(
    `dm:${targetId}`,
    `${relation}-removed-dm`,
    async () => {
      const client = getClient();
      if (!client) return;
      const targetUser = await client.users.fetch(targetId).catch(() => null);
      if (!targetUser) return;
      await targetUser.send(
        `ℹ️ **MoonStomper Update**: **${username}** has removed you as their ${relation} on their profile nameplate.`
      ).catch(() => null);
    },
    // Every removal is a distinct event — coalescing would swallow notices.
    { coalesce: false, priority: 'low' }
  );
}

export async function updateNameplate(userId, username, updatesPayload) {
  const updates = {};
  const currentProfile = getProfile(userId) || {};

  if (typeof updatesPayload.game_username === 'string') {
    const ign = updatesPayload.game_username.trim();
    if (ign.length === 0) return { success: false, error: 'In-Game Username (IGN) cannot be empty.' };
    if (ign.length > 30) return { success: false, error: 'In-Game Username cannot exceed 30 characters.' };
    updates.game_username = ign;
  }

  if (typeof updatesPayload.bio === 'string') {
    updates.bio = updatesPayload.bio.trim().substring(0, 1000); // 1000 char max limit
  }

  if (updatesPayload.loadout && typeof updatesPayload.loadout === 'object') {
    updates.loadout = {
      primary: updatesPayload.loadout.primary || 'None',
      secondary: updatesPayload.loadout.secondary || 'None'
    };
  }

  if (updatesPayload.inner_ways && typeof updatesPayload.inner_ways === 'object') {
    updates.inner_ways = {
      slot_1: { name: updatesPayload.inner_ways.slot_1?.name || 'None', tier: updatesPayload.inner_ways.slot_1?.tier || 'T0' },
      slot_2: { name: updatesPayload.inner_ways.slot_2?.name || 'None', tier: updatesPayload.inner_ways.slot_2?.tier || 'T0' },
      slot_3: { name: updatesPayload.inner_ways.slot_3?.name || 'None', tier: updatesPayload.inner_ways.slot_3?.tier || 'T0' },
      slot_4: { name: updatesPayload.inner_ways.slot_4?.name || 'None', tier: updatesPayload.inner_ways.slot_4?.tier || 'T0' }
    };
  }

  const inviteErrors = [];
  const pendingInvites = [];

  if (Array.isArray(updatesPayload.partners)) {
    const payloadPartners = updatesPayload.partners.map(p => p.trim()).filter(p => p.length > 0 && SNOWFLAKE_REGEX.test(p));
    const currentPartners = currentProfile.partners || [];

    const newPartners = payloadPartners.filter(p => !currentPartners.includes(p));
    const removedPartners = currentPartners.filter(p => !payloadPartners.includes(p));

    // Validate up front so limit violations are reported in this response,
    // not silently lost in a background job.
    for (const p of newPartners) {
      const res = validatePartnerInvite(userId, p);
      if (res.success) pendingInvites.push({ kind: 'partner', target: p });
      else inviteErrors.push(res.error);
    }

    for (const p of removedPartners) {
      const partnerProfile = getProfile(p);
      if (partnerProfile && partnerProfile.partners) {
        const partnerUpdatedPartners = partnerProfile.partners.filter(id => id !== userId);
        saveProfile(p, { partners: partnerUpdatedPartners }, partnerProfile.username || '');
        queueRemovalNotice(userId, p, username, 'partner');
      }
    }

    // DB update only includes CURRENT partners that weren't removed
    // (New ones are added async when they accept)
    updates.partners = currentPartners.filter(p => !removedPartners.includes(p));
  }

  if (Array.isArray(updatesPayload.disciples)) {
    const payloadDisciples = updatesPayload.disciples.map(d => d.trim()).filter(d => d.length > 0 && SNOWFLAKE_REGEX.test(d));
    const currentDisciples = currentProfile.disciples || [];

    const newDisciples = payloadDisciples.filter(d => !currentDisciples.includes(d));
    const removedDisciples = currentDisciples.filter(d => !payloadDisciples.includes(d));

    for (const d of newDisciples) {
      const res = validateDiscipleInvite(userId, d);
      if (res.success) pendingInvites.push({ kind: 'disciple', target: d });
      else inviteErrors.push(res.error);
    }

    // Disciples removal doesn't require mutual DB cleanup (they aren't mutually
    // saved in DB) but we still notify them.
    for (const d of removedDisciples) {
      queueRemovalNotice(userId, d, username, 'disciple');
    }

    updates.disciples = currentDisciples.filter(d => !removedDisciples.includes(d));
  }

  // Critical write — completes before we return.
  saveProfile(userId, updates, username);

  // Everything below is a Discord mirror of state already committed above.
  for (const invite of pendingInvites) {
    queueDiscordSync(
      `dm:${invite.target}`,
      `${invite.kind}-invite`,
      async () => {
        const res = invite.kind === 'partner'
          ? await deliverPartnerInvite(userId, invite.target)
          : await deliverDiscipleInvite(userId, invite.target);
        if (!res.success) {
          console.warn(`[SYNC] ${invite.kind} invite to ${invite.target} not delivered: ${res.error}`);
        }
      },
      { coalesce: false }
    );
  }

  queueProfileMirror(userId);
  eventBus.emit(Events.PROFILE_UPDATED, { userId });

  if (inviteErrors.length > 0) {
    return { success: true, warning: inviteErrors.join('\n') };
  }

  return { success: true };
}

/**
 * Queue the roster/role/vacation mirror for one user across every guild.
 * Coalesced per user: rapid successive edits collapse into one render of the
 * latest saved state, which is exactly what the mirror should show.
 */
export function queueProfileMirror(userId) {
  queueDiscordSync(
    `profile:${userId}`,
    'profile-mirror',
    async () => {
      const client = getClient();
      if (!client) return;
      const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
      await syncMemberProfileInAllGuilds(client, userId);
    },
    { key: `profile-mirror:${userId}` }
  );
}
