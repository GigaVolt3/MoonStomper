import { isBotOwner } from './constants.js';

// Model output repeats whatever people type at it, so it may ping people but
// never @everyone, @here or a role.
export const MODEL_TEXT_MENTIONS = Object.freeze({ parse: ['users'], repliedUser: true });

/** Server managers, people with the Leader role, and the bot owner. */
export function isLeaderOrManager(interaction) {
  const permissions = interaction.memberPermissions ?? interaction.member?.permissions;
  return isBotOwner(interaction.user?.id)
    || Boolean(permissions?.has?.('ManageGuild') || permissions?.has?.('Administrator'))
    || Boolean(interaction.member?.roles?.cache?.some?.(r => r.name.toLowerCase() === 'leader'));
}

export async function isBotMentioned(message, client) {
  if (!client.user) return false;

  const isMentioned = (message.mentions.users.has(client.user.id) ||
                       message.content.includes(`<@${client.user.id}>`) ||
                       message.content.includes(`<@!${client.user.id}>`)) &&
                       !message.mentions.everyone;

  let isReplyToBot = false;
  if (message.reference && message.reference.messageId) {
    if (message.mentions.repliedUser?.id === client.user.id) {
      isReplyToBot = true;
    } else {
      try {
        const referencedMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
        if (referencedMsg && referencedMsg.author.id === client.user.id) {
          isReplyToBot = true;
        }
      } catch {}
    }
  }
  return isMentioned || isReplyToBot;
}








export function embedEquals(existingEmbed, newEmbed) {
  if (!existingEmbed || !newEmbed) return false;

  const newRaw = newEmbed.data || newEmbed;

  if ((existingEmbed.color ?? 0) !== (newRaw.color ?? 0)) return false;
  if (existingEmbed.title !== newRaw.title) return false;
  if (existingEmbed.description !== newRaw.description) return false;

  const fieldsA = existingEmbed.fields || [];
  const fieldsB = newRaw.fields || [];
  if (fieldsA.length !== fieldsB.length) return false;
  for (let i = 0; i < fieldsA.length; i++) {
    if (fieldsA[i].name !== fieldsB[i].name) return false;
    if (fieldsA[i].value !== fieldsB[i].value) return false;
    if (fieldsA[i].inline !== fieldsB[i].inline) return false;
  }

  if (existingEmbed.author?.name !== newRaw.author?.name) return false;
  if (existingEmbed.footer?.text !== newRaw.footer?.text) return false;

  return true;
}







export async function bulkDeleteMessages(channel, messages) {
  if (messages.length === 0) return;

  const cutoff = Date.now() - 13 * 24 * 60 * 60 * 1000;
  const recent = messages.filter(m => m.createdTimestamp > cutoff);
  const old = messages.filter(m => m.createdTimestamp <= cutoff);

  for (let i = 0; i < recent.length; i += 100) {
    const batch = recent.slice(i, i + 100);
    if (batch.length === 1) {
      await batch[0].delete().catch(() => null);
    } else {
      await channel.bulkDelete(batch).catch(() => null);
    }
  }

  for (const msg of old) {
    await msg.delete().catch(() => null);
  }
}
