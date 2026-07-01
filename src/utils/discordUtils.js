/**
 * Centralized utility functions for Discord interaction.
 */

/**
 * Checks if the bot is mentioned or if a message is a reply to the bot.
 * Handles mentions, direct mentions by string, and reply detection (with fallback fetch).
 * @param {import('discord.js').Message} message 
 * @param {import('discord.js').Client} client 
 * @returns {Promise<boolean>}
 */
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
      } catch (err) {}
    }
  }
  return isMentioned || isReplyToBot;
}
