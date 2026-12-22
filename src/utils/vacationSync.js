let _builders = null;
async function getBuilders() {
  if (!_builders) {
    const pkg = (await import('discord.js')).default;
    _builders = { ActionRowBuilder: pkg.ActionRowBuilder, ButtonBuilder: pkg.ButtonBuilder, ButtonStyle: pkg.ButtonStyle };
  }
  return _builders;
}
import { getGuildConfig, saveGuildConfig, getVacationProfiles, saveProfile, getProfilesForUsers, getRegisteredUserIds } from '../database/db.js';
import { createNameplateEmbed } from './nameplate.js';
import { getOrCreateVacationChannel, getOrCreateSetProfileChannel } from './channelSetup.js';
import { embedEquals, bulkDeleteMessages } from './discordUtils.js';
import { findGuildMember, fetchMembersByIds } from './guildMembers.js';

const REGISTRY_BUTTON_IDS = ['btn_setloadout_leave', 'btn_setloadout_return'];







function isVacationRegistryMessage(message) {
  return message.components.some(row =>
    row.components.some(c => REGISTRY_BUTTON_IDS.includes(c.customId))
  );
}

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
        const { member, left } = await findGuildMember(guild, userId);

        // Discord could not answer. Keep the card and try again next time.
        if (!member && !left) {
          if (savedMsgId) validVacationMsgIds.add(savedMsgId);
          continue;
        }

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

    const isDedicatedVacationChannel = channel.name.toLowerCase() === 'vacation';
    // Only prune bot embeds in the dedicated #vacation channel. A shared
    // channel bound as the leave channel may hold other bot embeds.
    const orphanedBotMsgs = isDedicatedVacationChannel ? allFetchedArr.filter(
      m => m.author.id === guild.client.user.id &&
           !m.system &&
           m.embeds.length > 0 &&
           !validVacationMsgIds.has(m.id) &&
           m.id !== introMsgId &&
           !isVacationRegistryMessage(m)
    ) : [];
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




        const adopted = allFetchedArr.find(m =>
          m.author.id === guild.client.user.id &&
          !m.system &&
          m.embeds.length > 0 &&
          embedEquals(m.embeds[0], embed)
        );
        if (adopted) {
          liveMsgById.set(adopted.id, adopted);
          saveProfile(userId, {
            vacation: {
              channel_message_ids: { [guild.id]: adopted.id }
            }
          }, profile.username || member.user.username);
          continue;
        }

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
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = await getBuilders();
  if (!guild) return;

  try {
    const channel = await getOrCreateVacationChannel(guild);
    if (!channel) return;

    const guildConfig = getGuildConfig(guild.id);
    const savedIntroMsgId = guildConfig?.vacation_intro_message_id || '';

    const embed = {
      title: 'Leave Registry',
      description:
        'Members currently on leave are listed here.\n\n' +
        'To record leave, select **Record leave** below. Choose a duration and, optionally, a reason (public or private).',
      color: 0x9b59b6,
      fields: [
        {
          name: 'Public Leave',
          value: 'Reason is visible to everyone in this channel.',
          inline: true
        },
        {
          name: 'Private Leave',
          value: 'Reason is shared only with server leaders.',
          inline: true
        }
      ],
      footer: { text: 'Buttons open a private reply visible only to you.' }
    };

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('btn_setloadout_leave')
        .setLabel('Record leave')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('btn_setloadout_return')
        .setLabel('Return from Leave')
        .setStyle(ButtonStyle.Success)
    );

    let existingMsg = null;

    if (savedIntroMsgId) {
      existingMsg = await channel.messages.fetch(savedIntroMsgId).catch(() => null);
    }
    if (!existingMsg) {
      const fetched = await channel.messages.fetch({ limit: 50 }).catch(() => null);
      if (fetched) {
        existingMsg = fetched.find(m =>
          m.author.id === guild.client.user.id && isVacationRegistryMessage(m)
        );
      }
    }

    if (existingMsg) {
      if (savedIntroMsgId !== existingMsg.id) {
        saveGuildConfig(guild.id, { vacation_intro_message_id: existingMsg.id });
      }
      const existingTitle = existingMsg.embeds[0]?.title;
      if (existingMsg.content || existingTitle !== embed.title) {
        await existingMsg.edit({ content: null, embeds: [embed], components: [row] }).catch(err =>
          console.error(`❌ [Vacation Intro] Failed to edit intro message:`, err.message)
        );
      }
    } else {
      const newMsg = await channel.send({ embeds: [embed], components: [row] }).catch(err => {
        console.error(`❌ [Vacation Intro] Failed to send intro message:`, err.message);
        return null;
      });

      if (newMsg) {
        saveGuildConfig(guild.id, { vacation_intro_message_id: newMsg.id });
        console.log(`✅ [Vacation Intro] Posted new intro message in #${channel.name} for ${guild.name}.`);
      }
    }
  } catch (err) {
    console.error(`❌ [Vacation Intro] Error in setupVacationIntroMessage for ${guild.name}:`, err);
  }
}

export async function setupSetProfileChannel(guild) {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = await getBuilders();
  const setProfileChannel = await getOrCreateSetProfileChannel(guild);

  if (!setProfileChannel || !setProfileChannel.isTextBased()) return;

  try {
    const allMembers = await fetchMembersByIds(guild, getRegisteredUserIds());
    const members = new Map([...allMembers].filter(([, m]) => !m.user.bot));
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
      title: 'Set up your profile',
      description: 'Use the button below to view your profile and set your loadout, relationships, and leave status.',
      color: 0x2f3136,
      fields: [
        {
          name: 'Check profile',
          value: 'Shows your profile and any loadout warnings.',
          inline: true
        },
        {
          name: 'Active players',
          value: `${activeCount} active member${activeCount === 1 ? '' : 's'}`,
          inline: true
        }
      ],
      footer: {
        text: 'This button opens a private reply visible only to you.'
      }
    };

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('btn_setloadout_check')
        .setLabel('Check profile')
        .setStyle(ButtonStyle.Primary)
    );

    if (existingMsg) {
      const existingEmbed = existingMsg.embeds[0];
      const newFieldVal = `${activeCount} active member${activeCount === 1 ? '' : 's'}`;
      const countField = existingEmbed?.fields?.find(f => f.name === 'Active players');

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
