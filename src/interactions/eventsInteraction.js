import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder, StringSelectMenuBuilder, MessageFlags } = _discordPkg;
import {
  getEvent, updateEvent, upsertParticipant, getParticipants, saveTemplate,
  getCustomFields, saveFormResponse, getFormResponsesForUser, promoteFromWaitlist,
  addTournamentJudge, isTournamentJudge,
  getTournamentMatches
} from '../database/eventsDb.js';
import { getProfile } from '../database/db.js';
import { getEventRoles } from '../database/eventRolesDb.js';
import {
  buildEventEmbed, buildEventComponents, syncEventDiscordEmbed,
  handleAutoRoleAssignment, handleAutoChannelCreation,
  generateInitialTournamentMatches
} from '../services/eventSyncService.js';
import { updateOriginalProfileMessage } from './selects.js';

/**
 * Renders a compound player key ("userId§discordName§IGN", members joined with
 * "|" for teams) as plain text. Select-menu labels and descriptions cannot
 * render mentions, so this deliberately yields names rather than <@id>.
 */
function formatPlayerLabel(pKey) {
  if (!pKey) return 'N/A';
  const key = String(pKey);
  if (key.includes('BYE')) return 'BYE';
  if (key.includes('|')) {
    return key.split('|').map(part => formatPlayerLabel(part.trim())).filter(Boolean).join(' + ');
  }
  if (key.includes('§')) {
    const [, discordName = '', ign = ''] = key.split('§');
    return ign || discordName || key;
  }
  return key;
}

/**
 * Builds one page of the declare-winner match picker.
 *
 * Discord caps a select menu at 25 options, so a bracket with more matches than
 * that needs paging or the tail is silently unreachable. The page offset rides
 * in the nav button custom ids — there is no per-user state to keep server-side.
 */
function buildDeclareMatchPage(eventId, matches, pageOffset = 0) {
  const PAGE_SIZE = 25;
  const totalPages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const currentPage = Math.min(Math.max(0, Math.floor(pageOffset / PAGE_SIZE)), totalPages - 1);
  const start = currentPage * PAGE_SIZE;

  const matchOptions = matches.slice(start, start + PAGE_SIZE).map(m => {
    const vs = m.player_ids.map(formatPlayerLabel).join(' vs ');
    const winnerNote = m.winner_id ? ` (Winner: ${formatPlayerLabel(m.winner_id)})` : '';
    return {
      // The event id is already in the menu's custom id — repeating it here
      // would push placement-match values past Discord's 100-char value limit.
      value: `mp_${m.id}`.slice(0, 100),
      label: `Match #${m.match_number}: ${vs}`.slice(0, 100),
      description: `Declare winner for Match #${m.match_number}${winnerNote}`.slice(0, 100)
    };
  });

  const rows = [new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`event_declare_match_select_${eventId}`)
      .setPlaceholder('Select match to declare winner...')
      .addOptions(matchOptions)
  )];

  if (totalPages > 1) {
    const nav = [];
    if (currentPage > 0) {
      nav.push(new ButtonBuilder()
        .setCustomId(`event_tournament_declare_page_${eventId}_${start - PAGE_SIZE}`)
        .setLabel('◀ Previous')
        .setStyle(ButtonStyle.Secondary));
    }
    if (currentPage < totalPages - 1) {
      nav.push(new ButtonBuilder()
        .setCustomId(`event_tournament_declare_page_${eventId}_${start + PAGE_SIZE}`)
        .setLabel('Next ▶')
        .setStyle(ButtonStyle.Secondary));
    }
    rows.push(new ActionRowBuilder().addComponents(nav));
  }

  const pageInfo = totalPages > 1 ? ` (Page ${currentPage + 1}/${totalPages}, ${matches.length} matches)` : '';
  return { content: `🏆 **Select a match to declare the winner:**${pageInfo}`, components: rows };
}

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
    return interaction.reply({ content: '❌ You cannot edit this event.', flags: MessageFlags.Ephemeral });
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

export async function showIgnModalForEvent(interaction, eventId, statusChoice, roleSelected = null) {
  const encRole = roleSelected ? encodeURIComponent(roleSelected) : 'none';
  const modal = new ModalBuilder()
    .setCustomId(`event_ign_modal_${eventId}_${statusChoice}_${encRole}`)
    .setTitle('Set In-Game Name (IGN) Profile');

  const input = new TextInputBuilder()
    .setCustomId('ign_input')
    .setLabel('In-Game Username (IGN)')
    .setPlaceholder('Enter your in-game character name...')
    .setStyle(TextInputStyle.Short)
    .setRequired(true);

  modal.addComponents(new ActionRowBuilder().addComponents(input));
  await interaction.showModal(modal);
}

export async function handleEventIgnModal(interaction) {
  const customId = interaction.customId; // event_ign_modal_{eventId}_{statusChoice}_{encRole}
  const remainder = customId.slice('event_ign_modal_'.length);

  const lastUnderscore = remainder.lastIndexOf('_');
  const secondLastUnderscore = remainder.lastIndexOf('_', lastUnderscore - 1);

  let eventId = remainder;
  let statusChoice = 'accepted';
  let encRole = 'none';

  if (secondLastUnderscore !== -1 && lastUnderscore !== -1) {
    eventId = remainder.slice(0, secondLastUnderscore);
    statusChoice = remainder.slice(secondLastUnderscore + 1, lastUnderscore);
    encRole = remainder.slice(lastUnderscore + 1);
  }

  const roleSelected = encRole && encRole !== 'none' ? decodeURIComponent(encRole) : null;

  const ign = interaction.fields.getTextInputValue('ign_input').trim();
  if (!ign) {
    return interaction.reply({ content: '❌ In-Game Username cannot be empty.', flags: MessageFlags.Ephemeral });
  }

  // Save IGN to Wanderer Nameplate profile
  const { updateNameplate } = await import('../services/profileService.js');
  await updateNameplate(interaction.user.id, interaction.user.username, { game_username: ign });
  await updateOriginalProfileMessage(interaction.client, interaction.user.id, interaction.guild).catch(() => null);

  if (statusChoice === 'checkin') {
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
    }
    const event = getEvent(eventId);
    if (!event) return interaction.editReply({ content: '❌ Event not found.' }).catch(() => null);

    upsertParticipant({
      event_id: eventId,
      user_id: interaction.user.id,
      username: ign,
      status: 'accepted',
      approval_status: 'approved',
      check_in_time: Date.now()
    });

    await syncEventDiscordEmbed(interaction.client, eventId);
    return interaction.editReply({
      content: `✅ **Nameplate Profile Created!** In-Game Name set to: \`${ign}\`\n📍 **Checked in!** You are checked in for **${event.title}**.`
    }).catch(() => null);
  }

  await processSignup(interaction, eventId, statusChoice, roleSelected, ign);
}

export async function handleEventModal(interaction) {
  if (interaction.customId.startsWith('event_ign_modal_')) {
    return handleEventIgnModal(interaction);
  }

  const withoutPrefix = interaction.customId.slice('event_modal_'.length);
  const firstUnderscoreIdx = withoutPrefix.indexOf('_');
  const type = withoutPrefix.slice(0, firstUnderscoreIdx);
  const eventId = withoutPrefix.slice(firstUnderscoreIdx + 1);

  // Check if this is a custom registration form submission
  if (type === 'customform') {
    return handleCustomFormSubmission(interaction, eventId);
  }

  if (type === 'assignjudge') {
    const rawInput = interaction.fields.getTextInputValue('judge_user_input').trim();
    const userId = rawInput.replace(/[^0-9]/g, '');
    if (!userId) {
      return interaction.reply({ content: '❌ Invalid user ID or mention. Please enter a valid User ID.', flags: MessageFlags.Ephemeral });
    }
    addTournamentJudge(eventId, userId, interaction.user.id);
    await syncEventDiscordEmbed(interaction.client, eventId);
    return interaction.reply({ content: `⚖️ **Assigned <@${userId}> as a Tournament Judge!**`, flags: MessageFlags.Ephemeral });
  }

  if (type === 'podium') {
    const p1 = interaction.fields.getTextInputValue('podium_1st').trim();
    const p2 = interaction.fields.getTextInputValue('podium_2nd').trim();
    const p3 = interaction.fields.getTextInputValue('podium_3rd').trim();

    const podium = {};
    if (p1) podium['1st'] = p1;
    if (p2) podium['2nd'] = p2;
    if (p3) podium['3rd'] = p3;

    updateEvent(eventId, { podium_json: podium, status: 'completed' });
    await syncEventDiscordEmbed(interaction.client, eventId);

    const ev = getEvent(eventId);
    let podMsg = `🏆 **TOURNAMENT PODIUM WINNERS DECLARED!**\n\nEvent: **${ev?.title || 'Tournament'}**\n`;
    if (p1) podMsg += `🥇 **1st Place:** **${p1}**\n`;
    if (p2) podMsg += `🥈 **2nd Place:** **${p2}**\n`;
    if (p3) podMsg += `🥉 **3rd Place:** **${p3}**\n`;

    await interaction.channel.send({ content: podMsg }).catch(() => null);

    return interaction.reply({ content: '🏆 **Tournament podium standings set successfully!**', flags: MessageFlags.Ephemeral });
  }

  const event = getEvent(eventId);
  if (!event || event.leader_id !== interaction.user.id) {
    return interaction.reply({ content: '❌ You cannot edit this event.', flags: MessageFlags.Ephemeral });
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

  if (customId.startsWith('event_healer_')) {
    const parts = customId.split('_');
    const isHealer = parseInt(parts[2], 10);
    const eventId = parts.slice(3).join('_');

    const event = getEvent(eventId);
    if (!event) return interaction.reply({ content: '❌ Event not found.', flags: MessageFlags.Ephemeral });

    upsertParticipant({
      event_id: eventId,
      user_id: interaction.user.id,
      username: interaction.user.displayName || interaction.user.username,
      status: 'accepted',
      is_healer: isHealer,
      role_confirmed: 1,
      checked_in: 1
    });

    await syncEventDiscordEmbed(interaction.client, eventId);
    const roleTitle = isHealer ? '🧙 **Healer**' : '⚔️ **Non-Healer (DPS/Tank)**';
    return interaction.update({
      content: `✅ **Role Confirmed!** You are playing as **${roleTitle}** for **${event.title}**.`,
      components: []
    }).catch(() => null);
  } else if (customId.startsWith('event_publish_')) {
    const eventId = customId.slice('event_publish_'.length);
    const event = getEvent(eventId);
    if (!event) return interaction.reply({ content: '❌ Event not found.', flags: MessageFlags.Ephemeral });

    updateEvent(eventId, { status: 'published', channel_id: interaction.channelId });

    const embed = await buildEventEmbed(eventId, interaction.guild);
    const components = await buildEventComponents(eventId, interaction.guild);

    const msgPayload = { embeds: [embed], components: components };
    if (event.ping_everyone) {
      msgPayload.content = '@everyone';
    }

    const sentMsg = await interaction.channel.send(msgPayload);
    if (sentMsg) {
      updateEvent(eventId, { message_id: sentMsg.id });
    }

    await handleAutoChannelCreation(interaction.client, { ...event, message_id: sentMsg?.id });

    await interaction.update({ content: '✅ **Event published successfully to this channel!**', embeds: [], components: [] });
  } else if (customId.startsWith('event_cancel_')) {
    const eventId = customId.slice('event_cancel_'.length);
    updateEvent(eventId, { status: 'cancelled' });
    await interaction.update({ content: '❌ Event creation cancelled.', embeds: [], components: [] });
  } else if (customId.startsWith('event_form_')) {
    const eventId = customId.slice('event_form_'.length);
    await openCustomFormModal(interaction, eventId);
  } else if (customId.startsWith('event_giveaway_draw_')) {
    const eventId = customId.slice('event_giveaway_draw_'.length);
    const event = getEvent(eventId);
    if (!event) return interaction.reply({ content: '❌ Event not found.', flags: MessageFlags.Ephemeral });

    if (event.leader_id !== interaction.user.id && !interaction.member.permissions.has('ManageGuild')) {
      return interaction.reply({ content: '❌ Only the giveaway creator or server admins can draw winners.', flags: MessageFlags.Ephemeral });
    }

    const participants = getParticipants(eventId);
    const accepted = participants.filter(p => p.status === 'accepted');
    if (accepted.length === 0) {
      return interaction.reply({ content: '❌ No registered entries to draw from!', flags: MessageFlags.Ephemeral });
    }

    const shuffled = [...accepted].sort(() => 0.5 - Math.random());
    const count = Math.min(event.winner_count || 1, shuffled.length);
    const winners = shuffled.slice(0, count);

    updateEvent(eventId, {
      winners_json: winners.map(w => ({ user_id: w.user_id, username: w.username })),
      status: 'completed'
    });

    await syncEventDiscordEmbed(interaction.client, eventId);

    const winnerListStr = winners.map(w => `🏆 **${w.username}** (<@${w.user_id}>)`).join('\n');
    await interaction.channel.send({
      content: `🎉 **GIVEAWAY WINNERS ANNOUNCED!**\n\nEvent: **${event.title}**\n🎁 Reward: **${event.reward || 'Prize'}**\n\n${winnerListStr}`
    }).catch(() => null);

    return interaction.reply({ content: `🎉 **Successfully drew ${winners.length} winner(s)!**`, flags: MessageFlags.Ephemeral });
  } else if (customId.startsWith('event_tournament_matchmake_') || customId.startsWith('event_tournament_genmatches_')) {
    const prefix = customId.startsWith('event_tournament_matchmake_') ? 'event_tournament_matchmake_' : 'event_tournament_genmatches_';
    const eventId = customId.slice(prefix.length);
    const event = getEvent(eventId);
    if (!event) return interaction.reply({ content: '❌ Event not found.', flags: MessageFlags.Ephemeral });

    const isJudge = isTournamentJudge(eventId, interaction.user.id);
    if (event.leader_id !== interaction.user.id && !isJudge && !interaction.member.permissions.has('ManageGuild')) {
      return interaction.reply({ content: '❌ Only the tournament creator, assigned judges, or admins can generate matches.', flags: MessageFlags.Ephemeral });
    }

    const res = await generateInitialTournamentMatches(interaction.client, eventId);
    if (res && res.error) {
      return interaction.reply({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
    }

    return interaction.reply({ content: `⚔️ **Smart tournament matches generated successfully for ${event.title}!**`, flags: MessageFlags.Ephemeral });
  } else if (customId.startsWith('event_tournament_judge_')) {
    const eventId = customId.slice('event_tournament_judge_'.length);
    const event = getEvent(eventId);
    if (!event) return interaction.reply({ content: '❌ Event not found.', flags: MessageFlags.Ephemeral });

    if (event.leader_id !== interaction.user.id && !interaction.member.permissions.has('ManageGuild')) {
      return interaction.reply({ content: '❌ Only the event creator or admins can assign judges.', flags: MessageFlags.Ephemeral });
    }

    const modal = new ModalBuilder()
      .setCustomId(`event_modal_assignjudge_${eventId}`)
      .setTitle('Assign Tournament Judge');

    const input = new TextInputBuilder()
      .setCustomId('judge_user_input')
      .setLabel('Judge User ID or Mention')
      .setPlaceholder('e.g. 123456789012345678 or @Member')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (customId.startsWith('event_tournament_declare_page_')) {
    const suffix = customId.slice('event_tournament_declare_page_'.length);
    const lastUnderscore = suffix.lastIndexOf('_');
    const eventId = suffix.slice(0, lastUnderscore);
    const pageOffset = parseInt(suffix.slice(lastUnderscore + 1), 10) || 0;

    const event = getEvent(eventId);
    if (!event) return interaction.reply({ content: '❌ Event not found.', flags: MessageFlags.Ephemeral });

    const isJudge = isTournamentJudge(eventId, interaction.user.id);
    if (event.leader_id !== interaction.user.id && !isJudge && !interaction.member.permissions.has('ManageGuild')) {
      return interaction.reply({ content: '❌ Only judges, event creator, or admins can declare winners.', flags: MessageFlags.Ephemeral });
    }

    const matches = getTournamentMatches(eventId);
    if (matches.length === 0) {
      return interaction.update({ content: '❌ No matches generated yet! Click Generate Matches first.', components: [] });
    }

    // Paging edits the existing ephemeral message rather than stacking a new one.
    return interaction.update(buildDeclareMatchPage(eventId, matches, pageOffset));
  } else if (customId.startsWith('event_tournament_declare_')) {
    const eventId = customId.slice('event_tournament_declare_'.length);
    const event = getEvent(eventId);
    if (!event) return interaction.reply({ content: '❌ Event not found.', flags: MessageFlags.Ephemeral });

    const isJudge = isTournamentJudge(eventId, interaction.user.id);
    if (event.leader_id !== interaction.user.id && !isJudge && !interaction.member.permissions.has('ManageGuild')) {
      return interaction.reply({ content: '❌ Only judges, event creator, or admins can declare winners.', flags: MessageFlags.Ephemeral });
    }

    const matches = getTournamentMatches(eventId);
    if (matches.length === 0) {
      return interaction.reply({ content: '❌ No matches generated yet! Click Generate Matches first.', flags: MessageFlags.Ephemeral });
    }

    return interaction.reply({ ...buildDeclareMatchPage(eventId, matches, 0), flags: MessageFlags.Ephemeral });
  } else if (customId.startsWith('event_tournament_podium_')) {
    const eventId = customId.slice('event_tournament_podium_'.length);
    const event = getEvent(eventId);
    if (!event) return interaction.reply({ content: '❌ Event not found.', flags: MessageFlags.Ephemeral });

    const isJudge = isTournamentJudge(eventId, interaction.user.id);
    if (event.leader_id !== interaction.user.id && !isJudge && !interaction.member.permissions.has('ManageGuild')) {
      return interaction.reply({ content: '❌ Only judges, event creator, or admins can set tournament podium standings.', flags: MessageFlags.Ephemeral });
    }

    const modal = new ModalBuilder()
      .setCustomId(`event_modal_podium_${eventId}`)
      .setTitle('Set Tournament Podium Standings');

    const firstInput = new TextInputBuilder()
      .setCustomId('podium_1st')
      .setLabel('🥇 1st Place Winner (IGN / Team)')
      .setPlaceholder('Enter 1st place winner name/IGN')
      .setValue(event.podium?.['1st'] || '')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);

    const secondInput = new TextInputBuilder()
      .setCustomId('podium_2nd')
      .setLabel('🥈 2nd Place Runner-Up (IGN / Team)')
      .setPlaceholder('Enter 2nd place runner-up name/IGN')
      .setValue(event.podium?.['2nd'] || '')
      .setStyle(TextInputStyle.Short)
      .setRequired(false);

    const thirdInput = new TextInputBuilder()
      .setCustomId('podium_3rd')
      .setLabel('🥉 3rd Place Winner (IGN / Team)')
      .setPlaceholder('Enter 3rd place winner name/IGN')
      .setValue(event.podium?.['3rd'] || '')
      .setStyle(TextInputStyle.Short)
      .setRequired(false);

    modal.addComponents(
      new ActionRowBuilder().addComponents(firstInput),
      new ActionRowBuilder().addComponents(secondInput),
      new ActionRowBuilder().addComponents(thirdInput)
    );

    await interaction.showModal(modal);
  } else if (customId.startsWith('event_signup_')) {
    const prefix = 'event_signup_';
    const remainder = customId.slice(prefix.length);
    const underscoreIdx = remainder.indexOf('_');
    const statusChoice = remainder.slice(0, underscoreIdx);
    const eventId = remainder.slice(underscoreIdx + 1);

    await processSignup(interaction, eventId, statusChoice, null);
  }
}

export async function handleTournamentDeclareMatchSelect(interaction) {
  const eventId = interaction.customId.slice('event_declare_match_select_'.length);
  const matchId = interaction.values[0].slice('mp_'.length);

  const matches = getTournamentMatches(eventId);
  const match = matches.find(m => m.id === matchId);
  if (!match) return interaction.update({ content: '❌ Match not found.', components: [] });

  // Encode the winner as an index, not a name: player keys are compound
  // ("userId§discordName§IGN", joined with "|" for teams) and can exceed the
  // 100-char option value limit. The index is also unambiguous to parse, unlike
  // the match id, which contains underscores of its own.
  const winnerOptions = match.player_ids.map((p, idx) => ({
    label: `🏆 ${formatPlayerLabel(p)}`.slice(0, 100),
    value: `setwinner_${idx}_${match.id}`.slice(0, 100)
  }));

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(`event_set_winner_select_${eventId}`)
    .setPlaceholder(`Choose winner for Match #${match.match_number}...`)
    .addOptions(winnerOptions);

  const vsDisplay = match.player_ids.map(formatPlayerLabel).join(' vs ');
  const row = new ActionRowBuilder().addComponents(selectMenu);
  return interaction.update({ content: `🏆 **Choose who won Match #${match.match_number}:** (${vsDisplay})`, components: [row] });
}

export async function handleTournamentSetWinnerSelect(interaction) {
  const eventId = interaction.customId.slice('event_set_winner_select_'.length);
  // setwinner_{playerIndex}_{matchId} — the index comes first so the match id,
  // which contains underscores, survives parsing intact.
  const rest = interaction.values[0].slice('setwinner_'.length);
  const sep = rest.indexOf('_');
  const winnerIndex = parseInt(rest.slice(0, sep), 10);
  const matchId = rest.slice(sep + 1);

  const match = getTournamentMatches(eventId).find(m => m.id === matchId);
  if (!match) return interaction.update({ content: '❌ Match not found.', components: [] });

  const winnerId = match.player_ids[winnerIndex];
  if (!winnerId) return interaction.update({ content: '❌ That player is no longer in this match.', components: [] });

  const { setAndAdvanceMatchWinner } = await import('../services/eventSyncService.js');
  const result = await setAndAdvanceMatchWinner(interaction.client, eventId, matchId, winnerId, interaction.user.id);
  if (!result?.success) {
    return interaction.update({ content: `❌ Could not declare the winner: ${result?.error || 'unknown error'}`, components: [] });
  }

  return interaction.update({ content: `✅ **Declared ${formatPlayerLabel(winnerId)} as the winner of Match #${match.match_number}!** Tournament bracket updated.`, components: [] });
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
          const userProfile = getProfile(interaction.user.id);
          const effectiveIgn = userProfile?.game_username?.trim();
          if (!effectiveIgn) {
            return showIgnModalForEvent(interaction, eventId, 'accepted', role_selected);
          }

          // Add to waitlist with role preference stored
          upsertParticipant({
            event_id: eventId,
            user_id: interaction.user.id,
            username: effectiveIgn,
            status: 'waitlist',
            role_selected: role_selected,
            approval_status: 'approved'
          });
          await syncEventDiscordEmbed(interaction.client, eventId);
          if (interaction.deferred || interaction.replied) {
            return interaction.editReply({ content: `⏳ **${role_selected} is full!** You've been added to the waitlist for this role.` }).catch(() => null);
          }
          return interaction.reply({ content: `⏳ **${role_selected} is full!** You've been added to the waitlist for this role.`, flags: MessageFlags.Ephemeral }).catch(() => null);
        }
        if (interaction.deferred || interaction.replied) {
          return interaction.editReply({ content: `❌ **${role_selected} is full!** No more slots available.` }).catch(() => null);
        }
        return interaction.reply({ content: `❌ **${role_selected} is full!** No more slots available.`, flags: MessageFlags.Ephemeral }).catch(() => null);
      }
    }
  }

  await processSignup(interaction, eventId, statusChoice, role_selected);
}


async function processSignup(interaction, eventId, statusChoice, roleSelected, customIgn = null) {
  const userProfile = getProfile(interaction.user.id);
  const effectiveIgn = customIgn || userProfile?.game_username?.trim();

  // If user hasn't set their IGN in nameplate and status is applying/registering (not absent)
  if (!effectiveIgn && statusChoice !== 'absent') {
    return showIgnModalForEvent(interaction, eventId, statusChoice, roleSelected);
  }

  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
  }

  const event = getEvent(eventId);
  if (!event) {
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply({ content: '❌ Event not found.' }).catch(() => null);
    }
    return interaction.reply({ content: '❌ Event not found.', flags: MessageFlags.Ephemeral }).catch(() => null);
  }

  const participants = getParticipants(eventId);
  const existing = participants.find(p => p.user_id === interaction.user.id);

  let finalStatus = statusChoice;
  let approvalStatus = event.require_approval ? 'pending' : 'approved';

  if (statusChoice === 'accepted') {
    // Late-registration guard: once the tournament bracket is generated, no new
    // competitors can join — they would never receive a match. Hosts can
    // "Restart"/regenerate the bracket to include additional players instead.
    if (event.event_type === 'tournament' && !(existing && existing.status === 'accepted')) {
      const existingMatches = getTournamentMatches(eventId);
      const bracketStarted = existingMatches.some(m =>
        !(m.player_ids || []).every(p => String(p).toUpperCase().includes('BYE'))
      );
      if (bracketStarted) {
        const msg = '❌ **Tournament has already started!** The bracket is generated — new competitors can no longer join. Ask the host to **Restart** the bracket if you must be added.';
        if (interaction.deferred || interaction.replied) {
          return interaction.editReply({ content: msg }).catch(() => null);
        }
        return interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => null);
      }
    }

    const acceptedCount = participants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved').length;
    if (event.max_participants > 0 && acceptedCount >= event.max_participants && (!existing || existing.status !== 'accepted')) {
      if (event.allow_waitlist) {
        finalStatus = 'waitlist';
        approvalStatus = 'approved';
      } else {
        if (interaction.deferred || interaction.replied) {
          return interaction.editReply({ content: '❌ **Event full!** Registration has reached the maximum capacity limit.' }).catch(() => null);
        }
        return interaction.reply({ content: '❌ **Event full!** Registration has reached the maximum capacity limit.', flags: MessageFlags.Ephemeral }).catch(() => null);
      }
    }
  } else if (statusChoice === 'absent' && existing && existing.status === 'accepted') {
    // When an accepted user declines, auto promote from waitlist if available
    const promoted = promoteFromWaitlist(eventId);
    if (promoted) {
      handleAutoRoleAssignment(interaction.guildId, promoted.user_id, event.auto_role_id, true);
    }
  }

  const participantName = effectiveIgn || interaction.user.displayName || interaction.user.username;

  upsertParticipant({
    event_id: eventId,
    user_id: interaction.user.id,
    username: participantName,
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

  // If 3v3 tournament format, present Healer role selection prompt
  if (event.tournament_format === '3v3' && finalStatus === 'accepted') {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`event_healer_1_${eventId}`)
        .setLabel('🧙 Healer')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`event_healer_0_${eventId}`)
        .setLabel('⚔️ Non-Healer (DPS/Tank)')
        .setStyle(ButtonStyle.Secondary)
    );

    const healerMsg = `✅ **Registered for ${event.title}!**\n\n🧙 **3v3 Role Confirmation:** Are you participating as a **Healer** in this tournament?`;
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply({ content: healerMsg, components: [row] }).catch(() => null);
    }
    return interaction.reply({ content: healerMsg, components: [row], flags: MessageFlags.Ephemeral }).catch(() => null);
  }

  let msg = '✅ Registration updated!';
  if (finalStatus === 'waitlist') msg = '⏳ **Event capacity reached.** You have been added to the **Waitlist**!';
  else if (approvalStatus === 'pending') msg = '🛡️ **Sign-up submitted!** Your registration is pending host approval.';

  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content: msg }).catch(async () => {
      await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => null);
    });
  } else {
    await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(async () => {
      await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => null);
    });
  }
}

async function openCustomFormModal(interaction, eventId) {
  const customFields = getCustomFields(eventId);
  if (customFields.length === 0) {
    return interaction.reply({ content: 'ℹ️ This event does not require any custom fields.', flags: MessageFlags.Ephemeral });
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

  await interaction.reply({ content: '📋 **Custom registration form submitted successfully!**', flags: MessageFlags.Ephemeral });
}
