import _discordPkg from 'discord.js';
const { ChannelType, PermissionFlagsBits  } = _discordPkg;
import { getGuildConfig } from '../database/db.js';

async function findGuildChannel(guild, name) {
  let channel = guild.channels.cache.find(
    c => c.name === name && c.type === ChannelType.GuildText
  );
  if (channel) return channel;

  await guild.channels.fetch().catch(() => null);
  channel = guild.channels.cache.find(
    c => c.name === name && c.type === ChannelType.GuildText
  );
  return channel || null;
}

export async function getOrCreateActiveMemberChannel(guild) {
  let channel = await findGuildChannel(guild, 'active-member');

  if (!channel) {
    console.log(`Creating 'active-member' channel in guild: ${guild.name}`);
    try {
      channel = await guild.channels.create({
        name: 'active-member',
        type: ChannelType.GuildText,
        permissionOverwrites: [
          {
            id: guild.id,
            deny: [
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.SendMessagesInThreads,
              PermissionFlagsBits.CreatePublicThreads,
              PermissionFlagsBits.CreatePrivateThreads
            ]
          },
          {
            id: guild.client.user.id,
            allow: [
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ManageMessages,
              PermissionFlagsBits.EmbedLinks,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.ViewChannel
            ]
          }
        ],
        reason: 'MoonStomper active members registry channel'
      });
    } catch (err) {
      console.error(`❌ Failed to create 'active-member' channel:`, err);
    }
  }
  return channel;
}

export async function getOrCreateVacationChannel(guild) {
  const guildConfig = getGuildConfig(guild.id);
  let channel = null;

  if (guildConfig && guildConfig.leave_channel_id) {
    channel = guild.channels.cache.get(guildConfig.leave_channel_id);
    if (!channel) {
      channel = await guild.channels.fetch(guildConfig.leave_channel_id).catch(() => null);
    }
  }

  if (!channel) {
    channel = await findGuildChannel(guild, 'vacation');
  }

  if (!channel) {
    console.log(`Creating 'vacation' channel in guild: ${guild.name}`);
    try {
      channel = await guild.channels.create({
        name: 'vacation',
        type: ChannelType.GuildText,
        permissionOverwrites: [
          {
            id: guild.id,
            deny: [
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.SendMessagesInThreads,
              PermissionFlagsBits.CreatePublicThreads,
              PermissionFlagsBits.CreatePrivateThreads
            ]
          },
          {
            id: guild.client.user.id,
            allow: [
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ManageMessages,
              PermissionFlagsBits.EmbedLinks,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.ViewChannel
            ]
          }
        ],
        reason: 'MoonStomper vacation registry channel'
      });
    } catch (err) {
      console.error(`❌ Failed to create 'vacation' channel:`, err);
    }
  }
  return channel;
}

export async function getOrCreateStatusChannel(guild) {
  let channel = guild.channels.cache.find(
    c => (c.name === '🟢 online' || c.name === '🔴 offline' ||
          c.name.includes('moonstomper:online') || c.name.includes('moonstomper:offline')) &&
         c.type === ChannelType.GuildVoice
  );

  if (!channel) {
    await guild.channels.fetch().catch(() => null);
    channel = guild.channels.cache.find(
      c => (c.name === '🟢 online' || c.name === '🔴 offline' ||
            c.name.includes('moonstomper:online') || c.name.includes('moonstomper:offline')) &&
           c.type === ChannelType.GuildVoice
    );
  }

  if (!channel) {
    console.log(`Creating status channel in guild ${guild.name}`);
    try {
      channel = await guild.channels.create({
        name: '🟢 online',
        type: ChannelType.GuildVoice,
        permissionOverwrites: [
          {
            id: guild.id,
            deny: [PermissionFlagsBits.Connect]
          }
        ],
        reason: 'MoonStomper online/offline status channel'
      });
    } catch (err) {
      console.error(`Failed to create status channel for guild ${guild.name}:`, err);
    }
  }
  return channel;
}

export async function setStatusChannelOnline(guild) {
  try {
    const channel = await getOrCreateStatusChannel(guild);
    if (channel) {
      if (channel.name !== '🟢 online') {
        await channel.setName('🟢 online');
        console.log(`🟢 Status channel in ${guild.name} set to ONLINE`);
      }

      try {
        const { joinVoiceChannel, getVoiceConnection } = await import('@discordjs/voice');
        const existing = getVoiceConnection(guild.id);
        if (existing) existing.destroy();
        joinVoiceChannel({
          channelId: channel.id,
          guildId: guild.id,
          adapterCreator: guild.voiceAdapterCreator,
          selfDeaf: true,
          selfMute: true
        });
        console.log(`🔊 Joined status voice channel in ${guild.name}`);
      } catch (voiceErr) {
        console.warn(`⚠️ Could not join status voice channel in ${guild.name}:`, voiceErr.message);
      }

    }
  } catch (err) {
    console.error(`Failed to set status channel to online in ${guild.name}:`, err);
  }
}

export async function setStatusChannelOffline(guild) {
  try {
    const channel = await getOrCreateStatusChannel(guild);
    if (channel && channel.name !== '🔴 offline') {
      await channel.setName('🔴 offline');
      console.log(`🔴 Status channel in ${guild.name} set to OFFLINE`);
    }
  } catch (err) {
    console.error(`Failed to set status channel to offline in ${guild.name}:`, err);
  }
}

export async function findGameTextChannel(guild) {
  let channel = guild.channels.cache.find(
    c => c.name.toLowerCase() === 'game' && c.type === ChannelType.GuildText
  );

  if (!channel) {
    await guild.channels.fetch().catch(() => null);
    channel = guild.channels.cache.find(
      c => c.name.toLowerCase() === 'game' && c.type === ChannelType.GuildText
    );
  }
  return channel;
}

export async function getOrCreateSetProfileChannel(guild) {
  if (!guild) return null;
  let channel = guild.channels.cache.find(
    c => c.type === ChannelType.GuildText && (
      c.name === '🔹・set-profile' ||
      c.name.toLowerCase() === 'set-profile' ||
      c.name.toLowerCase() === 'set-profile-name' ||
      c.name.toLowerCase() === 'set-loadout' ||
      c.name.toLowerCase() === 'profile' ||
      c.name.toLowerCase() === 'register'
    )
  );

  if (!channel) {
    await guild.channels.fetch().catch(() => null);
    channel = guild.channels.cache.find(
      c => c.type === ChannelType.GuildText && (
        c.name === '🔹・set-profile' ||
        c.name.toLowerCase() === 'set-profile' ||
        c.name.toLowerCase() === 'set-profile-name' ||
        c.name.toLowerCase() === 'set-loadout' ||
        c.name.toLowerCase() === 'profile' ||
        c.name.toLowerCase() === 'register'
      )
    );
  }

  if (!channel) {
    console.log(`Creating '🔹・set-profile' channel in guild: ${guild.name}`);
    try {
      channel = await guild.channels.create({
        name: '🔹・set-profile',
        type: ChannelType.GuildText,
        permissionOverwrites: [
          {
            id: guild.id,
            deny: [
              PermissionFlagsBits.SendMessagesInThreads,
              PermissionFlagsBits.CreatePublicThreads,
              PermissionFlagsBits.CreatePrivateThreads
            ]
          },
          {
            id: guild.client.user.id,
            allow: [
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ManageMessages,
              PermissionFlagsBits.EmbedLinks,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.ViewChannel
            ]
          }
        ],
        reason: 'MoonStomper profile & loadout registry channel'
      });
    } catch (err) {
      console.error(`❌ Failed to create '🔹・set-profile' channel:`, err);
    }
  }
  return channel;
}
