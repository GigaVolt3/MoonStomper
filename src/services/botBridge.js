import { getClient } from '../utils/clientInstance.js';
import _discordPkg from 'discord.js';
const { ActivityType, ChannelType  } = _discordPkg;
import { clearDbCaches } from '../database/db.js';
import { syncMemberProfileInAllGuilds } from '../utils/activeMemberSync.js';
import { queueDiscordSync } from './discordSyncQueue.js';

/**
 * Safe Interface for the Dashboard to control the Discord Bot.
 * The dashboard MUST NOT directly touch discordClient anywhere else.
 */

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
    reloadDotenv();
    return true;
  },

  sendAnnouncement: async (messageText, approvedGuildIds) => {
    const client = getClient();
    if (!client) return { success: false, error: 'Discord Client not active' };

    // Announcements are non-critical and must not block the caller. Each guild
    // gets its own queued job (its own lane) so one slow guild cannot delay the
    // others, and coalesce:false guarantees every announcement is delivered.
    for (const guildId of approvedGuildIds) {
      queueDiscordSync(
        `announce:${guildId}`,
        'announcement',
        async () => {
          const guild = await client.guilds.fetch(guildId);
          if (!guild) return;
          const channel = guild.systemChannel || guild.channels.cache.find(c => c.type === ChannelType.GuildText);
          if (!channel) return;
          await channel.send(`📣 **ANNOUNCEMENT:**\n${messageText}`);
        },
        { coalesce: false }
      );
    }
    return { success: true, queued: approvedGuildIds.length };
  },

  /**
   * Mirror a member's profile to Discord across all guilds. Non-critical:
   * enqueues and returns immediately. Coalesced per user so a burst of edits
   * collapses to a single render of the latest saved state.
   */
  syncMemberProfile: (userId) => {
    const client = getClient();
    if (!client) return false;
    queueDiscordSync(
      `profile:${userId}`,
      'profile-mirror',
      async () => {
        await syncMemberProfileInAllGuilds(client, userId);
      },
      { key: `profile-mirror:${userId}` }
    );
    return true;
  }
};
