import _discordPkg from 'discord.js';
const { SlashCommandBuilder, PermissionFlagsBits, ActionRowBuilder, UserSelectMenuBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { getVacationProfiles, saveProfile, getGuildConfig, saveGuildConfig, getProfile, markDmSent, clearVacationStatus } from '../database/db.js';
import { syncActiveMemberThreads } from '../utils/activeMemberSync.js';

export const data = new SlashCommandBuilder()
  .setName('admin')
  .setDescription('Leader-only server management panel')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand(sub =>
    sub.setName('set-leave-channel')
      .setDescription('Set the channel where leave notifications are posted')
      .addChannelOption(opt =>
        opt.setName('channel')
          .setDescription('The channel to send LOA notifications to')
          .setRequired(true)
      )
  )
  .addSubcommand(sub =>
    sub.setName('vacationers')
      .setDescription('View all members currently on vacation (private reasons shown to Leaders)')
  )
  .addSubcommand(sub =>
    sub.setName('leaves')
      .setDescription('View all members currently on leave of absence (private reasons shown to Leaders)')
  )
  .addSubcommand(sub =>
    sub.setName('clear-vacation')
      .setDescription('Force-clear a stuck vacation for a member who is not responding')
      .addUserOption(opt =>
        opt.setName('member')
          .setDescription('The member to clear vacation for')
          .setRequired(true)
      )
  )
  .addSubcommand(sub =>
    sub.setName('file-leave')
      .setDescription('Force-file a leave of absence for a member')
      .addUserOption(opt =>
        opt.setName('member')
          .setDescription('The member to file leave for')
          .setRequired(true)
      )
      .addStringOption(opt =>
        opt.setName('duration')
          .setDescription('Duration or return date (e.g. "5 days", "June 25th")')
          .setRequired(true)
      )
      .addStringOption(opt =>
        opt.setName('reason')
          .setDescription('Reason for the leave')
          .setRequired(false)
      )
      .addBooleanOption(opt =>
        opt.setName('private')
          .setDescription('Whether the leave reason should be private (only leaders can see reason)')
          .setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub.setName('addprofile')
      .setDescription('Checklist of unregistered members to send live nameplate DMs')
  )
  .addSubcommand(sub =>
    sub.setName('addprofilemanual')
      .setDescription('Manually pick specific member(s) by tag to send them the nameplate registration DM')
  )
  .addSubcommand(sub =>
    sub.setName('sync')
      .setDescription('Manually trigger a full active-member and vacation channel re-sync')
  )
  .addSubcommand(sub =>
    sub.setName('toggle-game')
      .setDescription('Enable or disable the RPG game module for this guild')
      .addBooleanOption(opt =>
        opt.setName('enabled')
          .setDescription('Whether the RPG game mode is active')
          .setRequired(true)
      )
  )
  .addSubcommand(sub =>
    sub.setName('db-mode')
      .setDescription('Switch database connection mode (Turso or local-only)')
      .addStringOption(opt =>
        opt.setName('mode')
          .setDescription('Select the active database mode')
          .setRequired(true)
          .addChoices(
            { name: '☁️ Turso (Primary)', value: 'turso' },
            { name: '💾 Local SQLite (Fallback Only)', value: 'local' }
          )
      )
  )
  .addSubcommand(sub =>
    sub.setName('bump-web-version')
      .setDescription('Owner Only: Bump website cache version so all client browsers auto-reload fresh code')
  )
  .addSubcommand(sub =>
    sub.setName('db-sync')
      .setDescription('Manually trigger database replication between local SQLite and Turso cloud databases')
  );



/**
 * Checks if the interacting user is a Leader or has Administrator permission.
 */
function isLeaderOrAdmin(interaction) {
  if (!interaction.member) return false;
  const hasAdminPerm = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
  const hasLeaderRole = interaction.member.roles?.cache?.some(r => r.name.toLowerCase() === 'leader');
  return hasAdminPerm || hasLeaderRole;
}

export async function execute(interaction) {
  // Must be used in a server
  if (!interaction.guild) {
    return interaction.reply({ content: '❌ This command can only be used inside a server.', ephemeral: true });
  }

  // Check Leader / Admin permission
  if (!isLeaderOrAdmin(interaction)) {
    return interaction.reply({ content: '❌ **Access Denied.** Only members with the `Leader` role or Administrator permission can use this command.', ephemeral: true });
  }

  const sub = interaction.options.getSubcommand();

  // ── /admin bump-web-version ───────────────────────────────────────────────
  if (sub === 'bump-web-version') {
    const ownerId = process.env.BOT_OWNER_ID || '533451328014385182';
    if (interaction.user.id !== ownerId && !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: '❌ Only the Bot Owner or Server Admin can bump the web cache version.', ephemeral: true });
    }

    try {
      const { bumpAppCacheVersion } = await import('../dashboard/server.js');
      const newVersion = bumpAppCacheVersion();
      return interaction.reply({
        embeds: [{
          color: 0x9b59b6,
          title: '🚀 Web Cache Version Bumped!',
          description: `The website cache version has been updated to \`${newVersion}\`.\n\nAll connected user browser tabs have been notified to automatically hard-reload fresh code & clear stale caches.`,
          timestamp: new Date().toISOString()
        }],
        ephemeral: false
      });
    } catch (err) {
      return interaction.reply({ content: `❌ Failed to bump web version: ${err.message}`, ephemeral: true });
    }
  }

  // ── /admin set-leave-channel ──────────────────────────────────────────────
  if (sub === 'set-leave-channel') {
    const channel = interaction.options.getChannel('channel');

    if (!channel.isTextBased()) {
      return interaction.reply({ content: '❌ Please select a text channel.', ephemeral: true });
    }

    saveGuildConfig(interaction.guildId, { leave_channel_id: channel.id });

    return interaction.reply({
      embeds: [{
        color: 0x2ecc71,
        title: '✅ Leave Channel Set',
        description: `Leave of Absence notifications will now be posted in ${channel}.`,
        timestamp: new Date().toISOString()
      }],
      ephemeral: true
    });
  }

  // ── /admin vacationers & leaves ───────────────────────────────────────────
  if (sub === 'vacationers' || sub === 'leaves') {
    await interaction.deferReply({ ephemeral: true });

    const dbProfiles = getVacationProfiles();
    const vacationers = [];

    for (const [userId, profile] of Object.entries(dbProfiles)) {
      if (profile.vacation?.on_vacation === true) {
        // Try to fetch member display name
        const member = await interaction.guild.members.fetch(userId).catch(() => null);
        const displayName = member?.displayName || profile.username || `<@${userId}>`;
        vacationers.push({ userId, profile, displayName });
      }
    }

    if (vacationers.length === 0) {
      return interaction.editReply({
        embeds: [{
          color: 0x3498db,
          title: '🏝️ Vacation Registry',
          description: '✅ No members are currently on vacation.',
          timestamp: new Date().toISOString()
        }]
      });
    }

    const fields = vacationers.map(({ userId, profile, displayName }) => {
      const v = profile.vacation;
      // Leaders always see the real reason
      const reason = v.reason?.trim() || 'No reason provided';
      const privacy = v.is_private ? '🔒 Private' : '🔓 Public';
      return {
        name: `👤 ${displayName}`,
        value: [
          `**Return:** ${v.duration_raw || 'Unknown'}`,
          `**Privacy:** ${privacy}`,
          `**Reason:** ${reason}`,
          `**Started:** ${v.start_date ? new Date(v.start_date).toLocaleDateString() : 'Unknown'}`
        ].join('\n'),
        inline: false
      };
    });

    return interaction.editReply({
      embeds: [{
        color: 0x9b59b6,
        title: `🏝️ Vacation Registry — ${vacationers.length} member(s) on leave`,
        fields,
        timestamp: new Date().toISOString(),
        footer: { text: 'Private reasons are visible only in this Leader panel' }
      }]
    });
  }

  // ── /admin clear-vacation ─────────────────────────────────────────────────
  if (sub === 'clear-vacation') {
    await interaction.deferReply({ ephemeral: true });

    const targetUser = interaction.options.getUser('member');
    const profile = getProfile(targetUser.id);

    if (!profile.vacation?.on_vacation) {
      return interaction.editReply({ content: `❌ <@${targetUser.id}> is not currently on vacation.` });
    }

    const vacStart = profile.vacation.start_date;
    const vacDuration = profile.vacation.duration_raw;

    clearVacationStatus(targetUser.id, profile.username, true);

    // Sync channels
    const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
    await syncMemberProfileInAllGuilds(interaction.client, targetUser.id).catch(err =>
      console.error('Admin clear-vacation sync error:', err)
    );

    // Log to public leave channel if leave channel is configured
    const guildConfig = getGuildConfig(interaction.guildId);
    if (guildConfig && guildConfig.leave_channel_id) {
      const channel = interaction.guild.channels.cache.get(guildConfig.leave_channel_id);
      if (channel && channel.isTextBased()) {
        await channel.send({
          content: `☀️ **Leave Cleared by Leader:** <@${targetUser.id}>'s leave has been administratively cleared by <@${interaction.user.id}>. They are marked as active once more.`
        }).catch(err => console.error("Failed to send admin clear notice to LOA channel:", err));
      }
    }

    // Notify the member
    await targetUser.send(
      `ℹ️ **Your vacation has been cleared** by a Leader in **${interaction.guild.name}**. You have been marked as active. If this was a mistake, please contact your Leader.`
    ).catch(() => null);

    return interaction.editReply({
      embeds: [{
        color: 0xe67e22,
        title: '✅ Vacation Cleared',
        description: `<@${targetUser.id}>'s vacation has been cleared. They have been restored to active status and notified via DM.`,
        timestamp: new Date().toISOString()
      }]
    });
  }

  // ── /admin file-leave ─────────────────────────────────────────────────────
  if (sub === 'file-leave') {
    await interaction.deferReply({ ephemeral: true });

    const targetUser = interaction.options.getUser('member');
    const duration = interaction.options.getString('duration');
    const reason = interaction.options.getString('reason') || 'No reason provided';
    const isPrivate = interaction.options.getBoolean('private') ?? false;

    const profile = getProfile(targetUser.id);

    if (!profile.game_username || !profile.game_username.trim()) {
      return interaction.editReply({
        content: `❌ **In-Game Name (IGN) Required**\n\nThis member has not registered their In-Game Name (IGN) yet. They must set their IGN before they can be placed on a Leave of Absence.`
      });
    }

    const { parseVacationDuration } = await import('../utils/vacationScheduler.js');
    const endDate = parseVacationDuration(duration);

    saveProfile(targetUser.id, {
      leave_status: {
        on_leave: true,
        return_date: duration,
        reason: isPrivate ? "🔒 Private" : reason
      },
      vacation: {
        on_vacation: true,
        start_date: new Date().toISOString(),
        end_date: endDate.toISOString(),
        duration_raw: duration,
        reason: reason,
        is_private: isPrivate,
        dm_stage: 0,
        next_dm_time: endDate.toISOString(),
        last_prompt_message_id: '',
        channel_message_id: '',
        channel_message_ids: {}
      }
    }, targetUser.username);

    // Sync channels
    const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
    await syncMemberProfileInAllGuilds(interaction.client, targetUser.id).catch(err =>
      console.error('Admin file-leave sync error:', err)
    );

    // Log to public leave channel if leave channel is configured
    const guildConfig = getGuildConfig(interaction.guildId);
    if (guildConfig && guildConfig.leave_channel_id) {
      const channel = interaction.guild.channels.cache.get(guildConfig.leave_channel_id);
      if (channel && channel.isTextBased()) {
        const publicReason = isPrivate ? "🔒 Private Reason" : reason;
        await channel.send({
          content: `📅 **Leave of Absence Filed (by Admin):** <@${targetUser.id}> (IGN: \`${profile.game_username || 'None'}\`) has been placed on leave by <@${interaction.user.id}>.\n• **Expected Return:** ${duration} (approx. ${endDate.toLocaleDateString()})\n• **Reason:** ${publicReason}`
        }).catch(err => console.error("Failed to send admin file-leave notice to LOA channel:", err));
      }
    }

    // DM the target member to notify them
    await targetUser.send(
      `📅 **Leave of Absence Filed:** A Leader in **${interaction.guild.name}** has filed a leave of absence on your behalf.\n• **Expected Return:** ${duration} (approx. ${endDate.toLocaleDateString()})\n• **Reason:** ${isPrivate ? '🔒 Private' : reason}\n\n*When you return, click **Return from Leave** on your profile or reply to the bot's check-in messages.*`
    ).catch(() => null);

    return interaction.editReply({
      embeds: [{
        color: 0x9b59b6,
        title: '✅ Leave Filed by Admin',
        description: `Successfully filed leave of absence for <@${targetUser.id}>.`,
        fields: [
          { name: '👤 Member', value: `<@${targetUser.id}>`, inline: true },
          { name: '🎮 In-Game Name', value: `\`${profile.game_username || 'None'}\``, inline: true },
          { name: '📅 Expected Return', value: `${duration} (approx. ${endDate.toLocaleDateString()})`, inline: true },
          { name: '🔒 Privacy', value: isPrivate ? 'Private' : 'Public', inline: true },
          { name: '📝 Reason', value: reason, inline: false }
        ],
        timestamp: new Date().toISOString()
      }]
    });
  }

  // ── /admin addprofile ─────────────────────────────────────────────────────
  if (sub === 'addprofile') {
    await interaction.deferReply({ ephemeral: true });

    // Set initial page to 0 and clear selections to force default selections
    saveProfile(interaction.user.id, {
      temp_addprofile_page: 0,
      temp_addprofile_selections: []
    }, interaction.user.username);

    const messageData = await renderAddProfileMessage(interaction.guild, interaction.user.id);
    return interaction.editReply(messageData);
  }

  // ── /admin addprofilemanual ───────────────────────────────────────────────
  if (sub === 'addprofilemanual') {
    await interaction.deferReply({ ephemeral: true });
    const messageData = renderAddProfileManualMessage(interaction.user.id);
    return interaction.editReply(messageData);
  }

  // ── /admin sync ───────────────────────────────────────────────────────────
  if (sub === 'sync') {
    await interaction.deferReply({ ephemeral: true });

    await syncActiveMemberThreads(interaction.guild).catch(err =>
      console.error('Admin sync error:', err)
    );

    return interaction.editReply({
      embeds: [{
        color: 0x2ecc71,
        title: '🔄 Sync Complete',
        description: `The \`#active-member\` and \`#vacation\` channels have been fully re-synchronized for **${interaction.guild.name}**.`,
        timestamp: new Date().toISOString()
      }]
    });
  }

  // ── /admin toggle-game ─────────────────────────────────────────────────────
  if (sub === 'toggle-game') {
    const enabled = interaction.options.getBoolean('enabled');
    saveGuildConfig(interaction.guildId, { game_enabled: enabled });

    return interaction.reply({
      embeds: [{
        color: enabled ? 0x2ecc71 : 0xe74c3c,
        title: enabled ? '🎮 RPG Game Enabled' : '⏸️ RPG Game Disabled',
        description: `The Where Winds Meet RPG game module has been **${enabled ? 'enabled' : 'disabled'}** for this server.`,
        timestamp: new Date().toISOString()
      }],
      ephemeral: true
    });
  }

  // ── /admin db-mode ─────────────────────────────────────────────────────────
  if (sub === 'db-mode') {
    const mode = interaction.options.getString('mode');
    const { setDbMode } = await import('../database/turso.js');
    setDbMode(mode);

    return interaction.reply({
      embeds: [{
        color: mode === 'turso' ? 0x2ecc71 : 0xf1c40f,
        title: mode === 'turso' ? '☁️ Database Mode: Turso Primary' : '💾 Database Mode: Local Fallback Only',
        description: `The bot will now run in **${mode === 'turso' ? 'Turso Primary' : 'Local SQLite Fallback Only'}** mode.`,
        timestamp: new Date().toISOString()
      }],
      ephemeral: true
    });
  }

  // ── /admin db-sync ─────────────────────────────────────────────────────────
  if (sub === 'db-sync') {
    await interaction.deferReply({ ephemeral: true });
    
    try {
      const { syncDatabases, isStandaloneTursoMode } = await import('../database/turso.js');
      if (isStandaloneTursoMode()) {
        return interaction.editReply({
          content: '❌ **Sync Disabled:** Standalone Turso Mode is currently enabled. All local sync operations are disabled.'
        });
      }
      console.log(`[Admin] Manual database sync initiated by <@${interaction.user.id}>.`);
      await syncDatabases(true);
      
      return interaction.editReply({
        embeds: [{
          color: 0x2ecc71,
          title: '🔄 Database Synchronization Complete',
          description: '✅ Successfully replicated data between local SQLite files and Turso cloud databases.',
          timestamp: new Date().toISOString()
        }]
      });
    } catch (err) {
      console.error("Manual db sync failed:", err.message);
      return interaction.editReply({
        content: `❌ **Sync Failed:** ${err.message}`
      });
    }
  }
}


export async function renderAddProfileMessage(guild, adminId) {
  const { getProfile, saveProfile, hasProfile } = await import('../database/db.js');
  
  // Ensure we have all members cached
  await guild.members.fetch().catch(() => null);
  
  const allMembers = guild.members.cache;
  const unregistered = [];

  for (const [memberId, member] of allMembers) {
    if (member.user.bot) continue;
    if (!hasProfile(memberId)) {
      unregistered.push(member);
    }
  }

  if (unregistered.length === 0) {
    return {
      content: '🎉 **All members are registered!** There are no unregistered members in the server.',
      components: []
    };
  }

  const PAGE_SIZE = 20;
  const adminProfile = getProfile(adminId);
  
  let page = adminProfile.temp_addprofile_page ?? 0;
  const totalPages = Math.ceil(unregistered.length / PAGE_SIZE);
  
  // Clamp page just in case
  if (page >= totalPages) page = totalPages - 1;
  if (page < 0) page = 0;

  const startIdx = page * PAGE_SIZE;
  const pageMembers = unregistered.slice(startIdx, startIdx + PAGE_SIZE);
  const pageMemberIds = pageMembers.map(m => m.id);

  // Selections inside the current page
  let selectedIds = adminProfile.temp_addprofile_selections || [];
  
  // Filter selections to only contain user IDs present on the current page to avoid pollution
  let pageSelections = selectedIds.filter(id => pageMemberIds.includes(id));
  
  // If this page was never loaded/configured, default to select all on this page
  let activeSelections = pageSelections;
  if (activeSelections.length === 0 && selectedIds.length === 0) {
    activeSelections = pageMemberIds;
    saveProfile(adminId, {
      temp_addprofile_selections: activeSelections,
      temp_addprofile_page: page
    }, adminProfile.username);
  } else {
    // Save clamped page just in case
    saveProfile(adminId, {
      temp_addprofile_page: page
    }, adminProfile.username);
  }

  const { ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle } = await import('discord.js');

  // Rebuild select menu
  const selectMenuOptions = pageMembers.map(m => {
    const isSelected = activeSelections.includes(m.id);
    return {
      label: m.displayName.slice(0, 25),
      description: `@${m.user.username}`.slice(0, 50),
      value: m.id,
      default: isSelected
    };
  });

  const selectRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`select_addprofile_${adminId}`)
      .setPlaceholder('Deselect members you do NOT want to invite')
      .setMinValues(1)
      .setMaxValues(pageMembers.length)
      .addOptions(selectMenuOptions)
  );

  // Navigation row
  const navRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_addprofile_prev_${adminId}`)
      .setLabel('◀️ Previous Page')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page === 0),
    new ButtonBuilder()
      .setCustomId(`btn_addprofile_page_indicator_${adminId}`)
      .setLabel(`Page ${page + 1} of ${totalPages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`btn_addprofile_next_${adminId}`)
      .setLabel('▶️ Next Page')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page >= totalPages - 1)
  );

  // Send request button
  const sendRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_send_addprofile_${adminId}`)
      .setLabel(`📤 Send Requests for Page ${page + 1} (${activeSelections.length} selected)`)
      .setStyle(ButtonStyle.Success)
      .setDisabled(activeSelections.length === 0)
  );

  const listText = pageMembers.map(m => {
    const isSelected = activeSelections.includes(m.id);
    return isSelected
      ? `• <@${m.id}> (@${m.user.username})`
      : `• ~~<@${m.id}>~~ (Deselected)`;
  }).join('\n');

  // List of tags to be DMed
  const tagsText = activeSelections.length > 0
    ? activeSelections.map(id => `<@${id}>`).join(' ')
    : '*No members selected on this page.*';

  const noteText = unregistered.length > PAGE_SIZE ? `\n*(Showing members ${startIdx + 1} - ${Math.min(startIdx + PAGE_SIZE, unregistered.length)} of ${unregistered.length} unregistered)*` : '';

  return {
    content: `👥 **Unregistered Guild Members (Page ${page + 1} of ${totalPages})**\n\nThe following members do not have a registered profile. Use the dropdown checklist to uncheck anyone you do not wish to DM, then click **Send Requests**.\n\n${listText}${noteText}\n\n**DMs will be sent to:**\n${tagsText}`,
    components: [selectRow, navRow, sendRow]
  };
}

/**
 * Renders the manual addprofile UI: a Discord native user-select menu so the
 * admin can search and pick any specific member(s) by their Discord tag/name.
 * No unregistered filter — any member can be selected.
 */
export function renderAddProfileManualMessage(adminId) {
  const userSelectRow = new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder()
      .setCustomId(`select_addprofilemanual_${adminId}`)
      .setPlaceholder('🔍 Search and select member(s) to send the nameplate DM')
      .setMinValues(1)
      .setMaxValues(25)
  );

  const sendRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_send_addprofilemanual_${adminId}`)
      .setLabel('📤 Send Nameplate DM to Selected')
      .setStyle(ButtonStyle.Success)
      .setDisabled(true)   // enabled only after the select resolves
  );

  return {
    content: [
      '📨 **Manual Nameplate DM — Member Picker**',
      '',
      'Search for and select the member(s) you want to send the **Wanderer Nameplate registration DM** to.',
      'You can pick up to **25 members** at once. Already-registered members can also be re-sent the DM.',
      '',
      '1️⃣  Use the **search field** below to find members by name or Discord tag.',
      '2️⃣  Click **Send Nameplate DM to Selected** once you’re happy with your picks.',
    ].join('\n'),
    components: [userSelectRow, sendRow]
  };
}
