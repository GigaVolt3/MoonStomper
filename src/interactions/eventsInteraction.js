import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder, StringSelectMenuBuilder } = _discordPkg;
import {
  getEvent, updateEvent, upsertParticipant, getParticipants, saveTemplate, getTemplate,
  getCustomFields, saveFormResponse, getFormResponsesForUser, promoteFromWaitlist
} from '../database/eventsDb.js';
import { getEventRoles } from '../database/eventRolesDb.js';
import {
  buildEventEmbed, buildEventComponents, syncEventDiscordEmbed,
  handleAutoRoleAssignment, handleAutoChannelCreation
} from '../services/eventSyncService.js';

/**
 * Formats a timestamp to UTC 24-hour format (YYYY-MM-DD HH:MM UTC)
 */
function formatUtcTime(timestamp) {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
}

export async function handleEventWizardSelect(interaction) {
  const eventId = interaction.customId.slice('event_wizard_'.length);
  const selected = interaction.values[0];

  const event = getEvent(eventId);
  if (!event || event.leader_id !== interaction.user.id) {
    return interaction.reply({ content: '❌ You cannot edit this event.', ephemeral: true });
  }

  if (selected === 'title') {
    const modal = new ModalBuilder().setCustomId(`event_modal_title_${eventId}`).setTitle('Edit Event Title');
    const input = new TextInputBuilder().setCustomId('title_input').setLabel('Title').setStyle(TextInputStyle.Short).setValue(event.title || '').setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (selected === 'description') {
    const modal = new ModalBuilder().setCustomId(`event_modal_desc_${eventId}`).setTitle('Edit Event Description');
    const input = new TextInputBuilder().setCustomId('desc_input').setLabel('Description').setStyle(TextInputStyle.Paragraph).setValue(event.description || '').setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (selected === 'time') {
    const modal = new ModalBuilder().setCustomId(`event_modal_time_${eventId}`).setTitle('Edit Event Start Time (UTC)');
    const input = new TextInputBuilder().setCustomId('time_input').setLabel('Start Time UTC (YYYY-MM-DD HH:MM)').setPlaceholder('e.g. 2026-07-25 18:00').setStyle(TextInputStyle.Short).setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (selected === 'duration') {
    const modal = new ModalBuilder().setCustomId(`event_modal_duration_${eventId}`).setTitle('Set Active Duration (24h HH:MM)');
    const input = new TextInputBuilder().setCustomId('duration_input').setLabel('Active Duration (HH:MM)').setPlaceholder('e.g. 02:00 (2h), 01:30 (1h30m), 24:00 (24h)').setStyle(TextInputStyle.Short).setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (selected === 'recurrence') {
    const modal = new ModalBuilder().setCustomId(`event_modal_recurrence_${eventId}`).setTitle('Set Event Recurrence & Days');
    const inputFreq = new TextInputBuilder().setCustomId('recurrence_freq_input').setLabel('Frequency (weekly, biweekly, monthly, none)').setPlaceholder('e.g. weekly').setStyle(TextInputStyle.Short).setRequired(false);
    const inputDays = new TextInputBuilder().setCustomId('recurrence_days_input').setLabel('Repeat Days (Mon, Tue, Wed, Thu, Fri...)').setPlaceholder('e.g. Mon, Wed, Fri').setStyle(TextInputStyle.Short).setRequired(false);
    modal.addComponents(new ActionRowBuilder().addComponents(inputFreq), new ActionRowBuilder().addComponents(inputDays));
    await interaction.showModal(modal);
  } else if (selected === 'ping') {
    const newPingState = event.ping_everyone ? 0 : 1;
    updateEvent(eventId, { ping_everyone: newPingState });
    return refreshWizardAfterModal(interaction, eventId);
  } else if (selected === 'banner') {
    const modal = new ModalBuilder().setCustomId(`event_modal_banner_${eventId}`).setTitle('Set Banner Image URL');
    const input = new TextInputBuilder().setCustomId('banner_input').setLabel('Banner Image URL (HTTP/HTTPS)').setPlaceholder('https://example.com/banner.png').setStyle(TextInputStyle.Short).setRequired(false);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (selected === 'capacity') {
    const modal = new ModalBuilder().setCustomId(`event_modal_capacity_${eventId}`).setTitle('Set Max Capacity');
    const input = new TextInputBuilder().setCustomId('capacity_input').setLabel('Max Participants (0 for Unlimited)').setPlaceholder('e.g. 20').setStyle(TextInputStyle.Short).setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (selected === 'roles') {
    const modal = new ModalBuilder().setCustomId(`event_modal_roles_${eventId}`).setTitle('Define Custom Sign-Up Roles');
    const input = new TextInputBuilder().setCustomId('roles_input').setLabel('Roles (comma separated)').setPlaceholder('e.g. Tank, Healer, Ranged DPS, Melee DPS').setStyle(TextInputStyle.Short).setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  }
}

export async function handleEventModal(interaction) {
  const withoutPrefix = interaction.customId.slice('event_modal_'.length);
  const firstUnderscoreIdx = withoutPrefix.indexOf('_');
  const type = withoutPrefix.slice(0, firstUnderscoreIdx);
  const eventId = withoutPrefix.slice(firstUnderscoreIdx + 1);

  // Check if this is a custom registration form submission
  if (type === 'customform') {
    return handleCustomFormSubmission(interaction, eventId);
  }

  const event = getEvent(eventId);
  if (!event || event.leader_id !== interaction.user.id) {
    return interaction.reply({ content: '❌ You cannot edit this event.', ephemeral: true });
  }

  const updates = {};
  if (type === 'title') {
    updates.title = interaction.fields.getTextInputValue('title_input');
  } else if (type === 'desc') {
    updates.description = interaction.fields.getTextInputValue('desc_input');
  } else if (type === 'time') {
    const timeInput = interaction.fields.getTextInputValue('time_input');
    let timeStr = timeInput.trim();
    if (!timeStr.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(timeStr) && !timeStr.toUpperCase().includes('UTC')) {
      timeStr = timeStr.replace(' ', 'T') + 'Z';
    }
    const parsed = new Date(timeStr);
    if (!isNaN(parsed.getTime())) {
      updates.timestamp = parsed.getTime();
      updates.start_time = parsed.getTime();
    }
  } else if (type === 'duration') {
    const durStr = interaction.fields.getTextInputValue('duration_input').trim();
    const parts = durStr.split(':');
    const hours = parseInt(parts[0], 10) || 0;
    const mins = parseInt(parts[1], 10) || 0;
    const durationMs = ((hours * 60) + mins) * 60 * 1000;
    const startMs = event.start_time || event.timestamp || Date.now();
    if (durationMs > 0) {
      updates.end_time = startMs + durationMs;
    }
  } else if (type === 'recurrence') {
    let freq = interaction.fields.getTextInputValue('recurrence_freq_input').trim().toLowerCase();
    const daysStr = interaction.fields.getTextInputValue('recurrence_days_input').trim();
    const daysArr = daysStr.split(',').map(d => d.trim()).filter(d => d.length > 0);
    
    if (daysArr.length > 0 && (!freq || freq === 'none')) {
      freq = 'weekly';
    }

    if (freq) updates.recurrence_type = freq;
    if (daysArr.length > 0) updates.recurrence_days = daysArr;
  } else if (type === 'banner') {
    updates.banner_url = interaction.fields.getTextInputValue('banner_input');
  } else if (type === 'capacity') {
    const cap = parseInt(interaction.fields.getTextInputValue('capacity_input'), 10);
    updates.max_participants = isNaN(cap) ? 0 : Math.max(0, cap);
  } else if (type === 'roles') {
    const rolesStr = interaction.fields.getTextInputValue('roles_input');
    const rolesArr = rolesStr.split(',').map(r => r.trim()).filter(r => r.length > 0);
    if (rolesArr.length > 0) {
      const templateId = `evt_tpl_${eventId}`;
      saveTemplate({
        id: templateId,
        guild_id: interaction.guildId || 'global',
        name: `Custom Event Template`,
        roles: rolesArr.map(r => ({ name: r, max: 0 })),
        layout_config: {},
        created_by: interaction.user.id
      });
      updates.template_id = templateId;
    }
  }

  if (Object.keys(updates).length > 0) {
    updateEvent(eventId, updates);
  }

  await refreshWizardAfterModal(interaction, eventId);
}

async function refreshWizardAfterModal(interaction, eventId) {
  const event = getEvent(eventId);
  if (!event) return;

  const startSec = Math.floor((event.start_time || event.timestamp) / 1000);

  let durationStr = '02:00 (2h)';
  if (event.end_time && (event.start_time || event.timestamp)) {
    const diffMs = event.end_time - (event.start_time || event.timestamp);
    const totalMins = Math.max(0, Math.floor(diffMs / 60000));
    const h = String(Math.floor(totalMins / 60)).padStart(2, '0');
    const m = String(totalMins % 60).padStart(2, '0');
    durationStr = `${h}:${m}`;
  }

  let recurrenceStr = 'One-time';
  if (event.recurrence_type && event.recurrence_type !== 'none') {
    const days = Array.isArray(event.recurrence_days) ? event.recurrence_days.join(', ') : '';
    recurrenceStr = `${event.recurrence_type}${days ? ` (${days})` : ''}`;
  }

  const embed = new EmbedBuilder()
    .setTitle('Event Creation Wizard')
    .setDescription('Select an option from the menu below to configure your event. Click **Publish** when ready.');
  embed.addFields(
    { name: 'Title', value: event.title, inline: true },
    { name: 'Start Time', value: `<t:${startSec}:F> (\`${formatUtcTime(event.start_time || event.timestamp)}\`)`, inline: true },
    { name: 'Active Duration', value: durationStr, inline: true },
    { name: 'Recurrence', value: recurrenceStr, inline: true },
    { name: '@everyone Ping', value: event.ping_everyone ? '✅ Enabled' : '❌ Disabled', inline: true },
    { name: 'Max Capacity', value: event.max_participants > 0 ? `${event.max_participants} users` : 'Unlimited', inline: true },
    { name: 'Description', value: event.description || 'No description provided.' }
  );

  if (event.banner_url) {
    embed.setImage(event.banner_url);
  }

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(`event_wizard_${eventId}`)
    .setPlaceholder('Select a field to edit...')
    .addOptions([
      { label: 'Title', description: 'Set the event title', value: 'title', emoji: '📝' },
      { label: 'Description', description: 'Set the event description', value: 'description', emoji: '🗒️' },
      { label: 'Start Time', description: 'Set start date and time UTC', value: 'time', emoji: '⏰' },
      { label: 'Active Duration (24h)', description: 'Set active duration in HH:MM (e.g. 02:00)', value: 'duration', emoji: '⏱️' },
      { label: 'Recurrence & Days', description: 'Set repeat frequency and days (e.g. Mon, Wed)', value: 'recurrence', emoji: '🔄' },
      { label: `Mention @everyone (${event.ping_everyone ? 'ON' : 'OFF'})`, description: 'Toggle @everyone ping on embed posting', value: 'ping', emoji: '📢' },
      { label: 'Banner Image', description: 'Set image URL banner', value: 'banner', emoji: '🖼️' },
      { label: 'Max Participants', description: 'Set max capacity limit', value: 'capacity', emoji: '👥' },
      { label: 'Custom Roles', description: 'Define custom sign-up roles', value: 'roles', emoji: '🎭' }
    ]);

  const publishBtn = new ButtonBuilder()
    .setCustomId(`event_publish_${eventId}`)
    .setLabel('Publish Event')
    .setStyle(ButtonStyle.Success)
    .setEmoji('✅');
    
  const cancelBtn = new ButtonBuilder()
    .setCustomId(`event_cancel_${eventId}`)
    .setLabel('Cancel')
    .setStyle(ButtonStyle.Danger)
    .setEmoji('✖️');

  const row1 = new ActionRowBuilder().addComponents(selectMenu);
  const row2 = new ActionRowBuilder().addComponents(publishBtn, cancelBtn);

  await interaction.update({ embeds: [embed], components: [row1, row2] }).catch(() => null);
}

export async function handleEventButton(interaction) {
  const customId = interaction.customId;

  if (customId.startsWith('event_publish_')) {
    const eventId = customId.slice('event_publish_'.length);
    const event = getEvent(eventId);
    if (!event) return interaction.reply({ content: '❌ Event not found.', ephemeral: true });

    updateEvent(eventId, { status: 'published', channel_id: interaction.channelId });

    const embed = await buildEventEmbed(eventId, interaction.guild);
    const components = await buildEventComponents(eventId, interaction.guild);

    const sentMsg = await interaction.channel.send({ embeds: [embed], components: components });
    if (sentMsg) {
      updateEvent(eventId, { message_id: sentMsg.id });
    }

    await handleAutoChannelCreation(interaction.client, { ...event, message_id: sentMsg?.id });

    await interaction.update({ content: '✅ **Event published successfully to this channel!**', embeds: [], components: [] });
  } else if (customId.startsWith('event_cancel_')) {
    const eventId = customId.slice('event_cancel_'.length);
    updateEvent(eventId, { status: 'cancelled' });
    await interaction.update({ content: '❌ Event creation cancelled.', embeds: [], components: [] });
  } else if (customId.startsWith('event_checkin_')) {
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferReply({ ephemeral: true }).catch(() => null);
    }
    const eventId = customId.slice('event_checkin_'.length);
    const event = getEvent(eventId);
    if (!event) {
      return interaction.editReply({ content: '❌ Event not found.' }).catch(() => null);
    }

    upsertParticipant({
      event_id: eventId,
      user_id: interaction.user.id,
      username: interaction.user.displayName || interaction.user.username,
      status: 'accepted',
      approval_status: 'approved',
      check_in_time: Date.now()
    });

    await syncEventDiscordEmbed(interaction.client, eventId);
    await interaction.editReply({ content: `📍 **Checked in!** You are checked in for **${event.title}**.` }).catch(() => null);
  } else if (customId.startsWith('event_form_')) {
    const eventId = customId.slice('event_form_'.length);
    await openCustomFormModal(interaction, eventId);
  } else if (customId.startsWith('event_signup_')) {
    const prefix = 'event_signup_';
    const remainder = customId.slice(prefix.length);
    const underscoreIdx = remainder.indexOf('_');
    const statusChoice = remainder.slice(0, underscoreIdx);
    const eventId = remainder.slice(underscoreIdx + 1);

    await processSignup(interaction, eventId, statusChoice, null);
  }
}

export async function handleEventSignupSelect(interaction) {
  const eventId = interaction.customId.slice('event_signup_select_'.length);
  const selected = interaction.values[0];

  let statusChoice = selected;
  let role_selected = null;
  if (selected.startsWith('accepted_')) {
    statusChoice = 'accepted';
    role_selected = selected.slice('accepted_'.length);
  }

  await processSignup(interaction, eventId, statusChoice, role_selected);
}

/**
 * Handles the event_role_select_* select menu — new role-based registration.
 */
export async function handleEventRoleSelect(interaction) {
  const eventId = interaction.customId.slice('event_role_select_'.length);
  const selected = interaction.values[0]; // e.g. "register_Tank" or "tentative"

  let statusChoice = selected;
  let role_selected = null;

  if (selected.startsWith('register_')) {
    statusChoice = 'accepted';
    role_selected = selected.slice('register_'.length);

    // Check if this role is full
    const eventRoles = getEventRoles(eventId);
    const eventRole = eventRoles.find(r => r.name === role_selected);
    if (eventRole && eventRole.max_slots > 0) {
      const participants = getParticipants(eventId);
      const taken = participants.filter(p => p.status === 'accepted' && p.role_selected === role_selected).length;
      if (taken >= eventRole.max_slots) {
        const event = getEvent(eventId);
        if (event && event.allow_waitlist) {
          // Add to waitlist with role preference stored
          upsertParticipant({
            event_id: eventId,
            user_id: interaction.user.id,
            username: interaction.user.displayName || interaction.user.username,
            status: 'waitlist',
            role_selected: role_selected,
            approval_status: 'approved'
          });
          await syncEventDiscordEmbed(interaction.client, eventId);
          if (interaction.deferred || interaction.replied) {
            return interaction.editReply({ content: `⏳ **${role_selected} is full!** You've been added to the waitlist for this role.` }).catch(() => null);
          }
          return interaction.reply({ content: `⏳ **${role_selected} is full!** You've been added to the waitlist for this role.`, ephemeral: true }).catch(() => null);
        }
        if (interaction.deferred || interaction.replied) {
          return interaction.editReply({ content: `❌ **${role_selected} is full!** No more slots available.` }).catch(() => null);
        }
        return interaction.reply({ content: `❌ **${role_selected} is full!** No more slots available.`, ephemeral: true }).catch(() => null);
      }
    }
  }

  await processSignup(interaction, eventId, statusChoice, role_selected);
}


async function processSignup(interaction, eventId, statusChoice, roleSelected) {
  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply({ ephemeral: true }).catch(() => null);
  }

  const event = getEvent(eventId);
  if (!event) {
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply({ content: '❌ Event not found.' }).catch(() => null);
    }
    return interaction.reply({ content: '❌ Event not found.', ephemeral: true }).catch(() => null);
  }

  const participants = getParticipants(eventId);
  const existing = participants.find(p => p.user_id === interaction.user.id);

  let finalStatus = statusChoice;
  let approvalStatus = event.require_approval ? 'pending' : 'approved';

  if (statusChoice === 'accepted') {
    const acceptedCount = participants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved').length;
    if (event.max_participants > 0 && acceptedCount >= event.max_participants && (!existing || existing.status !== 'accepted')) {
      if (event.allow_waitlist) {
        finalStatus = 'waitlist';
        approvalStatus = 'approved';
      } else {
        if (interaction.deferred || interaction.replied) {
          return interaction.editReply({ content: '❌ **Event full!** Registration has reached the maximum capacity limit.' }).catch(() => null);
        }
        return interaction.reply({ content: '❌ **Event full!** Registration has reached the maximum capacity limit.', ephemeral: true }).catch(() => null);
      }
    }
  } else if (statusChoice === 'absent' && existing && existing.status === 'accepted') {
    // When an accepted user declines, auto promote from waitlist if available
    const promoted = promoteFromWaitlist(eventId);
    if (promoted) {
      handleAutoRoleAssignment(interaction.guildId, promoted.user_id, event.auto_role_id, true);
    }
  }

  upsertParticipant({
    event_id: eventId,
    user_id: interaction.user.id,
    username: interaction.user.displayName || interaction.user.username,
    status: finalStatus,
    role_selected: roleSelected,
    approval_status: approvalStatus
  });

  // Auto Role Assignment
  if (event.auto_role_id) {
    if (finalStatus === 'accepted' && approvalStatus === 'approved') {
      handleAutoRoleAssignment(interaction.guildId, interaction.user.id, event.auto_role_id, true);
    } else {
      handleAutoRoleAssignment(interaction.guildId, interaction.user.id, event.auto_role_id, false);
    }
  }

  await syncEventDiscordEmbed(interaction.client, eventId);

  let msg = '✅ Registration updated!';
  if (finalStatus === 'waitlist') msg = '⏳ **Event capacity reached.** You have been added to the **Waitlist**!';
  else if (approvalStatus === 'pending') msg = '🛡️ **Sign-up submitted!** Your registration is pending host approval.';

  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content: msg }).catch(async () => {
      await interaction.followUp({ content: msg, ephemeral: true }).catch(() => null);
    });
  } else {
    await interaction.reply({ content: msg, ephemeral: true }).catch(async () => {
      await interaction.followUp({ content: msg, ephemeral: true }).catch(() => null);
    });
  }
}

async function openCustomFormModal(interaction, eventId) {
  const customFields = getCustomFields(eventId);
  if (customFields.length === 0) {
    return interaction.reply({ content: 'ℹ️ This event does not require any custom fields.', ephemeral: true });
  }

  const userResponses = getFormResponsesForUser(eventId, interaction.user.id);
  const responseMap = {};
  for (const r of userResponses) responseMap[r.field_id] = r.response_value;

  const modal = new ModalBuilder()
    .setCustomId(`event_modal_customform_${eventId}`)
    .setTitle('Event Registration Form');

  // Discord modals allow max 5 text inputs
  const fieldsToShow = customFields.slice(0, 5);

  for (const field of fieldsToShow) {
    const style = field.field_type === 'textarea' ? TextInputStyle.Paragraph : TextInputStyle.Short;
    const input = new TextInputBuilder()
      .setCustomId(`field_${field.id}`)
      .setLabel(field.label.slice(0, 45))
      .setStyle(style)
      .setRequired(Boolean(field.required))
      .setValue(responseMap[field.id] || '');

    if (field.field_type === 'select' && field.options && field.options.length > 0) {
      input.setPlaceholder(`Options: ${field.options.join(', ')}`.slice(0, 100));
    }

    modal.addComponents(new ActionRowBuilder().addComponents(input));
  }

  await interaction.showModal(modal);
}

async function handleCustomFormSubmission(interaction, eventId) {
  const customFields = getCustomFields(eventId);
  
  for (const field of customFields) {
    try {
      const val = interaction.fields.getTextInputValue(`field_${field.id}`);
      if (val !== undefined) {
        saveFormResponse({
          event_id: eventId,
          user_id: interaction.user.id,
          field_id: field.id,
          response_value: val
        });
      }
    } catch (_) {}
  }

  await interaction.reply({ content: '📋 **Custom registration form submitted successfully!**', ephemeral: true });
}
