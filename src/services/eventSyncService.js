import _discordPkg from 'discord.js';
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelType } = _discordPkg;
import { getEvent, updateEvent, getParticipants, getTemplate, getCustomFields, createTournamentMatch, getTournamentMatches, updateMatchWinner, cancelTournamentMatch, clearTournamentMatches, clearTournamentMatchesFromRound, clearPlacementMatches, resetMatchWinner, updateParticipantPlacement, updateParticipantStatus, claimRoundAdvance, releaseRoundClaims } from '../database/eventsDb.js';
import { getEventRoles } from '../database/eventRolesDb.js';
import { getClientInstance } from '../utils/clientInstance.js';
import { isImageEmoji, ensureGuildEmoji } from '../utils/emojiManager.js';
import { getProfile } from '../database/db.js';
import { accumulateEntries, rankEntries } from './tournamentRanking.js';
import { seededShuffle, hashSeed } from '../utils/shuffle.js';
import { queueDiscordSync } from './discordSyncQueue.js';

/**
 * Resolves a participant's In-Game Name (IGN) from their profile if available.
 */
function getParticipantDisplayName(p) {
  if (!p) return 'Member';
  try {
    const profile = getProfile(p.user_id);
    if (profile && profile.game_username && profile.game_username.trim()) {
      return profile.game_username.trim();
    }
  } catch (_) {}
  return p.username || 'Member';
}

/**
 * Builds the canonical compound player key: "userId§discordName§IGN".
 * IGN comes from the profile's game_username, falling back to the stored
 * username. Every entity key in a bracket — solo or team member — is built
 * here, so the user id is always recoverable from a key.
 */
function makeParticipantKey(participant) {
  let ign = '';
  try {
    ign = (getProfile(participant.user_id)?.game_username || '').trim();
  } catch (_) {}
  if (!ign) ign = participant.username || `User ${participant.user_id}`;
  const discordName = participant.username || `User ${participant.user_id}`;
  return `${participant.user_id}§${discordName}§${ign}`;
}

/**
 * Formats compound player keys ("userId§discordName§ign") or raw IDs into clean Discord mentions.
 */
function formatPlayerKey(pKey, useMention = true) {
  if (!pKey) return 'N/A';
  if (String(pKey).includes('BYE')) return 'BYE (Auto-Advance)';

  // Team entities are member keys joined with "|" — render each member so a
  // 3v3 row shows three mentions instead of one unresolvable blob.
  if (String(pKey).includes('|')) {
    return String(pKey)
      .split('|')
      .map(part => part.trim())
      .filter(Boolean)
      .map(part => formatPlayerKey(part, useMention))
      .join(useMention ? ' ' : ' + ');
  }

  if (String(pKey).includes('§')) {
    const parts = String(pKey).split('§');
    const userId = parts[0];
    const discordName = parts[1] || '';
    const ign = parts[2] || discordName;

    if (userId && /^\d{17,20}$/.test(userId)) {
      return useMention ? `<@${userId}>` : `${ign} (@${discordName})`;
    }
    return ign || discordName || userId;
  }

  if (/^\d{17,20}$/.test(String(pKey))) {
    return useMention ? `<@${pKey}>` : `<@${pKey}>`;
  }

  return String(pKey);
}

/**
 * Formats a timestamp to UTC format with Day first (DD Mon YYYY HH:MM UTC)
 */
function formatUtcTime(timestamp) {
  if (!timestamp) return 'TBD';
  const date = new Date(Number(timestamp) || timestamp);
  if (isNaN(date.getTime())) return 'TBD';
  const year = date.getUTCFullYear();
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthStr = monthNames[date.getUTCMonth()];
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${day} ${monthStr} ${year} ${hours}:${minutes} UTC`;
}

function buildEventTimeString(event) {
  const startTime = event.start_time || event.timestamp;
  const startMs = Number(startTime);
  if (!startMs || isNaN(startMs)) {
    return '📅 **Start:** *TBD*';
  }
  const startSec = Math.floor(startMs / 1000);
  let timeStr = `📅 **Start:** <t:${startSec}:F> (<t:${startSec}:R>)\n⏱️ **UTC:** \`${formatUtcTime(startMs)}\``;

  const endMs = Number(event.end_time);
  if (endMs && !isNaN(endMs)) {
    const endSec = Math.floor(endMs / 1000);
    timeStr += `\n🏁 **End:** <t:${endSec}:F> (<t:${endSec}:R>)\n⏱️ **UTC:** \`${formatUtcTime(endMs)}\``;
  }
  return timeStr;
}

/**
 * Builds the unified Discord Embed for an Event.
 * @param {string} eventId
 * @param {import('discord.js').Guild|null} [guild]
 */
export async function buildEventEmbed(eventId, guild = null) {
  const event = getEvent(eventId);
  if (!event) return new EmbedBuilder().setTitle('Event Not Found').setColor('#ED4245');

  const participants = getParticipants(eventId);
  const customFields = getCustomFields(eventId);
  const eventRoles = getEventRoles(eventId);

  if (event.event_type === 'giveaway') {
    const embed = new EmbedBuilder()
      .setTitle(`🎉 Giveaway: ${event.title}`)
      .setDescription(event.description || '*No description provided.*')
      .setColor(event.embed_color || '#F1C40F')
      .setFooter({ text: `Giveaway ID: ${eventId}` });

    if (event.banner_url && event.banner_url.startsWith('http')) {
      embed.setImage(event.banner_url);
    }

    embed.addFields(
      { name: '🎁 Reward', value: event.reward || '*To be announced*', inline: true },
      { name: '👑 Host', value: `<@${event.leader_id}>`, inline: true },
      { name: '🏆 Max Winners', value: `${event.winner_count || 1}`, inline: true },
      { name: '📅 Date & Time', value: buildEventTimeString(event), inline: false }
    );

    const accepted = participants.filter(p => p.status === 'accepted');
    embed.addFields({
      name: `🎟️ Registered Entries (${accepted.length})`,
      value: accepted.length > 0 ? accepted.map(p => `• <@${p.user_id}>`).slice(0, 30).join('\n') + (accepted.length > 30 ? `\n*...and ${accepted.length - 30} more*` : '') : '*No entries yet. Click Enter Giveaway below!*',
      inline: false
    });

    if (event.winners && event.winners.length > 0) {
      embed.addFields({
        name: '🎊 Winner(s)',
        value: event.winners.map(w => `🏆 **${w.username || w}**`).join('\n'),
        inline: false
      });
    }

    return embed;
  }

  if (event.event_type === 'tournament') {
    const embed = new EmbedBuilder()
      .setTitle(`⚔️ Tournament (${event.tournament_format || '1v1'}): ${event.title}`)
      .setDescription(event.description || '*No description provided.*')
      .setColor(event.embed_color || '#E74C3C')
      .setFooter({ text: `Tournament ID: ${eventId}` });

    if (event.banner_url && event.banner_url.startsWith('http')) {
      embed.setImage(event.banner_url);
    }

    const { getTournamentJudges, getTournamentMatches } = await import('../database/eventsDb.js');
    const judges = getTournamentJudges(eventId);
    const matches = getTournamentMatches(eventId);

    const judgesStr = judges.length > 0 ? judges.map(j => `<@${j}>`).join(', ') : '*None assigned yet*';

    embed.addFields(
      { name: '🎁 Reward', value: event.reward || '*Championship Prize*', inline: true },
      { name: '👑 Host', value: `<@${event.leader_id}>`, inline: true },
      { name: '🎮 Format', value: `\`${event.tournament_format || '1v1'}\``, inline: true },
      { name: '📅 Date & Time', value: buildEventTimeString(event), inline: false },
      { name: '⚖️ Judges', value: judgesStr, inline: false }
    );

    const accepted = participants.filter(p => p.status === 'accepted');
    embed.addFields({
      name: `👥 Registered Players (${accepted.length})`,
      value: accepted.length > 0 ? accepted.map(p => `⚔️ <@${p.user_id}>`).slice(0, 30).join('\n') + (accepted.length > 30 ? `\n*...and ${accepted.length - 30} more*` : '') : '*No players registered yet. Click Register below!*',
      inline: false
    });

    if (matches.length > 0) {
      // Placement (deadlock-resolution) deciders are NOT bracket rounds — they
      // only settle a tied position between 2 players. They must never inflate
      // the reported round / active-round status, so they are separated here.
      const placementMatches = matches.filter(m => m.is_placement_match === 1);
      const bracketMatches = matches.filter(m => m.is_placement_match !== 1);

      // Group by round
      const roundMap = {};
      bracketMatches.forEach(m => {
        const r = m.round || 1;
        if (!roundMap[r]) roundMap[r] = [];
        roundMap[r].push(m);
      });
      const rounds = Object.keys(roundMap).map(Number).sort((a, b) => a - b);
      const maxRound = rounds[rounds.length - 1];

      let matchText = '';
      if (bracketMatches.length <= 8) {
        // Full match listing for smaller brackets
        for (const m of bracketMatches) {
          const pStr = (m.player_ids || []).map(p => formatPlayerKey(p)).join(' vs ');
          const winnerStr = m.winner_id ? ` 🏆 **Winner:** ${formatPlayerKey(m.winner_id)}` : ' *(In progress)*';
          matchText += `**Match #${m.match_number}:** ${pStr}${winnerStr}\n`;
        }
      } else {
        // Summarized view for large brackets (up to 100+ players) to stay cleanly under Discord's 1024 character limit
        const activeRound = rounds.find(r => roundMap[r].some(m => m.status === 'pending')) || maxRound;
        const activeMatches = roundMap[activeRound];
        const pendingCount = activeMatches.filter(m => m.status === 'pending').length;
        const doneCount = activeMatches.filter(m => m.status === 'completed' || m.status === 'cancelled').length;

        matchText += `📊 **Round ${activeRound} Status:** ${doneCount}/${activeMatches.length} completed (${pendingCount} pending)\n\n`;
        const previewMs = activeMatches.slice(0, 5);
        for (const m of previewMs) {
          const pStr = (m.player_ids || []).map(p => formatPlayerKey(p)).join(' vs ');
          const winnerStr = m.winner_id ? ` 🏆 ${formatPlayerKey(m.winner_id)}` : ' *(Pending)*';
          matchText += `• **Match #${m.match_number}:** ${pStr}${winnerStr}\n`;
        }
        if (activeMatches.length > 5) {
          matchText += `*...and ${activeMatches.length - 5} more matches in Round ${activeRound}.*\n`;
        }
        const dashboardUrl = process.env.DASHBOARD_URL || 'https://moonstomper.wisp.uno';
        matchText += `\n📋 **[View Full Interactive Bracket Tree on Dashboard](${dashboardUrl}/tournament/${eventId})**`;
      }

      if (placementMatches.length > 0) {
        matchText += `\n🎖️ **Standings Deciders** *(no lives consumed — tied position only)*:\n`;
        for (const m of placementMatches) {
          const pStr = (m.player_ids || []).map(p => formatPlayerKey(p)).join(' vs ');
          const winnerStr = m.winner_id ? ` 🏆 **Winner:** ${formatPlayerKey(m.winner_id)}` : ' *(In progress)*';
          matchText += `• **Match #${m.match_number}:** ${pStr}${winnerStr}\n`;
        }
      }

      embed.addFields({
        name: '⚔️ Match Bracket',
        value: matchText.slice(0, 1024) || '*No matches generated yet.*',
        inline: false
      });
    }

    if (event.podium) {
      let podiumData = {};
      try {
        podiumData = typeof event.podium === 'string' ? JSON.parse(event.podium) : event.podium;
      } catch (_) {}

      if (podiumData && Object.keys(podiumData).length > 0) {
        let podiumStr = '';
        if (podiumData['1st']) podiumStr += `🥇 **1st Place:** ${formatPlayerKey(podiumData['1st'])}\n`;
        if (podiumData['2nd']) podiumStr += `🥈 **2nd Place:** ${formatPlayerKey(podiumData['2nd'])}\n`;
        if (podiumData['3rd']) podiumStr += `🥉 **3rd Place:** ${formatPlayerKey(podiumData['3rd'])}\n`;
        if (podiumStr) {
          embed.addFields({ name: '🏆 Final Podium Standings', value: podiumStr, inline: false });
        }
      }
    }

    return embed;
  }

  const embed = new EmbedBuilder()
    .setTitle(event.title)
    .setDescription(event.description || '*No description provided.*')
    .setColor(event.embed_color || '#5865F2')
    .setFooter({ text: `Event ID: ${eventId}` });

  if (event.banner_url && event.banner_url.startsWith('http')) {
    embed.setImage(event.banner_url);
  }

  // Timing Information - Display with Discord dynamic timestamp tags + UTC
  embed.addFields({ name: '📅 Date & Time', value: buildEventTimeString(event), inline: false });

  // Registration Window & Capacity Status
  const now = Date.now();
  let statusStr = '';
  if (event.status === 'paused') {
    statusStr = `⏸️ Event Paused (On Hold)`;
  } else if (event.reg_open_time && now < event.reg_open_time) {
    statusStr = `🔒 Signups open at ${formatUtcTime(event.reg_open_time)}`;
  } else if (event.reg_close_time && now > event.reg_close_time) {
    statusStr = `🔒 Signups closed`;
  } else {
    statusStr = `🟢 Signups Open`;
  }

  const accepted = participants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved');
  const waitlist = participants.filter(p => p.status === 'waitlist');
  const pending = participants.filter(p => (p.approval_status || 'approved') === 'pending');
  const tentative = participants.filter(p => p.status === 'tentative');
  const late = participants.filter(p => p.status === 'late');
  const absent = participants.filter(p => p.status === 'absent');

  let capStr = '';
  if (event.max_participants > 0) {
    capStr = ` (${accepted.length}/${event.max_participants})`;
  }

  embed.addFields({ 
    name: 'Registration Status', 
    value: `${statusStr}${capStr}${waitlist.length > 0 ? ` | ⏳ Waitlist: ${waitlist.length}` : ''}${event.require_approval ? ` | 🛡️ Approval Required` : ''}`, 
    inline: false 
  });

  // Custom Fields Note
  if (customFields.length > 0) {
    embed.addFields({ 
      name: '📋 Custom Form', 
      value: `This event requires ${customFields.length} custom field response(s). Click **Register** below to fill them out.`,
      inline: false
    });
  }

  // ── Role-Based Participant Layout ──────────────────────────────────────────
  if (eventRoles.length > 0) {
    // Resolve image-based role emojis to real Discord server emojis in parallel
    const resolvedEmojis = await Promise.all(
      eventRoles.map(async (role) => {
        if (role.emoji && isImageEmoji(role.emoji) && guild) {
          const slug = `${role.name}_${Buffer.from(role.emoji).toString('base64').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`;
          return ensureGuildEmoji(guild, role.emoji, slug);
        }
        return null;
      })
    );

    for (let idx = 0; idx < eventRoles.length; idx++) {
      const role = eventRoles[idx];
      let emojiStr = '🎭';

      if (resolvedEmojis[idx]) {
        emojiStr = `<:${resolvedEmojis[idx].name}:${resolvedEmojis[idx].id}>`;
      } else if (role.emoji) {
        if (!isImageEmoji(role.emoji)) {
          emojiStr = role.emoji;
        } else {
          emojiStr = '🎭';
        }
      }

      const roleParticipants = accepted.filter(p => p.role_selected === role.name);
      const slotStr = role.max_slots > 0 ? `${roleParticipants.length}/${role.max_slots}` : `${roleParticipants.length}`;
      const fieldName = `${emojiStr} ${role.name} (${slotStr})`;
      const fieldValue = roleParticipants.length > 0
        ? roleParticipants.map(p => `✅ ${getParticipantDisplayName(p)}`).join('\n')
        : '*No one registered yet*';
      embed.addFields({ name: fieldName, value: fieldValue.slice(0, 1024), inline: true });
    }
    const unassigned = accepted.filter(p => !p.role_selected || !eventRoles.some(r => r.name === p.role_selected));
    if (unassigned.length > 0) {
      embed.addFields({ name: `✅ Accepted (${unassigned.length})`, value: unassigned.map(p => `✅ ${getParticipantDisplayName(p)}`).join('\n').slice(0, 1024), inline: true });
    }
  } else if (event.template_id) {
    const template = getTemplate(event.template_id);
    if (template && template.roles && template.roles.length > 0) {
      for (const role of template.roles) {
        const roleParticipants = accepted.filter(p => p.role_selected === role.name);
        const name = role.max > 0 ? `${role.name} (${roleParticipants.length}/${role.max})` : `${role.name} (${roleParticipants.length})`;
        const value = roleParticipants.length > 0 ? roleParticipants.map(p => `✅ ${getParticipantDisplayName(p)}`).join('\n') : '*None*';
        embed.addFields({ name, value, inline: true });
      }
    }
  } else {
    let acceptedStr = accepted.length > 0 ? accepted.map(p => `✅ ${getParticipantDisplayName(p)}`).join('\n') : '*None*';
    embed.addFields({ name: `Accepted (${accepted.length})`, value: acceptedStr, inline: true });
  }

  if (pending.length > 0) {
    embed.addFields({ name: `Pending Approval (${pending.length})`, value: pending.map(p => `⏳ ${getParticipantDisplayName(p)}`).join('\n'), inline: true });
  }
  if (waitlist.length > 0) {
    embed.addFields({ name: `Waitlist (${waitlist.length})`, value: waitlist.map(p => `⏱️ ${getParticipantDisplayName(p)}`).join('\n'), inline: true });
  }

  embed.addFields(
    { name: `Tentative (${tentative.length})`, value: tentative.length > 0 ? tentative.map(p => `❔ ${getParticipantDisplayName(p)}`).join('\n') : '*None*', inline: false },
    { name: `Late (${late.length})`, value: late.length > 0 ? late.map(p => `⏰ ${getParticipantDisplayName(p)}`).join('\n') : '*None*', inline: false },
    { name: `Absent (${absent.length})`, value: absent.length > 0 ? absent.map(p => `❌ ${getParticipantDisplayName(p)}`).join('\n') : '*None*', inline: false }
  );

  return embed;
}

/**
 * Builds Action Component Rows for an Event announcement message.
 * Async because image-based role emojis are uploaded to the server on demand.
 *
 * @param {string} eventId
 * @param {import('discord.js').Guild|null} [guild]  Provide when available to enable image emoji upload.
 */
export async function buildEventComponents(eventId, guild) {
  const event = getEvent(eventId);
  if (!event) return [];

  const rows = [];
  const now = Date.now();
  const isPaused = event.status === 'paused';
  const isClosed = isPaused || !!((event.reg_close_time && now > event.reg_close_time) || (event.reg_open_time && now < event.reg_open_time));

  if (event.event_type === 'giveaway') {
    const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`event_signup_accepted_${eventId}`).setLabel('Enter Giveaway').setStyle(ButtonStyle.Success).setEmoji('🎉').setDisabled(isClosed),
      new ButtonBuilder().setCustomId(`event_signup_absent_${eventId}`).setLabel('Leave Giveaway').setStyle(ButtonStyle.Danger).setEmoji('❌').setDisabled(isClosed),
      new ButtonBuilder().setCustomId(`event_giveaway_draw_${eventId}`).setLabel('Pick Winners').setStyle(ButtonStyle.Primary).setEmoji('🎲')
    );
    return [row1];
  }

  if (event.event_type === 'tournament') {
    const dashboardUrl = process.env.DASHBOARD_URL || 'https://moonstomper.wisp.uno';
    const tournamentPageUrl = `${dashboardUrl}/tournament/${eventId}`;

    const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`event_signup_accepted_${eventId}`).setLabel('Register Tournament').setStyle(ButtonStyle.Success).setEmoji('⚔️').setDisabled(isClosed),
      new ButtonBuilder().setCustomId(`event_signup_absent_${eventId}`).setLabel('Leave Tournament').setStyle(ButtonStyle.Danger).setEmoji('❌').setDisabled(isClosed),
      new ButtonBuilder().setLabel('Match History / Bracket').setStyle(ButtonStyle.Link).setURL(tournamentPageUrl).setEmoji('📋')
    );
    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`event_tournament_matchmake_${eventId}`).setLabel('Generate Matches').setStyle(ButtonStyle.Primary).setEmoji('🔀'),
      new ButtonBuilder().setCustomId(`event_tournament_judge_${eventId}`).setLabel('Assign Judge').setStyle(ButtonStyle.Secondary).setEmoji('⚖️'),
      new ButtonBuilder().setCustomId(`event_tournament_declare_${eventId}`).setLabel('Declare Match Winner').setStyle(ButtonStyle.Success).setEmoji('🏆'),
      new ButtonBuilder().setCustomId(`event_tournament_podium_${eventId}`).setLabel('Set Podium (1st/2nd/3rd)').setStyle(ButtonStyle.Secondary).setEmoji('🥇')
    );
    return [row1, row2];
  }

  const eventRoles = getEventRoles(eventId);
  const customFields = getCustomFields(eventId);

  const hasCustomRoles = eventRoles.length > 0 || (event.template_id && getTemplate(event.template_id)?.roles?.length > 0);

  // ── Role-based registration select menu ──────────────────────────────────
  if (eventRoles.length > 0) {
    const participants = getParticipants(eventId);

    // Resolve image-based role emojis to real Discord server emojis in parallel
    const resolvedEmojis = await Promise.all(
      eventRoles.map(async (role) => {
        if (role.emoji && isImageEmoji(role.emoji) && guild) {
          // Use a slug based on role name + partial hash of the image URL for uniqueness
          const slug = `${role.name}_${Buffer.from(role.emoji).toString('base64').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`;
          return ensureGuildEmoji(guild, role.emoji, slug);
        }
        return null; // Unicode emoji or empty — handled below
      })
    );

    const roleOptions = eventRoles.map((role, idx) => {
      const taken = participants.filter(p => p.status === 'accepted' && p.role_selected === role.name).length;
      const isFull = role.max_slots > 0 && taken >= role.max_slots;
      const label = isFull
        ? `${role.name} (Full)`
        : role.max_slots > 0 ? `${role.name} (${taken}/${role.max_slots})` : role.name;
      const opt = { label: label.slice(0, 100), value: `register_${role.name}` };
      if (resolvedEmojis[idx]) {
        // Uploaded Discord emoji — use { id, name } object
        opt.emoji = resolvedEmojis[idx];
      } else if (role.emoji && !isImageEmoji(role.emoji)) {
        // Standard Unicode emoji — pass as-is
        opt.emoji = role.emoji;
      }
      // Image emoji that failed to upload → no emoji field (graceful degradation)
      return opt;
    });

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(`event_role_select_${eventId}`)
      .setPlaceholder(isClosed ? 'Signups are closed...' : 'Select your role to register...')
      .setDisabled(isClosed)
      .addOptions(roleOptions.slice(0, 25));
    rows.push(new ActionRowBuilder().addComponents(selectMenu));
  } else if (event.template_id) {
    // Legacy template select menu
    const template = getTemplate(event.template_id);
    if (template && template.roles && template.roles.length > 0) {
      const selectMenu = new StringSelectMenuBuilder()
        .setCustomId(`event_signup_select_${eventId}`)
        .setPlaceholder(isClosed ? 'Signups are closed...' : 'Select your role to sign up...')
        .setDisabled(isClosed)
        .addOptions(
          ...template.roles.map((r) => ({ label: r.name, value: `accepted_${r.name}`, emoji: '✅' })).slice(0, 25)
        );
      rows.push(new ActionRowBuilder().addComponents(selectMenu));
    }
  } else {
    // Standard Register button
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`event_signup_accepted_${eventId}`).setLabel('Register').setStyle(ButtonStyle.Success).setEmoji('✅').setDisabled(isClosed)
    ));
  }

  // Row 2: Status Buttons (Tentative, Late, Decline), Custom Form, Check-In & Check Roster link
  const row2Components = [
    new ButtonBuilder().setCustomId(`event_signup_tentative_${eventId}`).setLabel('Tentative').setStyle(ButtonStyle.Secondary).setEmoji('自由').setDisabled(isClosed),
    new ButtonBuilder().setCustomId(`event_signup_late_${eventId}`).setLabel('Late').setStyle(ButtonStyle.Primary).setEmoji('⏰').setDisabled(isClosed),
    new ButtonBuilder().setCustomId(`event_signup_absent_${eventId}`).setLabel('Decline').setStyle(ButtonStyle.Danger).setEmoji('❌').setDisabled(isClosed)
  ];
  // Fix emoji for Tentative
  row2Components[0].setEmoji('❔');

  if (customFields.length > 0) {
    row2Components.push(
      new ButtonBuilder()
        .setCustomId(`event_form_${eventId}`)
        .setLabel('Fill Registration Form')
        .setStyle(ButtonStyle.Primary)
        .setEmoji('📝')
        .setDisabled(isClosed)
    );
  }

  const dashboardUrl = process.env.DASHBOARD_URL || 'https://moonstomper.wisp.uno';
  const rosterUrl = `${dashboardUrl}/roster/${eventId}`;

  row2Components.push(
    new ButtonBuilder()
      .setLabel('Check Roster')
      .setStyle(ButtonStyle.Link)
      .setURL(rosterUrl)
      .setEmoji('📋')
  );

  if (row2Components.length > 0) {
    if (row2Components.length <= 5) {
      rows.push(new ActionRowBuilder().addComponents(...row2Components));
    } else {
      rows.push(new ActionRowBuilder().addComponents(...row2Components.slice(0, 3)));
      rows.push(new ActionRowBuilder().addComponents(...row2Components.slice(3)));
    }
  }

  return rows;
}

/**
 * Non-critical, queued form of syncEventDiscordEmbed. The embed is a mirror of
 * event state already committed in the DB, so route handlers should call this
 * and return immediately instead of awaiting the Discord edit. Coalesced per
 * event: a burst of edits collapses into one render of the latest state, keyed
 * so an in-flight render never swallows a newer one (the queue re-keys on
 * dequeue). Ordered per event via the `event:<id>` lane.
 */
export function queueEventEmbedSync(client, eventId) {
  return queueDiscordSync(
    `event:${eventId}`,
    'event-embed',
    async () => { await syncEventDiscordEmbed(client, eventId); },
    { key: `event-embed:${eventId}` }
  );
}

/**
 * Synchronizes the Discord Embed message in real-time when event details change.
 */
export async function syncEventDiscordEmbed(client, eventId) {
  const clientInstance = client || getClientInstance();
  const isDummy = !clientInstance || clientInstance.isDummy;

  const event = getEvent(eventId);
  if (!event || !event.channel_id) return;

  // Resolve the guild so image-based role emojis can be uploaded as server emojis
  let guild = null;
  if (!isDummy && clientInstance.guilds && event.guild_id) {
    guild = clientInstance.guilds.cache.get(event.guild_id) || null;
  }

  const embed = await buildEventEmbed(eventId, guild);
  const components = await buildEventComponents(eventId, guild);

  if (!isDummy && clientInstance.channels) {
    try {
      const channel = await clientInstance.channels.fetch(event.channel_id).catch(() => null);
      if (channel) {
        if (event.message_id) {
          const message = await channel.messages.fetch(event.message_id).catch(() => null);
          if (message) {
            await message.edit({ embeds: [embed], components });
            return;
          }
        }
        const msgPayload = { embeds: [embed], components };
        if (event.ping_everyone) {
          msgPayload.content = '@everyone';
        }
        const sentMsg = await channel.send(msgPayload);
        if (sentMsg) {
          updateEvent(eventId, { message_id: sentMsg.id });
        }
        return;
      }
    } catch (_) {}
  }

  // REST API Fallback for Web Dashboard process
  if (process.env.DISCORD_TOKEN) {
    try {
      const { REST, Routes } = await import('discord.js');
      const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
      const payload = { embeds: [embed.toJSON()], components: components.map(c => c.toJSON()) };
      if (event.ping_everyone && !event.message_id) {
        payload.content = '@everyone';
      }

      if (event.message_id) {
        const edited = await rest.patch(Routes.channelMessage(event.channel_id, event.message_id), { body: payload }).catch(() => null);
        if (edited) return;
      }

      const created = await rest.post(Routes.channelMessages(event.channel_id), { body: payload }).catch(err => {
        console.error('[EventSync REST] Failed to post event message:', err.message);
        return null;
      });

      if (created && created.id) {
        updateEvent(eventId, { message_id: created.id });
      }
    } catch (restErr) {
      console.error(`❌ [EventSync REST] Error syncing Discord embed for event ${eventId}:`, restErr.message);
    }
  }
}

/**
 * Handles automatic Discord Role assignment when a member is approved/accepted.
 */
export async function handleAutoRoleAssignment(guildId, userId, roleId, add = true) {
  if (!roleId) return;
  const clientInstance = getClientInstance();
  const isDummy = !clientInstance || clientInstance.isDummy;

  if (!isDummy && clientInstance.guilds) {
    try {
      const guild = await clientInstance.guilds.fetch(guildId).catch(() => null);
      if (guild) {
        const member = await guild.members.fetch(userId).catch(() => null);
        if (member) {
          const role = await guild.roles.fetch(roleId).catch(() => null);
          if (role) {
            if (add) {
              if (!member.roles.cache.has(roleId)) await member.roles.add(role).catch(() => null);
            } else {
              if (member.roles.cache.has(roleId)) await member.roles.remove(role).catch(() => null);
            }
            return;
          }
        }
      }
    } catch (_) {}
  }

  // REST API Fallback
  if (process.env.DISCORD_TOKEN) {
    try {
      const { REST, Routes } = await import('discord.js');
      const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
      if (add) {
        await rest.put(Routes.guildMemberRole(guildId, userId, roleId)).catch(() => null);
      } else {
        await rest.delete(Routes.guildMemberRole(guildId, userId, roleId)).catch(() => null);
      }
    } catch (_) {}
  }
}

/**
 * Handles automatic Thread or Channel creation upon event publication.
 */
export async function handleAutoChannelCreation(client, event) {
  if (!event || event.auto_channel_type === 'none' || !event.channel_id) return;
  const clientInstance = client || getClientInstance();
  if (!clientInstance || clientInstance.isDummy) return;

  try {
    const channel = await clientInstance.channels.fetch(event.channel_id).catch(() => null);
    if (!channel) return;

    if (event.auto_channel_type === 'thread' && event.message_id) {
      const message = await channel.messages.fetch(event.message_id).catch(() => null);
      if (message && typeof message.startThread === 'function') {
        await message.startThread({
          name: `💬 ${event.title} - Discussion`,
          autoArchiveDuration: 1440
        }).catch(e => console.warn('[EventSync] Could not create thread:', e.message));
      }
    } else if (event.auto_channel_type === 'channel' && channel.guild) {
      await channel.guild.channels.create({
        name: `event-${event.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        type: ChannelType.GuildText,
        parent: channel.parentId || null,
        topic: `Discussion channel for event: ${event.title}`
      }).catch(e => console.warn('[EventSync] Could not create channel:', e.message));
    }
  } catch (err) {
    console.warn('[EventSync] Failed auto channel creation:', err.message);
  }
}

/**
 * Sends @everyone ping in the event channel and DMs to participants from up to the last 2 weeks (14 days).
 */
export async function sendRecurringEventNotifications(client, event) {
  const clientInstance = client || getClientInstance();
  if (!clientInstance || clientInstance.isDummy) return;

  const dashboardUrl = process.env.DASHBOARD_URL || 'https://moonstomper.wisp.uno';
  const rosterUrl = `${dashboardUrl}/roster/${event.id}`;

  // 1. Send full registration embed & components in event channel for newly scheduled session
  if (event.channel_id) {
    try {
      const channel = await clientInstance.channels.fetch(event.channel_id).catch(() => null);
      if (channel && channel.isTextBased()) {
        let guild = null;
        if (clientInstance.guilds && event.guild_id) {
          guild = clientInstance.guilds.cache.get(event.guild_id) || null;
        }

        const embed = await buildEventEmbed(event.id, guild);
        const components = await buildEventComponents(event.id, guild);

        const sentMsg = await channel.send({
          content: `📢 **New Event Session Scheduled!**\n**${event.title}** is active again! Check roster & sign up below or online at: ${rosterUrl}`,
          embeds: [embed],
          components
        }).catch(err => console.warn('[RecurringEvent] Could not send channel embed:', err.message));

        if (sentMsg) {
          updateEvent(event.id, { message_id: sentMsg.id });
        }
      }
    } catch (e) {
      console.warn('[RecurringEvent] Channel notification error:', e.message);
    }
  }

  // 2. Send rich DM invitations to participants from recent sessions (last 14 days)
  try {
    const { getRecentParticipantsForEvent } = await import('../database/eventsDb.js');
    const pastUsers = getRecentParticipantsForEvent(event.id, 14);

    for (const u of pastUsers) {
      try {
        const discordUser = await clientInstance.users.fetch(u.user_id).catch(() => null);
        if (discordUser) {
          const actionRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setLabel('📋 View Roster & Register')
              .setStyle(ButtonStyle.Link)
              .setURL(rosterUrl)
          );

          await discordUser.send({
            embeds: [new EmbedBuilder()
              .setTitle(`📢 New Session Scheduled: ${event.title}`)
              .setDescription(`Hello **${u.username}**!\n\nA new session for **${event.title}** has been scheduled!\n\nWould you like to sign up for this new session?\nClick below to view the roster and register your role!`)
              .setColor(event.embed_color || '#5865F2')
              .setFooter({ text: `Event ID: ${event.id}` })
            ],
            components: [actionRow]
          }).catch(() => null);
        }
      } catch (_) {}
    }
  } catch (err) {
    console.warn('[RecurringEvent] DM invitation error:', err.message);
  }
}

/**
 * Automatically advances recurring events when their start time passes,
 * updates start/end timestamps, posts the new session embed,
 * and triggers channel pings and 2-week re-engagement DMs.
 */
export async function processRecurringEvents(client) {
  try {
    const { getEvents, updateEvent, createEvent, cloneEventMetadata } = await import('../database/eventsDb.js');
    const { randomUUID } = await import('crypto');
    const allEvents = getEvents();
    const now = Date.now();

    for (const ev of allEvents) {
      if (!ev.recurrence_type || ev.recurrence_type === 'none') continue;
      if (ev.status === 'completed' || ev.status === 'cancelled' || ev.status === 'deleted') continue;

      const startTime = ev.start_time || ev.timestamp;
      const endTime = ev.end_time && ev.end_time > startTime ? ev.end_time : (startTime ? startTime + 7200000 : null);
      // Only spawn next session instance AFTER current session end time has passed
      if (startTime && endTime && now >= endTime) {
        let intervalMs = 7 * 86400000;
        if (ev.recurrence_type === 'weekly') intervalMs = 7 * 86400000;
        else if (ev.recurrence_type === 'biweekly') intervalMs = 14 * 86400000;
        else if (ev.recurrence_type === 'monthly') intervalMs = 30 * 86400000;

        const durationMs = endTime - startTime;

        let nextStartMs = startTime + intervalMs;
        while (nextStartMs <= now) {
          nextStartMs += intervalMs;
        }

        const nextEndMs = nextStartMs + durationMs;
        const seriesId = ev.series_id || ev.id;

        console.log(`🔄 [RecurringScheduler] Spawning new session instance for "${ev.title}" (Series: ${seriesId}) for date: ${new Date(nextStartMs).toISOString()}`);

        // 1. Mark previous session instance as completed so it moves into Event History
        updateEvent(ev.id, {
          status: 'completed',
          updated_at: Date.now()
        });

        // 2. Spawn a new event instance with a unique ID
        const newEventId = randomUUID();

        createEvent({
          id: newEventId,
          guild_id: ev.guild_id,
          channel_id: ev.channel_id,
          message_id: null,
          title: ev.title,
          description: ev.description,
          timestamp: nextStartMs,
          template_id: ev.template_id,
          leader_id: ev.leader_id,
          status: 'published',
          banner_url: ev.banner_url,
          start_time: nextStartMs,
          end_time: nextEndMs,
          reg_open_time: ev.reg_open_time,
          reg_close_time: ev.reg_close_time,
          max_participants: ev.max_participants,
          allow_waitlist: ev.allow_waitlist,
          require_approval: ev.require_approval,
          auto_role_id: ev.auto_role_id,
          auto_channel_type: ev.auto_channel_type,
          custom_messages_json: ev.custom_messages_json,
          embed_color: ev.embed_color,
          recurrence_type: ev.recurrence_type,
          recurrence_days: ev.recurrence_days,
          recurrence_weeks: ev.recurrence_weeks,
          ping_everyone: ev.ping_everyone,
          channel_config: ev.channel_config,
          event_type: ev.event_type,
          reward: ev.reward,
          winner_count: ev.winner_count,
          tournament_format: ev.tournament_format,
          series_id: seriesId
        });

        // 3. Clone custom fields & custom event roles to the new session instance
        await cloneEventMetadata(ev.id, newEventId);

        const clientInstance = client || getClientInstance();

        // 4. Post fresh Discord embed & components for the new session instance
        await syncEventDiscordEmbed(clientInstance, newEventId);

        // 5. Send channel notifications & DMs with the new unique session URL
        const newEv = {
          ...ev,
          id: newEventId,
          series_id: seriesId,
          start_time: nextStartMs,
          timestamp: nextStartMs,
          end_time: nextEndMs,
          status: 'published',
          dm_15min_sent: 0,
          announcement_9hr_sent: 0,
          event_started_sent: 0
        };
        await sendRecurringEventNotifications(clientInstance, newEv);
      }
    }
  } catch (err) {
    console.warn('[RecurringScheduler] Error processing recurring events:', err.message);
  }
}

/**
 * Sends DMs to all accepted participants 15 minutes before an event starts.
 */
async function sendPreEventDMs(client) {
  try {
    const { getEvents, updateEvent } = await import('../database/eventsDb.js');
    const allEvents = getEvents();
    const now = Date.now();
    const window15Min = 15 * 60 * 1000; // 15 minutes in ms

    for (const ev of allEvents) {
      if (ev.status !== 'published') continue;
      if (ev.dm_15min_sent) continue;

      const startTime = ev.start_time || ev.timestamp;
      const timeUntilStart = startTime - now;

      // Within 15 minutes prior to start (up to 5 mins past start)
      if (timeUntilStart <= window15Min && timeUntilStart > -300000) {
        const participants = getParticipants(ev.id);
        const accepted = participants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved');
        const DASHBOARD_URL = process.env.DASHBOARD_URL || 'https://moonstomper.wisp.uno';
        const rosterUrl = `${DASHBOARD_URL}/roster/${ev.id}`;
        const startSec = Math.floor(startTime / 1000);

        console.log(`⏰ [PreEventDM] Sending 15-min DMs for "${ev.title}" to ${accepted.length} participants`);

        // Mark as sent immediately to avoid duplicate DMs across concurrent scheduler ticks
        updateEvent(ev.id, { dm_15min_sent: 1 });

        for (const p of accepted) {
          try {
            const clientInstance = client || getClientInstance();
            const discordUser = await clientInstance.users.fetch(p.user_id).catch(() => null);
            if (discordUser) {
              await discordUser.send({
                embeds: [new EmbedBuilder()
                  .setTitle(`⏰ Event Starting Soon!`)
                  .setDescription(`**${ev.title}** is starting soon!\n\n📅 **Starts:** <t:${startSec}:F> (<t:${startSec}:R>)\n\n👉 [View Roster & Event Details](${rosterUrl})`)
                  .setColor('#F39C12')
                  .setFooter({ text: `Event ID: ${ev.id}` })
                ]
              }).catch(() => null);
            }
          } catch (_) {}
        }
      }
    }
  } catch (err) {
    console.warn('[PreEventDM] Error:', err.message);
  }
}

/**
 * Posts a @everyone announcement in the event channel 9 hours before event starts.
 * Posts the full rich interactive event embed with roster breakdown and action buttons.
 */
async function sendEventDayAnnouncements(client) {
  try {
    const { getEvents, updateEvent } = await import('../database/eventsDb.js');
    const allEvents = getEvents();
    const now = Date.now();
    const window9Hr = 9 * 60 * 60 * 1000;

    for (const ev of allEvents) {
      if (ev.status !== 'published') continue;
      if (ev.announcement_9hr_sent) continue;

      const startTime = ev.start_time || ev.timestamp;
      const timeUntilStart = startTime - now;

      // Within 9 hours of event start (and hasn't started yet)
      if (timeUntilStart <= window9Hr && timeUntilStart > 0) {
        // Mark as sent immediately to prevent race conditions or repeated sends on subsequent ticks
        updateEvent(ev.id, { announcement_9hr_sent: 1 });

        // Determine which channel to post in
        let channelId = ev.channel_id; // fallback: event's announcement channel
        try {
          if (ev.channel_config) {
            const cfg = typeof ev.channel_config === 'string' ? JSON.parse(ev.channel_config) : ev.channel_config;
            if (cfg.text && cfg.text.mode === 'dedicated' && cfg.text.channelId) {
              channelId = cfg.text.channelId;
            }
          }
        } catch (_) {}

        const clientInstance = client || getClientInstance();
        if (clientInstance && !clientInstance.isDummy && channelId) {
          const channel = await clientInstance.channels.fetch(channelId).catch(() => null);
          if (channel) {
            let guild = null;
            if (clientInstance.guilds && ev.guild_id) {
              guild = clientInstance.guilds.cache.get(ev.guild_id) || null;
            }

            // Build full rich event embed + interactive components (registration buttons/selects & roster per class)
            const embed = await buildEventEmbed(ev.id, guild);
            const components = await buildEventComponents(ev.id, guild);

            const sentMsg = await channel.send({
              content: `@everyone`,
              embeds: [embed],
              components
            }).catch(err => {
              console.warn(`[EventDayAnnounce] Failed to post 9-hr announcement for "${ev.title}":`, err.message);
              return null;
            });

            if (sentMsg) {
              updateEvent(ev.id, { message_id: sentMsg.id });
            }
          }
        }

        console.log(`📢 [EventDayAnnounce] 9-hr @everyone posted for "${ev.title}"`);
      }
    }
  } catch (err) {
    console.warn('[EventDayAnnounce] Error:', err.message);
  }
}

/**
 * Posts an announcement (with @everyone ping if enabled) when event start_time arrives.
 */
async function sendEventStartAnnouncements(client) {
  try {
    const { getEvents, updateEvent } = await import('../database/eventsDb.js');
    const allEvents = getEvents();
    const now = Date.now();

    for (const ev of allEvents) {
      if (ev.status !== 'published') continue;
      if (ev.event_started_sent) continue;

      const startTime = ev.start_time || ev.timestamp;
      if (!startTime) continue;
      const timeSinceStart = now - startTime;

      // Event start time has arrived (within 2 hours window)
      if (timeSinceStart >= 0 && timeSinceStart < 7200000) {
        // Mark sent immediately to avoid race conditions across concurrent ticks
        updateEvent(ev.id, { event_started_sent: 1 });

        let channelId = ev.channel_id;
        try {
          if (ev.channel_config) {
            const cfg = typeof ev.channel_config === 'string' ? JSON.parse(ev.channel_config) : ev.channel_config;
            if (cfg.text && cfg.text.mode === 'dedicated' && cfg.text.channelId) {
              channelId = cfg.text.channelId;
            }
          }
        } catch (_) {}

        const clientInstance = client || getClientInstance();
        if (clientInstance && !clientInstance.isDummy && channelId) {
          const channel = await clientInstance.channels.fetch(channelId).catch(() => null);
          if (channel) {
            let guild = null;
            if (clientInstance.guilds && ev.guild_id) {
              guild = clientInstance.guilds.cache.get(ev.guild_id) || null;
            }

            const embed = await buildEventEmbed(ev.id, guild);
            const components = await buildEventComponents(ev.id, guild);
            const pingMention = ev.ping_everyone ? '@everyone ' : '';

            const sentMsg = await channel.send({
              content: `${pingMention}🚀 **${ev.title}** has started!`,
              embeds: [embed],
              components
            }).catch(err => {
              console.warn(`[EventStartAnnounce] Failed to post start announcement for "${ev.title}":`, err.message);
              return null;
            });

            if (sentMsg) {
              updateEvent(ev.id, { message_id: sentMsg.id });
            }
          }
        }

        console.log(`🚀 [EventStartAnnounce] Event start announcement posted for "${ev.title}"`);
      }
    }
  } catch (err) {
    console.warn('[EventStartAnnounce] Error:', err.message);
  }
}

/**
 * Creates temp text/voice channels when an event's start time arrives.
 */
async function createEventChannels(client) {
  try {
    const { getEvents, updateEvent } = await import('../database/eventsDb.js');
    const allEvents = getEvents();
    const now = Date.now();

    for (const ev of allEvents) {
      if (ev.status !== 'published') continue;
      if (!ev.channel_config) continue;

      const startTime = ev.start_time || ev.timestamp;
      const timeUntilStart = startTime - now;
      // Only act within 15 minutes after event start
      if (timeUntilStart > 60000 || timeUntilStart < -900000) continue;

      let cfg;
      try {
        cfg = typeof ev.channel_config === 'string' ? JSON.parse(ev.channel_config) : ev.channel_config;
      } catch (_) { continue; }

      const clientInstance = client || getClientInstance();
      if (!clientInstance || clientInstance.isDummy || !ev.guild_id) continue;
      const guild = clientInstance.guilds.cache.get(ev.guild_id);
      if (!guild) continue;

      const channelUpdates = {};
      const safeName = ev.title.replace(/[^a-z0-9\s-]/gi, '').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 50) || 'event';

      // Create temp text channel
      if (cfg.text && cfg.text.mode === 'temp' && !ev.temp_text_channel_id) {
        try {
          const textCh = await guild.channels.create({
            name: `📝-${safeName}`,
            type: ChannelType.GuildText,
            topic: `Temporary text channel for event: ${ev.title}`,
            reason: `Auto-created for event: ${ev.title}`
          });
          channelUpdates.temp_text_channel_id = textCh.id;
          console.log(`✅ [EventChannels] Created temp text channel #${textCh.name} for "${ev.title}"`);
        } catch (e) { console.warn('[EventChannels] Temp text create error:', e.message); }
      }

      // Create temp voice channel
      if (cfg.voice && cfg.voice.mode === 'temp' && !ev.temp_voice_channel_id) {
        try {
          const voiceCh = await guild.channels.create({
            name: `🔊 ${ev.title}`.slice(0, 50),
            type: ChannelType.GuildVoice,
            reason: `Auto-created for event: ${ev.title}`
          });
          channelUpdates.temp_voice_channel_id = voiceCh.id;
          console.log(`✅ [EventChannels] Created temp voice channel "${voiceCh.name}" for "${ev.title}"`);
        } catch (e) { console.warn('[EventChannels] Temp voice create error:', e.message); }
      }

      if (Object.keys(channelUpdates).length > 0) {
        updateEvent(ev.id, channelUpdates);
      }
    }
  } catch (err) {
    console.warn('[EventChannels] Error:', err.message);
  }
}

/**
 * Deletes temp channels when an event's end_time passes.
 */
async function cleanupEventChannels(client) {
  try {
    const { getEvents, updateEvent } = await import('../database/eventsDb.js');
    const allEvents = getEvents();
    const now = Date.now();

    for (const ev of allEvents) {
      if (!ev.end_time || now < ev.end_time) continue;
      if (!ev.temp_text_channel_id && !ev.temp_voice_channel_id) continue;

      const clientInstance = client || getClientInstance();
      if (!clientInstance || clientInstance.isDummy) continue;

      const cleanedUp = {};

      if (ev.temp_text_channel_id) {
        try {
          const ch = await clientInstance.channels.fetch(ev.temp_text_channel_id).catch(() => null);
          if (ch) { await ch.delete(`Event "${ev.title}" ended — auto-cleanup`).catch(() => null); }
          cleanedUp.temp_text_channel_id = null;
          console.log(`🗑️ [EventChannels] Deleted temp text channel for "${ev.title}"`);
        } catch (_) {}
      }

      if (ev.temp_voice_channel_id) {
        try {
          const ch = await clientInstance.channels.fetch(ev.temp_voice_channel_id).catch(() => null);
          if (ch) { await ch.delete(`Event "${ev.title}" ended — auto-cleanup`).catch(() => null); }
          cleanedUp.temp_voice_channel_id = null;
          console.log(`🗑️ [EventChannels] Deleted temp voice channel for "${ev.title}"`);
        } catch (_) {}
      }

      if (Object.keys(cleanedUp).length > 0) {
        updateEvent(ev.id, cleanedUp);
      }
    }
  } catch (err) {
    console.warn('[EventChannels] Cleanup error:', err.message);
  }
}

/**
 * Executes a single event scheduler tick logic.
 */
export async function runEventSchedulerTick(client) {
  try {
    const { getPendingReminders, markReminderSent } = await import('../database/eventsDb.js');
    const pending = getPendingReminders();

    for (const rem of pending) {
      const event = getEvent(rem.event_id);
      if (event && event.channel_id) {
        const clientInstance = client || getClientInstance();
        if (clientInstance && !clientInstance.isDummy) {
          const channel = await clientInstance.channels.fetch(event.channel_id).catch(() => null);
          if (channel) {
            const roleMention = rem.target_role_id ? `<@&${rem.target_role_id}> ` : '';
            await channel.send({
              content: `⏰ **Event Reminder:** ${roleMention}**${event.title}** is starting soon! (${formatUtcTime(event.start_time || event.timestamp)})`
            }).catch(() => null);
          }
        }
      }
      markReminderSent(rem.id);
    }

    // Check & auto-advance recurring events
    await processRecurringEvents(client);

    // 15-min pre-event DMs to registered participants
    await sendPreEventDMs(client);

    // 9-hour @everyone event day announcement
    await sendEventDayAnnouncements(client);

    // Event start announcement (@everyone when event starts)
    await sendEventStartAnnouncements(client);

    // Create temp channels at event start
    await createEventChannels(client);

    // Cleanup temp channels after event ends
    await cleanupEventChannels(client);

  } catch (e) {
    console.warn('[EventScheduler] Error processing event scheduler tick:', e.message);
  }
}

/**
 * Background scheduler ticker for processing pending reminders & auto-closing registrations.
 */
let eventSchedulerInterval = null;

/**
 * Startup reconciliation (failure recovery).
 *
 * Queued Discord jobs are in-memory closures, so a crash or restart can lose
 * mirrors that were still pending. Rather than persisting jobs, the database is
 * treated as the source of truth and Discord as a derived view: on startup every
 * live event that owns an embed is re-rendered from current DB state. Coalescing
 * makes this cheap (one job per event) and the jobs are low priority so real
 * user-triggered syncs always overtake the backfill.
 */
function reconcileEventEmbeds(client) {
  if (!client || client.isDummy) return;
  import('../database/eventsDb.js').then(({ getEvents }) => {
    let queued = 0;
    const events = getEvents();
    for (const event of events) {
      if (!event.channel_id || !event.message_id) continue;
      if (event.status === 'cancelled' || event.status === 'draft') continue;
      queueDiscordSync(
        `event:${event.id}`,
        'event-embed-reconcile',
        async () => { await syncEventDiscordEmbed(client, event.id); },
        { key: `event-embed:${event.id}`, priority: 'low' }
      );
      queued++;
    }
    if (queued > 0) {
      console.log(`[SYNC] Reconciling ${queued} event embed(s) after restart.`);
    }
  }).catch(err => console.warn('[SYNC] Embed reconciliation failed:', err.message));
}

export function startEventScheduler(client) {
  if (eventSchedulerInterval) return;

  // Immediate sweep on startup/restart
  runEventSchedulerTick(client).catch(err => console.warn('[EventScheduler] Initial sweep error:', err.message));

  // Re-converge Discord with the database in case a restart dropped queued jobs.
  reconcileEventEmbeds(client);

  eventSchedulerInterval = setInterval(() => {
    runEventSchedulerTick(client).catch(err => console.warn('[EventScheduler] Interval tick error:', err.message));
  }, 60000);

  console.log('⏰ [EventScheduler] Event reminder & lifecycle scheduler started.');
}

export function stopEventScheduler() {
  if (eventSchedulerInterval) {
    clearInterval(eventSchedulerInterval);
    eventSchedulerInterval = null;
  }
}

/**
 * Smart Matchmaking Engine — Generates initial tournament match pairings.
 * Handles odd number of players smartly with automatic BYE advancement.
 */
export async function generateInitialTournamentMatches(client, eventId, options = {}) {
  const event = getEvent(eventId);
  if (!event) return { success: false, error: 'Event not found' };

  const existingMatches = getTournamentMatches(eventId);
  const hasSelectedWinners = existingMatches.some(m => m.status === 'completed' && !m.player_ids.some(p => String(p).includes('BYE')));

  if (hasSelectedWinners && !options.force) {
    return { success: false, error: 'Matches are already in progress with winners declared. Use "Restart" to select which round or whole tournament to reset.' };
  }

  const participants = getParticipants(eventId);
  const accepted = participants.filter(p => p.status === 'accepted');
  if (accepted.length < 2) return { success: false, error: 'At least 2 registered competitors required.' };

  // Auto-transition: 'tentative' competitors who never confirmed before the
  // bracket locks are treated as declined — they never enter the bracket and
  // are listed under "Unavailable" with a Declined status instead.
  const tentativePlayers = participants.filter(p => p.status === 'tentative');
  for (const p of tentativePlayers) {
    updateParticipantStatus(eventId, p.user_id, 'absent');
  }
  if (tentativePlayers.length > 0) {
    console.log(`[Tournament] ${tentativePlayers.length} tentative competitor(s) auto-marked as absent (bracket locked).`);
  }

  // Compound player key: "userId§discordName§IGN" (see makeParticipantKey).
  const makePlayerKey = makeParticipantKey;

  // Bracket seed: makes round 1 (and every later draw) reproducible so a
  // disputed bracket can be regenerated and audited. Persisted on first use;
  // a host-supplied seed via options.seed wins over the stored one.
  const bracketSeed = String(options.seed || event.bracket_seed || `${eventId}:${Date.now()}`);
  if (bracketSeed !== event.bracket_seed) {
    updateEvent(eventId, { bracket_seed: bracketSeed });
  }

  clearTournamentMatches(eventId);
  releaseRoundClaims(eventId, 0);
  const shuffled = seededShuffle(accepted, `${bracketSeed}:round1`);
  const format = event.tournament_format || '1v1';
  let matchNum = 1;

  const BYE = 'BYE§BYE§BYE (Auto-Advance)';

  if (format === '1v1') {
    for (let i = 0; i < shuffled.length; i += 2) {
      const p1 = makePlayerKey(shuffled[i]);
      const p2 = shuffled[i + 1] ? makePlayerKey(shuffled[i + 1]) : null;

      if (!p2) {
        createTournamentMatch({
          id: `match_${eventId}_1_${matchNum}`,
          event_id: eventId,
          match_number: matchNum,
          round: 1,
          player_ids: [p1, BYE],
          winner_id: p1,
          status: 'completed',
          declared_by: 'System (BYE)'
        });
      } else {
        createTournamentMatch({
          id: `match_${eventId}_1_${matchNum}`,
          event_id: eventId,
          match_number: matchNum,
          round: 1,
          player_ids: [p1, p2],
          status: 'pending'
        });
      }
      matchNum++;
    }
  } else if (format === '1v1v1') {
    for (let i = 0; i < shuffled.length; i += 3) {
      const group = shuffled.slice(i, i + 3).map(makePlayerKey);
      createTournamentMatch({
        id: `match_${eventId}_1_${matchNum}`,
        event_id: eventId,
        match_number: matchNum,
        round: 1,
        player_ids: group,
        status: 'pending'
      });
      matchNum++;
    }
  } else if (format === '3v3') {
    for (let i = 0; i < shuffled.length; i += 6) {
      const teamA = shuffled.slice(i, i + 3).map(makePlayerKey).join('|');
      const teamB = shuffled.slice(i + 3, i + 6).map(makePlayerKey).join('|');

      if (!teamB) {
        createTournamentMatch({
          id: `match_${eventId}_1_${matchNum}`,
          event_id: eventId,
          match_number: matchNum,
          round: 1,
          player_ids: [teamA, BYE],
          winner_id: teamA,
          status: 'completed',
          declared_by: 'System (BYE)'
        });
      } else {
        createTournamentMatch({
          id: `match_${eventId}_1_${matchNum}`,
          event_id: eventId,
          match_number: matchNum,
          round: 1,
          player_ids: [teamA, teamB],
          status: 'pending'
        });
      }
      matchNum++;
    }
  }

  queueEventEmbedSync(client, eventId);
  return { success: true };
}

/**
/**
 * Declares a match winner and automatically generates Round N+1 based on
 * per-player loss counts and the event's max_lives setting.
 *
 * max_lives = 1  →  Single Elimination (knocked out on 1st loss)
 * max_lives = 2  →  Double Elimination (knocked out on 2nd loss)
 * max_lives = 3  →  Triple Elimination (knocked out on 3rd loss)
 */
export async function setAndAdvanceMatchWinner(client, eventId, matchId, winnerId, declaredByUserId) {
  const _t0 = Date.now();
  updateMatchWinner(matchId, winnerId, declaredByUserId);
  const _tDb = Date.now() - _t0;

  const allMatches = getTournamentMatches(eventId);
  const currentMatch = allMatches.find(m => m.id === matchId);
  if (!currentMatch) return { success: false, error: 'Match not found' };

  if (currentMatch.is_placement_match === 1) {
    // Placement (deadlock resolution) matches do NOT consume tournament lives
    // and can never generate another match — resolve and stop here.
    resolvePlacementMatch(eventId, currentMatch, winnerId);
    setImmediate(() => queueEventEmbedSync(client, eventId));
    return { success: true, placement: true };
  }

  const currentRound = currentMatch.round || 1;
  const roundMatches = allMatches.filter(m => (m.round || 1) === currentRound);
  const allRoundCompleted = roundMatches.every(m => m.status === 'completed' || m.status === 'cancelled');

  if (!allRoundCompleted) {
    setImmediate(() => queueEventEmbedSync(client, eventId));
    console.log(`[Perf] setAndAdvanceMatchWinner: DB write=${_tDb}ms total=${Date.now() - _t0}ms (round not complete yet, event=${eventId})`);
    return { success: true };
  }

  // Deduplication guard. The in-memory check below is a fast path only — the
  // claim is what actually serializes, because the bot and the dashboard are
  // separate processes and can both read "round N+1 does not exist" before
  // either writes it.
  const nextRoundCheck = currentRound + 1;
  const existingNextRound = allMatches.filter(m => (m.round || 1) === nextRoundCheck);
  if (existingNextRound.length > 0 || !claimRoundAdvance(eventId, nextRoundCheck, declaredByUserId)) {
    setImmediate(() => queueEventEmbedSync(client, eventId));
    console.log(`[Perf] setAndAdvanceMatchWinner: DB write=${_tDb}ms total=${Date.now() - _t0}ms (dedup skip, event=${eventId})`);
    return { success: true };
  }

  try {
    advanceTournamentRoundCore(eventId, currentRound, winnerId);
  } catch (err) {
    // Release the claim so the round is not permanently unadvanceable after a
    // transient failure.
    releaseRoundClaims(eventId, nextRoundCheck);
    throw err;
  }

  setImmediate(() => queueEventEmbedSync(client, eventId));
  console.log(`[Perf] setAndAdvanceMatchWinner: DB write=${_tDb}ms total=${Date.now() - _t0}ms (next round generated, event=${eventId})`);
  return { success: true };
}

/**
 * Cancel a tournament match (No Contest — both players unavailable).
 * Cancelled players each receive one loss. If that pushes them to max_lives, they are eliminated.
 */
export async function cancelTournamentMatchById(client, eventId, matchId, declaredBy) {
  cancelTournamentMatch(matchId, declaredBy);

  const allMatches = getTournamentMatches(eventId);
  const currentMatch = allMatches.find(m => m.id === matchId);
  if (!currentMatch) return { success: false, error: 'Match not found' };

  if (currentMatch.is_placement_match === 1) {
    // Cancelled placement match: resolve the deadlock deterministically via
    // the tiebreaker chain. Never generates further matches.
    resolvePlacementMatch(eventId, currentMatch, null);
    queueEventEmbedSync(client, eventId);
    return { success: true, placement: true };
  }

  const currentRound = currentMatch.round || 1;
  const roundMatches = allMatches.filter(m => (m.round || 1) === currentRound);
  const allRoundDone = roundMatches.every(m => m.status === 'completed' || m.status === 'cancelled');

  if (!allRoundDone) {
    queueEventEmbedSync(client, eventId);
    return { success: true };
  }

  const nextRoundCheck = currentRound + 1;
  const existingNextRound = allMatches.filter(m => (m.round || 1) === nextRoundCheck);
  if (existingNextRound.length > 0 || !claimRoundAdvance(eventId, nextRoundCheck, declaredBy)) {
    queueEventEmbedSync(client, eventId);
    return { success: true };
  }

  try {
    advanceTournamentRoundCore(eventId, currentRound, null);
  } catch (err) {
    releaseRoundClaims(eventId, nextRoundCheck);
    throw err;
  }

  queueEventEmbedSync(client, eventId);
  return { success: true };
}

/**
 * Extracts the plain user ID from a compound player key "userId§discordName§IGN".
 */
function extractUserIdFromKey(key) {
  const str = String(key || '');
  const idx = str.indexOf('§');
  return idx > 0 ? str.slice(0, idx) : str;
}

/**
 * Reads the resolved position from a placement match id ("..._place3" → 3).
 */
function parsePlacementPosition(matchId) {
  const m = String(matchId || '').match(/_place(\d+)$/);
  return m ? parseInt(m[1], 10) : null;
}

function placementKey(pos) {
  if (pos === 1) return '1st';
  if (pos === 2) return '2nd';
  if (pos === 3) return '3rd';
  return `${pos}th`;
}

function writeParticipantPlacement(eventId, playerKey, position) {
  // A team entity carries every member, each of whom shares the team's place.
  const members = String(playerKey || '').split('|').filter(Boolean);
  for (const member of members) {
    const userId = extractUserIdFromKey(member);
    if (userId) updateParticipantPlacement(eventId, userId, position);
  }
}

/**
 * Writes final_placement for every ranked competitor when an event completes,
 * so standings are SQL-queryable per tournament instead of living only inside
 * podium_json. Podium names win where they disagree with the computed order —
 * a host editing the podium is the authority on the top three.
 */
function persistFinalStandings(eventId, allMatches, podium = {}) {
  try {
    const standings = computeStandings(allMatches, podium);
    let rank = 0;
    for (const entry of standings) {
      rank += 1;
      writeParticipantPlacement(eventId, entry.key, rank);
    }
    console.log(`[Tournament] Persisted final standings for event ${eventId}: ${standings.length} competitor(s).`);
  } catch (err) {
    // Standings are a reporting concern; never block event completion on them.
    console.error(`❌ [Tournament] Failed to persist final standings for ${eventId}:`, err.message);
  }
}

/**
 * Ranks eliminated competitors deterministically for final standings.
 * Placement matches are ignored entirely — they resolve deadlocks and never
 * influence bracket-derived ranking.
 */
function computeEliminatedRanking(allMatches, eliminatedPlayers, podium = {}) {
  return computeStandings(allMatches, podium)
    .filter(e => eliminatedPlayers.includes(e.key))
    .map(e => ({
      // `player` / `matchNum` are kept so existing callers (podium selection,
      // the deadlock detector) read unchanged.
      player: e.key,
      wins: e.wins,
      losses: e.losses,
      furthestRound: e.furthestRound,
      h2h: e.h2h,
      sos: e.sos,
      matchNum: e.lastLossMatchNum
    }));
}

/**
 * Full standings for an event, strongest-first, via the shared ranking chain.
 * Player keys are the compound keys stored in tournament_matches, so callers
 * can feed the result straight back into podium/placement writes.
 */
function computeStandings(allMatches, podium = {}) {
  const entries = accumulateEntries(
    allMatches,
    (rawKey) => {
      const key = String(rawKey || '');
      if (!key) return null;
      return { key, label: formatPlayerKey(key, false) };
    }
  );
  return rankEntries(Object.values(entries), { podium });
}

/**
 * Finalizes a placement (deadlock-resolution) match.
 * Placement matches do NOT consume tournament lives and can NEVER generate
 * another match. Once the last pending placement match is resolved, the event
 * is locked as completed.
 * @param {string|null} winnerId - null when the match was cancelled (no-contest):
 *   the deadlock is then resolved deterministically via the tiebreaker chain.
 */
function resolvePlacementMatch(eventId, match, winnerId) {
  const allMatches = getTournamentMatches(eventId);
  const players = (match.player_ids || []).filter(p => p && !String(p).includes('BYE'));
  const pos = parsePlacementPosition(match.id) || 3;

  let winner = winnerId;
  let loser = players.find(p => p !== winnerId);
  if (!winner || !players.includes(String(winner))) {
    // No-contest: fall back to the deterministic tiebreaker chain. The podium
    // is deliberately not passed — these two are tied *below* the podium, and
    // feeding it in would just re-apply the ordering we are trying to break.
    const ranked = computeEliminatedRanking(allMatches, players);
    winner = ranked[0] ? ranked[0].player : players[0];
    loser = ranked[1] ? ranked[1].player : players[1];
  }

  const event = getEvent(eventId);
  let podium = {};
  try { podium = JSON.parse(event?.podium_json || '{}'); } catch (_) {}
  podium[placementKey(pos)] = winner;
  if (loser) podium[placementKey(pos + 1)] = loser;
  updateEvent(eventId, { podium_json: JSON.stringify(podium) });
  writeParticipantPlacement(eventId, winner, pos);
  if (loser) writeParticipantPlacement(eventId, loser, pos + 1);

  const pendingPlacement = allMatches.some(m => m.is_placement_match === 1 && m.status === 'pending' && m.id !== match.id);
  if (!pendingPlacement) {
    const eventNow = getEvent(eventId);
    let podiumNow = {};
    try { podiumNow = JSON.parse(eventNow?.podium_json || '{}'); } catch (_) {}
    if (podiumNow['1st']) {
      updateEvent(eventId, { status: 'completed' });
      console.log(`[Tournament] Placement phase resolved. Event ${eventId} locked as completed.`);
    }
  }
}

/**
 * Core helper for advancing tournament rounds smartly.
 */
function newEntityStats() {
  // `rests` / `lastRestRound` must exist here: pairBucket() reads and
  // increments them, and on an undefined field the comparisons silently
  // no-op while `+= 1` writes NaN — which disables rest rotation entirely.
  return {
    losses: 0, byes: 0, lastByeRound: 0, matchesPlayed: 0,
    opponents: new Set(), wins: 0, rests: 0, lastRestRound: 0
  };
}

export function advanceTournamentRoundCore(eventId, currentRound, winnerId = null) {
  const allMatches = getTournamentMatches(eventId);
  const event = getEvent(eventId);
  const maxLives = event && event.max_lives ? parseInt(event.max_lives, 10) : 1;
  const BYE = 'BYE§BYE§BYE (Auto-Advance)';
  // Every draw in this function derives from the seed stored on the event, so a
  // replay of the same bracket produces the same rounds. Falling back to the
  // event id (rather than a random value) keeps pre-seed events deterministic
  // too — they just share one seed for their whole life.
  const bracketSeed = String((event && event.bracket_seed) || eventId);

  const stats = {};
  const allPlayerSet = new Set();

  for (const m of allMatches) {
    // Placement matches resolve standings deadlocks ONLY — they never consume
    // tournament lives and must never influence elimination.
    if (m.is_placement_match === 1) continue;

    const players = (m.player_ids || []).filter(p => p && !String(p).includes('BYE'));
    for (const p of players) allPlayerSet.add(p);

    if (m.status !== 'completed' && m.status !== 'cancelled') continue;

    const isByeMatch = (m.player_ids || []).some(p => String(p).includes('BYE'));

    for (const p of players) {
      if (!stats[p]) stats[p] = newEntityStats();

      if (isByeMatch) {
        stats[p].byes += 1;
        stats[p].lastByeRound = m.round || 1;
      } else {
        stats[p].matchesPlayed += 1;
        if (m.status === 'completed') {
          if (p === m.winner_id) stats[p].wins += 1;
          else stats[p].losses += 1;
        } else if (m.status === 'cancelled') {
          stats[p].losses += 1;
        }

        // Every other competitor in the match counts as faced — in a 3-way FFA
        // recording only the first would leave one pairing eligible for an
        // unpenalised rematch.
        for (const opp of players) {
          if (opp !== p) stats[p].opponents.add(opp);
        }
      }
    }
  }

  for (const p of allPlayerSet) {
    if (!stats[p]) stats[p] = newEntityStats();
  }

  // Rest bookkeeping is reconstructed from the match rows rather than carried
  // in memory, so it survives restarts and the bot/dashboard split. An entity
  // "rested" in round R if it was already in the bracket by then but appears in
  // no contested match of that round — this covers both an entity shifted off
  // an odd-sized pool (which produces no row at all) and one handed a BYE.
  const roundsSeen = [...new Set(
    allMatches.filter(m => m.is_placement_match !== 1).map(m => m.round || 1)
  )].sort((a, b) => a - b);
  const contestedByRound = new Map();
  const firstRoundOf = new Map();
  for (const m of allMatches) {
    if (m.is_placement_match === 1) continue;
    const round = m.round || 1;
    const real = (m.player_ids || []).filter(p => p && !String(p).includes('BYE'));
    const isBye = (m.player_ids || []).some(p => String(p).includes('BYE'));
    if (!contestedByRound.has(round)) contestedByRound.set(round, new Set());
    for (const p of real) {
      if (!firstRoundOf.has(p) || firstRoundOf.get(p) > round) firstRoundOf.set(p, round);
      if (!isBye) contestedByRound.get(round).add(p);
    }
  }
  for (const p of allPlayerSet) {
    for (const round of roundsSeen) {
      if (round < (firstRoundOf.get(p) ?? Infinity)) continue;
      if (contestedByRound.get(round)?.has(p)) continue;
      stats[p].rests += 1;
      stats[p].lastRestRound = Math.max(stats[p].lastRestRound, round);
    }
  }

  // Healer flags come from the participant rows, keyed by the user id embedded
  // in each compound player key, so 3v3 composition matching reads real roles
  // instead of guessing from the display name.
  const healerByUserId = new Map();
  try {
    for (const part of getParticipants(eventId) || []) {
      healerByUserId.set(String(part.user_id), part.is_healer === 1);
    }
  } catch (_) {}

  const activePlayers = [...allPlayerSet].filter(p => stats[p].losses < maxLives);

  if (activePlayers.length === 0) {
    const champion = winnerId || 'N/A';
    const podium = { '1st': champion, '2nd': 'N/A', '3rd': 'N/A' };
    updateEvent(eventId, { podium_json: JSON.stringify(podium), winners_json: JSON.stringify([champion]), status: 'completed' });
    persistFinalStandings(eventId, allMatches, podium);
    return { completed: true, champion };
  }

  if (activePlayers.length === 1) {
    const champion = activePlayers[0];
    const lastFinal = allMatches
      .filter(m => m.status === 'completed' && m.is_placement_match !== 1 && (m.player_ids || []).includes(champion))
      .sort((a, b) => (b.round || 0) - (a.round || 0))[0];
    const runnerUp = lastFinal
      ? (lastFinal.player_ids || []).find(p => p !== champion && !String(p).includes('BYE')) || 'N/A'
      : 'N/A';

    const eliminated = [...allPlayerSet].filter(p => p !== champion && p !== runnerUp && stats[p].losses >= maxLives);
    const eliminatedStats = computeEliminatedRanking(allMatches, eliminated);

    // Placement Phase — created ONLY when the final standings contain a
    // deadlock that the tiebreaker chain cannot settle (same furthest round,
    // same wins, no decisive head-to-head). One placement match per tied
    // position. Placement matches never consume lives and never cascade.
    const placementPairs = [];
    const resolvedPairs = new Set();
    allMatches.filter(m => m.is_placement_match === 1 && m.status === 'completed').forEach(m => {
      const pair = (m.player_ids || []).filter(p => p && !String(p).includes('BYE')).sort();
      resolvedPairs.add(pair.join('§'));
    });
    for (let i = 0; i < eliminatedStats.length - 1; i++) {
      const a = eliminatedStats[i];
      const b = eliminatedStats[i + 1];
      // A deadlock means the whole tiebreaker chain came up empty, so every
      // step it can settle must be equal — not just round and wins, or we'd
      // schedule a decider for a pair the chain had already separated.
      if (a.furthestRound !== b.furthestRound || a.wins !== b.wins) continue;
      if (a.losses !== b.losses) continue;
      if (Math.abs((a.sos || 0) - (b.sos || 0)) > 1e-9) continue;
      if (a.h2h[b.player] !== undefined) continue;
      const pairKey = [a.player, b.player].sort().join('§');
      if (resolvedPairs.has(pairKey)) continue;
      placementPairs.push({ playerA: a.player, playerB: b.player, position: i + 3 });
    }

    const placementMode = event?.placement_mode || 'podium_only';
    if (placementPairs.length > 0 && placementMode !== 'none') {
      const hasPendingPlacement = allMatches.some(m => m.is_placement_match === 1 && m.status === 'pending');
      if (!hasPendingPlacement) {
        const maxMatchNum = Math.max(...allMatches.map(m => m.match_number), 0);
        let matchNum = maxMatchNum + 1;
        // Placement matches are NOT a bracket round. They exist solely to break a
        // standings deadlock between two tied players, so they are assigned an
        // out-of-band round (0) that can never be mistaken for "the round after
        // the final" — any round-based ranking/display logic ignores them via
        // is_placement_match, and per-round dedup checks never collide with them.
        const placementRound = 0;
        for (const pair of placementPairs) {
          createTournamentMatch({
            id: `match_${eventId}_${placementRound}_${matchNum}_place${pair.position}`,
            event_id: eventId,
            match_number: matchNum,
            round: placementRound,
            is_placement_match: 1,
            player_ids: [pair.playerA, pair.playerB],
            status: 'pending'
          });
          matchNum++;
        }
        console.log(`[Tournament] Placement phase started for event ${eventId}: ${placementPairs.length} deadlock match(es) generated.`);
      }
      // Lock 1st & 2nd now; tied positions lock as each deadlock match resolves.
      const podium = { '1st': champion, '2nd': runnerUp };
      updateEvent(eventId, { podium_json: JSON.stringify(podium), winners_json: JSON.stringify([champion]) });
      return { completed: false, placement: true, nextRound: currentRound + 1 };
    }

    const thirdPlace = eliminatedStats[0] ? eliminatedStats[0].player : 'N/A';
    const podium = { '1st': champion, '2nd': runnerUp, '3rd': thirdPlace };
    updateEvent(eventId, { podium_json: JSON.stringify(podium), winners_json: JSON.stringify([champion]), status: 'completed' });
    persistFinalStandings(eventId, allMatches, podium);
    return { completed: true, champion };
  }

  const maxMatchNum = Math.max(...allMatches.map(m => m.match_number), 0);
  let matchNum = maxMatchNum + 1;
  const nextRound = currentRound + 1;

  function spawnMatch(p1, p2, isLosersBracket = false) {
    if (!p2) {
      createTournamentMatch({
        id: `match_${eventId}_${nextRound}_${matchNum}`,
        event_id: eventId,
        match_number: matchNum,
        round: nextRound,
        is_consolation: isLosersBracket ? 1 : 0,
        player_ids: [p1, BYE],
        winner_id: p1,
        status: 'completed',
        declared_by: 'System (BYE)'
      });
    } else {
      createTournamentMatch({
        id: `match_${eventId}_${nextRound}_${matchNum}`,
        event_id: eventId,
        match_number: matchNum,
        round: nextRound,
        is_consolation: isLosersBracket ? 1 : 0,
        player_ids: [p1, p2],
        status: 'pending'
      });
    }
    matchNum++;
  }

  const format = event?.tournament_format || '1v1';
  const groupSize = format === '1v1v1' ? 3 : 2;

  const lastRoundMatches = allMatches.filter(m => (m.round || 1) === currentRound && m.status === 'completed');
  const recentPlayers = new Set();
  lastRoundMatches.forEach(m => {
    (m.player_ids || []).forEach(p => { if (p && !String(p).includes('BYE')) recentPlayers.add(p); });
  });

  function spawnMatchGroup(groupPlayers, isLosersBracket = false, isGrandFinals = false, isReset = false, isPlacement = false) {
    const realPlayers = groupPlayers.filter(p => p && !String(p).includes('BYE'));
    if (realPlayers.length === 1) {
      createTournamentMatch({
        id: `match_${eventId}_${nextRound}_${matchNum}`,
        event_id: eventId,
        match_number: matchNum,
        round: nextRound,
        is_consolation: isLosersBracket ? 1 : 0,
        is_placement_match: isPlacement ? 1 : 0,
        player_ids: [realPlayers[0], BYE],
        winner_id: realPlayers[0],
        status: 'completed',
        declared_by: 'System (BYE)',
        cooldown_until: 0
      });
    } else {
      const playedRecently = realPlayers.some(p => recentPlayers.has(p));
      let cooldownDuration = 0;
      if (playedRecently) {
        if (isGrandFinals) cooldownDuration = 10 * 60 * 1000; // 10-minute pre-finals prep break
        else if (isReset) cooldownDuration = 5 * 60 * 1000; // 5-minute bracket reset break
        else cooldownDuration = 5 * 60 * 1000; // 5-minute back-to-back match cooldown
      }

      const cooldownUntil = cooldownDuration > 0 ? Date.now() + cooldownDuration : 0;

      createTournamentMatch({
        id: `match_${eventId}_${nextRound}_${matchNum}`,
        event_id: eventId,
        match_number: matchNum,
        round: nextRound,
        is_consolation: isLosersBracket ? 1 : 0,
        is_placement_match: isPlacement ? 1 : 0,
        player_ids: groupPlayers,
        status: 'pending',
        cooldown_until: cooldownUntil
      });
    }
    matchNum++;
  }

  // Healer composition helper: counts healers in a compound team entity
  // ("P1|P2|P3") or a single player string. Roles come from the participant
  // rows via the user id embedded in each member key; the name-substring check
  // survives only as a fallback for legacy keys that carry no id.
  function getEntityHealerCount(entityStr) {
    let count = 0;
    for (const part of String(entityStr).split('|')) {
      const member = part.trim();
      if (!member || String(member).includes('BYE')) continue;
      const userId = member.includes('§') ? member.split('§')[0] : member;
      if (healerByUserId.has(String(userId))) {
        if (healerByUserId.get(String(userId))) count++;
      } else if (member.toLowerCase().includes('healer')) {
        count++;
      }
    }
    return count;
  }

  function getEntityCompTag(entityStr) {
    const hc = getEntityHealerCount(entityStr);
    if (hc === 1) return 'HEALER_TEAM';
    if (hc === 0) return 'NON_HEALER_TEAM';
    return 'MULTI_HEALER_TEAM';
  }

  // Global optimal matching solver (Backtracking Max-Weight Matching)
  // Evaluates all group partitions (pairs for 1v1/3v3, trios for 1v1v1 FFA) to minimize pairwise rematches and composition mismatch.
  function solveOptimalPairings(pool, gSize = 2) {
    if (pool.length < gSize) return [pool];

    let bestPairing = null;
    let minRematches = Infinity;

    function getGroupCost(group) {
      let cost = 0;
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          if (stats[group[i]] && stats[group[i]].opponents.has(group[j])) {
            cost += 1000; // Rematch penalty
          }
          if (format === '3v3' && gSize === 2) {
            const tagA = getEntityCompTag(group[i]);
            const tagB = getEntityCompTag(group[j]);
            if (tagA !== tagB) {
              const hcA = getEntityHealerCount(group[i]);
              const hcB = getEntityHealerCount(group[j]);
              cost += 100 + Math.abs(hcA - hcB) * 50; // Composition mismatch penalty
            }
          }
        }
      }
      return cost;
    }

    function backtrack(remaining, currentPairs, currentRematches) {
      if (minRematches === 0) return; // Early exit when ideal 0-rematch 0-mismatch grouping is found!
      if (currentRematches >= minRematches) return; // Prune non-optimal branches

      if (remaining.length === 0) {
        if (currentRematches < minRematches) {
          minRematches = currentRematches;
          bestPairing = currentPairs.map(group => [...group]);
        }
        return;
      }

      if (remaining.length < gSize) {
        const groupCost = getGroupCost(remaining);
        const totalRematches = currentRematches + groupCost;
        if (totalRematches < minRematches) {
          minRematches = totalRematches;
          bestPairing = [...currentPairs, [...remaining]];
        }
        return;
      }

      const p1 = remaining[0];
      const rest = remaining.slice(1);

      function pickCombinations(candidates, count, startIdx, currentGroup) {
        if (currentGroup.length === count) {
          const group = [p1, ...currentGroup];
          const cost = getGroupCost(group);

          const usedSet = new Set(currentGroup);
          const nextRemaining = candidates.filter(x => !usedSet.has(x));

          currentPairs.push(group);
          backtrack(nextRemaining, currentPairs, currentRematches + cost);
          currentPairs.pop();
          return;
        }

        for (let i = startIdx; i < candidates.length; i++) {
          currentGroup.push(candidates[i]);
          pickCombinations(candidates, count, i + 1, currentGroup);
          currentGroup.pop();
          if (minRematches === 0) return;
        }
      }

      pickCombinations(rest, gSize - 1, 0, []);
    }

    backtrack(pool, [], 0);
    return bestPairing || [];
  }

  // Universal Life Persistence: the same finalists keep playing consecutive
  // Grand Final games until one competitor reaches 0 lives. No placement or
  // reset nodes are ever generated between final games — placement (deadlock
  // resolution) matches are only created after the champion is decided.
  if (activePlayers.length <= groupSize) {
    console.log(`[Tournament] Finals reached. Transitioning active players [${activePlayers.join(', ')}] to GRAND_FINAL.`);
    const sortedActive = seededShuffle(activePlayers, `${bracketSeed}:final:${nextRound}`);
    spawnMatchGroup(sortedActive, false, true, false, false);

    return { completed: false, nextRound };
  }

  const byLoss = {};
  for (const p of activePlayers) {
    const lc = stats[p].losses;
    if (!byLoss[lc]) byLoss[lc] = [];
    byLoss[lc].push(p);
  }

  function pairBucket(players, isLosers = false, bucketTag = 'wb') {
    if (!players || players.length === 0) return;

    // Pre-shuffle, then sort: Array#sort is stable, so entities the rest
    // criteria cannot separate keep their shuffled order. That gives a uniform
    // random tiebreak without an inconsistent comparator — `0.5 - Math.random()`
    // is not a valid comparator and biases toward the incoming order.
    let pool = seededShuffle(players, `${bracketSeed}:rest:${nextRound}:${bucketTag}`);

    const remainder = pool.length % groupSize;
    if (remainder !== 0) {
      pool.sort((a, b) => {
        const lastRestA = (stats[a].lastRestRound === currentRound) ? 1 : 0;
        const lastRestB = (stats[b].lastRestRound === currentRound) ? 1 : 0;
        if (lastRestA !== lastRestB) return lastRestA - lastRestB;
        if (stats[a].rests !== stats[b].rests) return stats[a].rests - stats[b].rests;
        if (stats[b].matchesPlayed !== stats[a].matchesPlayed) return stats[b].matchesPlayed - stats[a].matchesPlayed;
        return 0;
      });

      for (let r = 0; r < remainder; r++) {
        const restingEntity = pool.shift();
        stats[restingEntity].rests += 1;
        stats[restingEntity].lastRestRound = nextRound;
        console.log(`[Tournament] Entity ${restingEntity} set to status: REST for Round ${nextRound}.`);
      }
    }

    const optimalGroups = solveOptimalPairings(pool, groupSize);
    for (const grp of optimalGroups) {
      if (grp.length > 0) spawnMatchGroup(grp, isLosers);
    }
  }

  const wbPlayers = byLoss[0] || [];
  const lowerBuckets = Object.entries(byLoss)
    .filter(([k]) => parseInt(k) > 0)
    .flatMap(([, v]) => v);

  if (wbPlayers.length === 1 && lowerBuckets.length > 0) {
    console.log(`[Tournament] Top bucket leader ${wbPlayers[0]} set to status: PROTECTED_WAIT for Round ${nextRound}.`);
  } else if (wbPlayers.length > 1) {
    pairBucket(wbPlayers, false, 'wb');
  }

  const lbBuckets = Object.entries(byLoss)
    .filter(([k]) => parseInt(k) > 0)
    .sort(([a], [b]) => parseInt(a) - parseInt(b));

  for (const [lossCount, bucketPlayers] of lbBuckets) {
    pairBucket(bucketPlayers, true, `lb${lossCount}`);
  }

  return { completed: false, nextRound };
}

/**
 * Manually end a tournament — set status to completed, freeze current results.
 */
export async function endTournament(client, eventId) {
  const matches = getTournamentMatches(eventId);
  const completedMatches = matches.filter(m => m.status === 'completed');
  const event = getEvent(eventId);
  if (!event) return { success: false, error: 'Event not found' };

  let podium = {};
  try { podium = event.podium ? (typeof event.podium === 'string' ? JSON.parse(event.podium) : event.podium) : {}; } catch (e) {}

  if (!podium['1st'] && completedMatches.length > 0) {
    const lastMatch = completedMatches[completedMatches.length - 1];
    if (lastMatch.winner_id) {
      const runnerUp = lastMatch.player_ids.find(p => p !== lastMatch.winner_id && !String(p).includes('BYE')) || 'N/A';
      podium = { '1st': lastMatch.winner_id, '2nd': runnerUp, '3rd': 'N/A' };
    }
  }

  updateEvent(eventId, {
    status: 'completed',
    podium_json: JSON.stringify(podium),
    winners_json: JSON.stringify(podium['1st'] ? [podium['1st']] : [])
  });

  queueEventEmbedSync(client, eventId);
  return { success: true, podium };
}

/**
 * Restarts a specific tournament round or the whole tournament from scratch.
 * @param {string|number} roundTarget - 'all', 1, 2, etc.
 */
export async function restartTournamentRound(client, eventId, roundTarget) {
  const event = getEvent(eventId);
  if (!event) return { success: false, error: 'Event not found' };

  if (roundTarget === 'all' || roundTarget === 'clear' || roundTarget === 'blank') {
    clearTournamentMatches(eventId);
    releaseRoundClaims(eventId, 0);
    updateEvent(eventId, { podium_json: '{}', winners_json: '[]', status: 'active' });
    queueEventEmbedSync(client, eventId);
    return { success: true };
  }

  if (roundTarget === 1 || roundTarget === '1') {
    updateEvent(eventId, { podium_json: '{}', winners_json: '[]', status: 'active' });
    return await generateInitialTournamentMatches(client, eventId, { force: true });
  }

  const targetRoundNum = parseInt(roundTarget, 10);
  if (isNaN(targetRoundNum) || targetRoundNum < 1) {
    return { success: false, error: 'Invalid round number' };
  }

  // Clear matches from targetRoundNum onwards (placement deciders live outside
  // the bracket rounds, so they must be cleared explicitly — their deadlock
  // decisions are stale once the bracket changes).
  clearTournamentMatchesFromRound(eventId, targetRoundNum);
  clearPlacementMatches(eventId);
  releaseRoundClaims(eventId, targetRoundNum);
  updateEvent(eventId, { podium_json: '{}', winners_json: '[]', status: 'active' });

  const matches = getTournamentMatches(eventId);
  const prevRoundNum = targetRoundNum - 1;
  const prevRoundMatches = matches.filter(m => (m.round || 1) === prevRoundNum);

  if (prevRoundMatches.length > 0 && prevRoundMatches.every(m => m.status === 'completed' || m.status === 'cancelled')) {
    const roundWinners = prevRoundMatches.filter(m => m.status === 'completed').map(m => m.winner_id).filter(Boolean);
    if (roundWinners.length > 1) {
      const bracketSeed = String(event.bracket_seed || eventId);
      const shuffled = seededShuffle(roundWinners, `${bracketSeed}:restart:${targetRoundNum}`);
      const maxMatchNum = Math.max(...matches.map(m => m.match_number), 0);
      let matchNum = maxMatchNum + 1;
      for (let i = 0; i < shuffled.length; i += 2) {
        const p1 = shuffled[i];
        const p2 = shuffled[i + 1] || null;
        if (!p2) {
          createTournamentMatch({ id: `match_${eventId}_${targetRoundNum}_${matchNum}`, event_id: eventId, match_number: matchNum, round: targetRoundNum, player_ids: [p1, 'BYE§BYE§BYE (Auto-Advance)'], winner_id: p1, status: 'completed', declared_by: 'System (BYE)' });
        } else {
          createTournamentMatch({ id: `match_${eventId}_${targetRoundNum}_${matchNum}`, event_id: eventId, match_number: matchNum, round: targetRoundNum, player_ids: [p1, p2], status: 'pending' });
        }
        matchNum++;
      }
    }
  }

  queueEventEmbedSync(client, eventId);
  return { success: true };
}

/**
 * Re-opens a completed match or re-selects a winner on any node in the tree.
 * Automatically clears subsequent dependent rounds to keep tree consistent.
 */
export async function reopenOrChangeMatchWinner(client, eventId, matchId, newWinnerId, declaredByUserId) {
  const matches = getTournamentMatches(eventId);
  const currentMatch = matches.find(m => m.id === matchId);
  if (!currentMatch) return { success: false, error: 'Match not found' };

  const currentRound = currentMatch.round || 1;

  // Placement (deadlock-resolution) deciders live outside the bracket rounds
  // (round 0). Reopening one must never touch the bracket tree or the locked
  // 1st/2nd podium — it only re-resolves the tied position.
  if (currentMatch.is_placement_match === 1) {
    if (newWinnerId) {
      return await setAndAdvanceMatchWinner(client, eventId, matchId, newWinnerId, declaredByUserId);
    }
    resetMatchWinner(matchId);
    queueEventEmbedSync(client, eventId);
    return { success: true };
  }

  // Clear all subsequent rounds so bracket tree stays consistent. Placement
  // deciders depend on the bracket standings, so they are cleared together
  // with the affected rounds — they get regenerated (or not) by the next
  // round advancement.
  clearTournamentMatchesFromRound(eventId, currentRound + 1);
  clearPlacementMatches(eventId);
  // Those rounds no longer exist, so their advance claims must be released or
  // they could never be regenerated.
  releaseRoundClaims(eventId, currentRound + 1);
  updateEvent(eventId, { podium_json: '{}', winners_json: '[]', status: 'active' });

  if (newWinnerId) {
    // Re-select winner
    return await setAndAdvanceMatchWinner(client, eventId, matchId, newWinnerId, declaredByUserId);
  } else {
    // Re-open match (clear winner & status back to pending)
    resetMatchWinner(matchId);
    queueEventEmbedSync(client, eventId);
    return { success: true };
  }
}

/**
 * Generates role-balanced 3v3 teams from checked-in participants.
 * Prioritizes 1 Healer + 2 Non-Healers (HNN) per team.
 *
 * @param {Array} participants
 * @param {{seed?: string}} [options] seed makes the draw reproducible; omit for
 *   a fresh random draw each call.
 */
export function generateBalanced3v3Teams(participants = [], options = {}) {
  const teamSeed = options.seed ? String(options.seed) : null;
  const active = (participants || []).filter(p =>
    p && (p.status === 'accepted' || p.approval_status === 'approved') &&
    (p.checked_in === undefined || p.checked_in === 1)
  );

  const healers = active.filter(p => p.is_healer === 1);
  const nonHealers = active.filter(p => !p.is_healer);

  const totalPlayers = active.length;
  const numTeams = Math.floor(totalPlayers / 3);
  const remainderCount = totalPlayers % 3;

  const idealHealersRequired = numTeams;
  const healerCount = healers.length;
  const nonHealerCount = nonHealers.length;

  const hasImbalance = healerCount !== idealHealersRequired;

  let imbalanceMessage = null;
  if (healerCount < idealHealersRequired) {
    const missingHealers = idealHealersRequired - healerCount;
    imbalanceMessage = `⚠️ HEALER IMBALANCE: ${totalPlayers} participants create ${numTeams} teams.\n` +
      `Available healers: ${healerCount}. Ideal required: ${idealHealersRequired}.\n` +
      `${missingHealers} team(s) must play without a healer (NNN).\n` +
      `Matchmaking will prioritize HNN vs HNN and NNN vs NNN. Cross-composition matches occur only when unavoidable.`;
  } else if (healerCount > idealHealersRequired) {
    const excessHealers = healerCount - idealHealersRequired;
    imbalanceMessage = `⚠️ MULTI-HEALER NOTICE: ${totalPlayers} participants create ${numTeams} teams.\n` +
      `Available healers: ${healerCount}. Ideal required: ${idealHealersRequired}.\n` +
      `${excessHealers} team(s) will contain multiple healers (HHN).\n` +
      `Matchmaking will prioritize like-vs-like composition matching.`;
  }

  const shuffledHealers = seededShuffle(healers, teamSeed && `${teamSeed}:healers`);
  const shuffledNonHealers = seededShuffle(nonHealers, teamSeed && `${teamSeed}:nonhealers`);

  const teamSlots = Array.from({ length: numTeams }, () => []);

  // 1. Distribute 1 Healer per team slot first
  for (let i = 0; i < numTeams; i++) {
    if (shuffledHealers.length > 0) {
      teamSlots[i].push(shuffledHealers.shift());
    }
  }

  // 2. Fill 2 Non-Healers per team slot next
  for (let i = 0; i < numTeams; i++) {
    while (teamSlots[i].length < 3 && shuffledNonHealers.length > 0) {
      teamSlots[i].push(shuffledNonHealers.shift());
    }
  }

  // 3. Assign remaining healers if non-healers run out
  for (let i = 0; i < numTeams; i++) {
    while (teamSlots[i].length < 3 && shuffledHealers.length > 0) {
      teamSlots[i].push(shuffledHealers.shift());
    }
  }

  const teams = teamSlots.map((members, idx) => {
    const hCount = members.filter(m => m.is_healer === 1).length;
    let compTag = 'HEALER_TEAM';
    if (hCount === 0) compTag = 'NON_HEALER_TEAM';
    else if (hCount >= 2) compTag = 'MULTI_HEALER_TEAM';

    // Team entity keys carry each member's full compound key, so a user id is
    // recoverable from any slot. A name-only key ("alice|bob|carol") cannot be
    // resolved back to accounts: mentions break, and the healer lookup and
    // placement writes silently miss every member.
    const compoundId = members.map(makeParticipantKey).join('|');
    const memberNames = members.map(m => m.username || m.ign || m.user_id);

    return {
      team_id: `team_${idx + 1}_${hashSeed(compoundId).toString(36)}`,
      team_name: `Team ${idx + 1}`,
      compound_id: compoundId,
      member_names: memberNames,
      members,
      healer_count: hCount,
      composition_tag: compTag
    };
  });

  return {
    teams,
    healerCount,
    nonHealerCount,
    numTeams,
    remainderCount,
    idealHealersRequired,
    hasImbalance,
    imbalanceMessage,
    unassigned: [...shuffledHealers, ...shuffledNonHealers]
  };
}

