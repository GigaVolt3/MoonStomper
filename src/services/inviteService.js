import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { getProfile } from '../database/db.js';
import { getClient } from '../utils/clientInstance.js';

const SNOWFLAKE_REGEX = /^\d{17,20}$/;

function isValidSnowflake(id) {
  return typeof id === 'string' && SNOWFLAKE_REGEX.test(id);
}

/**
 * Validates a Partner invitation without touching the Discord API.
 * Pure DB + rule checks, so callers can reject bad input immediately and
 * only queue the DM once the request is known to be legitimate.
 * @returns { success, error }
 */
export function validatePartnerInvite(inviterId, inviteeId) {
  if (!isValidSnowflake(inviteeId)) {
    return { success: false, error: 'Invalid user ID provided.' };
  }
  if (inviterId === inviteeId) {
    return { success: false, error: 'You cannot invite yourself as a partner!' };
  }

  const client = getClient();
  if (!client) {
    return { success: false, error: 'Discord bot client is not active.' };
  }

  const inviterProfile = getProfile(inviterId);
  const inviteeProfile = getProfile(inviteeId);

  if ((inviterProfile.partners || []).includes(inviteeId)) {
    return { success: false, error: 'This user is already your partner.' };
  }

  // Invitee checks
  const inviteePartners = inviteeProfile.partners || [];
  const inviteeIsVelvet = inviteeProfile.sect === 'Velvet Shade';
  const inviterIsVelvet = inviterProfile.sect === 'Velvet Shade';

  let inviteeEffectiveMax = 1;
  if (inviteeIsVelvet) {
    const hasNonVelvetPartner = inviteePartners.some(pid => {
      const pp = getProfile(pid);
      return pp.sect !== 'Velvet Shade';
    });
    inviteeEffectiveMax = (hasNonVelvetPartner || !inviterIsVelvet) ? 1 : 5;
  }

  if (inviteePartners.length >= inviteeEffectiveMax) {
    const takenBy = inviteePartners.map(id => `<@${id}>`).join(', ');
    return { success: false, error: `Cannot Invite: <@${inviteeId}> is already exclusively partnered with ${takenBy}. They cannot accept another partner request.` };
  }

  // Inviter checks
  const currentInviterPartners = inviterProfile.partners || [];
  let inviterEffectiveMax = 1;
  if (inviterIsVelvet) {
    const hasNonVelvetPartner = currentInviterPartners.some(pid => {
      const pp = getProfile(pid);
      return pp.sect !== 'Velvet Shade';
    });
    inviterEffectiveMax = hasNonVelvetPartner ? 1 : 5;
  }
  if (currentInviterPartners.length >= inviterEffectiveMax) {
    return { success: false, error: `Cannot Invite: You have already reached your maximum partner limit of ${inviterEffectiveMax}. Remove an existing partner first.` };
  }

  return { success: true };
}

/**
 * Sends the Partner invitation DM. Assumes validatePartnerInvite() already passed.
 * @returns { success, error, message }
 */
export async function deliverPartnerInvite(inviterId, inviteeId) {
  const client = getClient();
  if (!client) {
    return { success: false, error: 'Discord bot client is not active.' };
  }

  const inviteeUser = await client.users.fetch(inviteeId).catch(() => null);
  if (!inviteeUser) {
    return { success: false, error: 'Could not find selected user in Discord.' };
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_accept_partner_${inviterId}_${inviteeId}`)
      .setLabel('✅ Accept Request')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`btn_decline_partner_${inviterId}_${inviteeId}`)
      .setLabel('❌ Decline Request')
      .setStyle(ButtonStyle.Danger)
  );

  const dmSent = await inviteeUser.send({
    content: `👋 **MoonStomper Partnership Invite!**\n<@${inviterId}> has invited you to be their **Partner** on their nameplate. Do you agree?`,
    components: [row]
  }).then(() => true).catch(() => false);

  if (dmSent) {
    return { success: true, message: `✉️ Request sent! Direct Message invitation has been sent to <@${inviteeId}>.` };
  } else {
    return { success: false, error: `❌ Send Failed: Could not send DM to <@${inviteeId}>. Please ask them to enable direct messages from server members.` };
  }
}

/**
 * Validate + deliver in one step. Used by Discord interactions, where the user
 * is already waiting on a deferred reply and the DM result is the answer.
 * Website callers should use validate* + queue deliver* instead.
 * @returns { success, error, message }
 */
export async function sendPartnerInvite(inviterId, inviteeId) {
  const check = validatePartnerInvite(inviterId, inviteeId);
  if (!check.success) return check;
  return deliverPartnerInvite(inviterId, inviteeId);
}

/**
 * Validates a Disciple invitation without touching the Discord API.
 * @returns { success, error }
 */
export function validateDiscipleInvite(inviterId, inviteeId) {
  if (!isValidSnowflake(inviteeId)) {
    return { success: false, error: 'Invalid user ID provided.' };
  }
  if (inviterId === inviteeId) {
    return { success: false, error: 'You cannot invite yourself as a disciple!' };
  }

  const client = getClient();
  if (!client) {
    return { success: false, error: 'Discord bot client is not active.' };
  }

  const inviterProfile = getProfile(inviterId);
  const currentDisciples = inviterProfile.disciples || [];

  if (currentDisciples.includes(inviteeId)) {
    return { success: false, error: 'This user is already your disciple.' };
  }

  if (currentDisciples.length >= 5) {
    return { success: false, error: 'Cannot Invite: You have already reached your maximum disciple limit of 5.' };
  }

  return { success: true };
}

/**
 * Sends the Disciple invitation DM. Assumes validateDiscipleInvite() already passed.
 * @returns { success, error, message }
 */
export async function deliverDiscipleInvite(inviterId, inviteeId) {
  const client = getClient();
  if (!client) {
    return { success: false, error: 'Discord bot client is not active.' };
  }

  const inviteeUser = await client.users.fetch(inviteeId).catch(() => null);
  if (!inviteeUser) {
    return { success: false, error: 'Could not find selected user in Discord.' };
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_accept_disciple_${inviterId}_${inviteeId}`)
      .setLabel('✅ Accept Request')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`btn_decline_disciple_${inviterId}_${inviteeId}`)
      .setLabel('❌ Decline Request')
      .setStyle(ButtonStyle.Danger)
  );

  const dmSent = await inviteeUser.send({
    content: `🎓 **MoonStomper Disciple Invite!**\n<@${inviterId}> has invited you to be their **Disciple** on their nameplate. Do you agree?`,
    components: [row]
  }).then(() => true).catch(() => false);

  if (dmSent) {
    return { success: true, message: `✉️ Request sent! Direct Message invitation has been sent to <@${inviteeId}>.` };
  } else {
    return { success: false, error: `❌ Send Failed: Could not send DM to <@${inviteeId}>. Please ask them to enable direct messages from server members.` };
  }
}

/**
 * Validate + deliver in one step. Used by Discord interactions, where the user
 * is already waiting on a deferred reply and the DM result is the answer.
 * Website callers should use validate* + queue deliver* instead.
 * @returns { success, error, message }
 */
export async function sendDiscipleInvite(inviterId, inviteeId) {
  const check = validateDiscipleInvite(inviterId, inviteeId);
  if (!check.success) return check;
  return deliverDiscipleInvite(inviterId, inviteeId);
}
