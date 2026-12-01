import { MessageFlags } from '../utils/discordConstants.js';
import { getProfile, saveProfile } from '../database/db.js';
import { updateOriginalProfileMessage } from './selects.js';




async function handleVacationExtensionModal(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];
  const isPublic = customId.includes('_public_');


  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: '❌ You are not authorized to respond.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const duration = interaction.fields.getTextInputValue('extend_duration');
  const reason = interaction.fields.getTextInputValue('extend_reason') || "";

  const { extendVacation } = await import('../services/vacationService.js');
  const result = await extendVacation(targetUserId, interaction.user.username, duration);

  if (!result.success) {
    return interaction.editReply({ content: `❌ ${result.error}` });
  }


  await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild).catch(err =>
    console.error("Error updating profile message on vacation extension:", err)
  );

  await interaction.editReply({
    content: `✅ **Vacation Extended!** Your vacation has been extended by **${duration}** (approx. ${result.newEndDate.toLocaleDateString()}).`
  });


  if (!isPublic && reason.trim() !== "") {
    for (const [guildId, guild] of interaction.client.guilds.cache) {
      try {
        const member = await guild.members.fetch(targetUserId).catch(() => null);
        if (member) {
          const leaders = guild.members.cache.filter(m =>
            m.roles.cache.some(r => r.name.toLowerCase() === 'leader')
          );
          const profile = getProfile(targetUserId);
          for (const [leaderId, leader] of leaders) {
            await leader.send({
              embeds: [{
                color: 0xe74c3c,
                title: '🔒 Private Vacation Extension Reason',
                description: `A member has extended their leave with a private reason.`,
                fields: [
                  { name: '👤 Member', value: `<@${targetUserId}> (${interaction.user.tag})`, inline: true },
                  { name: '🎮 In-Game Name', value: `\`${profile?.game_username || 'None'}\``, inline: true },
                  { name: '🏰 Guild', value: `${guild.name}`, inline: true },
                  { name: '📅 Extended Return', value: `${result.newDurationRaw} (approx. ${result.newEndDate.toLocaleDateString()})`, inline: true },
                  { name: '📝 Private Reason', value: reason, inline: false }
                ],
                timestamp: new Date().toISOString()
              }]
            }).catch(err => console.error(`Failed to send private reason to leader ${leader.user.tag}:`, err.message));
          }
        }
      } catch (err) {
        console.error(`Error processing guild ${guildId} leaders for private reason:`, err);
      }
    }
  }
}




async function handleVacationSubmitModal(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');


  const privacy = parts[3];
  const encodedDuration = parts[4];
  const targetUserId = parts[5];

  const isPrivate = privacy === 'private';

  const duration = encodedDuration.replaceAll('-', ' ');


  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: '❌ You are not authorized to respond.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const reason = interaction.fields.getTextInputValue('vacation_reason') || "";

  const { startVacation } = await import('../services/vacationService.js');
  const result = await startVacation(targetUserId, interaction.user.username, duration, reason, isPrivate);

  await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild).catch(err =>
    console.error("Error updating profile message on vacation submit:", err)
  );

  const publicReason = isPrivate ? "🔒 Private" : (reason || "None");
  await interaction.editReply({
    embeds: [{
      color: 0x9b59b6,
      title: '📅 Vacation Registered Successfully',
      description: `Your leave has been registered and you have been added to the vacation channel list.`,
      fields: [
        { name: '👤 Wanderer', value: `<@${targetUserId}>`, inline: true },
        { name: '🎮 In-Game Name', value: `\`${result.profile.game_username || 'None'}\``, inline: true },
        { name: '📅 Expected Return', value: `${duration} (approx. ${result.endDate.toLocaleDateString()})`, inline: true },
        { name: '🔒 Privacy', value: isPrivate ? 'Private (Only Leaders can see reason)' : 'Public', inline: true },
        { name: '📝 Reason', value: publicReason, inline: false }
      ],
      timestamp: new Date().toISOString(),
      footer: { text: 'MoonStomper Vacation Scheduler' }
    }]
  });
}




async function handleBioModal(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];

  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: '❌ You are not allowed to edit this profile.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const bioText = interaction.fields.getTextInputValue('bio_text').trim();

  saveProfile(targetUserId, { bio: bioText }, interaction.user.username);

  await interaction.editReply({
    content: bioText
      ? `✅ **Bio updated!** Your nameplate now shows:\n*"${bioText}"*`
      : `✅ **Bio cleared.** Your bio has been removed from your nameplate.`
  });

  await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild);
}




async function handleGameUsernameModal(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];

  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: '❌ You are not allowed to edit this profile.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const gameUsername = interaction.fields.getTextInputValue('game_username_input').trim();

  const { updateNameplate } = await import('../services/profileService.js');
  const result = await updateNameplate(targetUserId, interaction.user.username, { game_username: gameUsername });

  if (!result.success) {
    return interaction.editReply({ content: `❌ ${result.error}` });
  }

  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = await import('discord.js');
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('btn_setloadout_check')
      .setLabel('👤 Check Profile')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('btn_setloadout_leave')
      .setLabel('📅 File Leave of Absence')
      .setStyle(ButtonStyle.Primary)
  );

  await interaction.editReply({
    content: `✅ **In-Game Name updated!** Your nameplate now shows:\n🎮 **In-Game Name**: \`${gameUsername}\``,
    components: [row]
  });

  await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild);
}

async function handleGameUidModal(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];

  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: '❌ You are not allowed to edit this profile.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const gameUid = interaction.fields.getTextInputValue('game_uid_input').trim();

  const { updateNameplate } = await import('../services/profileService.js');
  const result = await updateNameplate(targetUserId, interaction.user.username, { game_uid: gameUid });

  if (!result.success) {
    return interaction.editReply({ content: `❌ ${result.error}` });
  }

  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = await import('discord.js');
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('btn_setloadout_check')
      .setLabel('👤 Check Profile')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('btn_setloadout_leave')
      .setLabel('📅 File Leave of Absence')
      .setStyle(ButtonStyle.Primary)
  );

  await interaction.editReply({
    content: `✅ **In-Game UID updated!** Your nameplate now shows:\n🪪 **In-Game UID**: \`${gameUid}\``,
    components: [row]
  });

  await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild);
}

export async function handleModal(interaction) {
  const customId = interaction.customId;

  if (customId.startsWith('event_modal_') || customId.startsWith('event_ign_modal_')) {
    const { handleEventModal } = await import('./eventsInteraction.js');
    return handleEventModal(interaction);
  }

  if (customId === 'modal_key_contribute') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const apiKey = interaction.fields.getTextInputValue('api_key_input').trim();

    if (!apiKey.startsWith('gsk_')) {
      return interaction.editReply({ content: '❌ Invalid format. Groq API Keys should start with `gsk_`.' });
    }

    try {
      const { validateAndSaveKey } = await import('../services/keyService.js');
      const result = await validateAndSaveKey(interaction.user.id, interaction.user.username, apiKey);

      if (!result.success) {
        return interaction.editReply({ content: `❌ ${result.error}` });
      }

      return interaction.editReply({
        content: `❤️ **Contribution Added!**\n\nThank you for supporting the community. Your key has been added to the active rotation pool (Key ID: **${result.keyId}**).\n\n⚠️ **Notice:** If you are contributing multiple keys, please ensure each key is from a **different Groq account**. Adding multiple keys from the same Groq account shares the same rate limits and does not help the bot!\n\nYou can disable or delete it at any time by running \`/key\` and selecting **Manage My Keys**.`
      });
    } catch (err) {
      console.error("Error validating contributed key:", err);
      return interaction.editReply({ content: '❌ Failed to validate API key due to a network or server error.' });
    }
  }

  if (customId.startsWith('modal_game_username_')) {
    return handleGameUsernameModal(interaction);
  }

  if (customId.startsWith('modal_game_uid_')) {
    return handleGameUidModal(interaction);
  }

  if (customId.startsWith('modal_vacation_extend_')) {
    return handleVacationExtensionModal(interaction);
  }

  if (customId.startsWith('modal_vacation_submit_')) {
    return handleVacationSubmitModal(interaction);
  }

  if (customId.startsWith('modal_bio_')) {
    return handleBioModal(interaction);
  }

  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];
  const action = parts.slice(1, parts.length - 1).join('_');


  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: '❌ You are not allowed to edit this profile.', flags: MessageFlags.Ephemeral });
  }

  const profile = getProfile(targetUserId);

  if (action === 'tiers') {

    const t1 = cleanTierInput(interaction.fields.getTextInputValue('tier_slot_1'));
    const t2 = cleanTierInput(interaction.fields.getTextInputValue('tier_slot_2'));
    const t3 = cleanTierInput(interaction.fields.getTextInputValue('tier_slot_3'));
    const t4 = cleanTierInput(interaction.fields.getTextInputValue('tier_slot_4'));

    const currentInner = profile.inner_ways;

    saveProfile(targetUserId, {
      inner_ways: {
        slot_1: { ...currentInner.slot_1, tier: t1 },
        slot_2: { ...currentInner.slot_2, tier: t2 },
        slot_3: { ...currentInner.slot_3, tier: t3 },
        slot_4: { ...currentInner.slot_4, tier: t4 }
      }
    }, interaction.user.username);

    await interaction.reply({
      content: '✅ Inner Art Tiers updated! Your profile nameplate has been refreshed.',
      flags: MessageFlags.Ephemeral
    });

    await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild);
  }
}




function cleanTierInput(val) {
  if (!val) return 'T0';
  let clean = val.trim().toUpperCase();
  if (clean.length === 1 && /[0-6]/.test(clean)) {
    return 'T' + clean;
  }
  if (clean.startsWith('T') && /[0-6]/.test(clean[1])) {
    return clean.slice(0, 2);
  }
  if (clean === '7' || clean === 'T7') {
    return 'T6';
  }
  return 'T0';
}
