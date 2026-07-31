import { getProfile, saveProfile, getProfilesForUsers } from '../database/db.js';
import { syncMemberRoles } from './roles.js';
import { getOrCreateActiveMemberChannel } from './channelSetup.js';
import { syncVacationChannel, setupVacationIntroMessage, setupSetProfileChannel, setupGameTextChannel } from './vacationSync.js';

const syncQueues = new Map();

export function embedEquals(existingEmbed, newEmbed) {
  if (!existingEmbed || !newEmbed) return false;

  const newRaw = newEmbed.data || newEmbed;

  if ((existingEmbed.color ?? 0) !== (newRaw.color ?? 0)) return false;
  if (existingEmbed.title !== newRaw.title) return false;
  if (existingEmbed.description !== newRaw.description) return false;

  const fieldsA = existingEmbed.fields || [];
  const fieldsB = newRaw.fields || [];
  if (fieldsA.length !== fieldsB.length) return false;
  for (let i = 0; i < fieldsA.length; i++) {
    if (fieldsA[i].name !== fieldsB[i].name) return false;
    if (fieldsA[i].value !== fieldsB[i].value) return false;
    if (fieldsA[i].inline !== fieldsB[i].inline) return false;
  }

  if (existingEmbed.author?.name !== newRaw.author?.name) return false;
  if (existingEmbed.footer?.text !== newRaw.footer?.text) return false;

  return true;
}

export async function bulkDeleteMessages(channel, messages) {
  if (messages.length === 0) return;

  const cutoff = Date.now() - 13 * 24 * 60 * 60 * 1000;
  const recent = messages.filter(m => m.createdTimestamp > cutoff);
  const old = messages.filter(m => m.createdTimestamp <= cutoff);

  for (let i = 0; i < recent.length; i += 100) {
    const batch = recent.slice(i, i + 100);
    if (batch.length === 1) {
      await batch[0].delete().catch(() => null);
    } else {
      await channel.bulkDelete(batch).catch(() => null);
    }
  }

  for (const msg of old) {
    await msg.delete().catch(() => null);
  }
}

function buildSectCountMap(activeProfiles) {
  const map = {};
  for (const { profile } of activeProfiles) {
    const sect = profile.sect;
    if (sect && sect !== 'None') {
      map[sect] = (map[sect] || 0) + 1;
    }
  }
  return map;
}

export function enqueueGuildTask(guildId, task) {
  if (!syncQueues.has(guildId)) {
    syncQueues.set(guildId, Promise.resolve());
  }

  const promise = syncQueues.get(guildId)
    .catch(() => null)
    .then(() => {
      let timeoutId;
      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Sync task timed out after 30s')), 30000);
      });
      const taskPromise = Promise.resolve().then(task);
      return Promise.race([taskPromise, timeoutPromise])
        .catch(err => {
          console.error(`⚠️ [SyncQueue] Guild ${guildId} task error:`, err.message);
          return null;
        })
        .finally(() => clearTimeout(timeoutId));
    })
    .finally(() => {
      if (syncQueues.get(guildId) === promise) {
        syncQueues.delete(guildId);
      }
    });

  syncQueues.set(guildId, promise);
  return promise;
}

export async function syncActiveMemberThreads(guild) {
  if (!guild) return;
  return enqueueGuildTask(guild.id, () => performSyncActiveMemberThreads(guild));
}

async function performSyncActiveMemberThreads(guild) {
  if (!guild) return;

  try {
    const channel = await getOrCreateActiveMemberChannel(guild);
    if (!channel) return;

    const allMembers = await guild.members.fetch().catch(() => guild.members.cache);
    const members = allMembers.filter(m => !m.user.bot);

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

        const onLeave = p.vacation?.on_vacation === true || p.leave_status?.on_leave === true;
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

    const rosterEmbed = {
      color: 0x5865F2,
      title: '🏯 MoonStomper — Active Roster',
      description: activeProfiles.length > 0
        ? `Total Active Players: **${activeProfiles.length}**\n\nThis channel shows all active server members registered with their nameplates. Use \`/profile\` to set up yours!`
        : 'There are currently no active registered players on this server.',
      fields: fields,
      timestamp: new Date().toISOString(),
      footer: { text: 'MoonStomper • Roster Panel' }
    };

    const fetchedMessages = await channel.messages.fetch({ limit: 100 }).catch(() => new Map());
    const botMessages = Array.from(fetchedMessages.values()).filter(m => m.author.id === guild.client.user.id && !m.system);

    let rosterMsg = botMessages.find(m => m.embeds.length > 0 && m.embeds[0].title === '🏯 MoonStomper — Active Roster');

    if (rosterMsg) {
      await rosterMsg.edit({ embeds: [rosterEmbed] }).catch(err => {
        console.error('❌ Failed to edit active roster message:', err.message);
      });
    } else {
      console.log('✉️ Sending new active roster dashboard message...');
      rosterMsg = await channel.send({ embeds: [rosterEmbed] }).catch(err => {
        console.error('❌ Failed to send active roster message:', err.message);
        return null;
      });
    }

    const rosterMsgId = rosterMsg ? rosterMsg.id : '';
    const otherBotMsgs = botMessages.filter(m => m.id !== rosterMsgId);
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

    await setupGameTextChannel(guild).catch(err => {
      console.error(`❌ Failed to sync game text channel welcome message for ${guild.name}:`, err);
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

    const profile = getProfile(userId);
    if (!profile) return;

    await syncMemberRoles(member, profile.loadout?.primary, profile.loadout?.secondary)
      .catch(err => console.error(`❌ [Targeted Role Sync] Failed for ${member.user.tag}:`, err));

    await performSyncActiveMemberThreads(guild);

    await syncVacationChannel(guild).catch(err =>
      console.error(`❌ [Targeted Sync] Failed to sync vacation channel for ${member.user.tag}:`, err.message)
    );

    await setupVacationIntroMessage(guild).catch(err =>
      console.error(`❌ [Targeted Sync] Failed to sync vacation intro message for ${member.user.tag}:`, err.message)
    );

    console.log(`✅ [Targeted Sync] Roles + roster updated for ${member.user.tag} in ${guild.name}`);
  } catch (err) {
    console.error(`❌ [Targeted Sync] Error for user ${userId} in guild ${guild.id}:`, err);
  }
}

export async function syncMemberProfileInAllGuilds(client, userId) {
  if (!client || !client.guilds || !client.guilds.cache) return;

  if (userId) {
    const promises = [];
    for (const [guildId, guild] of client.guilds.cache) {
      const promise = enqueueGuildTask(guildId, () => performTargetedSyncInGuild(guild, userId));
      promises.push(promise);
    }
    await Promise.all(promises);
    return;
  }

  for (const [guildId, guild] of client.guilds.cache) {
    try {
      await syncActiveMemberThreads(guild);
    } catch (err) {
      console.error(`❌ Error syncing guild ${guildId}:`, err);
    }
  }
}
