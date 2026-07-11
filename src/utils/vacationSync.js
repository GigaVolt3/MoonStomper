import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { getGuildConfig, saveGuildConfig, getVacationProfiles, saveProfile, getProfilesForUsers } from '../database/db.js';
import { createNameplateEmbed } from './nameplate.js';
import { getOrCreateVacationChannel, findGameTextChannel } from './channelSetup.js';
import { embedEquals, bulkDeleteMessages } from './rosterSync.js';

export async function syncVacationChannel(guild) {
  if (!guild) return;

  try {
    const channel = await getOrCreateVacationChannel(guild);
    if (!channel) return;

    const dbProfiles = getVacationProfiles();

    const guildConfig = getGuildConfig(guild.id);
    const introMsgId = guildConfig?.vacation_intro_message_id || '';

    const validVacationMsgIds = new Set();
    const vacationEntries = [];

    for (const [userId, p] of Object.entries(dbProfiles)) {
      const onVacation = p.vacation?.on_vacation === true;
      const savedMsgId = p.vacation?.channel_message_ids?.[guild.id] || p.vacation?.channel_message_id || '';

      if (onVacation || savedMsgId) {
        const member = guild.members.cache.get(userId)
          || await guild.members.fetch(userId).catch(() => null);

        if (!member) {
          if (savedMsgId) {
            console.log(`🗑️ Removing vacation card for member ${userId} who is no longer in the guild.`);
            await channel.messages.fetch(savedMsgId).then(msg => msg.delete()).catch(() => null);
            saveProfile(userId, {
              vacation: {
                channel_message_ids: { [guild.id]: '' },
                ...(p.vacation?.channel_message_id === savedMsgId ? { channel_message_id: '' } : {})
              }
            }, p.username);
          }
          continue;
        }

        if (onVacation) {
          if (savedMsgId) validVacationMsgIds.add(savedMsgId);
          vacationEntries.push({ profile: p, member, userId });
        } else if (savedMsgId) {
          console.log(`🗑️ Removing vacation card for returned member ${member.user.tag}`);
          await channel.messages.fetch(savedMsgId).then(msg => msg.delete()).catch(() => null);
          saveProfile(userId, {
            vacation: {
              channel_message_ids: { [guild.id]: '' },
              ...(p.vacation?.channel_message_id === savedMsgId ? { channel_message_id: '' } : {})
            }
          }, p.username || member.user.username);
        }
      }
    }

    const fetchedMessages = await channel.messages.fetch({ limit: 100 }).catch(() => new Map());
    const allFetchedArr = Array.from(fetchedMessages.values());

    const orphanedBotMsgs = allFetchedArr.filter(
      m => m.author.id === guild.client.user.id &&
           !m.system &&
           m.embeds.length > 0 &&
           !validVacationMsgIds.has(m.id) &&
           m.id !== introMsgId
    );
    const isDedicatedVacationChannel = channel.name.toLowerCase() === 'vacation';
    const nonBotMsgs = isDedicatedVacationChannel
      ? allFetchedArr.filter(m => m.author.id !== guild.client.user.id || m.system)
      : [];
    await bulkDeleteMessages(channel, [...orphanedBotMsgs, ...nonBotMsgs]);

    const liveMsgById = new Map(
      allFetchedArr
        .filter(m => m.author.id === guild.client.user.id && !m.system && validVacationMsgIds.has(m.id))
        .map(m => [m.id, m])
    );

    const missingVacationPromises = [];
    for (const { profile } of vacationEntries) {
      const savedMsgId = profile.vacation?.channel_message_ids?.[guild.id] || profile.vacation?.channel_message_id || '';
      if (savedMsgId && !liveMsgById.has(savedMsgId)) {
        missingVacationPromises.push(
          channel.messages.fetch(savedMsgId)
            .then(msg => {
              if (msg) liveMsgById.set(savedMsgId, msg);
            })
            .catch(() => null)
        );
      }
    }
    if (missingVacationPromises.length > 0) {
      console.log(`📡 [Vacation Sync] Pre-fetching ${missingVacationPromises.length} vacation messages in parallel...`);
      await Promise.all(missingVacationPromises);
    }

    for (const { profile, member, userId } of vacationEntries) {
      const embed = createNameplateEmbed(profile, member.user, true, false, true);
      const savedMsgId = profile.vacation?.channel_message_ids?.[guild.id] || profile.vacation?.channel_message_id || '';
      const existingMsg = savedMsgId ? liveMsgById.get(savedMsgId) : null;

      if (existingMsg) {
        const existingEmbed = existingMsg.embeds[0];
        if (existingMsg.content || !embedEquals(existingEmbed, embed)) {
          console.log(`🔄 Updating vacation card for ${member.user.tag}`);
          await existingMsg.edit({ content: null, embeds: [embed] }).catch(err => {
            console.error(`❌ Failed to edit vacation card for ${member.user.tag}:`, err.message);
          });
        }
      } else {
        console.log(`✉️ Sending new vacation card for ${member.user.tag}`);
        const newMsg = await channel.send({ embeds: [embed] }).catch(err => {
          console.error(`❌ Failed to send vacation card for ${member.user.tag}:`, err.message);
          return null;
        });
        if (newMsg) {
          saveProfile(userId, {
            vacation: {
              channel_message_ids: { [guild.id]: newMsg.id }
            }
          }, profile.username || member.user.username);
        }
      }
    }

  } catch (error) {
    console.error(`❌ Error in syncVacationChannel for guild ${guild.name}:`, error);
  }
}

export async function setupVacationIntroMessage(guild) {
  if (!guild) return;

  try {
    const channel = await getOrCreateVacationChannel(guild);
    if (!channel) return;

    const guildConfig = getGuildConfig(guild.id);
    const savedIntroMsgId = guildConfig?.vacation_intro_message_id || '';

    const embed = {
      title: '📅 Leave of Absence Registry',
      description:
        'This channel displays all members who are currently on a **Leave of Absence** or **Vacation**.\n\n' +
        'If you need to file a leave, click the button below. You can choose a duration and optionally provide a reason (public or private).',
      color: 0x9b59b6,
      fields: [
        {
          name: '🔓 Public Leave',
          value: 'Reason is visible to everyone in this channel.',
          inline: true
        },
        {
          name: '🔒 Private Leave',
          value: 'Reason is shared only with server leaders.',
          inline: true
        }
      ],
      footer: { text: '🔒 Clicking the button opens a private response visible only to you.' }
    };

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('btn_setloadout_leave')
        .setLabel('📅 File Leave of Absence')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('btn_setloadout_return')
        .setLabel('☀️ Return from Leave')
        .setStyle(ButtonStyle.Success)
    );

    let shouldRepost = true;
    let existingMsg = null;

    if (savedIntroMsgId) {
      const lastMessages = await channel.messages.fetch({ limit: 1 }).catch(() => null);
      const lastMsg = lastMessages?.first();

      if (lastMsg && lastMsg.id === savedIntroMsgId) {
        existingMsg = lastMsg;
        shouldRepost = false;
      } else {
        const oldMsg = await channel.messages.fetch(savedIntroMsgId).catch(() => null);
        if (oldMsg) {
          await oldMsg.delete().catch(() => null);
        }
      }
    }

    if (shouldRepost) {
      const newMsg = await channel.send({ embeds: [embed], components: [row] }).catch(err => {
        console.error(`❌ [Vacation Intro] Failed to send intro message:`, err.message);
        return null;
      });

      if (newMsg) {
        saveGuildConfig(guild.id, { vacation_intro_message_id: newMsg.id });
        console.log(`✅ [Vacation Intro] Posted new intro message at the bottom of #${channel.name} for ${guild.name}.`);
      }
    } else if (existingMsg) {
      const existingTitle = existingMsg.embeds[0]?.title;
      if (existingMsg.content || existingTitle !== embed.title) {
        await existingMsg.edit({ content: null, embeds: [embed], components: [row] }).catch(err =>
          console.error(`❌ [Vacation Intro] Failed to edit intro message:`, err.message)
        );
        console.log(`ℹ️ [Vacation Intro] Updated existing latest intro message in #${channel.name} for ${guild.name}.`);
      }
    }
  } catch (err) {
    console.error(`❌ [Vacation Intro] Error in setupVacationIntroMessage for ${guild.name}:`, err);
  }
}

export async function setupSetProfileChannel(guild) {
  const setProfileChannel = guild.channels.cache.find(
    c => c.name.toLowerCase() === 'set-profile'
  ) || guild.channels.cache.find(
    c => c.name.toLowerCase().includes('profile') ||
         c.name.toLowerCase().includes('loadout') ||
         c.name.toLowerCase().includes('register')
  );

  if (!setProfileChannel || !setProfileChannel.isTextBased()) return;

  try {
    const allMembers = guild.members.cache;
    const members = allMembers.filter(m => !m.user.bot);
    const memberIds = Array.from(members.keys());
    const dbProfiles = getProfilesForUsers(memberIds);

    let activeCount = 0;
    for (const [memberId, member] of members) {
      const p = dbProfiles[memberId];
      if (p && p.game_username && p.game_username.trim() !== '') {
        const onLeave = p.vacation?.on_vacation === true || p.leave_status?.on_leave === true;
        if (!onLeave) {
          activeCount++;
        }
      }
    }

    const messages = await setProfileChannel.messages.fetch({ limit: 50 }).catch(() => null);
    if (!messages) return;

    const existingMsg = messages.find(msg =>
      msg.author.id === guild.client.user.id &&
      msg.components.some(row =>
        row.components.some(comp => comp.customId === 'btn_setloadout_check')
      )
    );

    const embed = {
      title: '🏯 Wanderer Registry & Loadout System',
      description: 'Welcome to the registry channel! You can view and configure your player card, loadout, relationship slots, and active/leave status using the button below.',
      color: 0x2f3136,
      fields: [
        {
          name: '👤 Check Profile',
          value: 'Shows your current profile nameplate and checks for warnings.',
          inline: true
        },
        {
          name: '📊 Active Players',
          value: `**${activeCount}** Wanderer${activeCount === 1 ? '' : 's'} are currently active!`,
          inline: true
        }
      ],
      footer: {
        text: '🔒 Clicking this button will open a private response visible only to you.'
      }
    };

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('btn_setloadout_check')
        .setLabel('👤 Check Profile')
        .setStyle(ButtonStyle.Primary)
    );

    if (existingMsg) {
      const existingEmbed = existingMsg.embeds[0];
      const newFieldVal = `**${activeCount}** Wanderer${activeCount === 1 ? '' : 's'} are currently active!`;
      const countField = existingEmbed?.fields?.find(f => f.name === '📊 Active Players');

      if (existingMsg.content || !existingEmbed || countField?.value !== newFieldVal) {
        await existingMsg.edit({
          content: null,
          embeds: [embed],
          components: [row]
        }).catch(err => console.error("⚠️ Failed to edit existing set-profile message:", err));
        console.log(`ℹ️ [SetProfile Setup] Updated active counter to ${activeCount} in #${setProfileChannel.name} for guild ${guild.name}.`);
      }
      return;
    }

    await setProfileChannel.send({
      embeds: [embed],
      components: [row]
    });
    console.log(`✅ [SetProfile Setup] Sent initial welcome message with counter ${activeCount} in #${setProfileChannel.name} for guild ${guild.name}.`);
  } catch (err) {
    console.error(`❌ [SetProfile Setup] Failed to setup channel for guild ${guild.name}:`, err);
  }
}

export async function setupGameTextChannel(guild) {
  const gameTextChannel = await findGameTextChannel(guild);
  if (!gameTextChannel || !gameTextChannel.isTextBased()) return;

  try {
    const { getActivePlayerCount } = await import('../game/database/db.js');
    const activeCount = getActivePlayerCount();

    const messages = await gameTextChannel.messages.fetch({ limit: 50 }).catch(() => null);
    if (!messages) return;

    const existingMsg = messages.find(msg =>
      msg.author.id === guild.client.user.id &&
      msg.components.some(row =>
        row.components.some(comp => comp.customId === 'game_lobby_start')
      )
    );

    const forumChannel = guild.channels.cache.find(
      c => c.name.toLowerCase() === 'game' && c.type === 15
    );

    const embed = {
      title: '🎮 Jianghu Wuxia RPG — Cultivation Journey',
      description: 'Welcome to the Jianghu! Step into a world of Wuxia cultivation, martial arts, wilderness exploration, and co-op raids.\n\nClick the button below to start your journey or jump straight to your character thread!',
      color: 0xc0392b,
      fields: [
        {
          name: '🚀 Start / Resume Adventure',
          value: 'Creates or opens your personal game thread inside the game forum.',
          inline: true
        },
        {
          name: '📊 Active Players',
          value: `**${activeCount}** Wanderer${activeCount === 1 ? '' : 's'} are currently cultivating in the Jianghu!`,
          inline: true
        }
      ],
      footer: {
        text: '🔒 Clicking "Start Adventure" will open a private response visible only to you.'
      }
    };

    const buttons = [
      new ButtonBuilder()
        .setCustomId('game_lobby_start')
        .setLabel('🎮 Start Adventure')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setLabel('🌐 Open Dashboard')
        .setStyle(ButtonStyle.Link)
        .setURL((process.env.DASHBOARD_URL || 'https://moonstomper.wisp.uno') + '/#user-game')
    ];

    const row = new ActionRowBuilder().addComponents(buttons);

    if (existingMsg) {
      const existingEmbed = existingMsg.embeds[0];
      const newFieldVal = `**${activeCount}** Wanderer${activeCount === 1 ? '' : 's'} are currently cultivating in the Jianghu!`;
      const countField = existingEmbed?.fields?.find(f => f.name === '📊 Active Players');

      if (existingMsg.content || !existingEmbed || countField?.value !== newFieldVal || existingMsg.components[0]?.components?.length !== buttons.length) {
        await existingMsg.edit({
          content: null,
          embeds: [embed],
          components: [row]
        }).catch(err => console.error("⚠️ Failed to edit existing game text channel message:", err));
        console.log(`ℹ️ [GameText Setup] Updated active counter to ${activeCount} in #${gameTextChannel.name} for guild ${guild.name}.`);
      }
      return;
    }

    await gameTextChannel.send({
      embeds: [embed],
      components: [row]
    });
    console.log(`✅ [GameText Setup] Sent initial welcome message with counter ${activeCount} in #${gameTextChannel.name} for guild ${guild.name}.`);
  } catch (err) {
    console.error(`❌ [GameText Setup] Failed to setup channel for guild ${guild.name}:`, err);
  }
}
