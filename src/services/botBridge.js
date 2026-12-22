import { getClient } from '../utils/clientInstance.js';
import { ActivityType, ChannelType } from '../utils/discordConstants.js';
import { clearDbCaches } from '../database/db.js';
import { syncMemberProfileInAllGuilds } from '../utils/activeMemberSync.js';






export const botBridge = {
  updatePresence: (statusType, activityText) => {
    const client = getClient();
    if (!client) return false;

    client.user.setPresence({
      status: statusType || 'online',
      activities: activityText ? [{ name: activityText, type: ActivityType.Custom }] : []
    });
    return true;
  },

  reloadCommands: async () => {
    const client = getClient();
    if (!client) return false;

    const commands = [
      { name: 'profile', path: '../commands/profile.js' },
      { name: 'vacation', path: '../commands/vacation.js' },
      { name: 'admin', path: '../commands/admin.js' },
      { name: 'lookup', path: '../commands/lookup.js' },
      { name: 'stats', path: '../commands/stats.js' },
      { name: 'help', path: '../commands/help.js' },
      { name: 'invite', path: '../commands/invite.js' },
      { name: 'key', path: '../commands/key.js' },
      { name: 'status', path: '../commands/status.js' },
      { name: 'register', path: '../commands/register.js' },
      { name: 'server', path: '../commands/server.js' },
      { name: 'playercard', path: '../commands/playercard.js' }
    ];
    for (const cmd of commands) {
      const mod = await import(`${cmd.path}?update=${Date.now()}`);
      client.commands.set(mod.data.name, mod);
    }
    return true;
  },

  clearCaches: () => {
    clearDbCaches();
    return true;
  },

  reloadConfig: async () => {
    const { config: reloadDotenv } = await import('dotenv');
    const before = { ...process.env };
    const result = reloadDotenv({ override: true });
    if (result?.error) return { success: false, error: result.error.message };
    const changedKeys = Object.keys(result.parsed || {}).filter((k) => before[k] !== process.env[k]);
    return { success: true, changedKeys };
  },

  sendAnnouncement: async (messageText, approvedGuildIds) => {
    const client = getClient();
    if (!client) return { success: false, error: 'Discord Client not active' };

    let successCount = 0;
    for (const guildId of approvedGuildIds) {
      try {
        const guild = await client.guilds.fetch(guildId);
        if (guild) {
          const channel = guild.systemChannel || guild.channels.cache.find(c => c.type === ChannelType.GuildText);
          if (channel) {
            // The owner may ping everyone by typing it in the announcement.
            await channel.send({
              content: `**Announcement:**\n${messageText}`,
              allowedMentions: { parse: ['everyone', 'users', 'roles'], repliedUser: false },
            });
            successCount++;
          }
        }
      } catch (err) {
        console.error(`Failed announcement in ${guildId}:`, err.message);
      }
    }
    return { success: true, count: successCount };
  },

  syncMemberProfile: async (userId) => {
    const client = getClient();
    if (!client) return false;
    await syncMemberProfileInAllGuilds(client, userId).catch(err =>
      console.error(`[Profile Update Sync] Error for ${userId}:`, err.message)
    );
    return true;
  }
};
