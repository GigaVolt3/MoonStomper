import _discordPkg from 'discord.js';
const { ActionRowBuilder, StringSelectMenuBuilder, UserSelectMenuBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle , MessageFlags } = _discordPkg;
import { getProfile, saveProfile, getGuildConfig, hasProfile, markDmSent, clearVacationStatus } from '../database/db.js';


import { findInnerWay } from '../utils/innerWays.js';
import { canonicalWwmNameSync, listWwmNamesSync } from '../wwm/catalogue.js';
import { isEmptyName } from '../utils/wwmNames.js';

// Discord select menus hold at most 25 options; keep the user's current pick
// in the list even when the catalogue is longer.
// Discord refuses messages over 2000 characters; the answer gives way to the note.
function withNote(content, note) {
  return String(content || '').slice(0, 2000 - note.length) + note;
}

function wwmMenuNames(type, current, limit) {
  const names = listWwmNamesSync(type);
  const pick = current && !isEmptyName(current) ? canonicalWwmNameSync(type, current) : '';
  const ordered = pick && pick !== 'None' && !names.includes(pick) ? [pick, ...names] : names;
  if (ordered.length <= limit) return ordered;
  const head = ordered.slice(0, limit);
  if (pick && pick !== 'None' && !head.includes(pick)) head[limit - 1] = pick;
  return head;
}
import { parseVacationDuration, VACATION_DURATIONS } from '../utils/vacationScheduler.js';
import { updateOriginalProfileMessage } from './selects.js';
import { acceptInviteForParties, declineInviteForParties } from '../services/inviteService.js';
import { getBotOwnerId } from '../utils/constants.js';
import { splitDiscordMessage } from '../utils/discordChunk.js';
import { MODEL_TEXT_MENTIONS, isLeaderOrManager } from '../utils/discordUtils.js';
import { findRegenerationPair } from '../utils/regeneration.js';
import { eventBus, Events } from '../services/eventBus.js';
import { findGuildMember } from '../utils/guildMembers.js';

// Every return-from-leave button posts the same notice to the leave channel
// of every server the member shares with the bot.
async function postReturnNoticesAcrossGuilds(client, userId) {
  if (!client?.guilds?.cache) return;
  for (const [guildId, guild] of client.guilds.cache) {
    try {
      const guildConfig = getGuildConfig(guildId);
      if (!guildConfig?.leave_channel_id) continue;
      const { member } = await findGuildMember(guild, userId);
      if (!member) continue;
      let channel = guild.channels.cache.get(guildConfig.leave_channel_id);
      if (!channel) channel = await guild.channels.fetch(guildConfig.leave_channel_id).catch(() => null);
      if (channel?.isTextBased()) {
        await channel.send({
          content: `**Returned from leave:** <@${userId}> is active again.`,
          allowedMentions: { parse: ['users'] }
        }).catch(() => null);
      }
    } catch {}
  }
}




async function handleDMVerification(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');
  const type = parts[1];
  const roleType = parts[2];
  const inviterId = parts[3];
  const inviteeId = parts[4];
  const inviteId = parts.length > 5 ? parts.slice(5).join('_') : null;

  if (interaction.user.id !== inviteeId) {
    return interaction.reply({ content: 'You cannot respond to this invitation.', flags: MessageFlags.Ephemeral });
  }

  // M3/A11: DM buttons and the app inbox share the same idempotent service,
  // so an invitation can only be accepted once even if both are used.
  if (type === 'decline') {
    await declineInviteForParties({ type: roleType, inviterId, inviteeId, inviteId });
    await interaction.update({
      content: `You declined the request to be <@${inviterId}>'s ${roleType}.`,
      components: []
    });

    const inviter = await interaction.client.users.fetch(inviterId).catch(() => null);
    if (inviter) {
      await inviter.send(`**Request declined:** <@${inviteeId}> declined your request to be their ${roleType}.`).catch(() => null);
    }
    return;
  }

  if (type === 'accept') {
    const result = await acceptInviteForParties({ type: roleType, inviterId, inviteeId, inviteId });
    if (!result.success) {
      await interaction.update({
        content: result.error || 'Could not accept this invitation.',
        components: []
      });
      return;
    }

    await interaction.update({
      content: result.already
        ? `You are already <@${inviterId}>'s ${roleType}.`
        : `You are now <@${inviterId}>'s ${roleType}. Their profiles have been updated.`,
      components: []
    });

    if (!result.already) {
      const inviter = await interaction.client.users.fetch(inviterId).catch(() => null);
      if (inviter) {
        await inviter.send(`**Request accepted:** <@${inviteeId}> accepted your request to be their ${roleType}.`).catch(() => null);
      }
    }
    await updateOriginalProfileMessage(interaction.client, inviterId, null);
  }
}




async function handleVacationButtons(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];


  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: 'You cannot use these buttons.', flags: MessageFlags.Ephemeral });
  }


  if (customId.startsWith('btn_vacation_back_yes_')) {
    clearVacationStatus(targetUserId, interaction.user.username);

    await interaction.update({
      content: `Welcome back. Your leave has ended and your profile is active again.`,
      components: []
    });

    eventBus.emit(Events.VACATION_ENDED, { userId: targetUserId });
    await postReturnNoticesAcrossGuilds(interaction.client, targetUserId);

    const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
    await syncMemberProfileInAllGuilds(interaction.client, targetUserId).catch(err => console.error("Error syncing return:", err));
    return;
  }


  if (customId.startsWith('btn_vacation_back_no_')) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_vacation_extend_public_${targetUserId}`)
        .setLabel('Extend with public reason')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`btn_vacation_extend_private_${targetUserId}`)
        .setLabel('Extend with private reason')
        .setStyle(ButtonStyle.Secondary)
    );

    await interaction.update({
      content: `**Extend leave:** Choose whether the reason is public (shown in the leave channel) or private (leaders only):`,
      components: [row]
    });
    return;
  }


  if (customId.startsWith('btn_vacation_extend_')) {
    const isPublic = customId.startsWith('btn_vacation_extend_public_');
    const modal = new ModalBuilder()
      .setCustomId(`modal_vacation_extend_${isPublic ? 'public' : 'private'}_${targetUserId}`)
      .setTitle('Extend Leave');

    const durationInput = new TextInputBuilder()
      .setCustomId('extend_duration')
      .setLabel('New duration or return date')
      .setPlaceholder('e.g. June 20th, or 3 days')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);

    const reasonInput = new TextInputBuilder()
      .setCustomId('extend_reason')
      .setLabel('Reason for extension (optional)')
      .setPlaceholder('Optional')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false);

    modal.addComponents(
      new ActionRowBuilder().addComponents(durationInput),
      new ActionRowBuilder().addComponents(reasonInput)
    );

    await interaction.showModal(modal);
    return;
  }


  if (customId.startsWith('btn_vacation_submit_')) {
    const isPublic = customId.startsWith('btn_vacation_submit_public_');
    const encodedDuration = parts[4];
    const privacy = isPublic ? 'public' : 'private';

    const modal = new ModalBuilder()
      .setCustomId(`modal_vacation_submit_${privacy}_${encodedDuration}_${targetUserId}`)
      .setTitle('Leave reason');

    const reasonInput = new TextInputBuilder()
      .setCustomId('vacation_reason')
      .setLabel('Reason for leave (optional)')
      .setPlaceholder('Optional')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false);

    modal.addComponents(
      new ActionRowBuilder().addComponents(reasonInput)
    );

    await interaction.showModal(modal);
    return;
  }
}







async function handleConfirmRemoveButtons(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');


  if (customId.startsWith('btn_cancel_remove_')) {
    if (interaction.user.id !== parts[parts.length - 1]) {
      return interaction.reply({ content: 'You cannot use these buttons.', flags: MessageFlags.Ephemeral });
    }
    return interaction.update({
      content: 'Removal cancelled. No changes were made.',
      components: []
    });
  }


  if (customId.startsWith('btn_confirm_remove_partner_')) {
    const userId = parts[parts.length - 1];
    const partnerId = parts[parts.length - 2];

    if (interaction.user.id !== userId) {
      return interaction.reply({ content: 'You do not have permission to do that.', flags: MessageFlags.Ephemeral });
    }

    const profile = getProfile(userId);
    const updatedPartners = (profile.partners || []).filter(id => id !== partnerId);
    saveProfile(userId, { partners: updatedPartners }, interaction.user.username);


    const partnerProfile = getProfile(partnerId);
    const partnerUpdatedPartners = (partnerProfile.partners || []).filter(id => id !== userId);
    saveProfile(partnerId, { partners: partnerUpdatedPartners }, partnerProfile.username || '');

    await interaction.update({
      content: `Partner removed. <@${partnerId}> was removed from your profile, and you were removed from theirs.`,
      components: []
    });


    const partnerUser = await interaction.client.users.fetch(partnerId).catch(() => null);
    if (partnerUser) {
      await partnerUser.send(`**MoonStomper update:** **${interaction.user.username}** has removed you as their partner on their profile.`).catch(() => null);
    }

    await updateOriginalProfileMessage(interaction.client, userId, interaction.guild);
    return;
  }


  if (customId.startsWith('btn_confirm_remove_disciple_')) {
    const userId = parts[parts.length - 1];
    const discipleId = parts[parts.length - 2];

    if (interaction.user.id !== userId) {
      return interaction.reply({ content: 'You do not have permission to do that.', flags: MessageFlags.Ephemeral });
    }

    const profile = getProfile(userId);
    const updatedDisciples = (profile.disciples || []).filter(id => id !== discipleId);
    saveProfile(userId, { disciples: updatedDisciples }, interaction.user.username);

    await interaction.update({
      content: `Disciple removed. <@${discipleId}> was removed from your profile.`,
      components: []
    });


    const discipleUser = await interaction.client.users.fetch(discipleId).catch(() => null);
    if (discipleUser) {
      await discipleUser.send(`**MoonStomper update:** **${interaction.user.username}** has ended your master-disciple relationship on their profile.`).catch(() => null);
    }

    await updateOriginalProfileMessage(interaction.client, userId, interaction.guild);
    return;
  }
}

async function handleSendAddProfile(interaction) {
  const adminId = interaction.customId.split('_').pop();

  if (interaction.user.id !== adminId || !isLeaderOrManager(interaction)) {
    return interaction.reply({ content: 'You cannot use these buttons.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const adminProfile = getProfile(adminId);
  const selectedIds = adminProfile.temp_addprofile_selections || [];

  if (selectedIds.length === 0) {
    return interaction.editReply({ content: 'No members selected to send requests to.' });
  }

  let successCount = 0;
  let failCount = 0;

  const { createNameplateEmbed } = await import('../utils/nameplate.js');
  const { getProfileComponents } = await import('../commands/profile.js');
  const { getDefaultProfile } = await import('../database/db.js');

  for (const userId of selectedIds) {
    try {
      const user = await interaction.client.users.fetch(userId).catch(() => null);
      if (!user) {
        failCount++;
        continue;
      }

      const embed = createNameplateEmbed(getDefaultProfile(userId), user, false, true);
      const components = getProfileComponents(userId, false, true, false);

      const setLoadoutChannel = interaction.guild.channels.cache.find(
        c => c.name.toLowerCase() === 'set-profile-name' ||
             c.name.toLowerCase() === 'set-profile' ||
             c.name.toLowerCase() === 'set-loadout' ||
             c.name.toLowerCase().includes('profile') ||
             c.name.toLowerCase().includes('loadout') ||
             c.name.toLowerCase().includes('register')
      );
      const channelMention = setLoadoutChannel ? `<#${setLoadoutChannel.id}>` : 'the `#set-profile` channel in the server';

      const dmMsg = await user.send({
        content: `**Set up your profile for ${interaction.guild.name}**\n\n1. Select **Set in-game name** to enter your in-game name.\n2. Select **Update Loadout** to choose your primary and secondary weapons.\n3. Select **Modify Inner Ways** to slot your inner ways.\n4. Select **Manage profile** to choose your sect and add a bio.\n\nYour profile updates as you make changes.\n\nYou can also run \`/profile\` in ${channelMention}.`,
        embeds: [embed],
        components: components
      }).catch(() => null);

      if (dmMsg) {
        saveProfile(userId, {
          last_message_id: dmMsg.id,
          last_channel_id: dmMsg.channelId
        }, user.username);
        successCount++;
      } else {
        failCount++;
      }
    } catch (err) {
      console.error(`Failed to invite user ${userId}:`, err);
      failCount++;
    }
  }


  saveProfile(adminId, { temp_addprofile_selections: [] }, interaction.user.username);


  const { renderAddProfileMessage } = await import('../commands/admin.js');
  const messageData = await renderAddProfileMessage(interaction.guild, adminId);
  await interaction.message.edit(messageData).catch(() => null);

  return interaction.editReply({
    content: `Registration DMs sent to ${successCount} member(s) on this page. ${failCount} failed.`
  });
}





async function handleSendAddProfileManual(interaction) {
  const adminId = interaction.customId.split('_').pop();

  if (interaction.user.id !== adminId || !isLeaderOrManager(interaction)) {
    return interaction.reply({ content: 'You cannot use these buttons.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const adminProfile = getProfile(adminId);
  const selectedIds = adminProfile.temp_addprofilemanual_selections || [];

  if (selectedIds.length === 0) {
    return interaction.editReply({ content: 'No members selected. Please pick members from the search menu first.' });
  }

  let successCount = 0;
  let failCount = 0;
  const failed = [];

  const { createNameplateEmbed } = await import('../utils/nameplate.js');
  const { getProfileComponents } = await import('../commands/profile.js');
  const { getDefaultProfile, hasProfile: checkHasProfile } = await import('../database/db.js');

  const setLoadoutChannel = interaction.guild?.channels.cache.find(
    c => c.name.toLowerCase() === 'set-profile-name' ||
         c.name.toLowerCase() === 'set-profile' ||
         c.name.toLowerCase() === 'set-loadout' ||
         c.name.toLowerCase().includes('profile') ||
         c.name.toLowerCase().includes('loadout') ||
         c.name.toLowerCase().includes('register')
  );
  const channelMention = setLoadoutChannel ? `<#${setLoadoutChannel.id}>` : 'the `#set-profile` channel in the server';

  for (const userId of selectedIds) {
    try {
      const user = await interaction.client.users.fetch(userId).catch(() => null);
      if (!user || user.bot) { failCount++; failed.push(userId); continue; }


      const profileToShow = checkHasProfile(userId)
        ? getProfile(userId)
        : getDefaultProfile(userId);

      const embed = createNameplateEmbed(profileToShow, user, checkHasProfile(userId), !checkHasProfile(userId));
      const components = getProfileComponents(userId, false, !checkHasProfile(userId), checkHasProfile(userId));

      const dmMsg = await user.send({
        content: `**Set up your profile for ${interaction.guild?.name ?? 'the server'}**\n\n1. Select **Set in-game name** to enter your in-game name.\n2. Select **Update Loadout** to choose your primary and secondary weapons.\n3. Select **Modify Inner Ways** to slot your inner ways.\n4. Select **Manage profile** to choose your sect and add a bio.\n\nYour profile updates as you make changes.\n\nYou can also run \`/profile\` in ${channelMention}.`,
        embeds: [embed],
        components: components
      }).catch(() => null);

      if (dmMsg) {
        saveProfile(userId, {
          last_message_id: dmMsg.id,
          last_channel_id: dmMsg.channelId
        }, user.username);
        markDmSent(userId);
        successCount++;
      } else {
        failCount++;
        failed.push(userId);
      }
    } catch (err) {
      console.error(`[addprofilemanual] Failed to DM user ${userId}:`, err);
      failCount++;
      failed.push(userId);
    }
  }


  saveProfile(adminId, { temp_addprofilemanual_selections: [] }, interaction.user.username);

  const failedMentions = failed.length > 0 ? `\n\nCould not send to: ${failed.map(id => `<@${id}>`).join(' ')} (direct messages may be off)` : '';

  return interaction.editReply({
    content: `Registration DMs sent to ${successCount} member(s). ${failCount} failed.${failedMentions}`
  });
}

async function handlePageChange(interaction) {
  const adminId = interaction.customId.split('_').pop();

  if (interaction.user.id !== adminId || !isLeaderOrManager(interaction)) {
    return interaction.reply({ content: 'You cannot use these buttons.', flags: MessageFlags.Ephemeral });
  }

  const isNext = interaction.customId.startsWith('btn_addprofile_next_');
  const adminProfile = getProfile(adminId);
  let currentPage = adminProfile.temp_addprofile_page ?? 0;

  if (isNext) {
    currentPage++;
  } else {
    currentPage--;
  }


  await interaction.deferUpdate();

  saveProfile(adminId, {
    temp_addprofile_page: currentPage,
    temp_addprofile_selections: []
  }, interaction.user.username);

  const { renderAddProfileMessage } = await import('../commands/admin.js');
  const messageData = await renderAddProfileMessage(interaction.guild, adminId);

  await interaction.editReply(messageData);
}

async function handleMembershipReviewButton(interaction) {
  const [prefix, guildId, targetUserId, action] = interaction.customId.split(':');
  if (prefix !== 'membership_review' || !guildId || !targetUserId || !['accept', 'reject'].includes(action)) {
    return interaction.reply({ content: 'This membership request is invalid.', flags: MessageFlags.Ephemeral });
  }
  if (interaction.guildId) {
    return interaction.reply({ content: 'Membership requests can only be reviewed from the owner DM.', flags: MessageFlags.Ephemeral });
  }

  const guild = interaction.client.guilds?.cache?.get(guildId)
    || await interaction.client.guilds?.fetch?.(guildId).catch(() => null);
  if (!guild || String(interaction.user.id) !== String(guild.ownerId)) {
    return interaction.reply({ content: 'Only the server owner can review this request.', flags: MessageFlags.Ephemeral });
  }

  const { getGuildMembership, reviewGuildMembership } = await import('../database/rewardDb.js');
  const existing = getGuildMembership(guildId, targetUserId);
  if (!existing) {
    return interaction.update({ content: 'This membership request no longer exists.', components: [] });
  }
  if (existing.status === 'approved') {
    return interaction.update({ content: 'This player is already an approved guild member.', components: [] });
  }

  const approve = action === 'accept';
  reviewGuildMembership(guildId, targetUserId, { approve }, interaction.user.id, 'admin');

  const base = String(interaction.message?.content || 'Guild membership request')
    .split('\n\n**Decision:**')[0];
  await interaction.update({
    content: `${base}\n\n**Decision:** ${approve ? 'Accepted' : 'Rejected'} by <@${interaction.user.id}>.`,
    components: [],
  });

  // Accepted players get a joined DM. Rejected players get no message.
  if (approve) {
    try {
      const player = await interaction.client.users.fetch(targetUserId).catch(() => null);
      if (player) {
        await player.send(`You joined **${guild.name}** for guild rewards! You can now submit screenshots and reserve rewards.`);
      }
    } catch (err) {
      console.warn(`[Membership] Could not DM accepted player ${targetUserId}:`, err.message);
    }
  }
}

export async function handleButton(interaction) {
  const customId = interaction.customId;

  if (customId.startsWith('membership_review:')) {
    return handleMembershipReviewButton(interaction);
  }

  if (customId.startsWith('code_used:')) {
    const { handleCodeUsedButton } = await import('../services/codeUsageService.js');
    return handleCodeUsedButton(interaction);
  }

  if (customId.startsWith('event_')) {
    const { handleEventButton } = await import('./eventsInteraction.js');
    return handleEventButton(interaction);
  }

  if (customId.startsWith('ga_') || customId.startsWith('reward_')) {
    const { handleRewardInteraction } = await import('./rewardInteraction.js');
    if (await handleRewardInteraction(interaction)) return;
  }


  if (customId.startsWith('btn_owner_approve_') || customId.startsWith('btn_owner_deny_')) {
    const isApprove = customId.startsWith('btn_owner_approve_');
    const parts = customId.split('_');
    const guildId = parts[3];
    const channelId = parts[4];

    const OWNER_ID = getBotOwnerId();
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: 'You do not have permission to do that.', flags: MessageFlags.Ephemeral });
    }

    const { getGuildApproval, saveGuildApproval } = await import('../database/db.js');
    const approval = getGuildApproval(guildId);

    if (isApprove) {
      saveGuildApproval(guildId, approval.guild_name, 'approved', OWNER_ID, approval.modules);
      await interaction.update({
        content: `**Approved:** server **${approval.guild_name}**.`,
        components: []
      });


      try {
        const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
        if (channel && channel.isTextBased()) {
          await channel.send('**This server has been approved by the bot owner.** All commands are now available.');
        }
      } catch {}
    } else {
      saveGuildApproval(guildId, approval.guild_name, 'blocked', OWNER_ID, approval.modules);
      await interaction.update({
        content: `**Not approved:** server **${approval.guild_name}** is blocked.`,
        components: []
      });


      try {
        const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
        if (channel && channel.isTextBased()) {
          await channel.send('**This server has not been approved.**');
        }
      } catch {}
    }
    return;
  }

  if (customId === 'btn_cluster_refresh' || customId === 'btn_view_cluster_status') {
    const OWNER_ID = getBotOwnerId();
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: 'You do not have permission to do that.', flags: MessageFlags.Ephemeral });
    }
    await interaction.deferUpdate();
    const { renderClusterTelemetryPayload } = await import('../utils/clusterStatusTelemetry.js');
    const payload = await renderClusterTelemetryPayload();
    return interaction.editReply(payload);
  }

  if (customId === 'btn_view_server_whitelist') {
    const OWNER_ID = getBotOwnerId();
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: 'You do not have permission to do that.', flags: MessageFlags.Ephemeral });
    }
    await interaction.deferUpdate();
    const { renderMainPanel } = await import('../commands/server.js');
    const payload = await renderMainPanel(interaction.client);
    return interaction.editReply(payload);
  }

  if (customId.startsWith('btn_manage_status_')) {
    const OWNER_ID = getBotOwnerId();
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: 'You do not have permission to do that.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferUpdate();

    const parts = customId.split('_');
    const guildId = parts[3];
    const newStatus = parts[4];

    const { getGuildApproval, saveGuildApproval } = await import('../database/db.js');
    const approval = getGuildApproval(guildId);
    saveGuildApproval(guildId, approval.guild_name, newStatus, OWNER_ID, approval.modules);


    if (newStatus === 'approved') {
      try {
        const guild = interaction.client.guilds.cache.get(guildId);
        if (guild) {
          const channel = guild.systemChannel || guild.channels.cache.find(c => c.isTextBased());
          if (channel) {
            await channel.send('**This server has been approved by the bot owner.** All commands are now available.');
          }
        }
      } catch {}
    }


    const { renderManagePanel } = await import('../commands/server.js');
    const payload = await renderManagePanel(interaction.client, guildId);
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply(payload);
    } else {
      return interaction.update(payload);
    }
  }

  if (customId.startsWith('btn_manage_toggle_')) {
    const OWNER_ID = getBotOwnerId();
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: 'You do not have permission to do that.', flags: MessageFlags.Ephemeral });
    }

    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferUpdate();
    }

    const parts = customId.split('_');
    const guildId = parts[3];
    const moduleName = parts[4];

    const { getGuildApproval, saveGuildApproval } = await import('../database/db.js');
    const approval = getGuildApproval(guildId);

    const modules = { ...approval.modules };
    modules[moduleName] = !modules[moduleName];

    saveGuildApproval(guildId, approval.guild_name, approval.status, OWNER_ID, modules);


    const { renderManagePanel } = await import('../commands/server.js');
    const payload = await renderManagePanel(interaction.client, guildId);
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply(payload);
    } else {
      return interaction.update(payload);
    }
  }

  if (customId === 'btn_manage_back') {
    const OWNER_ID = getBotOwnerId();
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: 'You do not have permission to do that.', flags: MessageFlags.Ephemeral });
    }

    const { renderMainPanel } = await import('../commands/server.js');
    const payload = await renderMainPanel(interaction.client);
    return interaction.update(payload);
  }

  if (customId === 'btn_key_contribute') {
    const modal = new ModalBuilder()
      .setCustomId('modal_key_contribute')
      .setTitle('Add Groq API Key');

    const keyInput = new TextInputBuilder()
      .setCustomId('api_key_input')
      .setLabel('Groq API Key')
      .setPlaceholder('gsk_...')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(keyInput));
    return interaction.showModal(modal);
  }

  if (customId === 'btn_key_help') {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('btn_key_enable_models_help')
        .setLabel('How to enable all models')
        .setStyle(ButtonStyle.Primary)
    );

    return interaction.reply({
      content: `**How to get a free Groq API Key:**\n\n` +
        `1. Visit the **Groq Console** at https://console.groq.com/\n` +
        `2. Log in or sign up for a developer account. *(Note: This is completely free! No credit card or billing details are required — a simple email or Google login is enough).* \n` +
        `3. Navigate to **API Keys** in the sidebar.\n` +
        `4. Click **Create API Key**, name it, and copy it.\n` +
        `5. Use \`/key\` and click **Add API key** to add it here.\n\n` +
        `*Enable all models in your Groq settings so the bot can use them. Select the button below for steps.*`,
      components: [row],
      flags: MessageFlags.Ephemeral
    });
  }

  if (customId === 'btn_key_enable_models_help') {
    return interaction.reply({
      content: `**How to enable all models in the Groq Console:**\n\n` +
        `By default, Groq might restrict which models your API key is allowed to use. Follow these steps to enable all of them:\n\n` +
        `1. Click the **Settings (gear)** icon in the top-right corner of the Groq Console.\n` +
        `2. Look at the sidebar. There are two different **Limits** sections:\n` +
        `   - Under *ORGANIZATION*, there is a *Limits* tab.\n` +
        `   - Under *PROJECT*, there is a *Limits* tab.\n` +
        `3. Click on the **Limits** tab under the **PROJECT** section (this is crucial).\n` +
        `4. Under the **Allowed Models** section, click the **Edit** button.\n` +
        `5. Check/enable **all available models**, or specifically ensure the following models used by MoonStomper are enabled:\n` +
        `   • \`openai/gpt-oss-20b\` (Chat Primary)\n` +
        `   • \`qwen/qwen3.6-27b\` (Chat Fallback & Vision)\n` +
        `   • \`openai/gpt-oss-120b\` (Balanced/Max Intel Mode)\n` +
        `   • \`groq/compound\` & \`groq/compound-mini\` (Fallbacks)\n` +
        `   • \`allam-2-7b\` (Memory & Fallback)\n` +
        `   • \`whisper-large-v3-turbo\` & \`whisper-large-v3\` (Audio/Voice Notes)\n\n` +
        `6. Click **Save** to apply the changes.`,
      flags: MessageFlags.Ephemeral
    });
  }

  if (customId === 'btn_key_manage') {
    const { getContributorKeys, getGardenRank } = await import('../database/memoryDb.js');
    const keys = getContributorKeys(interaction.user.id);

    if (keys.length === 0) {
      return interaction.reply({
        content: 'You have not added any API keys yet.',
        flags: MessageFlags.Ephemeral
      });
    }

    const totalRequests = keys.reduce((acc, k) => acc + k.requests_helped, 0);
    const totalTokens = keys.reduce((acc, k) => acc + (k.tokens_contributed || 0), 0);
    const rank = getGardenRank(totalTokens, totalRequests);

    const embed = {
      title: 'Your API keys',
      description: `**Garden rank:** ${rank}\n` +
        `**Tokens contributed:** ${totalTokens.toLocaleString()}\n` +
        `**Requests helped:** ${totalRequests}`,
      color: 0x5865F2,
      fields: keys.map((k, i) => ({
        name: `Key ${i+1}`,
        value: `**Status:** ${k.status === 'ACTIVE' ? 'Active' : 'Disabled'}\n` +
          `**Helped:** ${k.requests_helped} requests\n` +
          `**Key:** \`...${k.api_key.slice(-6)}\` (${k.provider})`
      }))
    };

    const rows = [];
    const keyChunk = keys.slice(0, 5);

    const deleteRow = new ActionRowBuilder();
    const toggleRow = new ActionRowBuilder();

    for (const [i, k] of keyChunk.entries()) {
      deleteRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_key_delete_${k.key_id}`)
          .setLabel(`Delete key ${i + 1}`)
          .setStyle(ButtonStyle.Danger)
      );
      toggleRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_key_toggle_${k.key_id}`)
          .setLabel(k.status === 'ACTIVE' ? `Disable key ${i + 1}` : `Enable key ${i + 1}`)
          .setStyle(k.status === 'ACTIVE' ? ButtonStyle.Secondary : ButtonStyle.Success)
      );
    }

    rows.push(deleteRow);
    rows.push(toggleRow);

    return interaction.reply({
      embeds: [embed],
      components: rows,
      flags: MessageFlags.Ephemeral
    });
  }

  if (customId.startsWith('btn_key_delete_')) {
    const keyId = customId.split('_').pop();
    const { deleteKey } = await import('../database/memoryDb.js');

    const success = deleteKey(keyId, interaction.user.id);
    if (success) {
      return interaction.update({
        content: `Key deleted.`,
        embeds: [],
        components: []
      });
    } else {
      return interaction.reply({ content: 'Could not delete this key. It may not be yours.', flags: MessageFlags.Ephemeral });
    }
  }

  if (customId.startsWith('btn_key_toggle_')) {
    const keyId = customId.split('_').pop();
    const { getContributorKeys, updateKeyStatus } = await import('../database/memoryDb.js');
    const keys = getContributorKeys(interaction.user.id);
    const targetKey = keys.find(k => k.key_id === keyId);

    if (!targetKey) {
      return interaction.reply({ content: 'Key not found. It may have been deleted.', flags: MessageFlags.Ephemeral });
    }

    const newStatus = targetKey.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    updateKeyStatus(keyId, interaction.user.id, newStatus);

    return interaction.update({
      content: newStatus === 'ACTIVE' ? 'Key enabled.' : 'Key disabled.',
      embeds: [],
      components: []
    });
  }

  if (customId.startsWith('btn_regenerate_')) {
    const parts = customId.split('_');
    const originalMsgId = parts[2];
    const originalUserId = parts[3];

    const OWNER_ID = getBotOwnerId();
    if (interaction.user.id !== originalUserId && interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: 'Only the user who asked this question (or the bot owner) can regenerate the response.', flags: MessageFlags.Ephemeral });
    }



    try {
      await interaction.update({
        content: withNote(interaction.message.content, "\n\n*(Regenerating...)*"),
        components: []
      });
    } catch (updateErr) {
      return interaction.reply({ content: 'Could not start regeneration on this message (it is too long to edit).', flags: MessageFlags.Ephemeral }).catch(() => null);
    }

    try {
      const { getRecentHistory, addHistoryMessage, updateModelScore, db } = await import('../database/memoryDb.js');
      const { runChatWorker } = await import('../utils/groqChat.js');

      const fullHistory = getRecentHistory(interaction.channelId, 30);

      const { assistantIdx, userIdx } = findRegenerationPair(fullHistory, interaction.message.content, originalUserId);

      if (userIdx === -1) {
        return interaction.editReply({
          content: withNote(interaction.message.content, "\n\n*Could not regenerate: conversation history not found.*"),
          components: [interaction.message.components[0] || null].filter(Boolean)
        });
      }

      const userMsg = fullHistory[userIdx];
      const historyToPass = fullHistory.slice(0, userIdx);
      const lastModelUsed = fullHistory[assistantIdx].model_used;


      if (lastModelUsed) {
        updateModelScore(lastModelUsed, 'general', -0.10);
        console.log(`👎 [A/B Feedback] User clicked regenerate. Penalized "${lastModelUsed}" (-0.10).`);
      }


      const botResponse = await runChatWorker(
        originalUserId,
        userMsg.username || interaction.user.username,
        interaction.channelId,
        userMsg.content,
        historyToPass,
        interaction.guild?.name || 'Member Guild',
        false,
        null,
        'text',
        true,
        false,
        interaction.guildId || 'DM',
        null,
        true
      );

      const replyText = botResponse.text;
      if (!replyText || replyText.trim() === '[IGNORE]') {
        return interaction.editReply({
          content: withNote(interaction.message.content, "\n\n*Could not regenerate: the model returned no response.*"),
          components: [interaction.message.components[0] || null].filter(Boolean)
        });
      }




      const targetRowId = fullHistory[assistantIdx]?.id;
      if (targetRowId != null) {
        db.prepare('DELETE FROM chat_history WHERE id = ?').run(targetRowId);
      } else {
        const deleteStmt = db.prepare(`
          DELETE FROM chat_history
          WHERE id = (
            SELECT MAX(id)
            FROM chat_history
            WHERE channel_id = ? AND role = 'assistant'
          )
        `);
        deleteStmt.run(interaction.channelId);
      }


      addHistoryMessage(interaction.channelId, interaction.client.user.id, interaction.client.user.username, 'assistant', replyText, botResponse.modelUsed, botResponse.category);




      const replyChunks = splitDiscordMessage(replyText);
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_regenerate_${originalMsgId}_${originalUserId}`)
          .setLabel('Regenerate')
          .setStyle(ButtonStyle.Secondary)
      );

      await interaction.editReply({
        content: replyChunks[0],
        components: [row],
        allowedMentions: MODEL_TEXT_MENTIONS
      });
      for (let i = 1; i < replyChunks.length; i++) {
        await interaction.followUp({ content: replyChunks[i], allowedMentions: MODEL_TEXT_MENTIONS }).catch(() => null);
      }

    } catch (err) {
      console.error("❌ [Regeneration Error] Failed to regenerate response:", err);

      const originalComponents = interaction.message.components[0] ? [interaction.message.components[0]] : [];
      await interaction.editReply({
        content: withNote(interaction.message.content, `\n\n*Could not regenerate. Try again.*`),
        components: originalComponents
      });
    }
    return;
  }

  if (customId.startsWith('btn_edit_game_username_')) {
    const userId = customId.split('_').pop();
    if (interaction.user.id !== userId) {
      return interaction.reply({ content: 'You cannot edit this profile.', flags: MessageFlags.Ephemeral });
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_game_username_custom_${userId}`)
        .setLabel('Enter Custom Name')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`btn_game_username_discord_${userId}`)
        .setLabel('Use Discord Display Name')
        .setStyle(ButtonStyle.Success)
    );

    return interaction.reply({
      content: `**In-game name**\nChoose how to set it:`,
      components: [row],
      flags: MessageFlags.Ephemeral
    });
  }

  if (customId.startsWith('btn_edit_game_uid_')) {
    const userId = customId.split('_').pop();
    if (interaction.user.id !== userId) {
      return interaction.reply({ content: 'You cannot edit this profile.', flags: MessageFlags.Ephemeral });
    }

    const modal = new ModalBuilder()
      .setCustomId(`modal_game_uid_${userId}`)
      .setTitle('Enter in-game ID');

    const currentUid = (getProfile(userId) || {}).game_uid || '';
    const uidInput = new TextInputBuilder()
      .setCustomId('game_uid_input')
      .setLabel('In-game ID (10 digits)')
      .setPlaceholder('e.g. 1234567890')
      .setStyle(TextInputStyle.Short)
      .setMinLength(10)
      .setMaxLength(10)
      .setRequired(true);
    if (/^\d{10}$/.test(currentUid)) uidInput.setValue(currentUid);

    modal.addComponents(new ActionRowBuilder().addComponents(uidInput));
    return interaction.showModal(modal);
  }

  if (customId.startsWith('btn_game_username_custom_')) {
    const userId = customId.split('_').pop();
    if (interaction.user.id !== userId) {
      return interaction.reply({ content: 'You cannot use these buttons.', flags: MessageFlags.Ephemeral });
    }

    const modal = new ModalBuilder()
      .setCustomId(`modal_game_username_${userId}`)
      .setTitle('Enter In-Game Username');

    const usernameInput = new TextInputBuilder()
      .setCustomId('game_username_input')
      .setLabel('In-Game Username')
      .setPlaceholder('Enter your character name')
      .setStyle(TextInputStyle.Short)
      .setMaxLength(30)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(usernameInput));
    return interaction.showModal(modal);
  }

  if (customId.startsWith('btn_game_username_discord_')) {
    const userId = customId.split('_').pop();
    if (interaction.user.id !== userId) {
      return interaction.reply({ content: 'You cannot use these buttons.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    let displayName = interaction.user.username;
    if (interaction.guild && interaction.member) {
      displayName = interaction.member.displayName;
    } else {
      for (const [guildId, guild] of interaction.client.guilds.cache) {
        const mem = guild.members.cache.get(userId);
        if (mem) {
          displayName = mem.displayName;
          break;
        }
      }
    }

    const { updateNameplate } = await import('../services/profileService.js');
    const result = await updateNameplate(userId, interaction.user.username, { game_username: displayName });

    if (!result.success) {
      return interaction.editReply({ content: `${result.error}` });
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('btn_setloadout_check')
        .setLabel('Check profile')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('btn_setloadout_leave')
        .setLabel('Record leave')
        .setStyle(ButtonStyle.Primary)
    );

    await interaction.editReply({
      content: `In-game name set to \`${displayName}\`.`,
      components: [row]
    });

    await updateOriginalProfileMessage(interaction.client, userId, interaction.guild);
    return;
  }

  if (customId === 'btn_setloadout_check') {
    const userId = interaction.user.id;
    const profile = getProfile(userId);
    const isReg = hasProfile(userId);
    const { createNameplateEmbed } = await import('../utils/nameplate.js');
    const { getProfileComponents } = await import('../commands/profile.js');
    const embed = createNameplateEmbed(profile, interaction.user, isReg, true);
    const components = getProfileComponents(userId, profile.leave_status?.on_leave, true, isReg);
    return interaction.reply({
      embeds: [embed],
      components: components,
      flags: MessageFlags.Ephemeral
    });
  }

  if (customId === 'btn_setloadout_change') {
    const userId = interaction.user.id;
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_loadout_${userId}`)
        .setLabel('Update Loadout')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`btn_inner_ways_${userId}`)
        .setLabel('Modify Inner Ways')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`btn_manage_profile_${userId}`)
        .setLabel('Manage profile')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`btn_edit_game_username_${userId}`)
        .setLabel('Edit in-game name')
        .setStyle(ButtonStyle.Success)
    );
    return interaction.reply({
      content: '**Change profile**\nSelect what to update: weapons, inner ways, sect, partners, bio, or in-game name:',
      components: [row],
      flags: MessageFlags.Ephemeral
    });
  }

  if (customId === 'btn_setloadout_leave') {
    const userId = interaction.user.id;
    const profile = getProfile(userId);

    if (!profile.game_username || !profile.game_username.trim()) {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_edit_game_username_${userId}`)
          .setLabel('Set in-game name')
          .setStyle(ButtonStyle.Success)
      );
      return interaction.reply({
        content: `**In-game name required**\n\nSet your in-game name before recording leave. Use the button below.`,
        components: [row],
        flags: MessageFlags.Ephemeral
      });
    }

    if (profile.leave_status?.on_leave || profile.vacation?.on_vacation) {
      const returnRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_return_leave_${userId}`)
          .setLabel('Return from Leave')
          .setStyle(ButtonStyle.Success)
      );
      return interaction.reply({
        content: 'You are marked as on leave. Select **Return from Leave** to end your leave:',
        components: [returnRow],
        flags: MessageFlags.Ephemeral
      });
    }

    const options = [];
    for (const dur of VACATION_DURATIONS) {
      const targetDate = parseVacationDuration(dur.value);
      const dateString = targetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' });
      options.push({
        label: `${dur.label} (Until ${dateString})`,
        value: dur.value,
        description: `Set return date to approx. ${dateString}`
      });
    }

    const selectRow = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`select_vacation_duration_${userId}`)
        .setPlaceholder('Choose leave duration')
        .addOptions(options)
    );

    const buttonRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_vacation_submit_public_none_${userId}`)
        .setLabel('Post with public reason')
        .setStyle(ButtonStyle.Success)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`btn_vacation_submit_private_none_${userId}`)
        .setLabel('Post with private reason')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(true)
    );

    return interaction.reply({
      content: `**Record leave**\n\n1. Choose how long you will be away. The return date is shown.\n2. Choose whether your reason is public (shown in the leave channel) or private (leaders only).\n\nSelected duration: **None**`,
      components: [selectRow, buttonRow],
      flags: MessageFlags.Ephemeral
    });
  }

  if (customId === 'btn_setloadout_return') {
    const userId = interaction.user.id;
    const profile = getProfile(userId);

    const onLeave = profile.leave_status?.on_leave || profile.vacation?.on_vacation;
    if (!onLeave) {
      return interaction.reply({
        content: 'You are not on leave.',
        flags: MessageFlags.Ephemeral
      });
    }


    clearVacationStatus(userId, interaction.user.username);

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });


    const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
    await syncMemberProfileInAllGuilds(interaction.client, userId).catch(err =>
      console.error("Error syncing return leave:", err)
    );


    eventBus.emit(Events.VACATION_ENDED, { userId });
    await postReturnNoticesAcrossGuilds(interaction.client, userId);

    return interaction.editReply({
      content: 'Welcome back. Your leave has ended and your profile is active again.'
    });
  }

  if (customId.startsWith('btn_addprofile_prev_') || customId.startsWith('btn_addprofile_next_')) {
    return handlePageChange(interaction);
  }

  if (customId.startsWith('btn_send_addprofilemanual_')) {
    return handleSendAddProfileManual(interaction);
  }

  if (customId.startsWith('btn_send_addprofile_')) {
    return handleSendAddProfile(interaction);
  }


  if (customId.startsWith('btn_help_')) {
    // Acknowledge first: loading the help module can be slow on cold start.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
    const { getHelpEmbed } = await import('../commands/help.js');
    const helpEmbed = getHelpEmbed(
      interaction.client,
      interaction.user,
      interaction.guild,
      interaction.member,
      interaction.memberPermissions
    );


    const dmSent = await interaction.user.send({ embeds: [helpEmbed] })
      .then(() => true)
      .catch(() => false);

    if (!dmSent) return interaction.editReply({ embeds: [helpEmbed] });
    return interaction.editReply({ content: interaction.guildId ? 'Help sent by DM.' : 'Help guide shown above.' }).catch(() => null);
  }


  if (
    customId.startsWith('btn_accept_') ||
    customId.startsWith('btn_decline_')
  ) {
    return handleDMVerification(interaction);
  }


  if (customId.startsWith('btn_vacation_')) {
    return handleVacationButtons(interaction);
  }


  if (customId.startsWith('btn_confirm_remove_') || customId.startsWith('btn_cancel_remove_')) {
    return handleConfirmRemoveButtons(interaction);
  }

  // Collected inline by confirmOverwrite in src/commands/admin.js.
  if (customId === 'owner_db_confirm' || customId === 'owner_db_cancel') {
    return;
  }

  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];
  const action = parts.slice(1, parts.length - 1).join('_');


  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: 'You cannot edit this profile. Use `/profile` to edit your own.', flags: MessageFlags.Ephemeral });
  }

  const profile = getProfile(targetUserId);



  const isSettingIgnAction = action === 'edit_game_username' || action.startsWith('game_username_');
  if (!isSettingIgnAction && (!profile.game_username || !profile.game_username.trim())) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_edit_game_username_${targetUserId}`)
        .setLabel('Set in-game name')
        .setStyle(ButtonStyle.Success)
    );
    return interaction.reply({
      content: `**In-game name required**\n\nSet your in-game name before changing other profile settings. Use the button below.`,
      components: [row],
      flags: MessageFlags.Ephemeral
    });
  }

  if (action === 'loadout') {
    const primaryPick = canonicalWwmNameSync('martial_art', profile.loadout.primary);
    const secondaryPick = canonicalWwmNameSync('martial_art', profile.loadout.secondary);
    const primaryOptions = wwmMenuNames('martial_art', profile.loadout.primary, 25)
      .map(w => ({ label: w, value: w, default: primaryPick === w }));
    const secondaryOptions = [
      { label: 'None (Empty)', value: 'None', default: isEmptyName(profile.loadout.secondary) },
      ...wwmMenuNames('martial_art', profile.loadout.secondary, 24).map(w => ({ label: w, value: w, default: secondaryPick === w }))
    ];

    const primaryRow = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`select_primary_${targetUserId}`)
        .setPlaceholder('Select Primary Weapon')
        .addOptions(primaryOptions.slice(0, 25))
    );

    const secondaryRow = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`select_secondary_${targetUserId}`)
        .setPlaceholder('Select Secondary Weapon')
        .addOptions(secondaryOptions.slice(0, 25))
    );

    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({
        content: '**Update loadout**\nSelect your primary and secondary weapons:',
        components: [primaryRow, secondaryRow]
      });
    } else {
      await interaction.update({
        content: '**Update loadout**\nSelect your primary and secondary weapons:',
        components: [primaryRow, secondaryRow]
      });
    }

  } else if (action === 'inner' || action === 'inner_ways') {
    const updatedProfile = saveProfile(targetUserId, {
      temp_inner_pages: { slot_1: 1, slot_2: 1, slot_3: 1, slot_4: 1 }
    }, interaction.user.username);
    const msgData = getInnerWaysComponents(updatedProfile, targetUserId);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(msgData);
    } else {
      await interaction.update(msgData);
    }

  } else if (action === 'manage_profile') {
    const sectPick = canonicalWwmNameSync('sect', profile.sect);
    const sectOptions = wwmMenuNames('sect', profile.sect, 25).map(sectName => ({
      label: sectName,
      value: sectName,
      default: sectPick === sectName
    }));

    const sectRow = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`select_sect_${targetUserId}`)
        .setPlaceholder('Choose your Sect')
        .addOptions(sectOptions)
    );

    const partnerRow = new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId(`select_partner_${targetUserId}`)
        .setPlaceholder('Invite a Partner (Velvet Shade max 5, others max 1)')
    );

    const discipleRow = new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId(`select_disciple_${targetUserId}`)
        .setPlaceholder('Invite a Disciple (Max 5 for everyone)')
    );

    const manageRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_remove_relations_${targetUserId}`)
        .setLabel('Remove partner or disciple')
        .setStyle(ButtonStyle.Danger),

      new ButtonBuilder()
        .setCustomId(`btn_edit_bio_${targetUserId}`)
        .setLabel('Edit bio')
        .setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      content: '**Manage profile**\nChoose your sect, or invite a member as a partner or disciple:',
      components: [sectRow, partnerRow, discipleRow, manageRow],
      flags: MessageFlags.Ephemeral
    });

  } else if (action === 'remove_relations' || action === 'removerelations') {

    const currentPartners = profile.partners || [];
    const currentDisciples = profile.disciples || [];

    if (currentPartners.length === 0 && currentDisciples.length === 0) {
      return interaction.reply({ content: 'You have no partners or disciples to remove.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const removeComponents = [];

    if (currentPartners.length > 0) {
      const { pooledMap: _bpm } = await import('../utils/bounded.js');
      const partnerOpts = await _bpm(currentPartners, async pId => {
        const u = interaction.client.users.cache.get(pId) || await interaction.client.users.fetch(pId).catch(() => null);
        return {
          label: u ? `${u.displayName || u.username}` : `Player ID: ${pId}`,
          value: pId
        };
      }, 5);

      removeComponents.push(
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`select_remove_partner_${targetUserId}`)
            .setPlaceholder('Select a Partner to REMOVE')
            .addOptions(partnerOpts)
        )
      );
    }

    if (currentDisciples.length > 0) {
      const { pooledMap: _bdm } = await import('../utils/bounded.js');
      const discipleOpts = await _bdm(currentDisciples, async dId => {
        const u = interaction.client.users.cache.get(dId) || await interaction.client.users.fetch(dId).catch(() => null);
        return {
          label: u ? `${u.displayName || u.username}` : `Player ID: ${dId}`,
          value: dId
        };
      }, 5);

      removeComponents.push(
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`select_remove_disciple_${targetUserId}`)
            .setPlaceholder('Select a Disciple to REMOVE')
            .addOptions(discipleOpts)
        )
      );
    }

    await interaction.editReply({
      content: '**Remove partner or disciple**\nSelect one to remove from your profile:',
      components: removeComponents
    });

  } else if (action === 'inner_tiers' || action === 'arttiers') {
    const userProfile = getProfile(targetUserId);

    const modal = new ModalBuilder()
      .setCustomId(`modal_tiers_${targetUserId}`)
      .setTitle('Configure Inner Way Tiers');

    const inputs = ['slot_1', 'slot_2', 'slot_3', 'slot_4'].map((slotKey, index) => {
      const artName = userProfile.inner_ways[slotKey]?.name || 'Empty';
      const currentTier = userProfile.inner_ways[slotKey]?.tier || 'T0';
      return new TextInputBuilder()
        .setCustomId(`tier_${slotKey}`)
        .setLabel(`Slot ${index + 1} Tier: ${artName.slice(0, 30)}`)
        .setPlaceholder('Enter T0 to T6 (e.g. T6)')
        .setStyle(TextInputStyle.Short)
        .setValue(currentTier)
        .setMaxLength(2)
        .setMinLength(2)
        .setRequired(false);
    });

    const rows = inputs.map(input => new ActionRowBuilder().addComponents(input));
    modal.addComponents(...rows);

    await interaction.showModal(modal);

  } else if (action === 'edit_bio') {

    const modal = new ModalBuilder()
      .setCustomId(`modal_bio_${targetUserId}`)
      .setTitle('Edit bio');

    const bioInput = new TextInputBuilder()
      .setCustomId('bio_text')
      .setLabel('Bio (shown on your profile)')
      .setPlaceholder('e.g. "The path is long, but my blade never wavers."')
      .setStyle(TextInputStyle.Paragraph)
      .setValue(profile.bio || '')
      .setMaxLength(150)
      .setRequired(false);

    modal.addComponents(new ActionRowBuilder().addComponents(bioInput));
    await interaction.showModal(modal);

  } else if (action === 'leave') {

    const options = [];
    for (const dur of VACATION_DURATIONS) {
      const targetDate = parseVacationDuration(dur.value);
      const dateString = targetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' });
      options.push({
        label: `${dur.label} (Until ${dateString})`,
        value: dur.value,
        description: `Set return date to approx. ${dateString}`
      });
    }

    const selectRow = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`select_vacation_duration_${targetUserId}`)
        .setPlaceholder('Choose leave duration')
        .addOptions(options)
    );

    const buttonRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_vacation_submit_public_none_${targetUserId}`)
        .setLabel('Post with public reason')
        .setStyle(ButtonStyle.Success)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`btn_vacation_submit_private_none_${targetUserId}`)
        .setLabel('Post with private reason')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(true)
    );

    await interaction.reply({
      content: `**Record leave**\n\n1. Choose how long you will be away. The return date is shown.\n2. Choose whether your reason is public (shown in the leave channel) or private (leaders only).\n\nSelected duration: **None**`,
      components: [selectRow, buttonRow],
      flags: MessageFlags.Ephemeral
    });

  } else if (action === 'return' || action === 'return_leave') {

    const updated = clearVacationStatus(targetUserId, interaction.user.username);

    await interaction.deferUpdate();

    const { createNameplateEmbed } = await import('../utils/nameplate.js');
    const { getProfileComponents } = await import('../commands/profile.js');

    const newEmbed = createNameplateEmbed(updated, interaction.user);
    const components = getProfileComponents(targetUserId, false);

    await interaction.editReply({
      embeds: [newEmbed],
      components: components
    });

    const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
    await syncMemberProfileInAllGuilds(interaction.client, targetUserId).catch(err => console.error("Error syncing return leave:", err));


    eventBus.emit(Events.VACATION_ENDED, { userId: targetUserId });
    await postReturnNoticesAcrossGuilds(interaction.client, targetUserId);
  }
}




export function getInnerWaysComponents(profile, targetUserId) {
  // Catalogue names: official website + names learned from scans + static.
  const sortedArts = listWwmNamesSync('inner_way').map((name) => [name, findInnerWay(name)?.data || null]);
  const pageSize = 21;
  const pageCount = Math.max(1, Math.ceil(sortedArts.length / pageSize));
  const pageRange = (p) => {
    const slice = sortedArts.slice((p - 1) * pageSize, p * pageSize);
    if (!slice.length) return '';
    const a = slice[0][0].charAt(0).toUpperCase();
    const b = slice[slice.length - 1][0].charAt(0).toUpperCase();
    return a === b ? a : `${a}-${b}`;
  };

  const rows = [];
  const slots = ['slot_1', 'slot_2', 'slot_3', 'slot_4'];
  const slotNames = ['Slot ①', 'Slot ②', 'Slot ③', 'Slot ④'];

  slots.forEach((slotKey, index) => {
    const rawPage = Number((profile.temp_inner_pages && profile.temp_inner_pages[slotKey]) || 1);
    const page = Math.min(Math.max(Number.isFinite(rawPage) ? rawPage : 1, 1), pageCount);
    const pageArts = sortedArts.slice((page - 1) * pageSize, page * pageSize);

    const savedVal = profile.inner_ways[slotKey]?.name || 'None';
    const currentVal = isEmptyName(savedVal) ? 'None' : canonicalWwmNameSync('inner_way', savedVal);
    // Keep the saved pick visible (and selected) even when it is on another
    // page or unknown to the catalogue.
    if (currentVal !== 'None' && !pageArts.some(([name]) => name === currentVal)) {
      pageArts.push([currentVal, findInnerWay(currentVal)?.data || null]);
    }

    const optionsForSlot = [
      { label: 'None (Empty)', value: 'None' },
      ...pageArts.map(([name, data]) => ({
        label: name.slice(0, 100),
        value: name.slice(0, 100),
        description: (data ? `${data.type} ${data.path ? `• ${data.path}` : ''}` : 'Learned from profile scans').slice(0, 100)
      }))
    ];

    if (page > 1) {
      optionsForSlot.push({
        label: `◀️ Prev Page (${pageRange(page - 1)})...`,
        value: `inner_page_${page - 1}_${slotKey}`,
        description: `Show inner ways ${pageRange(page - 1)}`
      });
    }
    if (page < pageCount) {
      optionsForSlot.push({
        label: `▶️ Next Page (${pageRange(page + 1)})...`,
        value: `inner_page_${page + 1}_${slotKey}`,
        description: `Show inner ways ${pageRange(page + 1)}`
      });
    }

    const slotOptions = optionsForSlot.slice(0, 25).map(opt => ({
      ...opt,
      default: opt.value === currentVal
    }));

    rows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`select_inner_${index + 1}_${targetUserId}`)
          .setPlaceholder(`Select Inner Way for ${slotNames[index]}`)
          .addOptions(slotOptions)
      )
    );
  });

  const btnRow = new ActionRowBuilder();
  btnRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_inner_tiers_${targetUserId}`)
      .setLabel('Configure Tiers (T0-T6)')
      .setStyle(ButtonStyle.Primary)
  );
  rows.push(btnRow);

  return {
    content: `**Inner ways**\nChoose an inner way for each slot. Use the paging option in each menu to see more.`,
    components: rows
  };
}
