import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { isBotActive } from '../utils/syncManager.js';
import { waitForDb } from '../utils/dbLock.js';
import {
  getGuildApproval,
  saveGuildApproval,
  markMembersAsSentBulk,
  hasDmBeenSent,
  markDmSent,
  saveProfile,
  removeUserFromRelationships,
  getDefaultProfile
} from '../database/db.js';
import {
  syncActiveMemberThreads,
  removeActiveMemberThread,
  syncMemberProfileInAllGuilds,
  getOrCreateSetProfileChannel
} from '../utils/activeMemberSync.js';







export async function sendWelcomeDm(member) {
  const { createNameplateEmbed } = await import('../utils/nameplate.js');
  const { getProfileComponents } = await import('../commands/profile.js');

  const userId = member.id;
  const embed = createNameplateEmbed(getDefaultProfile(userId), member.user, false, true);
  const components = getProfileComponents(userId, false, true, false);

  const setLoadoutChannel = member.guild.channels.cache.find(
    c => c.name.toLowerCase() === 'set-profile-name' ||
         c.name.toLowerCase() === 'set-profile' ||
         c.name.toLowerCase() === 'set-loadout' ||
         c.name.toLowerCase().includes('profile') ||
         c.name.toLowerCase().includes('loadout') ||
         c.name.toLowerCase().includes('register')
  );
  const channelMention = setLoadoutChannel
    ? `<#${setLoadoutChannel.id}>`
    : 'the `#set-profile` channel in the server';

  const dmMsg = await member.user.send({
    content: `**Welcome to ${member.guild.name}**\n\nSet up your profile:\n\n1. Select **Set in-game name** to enter your in-game name.\n2. Select **Update Loadout** to choose your primary and secondary weapons.\n3. Select **Modify Inner Ways** to slot your inner ways.\n4. Select **Manage profile** to choose your sect and add a bio.\n\nYour profile updates as you make changes.\n\nYou can also run \`/profile\` in ${channelMention}.`,
    embeds: [embed],
    components: components
  }).catch(err => {
    console.warn(`⚠️ Failed to send welcome DM to ${member.user.tag}:`, err.message);
    return null;
  });

  return dmMsg || null;
}




export async function sendGameUsernameRequestDm(user, userId) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_game_username_custom_${userId}`)
      .setLabel('Enter Custom Name')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`btn_game_username_discord_${userId}`)
      .setLabel('Use Discord Display Name')
      .setStyle(ButtonStyle.Success)
  );

  await user.send({
    content: `**Set your in-game name**\n\nYour profile is registered, but your in-game name is not set yet.\n\n1. Select **Enter Custom Name** to type it.\n2. Select **Use Discord Display Name** to use your server nickname.`,
    components: [row]
  }).catch(err => {
    console.warn(`⚠️ Failed to send game username DM to ${user.tag}:`, err.message);
  });
}





export async function sendPendingGameUsernameDMs(client) {
  const { getProfilesWithoutIgn } = await import('../database/db.js');
  const dbProfiles = getProfilesWithoutIgn();
  const oneWeekMs = 7 * 24 * 60 * 60 * 1000;

  for (const [userId, profile] of Object.entries(dbProfiles)) {
    // Another host took over; it sends the rest.
    if (!isBotActive()) return;
    if (!profile.game_username || profile.game_username.trim() === '') {
      const lastSentAt = profile.game_username_dm_sent_at || 0;



      if (profile.game_username_dm_sent && !profile.game_username_dm_sent_at) {
        saveProfile(userId, { game_username_dm_sent_at: Date.now() }, profile.username);
        continue;
      }

      if (lastSentAt && (Date.now() - lastSentAt < oneWeekMs)) {
        continue;
      }

      try {
        let member = null;
        for (const [guildId, guild] of client.guilds.cache) {
          member = await guild.members.fetch(userId).catch(() => null);
          if (member) break;
        }

        const user = member?.user || await client.users.fetch(userId).catch(() => null);
        if (!user) {


          saveProfile(userId, { game_username_dm_sent: true, game_username_dm_sent_at: Date.now() }, profile.username);
          continue;
        }

        console.log(`📨 [Game Username DM] Sending IGN registration request to ${profile.username || user.username || userId}...`);
        await sendGameUsernameRequestDm(user, userId);

        saveProfile(userId, { game_username_dm_sent: true, game_username_dm_sent_at: Date.now() }, profile.username || user.username);

        await new Promise(r => setTimeout(r, 1500));
      } catch (err) {
        console.error(`❌ [Game Username DM] Error sending IGN request to ${userId}:`, err.message);
      }
    }
  }
}




export async function sendPendingWelcomeDMs(client) {
  const { getPendingDmUserIds: getPending } = await import('../database/db.js');

  for (const [guildId, guild] of client.guilds.cache) {
    try {
      const nonBotMembers = guild.members.cache.filter(m => !m.user.bot);
      const allIds = [...nonBotMembers.keys()];


      const pending = getPending(allIds);

      if (pending.length === allIds.length && allIds.length > 0) {
        console.log(`📋 [Welcome DM] First run detected for guild "${guild.name}". Marking all ${allIds.length} existing members as sent (no DMs will be sent to them).`);
        markMembersAsSentBulk(allIds);
        continue;
      }

      if (pending.length === 0) {
        console.log(`✅ [Welcome DM] All members in "${guild.name}" are up-to-date.`);
        continue;
      }

      console.log(`📨 [Welcome DM] Found ${pending.length} member(s) in "${guild.name}" who never received the welcome DM. Sending now...`);

      for (const userId of pending) {
        if (!isBotActive()) return;
        const member = nonBotMembers.get(userId);
        if (!member) continue;

        console.log(`✉️ [Welcome DM] Sending to ${member.user.tag}...`);
        try {
          const dmMsg = await sendWelcomeDm(member);
          if (dmMsg) {
            saveProfile(userId, {
              last_message_id: dmMsg.id,
              last_channel_id: dmMsg.channelId
            }, member.user.username);
            markDmSent(userId);
            console.log(`✅ [Welcome DM] Sent to ${member.user.tag}`);
          } else {
            markDmSent(userId);
            console.log(`⚠️ [Welcome DM] Could not DM ${member.user.tag} (DMs likely disabled). Marked as sent.`);
          }
        } catch (err) {
          console.error(`❌ [Welcome DM] Error sending to ${member.user.tag}:`, err.message);
        }

        await new Promise(r => setTimeout(r, 1500));
      }
    } catch (err) {
      console.error(`❌ [Welcome DM] Error processing guild "${guild.name}":`, err);
    }
  }
}

let guildEventsRegistered = false;





export function registerGuildEvents(client) {

  if (guildEventsRegistered) {
    console.log('[GuildEvents] Already registered, skipping.');
    return;
  }
  guildEventsRegistered = true;


  client.on('voiceStateUpdate', async (oldState, newState) => {
    if (!isBotActive()) return;
    try {
      const { handleVoiceStateUpdate } = await import('../services/voiceBridge.js');
      handleVoiceStateUpdate(oldState, newState);
    } catch (err) {
      console.error('[VoiceBridge] voiceStateUpdate error:', err.message);
    }
  });


  client.on('guildCreate', async (guild) => {
    if (!isBotActive()) return;
    await waitForDb();
    console.log(`📥 Joined a new server: ${guild.name} (${guild.id})`);

    const iconUrl = typeof guild.iconURL === 'function' ? guild.iconURL() : '';
    const approval = getGuildApproval(guild.id);
    if (approval.status === 'unknown' || approval.status === 'removed') {
      saveGuildApproval(guild.id, guild.name, 'approved', null, { game: true, nameplate: true, ai: true });
      console.log(`📋 [Join] Initialized guild approval status as APPROVED for server: ${guild.name} (${guild.id})`);
      try {
        const { getBotOwnerId } = await import('../utils/constants.js');
        const ownerId = getBotOwnerId();
        const owner = ownerId ? await client.users.fetch(ownerId).catch(() => null) : null;
        if (owner) {
          await owner.send({
            content: `MoonStomper joined a new server: **${guild.name}** (${guild.id}). It was approved automatically.`,
            allowedMentions: { parse: [] }
          }).catch(() => null);
        }
      } catch {}
    }

    try {
      const { memoryRun, markTableDirty } = await import('../database/memoryDb.js');

      await memoryRun(`
        INSERT INTO guild_joining_policy (guild_id, policy, rules_text, auto_invite_channel_id, updated_at)
        VALUES (?, 'request_to_join', '', '', ?)
        ON CONFLICT(guild_id) DO UPDATE SET updated_at = excluded.updated_at
      `, [guild.id, Date.now()]);
      try { markTableDirty?.('guild_joining_policy'); } catch {}
    } catch (e) {
      console.warn(`⚠️ [Join] Policy initialization warning for ${guild.name}:`, e.message);
    }

    try {
      const members = await guild.members.fetch().catch(() => null);
      if (members) {
        const nonBotMembers = members.filter(m => !m.user.bot);
        const allIds = [...nonBotMembers.keys()];
        markMembersAsSentBulk(allIds);
        console.log(`📋 [Join] Marked all ${allIds.length} existing members in "${guild.name}" as sent to avoid welcome DM spam.`);
      }
    } catch (err) {
      console.error(`❌ [Join] Failed to bulk mark members for ${guild.name}:`, err.message);
    }
  });


  client.on('guildDelete', async (guild) => {
    if (!isBotActive()) return;
    await waitForDb();
    console.log(`📤 Left server or removed: ${guild.name} (${guild.id})`);
    try {
      const { memoryRun, markTableDirty } = await import('../database/memoryDb.js');
      await memoryRun(`UPDATE guild_approval SET status = 'removed', updated_at = ? WHERE guild_id = ?`, [Date.now(), guild.id]);
      try { markTableDirty?.('guild_approval'); } catch {}
      console.log(`📋 [Leave] Marked guild status as REMOVED for server: ${guild.name} (${guild.id})`);
    } catch (err) {
      console.error(`❌ [Leave] Failed to mark guild removed for ${guild.name}:`, err.message);
    }
  });


  client.on('guildMemberAdd', async (member) => {
    if (!isBotActive()) return;
    if (member.user.bot) return;
    await waitForDb();
    console.log(`👤 Member joined: ${member.user.tag}. Triggering sync & DM invite...`);

    await syncActiveMemberThreads(member.guild).catch(err => {
      console.error(`❌ Error syncing after member join:`, err);
    });

    if (hasDmBeenSent(member.id)) {
      console.log(`⏭️ [Welcome DM] Already sent to ${member.user.tag}, skipping.`);
      return;
    }

    try {
      console.log(`✉️ Sending auto-registration DM to new member: ${member.user.tag}`);
      const dmMsg = await sendWelcomeDm(member);

      if (dmMsg) {
        saveProfile(member.id, {
          last_message_id: dmMsg.id,
          last_channel_id: dmMsg.channelId
        }, member.user.username);
      } else {
        console.log(`⚠️ Welcome DM blocked for ${member.user.tag}. Sending fallback notice in #set-profile...`);
        const setProfileChannel = await getOrCreateSetProfileChannel(member.guild);
        if (setProfileChannel && setProfileChannel.isTextBased()) {
          const welcomeNotice = await setProfileChannel.send({
            content: `**Welcome <@${member.id}>**\n` +
                     `To finish registration and appear on the active members roster, select **Check profile** below or run \`/profile\` to set your in-game name.`
          }).catch(err => console.error(`❌ Failed to send fallback notice in #${setProfileChannel.name}:`, err.message));

          if (welcomeNotice) {
            setTimeout(() => welcomeNotice.delete().catch(() => null), 180000).unref?.();
          }
        }
      }
      markDmSent(member.id);
    } catch (err) {
      console.error(`❌ Error processing auto-registration DM for joining member ${member.user.tag}:`, err);
      markDmSent(member.id);
    }
  });


  client.on('guildMemberRemove', async (member) => {
    if (!isBotActive()) return;
    if (member.user.bot) return;
    await waitForDb();
    console.log(`👤 Member left: ${member.user.tag}. Triggering cleanup...`);

    const leavingId = member.id;
    try {
      const guildsCache = member.client?.guilds?.cache || client?.guilds?.cache;
      if (guildsCache) {
        const sharedUserIds = new Set();
        let membershipKnown = true;
        for (const [gid, g] of guildsCache) {
          if (gid === member.guild?.id) continue;
          const memberCache = g.members?.cache;
          if (!memberCache) {
            membershipKnown = false;
            continue;
          }
          const cacheComplete = g.memberCount == null || memberCache.size >= g.memberCount;
          if (memberCache.has(leavingId)) {
            for (const uid of memberCache.keys()) {
              if (uid !== leavingId) sharedUserIds.add(uid);
            }
          }
          if (!cacheComplete) {
            membershipKnown = false;
          }
        }
        removeUserFromRelationships(leavingId, {
          leftGuildId: member.guild?.id || null,
          sharedUserIds,
          membershipKnown,
        });
      } else {
        removeUserFromRelationships(leavingId, { leftGuildId: member.guild?.id || null });
      }
    } catch (err) {
      console.error(`❌ Error cleaning up relationships for leaving member ${leavingId}:`, err);
    }

    await removeActiveMemberThread(member).catch(err => {
      console.error(`❌ Error removing thread for leaving member:`, err);
    });
  });


  client.on('guildMemberUpdate', async (oldMember, newMember) => {
    if (!isBotActive()) return;
    if (newMember.user.bot) return;
    await waitForDb();

    const nameChanged = oldMember.displayName !== newMember.displayName;
    const rolesChanged = !oldMember.roles.cache.equals(newMember.roles.cache);

    if (nameChanged || rolesChanged) {
      console.log(`👤 Member updated: ${newMember.user.tag}. Roles or nickname changed. Syncing...`);
      await syncMemberProfileInAllGuilds(client, newMember.user.id).catch(err => {
        console.error(`❌ Error syncing after member update:`, err);
      });
    }
  });
}
