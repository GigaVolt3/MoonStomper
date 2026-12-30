import { LRUCache } from 'lru-cache';
import _discordPkg from 'discord.js';
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelType } = _discordPkg;
import fs from 'fs';
import path from 'path';
import { randomInt } from 'crypto';
import { fileURLToPath } from 'url';
import { getEvent, updateEvent, getParticipants, getTemplate, getCustomFields } from '../database/eventsDb.js';
import { getEventRoles } from '../database/eventRolesDb.js';
import { getClientInstance } from '../utils/clientInstance.js';
import { isImageEmoji, ensureGuildEmoji } from '../utils/emojiManager.js';
import { getProfile } from '../database/db.js';
import * as eventsDb from '../database/eventsDb.js';
import { participantsInState } from '../utils/turnout.js';
import { effectiveHealerFlag } from '../utils/healerRole.js';
import { getCachedPrimaryUrl } from '../utils/instanceRegistry.js';
import { pooledMap } from '../utils/bounded.js';
import { pairIntoGroups } from './tournamentPairing.js';







const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SPAWN_LEDGER_FILE = process.env.SPAWN_LEDGER_FILE || path.join(__dirname, '.recurring_spawn_ledger.json');
const SPAWN_LEDGER_MAX = 4000;

function readSpawnLedger() {
  try {
    if (fs.existsSync(SPAWN_LEDGER_FILE)) {
      const raw = fs.readFileSync(SPAWN_LEDGER_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed);
    }
  } catch {}
  return new Set();
}

let spawnLedger = readSpawnLedger();

function getSpawnLedger() {
  return spawnLedger;
}

function addSpawnLedger(key) {
  if (!key) return;
  try {
    spawnLedger.add(key);
    if (spawnLedger.size > SPAWN_LEDGER_MAX) {


      spawnLedger = new Set([...spawnLedger].slice(-SPAWN_LEDGER_MAX));
    }




fs.writeFileSync(SPAWN_LEDGER_FILE + '.tmp', JSON.stringify([...spawnLedger]), 'utf8');
    try {
      fs.renameSync(SPAWN_LEDGER_FILE + '.tmp', SPAWN_LEDGER_FILE);
    } catch {
      try { fs.copyFileSync(SPAWN_LEDGER_FILE + '.tmp', SPAWN_LEDGER_FILE); fs.unlinkSync(SPAWN_LEDGER_FILE + '.tmp'); } catch {}
    }
  } catch (err) {
    console.warn('[RecurringScheduler] Could not persist spawn ledger:', err.message);
  }
}








async function tdb(fnName, ...args) {
  return eventsDb[fnName](...args);
}




const FIELD_LIMIT = 1024;
const EMBED_LIMIT = 5900;

// Discord refuses a whole message when one field is over 1024 characters, the
// embed is over 6000 or there are more than 25 fields. Long rosters are cut so
// that the event post keeps updating.
function addEmbedFields(embed, ...fields) {
  for (const field of fields) {
    const data = embed.data || {};
    const used = (data.title?.length || 0) + (data.description?.length || 0) + (data.footer?.text?.length || 0)
      + (data.fields || []).reduce((sum, f) => sum + f.name.length + f.value.length, 0);
    const name = String(field.name).slice(0, 256);
    const room = Math.min(FIELD_LIMIT, EMBED_LIMIT - used - name.length);
    if ((data.fields?.length || 0) >= 25 || room < 20) return;
    let value = String(field.value || 'None');
    if (value.length > room) value = `${value.slice(0, room - 4)}\n...`;
    embed.addFields({ ...field, name, value });
  }
}

function isImageUrl(value) {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

const UNKNOWN_CHANNEL = 10003;
const UNKNOWN_MESSAGE = 10008;

/** gone is true only when Discord says the message no longer exists. */
async function findEventMessage(channel, messageId) {
  try {
    const message = await channel.messages.fetch(messageId);
    return { message: message || null, gone: !message };
  } catch (err) {
    return { message: null, gone: err?.code === UNKNOWN_MESSAGE, error: err };
  }
}

// Discord error codes are 5 digits and permanent (missing permission, unknown
// channel). Everything else is a timeout, rate limit or outage worth a retry.
const isTemporary = (err) => !(Number(err?.code) >= 10000);

/**
 * Posts a scheduled announcement once. The flag is set only after a
 * successful send (or a permanent failure), so a restart mid-send retries
 * instead of losing the announcement. Returns the sent message, or null.
 */
async function announceOnce({ client, event, flag, buildPayload }) {
  const bot = client || getClientInstance();
  if (!bot || bot.isDummy) return null;

  let channelId = event.channel_id;
  try {
    const cfg = typeof event.channel_config === 'string' ? JSON.parse(event.channel_config) : event.channel_config;
    if (cfg?.text?.mode === 'dedicated' && cfg.text.channelId) channelId = cfg.text.channelId;
  } catch {}

  if (!channelId) return null;
  try {
    const channel = await bot.channels.fetch(channelId);
    if (!channelMatchesGuild(channel, event)) {
      // A channel in the wrong server will never work; do not retry it every tick.
      await tdb('updateEvent', event.id, { [flag]: 1 });
      return null;
    }
    const guild = bot.guilds?.cache?.get(event.guild_id) || null;
    const embed = await buildEventEmbed(event.id, guild);
    const components = await buildEventComponents(event.id, guild);
    const sent = await channel.send({ ...buildPayload(), embeds: [embed], components });
    if (!sent) return null;
    // Flag only after a successful send, so a restart mid-send can retry.
    // A permanent failure also sets it, so a broken channel is not hammered.
    await tdb('updateEvent', event.id, { [flag]: 1 });
    // Later updates edit message_id inside channel_id, so a post in another
    // channel must not replace it.
    if (String(channelId) === String(event.channel_id)) {
      await tdb('updateEvent', event.id, { message_id: sent.id });
    }
    return sent;
  } catch (err) {
    console.warn(`[EventAnnounce] ${flag} for "${event.title}" failed: ${err.message}`);
    if (!isTemporary(err)) await tdb('updateEvent', event.id, { [flag]: 1 });
    return null;
  }
}

function getParticipantDisplayName(p) {
  if (!p) return 'Member';
  try {
    const profile = getProfile(p.user_id);
    if (profile && profile.game_username && profile.game_username.trim()) {
      return profile.game_username.trim();
    }
  } catch {}
  return p.username || 'Member';
}




function formatPlayerKey(pKey, useMention = true) {
  if (!pKey) return 'N/A';
  if (String(pKey).includes('|')) {
    return String(pKey).split('|').map(part => formatPlayerKey(part.trim(), useMention)).join(' + ');
  }
  if (String(pKey).includes('BYE')) return 'BYE (Auto-Advance)';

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
    return '**Start:** TBD';
  }
  const startSec = Math.floor(startMs / 1000);
  let timeStr = `**Start:** <t:${startSec}:F> (<t:${startSec}:R>)\n**UTC:** \`${formatUtcTime(startMs)}\``;

  const endMs = Number(event.end_time);
  if (endMs && !isNaN(endMs)) {
    const endSec = Math.floor(endMs / 1000);
    timeStr += `\n**End:** <t:${endSec}:F> (<t:${endSec}:R>)\n**UTC:** \`${formatUtcTime(endMs)}\``;
  }
  return timeStr;
}






// Discord refuses the whole message when a title is over 256 characters or all
// texts together are over 6000.
const clipText = (text, max) => (String(text).length > max ? `${String(text).slice(0, max - 1)}…` : String(text));

export async function buildEventEmbed(eventId, guild = null) {
  const event = getEvent(eventId);
  if (!event) return new EmbedBuilder().setTitle('Event Not Found').setColor('#ED4245');

  const participants = getParticipants(eventId);
  const customFields = getCustomFields(eventId);
  const eventRoles = getEventRoles(eventId);

  if (event.event_type === 'giveaway') {
    const embed = new EmbedBuilder()
      .setTitle(clipText(`Giveaway: ${event.title}`, 256))
      .setDescription(clipText(event.description || 'No description provided.', 3500))
      .setColor(event.embed_color || '#F1C40F')
      .setFooter({ text: `Giveaway ID: ${eventId}` });

    if (isImageUrl(event.banner_url)) {
      embed.setImage(event.banner_url);
    }

    addEmbedFields(embed, 
      { name: 'Reward', value: event.reward || '*To be announced*', inline: true },
      { name: 'Host', value: `<@${event.leader_id}>`, inline: true },
      { name: 'Max Winners', value: `${event.winner_count || 1}`, inline: true },
      { name: 'Date & Time', value: buildEventTimeString(event), inline: false }
    );

    const accepted = participantsInState(participants, event.require_approval ? 'approved' : 'accepted');
    addEmbedFields(embed, {
      name: `Registered Entries (${accepted.length})`,
      value: accepted.length > 0 ? accepted.map(p => `• <@${p.user_id}>`).slice(0, 30).join('\n') + (accepted.length > 30 ? `\n*...and ${accepted.length - 30} more*` : '') : '*No entries yet. Click Enter Giveaway below!*',
      inline: false
    });

    if (event.winners && event.winners.length > 0) {
      addEmbedFields(embed, {
        name: 'Winner(s)',
        value: event.winners.map(w => `**${w.username || w}**`).join('\n'),
        inline: false
      });
    }

    return embed;
  }

  if (event.event_type === 'tournament') {
    const embed = new EmbedBuilder()
      .setTitle(clipText(`Tournament (${event.tournament_format || '1v1'}): ${event.title}`, 256))
      .setDescription(clipText(event.description || 'No description provided.', 3500))
      .setColor(event.embed_color || '#E74C3C')
      .setFooter({ text: `Tournament ID: ${eventId}` });

    if (isImageUrl(event.banner_url)) {
      embed.setImage(event.banner_url);
    }

    const { getTournamentJudges, getTournamentMatches } = await import('../database/eventsDb.js');
    const judges = getTournamentJudges(eventId);
    const matches = getTournamentMatches(eventId);

    const judgesStr = judges.length > 0 ? judges.map(j => `<@${j}>`).join(', ') : '*None assigned yet*';

    addEmbedFields(embed, 
      { name: 'Reward', value: event.reward || '*No prize set*', inline: true },
      { name: 'Host', value: `<@${event.leader_id}>`, inline: true },
      { name: 'Format', value: `\`${event.tournament_format || '1v1'}\``, inline: true },
      { name: 'Date & Time', value: buildEventTimeString(event), inline: false },
      { name: 'Judges', value: judgesStr, inline: false }
    );

    if ((event.tournament_format || '1v1') === '3v3') {
      addEmbedFields(embed, {
        name: 'Team Mode',
        value: event.team_mode === 'fixed' ? 'Fixed (teams register together)' : 'Random (teams redrawn every round)',
        inline: true
      });
    }

    const accepted = participantsInState(participants, event.require_approval ? 'approved' : 'accepted');
    addEmbedFields(embed, {
      name: `Registered Players (${accepted.length})`,
      value: accepted.length > 0 ? accepted.map(p => `<@${p.user_id}>`).slice(0, 30).join('\n') + (accepted.length > 30 ? `\n*...and ${accepted.length - 30} more*` : '') : '*No players registered yet. Click Register below!*',
      inline: false
    });

    if (matches.length > 0) {



      const placementMatches = matches.filter(m => m.is_placement_match === 1);
      const bracketMatches = matches.filter(m => m.is_placement_match !== 1);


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

        for (const m of bracketMatches) {
          const pStr = (m.player_ids || []).map(p => formatPlayerKey(p)).join(' vs ');
          const winnerStr = m.winner_id ? ` **Winner:** ${formatPlayerKey(m.winner_id)}` : ' *(In progress)*';
          matchText += `**Match #${m.match_number}:** ${pStr}${winnerStr}\n`;
        }
      } else {

        const activeRound = rounds.find(r => roundMap[r].some(m => m.status === 'pending')) || maxRound;
        const activeMatches = roundMap[activeRound];
        const pendingCount = activeMatches.filter(m => m.status === 'pending').length;
        const doneCount = activeMatches.filter(m => m.status === 'completed' || m.status === 'cancelled').length;

        matchText += `**Round ${activeRound} status:** ${doneCount}/${activeMatches.length} completed (${pendingCount} pending)\n\n`;
        const previewMs = activeMatches.slice(0, 5);
        for (const m of previewMs) {
          const pStr = (m.player_ids || []).map(p => formatPlayerKey(p)).join(' vs ');
          const winnerStr = m.winner_id ? ` ${formatPlayerKey(m.winner_id)}` : ' *(Pending)*';
          matchText += `• **Match #${m.match_number}:** ${pStr}${winnerStr}\n`;
        }
        if (activeMatches.length > 5) {
          matchText += `*...and ${activeMatches.length - 5} more matches in Round ${activeRound}.*\n`;
        }
        const dashboardUrl = getCachedPrimaryUrl();
        if (isImageUrl(dashboardUrl)) {
          matchText += `\n**[View the full bracket on the dashboard](${dashboardUrl}/tournament/${eventId})**`;
        }
      }

      if (placementMatches.length > 0) {
        matchText += `\n**Standings deciders** *(no lives consumed — tied position only)*:\n`;
        for (const m of placementMatches) {
          const pStr = (m.player_ids || []).map(p => formatPlayerKey(p)).join(' vs ');
          const winnerStr = m.winner_id ? ` **Winner:** ${formatPlayerKey(m.winner_id)}` : ' *(In progress)*';
          matchText += `• **Match #${m.match_number}:** ${pStr}${winnerStr}\n`;
        }
      }

      addEmbedFields(embed, {
        name: 'Match Bracket',
        value: matchText.slice(0, 1024) || '*No matches generated yet.*',
        inline: false
      });
    }

    if (event.podium) {
      let podiumData = {};
      try {
        podiumData = typeof event.podium === 'string' ? JSON.parse(event.podium) : event.podium;
      } catch {}

      if (podiumData && Object.keys(podiumData).length > 0) {
        let podiumStr = '';
        if (podiumData['1st']) podiumStr += `**1st place:** ${formatPlayerKey(podiumData['1st'])}\n`;
        if (podiumData['2nd']) podiumStr += `**2nd place:** ${formatPlayerKey(podiumData['2nd'])}\n`;
        if (podiumData['3rd']) podiumStr += `**3rd place:** ${formatPlayerKey(podiumData['3rd'])}\n`;
        if (podiumStr) {
          addEmbedFields(embed, { name: 'Final Podium Standings', value: podiumStr, inline: false });
        }
      }
    }

    return embed;
  }

  const embed = new EmbedBuilder()
    .setTitle(clipText(event.title, 256))
    .setDescription(clipText(event.description || 'No description provided.', 3500))
    .setColor(event.embed_color || '#5865F2')
    .setFooter({ text: `Event ID: ${eventId}` });

  if (isImageUrl(event.banner_url)) {
    embed.setImage(event.banner_url);
  }


  addEmbedFields(embed, { name: 'Date & Time', value: buildEventTimeString(event), inline: false });


  const now = Date.now();
  let statusStr = '';
  if (event.status === 'paused') {
    statusStr = `⏸️ Event Paused (On Hold)`;
  } else if (event.status === 'completed') {
    statusStr = `Event completed`;
  } else if (event.status === 'cancelled') {
    statusStr = `Event cancelled`;
  } else if (event.status === 'deleted') {
    statusStr = `Event archived`;
  } else if (event.reg_open_time && now < event.reg_open_time) {
    statusStr = `Signups open at ${formatUtcTime(event.reg_open_time)}`;
  } else if (event.reg_close_time && now > event.reg_close_time) {
    statusStr = `Signups closed`;
  } else {
    statusStr = `Signups open`;
  }

  const accepted = participantsInState(participants, 'approved');
  const waitlist = participantsInState(participants, 'waitlist');
  const pending = participantsInState(participants, 'pending');
  const tentative = participantsInState(participants, 'tentative');
  const late = participantsInState(participants, 'late');
  const absent = participantsInState(participants, 'absent');

  let capStr = '';
  if (event.max_participants > 0) {
    capStr = ` (${accepted.length}/${event.max_participants})`;
  }

  addEmbedFields(embed, {
    name: 'Registration Status',
    value: `${statusStr}${capStr}${waitlist.length > 0 ? ` | Waitlist: ${waitlist.length}` : ''}${event.require_approval ? ` | Approval required` : ''}`,
    inline: false
  });


  if (customFields.length > 0) {
    addEmbedFields(embed, {
      name: 'Custom Form',
      value: `This event requires ${customFields.length} custom field response(s). Click **Register** below to fill them out.`,
      inline: false
    });
  }


  if (eventRoles.length > 0) {







    const resolvedEmojis = await pooledMap(
      eventRoles,
      async (role) => {
        if (role.emoji && isImageEmoji(role.emoji) && guild) {
          return ensureGuildEmoji(guild, role.emoji);
        }
        return null;
      },
      3
    );

    for (let idx = 0; idx < eventRoles.length; idx++) {
      const role = eventRoles[idx];
      let emojiStr = '';

      if (resolvedEmojis[idx]) {
        emojiStr = `<:${resolvedEmojis[idx].name}:${resolvedEmojis[idx].id}>`;
      } else if (role.emoji) {
        if (!isImageEmoji(role.emoji)) {
          emojiStr = role.emoji;
        } else {
          emojiStr = '';
        }
      }

      const roleParticipants = accepted.filter(p => p.role_selected === role.name);
      const slotStr = role.max_slots > 0 ? `${roleParticipants.length}/${role.max_slots}` : `${roleParticipants.length}`;
      const fieldName = `${emojiStr ? emojiStr + ' ' : ''}${role.name} (${slotStr})`;
      const fieldValue = roleParticipants.length > 0
        ? roleParticipants.map(p => `${getParticipantDisplayName(p)}`).join('\n')
        : 'No one registered yet';
      addEmbedFields(embed, { name: fieldName, value: fieldValue.slice(0, 1024), inline: true });
    }
    const unassigned = accepted.filter(p => !p.role_selected || !eventRoles.some(r => r.name === p.role_selected));
    if (unassigned.length > 0) {
      addEmbedFields(embed, { name: `Accepted (${unassigned.length})`, value: unassigned.map(p => `${getParticipantDisplayName(p)}`).join('\n').slice(0, 1024), inline: true });
    }
  } else if (event.template_id) {
    const template = getTemplate(event.template_id);
    if (template && template.roles && template.roles.length > 0) {
      for (const role of template.roles) {
        const roleParticipants = accepted.filter(p => p.role_selected === role.name);
        const name = role.max > 0 ? `${role.name} (${roleParticipants.length}/${role.max})` : `${role.name} (${roleParticipants.length})`;
        const value = roleParticipants.length > 0 ? roleParticipants.map(p => `${getParticipantDisplayName(p)}`).join('\n') : 'None';
        addEmbedFields(embed, { name, value, inline: true });
      }
    }
  } else {
    let acceptedStr = accepted.length > 0 ? accepted.map(p => `${getParticipantDisplayName(p)}`).join('\n') : 'None';
    addEmbedFields(embed, { name: `Accepted (${accepted.length})`, value: acceptedStr, inline: true });
  }

  if (pending.length > 0) {
    addEmbedFields(embed, { name: `Pending Approval (${pending.length})`, value: pending.map(p => `${getParticipantDisplayName(p)}`).join('\n').slice(0, 1024), inline: true });
  }
  if (waitlist.length > 0) {
    addEmbedFields(embed, { name: `Waitlist (${waitlist.length})`, value: waitlist.map(p => `${getParticipantDisplayName(p)}`).join('\n').slice(0, 1024), inline: true });
  }

  addEmbedFields(embed, 
    { name: `Tentative (${tentative.length})`, value: tentative.length > 0 ? tentative.map(p => `${getParticipantDisplayName(p)}`).join('\n') : 'None', inline: false },
    { name: `Late (${late.length})`, value: late.length > 0 ? late.map(p => `${getParticipantDisplayName(p)}`).join('\n') : 'None', inline: false },
    { name: `Absent (${absent.length})`, value: absent.length > 0 ? absent.map(p => `${getParticipantDisplayName(p)}`).join('\n') : 'None', inline: false }
  );

  return embed;
}








export async function buildEventComponents(eventId, guild) {
  const event = getEvent(eventId);
  if (!event) return [];

  const rows = [];
  const now = Date.now();
  const isPaused = event.status === 'paused';
  const isClosed = isPaused || event.status === 'completed' || event.status === 'cancelled' || event.status === 'deleted' || !!((event.reg_close_time && now > event.reg_close_time) || (event.reg_open_time && now < event.reg_open_time));

  if (event.event_type === 'giveaway') {
    // Closed sign-ups are exactly when winners get drawn, so only a drawn or
    // cancelled giveaway switches the button off.
    const drawOver = ['cancelled', 'deleted'].includes(event.status) || safeJsonList(event.winners ?? event.winners_json).length > 0;
    const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`event_signup_accepted_${eventId}`).setLabel('Enter Giveaway').setStyle(ButtonStyle.Success).setDisabled(isClosed),
      new ButtonBuilder().setCustomId(`event_signup_absent_${eventId}`).setLabel('Leave Giveaway').setStyle(ButtonStyle.Danger).setDisabled(isClosed),
      new ButtonBuilder().setCustomId(`event_giveaway_draw_${eventId}`).setLabel('Pick Winners').setStyle(ButtonStyle.Primary).setDisabled(drawOver)
    );
    return [row1];
  }

  if (event.event_type === 'tournament') {
    const dashboardUrl = getCachedPrimaryUrl();
    const tournamentPageUrl = `${dashboardUrl}/tournament/${eventId}`;
    const tournamentButtons = [
      new ButtonBuilder().setCustomId(`event_signup_accepted_${eventId}`).setLabel('Register Tournament').setStyle(ButtonStyle.Success).setDisabled(isClosed),
      new ButtonBuilder().setCustomId(`event_signup_absent_${eventId}`).setLabel('Leave Tournament').setStyle(ButtonStyle.Danger).setDisabled(isClosed),
    ];
    // setURL throws on an empty/non-http base URL when no web target is alive.
    if (isImageUrl(tournamentPageUrl)) {
      tournamentButtons.push(new ButtonBuilder().setLabel('Match History / Bracket').setStyle(ButtonStyle.Link).setURL(tournamentPageUrl));
    }
    const row1 = new ActionRowBuilder().addComponents(...tournamentButtons);
    // Organizer actions (generate matches, judges, declare winner, podium)
    // stay in the dashboard/Organizer tools, never on the public Discord embed.
    return [row1];
  }

  const eventRoles = getEventRoles(eventId);
  const customFields = getCustomFields(eventId);

  const hasCustomRoles = eventRoles.length > 0 || (event.template_id && getTemplate(event.template_id)?.roles?.length > 0);


  if (eventRoles.length > 0) {
    const participants = getParticipants(eventId);





    const resolvedEmojis = await pooledMap(
      eventRoles,
      async (role) => {
        if (role.emoji && isImageEmoji(role.emoji) && guild) {
          return ensureGuildEmoji(guild, role.emoji);
        }
        return null;
      },
      3
    );

    const roleOptions = eventRoles.map((role, idx) => {
      const taken = participants.filter(p => p.status === 'accepted' && p.role_selected === role.name).length;
      const isFull = role.max_slots > 0 && taken >= role.max_slots;
      const label = isFull
        ? `${role.name} (Full)`
        : role.max_slots > 0 ? `${role.name} (${taken}/${role.max_slots})` : role.name;
      const opt = { label: label.slice(0, 100), value: `register_${role.name}` };
      if (resolvedEmojis[idx]) {

        opt.emoji = resolvedEmojis[idx];
      } else if (role.emoji && !isImageEmoji(role.emoji)) {

        opt.emoji = role.emoji;
      }

      return opt;
    });

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(`event_role_select_${eventId}`)
      .setPlaceholder(isClosed ? 'Signups are closed...' : 'Select your role to register...')
      .setDisabled(isClosed)
      .addOptions(roleOptions.slice(0, 25));
    rows.push(new ActionRowBuilder().addComponents(selectMenu));
  } else if (event.template_id) {

    const template = getTemplate(event.template_id);
    if (template && template.roles && template.roles.length > 0) {
      const selectMenu = new StringSelectMenuBuilder()
        .setCustomId(`event_signup_select_${eventId}`)
        .setPlaceholder(isClosed ? 'Signups are closed...' : 'Select your role to sign up...')
        .setDisabled(isClosed)
        .addOptions(
          ...template.roles.map((r) => ({ label: r.name, value: `accepted_${r.name}` })).slice(0, 25)
        );
      rows.push(new ActionRowBuilder().addComponents(selectMenu));
    }
  } else {

    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`event_signup_accepted_${eventId}`).setLabel('Register').setStyle(ButtonStyle.Success).setDisabled(isClosed)
    ));
  }


  const row2Components = [
    new ButtonBuilder().setCustomId(`event_signup_tentative_${eventId}`).setLabel('Tentative').setStyle(ButtonStyle.Secondary).setDisabled(isClosed),
    new ButtonBuilder().setCustomId(`event_signup_late_${eventId}`).setLabel('Late').setStyle(ButtonStyle.Primary).setDisabled(isClosed),
    new ButtonBuilder().setCustomId(`event_signup_absent_${eventId}`).setLabel('Decline').setStyle(ButtonStyle.Danger).setDisabled(isClosed)
  ];

  row2Components[0];

  if (customFields.length > 0) {
    row2Components.push(
      new ButtonBuilder()
        .setCustomId(`event_form_${eventId}`)
        .setLabel('Fill Registration Form')
        .setStyle(ButtonStyle.Primary)
        
        .setDisabled(isClosed)
    );
  }

  const dashboardUrl = getCachedPrimaryUrl();
  const rosterUrl = `${dashboardUrl}/roster/${eventId}`;




  if (isImageUrl(rosterUrl)) {
    row2Components.push(
      new ButtonBuilder()
        .setLabel(isClosed ? 'View Roster' : 'Check Roster')
        .setStyle(ButtonStyle.Link)
        .setURL(rosterUrl)
    );
  }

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




function channelMatchesGuild(channel, event) {
  if (!channel) return false;
  if (!event?.guild_id) return true;
  if (!channel.guildId || String(channel.guildId) !== String(event.guild_id)) {
    console.warn(`[EventSync] Refusing to access channel ${channel.id} for event ${event.id}: guild mismatch (${channel.guildId} !== ${event.guild_id})`);
    return false;
  }
  return true;
}

// REST has no cached channel object, so ask Discord which server the
// channel belongs to before posting into it.
async function restChannelMatchesGuild(rest, event) {
  if (!event?.guild_id) return true;
  try {
    const channel = await rest.get(`/channels/${event.channel_id}`);
    if (!channel || String(channel.guild_id || '') !== String(event.guild_id)) {
      console.warn(`[EventSync] Refusing REST post to channel ${event.channel_id} for event ${event.id}: guild mismatch`);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const everyoneMentions = { parse: ['everyone'] };
const restEveryoneMentions = { parse: ['everyone'] };

export async function syncEventDiscordEmbed(client, eventId) {
  const clientInstance = client || getClientInstance();
  const isDummy = !clientInstance || clientInstance.isDummy;

  const event = getEvent(eventId);
  if (!event || !event.channel_id) return;


  let guild = null;
  if (!isDummy && clientInstance.guilds && event.guild_id) {
    guild = clientInstance.guilds.cache.get(event.guild_id) || null;
  }

  const embed = await buildEventEmbed(eventId, guild);
  const components = await buildEventComponents(eventId, guild);

  const isPastOrClosed = event.status === 'completed' || event.status === 'cancelled' || event.status === 'deleted';
  const eventStart = event.start_time || event.timestamp;
  const eventEnd = event.end_time && event.end_time > eventStart ? event.end_time : (eventStart ? eventStart + 7200000 : 0);
  const isTimePassed = eventEnd > 0 && Date.now() >= eventEnd;


  if (isPastOrClosed || isTimePassed) {
    if (event.message_id) {
      if (!isDummy && clientInstance.channels) {
        try {
          const channel = await clientInstance.channels.fetch(event.channel_id).catch(() => null);
          if (channel && !channelMatchesGuild(channel, event)) return;
          if (channel) {
            const message = await channel.messages.fetch(event.message_id).catch(() => null);
            if (message) {
              await message.edit({ embeds: [embed], components });
            }
          }
        } catch {}
      } else if (process.env.DISCORD_TOKEN) {
        try {
          const { REST, Routes } = await import('discord.js');
          const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
          if (!(await restChannelMatchesGuild(rest, event))) return;
          const payload = { embeds: [embed.toJSON()], components: components.map(c => c.toJSON()), allowed_mentions: { parse: [] } };
          await rest.patch(Routes.channelMessage(event.channel_id, event.message_id), { body: payload }).catch(() => null);
        } catch {}
      }
    }
    return;
  }

  if (!isDummy && clientInstance.channels) {
    try {
      const channel = await clientInstance.channels.fetch(event.channel_id).catch(err => {
        if (err?.code !== UNKNOWN_CHANNEL) throw err;
        return null;
      });
      if (channel && !channelMatchesGuild(channel, event)) return;
      if (channel) {
        if (event.message_id) {
          const { message, gone, error } = await findEventMessage(channel, event.message_id);
          if (message) {
            await message.edit({ embeds: [embed], components });
            return;
          }
          if (!gone) {
            console.warn(`[EventSync] Could not load the post of event ${eventId}, trying again on the next update: ${error?.message}`);
            return;
          }
        }
        const msgPayload = { embeds: [embed], components, allowedMentions: { parse: [] } };
        if (event.ping_everyone) {
          msgPayload.content = '@everyone';
          msgPayload.allowedMentions = everyoneMentions;
        }
        const sentMsg = await channel.send(msgPayload);
        if (sentMsg) {
          await tdb('updateEvent', eventId, { message_id: sentMsg.id });
        }
        return;
      }
    } catch (err) {
      console.warn(`[EventSync] Discord update of event ${eventId} failed: ${err.message}`);
      return;
    }
  }


  if (process.env.DISCORD_TOKEN) {
    try {
      const { REST, Routes } = await import('discord.js');
      const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
      if (!(await restChannelMatchesGuild(rest, event))) return;
      const payload = { embeds: [embed.toJSON()], components: components.map(c => c.toJSON()), allowed_mentions: { parse: [] } };
      if (event.ping_everyone && !event.message_id) {
        payload.content = '@everyone';
        payload.allowed_mentions = restEveryoneMentions;
      }

      if (event.message_id) {
        try {
          await rest.patch(Routes.channelMessage(event.channel_id, event.message_id), { body: payload });
          return;
        } catch (err) {
          // Post again only when the old message is really gone.
          if (err?.code !== UNKNOWN_MESSAGE) {
            console.warn(`[EventSync REST] Could not edit the post of event ${eventId}: ${err.message}`);
            return;
          }
        }
      }

      const created = await rest.post(Routes.channelMessages(event.channel_id), { body: payload }).catch(err => {
        console.error('[EventSync REST] Failed to post event message:', err.message);
        return null;
      });

      if (created && created.id) {
        await tdb('updateEvent', eventId, { message_id: created.id });
      }
    } catch (restErr) {
      console.error(`❌ [EventSync REST] Error syncing Discord embed for event ${eventId}:`, restErr.message);
    }
  }
}




// Posts a fresh Discord announcement for an event (embed, buttons, and
// optional @everyone ping). Unlike syncEventDiscordEmbed this always creates a
// new message, so admins can re-announce a tournament/event from Manage > Events.
export async function announceEventDiscord(client, eventId) {
  const event = getEvent(eventId);
  if (!event) return { ok: false, error: 'Event not found.' };
  if (!event.channel_id) {
    return { ok: false, error: 'Pick a Discord announcement channel in Edit event first.' };
  }
  const clientInstance = client || getClientInstance();
  const isDummy = !clientInstance || clientInstance.isDummy;
  let guild = null;
  if (!isDummy && clientInstance.guilds?.cache && event.guild_id) {
    guild = clientInstance.guilds.cache.get(event.guild_id) || null;
  }
  const embed = await buildEventEmbed(eventId, guild);
  const components = await buildEventComponents(eventId, guild);

  if (!isDummy && clientInstance.channels) {
    try {
      const channel = await clientInstance.channels.fetch(event.channel_id).catch(() => null);
      if (channel && !channelMatchesGuild(channel, event)) {
        return { ok: false, error: 'Announcement channel does not belong to this server.' };
      }
      if (channel) {
        const payload = { embeds: [embed], components, allowedMentions: { parse: [] } };
        if (event.ping_everyone) {
          payload.content = '@everyone';
          payload.allowedMentions = everyoneMentions;
        }
        const sent = await channel.send(payload);
        if (sent && sent.id) {
          await tdb('updateEvent', eventId, { message_id: sent.id });
          return { ok: true, messageId: sent.id };
        }
      }
    } catch (err) {
      console.error(`[EventAnnounce] Client send failed for ${eventId}:`, err.message);
    }
  }

  if (process.env.DISCORD_TOKEN) {
    try {
      const { REST, Routes } = await import('discord.js');
      const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
      if (!(await restChannelMatchesGuild(rest, event))) {
        return { ok: false, error: 'Announcement channel does not belong to this server.' };
      }
      const body = {
        embeds: [embed.toJSON()],
        components: components.map((c) => c.toJSON()),
        allowed_mentions: { parse: [] },
      };
      if (event.ping_everyone) {
        body.content = '@everyone';
        body.allowed_mentions = restEveryoneMentions;
      }
      const created = await rest.post(Routes.channelMessages(event.channel_id), { body });
      if (created && created.id) {
        await tdb('updateEvent', eventId, { message_id: created.id });
        return { ok: true, messageId: created.id };
      }
    } catch (err) {
      console.error(`[EventAnnounce] REST send failed for ${eventId}:`, err.message);
    }
  }
  return {
    ok: false,
    error: 'Could not post the announcement in Discord. Check the bot can send messages in that channel.',
  };
}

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
    } catch {}
  }


  if (process.env.DISCORD_TOKEN) {
    try {
      const { REST, Routes } = await import('discord.js');
      const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
      if (add) {
        await rest.put(Routes.guildMemberRole(guildId, userId, roleId)).catch(() => null);
      } else {
        await rest.delete(Routes.guildMemberRole(guildId, userId, roleId)).catch(() => null);
      }
    } catch {}
  }
}




export async function handleAutoChannelCreation(client, event) {
  if (!event || event.auto_channel_type === 'none' || !event.channel_id) return;
  const clientInstance = client || getClientInstance();
  if (!clientInstance || clientInstance.isDummy) return;

  try {
    const channel = await clientInstance.channels.fetch(event.channel_id).catch(() => null);
    if (!channelMatchesGuild(channel, event)) return;

    if (event.auto_channel_type === 'thread' && event.message_id) {
      const message = await channel.messages.fetch(event.message_id).catch(() => null);
      if (message && typeof message.startThread === 'function') {
        await message.startThread({
          name: `${event.title} - Discussion`,
          autoArchiveDuration: 1440
        }).catch(e => console.warn('[EventSync] Could not create thread:', e.message));
      }
    } else if (event.auto_channel_type === 'channel' && channel.guild) {
      // Not saved as a temporary channel: what people wrote there stays after the event.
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




export async function sendRecurringEventNotifications(client, event) {
  const clientInstance = client || getClientInstance();
  if (!clientInstance || clientInstance.isDummy) return;



  try {
    const { isBotActive } = await import('../utils/syncManager.js');
    if (!isBotActive()) return;
  } catch {}

  const dashboardUrl = getCachedPrimaryUrl();
  const rosterUrl = `${dashboardUrl}/roster/${event.id}`;




  const liveEvent = getEvent(event.id);
  if (!liveEvent) {
    console.warn(`[RecurringEvent] Skipping notification for unknown event ${event.id} ("${event.title || '?'}") — not present in local DB.`);
    return;
  }



  const existingMessageId = liveEvent.message_id || event.message_id || null;







  let alreadyAnnounced = false;
  if (event.channel_id) {
    try {
      const channel = await clientInstance.channels.fetch(event.channel_id).catch(() => null);
      if (channelMatchesGuild(channel, event) && channel.isTextBased()) {
        let guild = null;
        if (clientInstance.guilds && event.guild_id) {
          guild = clientInstance.guilds.cache.get(event.guild_id) || null;
        }

        const embed = await buildEventEmbed(event.id, guild);
        const components = await buildEventComponents(event.id, guild);
        const content = `${event.ping_everyone ? '@everyone ' : ''}**New session scheduled: ${event.title}**\nThis session is active again. Sign up below or at: ${rosterUrl}`;

        const notifyMentions = event.ping_everyone ? everyoneMentions : { parse: [] };
        if (existingMessageId && channel.messages?.fetch) {
          const existing = await channel.messages.fetch(existingMessageId).catch(() => null);
          if (existing) {
            await existing.edit({ content, embeds: [embed], components, allowedMentions: notifyMentions }).catch(() => null);
            alreadyAnnounced = true;
          }
        }

        if (!alreadyAnnounced) {
          const sentMsg = await channel.send({
            content,
            embeds: [embed],
            components,
            allowedMentions: notifyMentions
          }).catch(err => console.warn('[RecurringEvent] Could not send channel embed:', err.message));

          if (sentMsg) {
            updateEvent(event.id, { message_id: sentMsg.id });
          }
        }
      }
    } catch (e) {
      console.warn('[RecurringEvent] Channel notification error:', e.message);
    }
  }

  if (alreadyAnnounced) return;


  try {
    const { getRecentParticipantsForEvent } = await import('../database/eventsDb.js');
    const pastUsers = getRecentParticipantsForEvent(event.id, 14);

    for (const u of pastUsers) {
      try {
        const discordUser = await clientInstance.users.fetch(u.user_id).catch(() => null);
        if (discordUser) {
          const actionRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setLabel('View Roster & Register')
              .setStyle(ButtonStyle.Link)
              .setURL(rosterUrl)
          );

          await discordUser.send({
            embeds: [new EmbedBuilder()
              .setTitle(clipText(`New session scheduled: ${event.title}`, 256))
              .setDescription(`A new session of **${event.title}** is scheduled.\n\nSign up on the roster:`)
              .setColor(event.embed_color || '#5865F2')
              .setFooter({ text: `Event ID: ${event.id}` })
            ],
            components: [actionRow]
          }).catch(() => null);
        }
      } catch {}
    }
  } catch (err) {
    console.warn('[RecurringEvent] DM invitation error:', err.message);
  }
}














export function findMissedSessions(members, now) {
  const sorted = [...members].sort((a, b) => ((a.start_time || a.timestamp) || 0) - ((b.start_time || b.timestamp) || 0));
  const last = sorted[sorted.length - 1];
  const missed = [];
  for (const member of sorted) {
    if (member.id === last.id) continue;
    if (member.status === 'completed' || member.status === 'cancelled' || member.status === 'deleted') continue;
    const mStart = member.start_time || member.timestamp;
    if (!mStart) continue;
    const mEnd = member.end_time && member.end_time > mStart ? member.end_time : mStart + 7200000;
    if (now >= mEnd) missed.push(member);
  }
  return missed;
}

const DAY_MS = 86400000;



const WEEKDAY_INDEX = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6
};

export function normalizeRecurrenceDays(days, fallbackWeekday) {
  if (Array.isArray(days) && days.length > 0) {
    const out = [];
    for (const d of days) {
      const idx = WEEKDAY_INDEX[String(d).trim().toLowerCase()];
      if (idx !== undefined && !out.includes(idx)) out.push(idx);
    }
    if (out.length > 0) return out;
  }

  return [fallbackWeekday];
}







export function computeNextSessionStart(headStartMs, afterMs, weekdayIndexes, recurrenceType, recurrenceWeeks) {
  const head = new Date(headStartMs);
  let best = null;

  if (recurrenceType === 'monthly') {
    // Monthly means the same calendar day each month in UTC: the 31st falls
    // back to the last day of a shorter month, then returns to the 31st.
    const anchorDay = head.getUTCDate();
    const timeOfDayMs = ((headStartMs % DAY_MS) + DAY_MS) % DAY_MS;
    let year = head.getUTCFullYear();
    let month = head.getUTCMonth();
    for (let i = 0; i < 600; i++) {
      const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const t = Date.UTC(year, month, Math.min(anchorDay, daysInMonth)) + timeOfDayMs;
      if (t > afterMs) { best = t; break; }
      month += 1;
      if (month > 11) { month = 0; year += 1; }
    }
  } else {
    const cycleDays = recurrenceType === 'biweekly' ? 14 : 7;
    const headWeekday = head.getUTCDay();
    for (const wd of weekdayIndexes) {
      const delta = (wd - headWeekday + 7) % 7;
      let t = headStartMs + delta * DAY_MS;
      if (t <= afterMs) {
        const k = Math.floor((afterMs - t) / (cycleDays * DAY_MS)) + 1;
        t += k * cycleDays * DAY_MS;
      }
      if (!best || t < best) best = t;
    }
  }


  if (best && recurrenceWeeks > 0) {
    const bound = headStartMs + recurrenceWeeks * 7 * DAY_MS;
    if (best >= bound) return null;
  }
  return best;
}

export async function processRecurringEvents(client) {
  try {
    const { getRecurringEventSeries, updateEvent, createEvent, cloneEventMetadata, findEventBySeriesAndStart } = await import('../database/eventsDb.js');
    const { createHash } = await import('crypto');


    const allEvents = getRecurringEventSeries();
    const now = Date.now();





    const spawnedThisRun = new Set();







    const ledger = new Set(getSpawnLedger());




    const seriesMap = new Map();
    for (const ev of allEvents) {
      if (!ev.recurrence_type || ev.recurrence_type === 'none') continue;
      if (ev.status === 'deleted' || ev.status === 'cancelled') continue;
      const key = ev.series_id || ev.id;
      if (!seriesMap.has(key)) seriesMap.set(key, []);
      seriesMap.get(key).push(ev);
    }

    const spawnForSeries = async (ev, nextStartMs) => {
      const durationMs = ((ev.end_time && ev.end_time > (ev.start_time || ev.timestamp))
        ? ev.end_time : (ev.start_time || ev.timestamp) + 7200000) - (ev.start_time || ev.timestamp);
      const nextEndMs = nextStartMs + Math.max(durationMs, 3600000);
      const moveBy = nextStartMs - (ev.start_time || ev.timestamp);
      const shifted = (time) => (time ? time + moveBy : time);
      const seriesId = ev.series_id || ev.id;
      const spawnKey = `${seriesId}:${nextStartMs}`;



      if (spawnedThisRun.has(spawnKey)) return;
      spawnedThisRun.add(spawnKey);



      if (ledger.has(spawnKey)) {
        console.log(`[RecurringScheduler] Skipping spawn for "${ev.title}" at ${new Date(nextStartMs).toISOString()} — already spawned by this host before (ledger).`);
        return;
      }





      const alreadyExists = findEventBySeriesAndStart(seriesId, nextStartMs, seriesId);
      if (alreadyExists) {
        console.log(`[RecurringScheduler] Skipping spawn for "${ev.title}" at ${new Date(nextStartMs).toISOString()} — session ${alreadyExists.id.slice(0, 8)} already exists.`);
        return;
      }

      console.log(`🔄 [RecurringScheduler] Spawning new session instance for "${ev.title}" (Series: ${seriesId}) for date: ${new Date(nextStartMs).toISOString()}`);







      const idHash = createHash('sha256').update(`rec-series:${seriesId}:${nextStartMs}`).digest('hex');
      const newEventId = `${idHash.slice(0, 8)}-${idHash.slice(8, 12)}-${idHash.slice(12, 16)}-${idHash.slice(16, 20)}-${idHash.slice(20, 32)}`;






      try {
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
        // The sign-up window moves with the session. Copied as it was, it would already be over.
        reg_open_time: shifted(ev.reg_open_time),
        reg_close_time: shifted(ev.reg_close_time),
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
        team_mode: ev.team_mode,
        series_id: seriesId,
        max_lives: ev.max_lives,
        placement_mode: ev.placement_mode
      });
      } catch (e) {
        const msg = String(e.message || '');
        if (msg.includes('UNIQUE constraint') || msg.includes('unique') || msg.includes('already exists')) {
          console.log(`[RecurringScheduler] Race lost for "${ev.title}" at ${new Date(nextStartMs).toISOString()} — duplicate rejected by DB.`);
          addSpawnLedger(spawnKey);
          return;
        }
        throw e;
      }
      // Noted only after the session exists, otherwise a failed insert would block it for good.
      addSpawnLedger(spawnKey);


      await cloneEventMetadata(ev.id, newEventId);





      const { getEventRoles, saveEventRolesBatch } = await import('../database/eventRolesDb.js');
      const newRoles = getEventRoles(newEventId);
      if (!newRoles || newRoles.length === 0) {
        const headId = ev.series_id || ev.id;
        const head = allEvents.find(e => e.id === headId);
        if (head) {
          const headRoles = getEventRoles(head.id);
          if (headRoles && headRoles.length > 0) {
            saveEventRolesBatch(newEventId, headRoles);
            console.log(`🔄 [RecurringScheduler] Inherited ${headRoles.length} role(s) from series head for "${ev.title}"`);
          }
        }
      }

      const clientInstance = client || getClientInstance();








      const newEv = {
        ...ev,
        id: newEventId,
        message_id: null,
        series_id: seriesId,
        start_time: nextStartMs,
        timestamp: nextStartMs,
        end_time: nextEndMs,
        reg_open_time: shifted(ev.reg_open_time),
        reg_close_time: shifted(ev.reg_close_time),
        status: 'published',
        dm_15min_sent: 0,
        announcement_9hr_sent: 0,
        event_started_sent: 0
      };
      await sendRecurringEventNotifications(clientInstance, newEv);
    };

    for (const [, members] of seriesMap) {
      members.sort((a, b) => ((a.start_time || a.timestamp) || 0) - ((b.start_time || b.timestamp) || 0));
      const head = members[0];
      const headStart = head.start_time || head.timestamp;
      if (!headStart) continue;







      for (const missed of findMissedSessions(members, now)) {
        // A paused session was put on hold on purpose; it is not auto-completed.
        if (missed.status === 'paused') continue;
        updateEvent(missed.id, {
          status: 'completed',
          updated_at: Date.now()
        });
        console.log(`🔄 [RecurringScheduler] Catch-up: marked missed session "${missed.title}" (${new Date(missed.start_time || missed.timestamp).toISOString()}) as completed.`);






        if (missed.message_id) {
          await syncEventDiscordEmbed(client, missed.id);
        }
      }

      // A spawned session whose announcement crashed after creation still has
      // no message; post it again instead of leaving it silent forever.
      for (const m of members) {
        const mStart = m.start_time || m.timestamp;
        if (m.status === 'published' && m.series_id && !m.message_id && m.channel_id && mStart && mStart > now - DAY_MS) {
          await syncEventDiscordEmbed(client, m.id);
        }
      }

      const lastSession = members[members.length - 1];
      if (lastSession.status === 'paused') continue;
      const lastStart = lastSession.start_time || lastSession.timestamp;
      if (!lastStart) continue;
      const lastEnd = lastSession.end_time && lastSession.end_time > lastStart ? lastSession.end_time : lastStart + 7200000;
      const type = lastSession.recurrence_type;
      const weeks = lastSession.recurrence_weeks || 0;
      const days = normalizeRecurrenceDays(lastSession.recurrence_days, new Date(headStart).getUTCDay());








      if (lastStart > now) {
        continue;
      }



      if (now >= lastEnd) {
        // The scheduler tick may already have completed this session in the
        // same run; do not update or post twice.
        const alreadyCompleted = lastSession.status === 'completed';
        if (!alreadyCompleted) updateEvent(lastSession.id, {
          status: 'completed',
          updated_at: Date.now()
        });




        if (!alreadyCompleted && lastSession.message_id) await syncEventDiscordEmbed(client, lastSession.id);




        let nextStart = computeNextSessionStart(headStart, lastStart, days, type, weeks);
        while (nextStart && nextStart <= now) {
          nextStart = computeNextSessionStart(headStart, nextStart, days, type, weeks);
        }
        if (nextStart) {
          await spawnForSeries(lastSession, nextStart);
        }
      }
    }
  } catch (err) {
    console.warn('[RecurringScheduler] Error processing recurring events:', err.stack || err.message);
  }
}




const preEventDmsSent = new LRUCache({ max: 5000, ttl: 60 * 60 * 1000 });

async function sendPreEventDMs(client) {
  try {
    const { getPublishedEvents, updateEvent } = await import('../database/eventsDb.js');
    const allEvents = getPublishedEvents();
    const now = Date.now();
    const window15Min = 15 * 60 * 1000;

    for (const ev of allEvents) {
      if (ev.status !== 'published') continue;
      if (ev.dm_15min_sent) continue;

      const startTime = ev.start_time || ev.timestamp;
      const timeUntilStart = startTime - now;


      if (timeUntilStart <= window15Min && timeUntilStart > -300000) {
        const participants = getParticipants(ev.id);
        const accepted = participantsInState(participants, 'approved');
        const DASHBOARD_URL = getCachedPrimaryUrl();
        const rosterUrl = `${DASHBOARD_URL}/roster/${ev.id}`;
        const startSec = Math.floor(startTime / 1000);

        console.log(`⏰ [PreEventDM] Sending 15-min DMs for "${ev.title}" to ${accepted.length} participants`);


        const bot = client || getClientInstance();
        if (!bot || bot.isDummy) continue;

        for (const p of accepted) {
          // After an interrupted sweep the next one continues with the others.
          const sentKey = `${ev.id}:${startTime}:${p.user_id}`;
          if (preEventDmsSent.has(sentKey)) continue;
          preEventDmsSent.set(sentKey, true);
          try {
            const clientInstance = client || getClientInstance();
            const discordUser = await clientInstance.users.fetch(p.user_id).catch(() => null);
            if (discordUser) {
              await discordUser.send({
                embeds: [new EmbedBuilder()
                  .setTitle(`Event starting soon`)
                  .setDescription(`**${ev.title}**\n\n**Starts:** <t:${startSec}:F> (<t:${startSec}:R>)\n\n[View Roster & Event Details](${rosterUrl})`)
                  .setColor('#F39C12')
                  .setFooter({ text: `Event ID: ${ev.id}` })
                ]
              }).catch(() => null);
            }
          } catch {}
        }
        // Mark sent only after the sweep, so a crash mid-sweep retries
        // instead of silently dropping everyone's reminder.
        updateEvent(ev.id, { dm_15min_sent: 1 });
      }
    }
  } catch (err) {
    console.warn('[PreEventDM] Error:', err.message);
  }
}





async function sendEventDayAnnouncements(client) {
  try {
    const { getPublishedEvents } = await import('../database/eventsDb.js');
    const allEvents = getPublishedEvents();
    const now = Date.now();
    const window9Hr = 9 * 60 * 60 * 1000;

    for (const ev of allEvents) {
      if (ev.status !== 'published') continue;
      if (ev.announcement_9hr_sent) continue;

      const startTime = ev.start_time || ev.timestamp;
      const timeUntilStart = startTime - now;


      if (timeUntilStart <= window9Hr && timeUntilStart > 0) {

        const sent = await announceOnce({
          client,
          event: ev,
          flag: 'announcement_9hr_sent',
          buildPayload: () => (ev.ping_everyone
            ? { content: '@everyone', allowedMentions: { parse: ['everyone'] } }
            : { allowedMentions: { parse: [] } })
        });
        if (sent) console.log(`📢 [EventDayAnnounce] 9-hour announcement posted for "${ev.title}"`);
      }
    }
  } catch (err) {
    console.warn('[EventDayAnnounce] Error:', err.message);
  }
}




async function sendEventStartAnnouncements(client) {
  try {
    const { getPublishedEvents } = await import('../database/eventsDb.js');
    const allEvents = getPublishedEvents();
    const now = Date.now();

    for (const ev of allEvents) {
      if (ev.status !== 'published') continue;
      if (ev.event_started_sent) continue;

      const startTime = ev.start_time || ev.timestamp;
      if (!startTime) continue;
      const timeSinceStart = now - startTime;


      if (timeSinceStart >= 0 && timeSinceStart < 7200000) {

        const sent = await announceOnce({
          client,
          event: ev,
          flag: 'event_started_sent',
          buildPayload: () => ({
            content: `${ev.ping_everyone ? '@everyone ' : ''}**${ev.title}** has started.`,
            allowedMentions: { parse: ev.ping_everyone ? ['everyone'] : [] }
          })
        });
        if (sent) console.log(`🚀 [EventStartAnnounce] Event start announcement posted for "${ev.title}"`);
      }
    }
  } catch (err) {
    console.warn('[EventStartAnnounce] Error:', err.message);
  }
}




async function createEventChannels(client) {
  try {
    const { getPublishedEvents, updateEvent } = await import('../database/eventsDb.js');
    const allEvents = getPublishedEvents();
    const now = Date.now();

    for (const ev of allEvents) {
      if (ev.status !== 'published') continue;
      if (!ev.channel_config) continue;

      const startTime = ev.start_time || ev.timestamp;
      const timeUntilStart = startTime - now;

      if (timeUntilStart > 60000 || timeUntilStart < -900000) continue;

      let cfg;
      try {
        cfg = typeof ev.channel_config === 'string' ? JSON.parse(ev.channel_config) : ev.channel_config;
      } catch { continue; }

      const clientInstance = client || getClientInstance();
      if (!clientInstance || clientInstance.isDummy || !ev.guild_id) continue;
      const guild = clientInstance.guilds.cache.get(ev.guild_id);
      if (!guild) continue;

      const channelUpdates = {};
      const safeName = ev.title.replace(/[^a-z0-9\s-]/gi, '').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 50) || 'event';


      if (cfg.text && cfg.text.mode === 'temp' && !ev.temp_text_channel_id) {
        try {
          const textCh = await guild.channels.create({
            name: `-${safeName}`,
            type: ChannelType.GuildText,
            topic: `Temporary text channel for event: ${ev.title}`,
            reason: `Auto-created for event: ${ev.title}`
          });
          channelUpdates.temp_text_channel_id = textCh.id;
          // Persist now, so a crash before the voice channel exists cannot leak this one.
          updateEvent(ev.id, { temp_text_channel_id: textCh.id });
          console.log(`✅ [EventChannels] Created temp text channel #${textCh.name} for "${ev.title}"`);
        } catch (e) { console.warn('[EventChannels] Temp text create error:', e.message); }
      }


      if (cfg.voice && cfg.voice.mode === 'temp' && !ev.temp_voice_channel_id) {
        try {
          const voiceCh = await guild.channels.create({
            name: `${ev.title}`.slice(0, 50),
            type: ChannelType.GuildVoice,
            reason: `Auto-created for event: ${ev.title}`
          });
          channelUpdates.temp_voice_channel_id = voiceCh.id;
          updateEvent(ev.id, { temp_voice_channel_id: voiceCh.id });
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








export async function deleteTempChannel(client, channelId, reason, guildId = null) {
  if (!channelId || !client?.channels?.fetch) return false;
  try {
    let missing = false;
    const ch = await client.channels.fetch(channelId).catch((err) => {
      if (err?.code === 10003) missing = true;
      return null;
    });
    if (!ch && !missing) return false;
    if (ch && guildId && String(ch.guildId || '') !== String(guildId)) return false;
    if (ch) {
      const deleted = await ch.delete(reason).then(() => true).catch(() => false);
      if (!deleted) return false;
    }
    return true;
  } catch {
    return false;
  }
}




async function cleanupEventChannels(client) {
  try {
    const { getEndedEventsWithTempChannels, updateEvent } = await import('../database/eventsDb.js');
    const now = Date.now();




    const allEvents = getEndedEventsWithTempChannels(now);

    for (const ev of allEvents) {
      // Events without an end time still end two hours after they start.
      const effectiveEnd = ev.end_time || ((ev.start_time || ev.timestamp) ? (ev.start_time || ev.timestamp) + 7200000 : 0);
      if (!effectiveEnd || now < effectiveEnd) continue;
      if (!ev.temp_text_channel_id && !ev.temp_voice_channel_id) continue;

      const clientInstance = client || getClientInstance();
      if (!clientInstance || clientInstance.isDummy) continue;

      const cleanedUp = {};
      const reason = `Event "${ev.title}" ended — auto-cleanup`;

      if (
        ev.temp_text_channel_id &&
        await deleteTempChannel(clientInstance, ev.temp_text_channel_id, reason, ev.guild_id)
      ) {
        cleanedUp.temp_text_channel_id = null;
        console.log(`🗑️ [EventChannels] Deleted temp text channel for "${ev.title}"`);
      }

      if (
        ev.temp_voice_channel_id &&
        await deleteTempChannel(clientInstance, ev.temp_voice_channel_id, reason, ev.guild_id)
      ) {
        cleanedUp.temp_voice_channel_id = null;
        console.log(`🗑️ [EventChannels] Deleted temp voice channel for "${ev.title}"`);
      }

      if (Object.keys(cleanedUp).length > 0) {
        updateEvent(ev.id, cleanedUp);
      }
    }
  } catch (err) {
    console.warn('[EventChannels] Cleanup error:', err.message);
  }
}




const DAY = 86400000;

/**
 * When the clock may end an event, in ms (0 = never).
 * A tournament ends when its winner is known and a giveaway when its winners
 * are drawn. Ending them two hours after the start stopped judges in the middle
 * of a bracket and made it impossible to draw a prize. They only end by
 * themselves when they were clearly forgotten.
 */
export function automaticEndMs(ev, matches = []) {
  const start = ev.start_time || ev.timestamp;
  if (!start) return 0;
  const end = ev.end_time && ev.end_time > start ? ev.end_time : start + 7200000;
  if (ev.event_type === 'giveaway') return end + 7 * DAY;
  if (ev.event_type !== 'tournament') return end;
  if (!matches.length) return end + DAY;
  const newestMatch = Math.max(...matches.map((m) => Number(m.created_at) || 0));
  return Math.max(end, newestMatch) + 7 * DAY;
}

export async function runEventSchedulerTick(client) {





  const { isBotActive } = await import('../utils/syncManager.js');
  if (!isBotActive()) return;
  try {
    const { getPublishedEvents, updateEvent, getPendingReminders, claimReminder, releaseReminder, getTournamentMatches } = await import('../database/eventsDb.js');
    const now = Date.now();


    const allPublished = getPublishedEvents();
    for (const ev of allPublished) {
      const matches = ev.event_type === 'tournament' ? getTournamentMatches(ev.id) : [];
      if (isStalledTournament(matches)) {
        const resumed = await resumeStalledTournament(client, ev.id).catch(err => {
          console.warn(`[EventScheduler] Could not resume "${ev.title}": ${err.message}`);
          return false;
        });
        if (resumed) continue;
      }
      const end = automaticEndMs(ev, matches);
      if (end && now >= end) {
        updateEvent(ev.id, { status: 'completed', updated_at: now });
        console.log(`✅ [EventScheduler] Auto-completed past event "${ev.title}" (ID: ${ev.id}, ended at ${new Date(end).toISOString()})`);
        if (ev.message_id) {
          syncEventDiscordEmbed(client, ev.id).catch(() => null);
        }
      }
    }

    const pending = getPendingReminders();

    for (const rem of pending) {
      const event = getEvent(rem.event_id);
      const start = event?.start_time || event?.timestamp;
      const end = event?.end_time && event?.end_time > start ? event.end_time : (start ? start + 7200000 : 0);
      const isPastOrClosed = !event || event.status !== 'published' || (end && now >= end) || (start && (now - start > 7200000));

      const bot = client || getClientInstance();
      if (!isPastOrClosed && event.channel_id && (!bot || bot.isDummy)) continue;

      // Taken before sending, so a restart in between cannot remind people twice.
      if (!claimReminder(rem.id) || isPastOrClosed || !event.channel_id) continue;
      try {
        const channel = await bot.channels.fetch(event.channel_id);
        if (!channelMatchesGuild(channel, event)) continue;
        const roleMention = rem.target_role_id ? `<@&${rem.target_role_id}> ` : '';
        await channel.send({
          content: `⏰ **Event Reminder:** ${roleMention}**${event.title}** is starting soon! (${formatUtcTime(event.start_time || event.timestamp)})`,
          allowedMentions: { roles: rem.target_role_id ? [String(rem.target_role_id)] : [] }
        });
      } catch (err) {
        console.warn(`[EventScheduler] Reminder for "${event.title}" failed: ${err.message}`);
        if (isTemporary(err)) releaseReminder(rem.id);
      }
    }


    await processRecurringEvents(client);


    await sendPreEventDMs(client);


    await sendEventDayAnnouncements(client);


    await sendEventStartAnnouncements(client);


    await createEventChannels(client);


    await cleanupEventChannels(client);

  } catch (e) {
    console.warn('[EventScheduler] Error processing event scheduler tick:', e.message);
  }
}






export function createSingleFlight(fn) {
  let running = false;
  return async (...args) => {
    if (running) return { skipped: true };
    running = true;
    try {
      return { skipped: false, value: await fn(...args) };
    } finally {
      running = false;
    }
  };
}




let eventSchedulerInterval = null;
const runSchedulerTickOnce = createSingleFlight(runEventSchedulerTick);

function reportTick(result, label) {
  if (result?.skipped) {
    console.warn(`[EventScheduler] ${label} tick skipped — previous tick still running.`);
  }
}

export function startEventScheduler(client) {
  if (eventSchedulerInterval) return;


  runSchedulerTickOnce(client)
    .then((r) => reportTick(r, 'Initial'))
    .catch(err => console.warn('[EventScheduler] Initial sweep error:', err.message));

  eventSchedulerInterval = setInterval(() => {
    runSchedulerTickOnce(client)
      .then((r) => reportTick(r, 'Interval'))
      .catch(err => console.warn('[EventScheduler] Interval tick error:', err.message));
  }, 60000);

  console.log('⏰ [EventScheduler] Event reminder & lifecycle scheduler started.');
}

export function stopEventScheduler() {
  if (eventSchedulerInterval) {
    clearInterval(eventSchedulerInterval);
    eventSchedulerInterval = null;
  }
}





export async function generateInitialTournamentMatches(client, eventId, options = {}) {
  const event = await tdb('getEvent', eventId);
  if (!event) return { success: false, error: 'Event not found' };

  const existingMatches = await tdb('getTournamentMatches', eventId);
  const hasSelectedWinners = existingMatches.some(m => m.status === 'completed' && !m.player_ids.some(p => String(p).includes('BYE')));

  if (hasSelectedWinners && !options.force) {
    return { success: false, error: 'Matches are already in progress with winners declared. Use "Restart" to select which round or whole tournament to reset.' };
  }

  const participants = await tdb('getParticipants', eventId);
  const accepted = participantsInState(participants, event.require_approval ? 'approved' : 'accepted');
  if (accepted.length < 2) return { success: false, error: 'At least 2 registered competitors required.' };




  const tentativePlayers = participants.filter(p => p.status === 'tentative');
  for (const p of tentativePlayers) {
    await tdb('updateParticipantStatus', eventId, p.user_id, 'absent');
  }
  if (tentativePlayers.length > 0) {
    console.log(`[Tournament] ${tentativePlayers.length} tentative competitor(s) auto-marked as absent (bracket locked).`);
  }



  const { getProfile } = await import('../database/db.js');
  function makePlayerKey(participant) {
    const profile = getProfile(participant.user_id);
    const ign = (profile?.game_username || '').trim() || participant.username;
    const discordName = participant.username || `User ${participant.user_id}`;
    return `${participant.user_id}§${discordName}§${ign}`;
  }

  const shuffled = [...accepted].sort(() => 0.5 - Math.random());
  const format = event.tournament_format || '1v1';
  let matchNum = 1;
  let matchWarning = null;

  const BYE = 'BYE§BYE§BYE (Auto-Advance)';

  // The old bracket goes only when the new one can really be made (see 3v3).
  if (format !== '3v3') await tdb('clearTournamentMatches', eventId);

  if (format === '1v1') {
    for (let i = 0; i < shuffled.length; i += 2) {
      const p1 = makePlayerKey(shuffled[i]);
      const p2 = shuffled[i + 1] ? makePlayerKey(shuffled[i + 1]) : null;

      if (!p2) {
        await tdb('createTournamentMatch', {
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
        await tdb('createTournamentMatch', {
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
      await tdb('createTournamentMatch', {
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
    const teamMode = event.team_mode === 'fixed' ? 'fixed' : 'random';
    let teamEntities = [];

    if (teamMode === 'fixed') {
      const grouped = groupFixed3v3Teams(participants);
      teamEntities = [...grouped.teams]
        .sort((a, b) => b.healer_count - a.healer_count)
        .map(t => t.compound_id);
      if (grouped.unassigned.length > 0) {
        console.log(`[Tournament] Fixed 3v3: ${grouped.unassigned.length} player(s) not fielded (incomplete/no team name).`);
      }
      if (teamEntities.length === 0) {
        return { success: false, error: 'No complete fixed teams (exactly 3 players sharing a team name) to generate matches.' };
      }
    } else {
      const balanced = generateBalanced3v3Teams(participants);
      teamEntities = [...balanced.teams]
        .sort((a, b) => b.healer_count - a.healer_count)
        .map(t => t.members.map(m => makePlayerKey(m)).join('|'));
      if (balanced.unassigned.length > 0) {
        console.log(`[Tournament] Random 3v3: ${balanced.unassigned.length} remainder player(s) sit out round 1.`);
      }
      if (teamEntities.length === 0) {
        return { success: false, error: 'Not enough eligible players to form a 3v3 team (need at least 3 checked-in registered players).' };
      }
    }

    await tdb('clearTournamentMatches', eventId);
    for (let i = 0; i < teamEntities.length; i += 2) {
      const teamA = teamEntities[i];
      const teamB = teamEntities[i + 1] || null;

      if (!teamB) {
        await tdb('createTournamentMatch', {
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
        await tdb('createTournamentMatch', {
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

  syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
  return { success: true, ...(matchWarning ? { warning: matchWarning } : {}) };
}










// One result after another. Two results at the same moment would both see the
// round as finished and draw the next round twice.
let lastMatchResult = Promise.resolve();

function inMatchOrder(job) {
  const result = lastMatchResult.then(job);
  lastMatchResult = result.catch(() => null);
  return result;
}

export function setAndAdvanceMatchWinner(...args) {
  return inMatchOrder(() => applyMatchWinner(...args));
}

async function applyMatchWinner(client, eventId, matchId, winnerId, declaredByUserId) {
  const _t0 = Date.now();
  const event = await tdb('getEvent', eventId);
  if (!event) return { success: false, error: 'Event not found' };
  if (['completed', 'cancelled', 'deleted'].includes(event.status)) {
    return { success: false, error: 'This tournament is already completed or cancelled.' };
  }

  const preMatches = await tdb('getTournamentMatches', eventId);
  const preMatch = preMatches.find(m => m.id === matchId);
  if (!preMatch) return { success: false, error: 'Match not found' };
  if (preMatch.status === 'cancelled') {
    return { success: false, error: 'Cannot declare a winner on a cancelled match. Re-open it first.' };
  }
  if (preMatch.status === 'completed') {
    return { success: false, error: 'Match already completed. Use Re-open match to change the result.' };
  }
  if (!(preMatch.player_ids || []).includes(winnerId)) {
    return { success: false, error: 'Winner is not a competitor in this match.' };
  }

  const changed = await tdb('updateMatchWinner', matchId, winnerId, declaredByUserId);
  if (changed === 0) {
    return { success: false, error: 'Match already completed. Use Re-open match to change the result.' };
  }
  const _tDb = Date.now() - _t0;

  const allMatches = await tdb('getTournamentMatches', eventId);
  const currentMatch = allMatches.find(m => m.id === matchId);
  if (!currentMatch) return { success: false, error: 'Match not found' };

  if (currentMatch.is_placement_match === 1) {


    await resolvePlacementMatch(eventId, currentMatch, winnerId);
    setImmediate(() => syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err)));
    return { success: true, placement: true };
  }

  const currentRound = currentMatch.round || 1;
  const roundMatches = allMatches.filter(m => (m.round || 1) === currentRound);
  const allRoundCompleted = roundMatches.every(m => m.status === 'completed' || m.status === 'cancelled');

  if (!allRoundCompleted) {
    setImmediate(() => syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err)));
    console.log(`[Perf] setAndAdvanceMatchWinner: DB write=${_tDb}ms total=${Date.now() - _t0}ms (round not complete yet, event=${eventId})`);
    return { success: true };
  }


  const nextRoundCheck = currentRound + 1;
  const existingNextRound = allMatches.filter(m => (m.round || 1) === nextRoundCheck);
  if (existingNextRound.length > 0) {
    setImmediate(() => syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err)));
    console.log(`[Perf] setAndAdvanceMatchWinner: DB write=${_tDb}ms total=${Date.now() - _t0}ms (dedup skip, event=${eventId})`);
    return { success: true };
  }

  await advanceTournamentRoundCore(eventId, currentRound, winnerId);

  setImmediate(() => syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err)));
  console.log(`[Perf] setAndAdvanceMatchWinner: DB write=${_tDb}ms total=${Date.now() - _t0}ms (next round generated, event=${eventId})`);
  return { success: true };
}





// Draws the next round of a running tournament that has nothing left to declare.
// That state cannot be left through the UI (there is no match to pick a winner
// in), so the scheduler repairs it: tournaments that stalled on the old
// three-lives rule, or whose server stopped between a result and the next draw.
export function resumeStalledTournament(client, eventId) {
  return inMatchOrder(async () => {
    const event = await tdb('getEvent', eventId);
    if (!event || event.status !== 'published') return false;
    const matches = await tdb('getTournamentMatches', eventId);
    if (!isStalledTournament(matches)) return false;
    const lastRound = Math.max(...matches.filter(m => m.is_placement_match !== 1).map(m => m.round || 1));
    await advanceTournamentRoundCore(eventId, lastRound, null);
    console.log(`[Tournament] ${eventId} had no open match after round ${lastRound}; drew the next one.`);
    syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
    return true;
  });
}

function isStalledTournament(matches) {
  return matches.some(m => m.is_placement_match !== 1) &&
    matches.every(m => m.status === 'completed' || m.status === 'cancelled');
}

export function cancelTournamentMatchById(...args) {
  return inMatchOrder(() => applyMatchCancel(...args));
}

async function applyMatchCancel(client, eventId, matchId, declaredBy) {
  const event = await tdb('getEvent', eventId);
  if (!event) return { success: false, error: 'Event not found' };
  if (['completed', 'cancelled', 'deleted'].includes(event.status)) {
    return { success: false, error: 'This tournament is already completed or cancelled.' };
  }
  const preMatches = await tdb('getTournamentMatches', eventId);
  const preMatch = preMatches.find(m => m.id === matchId);
  if (!preMatch) return { success: false, error: 'Match not found' };
  if (preMatch.status === 'completed') return { success: false, error: 'Cannot cancel a completed match. Re-open it first.' };
  if (preMatch.status === 'cancelled') return { success: false, error: 'Match is already cancelled.' };

  const changed = await tdb('cancelTournamentMatch', matchId, declaredBy);
  if (changed === 0) return { success: false, error: 'Cannot cancel a match that is no longer pending.' };

  const allMatches = await tdb('getTournamentMatches', eventId);
  const currentMatch = allMatches.find(m => m.id === matchId);
  if (!currentMatch) return { success: false, error: 'Match not found' };

  if (currentMatch.is_placement_match === 1) {


    await resolvePlacementMatch(eventId, currentMatch, null);
    syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
    return { success: true, placement: true };
  }

  const currentRound = currentMatch.round || 1;
  const roundMatches = allMatches.filter(m => (m.round || 1) === currentRound);
  const allRoundDone = roundMatches.every(m => m.status === 'completed' || m.status === 'cancelled');

  if (!allRoundDone) {
    syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
    return { success: true };
  }

  const nextRoundCheck = currentRound + 1;
  const existingNextRound = allMatches.filter(m => (m.round || 1) === nextRoundCheck);
  if (existingNextRound.length > 0) {
    syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
    return { success: true };
  }

  await advanceTournamentRoundCore(eventId, currentRound, null);

  syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
  return { success: true };
}




function extractUserIdFromKey(key) {
  const str = String(key || '');
  const idx = str.indexOf('§');
  return idx > 0 ? str.slice(0, idx) : str;
}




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

async function writeParticipantPlacement(eventId, playerKey, position) {
  const userId = extractUserIdFromKey(playerKey);
  if (userId) await tdb('updateParticipantPlacement', eventId, userId, position);
}






function computeEliminatedRanking(allMatches, eliminatedPlayers, stats) {
  return eliminatedPlayers.map(p => {
    const pMatches = allMatches.filter(m => m.status === 'completed' && m.is_placement_match !== 1 && (m.player_ids || []).includes(p));
    const finalLossMatch = pMatches
      .filter(m => m.winner_id !== p)
      .sort((a, b) => (b.round || b.match_number || 0) - (a.round || a.match_number || 0))[0];
    const furthestRound = Math.max(...pMatches.map(m => m.round || 1), 0);
    const h2h = {};
    for (const m of pMatches) {
      const opp = (m.player_ids || []).find(id => id !== p && !String(id).includes('BYE'));
      if (opp) h2h[opp] = (m.winner_id === p) ? 1 : -1;
    }
    return {
      player: p,
      wins: stats[p] ? stats[p].wins : 0,
      furthestRound,
      h2h,
      matchNum: finalLossMatch ? (finalLossMatch.match_number || 0) : 0
    };
  }).sort((a, b) => {
    if (a.h2h[b.player] === 1) return -1;
    if (a.h2h[b.player] === -1) return 1;
    if (b.furthestRound !== a.furthestRound) return b.furthestRound - a.furthestRound;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return b.matchNum - a.matchNum;
  });
}









async function resolvePlacementMatch(eventId, match, winnerId) {
  const allMatches = await tdb('getTournamentMatches', eventId);
  const players = (match.player_ids || []).filter(p => p && !String(p).includes('BYE'));
  const pos = parsePlacementPosition(match.id) || 3;

  let winner = winnerId;
  let loser = players.find(p => p !== winnerId);
  if (!winner || !players.includes(String(winner))) {
    const stats = {};
    for (const m of allMatches) {
      if (m.is_placement_match === 1) continue;
      if (m.status !== 'completed' && m.status !== 'cancelled') continue;
      const isByeMatch = (m.player_ids || []).some(p => String(p).includes('BYE'));
      const pPlayers = (m.player_ids || []).filter(p => p && !String(p).includes('BYE'));
      for (const p of pPlayers) {
        if (!stats[p]) stats[p] = { losses: 0, wins: 0 };
        if (isByeMatch) continue;
        if (m.status === 'completed') {
          if (p === m.winner_id) stats[p].wins += 1;
          else stats[p].losses += 1;
        } else if (m.status === 'cancelled') {
          stats[p].losses += 1;
        }
      }
    }
    const ranked = computeEliminatedRanking(allMatches, players, stats);
    winner = ranked[0] ? ranked[0].player : players[0];
    loser = ranked[1] ? ranked[1].player : players[1];
  }

  const event = await tdb('getEvent', eventId);
  let podium = {};
  try { podium = JSON.parse(event?.podium_json || '{}'); } catch {}
  podium[placementKey(pos)] = winner;
  if (loser) podium[placementKey(pos + 1)] = loser;
  await tdb('updateEvent', eventId, { podium_json: JSON.stringify(podium) });
  await writeParticipantPlacement(eventId, winner, pos);
  if (loser) await writeParticipantPlacement(eventId, loser, pos + 1);

  const pendingPlacement = allMatches.some(m => m.is_placement_match === 1 && m.status === 'pending' && m.id !== match.id);
  if (!pendingPlacement) {
    const eventNow = await tdb('getEvent', eventId);
    let podiumNow = {};
    try { podiumNow = JSON.parse(eventNow?.podium_json || '{}'); } catch {}
    if (podiumNow['1st']) {
      await tdb('updateEvent', eventId, { status: 'completed' });
      console.log(`[Tournament] Placement phase resolved. Event ${eventId} locked as completed.`);
    }
  }
}




export async function advanceTournamentRoundCore(eventId, currentRound, winnerId = null) {
  const allMatches = await tdb('getTournamentMatches', eventId);
  const event = await tdb('getEvent', eventId);
  const maxLives = event && event.max_lives ? parseInt(event.max_lives, 10) : 1;

  // Live admin state: healer marks and disqualifications applied mid-game
  // take effect from the next round generation onward.
  const liveParticipants = await tdb('getParticipants', eventId).catch(() => []);
  const healerByUserId = {};
  const dqUserIds = new Set();
  for (const p of liveParticipants || []) {
    healerByUserId[String(p.user_id)] = effectiveHealerFlag(p) === 1 ? 1 : 0;
    if (p.status && p.status !== 'accepted') dqUserIds.add(String(p.user_id));
  }
  const BYE = 'BYE§BYE§BYE (Auto-Advance)';

  const stats = {};
  const allPlayerSet = new Set();

  for (const m of allMatches) {


    if (m.is_placement_match === 1) continue;

    const players = (m.player_ids || []).filter(p => p && !String(p).includes('BYE'));
    for (const p of players) allPlayerSet.add(p);

    if (m.status !== 'completed' && m.status !== 'cancelled') continue;

    const isByeMatch = (m.player_ids || []).some(p => String(p).includes('BYE'));

    for (const p of players) {
      if (!stats[p]) {
        stats[p] = { losses: 0, byes: 0, lastByeRound: 0, rests: 0, lastRestRound: 0, matchesPlayed: 0, opponents: new Set(), wins: 0 };
      }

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

        for (const opp of players) {
          if (opp !== p) stats[p].opponents.add(opp);
        }
      }
    }
  }

  for (const p of allPlayerSet) {
    if (!stats[p]) stats[p] = { losses: 0, byes: 0, lastByeRound: 0, rests: 0, lastRestRound: 0, matchesPlayed: 0, opponents: new Set(), wins: 0 };
  }

  // Disqualified players eliminate their (fixed) team entity from future rounds.
  for (const p of allPlayerSet) {
    const memberUids = String(p).split('|').map(part => extractUserIdFromKey(part.trim()));
    if (memberUids.some(uid => dqUserIds.has(uid))) {
      stats[p].losses = Math.max(stats[p].losses, maxLives);
    }
  }

  const activePlayers = [...allPlayerSet].filter(p => stats[p].losses < maxLives);

  if (activePlayers.length === 0) {
    const champion = winnerId || 'N/A';
    const podium = { '1st': champion, '2nd': 'N/A', '3rd': 'N/A' };
    await tdb('updateEvent', eventId, { podium_json: JSON.stringify(podium), winners_json: JSON.stringify([champion]), status: 'completed' });
    return { completed: true, champion };
  }

  // Random 3v3: individuals are redrawn into fresh teams every round.
  // Fixed 3v3 keeps team entities and uses the entity bracket below.
  if ((event?.tournament_format || '1v1') === '3v3' && (event?.team_mode || 'random') !== 'fixed') {
    const records = new Map();
    const ensureRecord = (key) => {
      if (!records.has(key)) records.set(key, { key, wins: 0, losses: 0, played: 0 });
      return records.get(key);
    };
    const expandEntity = (entity) => String(entity || '').split('|').map(s => s.trim()).filter(s => s && !s.includes('BYE'));

    for (const m of allMatches) {
      if (m.is_placement_match === 1) continue;
      if (m.status !== 'completed' && m.status !== 'cancelled') continue;
      const entities = (m.player_ids || []).filter(Boolean);
      const isByeMatch = entities.some(e => String(e).includes('BYE'));
      for (const ent of entities) {
        for (const memberKey of expandEntity(ent)) {
          const rec = ensureRecord(memberKey);
          if (isByeMatch) continue;
          rec.played++;
          if (m.status === 'completed') {
            if (String(ent) === String(m.winner_id)) rec.wins++;
            else rec.losses++;
          } else {
            rec.losses++;
          }
        }
      }
    }

    // Players who sat out earlier rounds (remainder) join the pool at 0-0.
    for (const p of eligible3v3Participants(liveParticipants)) {
      const key = playerKeyForParticipant(p);
      if (!records.has(key)) ensureRecord(key);
    }

    const nextRoundR = currentRound + 1;
    let matchNumR = Math.max(...allMatches.map(m => m.match_number), 0) + 1;
    const activeRecords = [...records.values()].filter(r => r.losses < maxLives && !dqUserIds.has(String(r.key).split('§')[0]));
    // Endgame is decided by players who have actually played; never-played
    // remainder seeds joining late must not block completion.
    const playedActive = activeRecords.filter(r => r.played > 0);
    const endPool = playedActive.length > 0 ? playedActive : activeRecords;

    if (endPool.length <= 3) {
      let champion;
      const winnerMembers = expandEntity(winnerId).filter(k => endPool.some(r => r.key === k));
      if (endPool.length === 3 && winnerMembers.length === 3) {
        champion = winnerMembers.join('|');
      } else if (endPool.length === 3) {
        champion = endPool.map(r => r.key).sort().join('|');
      } else {
        const best = [...endPool].sort((a, b) => b.wins - a.wins || a.losses - b.losses)[0];
        champion = best ? best.key : (winnerId || 'N/A');
      }

      let runnerUp = 'N/A';
      const championSet = new Set(expandEntity(champion));
      const championMatch = [...allMatches]
        .filter(m => m.status === 'completed' && m.is_placement_match !== 1 && m.winner_id)
        .sort((a, b) => (b.round || 0) - (a.round || 0) || (b.match_number || 0) - (a.match_number || 0))
        .find(m => {
          const wMembers = expandEntity(m.winner_id);
          return wMembers.length === championSet.size && wMembers.every(k => championSet.has(k));
        });
      if (championMatch) {
        const loserEntity = (championMatch.player_ids || []).find(e => String(e) !== String(championMatch.winner_id) && !String(e).includes('BYE'));
        if (loserEntity) runnerUp = loserEntity;
      }

      const podium = { '1st': champion, '2nd': runnerUp, '3rd': 'N/A' };
      await tdb('updateEvent', eventId, { podium_json: JSON.stringify(podium), winners_json: JSON.stringify([champion]), status: 'completed' });
      console.log(`[Tournament] Random 3v3 redraw complete: champion ${champion}`);
      return { completed: true, champion };
    }

    // Group by losses (similar records together), carry remainders forward,
    // then pair healer teams with healer teams where possible, similar wins next.
    const buckets = new Map();
    for (const r of activeRecords) {
      if (!buckets.has(r.losses)) buckets.set(r.losses, []);
      buckets.get(r.losses).push(r);
    }
    const teamObjs = [];
    let carry = [];
    for (const losses of [...buckets.keys()].sort((a, b) => a - b)) {
      const pool = [...carry, ...buckets.get(losses).map(r => r.key)];
      const drawn = drawTeamsFromIndividuals(pool, healerByUserId);
      const segment = drawn.teams.map(t => ({
        compound_id: t.compound_id,
        healer_count: t.healer_count,
        avgWins: t.members.reduce((sum, k) => sum + (records.get(k)?.wins || 0), 0) / Math.max(1, t.members.length)
      }));
      segment.sort((a, b) => b.healer_count - a.healer_count || b.avgWins - a.avgWins);
      teamObjs.push(...segment);
      carry = drawn.leftover;
    }
    if (carry.length > 0) {
      console.log(`[Tournament] Random 3v3 redraw: ${carry.length} player(s) rest this round.`);
    }

    if (teamObjs.length === 1) {
      // Only one legal team can be formed and everyone else rests — a BYE-only
      // round would never be declared, so crown this team directly. The team
      // is drawn from the lowest-loss buckets first, so it outranks the rests.
      const champion = teamObjs[0].compound_id;
      const championMembers = new Set(expandEntity(champion));
      const runnerUpRec = playedActive
        .filter(r => !championMembers.has(r.key))
        .sort((a, b) => b.wins - a.wins || a.losses - b.losses)[0];
      const podium = { '1st': champion, '2nd': runnerUpRec ? runnerUpRec.key : 'N/A', '3rd': 'N/A' };
      await tdb('updateEvent', eventId, { podium_json: JSON.stringify(podium), winners_json: JSON.stringify([champion]), status: 'completed' });
      console.log(`[Tournament] Random 3v3 redraw complete (sole team): champion ${champion}`);
      return { completed: true, champion };
    }

    const BYE_R = 'BYE§BYE§BYE (Auto-Advance)';
    for (let i = 0; i < teamObjs.length; i += 2) {
      const t1 = teamObjs[i].compound_id;
      const t2 = teamObjs[i + 1]?.compound_id || null;
      if (!t2) {
        await tdb('createTournamentMatch', {
          id: `match_${eventId}_${nextRoundR}_${matchNumR}`,
          event_id: eventId,
          match_number: matchNumR,
          round: nextRoundR,
          player_ids: [t1, BYE_R],
          winner_id: t1,
          status: 'completed',
          declared_by: 'System (BYE)',
          cooldown_until: 0
        });
      } else {
        await tdb('createTournamentMatch', {
          id: `match_${eventId}_${nextRoundR}_${matchNumR}`,
          event_id: eventId,
          match_number: matchNumR,
          round: nextRoundR,
          player_ids: [t1, t2],
          status: 'pending',
          cooldown_until: 0
        });
      }
      matchNumR++;
    }

    return { completed: false, nextRound: nextRoundR };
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
    const eliminatedStats = computeEliminatedRanking(allMatches, eliminated, stats);





    const placementPairs = [];
    const resolvedPairs = new Set();
    allMatches.filter(m => m.is_placement_match === 1 && m.status === 'completed').forEach(m => {
      const pair = (m.player_ids || []).filter(p => p && !String(p).includes('BYE')).sort();
      resolvedPairs.add(pair.join('§'));
    });
    const pairedPlayers = new Set();
    for (let i = 0; i < eliminatedStats.length - 1; i++) {
      const a = eliminatedStats[i];
      const b = eliminatedStats[i + 1];
      if (a.furthestRound !== b.furthestRound || a.wins !== b.wins) continue;
      if (a.h2h[b.player] !== undefined) continue;
      if (pairedPlayers.has(a.player) || pairedPlayers.has(b.player)) continue;
      const pairKey = [a.player, b.player].sort().join('§');
      if (resolvedPairs.has(pairKey)) continue;
      placementPairs.push({ playerA: a.player, playerB: b.player, position: i + 3 });
      pairedPlayers.add(a.player);
      pairedPlayers.add(b.player);
    }

    const placementMode = event?.placement_mode || 'podium_only';
    if (placementPairs.length > 0 && placementMode !== 'none') {
      const hasPendingPlacement = allMatches.some(m => m.is_placement_match === 1 && m.status === 'pending');
      if (!hasPendingPlacement) {
        const maxMatchNum = Math.max(...allMatches.map(m => m.match_number), 0);
        let matchNum = maxMatchNum + 1;





        const placementRound = 0;
        for (const pair of placementPairs) {
          await tdb('createTournamentMatch', {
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

      const podium = { '1st': champion, '2nd': runnerUp };
      // Untied eliminated ranks are already decided by the ranking — seed them
      // so placement winners only fill the tied slots they contest.
      eliminatedStats.forEach((s, idx) => {
        if (!pairedPlayers.has(s.player)) podium[placementKey(idx + 3)] = s.player;
      });
      await tdb('updateEvent', eventId, { podium_json: JSON.stringify(podium), winners_json: JSON.stringify([champion]) });
      return { completed: false, placement: true, nextRound: currentRound + 1 };
    }

    const thirdPlace = eliminatedStats[0] ? eliminatedStats[0].player : 'N/A';
    const podium = { '1st': champion, '2nd': runnerUp, '3rd': thirdPlace };
    await tdb('updateEvent', eventId, { podium_json: JSON.stringify(podium), winners_json: JSON.stringify([champion]), status: 'completed' });
    return { completed: true, champion };
  }

  const maxMatchNum = Math.max(...allMatches.map(m => m.match_number), 0);
  let matchNum = maxMatchNum + 1;
  const nextRound = currentRound + 1;


  const format = event?.tournament_format || '1v1';
  const groupSize = format === '1v1v1' ? 3 : 2;

  const lastRoundMatches = allMatches.filter(m => (m.round || 1) === currentRound && m.status === 'completed');
  const recentPlayers = new Set();
  lastRoundMatches.forEach(m => {
    (m.player_ids || []).forEach(p => { if (p && !String(p).includes('BYE')) recentPlayers.add(p); });
  });

  async function spawnMatchGroup(groupPlayers, isLosersBracket = false, isGrandFinals = false, isReset = false, isPlacement = false) {
    const realPlayers = groupPlayers.filter(p => p && !String(p).includes('BYE'));
    if (realPlayers.length === 1) {
      await tdb('createTournamentMatch', {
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
        if (isGrandFinals) cooldownDuration = 10 * 60 * 1000;
        else if (isReset) cooldownDuration = 5 * 60 * 1000;
        else cooldownDuration = 5 * 60 * 1000;
      }

      const cooldownUntil = cooldownDuration > 0 ? Date.now() + cooldownDuration : 0;

      await tdb('createTournamentMatch', {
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


  function getEntityHealerCount(entityStr) {
    const parts = String(entityStr).split('|');
    let count = 0;
    for (const part of parts) {
      const p = part.trim();
      const uid = extractUserIdFromKey(p);
      if (healerByUserId[uid] === 1 || String(p).toLowerCase().includes('healer')) {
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



  // Lower is better: rematches are avoided first, then (fixed 3v3) mixed healer
  // line-ups, then entries whose records are far apart.
  function getGroupCost(group) {
    let cost = 0;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        if (stats[group[i]] && stats[group[i]].opponents.has(group[j])) {
          cost += 1000;
        }
        if (format === '3v3' && getEntityCompTag(group[i]) !== getEntityCompTag(group[j])) {
          cost += 100 + Math.abs(getEntityHealerCount(group[i]) - getEntityHealerCount(group[j])) * 50;
        }
        const statsA = stats[group[i]] || {};
        const statsB = stats[group[j]] || {};
        cost += Math.abs((statsA.losses || 0) - (statsB.losses || 0)) * 15;
        cost += Math.abs((statsA.wins || 0) - (statsB.wins || 0)) * 5;
      }
    }
    return cost;
  }

  if (activePlayers.length <= groupSize) {
    console.log(`[Tournament] Finals reached. Transitioning active players [${activePlayers.join(', ')}] to GRAND_FINAL.`);
    const sortedActive = activePlayers.sort(() => 0.5 - Math.random());
    await spawnMatchGroup(sortedActive, false, true, false, false);

    return { completed: false, nextRound };
  }

  const byLoss = {};
  for (const p of activePlayers) {
    const lc = stats[p].losses;
    if (!byLoss[lc]) byLoss[lc] = [];
    byLoss[lc].push(p);
  }

  async function pairBucket(players, isLosers = false) {
    if (!players || players.length === 0) return;

    let pool = [...players];

    const remainder = pool.length % groupSize;
    if (remainder !== 0) {
      pool.sort((a, b) => {
        const lastRestA = (stats[a].lastRestRound === currentRound) ? 1 : 0;
        const lastRestB = (stats[b].lastRestRound === currentRound) ? 1 : 0;
        if (lastRestA !== lastRestB) return lastRestA - lastRestB;
        if (stats[a].rests !== stats[b].rests) return stats[a].rests - stats[b].rests;
        if (stats[b].matchesPlayed !== stats[a].matchesPlayed) return stats[b].matchesPlayed - stats[a].matchesPlayed;
        return 0.5 - Math.random();
      });

      for (let r = 0; r < remainder; r++) {
        const restingEntity = pool.shift();
        stats[restingEntity].rests += 1;
        stats[restingEntity].lastRestRound = nextRound;
        console.log(`[Tournament] Entity ${restingEntity} set to status: REST for Round ${nextRound}.`);
      }
    }

    for (const grp of pairIntoGroups(pool, groupSize, getGroupCost)) {
      if (grp.length > 0) await spawnMatchGroup(grp, isLosers);
    }
  }

  const wbPlayers = byLoss[0] || [];
  const lowerBuckets = Object.entries(byLoss)
    .filter(([k]) => parseInt(k) > 0)
    .flatMap(([, v]) => v);

  if (wbPlayers.length === 1 && lowerBuckets.length > 0) {
    console.log(`[Tournament] Top bucket leader ${wbPlayers[0]} set to status: PROTECTED_WAIT for Round ${nextRound}.`);
  } else if (wbPlayers.length > 1) {
    await pairBucket(wbPlayers, false);
  }

  const lbBuckets = Object.entries(byLoss)
    .filter(([k]) => parseInt(k) > 0)
    .sort(([a], [b]) => parseInt(a) - parseInt(b));

  for (const [, bucketPlayers] of lbBuckets) {
    await pairBucket(bucketPlayers, true);
  }

  // Every loss group can be too small to fill a match on its own (three players
  // left with 0, 1 and 2 losses, for example). Resting all of them would leave
  // no match to declare and the tournament could never finish, so the groups are
  // merged for this round. A sole undefeated leader still waits if the others
  // are enough for a match.
  if (matchNum === maxMatchNum + 1) {
    const leaderWaits = wbPlayers.length === 1 && lowerBuckets.length >= groupSize;
    await pairBucket(leaderWaits ? lowerBuckets : activePlayers, true);
  }

  return { completed: false, nextRound };
}




// Pure selection helper shared by the bot button and the dashboard API so a
// giveaway draw cannot diverge between the two entry points.
export function pickGiveawayWinners(participants, winnerCount, random = null, options = {}) {
  const state = options.requireApproval ? 'approved' : 'accepted';
  const accepted = participantsInState(participants || [], state);
  if (accepted.length === 0) return [];
  const shuffled = [...accepted];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = typeof random === 'function' ? Math.floor(random() * (i + 1)) : randomInt(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const count = Math.min(Math.max(parseInt(winnerCount, 10) || 1, 1), shuffled.length);
  return shuffled.slice(0, count).map(w => ({ user_id: w.user_id, username: w.username }));
}

function safeJsonList(value) {
  if (Array.isArray(value)) return value;
  try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
}

// Draws giveaway winners, stores them on the event and refreshes the Discord
// embed. Callers own the channel announcement so the bot keeps its message.
export async function drawGiveawayWinners(client, eventId) {
  const event = getEvent(eventId);
  if (!event) return { success: false, error: 'Event not found' };
  if ((event.event_type || 'standard') !== 'giveaway') {
    return { success: false, error: 'This event is not a giveaway.' };
  }
  // The status alone does not say that winners were drawn: the clock may have
  // ended a giveaway nobody drew.
  const drawn = safeJsonList(event.winners ?? event.winners_json);
  if (event.status === 'completed' && drawn.length > 0) {
    return { success: false, error: 'The winners of this giveaway were already drawn.' };
  }
  if (event.status === 'cancelled' || event.status === 'deleted') {
    return { success: false, error: `This giveaway is ${event.status} and cannot be drawn.` };
  }

  const winners = pickGiveawayWinners(getParticipants(eventId), event.winner_count, null, {
    requireApproval: Boolean(event.require_approval)
  });
  if (winners.length === 0) {
    return { success: false, error: 'No entries to draw from.' };
  }

  if (typeof eventsDb.completeGiveawayEvent === 'function') {
    const completed = eventsDb.completeGiveawayEvent(eventId, winners);
    if (!completed) {
      return { success: false, error: 'This giveaway has already been completed or closed.' };
    }
  } else {
    updateEvent(eventId, {
      winners_json: winners,
      status: 'completed'
    });
  }

  syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
  return { success: true, winners, event };
}

export async function endTournament(client, eventId) {
  const matches = await tdb('getTournamentMatches', eventId);
  const completedBracketMatches = matches
    .filter(m => m.status === 'completed' && m.is_placement_match !== 1 && !(m.player_ids || []).some(p => String(p).includes('BYE')))
    .sort((a, b) => (b.round || 1) - (a.round || 1) || (b.match_number || 0) - (a.match_number || 0));
  const event = await tdb('getEvent', eventId);
  if (!event) return { success: false, error: 'Event not found' };

  let podium = {};
  try { podium = event.podium ? (typeof event.podium === 'string' ? JSON.parse(event.podium) : event.podium) : {}; } catch {}

  if (!podium['1st'] && completedBracketMatches.length > 0) {
    const lastMatch = completedBracketMatches[0];
    if (lastMatch.winner_id) {
      const runnerUp = (lastMatch.player_ids || []).find(p => p !== lastMatch.winner_id && !String(p).includes('BYE')) || 'N/A';
      podium = { '1st': lastMatch.winner_id, '2nd': runnerUp, '3rd': 'N/A' };
    }
  }

  for (const m of matches) {
    if (m.status === 'pending') {
      await tdb('cancelTournamentMatch', m.id, 'System (Tournament Ended)');
    }
  }

  await tdb('updateEvent', eventId, {
    status: 'completed',
    podium_json: JSON.stringify(podium),
    winners_json: JSON.stringify(podium['1st'] ? [podium['1st']] : [])
  });

  syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
  return { success: true, podium };
}





export function restartTournamentRound(...args) {
  return inMatchOrder(() => applyRoundRestart(...args));
}

async function applyRoundRestart(client, eventId, roundTarget) {
  const event = await tdb('getEvent', eventId);
  if (!event) return { success: false, error: 'Event not found' };

  if (roundTarget === 'all' || roundTarget === 'clear' || roundTarget === 'blank') {
    await tdb('clearTournamentMatches', eventId);
    await tdb('updateEvent', eventId, { podium_json: '{}', winners_json: '[]', status: 'published' });
    syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
    return { success: true };
  }

  if (roundTarget === 1 || roundTarget === '1') {
    const genRes = await generateInitialTournamentMatches(client, eventId, { force: true });
    if (!genRes || !genRes.success) return genRes;
    await tdb('updateEvent', eventId, { podium_json: '{}', winners_json: '[]', status: 'published' });
    return genRes;
  }

  const targetRoundNum = parseInt(roundTarget, 10);
  if (isNaN(targetRoundNum) || targetRoundNum < 1) {
    return { success: false, error: 'Invalid round number' };
  }

  await tdb('clearTournamentMatchesFromRound', eventId, targetRoundNum);
  await tdb('clearPlacementMatches', eventId);
  await tdb('updateEvent', eventId, { podium_json: '{}', winners_json: '[]', status: 'published' });

  const matches = await tdb('getTournamentMatches', eventId);
  const prevRoundNum = targetRoundNum - 1;
  const prevRoundMatches = matches.filter(m => m.is_placement_match !== 1 && (m.round || 1) === prevRoundNum);

  if (prevRoundMatches.length > 0 && prevRoundMatches.every(m => m.status === 'completed' || m.status === 'cancelled')) {
    await advanceTournamentRoundCore(eventId, prevRoundNum, null);
  }

  syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
  return { success: true };
}





export function reopenOrChangeMatchWinner(...args) {
  return inMatchOrder(() => applyMatchReopen(...args));
}

async function applyMatchReopen(client, eventId, matchId, newWinnerId, declaredByUserId) {
  const event = await tdb('getEvent', eventId);
  if (!event) return { success: false, error: 'Event not found' };
  if (event.status === 'cancelled' || event.status === 'deleted') {
    return { success: false, error: `Cannot reopen a match on a ${event.status} tournament.` };
  }

  const matches = await tdb('getTournamentMatches', eventId);
  const currentMatch = matches.find(m => m.id === matchId);
  if (!currentMatch) return { success: false, error: 'Match not found' };

  if (newWinnerId && !(currentMatch.player_ids || []).includes(newWinnerId)) {
    return { success: false, error: 'Winner is not a competitor in this match.' };
  }

  const currentRound = currentMatch.round || 1;

  if (currentMatch.is_placement_match === 1) {
    const pos = parsePlacementPosition(currentMatch.id) || 3;
    let podium = {};
    try { podium = JSON.parse(event.podium_json || '{}'); } catch {}
    delete podium[placementKey(pos)];
    delete podium[placementKey(pos + 1)];
    for (const pKey of (currentMatch.player_ids || []).filter(p => p && !String(p).includes('BYE'))) {
      await writeParticipantPlacement(eventId, pKey, 0);
    }
    await tdb('updateEvent', eventId, { podium_json: JSON.stringify(podium), status: 'published' });
    await tdb('resetMatchWinner', matchId);

    if (newWinnerId) {
      return await applyMatchWinner(client, eventId, matchId, newWinnerId, declaredByUserId);
    }
    syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
    return { success: true };
  }

  await tdb('clearTournamentMatchesFromRound', eventId, currentRound + 1);
  await tdb('clearPlacementMatches', eventId);
  await tdb('updateEvent', eventId, { podium_json: '{}', winners_json: '[]', status: 'published' });
  await tdb('resetMatchWinner', matchId);

  if (newWinnerId) {
    return await applyMatchWinner(client, eventId, matchId, newWinnerId, declaredByUserId);
  }
  syncEventDiscordEmbed(client, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
  return { success: true };
}





// Eligible 3v3 pool: accepted + approved + checked in. Single source of
// truth shared by balanced generation, fixed-team grouping and redraws.
export function eligible3v3Participants(participants = []) {
  return participantsInState(participants || [], 'approved').filter(p => p.checked_in !== 0);
}

export function normalizeTeamName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ');
}

export function playerKeyForParticipant(p) {
  let ign = '';
  try { ign = (getProfile(p.user_id)?.game_username || '').trim(); } catch {}
  if (!ign) ign = p.ign || p.username || `User ${p.user_id}`;
  const discordName = p.username || `User ${p.user_id}`;
  return `${p.user_id}§${discordName}§${ign}`;
}

function compTagForHealerCount(hCount) {
  if (hCount === 0) return 'NON_HEALER_TEAM';
  if (hCount >= 2) return 'MULTI_HEALER_TEAM';
  return 'HEALER_TEAM';
}

// Fixed mode: players register the same team name (participants.team_id).
// Only groups of exactly 3 eligible players become teams.
export function groupFixed3v3Teams(participants = []) {
  const pool = eligible3v3Participants(participants);
  const byKey = new Map();
  const unassigned = [];

  for (const p of pool) {
    const display = normalizeTeamName(p.team_id);
    if (!display) { unassigned.push(p); continue; }
    const key = display.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, { team_name: display, members: [] });
    byKey.get(key).members.push(p);
  }

  const teams = [];
  const incomplete = [];
  const oversized = [];
  const blocked = [];

  for (const [key, group] of [...byKey.entries()].sort((a, b) => a[1].team_name.localeCompare(b[1].team_name))) {
    const members = [...group.members].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0) || String(a.username || '').localeCompare(String(b.username || '')));
    if (members.length < 3) {
      incomplete.push({ team_name: group.team_name, size: members.length, members });
      continue;
    }
    const fielded = members.slice(0, 3);
    const extra = members.slice(3);
    const hCount = fielded.filter(m => effectiveHealerFlag(m) === 1).length;
    if (hCount > 1) {
      // Hard rule: a team with more than 1 healer is never fielded.
      blocked.push({ team_name: group.team_name, size: members.length, healers: hCount });
      unassigned.push(...members);
      continue;
    }
    if (extra.length > 0) {
      oversized.push({ team_name: group.team_name, size: members.length, extra: extra.length });
      unassigned.push(...extra);
    }
    teams.push({
      team_id: `team_${key.replace(/[^a-z0-9]+/g, '_')}`,
      team_name: group.team_name,
      compound_id: fielded.map(m => playerKeyForParticipant(m)).join('|'),
      members: fielded,
      healer_count: hCount,
      composition_tag: compTagForHealerCount(hCount)
    });
  }

  const lines = [];
  if (incomplete.length > 0) {
    lines.push(`Incomplete team(s): ${incomplete.map(t => `${t.team_name} (${t.size}/3)`).join(', ')}`);
  }
  if (oversized.length > 0) {
    lines.push(`Oversized team(s): ${oversized.map(t => `${t.team_name} has ${t.size} players — only the first 3 are fielded`).join(', ')}`);
  }
  if (blocked.length > 0) {
    lines.push(`Not fielded (more than 1 healer): ${blocked.map(t => t.team_name).join(', ')}`);
  }
  if (unassigned.length > 0) {
    lines.push(`${unassigned.length} player(s) without a complete team are not fielded.`);
  }

  return {
    teams,
    incomplete,
    oversized,
    blocked,
    unassigned,
    hasImbalance: incomplete.length > 0 || oversized.length > 0,
    imbalanceMessage: lines.length > 0 ? `Fixed-team check: ${teams.length} complete team(s) of 3.\n${lines.join('\n')}` : null
  };
}

// Draws fresh teams of 3 from individual player keys (random redraw mode).
// Hard rule: at most 1 healer per team — excess healers are never fielded.
export function drawTeamsFromIndividuals(playerKeys = [], healerByUserId = {}) {
  const shuffled = [...(playerKeys || [])];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const uidOf = (k) => String(k).split('§')[0];
  const healers = shuffled.filter(k => healerByUserId[uidOf(k)] === 1);
  const nonHealers = shuffled.filter(k => healerByUserId[uidOf(k)] !== 1);

  const numTeams = Math.floor(shuffled.length / 3);
  const slots = Array.from({ length: numTeams }, () => []);
  const designatedHealerIds = new Set();

  for (let i = 0; i < numTeams && healers.length > 0; i++) {
    const key = healers.shift();
    slots[i].push(key);
    designatedHealerIds.add(uidOf(key));
  }

  const fillers = [...nonHealers];
  for (const slot of slots) {
    while (slot.length < 3 && fillers.length > 0) slot.push(fillers.shift());
  }

  const teams = slots.filter(s => s.length === 3).map(members => ({
    members,
    compound_id: members.join('|'),
    healer_count: members.filter(k => designatedHealerIds.has(uidOf(k))).length
  }));
  const leftover = [...fillers, ...healers, ...slots.filter(s => s.length < 3).flat()];

  return { teams, leftover };
}

export function generateBalanced3v3Teams(participants = []) {
  const active = eligible3v3Participants(participants);

  const healers = active.filter(p => effectiveHealerFlag(p) === 1);
  const nonHealers = active.filter(p => effectiveHealerFlag(p) !== 1);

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
    imbalanceMessage = `Healer imbalance: ${totalPlayers} participants create ${numTeams} teams.\n` +
      `Available healers: ${healerCount}. Ideal required: ${idealHealersRequired}.\n` +
      `${missingHealers} team(s) must play without a healer (NNN).\n` +
      `Matchmaking will prioritize HNN vs HNN and NNN vs NNN. Cross-composition matches occur only when unavoidable.`;
  } else if (healerCount > idealHealersRequired) {
    const excessHealers = healerCount - idealHealersRequired;
    imbalanceMessage = `Extra healers: ${totalPlayers} participants create ${numTeams} teams.\n` +
      `Available healers: ${healerCount}. Ideal required: ${idealHealersRequired}.\n` +
      `${excessHealers} healer(s) sit out — every team fields at most 1 healer.`;
  }

  const shuffledHealers = [...healers].sort(() => 0.5 - Math.random());
  const shuffledNonHealers = [...nonHealers].sort(() => 0.5 - Math.random());

  const teamSlots = Array.from({ length: numTeams }, () => []);
  const designatedHealerIds = new Set();

  // Hard rule: at most 1 healer per team. Excess healers are never placed;
  // slots that cannot fill with non-healers are dropped entirely.
  for (let i = 0; i < numTeams && shuffledHealers.length > 0; i++) {
    const healer = shuffledHealers.shift();
    teamSlots[i].push(healer);
    designatedHealerIds.add(String(healer.user_id));
  }

  for (let i = 0; i < numTeams; i++) {
    while (teamSlots[i].length < 3 && shuffledNonHealers.length > 0) {
      teamSlots[i].push(shuffledNonHealers.shift());
    }
  }

  const completeSlots = teamSlots.filter(s => s.length === 3);
  const droppedPlayers = teamSlots.filter(s => s.length < 3).flat();
  const unassignedPlayers = [...droppedPlayers, ...shuffledHealers, ...shuffledNonHealers];

  const teams = completeSlots.map((members, idx) => {
    const hCount = members.filter(m => designatedHealerIds.has(String(m.user_id))).length;
    const compTag = compTagForHealerCount(hCount);

    const compoundId = members.map(m => playerKeyForParticipant(m)).join('|');

    return {
      team_id: `team_${idx + 1}_${Math.random().toString(36).substring(2, 6)}`,
      team_name: `Team ${idx + 1}`,
      compound_id: compoundId,
      members,
      healer_count: hCount,
      composition_tag: compTag
    };
  });

  return {
    teams,
    healerCount,
    nonHealerCount,
    numTeams: teams.length,
    remainderCount,
    idealHealersRequired,
    hasImbalance,
    imbalanceMessage,
    unassigned: unassignedPlayers
  };
}
