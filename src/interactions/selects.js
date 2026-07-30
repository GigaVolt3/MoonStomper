import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ComponentType  } = _discordPkg;
import { getProfile, saveProfile, hasProfile } from '../database/db.js';
import { sendPartnerInvite, sendDiscipleInvite } from '../services/inviteService.js';
import { INNER_WAYS_DB, WEAPONS_LIST } from '../utils/innerWays.js';
import { parseVacationDuration, VACATION_DURATIONS } from '../utils/vacationScheduler.js';

/**
 * Resolves a GuildMember for a userId.
 * First checks the interaction's own guild, then falls back to searching all
 * guilds the bot shares with the user (needed when the interaction is in a DM).
 */
async function resolveMember(interaction, userId) {
  // Happy path: interaction was in a guild and the member is already attached
  if (interaction.guild && interaction.member && interaction.member.id === userId) {
    return interaction.member;
  }
  // Fallback: search every guild the bot is in for this user
  for (const [, guild] of interaction.client.guilds.cache) {
    const member = guild.members.cache.get(userId)
      || await guild.members.fetch(userId).catch(() => null);
    if (member) return member;
  }
  return null;
}

/**
 * Updates the original profile nameplate message in the background.
 */
export async function updateOriginalProfileMessage(client, userId, guild) {
  // Sync active member threads in all guilds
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

/**
 * Handles select menu choices for vacation duration selection.
 */
async function handleVacationDurationSelect(interaction) {
  const customId = interaction.customId;
  const parts = customId.split('_');
  const targetUserId = parts[parts.length - 1];
  const selectedValue = interaction.values[0];

  // Security Check
  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: '❌ You are not authorized to make this selection.', ephemeral: true });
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
      .setPlaceholder('📅 Choose Vacation Duration (Calendar)')
      .addOptions(options)
  );

  const encodedDuration = selectedValue.replaceAll(' ', '-');

  const buttonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_vacation_submit_public_${encodedDuration}_${targetUserId}`)
      .setLabel('🔓 Submit Publicly')
      .setStyle(ButtonStyle.Success)
      .setDisabled(false),
    new ButtonBuilder()
      .setCustomId(`btn_vacation_submit_private_${encodedDuration}_${targetUserId}`)
      .setLabel('🔒 Submit Privately')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(false)
  );

  await interaction.update({
    content: `📅 **File Vacation / Leave of Absence**\n\n1. Select your leave duration from the dropdown below (shows calculated return date).\n2. Choose whether your reason should be public (visible in the vacation channel) or private (only Leaders can see).\n\n*Selected Duration:* ${displayString}`,
    components: [selectRow, buttonRow]
  });
}

async function handleAddProfileSelect(interaction) {
  const adminId = interaction.customId.split('_').pop();

  if (interaction.user.id !== adminId) {
    return interaction.reply({ content: '❌ You are not authorized to interact with this menu.', ephemeral: true });
  }

  const selectedValues = interaction.values; // Array of user IDs that remain checked
  
  // Save selections to admin's profile
  saveProfile(adminId, {
    temp_addprofile_selections: selectedValues
  }, interaction.user.username);

  const { renderAddProfileMessage } = await import('../commands/admin.js');
  const messageData = await renderAddProfileMessage(interaction.guild, adminId);
  
  await interaction.update(messageData);
}

/**
 * Handles the native UserSelectMenu for /admin addprofilemanual.
 * Saves selected user IDs, then re-renders the message with the Send button enabled.
 */
async function handleAddProfileManualSelect(interaction) {
  const adminId = interaction.customId.split('_').pop();

  if (interaction.user.id !== adminId) {
    return interaction.reply({ content: '❌ You are not authorized to interact with this menu.', ephemeral: true });
  }

  const selectedIds = interaction.values; // up to 25 user IDs

  // Persist selections so the send button handler can read them
  saveProfile(adminId, {
    temp_addprofilemanual_selections: selectedIds
  }, interaction.user.username);

  const { ActionRowBuilder, UserSelectMenuBuilder, ButtonBuilder, ButtonStyle } = await import('discord.js');

  // Rebuild select (keep current selections shown)
  const userSelectRow = new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder()
      .setCustomId(`select_addprofilemanual_${adminId}`)
      .setPlaceholder('🔍 Search and select member(s) to send the nameplate DM')
      .setMinValues(1)
      .setMaxValues(25)
      .setDefaultUsers(selectedIds)  // pre-fill selected users
  );

  const selectedMentions = selectedIds.map(id => `<@${id}>`).join(' ');

  const sendRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_send_addprofilemanual_${adminId}`)
      .setLabel(`📤 Send Nameplate DM to ${selectedIds.length} member(s)`)
      .setStyle(ButtonStyle.Success)
      .setDisabled(false)
  );

  await interaction.update({
    content: [
      '📨 **Manual Nameplate DM — Member Picker**',
      '',
      `✅ **${selectedIds.length} member(s) selected:** ${selectedMentions}`,
      '',
      'Click **Send Nameplate DM** below to dispatch the registration DM to all selected members.',
      'You can change your selection in the menu before sending.',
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
    const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ Unauthorized.', ephemeral: true });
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

  // Security check: Only the target user can trigger selections (customId ends with target user's ID)
  // This covers profile customization, lookup results, vacation duration, and registration pages.
  const targetUserId = customId.split('_').pop();
  if (interaction.user.id !== targetUserId) {
    return interaction.reply({ content: '❌ You are not authorized to make selections or edit this profile.', ephemeral: true });
  }

  if (selectedValue && selectedValue.startsWith('inner_page_')) {
    const parts = selectedValue.split('_');
    const pageNum = parseInt(parts[2]);
    const slotKey = parts.slice(3).join('_');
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

  // Handle /lookup result picker
  if (customId.startsWith('select_lookup_result_')) {
    const memberId = interaction.values[0];
    const member = await interaction.guild?.members.fetch(memberId).catch(() => null);
    if (!member) {
      return interaction.update({ content: '❌ Could not find that member.', components: [] });
    }
    const profile = getProfile(memberId);
    const isReg = hasProfile(memberId);
    const { createNameplateEmbed } = await import('../utils/nameplate.js');
    const embed = createNameplateEmbed(profile, member.user, isReg, false);
    return interaction.update({ content: null, embeds: [embed], components: [] });
  }

  const parts = customId.split('_');
  
  const action = parts[1]; // primary, secondary, inner, sect, partner, disciple, remove
  let slotIndex = null;

  if (action === 'inner') {
    slotIndex = parseInt(parts[2]); // 1, 2, 3, or 4
  }

  const profile = getProfile(targetUserId);

  // Guard: If setting IGN is the first part and they haven't set it yet,
  // they cannot perform any other actions except setting the IGN.
  if (!profile.game_username || !profile.game_username.trim()) {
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

  if (action === 'primary') {
    const updated = saveProfile(targetUserId, {
      loadout: { ...profile.loadout, primary: selectedValue }
    }, interaction.user.username);
    await interaction.deferUpdate();
    // Resolve member even when interaction came from a DM (interaction.member is null in DMs)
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
    // Resolve member even when interaction came from a DM (interaction.member is null in DMs)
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
    
    let type = 'Universal';
    if (selectedValue !== 'None') {
      const dbItem = INNER_WAYS_DB[selectedValue];
      type = dbItem ? dbItem.type : 'Universal';
    }

    saveProfile(targetUserId, {
      inner_ways: {
        ...profile.inner_ways,
        [slotKey]: {
          name: selectedValue,
          tier: currentSlot.tier || 'T0',
          type: type
        }
      }
    }, interaction.user.username);
    await interaction.deferUpdate();
    await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild);

  } else if (action === 'sect') {
    // Select Sect
    saveProfile(targetUserId, { sect: selectedValue }, interaction.user.username);
    await interaction.deferUpdate();
    await updateOriginalProfileMessage(interaction.client, targetUserId, interaction.guild);

  } else if (action === 'partner') {
    // Invite a Partner (User Select Menu)
    const inviteeId = selectedValue;

    if (inviteeId === targetUserId) {
      return interaction.reply({ content: '❌ You cannot invite yourself as a partner!', ephemeral: true });
    }

    if ((profile.partners || []).includes(inviteeId)) {
      return interaction.reply({ content: '❌ This user is already your partner.', ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });

    const result = await sendPartnerInvite(targetUserId, inviteeId);
    if (result.success) {
      await interaction.editReply({ content: result.message });
    } else {
      await interaction.editReply({ content: result.error });
    }

  } else if (action === 'disciple') {
    // Invite a Disciple (User Select Menu)
    const inviteeId = selectedValue;

    if (inviteeId === targetUserId) {
      return interaction.reply({ content: '❌ You cannot invite yourself as a disciple!', ephemeral: true });
    }

    if ((profile.disciples || []).includes(inviteeId)) {
      return interaction.reply({ content: '❌ This user is already your disciple.', ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });

    const result = await sendDiscipleInvite(targetUserId, inviteeId);
    if (result.success) {
      await interaction.editReply({ content: result.message });
    } else {
      await interaction.editReply({ content: result.error });
    }

  } else if (action === 'remove' && parts[2] === 'partner') {
    // Feature I: Show confirmation dialog before removing partner
    const partnerIdToRemove = selectedValue;
    const partnerUser = await interaction.client.users.fetch(partnerIdToRemove).catch(() => null);
    const partnerName = partnerUser ? `${partnerUser.displayName || partnerUser.username}` : `ID ${partnerIdToRemove}`;

    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_confirm_remove_partner_${partnerIdToRemove}_${targetUserId}`)
        .setLabel('✅ Yes, Remove')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`btn_cancel_remove_${targetUserId}`)
        .setLabel('❌ Cancel')
        .setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      content: `⚠️ **Confirm Removal**\nAre you sure you want to remove **${partnerName}** as your partner? This cannot be undone.`,
      components: [confirmRow],
      ephemeral: true
    });

  } else if (action === 'remove' && parts[2] === 'disciple') {
    // Feature I: Show confirmation dialog before removing disciple
    const discipleIdToRemove = selectedValue;
    const discipleUser = await interaction.client.users.fetch(discipleIdToRemove).catch(() => null);
    const discipleName = discipleUser ? `${discipleUser.displayName || discipleUser.username}` : `ID ${discipleIdToRemove}`;

    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_confirm_remove_disciple_${discipleIdToRemove}_${targetUserId}`)
        .setLabel('✅ Yes, Remove')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`btn_cancel_remove_${targetUserId}`)
        .setLabel('❌ Cancel')
        .setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      content: `⚠️ **Confirm Removal**\nAre you sure you want to remove **${discipleName}** as your disciple? This cannot be undone.`,
      components: [confirmRow],
      ephemeral: true
    });
  }
}
