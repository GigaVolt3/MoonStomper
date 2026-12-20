import { saveProfile, getProfile } from '../database/db.js';
import { botBridge } from './botBridge.js';
import { eventBus, Events } from './eventBus.js';
import { sendPartnerInvite, sendDiscipleInvite } from './inviteService.js';
import { getClient } from '../utils/clientInstance.js';
import { canonicalWwmNameSync } from '../wwm/catalogue.js';

const SNOWFLAKE_REGEX = /^\d{17,20}$/;






export async function updateNameplate(userId, username, updatesPayload) {
  const updates = {};
  const currentProfile = getProfile(userId) || {};

  if (typeof updatesPayload.game_username === 'string') {
    const ign = updatesPayload.game_username.trim();
    if (ign.length === 0) return { success: false, error: 'In-Game Username (IGN) cannot be empty.' };
    if (ign.length > 30) return { success: false, error: 'In-Game Username cannot exceed 30 characters.' };
    updates.game_username = ign;
  }

  if (typeof updatesPayload.game_uid === 'string') {
    const uid = updatesPayload.game_uid.trim();
    if (uid.length === 0) {
      updates.game_uid = '';
    } else if (!/^\d{10}$/.test(uid)) {
      return { success: false, error: 'In-Game UID must be exactly 10 digits.' };
    } else {
      updates.game_uid = uid;
    }
  }

  if (typeof updatesPayload.bio === 'string') {
    updates.bio = updatesPayload.bio.trim().substring(0, 1000);
  }

  if (updatesPayload.avatar_source !== undefined) {
    const raw = String(updatesPayload.avatar_source ?? '').trim().toLowerCase();
    if (raw !== 'auto' && raw !== 'discord' && raw !== 'wwm') {
      return { success: false, error: 'Profile picture source must be auto, discord or wwm.' };
    }
    updates.avatar_source = raw;
  }

  // Names the user picked are kept; only their spelling is matched to the
  // official website name when the catalogue knows it (unknown names are
  // saved as typed).
  if (typeof updatesPayload.sect === 'string') {
    updates.sect = canonicalWwmNameSync('sect', updatesPayload.sect.trim());
  }

  const primaryWeapon = updatesPayload.loadout?.primary ?? updatesPayload.primary_weapon ?? updatesPayload.primaryWeapon;
  const secondaryWeapon = updatesPayload.loadout?.secondary ?? updatesPayload.secondary_weapon ?? updatesPayload.secondaryWeapon;
  if (primaryWeapon !== undefined || secondaryWeapon !== undefined) {
    updates.loadout = {
      primary: canonicalWwmNameSync('martial_art', primaryWeapon || currentProfile.loadout?.primary || 'None') || 'None',
      secondary: canonicalWwmNameSync('martial_art', secondaryWeapon || currentProfile.loadout?.secondary || 'None') || 'None'
    };
  }

  if (updatesPayload.inner_ways) {
    if (Array.isArray(updatesPayload.inner_ways)) {
      updates.inner_ways = {
        slot_1: { name: (typeof updatesPayload.inner_ways[0] === 'object' ? updatesPayload.inner_ways[0]?.name : updatesPayload.inner_ways[0]) || 'None', tier: updatesPayload.inner_ways[0]?.tier || 'T0' },
        slot_2: { name: (typeof updatesPayload.inner_ways[1] === 'object' ? updatesPayload.inner_ways[1]?.name : updatesPayload.inner_ways[1]) || 'None', tier: updatesPayload.inner_ways[1]?.tier || 'T0' },
        slot_3: { name: (typeof updatesPayload.inner_ways[2] === 'object' ? updatesPayload.inner_ways[2]?.name : updatesPayload.inner_ways[2]) || 'None', tier: updatesPayload.inner_ways[2]?.tier || 'T0' },
        slot_4: { name: (typeof updatesPayload.inner_ways[3] === 'object' ? updatesPayload.inner_ways[3]?.name : updatesPayload.inner_ways[3]) || 'None', tier: updatesPayload.inner_ways[3]?.tier || 'T0' }
      };
    } else if (typeof updatesPayload.inner_ways === 'object') {
      updates.inner_ways = {
        slot_1: { name: updatesPayload.inner_ways.slot_1?.name || 'None', tier: updatesPayload.inner_ways.slot_1?.tier || 'T0' },
        slot_2: { name: updatesPayload.inner_ways.slot_2?.name || 'None', tier: updatesPayload.inner_ways.slot_2?.tier || 'T0' },
        slot_3: { name: updatesPayload.inner_ways.slot_3?.name || 'None', tier: updatesPayload.inner_ways.slot_3?.tier || 'T0' },
        slot_4: { name: updatesPayload.inner_ways.slot_4?.name || 'None', tier: updatesPayload.inner_ways.slot_4?.tier || 'T0' }
      };
    }
  }

  if (updates.inner_ways) {
    for (const slot of Object.values(updates.inner_ways)) {
      if (typeof slot.name !== 'string') slot.name = 'None';
      slot.name = canonicalWwmNameSync('inner_way', slot.name) || 'None';
    }
  }

  let inviteErrors = [];

  if (Array.isArray(updatesPayload.partners)) {
    const payloadPartners = updatesPayload.partners.map(p => p.trim()).filter(p => p.length > 0 && SNOWFLAKE_REGEX.test(p));
    const currentPartners = currentProfile.partners || [];


    const newPartners = payloadPartners.filter(p => !currentPartners.includes(p));

    const removedPartners = currentPartners.filter(p => !payloadPartners.includes(p));


    for (const p of newPartners) {
      const res = await sendPartnerInvite(userId, p);
      if (!res.success) {
        inviteErrors.push(res.error);
      }
    }


    for (const p of removedPartners) {
      const partnerProfile = getProfile(p);
      if (partnerProfile && partnerProfile.partners) {
        const partnerUpdatedPartners = partnerProfile.partners.filter(id => id !== userId);
        saveProfile(p, { partners: partnerUpdatedPartners }, partnerProfile.username || '');


        const client = getClient();
        if (client) {
          const partnerUser = await client.users.fetch(p).catch(() => null);
          if (partnerUser) {
            await partnerUser.send(`**MoonStomper update:** **${username}** has removed you as their partner on their profile.`).catch(() => null);
          }
        }
      }
    }



    updates.partners = currentPartners.filter(p => !removedPartners.includes(p));
  }

  if (Array.isArray(updatesPayload.disciples)) {
    const payloadDisciples = updatesPayload.disciples.map(d => d.trim()).filter(d => d.length > 0 && SNOWFLAKE_REGEX.test(d));
    const currentDisciples = currentProfile.disciples || [];


    const newDisciples = payloadDisciples.filter(d => !currentDisciples.includes(d));

    const removedDisciples = currentDisciples.filter(d => !payloadDisciples.includes(d));


    for (const d of newDisciples) {
      const res = await sendDiscipleInvite(userId, d);
      if (!res.success) {
        inviteErrors.push(res.error);
      }
    }



    for (const d of removedDisciples) {
      const client = getClient();
      if (client) {
        const discipleUser = await client.users.fetch(d).catch(() => null);
        if (discipleUser) {
          await discipleUser.send(`**MoonStomper update:** **${username}** has removed you as their disciple on their profile.`).catch(() => null);
        }
      }
    }


    updates.disciples = currentDisciples.filter(d => !removedDisciples.includes(d));
  }


  try {
    saveProfile(userId, updates, username);
  } catch (err) {
    if (err?.code === 'IGN_TAKEN') return { success: false, error: 'That in-game name is already registered by another player. Names must be unique; if it is yours, ask a guild leader for help.' };
    if (err?.code === 'UID_TAKEN') return { success: false, error: 'That in-game UID is already registered by another player.' };
    throw err;
  }


  await botBridge.syncMemberProfile(userId);
  eventBus.emit(Events.PROFILE_UPDATED, { userId });

  if (inviteErrors.length > 0) {
    return { success: true, warning: inviteErrors.join('\n') };
  }

  return { success: true };
}
