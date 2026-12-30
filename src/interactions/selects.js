import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ComponentType , MessageFlags } = _discordPkg;
import { isLeaderOrManager } from '../utils/discordUtils.js';
import { getProfile, saveProfile, hasProfile } from '../database/db.js';
import { sendPartnerInvite, sendDiscipleInvite } from '../services/inviteService.js';
import { findInnerWay } from '../utils/innerWays.js';
import { canonicalWwmNameSync } from '../wwm/catalogue.js';
import { parseVacationDuration, VACATION_DURATIONS } from '../utils/vacationScheduler.js';
import { getBotOwnerId } from '../utils/constants.js';






async function resolveMember(interaction, userId) {

  if (interaction.guild && interaction.member && interaction.member.id === userId) {
    return interaction.member;
  }

  for (const [, guild] of interaction.client.guilds.cache) {
    const member = guild.members.cache.get(userId)
      || await guild.members.fetch(userId).catch(() => null);
    if (member) return member;
  }
  return null;
}




export async function updateOriginalProfileMessage(client, userId, guild) {

  try {
    const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
    await syncMemberProfileInAllGuilds(client, userId);
  } catch (err) {
    console.error("Error syncing active member threads on message update:", err);
  }

  const profile = getProfile(userId);
  if (!profile.last_message_id || !profile.last_channel_id) return;

  try {
    const channel = await client.channels.fetch(profile.last_channel_id).catch(() => null);
    if (!channel) return;

    const message = await channel.messages.fetch(profile.last_message_id).catch(() => null);
    if (!message) return;

    const targetUser = await client.users.fetch(userId);
    const { createNameplateEmbed } = await import('../utils/nameplate.js');
    const { getProfileComponents } = await import('../commands/profile.js');

    const newEmbed = createNameplateEmbed(profile, targetUser);
    const newComponents = getProfileComponents(userId, profile.leave_status?.on_leave);

    await message.edit({
      embeds: [newEmbed],
      components: newComponents
    });
  } catch (err) {
    console.error("Failed to update original profile card in background:", err);
  }
}




async function handleVacationDurationSelect(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];
  const selectedValue = interaction.values[0];


  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: 'You cannot use this menu.', flags: MessageFlags.Ephemeral });
  }

  const options = [];
  let displayString = '';

  for (const dur of VACATION_DURATIONS) {
    const targetDate = parseVacationDuration(dur.value);
    const dateString = targetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' });
    const isSelected = dur.value === selectedValue;

    if (isSelected) {
      displayString = `**${dur.label} (approx. ${dateString})**`;
    }

    options.push({
      label: `${dur.label} (Until ${dateString})`,
      value: dur.value,
      description: `Set return date to approx. ${dateString}`,
      default: isSelected
    });
  }

  const selectRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`select_vacation_duration_${targetUserId}`)
      .setPlaceholder('Choose leave duration')
      .addOptions(options)
  );

  const encodedDuration = selectedValue.replaceAll(' ', '-');

  const buttonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_vacation_submit_public_${encodedDuration}_${targetUserId}`)
      .setLabel('Post with public reason')
      .setStyle(ButtonStyle.Success)
      .setDisabled(false),
    new ButtonBuilder()
      .setCustomId(`btn_vacation_submit_private_${encodedDuration}_${targetUserId}`)
      .setLabel('Post with private reason')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(false)
  );

  await interaction.update({
    content: `**Record leave**\n\n1. Choose how long you will be away. The return date is shown.\n2. Choose whether your reason is public (shown in the leave channel) or private (leaders only).\n\nSelected duration: ${displayString}`,
    components: [selectRow, buttonRow]
  });
}

async function handleAddProfileSelect(interaction) {
  const adminId = interaction.customId.split('_').pop();

  if (interaction.user.id !== adminId || !isLeaderOrManager(interaction)) {
    return interaction.reply({ content: 'You cannot use this menu.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferUpdate();

  const selectedValues = interaction.values;


  saveProfile(adminId, {
    temp_addprofile_selections: selectedValues
  }, interaction.user.username);

  const { renderAddProfileMessage } = await import('../commands/admin.js');
  const messageData = await renderAddProfileMessage(interaction.guild, adminId);

  await interaction.editReply(messageData);
}





async function handleAddProfileManualSelect(interaction) {
  const adminId = interaction.customId.split('_').pop();

  if (interaction.user.id !== adminId || !isLeaderOrManager(interaction)) {
    return interaction.reply({ content: 'You cannot use this menu.', flags: MessageFlags.Ephemeral });
  }

  const selectedIds = interaction.values;


  saveProfile(adminId, {
    temp_addprofilemanual_selections: selectedIds
  }, interaction.user.username);

  const { ActionRowBuilder, UserSelectMenuBuilder, ButtonBuilder, ButtonStyle } = await import('discord.js');


  const userSelectRow = new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder()
      .setCustomId(`select_addprofilemanual_${adminId}`)
      .setPlaceholder('Search and select member(s) to send the registration DM')
      .setMinValues(1)
      .setMaxValues(25)
      .setDefaultUsers(selectedIds)
  );

  const selectedMentions = selectedIds.map(id => `<@${id}>`).join(' ');

  const sendRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_send_addprofilemanual_${adminId}`)
      .setLabel(`Send registration DM to ${selectedIds.length} member(s)`)
      .setStyle(ButtonStyle.Success)
      .setDisabled(false)
  );

  await interaction.update({
    content: [
      '**Manual registration DM**',
      '',
      `${selectedIds.length} member(s) selected: ${selectedMentions}`,
      '',
      'Select the send button below to send the registration DM. You can change your selection first.',
    ].join('\n'),
    components: [userSelectRow, sendRow]
  });
}

export async function handleSelect(interaction) {
  const customId = interaction.customId;
  const selectedValue = interaction.values[0];

  if (customId.startsWith('event_wizard_')) {
    const { handleEventWizardSelect } = await import('./eventsInteraction.js');
    return handleEventWizardSelect(interaction);
  }

  if (customId.startsWith('event_signup_select_')) {
    const { handleEventSignupSelect } = await import('./eventsInteraction.js');
    return handleEventSignupSelect(interaction);
  }

  if (customId.startsWith('event_role_select_')) {
    const { handleEventRoleSelect } = await import('./eventsInteraction.js');
    return handleEventRoleSelect(interaction);
  }

  if (customId.startsWith('event_declare_match_select_')) {
    const { handleTournamentDeclareMatchSelect } = await import('./eventsInteraction.js');
    return handleTournamentDeclareMatchSelect(interaction);
  }

  if (customId.startsWith('event_set_winner_select_')) {
    const { handleTournamentSetWinnerSelect } = await import('./eventsInteraction.js');
    return handleTournamentSetWinnerSelect(interaction);
  }

  if (customId === 'select_owner_manage_server') {
    const OWNER_ID = getBotOwnerId();
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: 'You do not have permission to do that.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferUpdate();

    const guildId = selectedValue.split('_').pop();
    const { renderManagePanel } = await import('../commands/server.js');
    const payload = await renderManagePanel(interaction.client, guildId);

    if (interaction.deferred || interaction.replied) {
      return interaction.editReply(payload);
    } else {
      return interaction.update(payload);
    }
  }

  if (customId === 'select_cluster_wake_node') {
    const OWNER_ID = getBotOwnerId();
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: 'You do not have permission to do that.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferUpdate();

    const nodeId = selectedValue.replace(/^wake_/, '');
    const { RENDER_ACCOUNTS, renderClusterTelemetryPayload } = await import('../utils/clusterStatusTelemetry.js');
    const targetAccount = RENDER_ACCOUNTS.find(a => a.id === nodeId);

    if (targetAccount) {
      if (targetAccount.serviceId && targetAccount.apiKey) {
        try {
          const { resumeRenderService } = await import('../utils/renderApi.js');
          await resumeRenderService(targetAccount.serviceId, targetAccount.apiKey);
        } catch {}
      }
      if (targetAccount.url) {
        try {
          await fetch(`${targetAccount.url}/health`, {
            signal: AbortSignal.timeout(6000),
            headers: { 'User-Agent': 'MoonStomper-Owner-Wake/1.0' }
          });
        } catch {}
      }
    }


    const payload = await renderClusterTelemetryPayload();
    return interaction.editReply(payload);
  }



  const targetUserId = customId.split('_').pop();
  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: 'You cannot edit this profile.', flags: MessageFlags.Ephemeral });
  }

  if (selectedValue && selectedValue.startsWith('inner_page_')) {
    const parts = selectedValue.split('_');
    const pageNum = parseInt(parts[2], 10);
    const slotKey = parts.slice(3).join('_');
    if (!['slot_1', 'slot_2', 'slot_3', 'slot_4'].includes(slotKey) || !Number.isInteger(pageNum) || pageNum < 1) {
      return interaction.reply({ content: 'That page selection is invalid.', flags: MessageFlags.Ephemeral });
    }
    const targetUserId = customId.split('_').pop();

    const profile = getProfile(targetUserId);
    const tempPages = profile.temp_inner_pages || {};
    tempPages[slotKey] = pageNum;

    const updated = saveProfile(targetUserId, { temp_inner_pages: tempPages }, interaction.user.username);
    const { getInnerWaysComponents } = await import('./buttons.js');
    const msgData = getInnerWaysComponents(updated, targetUserId);
    return interaction.update(msgData);
  }

  if (customId.startsWith('select_addprofile_') && !customId.startsWith('select_addprofilemanual_')) {
    return handleAddProfileSelect(interaction);
  }

  if (customId.startsWith('select_addprofilemanual_')) {
    return handleAddProfileManualSelect(interaction);
  }

  if (customId.startsWith('select_vacation_duration_')) {
    return handleVacationDurationSelect(interaction);
  }


  if (customId.startsWith('select_lookup_result_')) {
    await interaction.deferUpdate();
    const memberId = interaction.values[0];
    const member = await interaction.guild?.members.fetch(memberId).catch(() => null);
    if (!member) {
      return interaction.editReply({ content: 'Could not find that member.', components: [] });
    }
    const profile = getProfile(memberId);
    const isReg = hasProfile(memberId);
    const { createNameplateEmbed } = await import('../utils/nameplate.js');
    const embed = createNameplateEmbed(profile, member.user, isReg, false);
    return interaction.editReply({ content: null, embeds: [embed], components: [] });
  }

  const parts = customId.split('_');

  const action = parts[1];
  let slotIndex = null;

  if (action === 'inner') {
    slotIndex = parseInt(parts[2], 10);
    if (!Number.isInteger(slotIndex) || slotIndex < 1 || slotIndex > 4) slotIndex = null;
  }

  const profile = getProfile(targetUserId);



  if (!profile.game_username || !profile.game_username.trim()) {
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

  if (action === 'primary') {
    const updated = saveProfile(targetUserId, {
      loadout: { ...profile.loadout, primary: selectedValue }
    }, interaction.user.username);
    await interaction.deferUpdate();

    const memberForPrimary = await resolveMember(interaction, targetUserId);
    if (memberForPrimary) {
      const { syncMemberRoles } = await import('../utils/roles.js');
      await syncMemberRoles(memberForPrimary, updated.loadout.primary, updated.loadout.secondary)
        .catch(err => console.error('Role sync failed on primary update:', err));
    } else {
      console.warn(`⚠️ [Role Sync] Could not resolve member for ${targetUserId} — roles not updated for primary weapon change.`);
    }
    await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild);

  } else if (action === 'secondary') {
    const updated = saveProfile(targetUserId, {
      loadout: { ...profile.loadout, secondary: selectedValue }
    }, interaction.user.username);
    await interaction.deferUpdate();

    const memberForSecondary = await resolveMember(interaction, targetUserId);
    if (memberForSecondary) {
      const { syncMemberRoles } = await import('../utils/roles.js');
      await syncMemberRoles(memberForSecondary, updated.loadout.primary, updated.loadout.secondary)
        .catch(err => console.error('Role sync failed on secondary update:', err));
    } else {
      console.warn(`⚠️ [Role Sync] Could not resolve member for ${targetUserId} — roles not updated for secondary weapon change.`);
    }
    await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild);

  } else if (action === 'inner' && slotIndex !== null) {
    const slotKey = `slot_${slotIndex}`;
    const currentSlot = profile.inner_ways[slotKey] || { name: 'None', tier: 'T0', type: 'Universal' };

    const innerName = selectedValue === 'None' ? 'None' : canonicalWwmNameSync('inner_way', selectedValue);
    let type = 'Universal';
    if (innerName !== 'None') {
      const dbItem = findInnerWay(innerName)?.data;
      // Names learned from scans have no static details yet.
      type = dbItem ? dbItem.type : '';
    }

    saveProfile(targetUserId, {
      inner_ways: {
        ...profile.inner_ways,
        [slotKey]: {
          name: innerName,
          tier: currentSlot.tier || 'T0',
          type: type
        }
      }
    }, interaction.user.username);
    await interaction.deferUpdate();
    await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild);

  } else if (action === 'sect') {

    saveProfile(targetUserId, { sect: canonicalWwmNameSync('sect', selectedValue) }, interaction.user.username);
    await interaction.deferUpdate();
    await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild);

  } else if (action === 'partner') {

    const inviteeId = selectedValue;

    if (inviteeId === targetUserId) {
      return interaction.reply({ content: 'You cannot invite yourself as a partner.', flags: MessageFlags.Ephemeral });
    }

    if ((profile.partners || []).includes(inviteeId)) {
      return interaction.reply({ content: 'This user is already your partner.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const result = await sendPartnerInvite(targetUserId, inviteeId);
    if (result.success) {
      await interaction.editReply({ content: result.message });
    } else {
      await interaction.editReply({ content: result.error });
    }

  } else if (action === 'disciple') {

    const inviteeId = selectedValue;

    if (inviteeId === targetUserId) {
      return interaction.reply({ content: 'You cannot invite yourself as a disciple.', flags: MessageFlags.Ephemeral });
    }

    if ((profile.disciples || []).includes(inviteeId)) {
      return interaction.reply({ content: 'This user is already your disciple.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const result = await sendDiscipleInvite(targetUserId, inviteeId);
    if (result.success) {
      await interaction.editReply({ content: result.message });
    } else {
      await interaction.editReply({ content: result.error });
    }

  } else if (action === 'remove' && parts[2] === 'partner') {

    const partnerIdToRemove = selectedValue;
    const partnerUser = await interaction.client.users.fetch(partnerIdToRemove).catch(() => null);
    const partnerName = partnerUser ? `${partnerUser.displayName || partnerUser.username}` : 'Unknown member';

    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_confirm_remove_partner_${partnerIdToRemove}_${targetUserId}`)
        .setLabel('Remove partner')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`btn_cancel_remove_${targetUserId}`)
        .setLabel('Cancel')
        .setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      content: `**Remove partner?**\nThis removes **${partnerName}** as your partner. This cannot be undone.`,
      components: [confirmRow],
      flags: MessageFlags.Ephemeral
    });

  } else if (action === 'remove' && parts[2] === 'disciple') {

    const discipleIdToRemove = selectedValue;
    const discipleUser = await interaction.client.users.fetch(discipleIdToRemove).catch(() => null);
    const discipleName = discipleUser ? `${discipleUser.displayName || discipleUser.username}` : 'Unknown member';

    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_confirm_remove_disciple_${discipleIdToRemove}_${targetUserId}`)
        .setLabel('Remove disciple')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`btn_cancel_remove_${targetUserId}`)
        .setLabel('Cancel')
        .setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      content: `**Remove disciple?**\nThis removes **${discipleName}** as your disciple. This cannot be undone.`,
      components: [confirmRow],
      flags: MessageFlags.Ephemeral
    });
  }
}
