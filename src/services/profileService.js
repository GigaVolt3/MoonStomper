import { saveProfile, getProfile } from '../database/db.js';
import { botBridge } from './botBridge.js';
import { eventBus, Events } from './eventBus.js';
import { sendPartnerInvite, sendDiscipleInvite } from './inviteService.js';
import { getClient } from '../utils/clientInstance.js';

const SNOWFLAKE_REGEX = /^\d{17,20}$/;

/**
 * Shared Profile Logic for both Discord Bot and Website Dashboard.
 * Ensures identical validation rules across both platforms.
 */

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
  
  let inviteErrors = [];

  if (Array.isArray(updatesPayload.partners)) {
    const payloadPartners = updatesPayload.partners.map(p => p.trim()).filter(p => p.length > 0 && SNOWFLAKE_REGEX.test(p));
    const currentPartners = currentProfile.partners || [];
    
    // Find newly added partners
    const newPartners = payloadPartners.filter(p => !currentPartners.includes(p));
    // Find removed partners
    const removedPartners = currentPartners.filter(p => !payloadPartners.includes(p));
    
    // Dispatch invites for new ones
    for (const p of newPartners) {
      const res = await sendPartnerInvite(userId, p);
      if (!res.success) {
        inviteErrors.push(res.error);
      }
    }
    
    // Process removed partners
    for (const p of removedPartners) {
      const partnerProfile = getProfile(p);
      if (partnerProfile && partnerProfile.partners) {
        const partnerUpdatedPartners = partnerProfile.partners.filter(id => id !== userId);
        saveProfile(p, { partners: partnerUpdatedPartners }, partnerProfile.username || '');
        
        // Notify the removed partner
        const client = getClient();
        if (client) {
          const partnerUser = await client.users.fetch(p).catch(() => null);
          if (partnerUser) {
            await partnerUser.send(`ℹ️ **MoonStomper Update**: **${username}** has removed you as their partner on their profile nameplate.`).catch(() => null);
          }
        }
      }
    }
    
    // DB update only includes CURRENT partners that weren't removed 
    // (New ones are added async when they accept)
    updates.partners = currentPartners.filter(p => !removedPartners.includes(p));
  }
  
  if (Array.isArray(updatesPayload.disciples)) {
    const payloadDisciples = updatesPayload.disciples.map(d => d.trim()).filter(d => d.length > 0 && SNOWFLAKE_REGEX.test(d));
    const currentDisciples = currentProfile.disciples || [];
    
    // Find newly added disciples
    const newDisciples = payloadDisciples.filter(d => !currentDisciples.includes(d));
    // Find removed disciples
    const removedDisciples = currentDisciples.filter(d => !payloadDisciples.includes(d));
    
    // Dispatch invites for new ones
    for (const d of newDisciples) {
      const res = await sendDiscipleInvite(userId, d);
      if (!res.success) {
        inviteErrors.push(res.error);
      }
    }
    
    // Disciples removal doesn't require mutual DB cleanup (they aren't mutually saved in DB)
    // but we can notify them.
    for (const d of removedDisciples) {
      const client = getClient();
      if (client) {
        const discipleUser = await client.users.fetch(d).catch(() => null);
        if (discipleUser) {
          await discipleUser.send(`ℹ️ **MoonStomper Update**: **${username}** has removed you as their disciple on their profile nameplate.`).catch(() => null);
        }
      }
    }
    
    // Keep only current disciples that weren't removed
    updates.disciples = currentDisciples.filter(d => !removedDisciples.includes(d));
  }

  // Save to DB
  saveProfile(userId, updates, username);

  // Instantly dispatch to EventBus and Bridge
  await botBridge.syncMemberProfile(userId);
  eventBus.emit(Events.PROFILE_UPDATED, { userId });

  if (inviteErrors.length > 0) {
    return { success: true, warning: inviteErrors.join('\n') };
  }

  return { success: true };
}
