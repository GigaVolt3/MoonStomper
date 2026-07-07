import _discordPkg from 'discord.js';
const { ActionRowBuilder, StringSelectMenuBuilder, UserSelectMenuBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle  } = _discordPkg;
import { getProfile, saveProfile, getGuildConfig, hasProfile, buildVacationHistoryEntry, markDmSent, clearVacationStatus } from '../database/db.js';
import { getHelpEmbed } from '../commands/help.js';
import { WEAPONS_LIST, INNER_WAYS_DB, SECTS_LIST } from '../utils/innerWays.js';
import { parseVacationDuration, VACATION_DURATIONS } from '../utils/vacationScheduler.js';
import { updateOriginalProfileMessage } from './selects.js';
import { eventBus, Events } from '../services/eventBus.js';

/**
 * Coordinates DM verification button responses (Accept / Decline requests).
 */
async function handleDMVerification(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');
  const type = parts[1]; // accept, decline
  const roleType = parts[2]; // partner, disciple
  const inviterId = parts[3];
  const inviteeId = parts[4];

  // Security Check: Only the recipient can click their DM buttons
  if (interaction.user.id !== inviteeId) {
    return interaction.reply({ content: '❌ You are not authorized to respond to this invitation.', ephemeral: true });
  }

  if (type === 'decline') {
    await interaction.update({
      content: `❌ You declined the request to be <@${inviterId}>'s ${roleType}.`,
      components: []
    });

    const inviter = await interaction.client.users.fetch(inviterId).catch(() => null);
    if (inviter) {
      await inviter.send(`😢 **Request Declined:** <@${inviteeId}> has declined your request to be their ${roleType}.`).catch(() => null);
    }
    return;
  }

  if (type === 'accept') {
    const inviterProfile = getProfile(inviterId);
    const inviter = await interaction.client.users.fetch(inviterId).catch(() => null);
    const inviterUsername = inviter ? inviter.username : "";
    
    if (roleType === 'partner') {
      // ── Exclusive Partner Rules ───────────────────────────────────────────
      // Velvet Shade members may have up to 5 partners,
      // but if their partner is NOT from Velvet Shade they are locked to 1.
      // All other sects are capped at 1 partner.
      // Accepting a partnership is always MUTUAL — both profiles are updated.

      const inviterIsVelvet = inviterProfile.sect === 'Velvet Shade';
      const currentInviterPartners = inviterProfile.partners || [];

      // Already partners check
      if (currentInviterPartners.includes(inviteeId)) {
        await interaction.update({
          content: `✅ You are already <@${inviterId}>'s partner!`,
          components: []
        });
        return;
      }

      // Determine inviter's effective max partners
      let inviterMax = 1;
      if (inviterIsVelvet) {
        // Velvet is locked to 1 if they already have a non-Velvet partner
        const hasNonVelvetPartner = currentInviterPartners.some(pid => {
          const pp = getProfile(pid);
          return pp.sect !== 'Velvet Shade';
        });
        inviterMax = hasNonVelvetPartner ? 1 : 5;
      }

      if (currentInviterPartners.length >= inviterMax) {
        await interaction.update({
          content: `❌ **Acceptance Failed:** <@${inviterId}> has already reached their maximum partner limit of ${inviterMax} (Sect: \`${inviterProfile.sect || 'Wanderer'}\`).`,
          components: []
        });
        return;
      }

      // Check invitee's side — they must also have room
      const inviteeProfile = getProfile(inviteeId);
      const currentInviteePartners = inviteeProfile.partners || [];
      const inviteeIsVelvet = inviteeProfile.sect === 'Velvet Shade';

      let inviteeMax = 1;
      if (inviteeIsVelvet) {
        const hasNonVelvetPartner = currentInviteePartners.some(pid => {
          const pp = getProfile(pid);
          return pp.sect !== 'Velvet Shade';
        });
        // If the inviter is non-Velvet, this will lock invitee to 1 after accepting
        // (the non-Velvet partner rule applies immediately when a non-Velvet person accepts)
        inviteeMax = hasNonVelvetPartner ? 1 : 5;
      }

      if (currentInviteePartners.includes(inviterId)) {
        // Already mutual — just confirm
        await interaction.update({
          content: `✅ You are already <@${inviterId}>'s partner!`,
          components: []
        });
        return;
      }

      if (currentInviteePartners.length >= inviteeMax) {
        await interaction.update({
          content: `❌ **Acceptance Failed:** You have already reached your maximum partner limit of ${inviteeMax}. You must remove an existing partner first.`,
          components: []
        });
        return;
      }

      // ── Commit mutual partnership ────────────────────────────────────────
      const inviteeUsername = interaction.user.username;
      saveProfile(inviterId, { partners: [...currentInviterPartners, inviteeId] }, inviterUsername);
      saveProfile(inviteeId, { partners: [...currentInviteePartners, inviterId] }, inviteeUsername);

    } else if (roleType === 'disciple') {
      const currentDisciples = inviterProfile.disciples || [];

      if (currentDisciples.includes(inviteeId)) {
        if (!interaction.deferred && !interaction.replied) {
          await interaction.update({
            content: `✅ You are already <@${inviterId}>'s disciple!`,
            components: []
          });
        }
        return;
      }

      if (currentDisciples.length >= 5) {
        if (!interaction.deferred && !interaction.replied) {
          await interaction.update({
            content: `❌ **Acceptance Failed:** <@${inviterId}> has already reached their maximum disciple limit of 5.`,
            components: []
          });
        }
        return;
      }

      const updatedDisciples = [...currentDisciples, inviteeId];
      saveProfile(inviterId, { disciples: updatedDisciples }, inviterUsername);
    }

    if (!interaction.deferred && !interaction.replied) {
      await interaction.update({
        content: `✅ **Accepted!** You are now <@${inviterId}>'s ${roleType}. Their nameplate has been updated.`,
        components: []
      });
    }

    if (inviter) {
      await inviter.send(`💖 **Relationship Established!** <@${inviteeId}> has accepted your request to be their ${roleType}!`).catch(() => null);
    }

    await updateOriginalProfileMessage(interaction.client, inviterId, null);
  }
}

/**
 * Handles button interactions related to vacations (check-ins and extensions).
 */
async function handleVacationButtons(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];

  // Security Check: Only the recipient can click their vacation DM buttons
  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: '❌ You are not authorized to respond to this prompt.', ephemeral: true });
  }

  // Yes - User is back
  if (customId.startsWith('btn_vacation_back_yes_')) {
    clearVacationStatus(targetUserId, interaction.user.username);

    await interaction.update({
      content: `☀️ **Welcome Back!** You have been checked back in. Your nameplate has been removed from the vacation list and restored to active status.`,
      components: []
    });

    const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
    await syncMemberProfileInAllGuilds(interaction.client, targetUserId).catch(err => console.error("Error syncing return:", err));
    return;
  }

  // No - User is still away, show privacy options
  if (customId.startsWith('btn_vacation_back_no_')) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_vacation_extend_public_${targetUserId}`)
        .setLabel('🔓 Extend (Public Reason)')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`btn_vacation_extend_private_${targetUserId}`)
        .setLabel('🔒 Extend (Private Reason)')
        .setStyle(ButtonStyle.Secondary)
    );

    await interaction.update({
      content: `⏳ **Extend Leave:** Please select whether your extension reason should be public (visible in the vacation channel) or private (visible only to the Discord Leader):`,
      components: [row]
    });
    return;
  }

  // Extend buttons (triggers modals)
  if (customId.startsWith('btn_vacation_extend_')) {
    const isPublic = customId.startsWith('btn_vacation_extend_public_');
    const modal = new ModalBuilder()
      .setCustomId(`modal_vacation_extend_${isPublic ? 'public' : 'private'}_${targetUserId}`)
      .setTitle('Extend Leave of Absence');

    const durationInput = new TextInputBuilder()
      .setCustomId('extend_duration')
      .setLabel('New Duration / Return Date')
      .setPlaceholder('e.g. June 20th, or 3 days')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);

    const reasonInput = new TextInputBuilder()
      .setCustomId('extend_reason')
      .setLabel('Reason for Extension (Optional)')
      .setPlaceholder('Enter reason here (optional)')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false);

    modal.addComponents(
      new ActionRowBuilder().addComponents(durationInput),
      new ActionRowBuilder().addComponents(reasonInput)
    );

    await interaction.showModal(modal);
    return;
  }

  // Submit buttons (triggers vacation reason modal)
  if (customId.startsWith('btn_vacation_submit_')) {
    const isPublic = customId.startsWith('btn_vacation_submit_public_');
    const encodedDuration = parts[4];
    const privacy = isPublic ? 'public' : 'private';

    const modal = new ModalBuilder()
      .setCustomId(`modal_vacation_submit_${privacy}_${encodedDuration}_${targetUserId}`)
      .setTitle('Reason for Vacation');

    const reasonInput = new TextInputBuilder()
      .setCustomId('vacation_reason')
      .setLabel('Reason for Leave (Optional)')
      .setPlaceholder('Enter reason here (optional)')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false);

    modal.addComponents(
      new ActionRowBuilder().addComponents(reasonInput)
    );

    await interaction.showModal(modal);
    return;
  }
}

/**
 * Handles confirmation buttons for removing partner/disciple relationships.
 * btn_confirm_remove_partner_<partnerId>_<userId>
 * btn_confirm_remove_disciple_<discipleId>_<userId>
 * btn_cancel_remove_<userId>
 */
async function handleConfirmRemoveButtons(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');

  // Cancel
  if (customId.startsWith('btn_cancel_remove_')) {
    return interaction.update({
      content: '✅ Removal cancelled. No changes were made.',
      components: []
    });
  }

  // Confirm remove partner: btn_confirm_remove_partner_<partnerId>_<userId>
  if (customId.startsWith('btn_confirm_remove_partner_')) {
    const userId = parts[parts.length - 1];
    const partnerId = parts[parts.length - 2];

    if (interaction.user.id !== userId) {
      return interaction.reply({ content: '❌ Not authorized.', ephemeral: true });
    }

    const profile = getProfile(userId);
    const updatedPartners = (profile.partners || []).filter(id => id !== partnerId);
    saveProfile(userId, { partners: updatedPartners }, interaction.user.username);

    // Mutual removal — also remove userId from the partner's profile
    const partnerProfile = getProfile(partnerId);
    const partnerUpdatedPartners = (partnerProfile.partners || []).filter(id => id !== userId);
    saveProfile(partnerId, { partners: partnerUpdatedPartners }, partnerProfile.username || '');

    await interaction.update({
      content: `✅ **Partner removed.** <@${partnerId}> has been removed from your nameplate (and you from theirs).`,
      components: []
    });

    // Notify the removed partner
    const partnerUser = await interaction.client.users.fetch(partnerId).catch(() => null);
    if (partnerUser) {
      await partnerUser.send(`ℹ️ **MoonStomper Update**: **${interaction.user.username}** has removed you as their partner on their profile nameplate.`).catch(() => null);
    }

    await updateOriginalProfileMessage(interaction.client, userId, interaction.guild);
    return;
  }

  // Confirm remove disciple: btn_confirm_remove_disciple_<discipleId>_<userId>
  if (customId.startsWith('btn_confirm_remove_disciple_')) {
    const userId = parts[parts.length - 1];
    const discipleId = parts[parts.length - 2];

    if (interaction.user.id !== userId) {
      return interaction.reply({ content: '❌ Not authorized.', ephemeral: true });
    }

    const profile = getProfile(userId);
    const updatedDisciples = (profile.disciples || []).filter(id => id !== discipleId);
    saveProfile(userId, { disciples: updatedDisciples }, interaction.user.username);

    await interaction.update({
      content: `✅ **Disciple removed.** <@${discipleId}> has been removed from your nameplate.`,
      components: []
    });

    // Notify the removed disciple
    const discipleUser = await interaction.client.users.fetch(discipleId).catch(() => null);
    if (discipleUser) {
      await discipleUser.send(`ℹ️ **MoonStomper Update**: **${interaction.user.username}** has ended your master-disciple relationship on their profile nameplate.`).catch(() => null);
    }

    await updateOriginalProfileMessage(interaction.client, userId, interaction.guild);
    return;
  }
}

async function handleSendAddProfile(interaction) {
  const adminId = interaction.customId.split('_').pop();

  if (interaction.user.id !== adminId) {
    return interaction.reply({ content: '❌ You are not authorized to trigger this action.', ephemeral: true });
  }

  await interaction.deferReply({ ephemeral: true });

  const adminProfile = getProfile(adminId);
  const selectedIds = adminProfile.temp_addprofile_selections || [];

  if (selectedIds.length === 0) {
    return interaction.editReply({ content: '❌ No members selected to send requests to.' });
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
        content: `👋 **Hello Wanderer!**\n\nYour guild leader has requested you to register and fill out your Wanderer Nameplate for **${interaction.guild.name}**.\n\nTo register:\n1. Click the **🎮 Set IGN** button below to register your In-Game Name (IGN) first.\n2. Click the **🔄 Update Loadout** button to set your Primary and Secondary weapons.\n3. Click the **📑 Modify Inner Ways** button to slot your Internal Arts.\n4. Click the **👥 Manage Profile** button to select your Sect and add a bio.\n\nYour nameplate card below will update in **real-time** as you make selections!\n\n*Alternatively, you can manage your profile by running the \`/profile\` command in ${channelMention}.*`,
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

  // Clear selections
  saveProfile(adminId, { temp_addprofile_selections: [] }, interaction.user.username);

  // Update the original message view to show the updated unregistered member list
  const { renderAddProfileMessage } = await import('../commands/admin.js');
  const messageData = await renderAddProfileMessage(interaction.guild, adminId);
  await interaction.message.edit(messageData).catch(() => null);

  return interaction.editReply({
    content: `✅ **Requests Sent!** Sent successfully to **${successCount}** member(s) on this page. Failed for **${failCount}** member(s).`
  });
}

/**
 * Handles the “Send Nameplate DM to Selected” button for /admin addprofilemanual.
 * Reads temp_addprofilemanual_selections, DMs each member, marks them as dm-sent.
 */
async function handleSendAddProfileManual(interaction) {
  const adminId = interaction.customId.split('_').pop();

  if (interaction.user.id !== adminId) {
    return interaction.reply({ content: '❌ You are not authorized to trigger this action.', ephemeral: true });
  }

  await interaction.deferReply({ ephemeral: true });

  const adminProfile = getProfile(adminId);
  const selectedIds = adminProfile.temp_addprofilemanual_selections || [];

  if (selectedIds.length === 0) {
    return interaction.editReply({ content: '❌ No members selected. Please pick members from the search menu first.' });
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

      // Use existing profile if registered, otherwise send default nameplate
      const profileToShow = checkHasProfile(userId)
        ? getProfile(userId)
        : getDefaultProfile(userId);

      const embed = createNameplateEmbed(profileToShow, user, checkHasProfile(userId), !checkHasProfile(userId));
      const components = getProfileComponents(userId, false, !checkHasProfile(userId), checkHasProfile(userId));

      const dmMsg = await user.send({
        content: `👋 **Hello Wanderer!**\n\nYour guild leader has requested you to register and fill out your Wanderer Nameplate for **${interaction.guild?.name ?? 'the server'}**.\n\nTo register:\n1. Click the **🎮 Set IGN** button below to register your In-Game Name (IGN) first.\n2. Click the **🔄 Update Loadout** button to set your Primary and Secondary weapons.\n3. Click the **📑 Modify Inner Ways** button to slot your Internal Arts.\n4. Click the **👥 Manage Profile** button to select your Sect and add a bio.\n\nYour nameplate card below will update in **real-time** as you make selections!\n\n*Alternatively, you can manage your profile by running the \`/profile\` command in ${channelMention}.*`,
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

  // Clear selections after sending
  saveProfile(adminId, { temp_addprofilemanual_selections: [] }, interaction.user.username);

  const failedMentions = failed.length > 0 ? `\n\n❌ **Could not DM:** ${failed.map(id => `<@${id}>`).join(' ')} *(DMs may be disabled)*` : '';

  return interaction.editReply({
    content: `✅ **Manual DM Complete!** Successfully sent to **${successCount}** member(s). Failed for **${failCount}**.${failedMentions}`
  });
}

async function handlePageChange(interaction) {
  const adminId = interaction.customId.split('_').pop();

  if (interaction.user.id !== adminId) {
    return interaction.reply({ content: '❌ You are not authorized to trigger this action.', ephemeral: true });
  }

  const isNext = interaction.customId.startsWith('btn_addprofile_next_');
  const adminProfile = getProfile(adminId);
  let currentPage = adminProfile.temp_addprofile_page ?? 0;

  if (isNext) {
    currentPage++;
  } else {
    currentPage--;
  }

  // Clear selections so the next page defaults to select all
  saveProfile(adminId, {
    temp_addprofile_page: currentPage,
    temp_addprofile_selections: []
  }, interaction.user.username);

  const { renderAddProfileMessage } = await import('../commands/admin.js');
  const messageData = await renderAddProfileMessage(interaction.guild, adminId);
  
  await interaction.update(messageData);
}

export async function handleButton(interaction) {
  const customId = interaction.customId;

  if (customId.startsWith('event_')) {
    const { handleEventButton } = await import('./eventsInteraction.js');
    return handleEventButton(interaction);
  }

  // ── Bot Owner Whitelist/Server Approval Button Actions ───────────────────
  if (customId.startsWith('btn_owner_approve_') || customId.startsWith('btn_owner_deny_')) {
    const isApprove = customId.startsWith('btn_owner_approve_');
    const parts = customId.split('_');
    const guildId = parts[3];
    const channelId = parts[4];

    const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ Unauthorized.', ephemeral: true });
    }

    const { getGuildApproval, saveGuildApproval } = await import('../database/db.js');
    const approval = getGuildApproval(guildId);

    if (isApprove) {
      saveGuildApproval(guildId, approval.guild_name, 'approved', OWNER_ID, approval.modules);
      await interaction.update({
        content: `🟢 **Approved access request** for server **${approval.guild_name}** (ID: \`${guildId}\`).`,
        components: []
      });

      // Try notifying the guild's channel
      try {
        const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
        if (channel && channel.isTextBased()) {
          await channel.send('🎉 **This server has been approved and whitelisted by the bot owner!** All commands and features are now fully unlocked.');
        }
      } catch (err) {}
    } else {
      saveGuildApproval(guildId, approval.guild_name, 'blocked', OWNER_ID, approval.modules);
      await interaction.update({
        content: `🔴 **Denied access request** and blocked server **${approval.guild_name}** (ID: \`${guildId}\`).`,
        components: []
      });

      // Try notifying the guild's channel
      try {
        const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
        if (channel && channel.isTextBased()) {
          await channel.send('❌ **This server access request has been denied by the bot owner.**');
        }
      } catch (err) {}
    }
    return;
  }

  if (customId.startsWith('btn_manage_status_')) {
    const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ Unauthorized.', ephemeral: true });
    }

    await interaction.deferUpdate();

    const parts = customId.split('_');
    const guildId = parts[3];
    const newStatus = parts[4];

    const { getGuildApproval, saveGuildApproval } = await import('../database/db.js');
    const approval = getGuildApproval(guildId);
    saveGuildApproval(guildId, approval.guild_name, newStatus, OWNER_ID, approval.modules);

    // Notify the server channel if it's newly approved
    if (newStatus === 'approved') {
      try {
        const guild = interaction.client.guilds.cache.get(guildId);
        if (guild) {
          const channel = guild.systemChannel || guild.channels.cache.find(c => c.isTextBased());
          if (channel) {
            await channel.send('🎉 **This server has been approved and whitelisted by the bot owner!** All commands and features are now fully unlocked.');
          }
        }
      } catch (err) {}
    }

    // Re-render management panel
    const { renderManagePanel } = await import('../commands/server.js');
    const payload = await renderManagePanel(interaction.client, guildId);
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply(payload);
    } else {
      return interaction.update(payload);
    }
  }

  if (customId.startsWith('btn_manage_toggle_')) {
    const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ Unauthorized.', ephemeral: true });
    }
    
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferUpdate();
    }

    const parts = customId.split('_');
    const guildId = parts[3];
    const moduleName = parts[4]; // 'game', 'nameplate', 'ai'

    const { getGuildApproval, saveGuildApproval } = await import('../database/db.js');
    const approval = getGuildApproval(guildId);
    
    const modules = { ...approval.modules };
    modules[moduleName] = !modules[moduleName];

    saveGuildApproval(guildId, approval.guild_name, approval.status, OWNER_ID, modules);

    // Re-render management panel
    const { renderManagePanel } = await import('../commands/server.js');
    const payload = await renderManagePanel(interaction.client, guildId);
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply(payload);
    } else {
      return interaction.update(payload);
    }
  }

  if (customId === 'btn_manage_back') {
    const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ Unauthorized.', ephemeral: true });
    }

    const { renderMainPanel } = await import('../commands/server.js');
    const payload = await renderMainPanel(interaction.client);
    return interaction.update(payload);
  }

  if (customId === 'btn_key_contribute') {
    const modal = new ModalBuilder()
      .setCustomId('modal_key_contribute')
      .setTitle('🔑 Add Groq API Key');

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
        .setLabel('⚙️ How to Enable All Models')
        .setStyle(ButtonStyle.Primary)
    );

    return interaction.reply({
      content: `ℹ️ **How to get a free Groq API Key:**\n\n` +
        `1. Visit the **Groq Console** at https://console.groq.com/\n` +
        `2. Log in or sign up for a developer account. *(Note: This is completely free! No credit card or billing details are required — a simple email or Google login is enough).* \n` +
        `3. Navigate to **API Keys** in the sidebar.\n` +
        `4. Click **Create API Key**, name it, and copy it.\n` +
        `5. Use \`/key\` and click **➕ Contribute API Key** to add it here!\n\n` +
        `⚠️ *Important: Make sure to enable the AI models in your Groq settings so the bot can use them! Click the button below for details.*`,
      components: [row],
      ephemeral: true
    });
  }

  if (customId === 'btn_key_enable_models_help') {
    return interaction.reply({
      content: `⚙️ **How to enable all models in the Groq Console:**\n\n` +
        `By default, Groq might restrict which models your API key is allowed to use. Follow these steps to enable all of them:\n\n` +
        `1. Click the **Settings (⚙️ Gear)** icon in the top-right corner of the Groq Console.\n` +
        `2. Look at the sidebar. There are two different **Limits** sections:\n` +
        `   - Under *ORGANIZATION*, there is a *Limits* tab.\n` +
        `   - Under *PROJECT*, there is a *Limits* tab.\n` +
        `3. Click on the **Limits** tab under the **PROJECT** section (this is crucial!).\n` +
        `4. Under the **Allowed Models** section, click the **Edit** button.\n` +
        `5. Check/enable **all available models**, or specifically ensure the following models used by MoonStomper are enabled:\n` +
        `   • \`llama-3.1-8b-instant\` (Chat Primary)\n` +
        `   • \`qwen/qwen3-32b\` & \`qwen/qwen3.6-27b\` (Chat Fallbacks)\n` +
        `   • \`llama-3.3-70b-versatile\` (Balanced Mode)\n` +
        `   • \`meta-llama/llama-4-scout-17b-16e-instruct\` (Vision & Max Intel)\n` +
        `   • \`openai/gpt-oss-120b\` & \`openai/gpt-oss-20b\` (Fallbacks)\n` +
        `   • \`groq/compound\` & \`groq/compound-mini\` (Fallbacks)\n` +
        `   • \`allam-2-7b\` (Memory & Fallback)\n` +
        `   • \`whisper-large-v3-turbo\` & \`whisper-large-v3\` (Audio/Voice Notes)\n\n` +
        `6. Click **Save** to apply the changes!`,
      ephemeral: true
    });
  }

  if (customId === 'btn_key_manage') {
    const { getContributorKeys, getGardenRank } = await import('../database/memoryDb.js');
    const keys = getContributorKeys(interaction.user.id);
    
    if (keys.length === 0) {
      return interaction.reply({
        content: 'ℹ️ You have not contributed any API keys to the pool yet.',
        ephemeral: true
      });
    }

    const totalRequests = keys.reduce((acc, k) => acc + k.requests_helped, 0);
    const totalTokens = keys.reduce((acc, k) => acc + (k.tokens_contributed || 0), 0);
    const rank = getGardenRank(totalTokens, totalRequests);

    const embed = {
      title: '🗑 Manage Your Contributed Keys',
      description: `**Your Community Garden Rank:** ${rank}\n` +
        `**Total Tokens Contributed:** ${totalTokens.toLocaleString()} tokens\n` +
        `**Total Requests Helped:** ${totalRequests} requests\n\n` +
        `Below is a list of your contributed API keys in the community pool:`,
      color: 0x5865F2,
      fields: keys.map((k, i) => ({
        name: `Key #${i+1} (ID: ${k.key_id})`,
        value: `**Status:** ${k.status === 'ACTIVE' ? '🟢 Active' : '🔴 Disabled'}\n` +
          `**Helped:** ${k.requests_helped} requests\n` +
          `**Key:** \`...${k.api_key.slice(-6)}\` (${k.provider})`
      }))
    };

    const rows = [];
    const keyChunk = keys.slice(0, 5);
    
    const deleteRow = new ActionRowBuilder();
    const toggleRow = new ActionRowBuilder();

    for (const k of keyChunk) {
      deleteRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_key_delete_${k.key_id}`)
          .setLabel(`Delete ${k.key_id}`)
          .setStyle(ButtonStyle.Danger)
      );
      toggleRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_key_toggle_${k.key_id}`)
          .setLabel(k.status === 'ACTIVE' ? `Disable ${k.key_id}` : `Enable ${k.key_id}`)
          .setStyle(k.status === 'ACTIVE' ? ButtonStyle.Secondary : ButtonStyle.Success)
      );
    }

    rows.push(deleteRow);
    rows.push(toggleRow);

    return interaction.reply({
      embeds: [embed],
      components: rows,
      ephemeral: true
    });
  }

  if (customId.startsWith('btn_key_delete_')) {
    const keyId = customId.split('_').pop();
    const { deleteKey } = await import('../database/memoryDb.js');
    
    const success = deleteKey(keyId, interaction.user.id);
    if (success) {
      return interaction.update({
        content: `✅ Key **${keyId}** has been permanently deleted from the pool.`,
        embeds: [],
        components: []
      });
    } else {
      return interaction.reply({ content: '❌ Failed to delete key. You might not be the owner.', ephemeral: true });
    }
  }

  if (customId.startsWith('btn_key_toggle_')) {
    const keyId = customId.split('_').pop();
    const { getContributorKeys, updateKeyStatus } = await import('../database/memoryDb.js');
    const keys = getContributorKeys(interaction.user.id);
    const targetKey = keys.find(k => k.key_id === keyId);

    if (!targetKey) {
      return interaction.reply({ content: '❌ Key not found or you are not the owner.', ephemeral: true });
    }

    const newStatus = targetKey.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    updateKeyStatus(keyId, interaction.user.id, newStatus);

    return interaction.update({
      content: `✅ Key **${keyId}** status updated to: **${newStatus === 'ACTIVE' ? '🟢 Active' : '🔴 Disabled'}**.`,
      embeds: [],
      components: []
    });
  }

  if (customId.startsWith('btn_regenerate_')) {
    const parts = customId.split('_');
    const originalMsgId = parts[2];
    const originalUserId = parts[3];

    const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';
    if (interaction.user.id !== originalUserId && interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ Only the user who asked this question (or the bot owner) can regenerate the response.', ephemeral: true });
    }

    // Edit reply to show a loading indicator
    await interaction.update({
      content: interaction.message.content + "\n\n*(🔄 Gathering inner energy, upgrading intelligence model...)*",
      components: [] // remove button during regeneration
    });

    try {
      const { getRecentHistory, addHistoryMessage, updateModelScore, db } = await import('../database/memoryDb.js');
      const { runChatWorker } = await import('../utils/groqChat.js');

      const fullHistory = getRecentHistory(interaction.channelId, 30);
      
      let assistantIdx = -1;
      for (let i = fullHistory.length - 1; i >= 0; i--) {
        if (fullHistory[i].role === 'assistant') {
          assistantIdx = i;
          break;
        }
      }

      if (assistantIdx === -1 || assistantIdx === 0) {
        return interaction.editReply({
          content: interaction.message.content + "\n\n❌ *Failed to regenerate: Could not find conversation history.*",
          components: [interaction.message.components[0] || null].filter(Boolean)
        });
      }

      const userMsg = fullHistory[assistantIdx - 1];
      const historyToPass = fullHistory.slice(0, assistantIdx - 1);
      const lastModelUsed = fullHistory[assistantIdx].model_used;

      // Penalize the model that produced the bad answer
      if (lastModelUsed) {
        updateModelScore(lastModelUsed, 'general', -0.10); // Reject penalty
        console.log(`👎 [A/B Feedback] User clicked regenerate. Penalized "${lastModelUsed}" (-0.10).`);
      }

      // Generate response with isRegenerate = true
      const botResponse = await runChatWorker(
        originalUserId,
        interaction.user.username,
        interaction.channelId,
        userMsg.content,
        historyToPass,
        interaction.guild?.name || 'Wanderer Guild',
        false, // isPassive
        null,  // imageUrl
        'text',
        true,  // returnObject
        false, // isFollowUp
        interaction.guildId || 'DM',
        null,  // lastBotReply
        true   // isRegenerate = true
      );

      const replyText = botResponse.text;
      if (!replyText || replyText.trim() === '[IGNORE]') {
        return interaction.editReply({
          content: interaction.message.content + "\n\n❌ *Failed to regenerate: Upgrade model returned empty or ignored.*",
          components: [interaction.message.components[0] || null].filter(Boolean)
        });
      }

      // Delete the old assistant message from chat history database
      const deleteStmt = db.prepare(`
        DELETE FROM chat_history 
        WHERE id = (
          SELECT MAX(id) 
          FROM chat_history 
          WHERE channel_id = ? AND role = 'assistant'
        )
      `);
      deleteStmt.run(interaction.channelId);

      // Add the new response to database
      addHistoryMessage(interaction.channelId, interaction.client.user.id, interaction.client.user.username, 'assistant', replyText, botResponse.modelUsed, botResponse.category);

      // Put the button back so they can regenerate again if needed
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_regenerate_${originalMsgId}_${originalUserId}`)
          .setLabel('🔄 Regenerate')
          .setStyle(ButtonStyle.Secondary)
      );

      await interaction.editReply({
        content: replyText,
        components: [row]
      });

    } catch (err) {
      console.error("❌ [Regeneration Error] Failed to regenerate response:", err);
      // Try to recover the original button if it exists
      const originalComponents = interaction.message.components[0] ? [interaction.message.components[0]] : [];
      await interaction.editReply({
        content: interaction.message.content + `\n\n❌ *Error during regeneration: ${err.message}*`,
        components: originalComponents
      });
    }
    return;
  }

  if (customId.startsWith('btn_edit_game_username_')) {
    const userId = customId.split('_').pop();
    if (interaction.user.id !== userId) {
      return interaction.reply({ content: '❌ You are not authorized to edit this profile.', ephemeral: true });
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_game_username_custom_${userId}`)
        .setLabel('✍️ Enter Custom Name')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`btn_game_username_discord_${userId}`)
        .setLabel('👥 Use Discord Display Name')
        .setStyle(ButtonStyle.Success)
    );

    return interaction.reply({
      content: `🎮 **Set/Change In-Game Name**\nChoose an option below to configure your in-game username:`,
      components: [row],
      ephemeral: true
    });
  }

  if (customId.startsWith('btn_game_username_custom_')) {
    const userId = customId.split('_').pop();
    if (interaction.user.id !== userId) {
      return interaction.reply({ content: '❌ You are not authorized to respond to this prompt.', ephemeral: true });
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
      return interaction.reply({ content: '❌ You are not authorized to respond to this prompt.', ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });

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
    await updateNameplate(userId, interaction.user.username, { game_username: displayName });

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
      content: `✅ **In-Game Name set!** Your nameplate now shows:\n🎮 **In-Game Name**: \`${displayName}\``,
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
      ephemeral: true
    });
  }

  if (customId === 'btn_setloadout_change') {
    const userId = interaction.user.id;
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_loadout_${userId}`)
        .setLabel('🔄 Update Loadout')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`btn_inner_ways_${userId}`)
        .setLabel('📑 Modify Inner Ways')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`btn_manage_profile_${userId}`)
        .setLabel('👥 Manage Profile')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`btn_edit_game_username_${userId}`)
        .setLabel('🎮 Edit IGN')
        .setStyle(ButtonStyle.Success)
    );
    return interaction.reply({
      content: '✏️ **Change Wanderer Profile**\nClick a button below to update your weapons, inner ways, sect, partners, biography, or in-game username:',
      components: [row],
      ephemeral: true
    });
  }

  if (customId === 'btn_setloadout_leave') {
    const userId = interaction.user.id;
    const profile = getProfile(userId);
    
    if (!profile.game_username || !profile.game_username.trim()) {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_edit_game_username_${userId}`)
          .setLabel('🎮 Set In-Game Name (IGN)')
          .setStyle(ButtonStyle.Success)
      );
      return interaction.reply({
        content: `❌ **In-Game Name (IGN) Required**\n\nYou must register your In-Game Name (IGN) before you can file a Leave of Absence/Vacation.\n\nPlease click the button below to set your IGN first!`,
        components: [row],
        ephemeral: true
      });
    }

    if (profile.leave_status?.on_leave || profile.vacation?.on_vacation) {
      const returnRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_return_leave_${userId}`)
          .setLabel('☀️ Return from Leave')
          .setStyle(ButtonStyle.Success)
      );
      return interaction.reply({
        content: '☀️ **Returned?** You are currently marked as **On Leave**. Click the button below to check back in:',
        components: [returnRow],
        ephemeral: true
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
        .setPlaceholder('📅 Choose Vacation Duration (Calendar)')
        .addOptions(options)
    );

    const buttonRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_vacation_submit_public_none_${userId}`)
        .setLabel('🔓 Submit Publicly')
        .setStyle(ButtonStyle.Success)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`btn_vacation_submit_private_none_${userId}`)
        .setLabel('🔒 Submit Privately')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(true)
    );

    return interaction.reply({
      content: `📅 **File Vacation / Leave of Absence**\n\n1. Select your leave duration from the dropdown below (shows calculated return date).\n2. Choose whether your reason should be public (visible in the vacation channel) or private (only Leaders can see).\n\n*Selected Duration:* **None**`,
      components: [selectRow, buttonRow],
      ephemeral: true
    });
  }

  if (customId === 'btn_setloadout_return') {
    const userId = interaction.user.id;
    const profile = getProfile(userId);

    const onLeave = profile.leave_status?.on_leave || profile.vacation?.on_vacation;
    if (!onLeave) {
      return interaction.reply({
        content: '❌ **Not on Leave:** You are not currently marked as being on Leave of Absence / Vacation.',
        ephemeral: true
      });
    }

    // Clear vacation status
    clearVacationStatus(userId, interaction.user.username);

    await interaction.deferReply({ ephemeral: true });

    // Sync member profile & roles (targeted sync deletes card immediately too!)
    const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
    await syncMemberProfileInAllGuilds(interaction.client, userId).catch(err =>
      console.error("Error syncing return leave:", err)
    );

    // Emit vacation ended event for dashboard sync
    eventBus.emit(Events.VACATION_ENDED, { userId });

    // Notify leave channel if leave channel is configured
    if (interaction.guildId && interaction.guild) {
      const guildConfig = getGuildConfig(interaction.guildId);
      if (guildConfig && guildConfig.leave_channel_id) {
        const channel = interaction.guild.channels.cache.get(guildConfig.leave_channel_id);
        if (channel && channel.isTextBased()) {
          await channel.send({
            content: `☀️ **Wanderer Returned:** <@${userId}> has returned from their Leave of Absence and is active once more!`
          }).catch(err => console.error("Failed to send return notice:", err));
        }
      }
    }

    return interaction.editReply({
      content: '☀️ **Welcome Back!** You have been checked back in. Your nameplate has been removed from the vacation list and restored to active status.'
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

  // ── Help button: send full command guide to the user's DMs ─────────────────
  if (customId.startsWith('btn_help_')) {
    const helpEmbed = getHelpEmbed(
      interaction.client,
      interaction.user,
      interaction.guild,
      interaction.member,
      interaction.memberPermissions
    );

    // Try to send to DMs
    const dmSent = await interaction.user.send({ embeds: [helpEmbed] })
      .then(() => true)
      .catch(() => false);

    if (dmSent) {
      // In a DM channel already — just update in place
      if (!interaction.guildId) {
        return interaction.reply({ content: '📖 **Help guide sent above!**', ephemeral: true }).catch(() => null);
      }
      return interaction.reply({ content: '📬 **Help sent to your DMs!** Check your direct messages.', ephemeral: true });
    } else {
      // DMs blocked — fall back to an ephemeral in-channel reply
      return interaction.reply({ embeds: [helpEmbed], ephemeral: true });
    }
  }

  // Intercept DM Verification actions
  if (
    customId.startsWith('btn_accept_') ||
    customId.startsWith('btn_decline_')
  ) {
    return handleDMVerification(interaction);
  }

  // Intercept Vacation Scheduler check-in actions
  if (customId.startsWith('btn_vacation_')) {
    return handleVacationButtons(interaction);
  }

  // Intercept relationship removal confirmation
  if (customId.startsWith('btn_confirm_remove_') || customId.startsWith('btn_cancel_remove_')) {
    return handleConfirmRemoveButtons(interaction);
  }

  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];
  const action = parts.slice(1, parts.length - 1).join('_');

  // Security check: Only the profile owner can edit their profile
  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: '❌ You are not allowed to edit this profile. You can view/edit your own with `/profile`.', ephemeral: true });
  }

  const profile = getProfile(targetUserId);

  // Guard: If setting IGN is the first part and they haven't set it yet,
  // they cannot perform any other actions except setting the IGN.
  const isSettingIgnAction = action === 'edit_game_username' || action.startsWith('game_username_');
  if (!isSettingIgnAction && (!profile.game_username || !profile.game_username.trim())) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_edit_game_username_${targetUserId}`)
        .setLabel('🎮 Set In-Game Name (IGN)')
        .setStyle(ButtonStyle.Success)
    );
    return interaction.reply({
      content: `❌ **In-Game Name (IGN) Required**\n\nYou must set your In-Game Name (IGN) before configuring other parts of your profile.\n\nPlease click the button below to set your IGN first!`,
      components: [row],
      ephemeral: true
    });
  }

  if (action === 'loadout') {
    const primaryOptions = WEAPONS_LIST.map(w => ({ label: w, value: w, default: profile.loadout.primary === w }));
    const secondaryOptions = [
      { label: 'None (Empty)', value: 'None', default: profile.loadout.secondary === 'None' },
      ...WEAPONS_LIST.map(w => ({ label: w, value: w, default: profile.loadout.secondary === w }))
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
        content: '⚙️ **Update Wanderer Loadout**\nSelect your Primary Weapon and Secondary Weapon using the menus below:',
        components: [primaryRow, secondaryRow]
      });
    } else {
      await interaction.update({
        content: '⚙️ **Update Wanderer Loadout**\nSelect your Primary Weapon and Secondary Weapon using the menus below:',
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
    const sectOptions = SECTS_LIST.map(sectName => ({
      label: sectName,
      value: sectName,
      default: profile.sect === sectName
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
        .setLabel('❌ Remove Partner/Disciple')
        .setStyle(ButtonStyle.Danger),
      // Feature B: Bio edit button
      new ButtonBuilder()
        .setCustomId(`btn_edit_bio_${targetUserId}`)
        .setLabel('✏️ Edit Bio')
        .setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      content: '👥 **Manage Profile & Relationships**\nSelect your Sect or select a user to invite them as a Partner or Disciple:',
      components: [sectRow, partnerRow, discipleRow, manageRow],
      ephemeral: true
    });

  } else if (action === 'remove_relations' || action === 'removerelations') {

    const currentPartners = profile.partners || [];
    const currentDisciples = profile.disciples || [];

    if (currentPartners.length === 0 && currentDisciples.length === 0) {
      return interaction.reply({ content: '❌ You have no partners or disciples to remove.', ephemeral: true });
    }

    const removeComponents = [];

    if (currentPartners.length > 0) {
      const partnerOpts = await Promise.all(currentPartners.map(async pId => {
        const u = interaction.client.users.cache.get(pId) || await interaction.client.users.fetch(pId).catch(() => null);
        return {
          label: u ? `${u.displayName || u.username}` : `Player ID: ${pId}`,
          value: pId
        };
      }));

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
      const discipleOpts = await Promise.all(currentDisciples.map(async dId => {
        const u = interaction.client.users.cache.get(dId) || await interaction.client.users.fetch(dId).catch(() => null);
        return {
          label: u ? `${u.displayName || u.username}` : `Player ID: ${dId}`,
          value: dId
        };
      }));

      removeComponents.push(
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`select_remove_disciple_${targetUserId}`)
            .setPlaceholder('Select a Disciple to REMOVE')
            .addOptions(discipleOpts)
        )
      );
    }

    await interaction.reply({
      content: '❌ **Remove Relationships**\nChoose a relationship to delete from your profile nameplate:',
      components: removeComponents,
      ephemeral: true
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
    // Feature B: Show bio editing modal
    const modal = new ModalBuilder()
      .setCustomId(`modal_bio_${targetUserId}`)
      .setTitle('Edit Your Wanderer Bio');

    const bioInput = new TextInputBuilder()
      .setCustomId('bio_text')
      .setLabel('Personal Quote / Bio (shown on nameplate)')
      .setPlaceholder('e.g. "The path is long, but my blade never wavers."')
      .setStyle(TextInputStyle.Paragraph)
      .setValue(profile.bio || '')
      .setMaxLength(150)
      .setRequired(false);

    modal.addComponents(new ActionRowBuilder().addComponents(bioInput));
    await interaction.showModal(modal);

  } else if (action === 'leave') {
    // Show vacation duration calendar select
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
        .setPlaceholder('📅 Choose Vacation Duration (Calendar)')
        .addOptions(options)
    );

    const buttonRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_vacation_submit_public_none_${targetUserId}`)
        .setLabel('🔓 Submit Publicly')
        .setStyle(ButtonStyle.Success)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`btn_vacation_submit_private_none_${targetUserId}`)
        .setLabel('🔒 Submit Privately')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(true)
    );

    await interaction.reply({
      content: `📅 **File Vacation / Leave of Absence**\n\n1. Select your leave duration from the dropdown below (shows calculated return date).\n2. Choose whether your reason should be public (visible in the vacation channel) or private (only Leaders can see).\n\n*Selected Duration:* **None**`,
      components: [selectRow, buttonRow],
      ephemeral: true
    });

  } else if (action === 'return' || action === 'return_leave') {
    // Fix 4: Guard against DM context (guildId can be null in DMs)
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

    // Emit vacation ended event for dashboard sync
    eventBus.emit(Events.VACATION_ENDED, { userId: targetUserId });

    // Fix 4: Only notify leave channel if we're in a guild (not DM)
    if (interaction.guildId && interaction.guild) {
      const guildConfig = getGuildConfig(interaction.guildId);
      if (guildConfig && guildConfig.leave_channel_id) {
        const channel = interaction.guild.channels.cache.get(guildConfig.leave_channel_id);
        if (channel && channel.isTextBased()) {
          await channel.send({
            content: `☀️ **Wanderer Returned:** <@${targetUserId}> has returned from their Leave of Absence and is active once more!`
          }).catch(err => console.error("Failed to send return notice:", err));
        }
      }
    }
  }
}

/**
 * Helper to build the Inner Ways select menus and buttons (with pagination).
 */
export function getInnerWaysComponents(profile, targetUserId) {
  const sortedArts = Object.entries(INNER_WAYS_DB).sort(([nameA], [nameB]) => nameA.localeCompare(nameB));

  const rows = [];
  const slots = ['slot_1', 'slot_2', 'slot_3', 'slot_4'];
  const slotNames = ['Slot ①', 'Slot ②', 'Slot ③', 'Slot ④'];

  slots.forEach((slotKey, index) => {
    const page = (profile.temp_inner_pages && profile.temp_inner_pages[slotKey]) || 1;
    
    // Split 48 arts into 3 pages:
    // Page 1: arts 0-20 (21 arts)
    // Page 2: arts 21-41 (21 arts)
    // Page 3: arts 42-47 (6 arts)
    let pageSize = 21;
    let startIndex = (page - 1) * pageSize;
    let endIndex = startIndex + pageSize;
    if (page === 3) {
      startIndex = 42;
      endIndex = sortedArts.length;
    }
    let pageArts = sortedArts.slice(startIndex, endIndex);

    const currentVal = profile.inner_ways[slotKey]?.name || 'None';

    // If currentVal is not in pageArts and not 'None', append it to the end (safe because 21 + 1 + 2 + 1 = 25 max options)
    const currentValExists = pageArts.some(([name]) => name === currentVal);
    if (currentVal !== 'None' && !currentValExists) {
      const dbItem = INNER_WAYS_DB[currentVal];
      if (dbItem) {
        pageArts.push([currentVal, dbItem]);
      }
    }

    const optionsForSlot = [
      { label: 'None (Empty)', value: 'None' },
      ...pageArts.map(([name, data]) => ({
        label: name,
        value: name,
        description: `${data.type} ${data.path ? `• ${data.path}` : ''}`.slice(0, 100)
      }))
    ];

    // Add pagination controls
    if (page === 1) {
      optionsForSlot.push({
        label: '▶️ Next Page (M-T)...',
        value: `inner_page_2_${slotKey}`,
        description: 'Show internal arts starting with M-T'
      });
    } else if (page === 2) {
      optionsForSlot.push(
        {
          label: '◀️ Prev Page (A-L)...',
          value: `inner_page_1_${slotKey}`,
          description: 'Show internal arts starting with A-L'
        },
        {
          label: '▶️ Next Page (V-Z)...',
          value: `inner_page_3_${slotKey}`,
          description: 'Show internal arts starting with V-Z'
        }
      );
    } else {
      optionsForSlot.push({
        label: '◀️ Prev Page (M-T)...',
        value: `inner_page_2_${slotKey}`,
        description: 'Show internal arts starting with M-T'
      });
    }

    const slotOptions = optionsForSlot.map(opt => ({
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
    content: `☯️ **Modify Slotted Inner Ways**\nChoose the Internal Arts for each slot below. Use the pagination option inside each dropdown to browse other arts.`,
    components: rows
  };
}
