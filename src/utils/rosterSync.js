import { getProfile, saveProfile, clearVacationStatus, getProfilesForUsers, getRegisteredUserIds } from '../database/db.js';
import { upsertDiscordUser, upsertDiscordUsers } from '../database/eventsDb.js';
import { syncMemberRoles } from './roles.js';
import { getOrCreateActiveMemberChannel } from './channelSetup.js';
import { bulkDeleteMessages } from './discordUtils.js';
import { fetchMembersByIds } from './guildMembers.js';
import { syncVacationChannel, setupVacationIntroMessage, setupSetProfileChannel } from './vacationSync.js';







const SYNC_WAIT_MS = 30000;
const SYNC_STUCK_MS = 5 * 60 * 1000;
const syncQueues = new Map();

function afterMs(ms, message) {
  let timer;
  const promise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
    timer.unref?.();
  });
  return { promise, clear: () => clearTimeout(timer) };
}

/**
 * Runs sync tasks of one server one after another. A caller stops waiting after
 * 30 seconds, but the next task still waits for the slow one to end, otherwise
 * both would edit the same messages. After 5 minutes a task counts as stuck.
 */
export function enqueueGuildTask(guildId, task) {
  const previous = syncQueues.get(guildId) || Promise.resolve();
  const running = previous.then(() => {
    const stuck = afterMs(SYNC_STUCK_MS, 'Sync task is stuck, continuing without it');
    return Promise.race([Promise.resolve().then(task), stuck.promise]).finally(stuck.clear);
  });
  const settled = running.catch(err => {
    console.error(`⚠️ [SyncQueue] Guild ${guildId} task error:`, err.message);
    return null;
  });
  syncQueues.set(guildId, settled);
  settled.finally(() => {
    if (syncQueues.get(guildId) === settled) syncQueues.delete(guildId);
  });

  const wait = afterMs(SYNC_WAIT_MS, 'Sync task still running after 30s');
  return Promise.race([settled, wait.promise])
    .catch(err => {
      console.warn(`⚠️ [SyncQueue] Guild ${guildId}: ${err.message}`);
      return null;
    })
    .finally(wait.clear);
}

export async function syncActiveMemberThreads(guild) {
  if (!guild) return;
  return enqueueGuildTask(guild.id, () => performSyncActiveMemberThreads(guild));
}

const ROSTER_TITLE = '🏯 MoonStomper — Active Roster';

// Discord refuses an embed with more than 25 fields or 6000 characters, which
// a server reaches at about 80 players. Longer rosters continue in the next message.
export function buildRosterPages(fields, playerCount) {
  const groups = [[]];
  let size = 0;
  for (const field of fields) {
    const length = field.name.length + field.value.length;
    if (groups.at(-1).length >= 25 || (groups.at(-1).length > 0 && size + length > 5400)) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1).push(field);
    size += length;
  }
  return groups.map((group, index) => ({
    color: 0x5865F2,
    title: groups.length > 1 ? `${ROSTER_TITLE} (${index + 1}/${groups.length})` : ROSTER_TITLE,
    ...(index === 0 ? {
      description: playerCount > 0
        ? `Total Active Players: **${playerCount}**\n\nThis channel shows all active server members registered with their nameplates. Use \`/profile\` to set up yours!`
        : 'There are currently no active registered players on this server.'
    } : {}),
    fields: group,
    timestamp: new Date().toISOString(),
    footer: { text: 'MoonStomper • Roster Panel' }
  }));
}

async function performSyncActiveMemberThreads(guild) {
  if (!guild) return;

  try {
    const channel = await getOrCreateActiveMemberChannel(guild);
    if (!channel) return;




    const allMembers = new Map([
      ...guild.members.cache,
      ...await fetchMembersByIds(guild, getRegisteredUserIds())
    ]);
    const members = new Map([...allMembers].filter(([, m]) => !m.user.bot));


    const discordUsers = [];
    for (const [memberId, member] of members) {
      const avatarUrl = member.user?.displayAvatarURL?.({ extension: 'png', size: 128 }) || '';
      if (avatarUrl) {
        discordUsers.push({ userId: memberId, username: member.user.username, ign: '', gameUid: '', avatarUrl });
      }
    }
    if (discordUsers.length > 0) upsertDiscordUsers(discordUsers);

    const memberIds = Array.from(members.keys());
    const dbProfiles = getProfilesForUsers(memberIds);

    const activeProfiles = [];

    for (const [memberId, member] of members) {
      if (dbProfiles[memberId]) {
        const p = dbProfiles[memberId];
        if (!p.game_username || p.game_username.trim() === '') {
          continue;
        }
        if (!p.username) {
          p.username = member.user.username;
          saveProfile(memberId, { username: member.user.username }, member.user.username);
        }

        let onLeave = p.vacation?.on_vacation === true || p.leave_status?.on_leave === true;
        if (onLeave && p.vacation?.end_date) {
          const endMs = new Date(p.vacation.end_date).getTime();
          if (!isNaN(endMs) && endMs <= Date.now()) {
            console.log(`☀️ [Vacation Auto-Expire] User ${member.user.tag} vacation period ended on ${p.vacation.end_date}. Clearing status.`);
            clearVacationStatus(memberId, p.username || member.user.username);
            onLeave = false;
          }
        }
        if (!onLeave) {
          activeProfiles.push({ profile: p, member, userId: memberId });
        }

      }
    }

    const sectGroups = {};
    for (const ap of activeProfiles) {
      const sect = (ap.profile.sect && ap.profile.sect !== 'None') ? ap.profile.sect : 'Wanderers';
      if (!sectGroups[sect]) sectGroups[sect] = [];
      sectGroups[sect].push(ap);
    }

    const fields = [];
    for (const [sect, players] of Object.entries(sectGroups)) {
      const playerLines = players.map(p => {
        const ign = p.profile.game_username || p.profile.username || p.member.user.username;
        const weapon = p.profile.loadout?.primary || 'None';
        return `• <@${p.member.id}> (\`${ign}\`) - *${weapon}*`;
      });

      let currentFieldVal = '';
      let chunkIndex = 1;
      for (const line of playerLines) {
        if ((currentFieldVal + line + '\n').length > 1000) {
          fields.push({
            name: chunkIndex === 1 ? `🏰 ${sect} (${players.length})` : `🏰 ${sect} (${players.length}) (Part ${chunkIndex})`,
            value: currentFieldVal,
            inline: false
          });
          currentFieldVal = line + '\n';
          chunkIndex++;
        } else {
          currentFieldVal += line + '\n';
        }
      }
      if (currentFieldVal) {
        fields.push({
          name: chunkIndex === 1 ? `🏰 ${sect} (${players.length})` : `🏰 ${sect} (${players.length}) (Part ${chunkIndex})`,
          value: currentFieldVal,
          inline: false
        });
      }
    }

    const fetchedMessages = await channel.messages.fetch({ limit: 100 }).catch(() => new Map());
    const botMessages = Array.from(fetchedMessages.values()).filter(m => m.author.id === guild.client.user.id && !m.system);

    const pages = buildRosterPages(fields, activeProfiles.length);
    const existingPages = botMessages
      .filter(m => String(m.embeds[0]?.title || '').startsWith(ROSTER_TITLE))
      // Discord ids grow with time, also within the same millisecond.
      .sort((a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1));
    const keptIds = new Set();
    for (const [index, embed] of pages.entries()) {
      const known = existingPages[index];
      if (known) {
        keptIds.add(known.id);
        await known.edit({ embeds: [embed] }).catch(err => {
          console.error('❌ Failed to edit active roster message:', err.message);
        });
      } else {
        const sent = await channel.send({ embeds: [embed] }).catch(err => {
          console.error('❌ Failed to send active roster message:', err.message);
          return null;
        });
        if (sent) keptIds.add(sent.id);
      }
    }

    const otherBotMsgs = botMessages.filter(m => !keptIds.has(m.id));
    const nonBotMsgs = Array.from(fetchedMessages.values()).filter(m => m.author.id !== guild.client.user.id || m.system);

    await bulkDeleteMessages(channel, [...otherBotMsgs, ...nonBotMsgs]);

    await syncVacationChannel(guild).catch(err => {
      console.error(`❌ Failed to sync vacation channel for ${guild.name}:`, err);
    });

    await setupVacationIntroMessage(guild).catch(err => {
      console.error(`❌ Failed to setup vacation intro message for ${guild.name}:`, err);
    });

    await setupSetProfileChannel(guild).catch(err => {
      console.error(`❌ Failed to sync set-profile welcome message for ${guild.name}:`, err);
    });

  } catch (error) {
    console.error(`❌ Error in syncActiveMemberThreads for guild ${guild.name}:`, error);
  }
}

export async function removeActiveMemberThread(member) {
  if (!member || !member.guild) return;
  await syncActiveMemberThreads(member.guild);
}

async function performTargetedSyncInGuild(guild, userId) {
  try {
    const member = guild.members.cache.get(userId)
      || await guild.members.fetch(userId).catch(() => null);
    if (!member || member.user.bot) return;


    const avatarUrl = member.user?.displayAvatarURL?.({ extension: 'png', size: 128 }) || '';
    if (avatarUrl) upsertDiscordUser(userId, member.user.username, '', '', avatarUrl);

    const profile = getProfile(userId);
    if (!profile) return;

    await syncMemberRoles(member, profile.loadout?.primary, profile.loadout?.secondary)
      .catch(err => console.error(`❌ [Targeted Role Sync] Failed for ${member.user.tag}:`, err));

    await performSyncActiveMemberThreads(guild);

    console.log(`✅ [Targeted Sync] Roles + roster updated for ${member.user.tag} in ${guild.name}`);
  } catch (err) {
    console.error(`❌ [Targeted Sync] Error for user ${userId} in guild ${guild.id}:`, err);
  }
}

export async function syncMemberProfileInAllGuilds(client, userId) {
  if (!client || !client.guilds || !client.guilds.cache) return;




  const cache = client.guilds.cache;
  if (!cache || typeof cache[Symbol.iterator] !== 'function') return;

  if (userId) {
    const promises = [];
    for (const [guildId, guild] of cache) {
      const promise = enqueueGuildTask(guildId, () => performTargetedSyncInGuild(guild, userId));
      promises.push(promise);
    }
    await Promise.all(promises);
    return;
  }

  for (const [guildId, guild] of cache) {
    try {
      await syncActiveMemberThreads(guild);
    } catch (err) {
      console.error(`❌ Error syncing guild ${guildId}:`, err);
    }
  }
}
