import _discordPkg from 'discord.js';
const { SlashCommandBuilder, PermissionFlagsBits, ActionRowBuilder, UserSelectMenuBuilder, ButtonBuilder, ButtonStyle , MessageFlags } = _discordPkg;
import { getVacationProfiles, saveProfile, getGuildConfig, saveGuildConfig, getProfile, clearVacationStatus } from '../database/db.js';
import { syncActiveMemberThreads } from '../utils/activeMemberSync.js';
import { getBotOwnerId } from '../utils/constants.js';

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
    sub.setName('db-status')
      .setDescription('View GitHub Database persistence and SQLite synchronization status')
  )
  .addSubcommand(sub =>
    sub.setName('bump-web-version')
      .setDescription('Owner Only: Bump website cache version so all client browsers auto-reload fresh code')
  )
  .addSubcommand(sub =>
    sub.setName('db-sync')
      .setDescription('Manually push database changes to GitHub Database repository')
  )
  .addSubcommand(sub =>
    sub.setName('db-pull')
      .setDescription('Manually pull and restore latest database tables from GitHub Database repository')
  );






function isLeaderOrAdmin(interaction) {
  if (!interaction.member) return false;
  const hasAdminPerm = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
  const hasLeaderRole = interaction.member.roles?.cache?.some(r => r.name.toLowerCase() === 'leader');
  return hasAdminPerm || hasLeaderRole;
}

function isBotOwner(interaction) {
  return interaction.user.id === getBotOwnerId();
}

async function confirmOverwrite(interaction, actionLabel, consequence) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('owner_db_confirm').setLabel(actionLabel).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('owner_db_cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary)
  );
  const response = await interaction.reply({
    content: `${consequence}\n\nSelect "${actionLabel}" to continue.`,
    components: [row],
    flags: MessageFlags.Ephemeral,
    fetchReply: true
  });
  const collected = await response.awaitMessageComponent({
    filter: (i) => i.user.id === interaction.user.id,
    time: 60000
  }).catch(() => null);
  if (!collected) {
    await interaction.editReply({ content: 'Confirmation timed out. No changes were made.', components: [] }).catch(() => null);
    return false;
  }
  if (collected.customId !== 'owner_db_confirm') {
    await collected.update({ content: 'Cancelled. No changes were made.', components: [] }).catch(() => null);
    return false;
  }
  await collected.deferUpdate().catch(() => null);
  return true;
}

export async function execute(interaction) {

  if (!interaction.guild) {
    return interaction.reply({ content: '❌ This command can only be used inside a server.', flags: MessageFlags.Ephemeral });
  }


  if (!isLeaderOrAdmin(interaction)) {
    return interaction.reply({ content: '❌ **Access Denied.** Only members with the `Leader` role or Administrator permission can use this command.', flags: MessageFlags.Ephemeral });
  }

  const sub = interaction.options.getSubcommand();


  if (sub === 'bump-web-version') {
    if (!isBotOwner(interaction)) {
      return interaction.reply({ content: 'Only the bot owner can use this command.', flags: MessageFlags.Ephemeral });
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
        flags: 0
      });
    } catch (err) {
      return interaction.reply({ content: `❌ Failed to bump web version: ${err.message}`, flags: MessageFlags.Ephemeral });
    }
  }


  if (sub === 'set-leave-channel') {
    const channel = interaction.options.getChannel('channel');

    if (!channel.isTextBased()) {
      return interaction.reply({ content: '❌ Please select a text channel.', flags: MessageFlags.Ephemeral });
    }

    saveGuildConfig(interaction.guildId, { leave_channel_id: channel.id });

    return interaction.reply({
      embeds: [{
        color: 0x2ecc71,
        title: '✅ Leave Channel Set',
        description: `Leave of Absence notifications will now be posted in ${channel}.`,
        timestamp: new Date().toISOString()
      }],
      flags: MessageFlags.Ephemeral
    });
  }


  if (sub === 'vacationers' || sub === 'leaves') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const dbProfiles = getVacationProfiles();
    const vacationers = [];

    for (const [userId, profile] of Object.entries(dbProfiles)) {
      if (profile.vacation?.on_vacation === true) {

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


  if (sub === 'clear-vacation') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const targetUser = interaction.options.getUser('member');
    const profile = getProfile(targetUser.id);

    if (!profile.vacation?.on_vacation) {
      return interaction.editReply({ content: `❌ <@${targetUser.id}> is not currently on vacation.` });
    }

    const vacStart = profile.vacation.start_date;
    const vacDuration = profile.vacation.duration_raw;

    clearVacationStatus(targetUser.id, profile.username, true);


    const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
    await syncMemberProfileInAllGuilds(interaction.client, targetUser.id).catch(err =>
      console.error('Admin clear-vacation sync error:', err)
    );


    const guildConfig = getGuildConfig(interaction.guildId);
    if (guildConfig && guildConfig.leave_channel_id) {
      const channel = interaction.guild.channels.cache.get(guildConfig.leave_channel_id);
      if (channel && channel.isTextBased()) {
        await channel.send({
          content: `☀️ **Leave Cleared by Leader:** <@${targetUser.id}>'s leave has been administratively cleared by <@${interaction.user.id}>. They are marked as active once more.`
        }).catch(err => console.error("Failed to send admin clear notice to LOA channel:", err));
      }
    }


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


  if (sub === 'file-leave') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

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


    const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
    await syncMemberProfileInAllGuilds(interaction.client, targetUser.id).catch(err =>
      console.error('Admin file-leave sync error:', err)
    );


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


  if (sub === 'addprofile') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });


    saveProfile(interaction.user.id, {
      temp_addprofile_page: 0,
      temp_addprofile_selections: []
    }, interaction.user.username);

    const messageData = await renderAddProfileMessage(interaction.guild, interaction.user.id);
    return interaction.editReply(messageData);
  }


  if (sub === 'addprofilemanual') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const messageData = renderAddProfileManualMessage(interaction.user.id);
    return interaction.editReply(messageData);
  }


  if (sub === 'sync') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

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


  if (sub === 'db-status') {
    if (!isBotOwner(interaction)) {
      return interaction.reply({ content: 'Only the bot owner can use this command.', flags: MessageFlags.Ephemeral });
    }
    const { getGithubSyncStatus, isGithubDbConfigured } = await import('../database/githubDbSync.js');
    const status = getGithubSyncStatus();
    const isConfigured = isGithubDbConfigured();

    return interaction.reply({
      embeds: [{
        color: isConfigured ? 0x2ecc71 : 0xf1c40f,
        title: '🗄️ Database Persistence Status',
        description: 'SQLite local database engine backed by GitHub Cloud Repository.',
        fields: [
          { name: 'GitHub Database', value: isConfigured ? `✅ Active (\`${status.repo}\`)` : '⚠️ Not Configured', inline: true },
          { name: 'Branch', value: `\`${status.branch}\``, inline: true },
          { name: 'Sync Interval', value: 'Every 4 Hours', inline: true },
          { name: 'Last Sync Status', value: status.lastSyncStatus === 'success' ? '✅ Success' : (status.lastSyncStatus || 'Pending'), inline: true },
          { name: 'Last Commit', value: status.lastCommitSha ? `\`${status.lastCommitSha.slice(0, 7)}\`` : 'None', inline: true },
          { name: 'Tables Synced', value: `${status.tablesCount} tables (${status.rowsCount} rows)`, inline: true }
        ],
        timestamp: new Date().toISOString()
      }],
      flags: MessageFlags.Ephemeral
    });
  }


  if (sub === 'db-sync') {
    if (!isBotOwner(interaction)) {
      return interaction.reply({ content: 'Only the bot owner can use this command.', flags: MessageFlags.Ephemeral });
    }

    const { syncGithubDatabaseBidirectional, isGithubDbConfigured } = await import('../database/githubDbSync.js');
    if (!isGithubDbConfigured()) {
      return interaction.reply({
        content: 'Database sync is not configured on this bot.',
        flags: MessageFlags.Ephemeral
      });
    }

    const confirmed = await confirmOverwrite(
      interaction,
      'Sync database',
      'This downloads the latest GitHub backup and uploads local changes. Downloading replaces local tables that differ from the backup, so unsynced local changes in those tables will be lost.'
    );
    if (!confirmed) return;

    try {
      console.log(`[Admin] Manual 2-way GitHub database sync initiated by <@${interaction.user.id}>.`);
      const start = Date.now();
      const res = await syncGithubDatabaseBidirectional();
      const durationMs = Date.now() - start;

      if (res && res.success) {
        const pushRes = res.push || {};
        const pullRes = res.pull || {};
        return interaction.editReply({
          embeds: [{
            color: 0x2ecc71,
            title: '🔄 2-Way GitHub Database Sync Complete',
            description: '✅ Successfully pulled remote updates and pushed local changes to GitHub repository.',
            fields: [
              { name: 'Commit SHA', value: `\`${pushRes.commitSha?.slice(0, 7) || pullRes.commitSha?.slice(0, 7) || 'Up to date'}\``, inline: true },
              { name: 'Tables Synced', value: `${pushRes.tablesCount || pullRes.tablesRestored || 'All'}`, inline: true },
              { name: 'Pull Status', value: pullRes.reason === 'up_to_date' ? 'Already up-to-date' : `${pullRes.tablesRestored || 0} tables restored`, inline: true },
              { name: 'Duration', value: `${(durationMs / 1000).toFixed(2)}s`, inline: true }
            ],
            timestamp: new Date().toISOString()
          }]
        });
      } else {
        return interaction.editReply({
          content: `❌ **Sync Failed:** ${res?.error || res?.reason || 'Unknown error'}`
        });
      }
    } catch (err) {
      console.error("Manual db sync failed:", err.message);
      return interaction.editReply({
        content: `❌ **Sync Failed:** ${err.message}`
      });
    }
  }


  if (sub === 'db-pull') {
    if (!isBotOwner(interaction)) {
      return interaction.reply({ content: 'Only the bot owner can use this command.', flags: MessageFlags.Ephemeral });
    }

    const { restoreFromGithubStructured, isGithubDbConfigured } = await import('../database/githubDbSync.js');
    if (!isGithubDbConfigured()) {
      return interaction.reply({
        content: 'Database restore is not configured on this bot.',
        flags: MessageFlags.Ephemeral
      });
    }

    const confirmed = await confirmOverwrite(
      interaction,
      'Replace local database',
      'This replaces the local database with the latest GitHub backup. Changes made since the last backup will be lost.'
    );
    if (!confirmed) return;

    try {
      console.log(`[Admin] Manual GitHub database pull/restore initiated by <@${interaction.user.id}>.`);
      const start = Date.now();
      const res = await restoreFromGithubStructured();
      const durationMs = Date.now() - start;

      if (res && res.success) {




        const partial = res.partial === true;
        return interaction.editReply({
          embeds: [{
            color: partial ? 0xe67e22 : 0x2ecc71,
            title: partial ? '⚠️ GitHub Database Restore PARTIAL' : '📥 GitHub Database Restore Complete',
            description: partial
              ? `Restored ${res.tablesRestored || 0} tables, but **${(res.failedTables || []).length} failed**. Those tables are stale — re-run this command.`
              : '✅ Successfully pulled and restored latest tables from GitHub repository.',
            fields: [
              { name: 'Tables Restored', value: `${res.tablesRestored || 0}`, inline: true },
              { name: 'Total Rows', value: `${res.totalRows || 0}`, inline: true },
              { name: 'Duration', value: `${(durationMs / 1000).toFixed(2)}s`, inline: true },
              ...(partial ? [
                { name: 'Failed', value: `${(res.failedTables || []).length}`, inline: true },
                { name: 'Failures', value: (res.failedTables || []).slice(0, 10).join('\n').slice(0, 1000) || 'none' }
              ] : [])
            ],
            timestamp: new Date().toISOString()
          }]
        });
      } else {
        return interaction.editReply({
          content: `❌ **Pull Failed:** ${res?.error || res?.reason || 'Unknown error'}`
        });
      }
    } catch (err) {
      console.error("Manual db pull failed:", err.message);
      return interaction.editReply({
        content: `❌ **Pull Failed:** ${err.message}`
      });
    }
  }
}


export async function renderAddProfileMessage(guild, adminId) {
  const { getProfile, saveProfile, hasProfile } = await import('../database/db.js');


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


  if (page >= totalPages) page = totalPages - 1;
  if (page < 0) page = 0;

  const startIdx = page * PAGE_SIZE;
  const pageMembers = unregistered.slice(startIdx, startIdx + PAGE_SIZE);
  const pageMemberIds = pageMembers.map(m => m.id);


  let selectedIds = adminProfile.temp_addprofile_selections || [];


  let pageSelections = selectedIds.filter(id => pageMemberIds.includes(id));


  let activeSelections = pageSelections;
  if (activeSelections.length === 0 && selectedIds.length === 0) {
    activeSelections = pageMemberIds;
    saveProfile(adminId, {
      temp_addprofile_selections: activeSelections,
      temp_addprofile_page: page
    }, adminProfile.username);
  } else {

    saveProfile(adminId, {
      temp_addprofile_page: page
    }, adminProfile.username);
  }

  const { ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle } = await import('discord.js');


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


  const tagsText = activeSelections.length > 0
    ? activeSelections.map(id => `<@${id}>`).join(' ')
    : '*No members selected on this page.*';

  const noteText = unregistered.length > PAGE_SIZE ? `\n*(Showing members ${startIdx + 1} - ${Math.min(startIdx + PAGE_SIZE, unregistered.length)} of ${unregistered.length} unregistered)*` : '';

  return {
    content: `👥 **Unregistered Guild Members (Page ${page + 1} of ${totalPages})**\n\nThe following members do not have a registered profile. Use the dropdown checklist to uncheck anyone you do not wish to DM, then click **Send Requests**.\n\n${listText}${noteText}\n\n**DMs will be sent to:**\n${tagsText}`,
    components: [selectRow, navRow, sendRow]
  };
}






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
      .setDisabled(true)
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
