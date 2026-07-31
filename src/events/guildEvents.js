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

/**
 * Sends the welcome nameplate DM to a single member.
 * Returns the sent message on success, or null on failure.
 */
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
    content: `👋 **Welcome to the server, Wanderer!**\n\nPlease register and fill out your Wanderer Nameplate for **${member.guild.name}**.\n\nTo register:\n1. Click the **🎮 Set IGN** button below to register your In-Game Name (IGN) first.\n2. Click the **🔄 Update Loadout** button to set your Primary and Secondary weapons.\n3. Click the **📑 Modify Inner Ways** button to slot your Internal Arts.\n4. Click the **👥 Manage Profile** button to select your Sect and add a bio.\n\nYour nameplate card below will update in **real-time** as you make selections!\n\n*Alternatively, you can manage your profile by running the \`/profile\` command in ${channelMention}.*`,
    embeds: [embed],
    components: components
  }).catch(err => {
    console.warn(`⚠️ Failed to send welcome DM to ${member.user.tag}:`, err.message);
    return null;
  });

  return dmMsg || null;
}

/**
 * Sends a DM request to a user to set their in-game username.
 */
export async function sendGameUsernameRequestDm(user, userId) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_game_username_custom_${userId}`)
      .setLabel('✍️ Enter Custom Name')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`btn_game_username_discord_${userId}`)
      .setLabel('👥 Use Discord Display Name')
      .setStyle(ButtonStyle.Success)
  );

  await user.send({
    content: `👋 **Hello Wanderer!**\n\nWe noticed you have completed your nameplate registration, but you haven't set your **In-Game Username** (IGN) yet.\n\nPlease choose one of the options below to fill your in-game name:\n1. Click **✍️ Enter Custom Name** to type it manually.\n2. Click **👥 Use Discord Display Name** to automatically copy your server nickname/display name.`,
    components: [row]
  }).catch(err => {
    console.warn(`⚠️ Failed to send game username DM to ${user.tag}:`, err.message);
  });
}

/**
 * Scans all database profiles. For those who have registered nameplate data (i.e. hasProfile is true)
 * but their in-game username is empty, send them a DM to set it.
 */
export async function sendPendingGameUsernameDMs(client) {
  const { getProfilesWithoutIgn } = await import('../database/db.js');
  const dbProfiles = getProfilesWithoutIgn();
  const oneWeekMs = 7 * 24 * 60 * 60 * 1000;

  for (const [userId, profile] of Object.entries(dbProfiles)) {
    if (!profile.game_username || profile.game_username.trim() === '') {
      const lastSentAt = profile.game_username_dm_sent_at || 0;

      // Handle backwards compatibility for profiles where game_username_dm_sent is true
      // but game_username_dm_sent_at is not set. Initialize to Date.now() to prevent immediate spam.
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
          // If the user cannot be found/fetched, set their cooldown timestamp so we do
          // not repeatedly make failed Discord API requests on every startup.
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

/**
 * Sweeps all guilds on startup and bulk marks members, sending welcome DMs if needed.
 */
export async function sendPendingWelcomeDMs(client) {
  const { getPendingDmUserIds: getPending } = await import('../database/db.js');

  for (const [guildId, guild] of client.guilds.cache) {
    try {
      const nonBotMembers = guild.members.cache.filter(m => !m.user.bot);
      const allIds = [...nonBotMembers.keys()];

      // We access via the exported helper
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

/**
 * Attaches the guild events to the client.
 * @param {import('discord.js').Client} client 
 */
export function registerGuildEvents(client) {
  // Prevent duplicate event listener registration
  if (guildEventsRegistered) {
    console.log('[GuildEvents] Already registered, skipping.');
    return;
  }
  guildEventsRegistered = true;
  // Guild Join Event (Auto Protection)
  client.on('guildCreate', async (guild) => {
    if (!isBotActive()) return;
    await waitForDb();
    console.log(`📥 Joined a new server: ${guild.name} (${guild.id})`);
    
    const approval = getGuildApproval(guild.id);
    if (approval.status === 'unknown') {
      saveGuildApproval(guild.id, guild.name, 'pending', null, { game: true, nameplate: true, ai: true });
      console.log(`📋 [Join] Initialized guild approval status as PENDING for server: ${guild.name} (${guild.id})`);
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

  // Guild Member Add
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
            content: `👋 **Welcome <@${member.id}>!**\n` +
                     `To complete your registration and appear on the **Active Members Roster**, please click **👤 Check Profile** below (or run \`/profile\`) to set your In-Game Name (IGN)!`
          }).catch(err => console.error(`❌ Failed to send fallback notice in #${setProfileChannel.name}:`, err.message));

          if (welcomeNotice) {
            setTimeout(() => welcomeNotice.delete().catch(() => null), 180000);
          }
        }
      }
      markDmSent(member.id);
    } catch (err) {
      console.error(`❌ Error processing auto-registration DM for joining member ${member.user.tag}:`, err);
      markDmSent(member.id);
    }
  });

  // Guild Member Remove
  client.on('guildMemberRemove', async (member) => {
    if (!isBotActive()) return;
    if (member.user.bot) return;
    await waitForDb();
    console.log(`👤 Member left: ${member.user.tag}. Triggering cleanup...`);

    const leavingId = member.id;
    try {
      removeUserFromRelationships(leavingId);
    } catch (err) {
      console.error(`❌ Error cleaning up relationships for leaving member ${leavingId}:`, err);
    }

    await removeActiveMemberThread(member).catch(err => {
      console.error(`❌ Error removing thread for leaving member:`, err);
    });
  });

  // Guild Member Update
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
