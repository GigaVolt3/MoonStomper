import { randomBytes } from 'crypto';
import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder, StringSelectMenuBuilder, MessageFlags } = _discordPkg;
import {
  getEvent, updateEvent, upsertParticipant, getParticipants,
  getCustomFields, saveFormResponse, getFormResponsesForUser,
  registerParticipantTx,
  addTournamentJudge, isTournamentJudge,
  getTournamentMatches, logEventAction
} from '../database/eventsDb.js';
import { saveEventRolesBatch } from '../database/eventRolesDb.js';
import { isBotOwner } from '../utils/constants.js';
import { getProfile } from '../database/db.js';
import { getEventRoles } from '../database/eventRolesDb.js';
import {
  buildEventEmbed, buildEventComponents, syncEventDiscordEmbed,
  handleAutoRoleAssignment, handleAutoChannelCreation,
  generateInitialTournamentMatches,
  setAndAdvanceMatchWinner,
  drawGiveawayWinners
} from '../services/eventSyncService.js';
import { updateOriginalProfileMessage } from './selects.js';




function formatUtcTime(timestamp) {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
}

// The event ID comes from the button, so an event of another server is refused.
function eventInThisServer(interaction, eventId) {
  const event = getEvent(eventId);
  if (!event) return null;
  return !event.guild_id || event.guild_id === interaction.guildId ? event : null;
}

function isEventStaff(interaction) {
  const permissions = interaction.member?.permissions;
  return isBotOwner(interaction.user.id)
    || Boolean(permissions?.has?.('ManageGuild') || permissions?.has?.('Administrator'));
}

const isStaged = (event) => event.status === 'cancelled' && !event.message_id;

const clip = (text, max) => (String(text).length > max ? `${String(text).slice(0, max - 1)}…` : String(text));

const IGN_MODAL_PREFIX = 'event_ign_modal_';
const IGN_MODAL_REF_PREFIX = 'event_ign_modal_ref_';
const KNOWN_IGN_STATUSES = ['accepted', 'tentative', 'absent', 'declined', 'waitlist', 'checkin', 'approved'];
const IGN_MODAL_TTL_MS = 30 * 60 * 1000;
const IGN_MODAL_MAX_ENTRIES = 1000;
const pendingIgnModals = new Map();

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function storeIgnModalPayload(payload) {
  const now = Date.now();
  for (const [key, entry] of pendingIgnModals) {
    if (entry.expiresAt <= now) pendingIgnModals.delete(key);
  }
  while (pendingIgnModals.size >= IGN_MODAL_MAX_ENTRIES) {
    const oldestKey = pendingIgnModals.keys().next().value;
    if (oldestKey === undefined) break;
    pendingIgnModals.delete(oldestKey);
  }
  const token = randomBytes(8).toString('hex');
  pendingIgnModals.set(token, { ...payload, expiresAt: now + IGN_MODAL_TTL_MS });
  return token;
}

function parseIgnModalCustomId(customId) {
  if (customId.startsWith(IGN_MODAL_REF_PREFIX)) {
    const token = customId.slice(IGN_MODAL_REF_PREFIX.length);
    const entry = pendingIgnModals.get(token);
    pendingIgnModals.delete(token);
    if (!entry || entry.expiresAt <= Date.now()) {
      return { expired: true };
    }
    return {
      eventId: entry.eventId,
      statusChoice: entry.statusChoice,
      roleSelected: entry.roleSelected
    };
  }

  const remainder = customId.slice(IGN_MODAL_PREFIX.length);
  let eventId = remainder;
  let statusChoice = 'accepted';
  let encRole = 'none';

  // Match rightmost known _<status>_ boundary so legacy roles with unencoded "_" still parse.
  let bestIdx = -1;
  let bestStatus = null;
  for (const candidate of KNOWN_IGN_STATUSES) {
    const marker = `_${candidate}_`;
    const idx = remainder.lastIndexOf(marker);
    if (idx > bestIdx) {
      bestIdx = idx;
      bestStatus = candidate;
    }
  }

  if (bestIdx !== -1) {
    eventId = remainder.slice(0, bestIdx);
    statusChoice = bestStatus;
    encRole = remainder.slice(bestIdx + bestStatus.length + 2);
  } else {
    const lastUnderscore = remainder.lastIndexOf('_');
    const secondLastUnderscore = remainder.lastIndexOf('_', lastUnderscore - 1);
    if (secondLastUnderscore !== -1 && lastUnderscore !== -1) {
      eventId = remainder.slice(0, secondLastUnderscore);
      statusChoice = safeDecode(remainder.slice(secondLastUnderscore + 1, lastUnderscore));
      encRole = remainder.slice(lastUnderscore + 1);
    }
  }

  const roleSelected = encRole && encRole !== 'none' ? safeDecode(encRole) : null;
  return { eventId, statusChoice, roleSelected };
}

export async function handleEventWizardSelect(interaction) {
  const eventId = interaction.customId.slice('event_wizard_'.length);
  const selected = interaction.values[0];

  const event = eventInThisServer(interaction, eventId);
  if (!event || (event.leader_id !== interaction.user.id && !isEventStaff(interaction))) {
    return interaction.reply({ content: 'You cannot edit this event.', flags: MessageFlags.Ephemeral });
  }

  if (selected === 'title') {
    const modal = new ModalBuilder().setCustomId(`event_modal_title_${eventId}`).setTitle('Edit Event Title');
    const input = new TextInputBuilder().setCustomId('title_input').setLabel('Title').setStyle(TextInputStyle.Short).setValue(String(event.title || '').slice(0, 256)).setMaxLength(256).setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (selected === 'description') {
    const modal = new ModalBuilder().setCustomId(`event_modal_desc_${eventId}`).setTitle('Edit Event Description');
    const input = new TextInputBuilder().setCustomId('desc_input').setLabel('Description').setStyle(TextInputStyle.Paragraph).setValue(String(event.description || '').slice(0, 4000)).setMaxLength(4000).setRequired(true);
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
  const normalizedStatus = statusChoice || 'accepted';
  const encStatus = encodeURIComponent(normalizedStatus).replace(/_/g, '%5F');
  const encRole = roleSelected ? encodeURIComponent(roleSelected).replace(/_/g, '%5F') : 'none';
  const inlineId = `${IGN_MODAL_PREFIX}${eventId}_${encStatus}_${encRole}`;
  const customId = inlineId.length <= 100
    ? inlineId
    : `${IGN_MODAL_REF_PREFIX}${storeIgnModalPayload({ eventId, statusChoice: normalizedStatus, roleSelected })}`;

  const modal = new ModalBuilder()
    .setCustomId(customId)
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
  const parsed = parseIgnModalCustomId(interaction.customId);
  if (parsed.expired) {
    return interaction.reply({ content: 'This form expired. Try signing up again.', flags: MessageFlags.Ephemeral });
  }
  const { eventId, statusChoice, roleSelected } = parsed;

  const ign = interaction.fields.getTextInputValue('ign_input').trim();
  if (!ign) {
    return interaction.reply({ content: 'Enter your in-game name.', flags: MessageFlags.Ephemeral });
  }


  // Discord waits 3 seconds for an answer; saving the name can take longer.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
  const { updateNameplate } = await import('../services/profileService.js');
  const result = await updateNameplate(interaction.user.id, interaction.user.username, { game_username: ign });
  if (!result.success) {
    return interaction.editReply({ content: `${result.error}` }).catch(() => null);
  }
  // Updates the profile card in every shared server. The sign-up does not wait for it.
  updateOriginalProfileMessage(interaction.client, interaction.user.id, interaction.guild).catch(() => null);

  if (statusChoice === 'checkin') {
    const event = eventInThisServer(interaction, eventId);
    if (!event) return interaction.editReply({ content: 'Event not found.' }).catch(() => null);

    const result = registerParticipantTx(eventId, interaction.user.id, {
      username: ign,
      discord_username: interaction.user.username,
      ign,
      status: 'accepted',
      role_selected: getParticipants(eventId).find(p => String(p.user_id) === String(interaction.user.id))?.role_selected || null,
      check_in_time: Date.now()
    });
    if (!result.ok || result.status !== 'accepted') {
      return interaction.editReply({ content: result.error || 'The event is full. You are on the waitlist.' }).catch(() => null);
    }

    await syncEventDiscordEmbed(interaction.client, eventId);
    return interaction.editReply({
      content: `In-game name set to \`${ign}\`.\nYou are checked in for **${event.title}**.`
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


  if (type === 'customform') {
    return handleCustomFormSubmission(interaction, eventId);
  }

  const event = eventInThisServer(interaction, eventId);
  if (!event) {
    return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });
  }

  const isLeader = event.leader_id === interaction.user.id;
  const isStaff = isEventStaff(interaction);
  const isJudge = isTournamentJudge(eventId, interaction.user.id);

  if (type === 'assignjudge') {
    if (!isLeader && !isStaff) {
      return interaction.reply({ content: 'Only the event leader or server staff can assign judges.', flags: MessageFlags.Ephemeral });
    }
    const rawInput = interaction.fields.getTextInputValue('judge_user_input').trim();
    const userId = rawInput.replace(/[^0-9]/g, '');
    if (!userId) {
      return interaction.reply({ content: 'That member was not found. Check the ID or @mention and try again.', flags: MessageFlags.Ephemeral });
    }
    addTournamentJudge(eventId, userId, interaction.user.id);
    syncEventDiscordEmbed(interaction.client, eventId).catch(() => null);
    return interaction.reply({ content: `<@${userId}> is now a judge for this tournament.`, flags: MessageFlags.Ephemeral });
  }

  if (type === 'podium') {
    if (!isLeader && !isJudge && !isStaff) {
      return interaction.reply({ content: 'Only judges, event creator, or admins can set tournament podium standings.', flags: MessageFlags.Ephemeral });
    }
    const p1 = interaction.fields.getTextInputValue('podium_1st').trim();
    const p2 = interaction.fields.getTextInputValue('podium_2nd').trim();
    const p3 = interaction.fields.getTextInputValue('podium_3rd').trim();

    const podium = {};
    if (p1) podium['1st'] = p1;
    if (p2) podium['2nd'] = p2;
    if (p3) podium['3rd'] = p3;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    updateEvent(eventId, { podium_json: podium, status: 'completed' });
    await syncEventDiscordEmbed(interaction.client, eventId);

    const ev = getEvent(eventId);
    let podMsg = `🏆 **TOURNAMENT PODIUM WINNERS DECLARED!**\n\nEvent: **${ev?.title || 'Tournament'}**\n`;
    if (p1) podMsg += `🥇 **1st Place:** **${p1}**\n`;
    if (p2) podMsg += `🥈 **2nd Place:** **${p2}**\n`;
    if (p3) podMsg += `🥉 **3rd Place:** **${p3}**\n`;

    await interaction.channel.send({ content: podMsg, allowedMentions: { parse: [] } }).catch(() => null);

    return interaction.editReply({ content: 'Podium standings saved.' });
  }

  if (type === 'teamname') {
    if ((event.tournament_format || '') !== '3v3' || (event.team_mode || 'random') !== 'fixed') {
      return interaction.reply({ content: 'Team names only apply to fixed-team 3v3 tournaments.', flags: MessageFlags.Ephemeral });
    }
    const teamNameInput = interaction.fields.getTextInputValue('team_name_input').trim().replace(/\s+/g, ' ').slice(0, 30);
    if (!teamNameInput) {
      return interaction.reply({ content: 'Team name cannot be empty.', flags: MessageFlags.Ephemeral });
    }
    const existingTeamP = getParticipants(eventId).find(p => String(p.user_id) === String(interaction.user.id));
    if (!existingTeamP) {
      return interaction.reply({ content: 'Register for the tournament first, then set your team name.', flags: MessageFlags.Ephemeral });
    }
    // The teams are drawn from these names, so they are fixed once matches exist.
    const teamsFixed = ['completed', 'cancelled', 'deleted'].includes(event.status) || getTournamentMatches(eventId).some(m =>
      !(m.player_ids || []).every(pid => String(pid).toUpperCase().includes('BYE'))
    );
    if (teamsFixed) {
      return interaction.reply({ content: 'Teams can no longer be changed: the bracket has started or the tournament has ended.', flags: MessageFlags.Ephemeral });
    }

    upsertParticipant({
      event_id: eventId,
      user_id: interaction.user.id,
      username: existingTeamP.username,
      status: existingTeamP.status,
      role_selected: existingTeamP.role_selected || null,
      approval_status: existingTeamP.approval_status || 'approved',
      team_id: teamNameInput
    });

    const teammateCount = getParticipants(eventId).filter(p =>
      String(p.team_id || '').trim().toLowerCase() === teamNameInput.toLowerCase() && p.status === 'accepted'
    ).length;

    return interaction.reply({
      content: `Team set to **${teamNameInput}** — ${teammateCount}/3 players registered under this name. All 3 teammates must enter the exact same name.`,
      flags: MessageFlags.Ephemeral
    });
  }

  if (!isLeader && !isStaff) {
    return interaction.reply({ content: 'You cannot edit this event.', flags: MessageFlags.Ephemeral });
  }

  if (!isStaged(event) && ['completed', 'cancelled', 'deleted'].includes(event.status)) {
    return interaction.reply({ content: 'This event has ended and can no longer be edited.', flags: MessageFlags.Ephemeral });
  }

  // Phase locks, matching the web editor: once a bracket has started, the
  // schedule and sign-up roles are fixed.
  const wizardMatches = getTournamentMatches(eventId);
  const bracketStarted = wizardMatches.some(m =>
    !(m.player_ids || []).every(p => String(p).toUpperCase().includes('BYE'))
  );
  let winnersDrawn = false;
  try {
    const w = typeof event.winners_json === 'string' ? JSON.parse(event.winners_json || '[]') : event.winners;
    winnersDrawn = Array.isArray(w) && w.length > 0;
  } catch {}
  if (bracketStarted && ['time', 'duration', 'capacity', 'recurrence', 'roles'].includes(type)) {
    return interaction.reply({ content: 'This setting is locked after the bracket starts.', flags: MessageFlags.Ephemeral });
  }
  if (winnersDrawn && type === 'roles') {
    return interaction.reply({ content: 'This setting is locked after winners are drawn.', flags: MessageFlags.Ephemeral });
  }

  const refuse = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const updates = {};
  if (type === 'title') {
    updates.title = interaction.fields.getTextInputValue('title_input').slice(0, 256);
  } else if (type === 'desc') {
    updates.description = interaction.fields.getTextInputValue('desc_input').slice(0, 4000);
  } else if (type === 'time') {
    const timeInput = interaction.fields.getTextInputValue('time_input');
    let timeStr = timeInput.trim();
    if (!timeStr.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(timeStr) && !timeStr.toUpperCase().includes('UTC')) {
      timeStr = timeStr.replace(' ', 'T') + 'Z';
    }
    const parsed = new Date(timeStr);
    if (!isNaN(parsed.getTime())) {
      const oldStart = event.start_time || event.timestamp;
      updates.timestamp = parsed.getTime();
      updates.start_time = parsed.getTime();
      if (event.end_time > oldStart) updates.end_time = parsed.getTime() + (event.end_time - oldStart);
    } else {
      return refuse('That date was not understood. Use YYYY-MM-DD HH:MM in UTC, for example 2026-07-25 18:00.');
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
    } else {
      return refuse('That duration was not understood. Use HH:MM, for example 02:00 for two hours.');
    }
  } else if (type === 'recurrence') {
    let freq = interaction.fields.getTextInputValue('recurrence_freq_input').trim().toLowerCase();
    const daysStr = interaction.fields.getTextInputValue('recurrence_days_input').trim();
    const daysArr = daysStr.split(',').map(d => d.trim()).filter(d => d.length > 0);

    if (daysArr.length > 0 && (!freq || freq === 'none')) {
      freq = 'weekly';
    }

    if (freq && !['none', 'weekly', 'biweekly', 'monthly'].includes(freq)) {
      return refuse('Repeat must be none, weekly, biweekly or monthly.');
    }
    if (freq) updates.recurrence_type = freq;
    if (daysArr.length > 0) updates.recurrence_days = daysArr;
  } else if (type === 'banner') {
    const banner = interaction.fields.getTextInputValue('banner_input').trim();
    if (banner && !/^https?:\/\/\S+$/i.test(banner)) return refuse('The banner must be a full image link starting with https://.');
    updates.banner_url = banner;
  } else if (type === 'capacity') {
    const cap = parseInt(interaction.fields.getTextInputValue('capacity_input'), 10);
    updates.max_participants = isNaN(cap) ? 0 : Math.max(0, cap);
  } else if (type === 'roles') {
    const rolesStr = interaction.fields.getTextInputValue('roles_input');
    const rolesArr = rolesStr.split(',').map(r => r.trim()).filter(r => r.length > 0);
    if (rolesArr.length > 0) {
      const newRoles = rolesArr.map(r => ({ name: r, max_slots: 0 }));
      // Roles live on the event itself, not on a template the embed never
      // reads when event roles exist. A role someone already picked cannot
      // be removed after sign-ups open.
      const roleLockReason = (targetEventId) => {
        const parts = getParticipants(targetEventId);
        const selected = new Set(parts.filter(p => p.status !== 'declined' && p.role_selected).map(p => p.role_selected));
        const incoming = new Set(rolesArr);
        for (const existing of getEventRoles(targetEventId)) {
          if (selected.has(existing.name) && !incoming.has(existing.name)) {
            return `role ${existing.name} already has sign-ups`;
          }
        }
        return null;
      };
      const locked = roleLockReason(eventId);
      if (locked) return refuse(`This setting is locked after sign-ups open: ${locked}.`);
      saveEventRolesBatch(eventId, newRoles);
      // Recurring series share one role definition.
      if (event.recurrence_type && event.recurrence_type !== 'none') {
        const { getEventsForGuild } = await import('../database/eventsDb.js');
        const seriesId = event.series_id || event.id;
        const siblings = getEventsForGuild(event.guild_id || interaction.guildId)
          .filter(e => e.id !== eventId && (e.series_id === seriesId || e.id === seriesId)
            && !['completed', 'cancelled', 'deleted'].includes(e.status));
        for (const sib of siblings) {
          if (roleLockReason(sib.id)) continue;
          saveEventRolesBatch(sib.id, newRoles);
          if (sib.channel_id && sib.message_id) syncEventDiscordEmbed(interaction.client, sib.id).catch(() => null);
        }
      }
      syncEventDiscordEmbed(interaction.client, eventId).catch(() => null);
    }
  }

  if (Object.keys(updates).length > 0) {
    updateEvent(eventId, updates);
  }

  await refreshWizardAfterModal(interaction, eventId);
}

async function refreshWizardAfterModal(interaction, eventId) {
  const event = eventInThisServer(interaction, eventId);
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
    { name: 'Title', value: clip(event.title || 'Untitled', 1024), inline: true },
    { name: 'Start Time', value: `<t:${startSec}:F> (\`${formatUtcTime(event.start_time || event.timestamp)}\`)`, inline: true },
    { name: 'Active Duration', value: durationStr, inline: true },
    { name: 'Recurrence', value: recurrenceStr, inline: true },
    { name: '@everyone Ping', value: event.ping_everyone ? 'Enabled' : 'Disabled', inline: true },
    { name: 'Max Capacity', value: event.max_participants > 0 ? `${event.max_participants} users` : 'Unlimited', inline: true },
    { name: 'Description', value: clip(event.description || 'No description provided.', 1024) }
  );

  if (event.banner_url) {
    embed.setImage(event.banner_url);
  }

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(`event_wizard_${eventId}`)
    .setPlaceholder('Select a field to edit...')
    .addOptions([
      { label: 'Title', description: 'Set the event title', value: 'title' },
      { label: 'Description', description: 'Set the event description', value: 'description' },
      { label: 'Start Time', description: 'Set start date and time UTC', value: 'time' },
      { label: 'Active Duration (24h)', description: 'Set active duration in HH:MM (e.g. 02:00)', value: 'duration' },
      { label: 'Recurrence & Days', description: 'Set repeat frequency and days (e.g. Mon, Wed)', value: 'recurrence' },
      { label: `Mention @everyone (${event.ping_everyone ? 'ON' : 'OFF'})`, description: 'Toggle @everyone ping on embed posting', value: 'ping' },
      { label: 'Banner Image', description: 'Set image URL banner', value: 'banner' },
      { label: 'Max Participants', description: 'Set max capacity limit', value: 'capacity' },
      { label: 'Custom Roles', description: 'Define custom sign-up roles', value: 'roles' }
    ]);

  const publishBtn = new ButtonBuilder()
    .setCustomId(`event_publish_${eventId}`)
    .setLabel('Publish Event')
    .setStyle(ButtonStyle.Success)
    ;

  const cancelBtn = new ButtonBuilder()
    .setCustomId(`event_cancel_${eventId}`)
    .setLabel('Cancel')
    .setStyle(ButtonStyle.Danger)
    ;

  const row1 = new ActionRowBuilder().addComponents(selectMenu);
  const row2 = new ActionRowBuilder().addComponents(publishBtn, cancelBtn);

  await interaction.update({ embeds: [embed], components: [row1, row2] }).catch(() => null);
}

export async function handleEventButton(interaction) {
  const customId = interaction.customId;

  if (customId.startsWith('event_teamname_')) {
    const eventId = customId.slice('event_teamname_'.length);
    const event = eventInThisServer(interaction, eventId);
    if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });
    if ((event.tournament_format || '') !== '3v3' || (event.team_mode || 'random') !== 'fixed') {
      return interaction.reply({ content: 'Team names only apply to fixed-team 3v3 tournaments.', flags: MessageFlags.Ephemeral });
    }

    const existingP = getParticipants(eventId).find(p => String(p.user_id) === String(interaction.user.id));
    const modal = new ModalBuilder().setCustomId(`event_modal_teamname_${eventId}`).setTitle('Register your team name');
    const input = new TextInputBuilder()
      .setCustomId('team_name_input')
      .setLabel('Team name (all 3 players enter the same name)')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(30);
    if (existingP?.team_id) input.setValue(String(existingP.team_id).slice(0, 30));
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    return interaction.showModal(modal);
  } else if (customId.startsWith('event_healer_')) {
    const parts = customId.split('_');
    const isHealer = parseInt(parts[2], 10);
    const eventId = parts.slice(3).join('_');

    const event = eventInThisServer(interaction, eventId);
    if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });

    const existingHealerP = getParticipants(eventId).find(p => String(p.user_id) === String(interaction.user.id));
    // A forged or stale healer button must not create a registration: the
    // caller has to have signed up first, and their status checks stay as-is.
    if (!existingHealerP) {
      return interaction.reply({ content: 'Register for this event first, then choose healer or non-healer.', flags: MessageFlags.Ephemeral });
    }
    if (['completed', 'cancelled', 'deleted', 'paused'].includes(event.status)) {
      return interaction.update({
        content: 'This event is closed, so roles can no longer be changed.',
        components: []
      }).catch(() => null);
    }
    const bracketStarted = getTournamentMatches(eventId).some(m =>
      !(m.player_ids || []).every(p => String(p).toUpperCase().includes('BYE'))
    );
    if (existingHealerP?.role_confirmed || bracketStarted) {
      return interaction.update({
        content: 'Your role can no longer be changed after the host confirms roles or the bracket starts.',
        components: []
      }).catch(() => null);
    }

    await interaction.deferUpdate().catch(() => null);
    const regRes = registerParticipantTx(eventId, interaction.user.id, {
      username: existingHealerP?.username || interaction.user.displayName || interaction.user.username,
      discord_username: interaction.user.username,
      status: existingHealerP.status,
      role_selected: existingHealerP?.role_selected || null,
      team_id: existingHealerP?.team_id || null,
      is_healer: isHealer
    });
    if (!regRes.ok) {
      return interaction.editReply({ content: regRes.error, components: [] }).catch(() => null);
    }

    syncEventDiscordEmbed(interaction.client, eventId).catch(() => null);
    const roleTitle = isHealer ? '**Healer**' : '**Non-healer (DPS/tank)**';
    return interaction.editReply({
      content: `You are registered as **${roleTitle}** for **${event.title}**.`,
      components: []
    }).catch(() => null);
  } else if (customId.startsWith('event_publish_')) {
    const eventId = customId.slice('event_publish_'.length);
    const event = eventInThisServer(interaction, eventId);
    if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });

    if (event.leader_id !== interaction.user.id && !isEventStaff(interaction)) {
      return interaction.reply({ content: 'Only the event creator or server admins can publish this event.', flags: MessageFlags.Ephemeral });
    }
    if (!isStaged(event)) {
      return interaction.reply({ content: 'This event was already published or has ended.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferUpdate();
    updateEvent(eventId, { status: 'published', channel_id: interaction.channelId });

    let sentMsg;
    try {
      const embed = await buildEventEmbed(eventId, interaction.guild);
      const components = await buildEventComponents(eventId, interaction.guild);
      sentMsg = await interaction.channel.send({
        embeds: [embed],
        components,
        allowedMentions: { parse: [] },
        ...(event.ping_everyone ? { content: '@everyone', allowedMentions: { parse: ['everyone'] } } : {})
      });
    } catch (err) {
      console.warn(`[Events] Publishing ${eventId} failed: ${err.message}`);
      updateEvent(eventId, { status: 'cancelled' });
      return interaction.followUp({ content: 'The event could not be posted here. Check that I can send messages and embeds in this channel, then press Publish again.', flags: MessageFlags.Ephemeral });
    }
    updateEvent(eventId, { message_id: sentMsg.id });

    await handleAutoChannelCreation(interaction.client, { ...event, channel_id: interaction.channelId, message_id: sentMsg.id });

    await interaction.editReply({ content: 'Event posted to this channel.', embeds: [], components: [] });
  } else if (customId.startsWith('event_cancel_')) {
    const eventId = customId.slice('event_cancel_'.length);
    const event = eventInThisServer(interaction, eventId);
    if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });
    if (event.leader_id !== interaction.user.id && !isEventStaff(interaction)) {
      return interaction.reply({ content: 'Only the event creator or server admins can cancel this event.', flags: MessageFlags.Ephemeral });
    }
    // This button belongs to the creation wizard and must not cancel a live event.
    if (!isStaged(event)) {
      return interaction.reply({ content: 'This event is already published. Use /event manage to cancel it.', flags: MessageFlags.Ephemeral });
    }
    await interaction.update({ content: 'Event creation cancelled.', embeds: [], components: [] });
  } else if (customId.startsWith('event_form_')) {
    const eventId = customId.slice('event_form_'.length);
    await openCustomFormModal(interaction, eventId);
  } else if (customId.startsWith('event_giveaway_draw_')) {
    const eventId = customId.slice('event_giveaway_draw_'.length);
    const event = eventInThisServer(interaction, eventId);
    if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });

    if (event.leader_id !== interaction.user.id && !isEventStaff(interaction)) {
      return interaction.reply({ content: 'Only the giveaway creator or server admins can draw winners.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const drawn = await drawGiveawayWinners(interaction.client, eventId);
    if (!drawn.success) {
      return interaction.editReply({ content: drawn.error || 'No entries to draw from.' });
    }
    const winners = drawn.winners;

    const winnerListStr = winners.map(w => `**${w.username}** (<@${w.user_id}>)`).join('\n');
    await interaction.channel.send({
      content: `**Giveaway winners**\n\nEvent: **${event.title}**\nReward: **${event.reward || 'Prize'}**\n\n${winnerListStr}`.slice(0, 2000),
      allowedMentions: { parse: ['users'] }
    }).catch(() => null);

    return interaction.editReply({ content: `Drew ${winners.length} winner(s).` });
  } else if (customId.startsWith('event_tournament_matchmake_') || customId.startsWith('event_tournament_genmatches_')) {
    const prefix = customId.startsWith('event_tournament_matchmake_') ? 'event_tournament_matchmake_' : 'event_tournament_genmatches_';
    const eventId = customId.slice(prefix.length);
    const event = eventInThisServer(interaction, eventId);
    if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });

    const isJudge = isTournamentJudge(eventId, interaction.user.id);
    if (event.leader_id !== interaction.user.id && !isJudge && !isEventStaff(interaction)) {
      return interaction.reply({ content: 'Only the tournament creator, assigned judges, or admins can generate matches.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const res = await generateInitialTournamentMatches(interaction.client, eventId);
    if (res && res.error) {
      return interaction.editReply({ content: `${res.error}` });
    }

    return interaction.editReply({ content: `Matches generated for **${event.title}**.` });
  } else if (customId.startsWith('event_tournament_judge_')) {
    const eventId = customId.slice('event_tournament_judge_'.length);
    const event = eventInThisServer(interaction, eventId);
    if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });

    if (event.leader_id !== interaction.user.id && !isEventStaff(interaction)) {
      return interaction.reply({ content: 'Only the event creator or admins can assign judges.', flags: MessageFlags.Ephemeral });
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
  } else if (customId.startsWith('event_tournament_declare_')) {
    const eventId = customId.slice('event_tournament_declare_'.length);
    const event = eventInThisServer(interaction, eventId);
    if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });

    const isJudge = isTournamentJudge(eventId, interaction.user.id);
    if (event.leader_id !== interaction.user.id && !isJudge && !isEventStaff(interaction)) {
      return interaction.reply({ content: 'Only judges, event creator, or admins can declare winners.', flags: MessageFlags.Ephemeral });
    }

    const matches = getTournamentMatches(eventId);
    if (matches.length === 0) {
      return interaction.reply({ content: 'No matches yet. Generate matches first.', flags: MessageFlags.Ephemeral });
    }

    const matchOptions = matches.slice(0, 25).map(m => {
      const vs = m.player_ids.join(' vs ');
      const winnerNote = m.winner_id ? ` (Winner: ${m.winner_id})` : '';
      return {
        label: `Match #${m.match_number}: ${vs}`.slice(0, 100),
        value: `match_pick_${eventId}_${m.id}`,
        description: `Select to declare winner for Match #${m.match_number}${winnerNote}`.slice(0, 100)
      };
    });

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(`event_declare_match_select_${eventId}`)
      .setPlaceholder('Select match to declare winner...')
      .addOptions(matchOptions);

    const row = new ActionRowBuilder().addComponents(selectMenu);
    return interaction.reply({ content: 'Select a match to declare a winner:', components: [row], flags: MessageFlags.Ephemeral });
  } else if (customId.startsWith('event_tournament_podium_')) {
    const eventId = customId.slice('event_tournament_podium_'.length);
    const event = eventInThisServer(interaction, eventId);
    if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });

    const isJudge = isTournamentJudge(eventId, interaction.user.id);
    if (event.leader_id !== interaction.user.id && !isJudge && !isEventStaff(interaction)) {
      return interaction.reply({ content: 'Only judges, event creator, or admins can set tournament podium standings.', flags: MessageFlags.Ephemeral });
    }

    const modal = new ModalBuilder()
      .setCustomId(`event_modal_podium_${eventId}`)
      .setTitle('Set Tournament Podium Standings');

    const firstInput = new TextInputBuilder()
      .setCustomId('podium_1st')
      .setLabel('1st place (in-game name or team)')
      .setPlaceholder('Enter 1st place winner name/IGN')
      .setValue(String(event.podium?.['1st'] || '').slice(0, 100))
      .setMaxLength(100)
      .setStyle(TextInputStyle.Short)
      .setRequired(true);

    const secondInput = new TextInputBuilder()
      .setCustomId('podium_2nd')
      .setLabel('2nd place (in-game name or team)')
      .setPlaceholder('Enter 2nd place runner-up name/IGN')
      .setValue(String(event.podium?.['2nd'] || '').slice(0, 100))
      .setMaxLength(100)
      .setStyle(TextInputStyle.Short)
      .setRequired(false);

    const thirdInput = new TextInputBuilder()
      .setCustomId('podium_3rd')
      .setLabel('3rd place (in-game name or team)')
      .setPlaceholder('Enter 3rd place winner name/IGN')
      .setValue(String(event.podium?.['3rd'] || '').slice(0, 100))
      .setMaxLength(100)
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
  const selectedVal = interaction.values[0];
  const matchId = selectedVal.slice(`match_pick_${eventId}_`.length);

  const event = eventInThisServer(interaction, eventId);
  if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });

  const isJudge = isTournamentJudge(eventId, interaction.user.id);
  const isLeader = event.leader_id === interaction.user.id;
  const isStaff = isEventStaff(interaction);
  if (!isLeader && !isJudge && !isStaff) {
    return interaction.reply({ content: 'Only judges, event creator, or admins can select matches to declare winners.', flags: MessageFlags.Ephemeral });
  }

  const matches = getTournamentMatches(eventId);
  const match = matches.find(m => m.id === matchId);
  if (!match) return interaction.reply({ content: 'Match not found.', flags: MessageFlags.Ephemeral });

  const winnerOptions = match.player_ids.map(p => {
    const playerId = String(p).split('§')[0];
    return {
      label: `${p}`.slice(0, 100),
      value: `sw:${match.id}:${playerId}`
    };
  });

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(`event_set_winner_select_${eventId}`)
    .setPlaceholder(`Choose winner for Match #${match.match_number}...`)
    .addOptions(winnerOptions);

  const row = new ActionRowBuilder().addComponents(selectMenu);
  return interaction.update({ content: `**Choose the winner of match ${match.match_number}:** ${match.player_ids.join(' vs ')}`, components: [row] });
}

export async function handleTournamentSetWinnerSelect(interaction) {
  const eventId = interaction.customId.slice('event_set_winner_select_'.length);
  const selectedVal = interaction.values[0];
  const parts = selectedVal.split(':');
  const matchId = parts[1];
  const playerId = parts[2];

  const event = eventInThisServer(interaction, eventId);
  if (!event) return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });

  const isJudge = isTournamentJudge(eventId, interaction.user.id);
  const isLeader = event.leader_id === interaction.user.id;
  const isStaff = isEventStaff(interaction);
  if (!isLeader && !isJudge && !isStaff) {
    return interaction.reply({ content: 'Only judges, event creator, or admins can set match winners.', flags: MessageFlags.Ephemeral });
  }

  const matches = getTournamentMatches(eventId);
  const match = matches.find(m => m.id === matchId);
  if (!match) return interaction.reply({ content: 'Match not found.', flags: MessageFlags.Ephemeral });

  const winnerKey = match.player_ids.find(p => String(p).split('§')[0] === playerId);
  if (!winnerKey) return interaction.reply({ content: 'Player not found in match.', flags: MessageFlags.Ephemeral });

  if (event.status === 'completed') {
    return interaction.reply({ content: 'This tournament is already completed.', flags: MessageFlags.Ephemeral });
  }
  if (match.status === 'completed') {
    return interaction.reply({ content: 'This match already has a winner. Re-open it first to change the result.', flags: MessageFlags.Ephemeral });
  }
  if (match.cooldown_until && match.cooldown_until > Date.now()) {
    return interaction.reply({ content: `This match is on cooldown until <t:${Math.floor(match.cooldown_until / 1000)}:t>.`, flags: MessageFlags.Ephemeral });
  }

  await interaction.deferUpdate();
  const result = await setAndAdvanceMatchWinner(interaction.client, eventId, matchId, winnerKey, interaction.user.username || interaction.user.id);
  if (result?.success === false) {
    return interaction.editReply({ content: result.error, components: [] });
  }
  try {
    logEventAction(eventId, { id: interaction.user.id, name: interaction.user.username }, 'match_winner',
      `${winnerKey.split('§')[1] || winnerKey} won match ${match.match_number}`);
  } catch {}
  await syncEventDiscordEmbed(interaction.client, eventId);

  return interaction.editReply({ content: `${winnerKey.split('§')[1] || winnerKey} won match ${match.match_number}. Bracket updated.`, components: [] });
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




export async function handleEventRoleSelect(interaction) {
  const eventId = interaction.customId.slice('event_role_select_'.length);
  const selected = interaction.values[0];

  let statusChoice = selected;
  let role_selected = null;

  if (selected.startsWith('register_')) {
    statusChoice = 'accepted';
    role_selected = selected.slice('register_'.length);
  }

  await processSignup(interaction, eventId, statusChoice, role_selected);
}


async function processSignup(interaction, eventId, statusChoice, roleSelected, customIgn = null) {
  if (!eventInThisServer(interaction, eventId)) {
    const body = { content: 'Event not found.' };
    return interaction.deferred ? interaction.editReply(body) : interaction.reply({ ...body, flags: MessageFlags.Ephemeral });
  }

  const userProfile = getProfile(interaction.user.id);
  const effectiveIgn = customIgn || userProfile?.game_username?.trim();

  if (!effectiveIgn && statusChoice !== 'absent') {
    return showIgnModalForEvent(interaction, eventId, statusChoice, roleSelected);
  }

  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
  }

  const replyEphemeral = async (payload) => {
    const body = typeof payload === 'string' ? { content: payload } : payload;
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(body).catch(async () => {
        await interaction.followUp({ ...body, flags: MessageFlags.Ephemeral }).catch(() => null);
      });
    } else {
      await interaction.reply({ ...body, flags: MessageFlags.Ephemeral }).catch(async () => {
        await interaction.followUp({ ...body, flags: MessageFlags.Ephemeral }).catch(() => null);
      });
    }
  };

  const participantName = effectiveIgn || interaction.user.displayName || interaction.user.username;
  const result = registerParticipantTx(eventId, interaction.user.id, {
    username: participantName,
    discord_username: interaction.user.username,
    ign: effectiveIgn || '',
    status: statusChoice,
    role_selected: roleSelected
  });

  if (!result.ok) {
    return replyEphemeral(result.error);
  }

  const { event, status: finalStatus, approval_status: approvalStatus, promoted, existing } = result;

  if (promoted && event.auto_role_id && (promoted.approval_status || 'approved') === 'approved') {
    handleAutoRoleAssignment(interaction.guildId, promoted.user_id, event.auto_role_id, true);
  }

  if (event.auto_role_id) {
    if (finalStatus === 'accepted' && approvalStatus === 'approved') {
      handleAutoRoleAssignment(interaction.guildId, interaction.user.id, event.auto_role_id, true);
    } else {
      handleAutoRoleAssignment(interaction.guildId, interaction.user.id, event.auto_role_id, false);
    }
  }

  await syncEventDiscordEmbed(interaction.client, eventId);

  if (event.tournament_format === '3v3' && finalStatus === 'accepted') {
    const isFixedMode = (event.team_mode || 'random') === 'fixed';
    const buttons = [];
    if (isFixedMode) {
      buttons.push(new ButtonBuilder()
        .setCustomId(`event_teamname_${eventId}`)
        .setLabel(existing?.team_id ? `Team: ${String(existing.team_id).slice(0, 26)}` : 'Set Team Name')
        .setStyle(ButtonStyle.Primary));
    }
    buttons.push(new ButtonBuilder()
      .setCustomId(`event_healer_1_${eventId}`)
      .setLabel('Healer')
      .setStyle(ButtonStyle.Primary));
    buttons.push(new ButtonBuilder()
      .setCustomId(`event_healer_0_${eventId}`)
      .setLabel('Non-Healer (DPS/Tank)')
      .setStyle(ButtonStyle.Secondary));

    const row = new ActionRowBuilder().addComponents(...buttons);

    const healerMsg = isFixedMode
      ? `Registered for ${event.title} (fixed teams).\n\nEnter your **team name** — all 3 teammates must enter the exact same name. Then mark whether you play as a **Healer** (max 1 healer per team).`
      : `Registered for ${event.title}.\n\nAre you participating as a **Healer** in this tournament?`;
    return replyEphemeral({ content: healerMsg, components: [row] });
  }

  let msg = 'Registration updated.';
  if (finalStatus === 'waitlist') {
    msg = roleSelected
      ? `⏳ **${roleSelected} is full or event capacity reached!** You've been added to the waitlist.`
      : '**Event capacity reached.** You have been added to the waitlist.';
  } else if (approvalStatus === 'pending') {
    msg = '**Sign-up submitted.** Your registration is pending host approval.';
  }

  return replyEphemeral(msg);
}

async function openCustomFormModal(interaction, eventId) {
  const customFields = getCustomFields(eventId);
  if (customFields.length === 0) {
    return interaction.reply({ content: 'This event has no custom registration fields.', flags: MessageFlags.Ephemeral });
  }

  const userResponses = getFormResponsesForUser(eventId, interaction.user.id);
  const responseMap = {};
  for (const r of userResponses) responseMap[r.field_id] = r.response_value;

  const modal = new ModalBuilder()
    .setCustomId(`event_modal_customform_${eventId}`)
    .setTitle('Event Registration Form');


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
  if (!eventInThisServer(interaction, eventId)) {
    return interaction.reply({ content: 'Event not found.', flags: MessageFlags.Ephemeral });
  }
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
    } catch {}
  }

  await interaction.reply({ content: 'Registration form submitted.', flags: MessageFlags.Ephemeral });
}
