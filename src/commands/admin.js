import _discordPkg from 'discord.js';
const { SlashCommandBuilder, PermissionFlagsBits, ActionRowBuilder, UserSelectMenuBuilder, ButtonBuilder, ButtonStyle , MessageFlags } = _discordPkg;
import { findGuildMember } from '../utils/guildMembers.js';
import { getVacationProfiles, saveProfile, getGuildConfig, saveGuildConfig, getProfile, clearVacationStatus } from '../database/db.js';
import { syncActiveMemberThreads } from '../utils/activeMemberSync.js';
import { getBotOwnerId } from '../utils/constants.js';

export const data = new SlashCommandBuilder()
  .setName('admin')
  .setDescription('Server management')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand(sub =>
    sub.setName('set-leave-channel')
      .setDescription('Set the channel where leave notifications are posted')
      .addChannelOption(opt =>
        opt.setName('channel')
          .setDescription('The channel to send leave notifications to')
          .setRequired(true)
      )
  )
  .addSubcommand(sub =>
    sub.setName('vacationers')
      .setDescription('List members on leave, including private reasons')
  )
  .addSubcommand(sub =>
    sub.setName('leaves')
      .setDescription('List members on leave, including private reasons')
  )
  .addSubcommand(sub =>
    sub.setName('clear-vacation')
      .setDescription('Clear a member\'s leave')
      .addUserOption(opt =>
        opt.setName('member')
          .setDescription('The member whose leave to clear')
          .setRequired(true)
      )
  )
  .addSubcommand(sub =>
    sub.setName('file-leave')
      .setDescription('Record leave for a member')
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
          .setDescription('Hide the reason from non-leaders')
          .setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub.setName('addprofile')
      .setDescription('Send registration DMs to members without a profile')
  )
  .addSubcommand(sub =>
    sub.setName('addprofilemanual')
      .setDescription('Send a registration DM to selected members')
  )
  .addSubcommand(sub =>
    sub.setName('sync')
      .setDescription('Resync the member and leave channels')
  )
  .addSubcommand(sub =>
    sub.setName('db-status')
      .setDescription('View database backup status')
  )
  .addSubcommand(sub =>
    sub.setName('bump-web-version')
      .setDescription('Update the website cache version and reload open pages')
  )
  .addSubcommand(sub =>
    sub.setName('db-sync')
      .setDescription('Download the latest backup and upload local changes')
  )
  .addSubcommand(sub =>
    sub.setName('db-pull')
      .setDescription('Replace the local database with the latest backup')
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
  const response = interaction.deferred
    ? await interaction.editReply({
      content: `${consequence}\n\nSelect "${actionLabel}" to continue.`,
      components: [row]
    })
    : await interaction.reply({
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
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }


  const sub = interaction.options.getSubcommand(false);

  // The bot owner bypasses the Leader/Admin gate only for the
  // owner-only subcommands. Every other subcommand still requires
  // the Leader role or Administrator permission, owner included.
  const OWNER_ONLY_SUBS = ['db-status', 'db-sync', 'db-pull', 'bump-web-version'];
  const isOwnerSub = OWNER_ONLY_SUBS.includes(sub);
  if (!isLeaderOrAdmin(interaction) && !(isOwnerSub && isBotOwner(interaction))) {
    return interaction.reply({ content: 'You do not have permission to use this command.', flags: MessageFlags.Ephemeral });
  }


  if (sub === 'bump-web-version') {
    if (!isBotOwner(interaction)) {
      return interaction.reply({ content: 'Only the bot owner can use this command.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply();
    try {
      const { bumpAppCacheVersion } = await import('../dashboard/server.js');
      const newVersion = bumpAppCacheVersion();
      return interaction.editReply({
        embeds: [{
          color: 0x9b59b6,
          title: 'Web cache updated',
          description: `Version \`${newVersion}\` is now active. Open pages will reload.`,
          timestamp: new Date().toISOString()
        }]
      });
    } catch (err) {
      console.error('Failed to bump web cache version:', err);
      return interaction.editReply({ content: 'Could not update the web cache. Try again. The error has been logged.' });
    }
  }


  if (sub === 'set-leave-channel') {
    const channel = interaction.options.getChannel('channel');

    if (!channel.isTextBased()) {
      return interaction.reply({ content: 'Please select a text channel.', flags: MessageFlags.Ephemeral });
    }

    saveGuildConfig(interaction.guildId, { leave_channel_id: channel.id });

    return interaction.reply({
      embeds: [{
        color: 0x2ecc71,
        title: 'Leave channel set',
        description: `Leave notifications will now be posted in ${channel}.`,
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

        // Profiles cover every server. Leave and its reason are shown only for members of this one.
        const { member } = await findGuildMember(interaction.guild, userId);
        if (!member) continue;
        vacationers.push({ userId, profile, displayName: member.displayName || profile.username || userId });
      }
    }

    if (vacationers.length === 0) {
      return interaction.editReply({
        embeds: [{
          color: 0x3498db,
          title: 'Leave registry',
          description: 'No members are currently on leave.',
          timestamp: new Date().toISOString()
        }]
      });
    }

    // Discord allows 25 fields and 6000 characters per message.
    const shown = vacationers.slice(0, 20);
    const fields = shown.map(({ profile, displayName }) => {
      const v = profile.vacation;

      const reason = (v.reason?.trim() || 'No reason provided').slice(0, 100);
      const privacy = v.is_private ? '🔒 Private' : '🔓 Public';
      return {
        name: `${displayName}`,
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
        title: `Leave registry — ${vacationers.length} on leave`,
        fields,
        timestamp: new Date().toISOString(),
        footer: { text: `Private reasons are visible only in this Leader panel${vacationers.length > shown.length ? `. ${vacationers.length - shown.length} more not shown.` : ''}` }
      }]
    });
  }


  if (sub === 'clear-vacation') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const targetUser = interaction.options.getUser('member');
    const profile = getProfile(targetUser.id);

    if (!profile.vacation?.on_vacation) {
      return interaction.editReply({ content: `<@${targetUser.id}> is not currently on leave.` });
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
          content: `**Leave cleared:** <@${targetUser.id}>'s leave was cleared by <@${interaction.user.id}>. They are active again.`
        }).catch(err => console.error("Failed to send admin clear notice to LOA channel:", err));
      }
    }


    await targetUser.send(
      `ℹ️ **Your vacation has been cleared** by a Leader in **${interaction.guild.name}**. You have been marked as active. If this was a mistake, please contact your Leader.`
    ).catch(() => null);

    return interaction.editReply({
      embeds: [{
        color: 0xe67e22,
        title: 'Leave cleared',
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
        content: `**In-game name required**\n\nThis member has not set an in-game name yet. Ask them to set one before recording leave.`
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
        const publicReason = isPrivate ? "Private reason" : reason.slice(0, 1000);
        await channel.send({
          content: `**Leave recorded:** <@${targetUser.id}> is on leave. Recorded by <@${interaction.user.id}>.\n• **Expected return:** ${duration.slice(0, 100)} (approx. ${endDate.toLocaleDateString()})\n• **Reason:** ${publicReason}`,
          // Only these two: a mention typed into the reason must not ping anyone.
          allowedMentions: { users: [...new Set([targetUser.id, interaction.user.id])] }
        }).catch(err => console.error("Failed to send admin file-leave notice to LOA channel:", err));
      }
    }


    await targetUser.send(
      `**Leave recorded:** A leader in **${interaction.guild.name}** recorded leave for you.\n• **Expected return:** ${duration.slice(0, 100)} (approx. ${endDate.toLocaleDateString()})\n• **Reason:** ${isPrivate ? 'Private' : reason.slice(0, 1000)}\n\n*When you return, select **Return from Leave** on your profile.*`
    ).catch(() => null);

    return interaction.editReply({
      embeds: [{
        color: 0x9b59b6,
        title: 'Leave recorded',
        description: `Leave recorded for <@${targetUser.id}>.`,
        fields: [
          { name: 'Member', value: `<@${targetUser.id}>`, inline: true },
          { name: 'In-Game Name', value: `\`${profile.game_username || 'None'}\``, inline: true },
          { name: 'Expected return', value: `${duration.slice(0, 100)} (approx. ${endDate.toLocaleDateString()})`, inline: true },
          { name: 'Privacy', value: isPrivate ? 'Private' : 'Public', inline: true },
          { name: 'Reason', value: reason.slice(0, 1024), inline: false }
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
        title: 'Sync Complete',
        description: `The \`#active-member\` and leave channels have been resynced for **${interaction.guild.name}**.`,
        timestamp: new Date().toISOString()
      }]
    });
  }


  if (sub === 'db-status') {
    if (!isBotOwner(interaction)) {
      return interaction.reply({ content: 'Only the bot owner can use this command.', flags: MessageFlags.Ephemeral });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { getGithubSyncStatus, isGithubDbConfigured } = await import('../database/githubDbSync.js');
    const status = getGithubSyncStatus();
    const isConfigured = isGithubDbConfigured();

    return interaction.editReply({
      embeds: [{
        color: isConfigured ? 0x2ecc71 : 0xf1c40f,
        title: 'Database backup status',
        description: 'Local database backed up to GitHub.',
        fields: [
          { name: 'GitHub Database', value: isConfigured ? `Active (\`${status.repo}\`)` : 'Not configured', inline: true },
          { name: 'Branch', value: `\`${status.branch}\``, inline: true },
          { name: 'Sync Interval', value: 'GITHUB_DB_SYNC_INTERVAL_MS full sync (default 24h); adaptive push: 30s priority / 60s normal, never >30 min behind', inline: true },
          { name: 'Last sync', value: status.lastSyncStatus === 'success' ? 'Success' : (status.lastSyncStatus || 'Pending'), inline: true },
          { name: 'Last Commit', value: status.lastCommitSha ? `\`${status.lastCommitSha.slice(0, 7)}\`` : 'None', inline: true },
          { name: 'Tables Synced', value: `${status.tablesCount} tables (${status.rowsCount} rows)`, inline: true }
        ],
        timestamp: new Date().toISOString()
      }]
    });
  }

  if (sub === 'db-sync') {
    if (!isBotOwner(interaction)) {
      return interaction.reply({ content: 'Only the bot owner can use this command.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { syncGithubDatabaseBidirectional, isGithubDbConfigured } = await import('../database/githubDbSync.js');
    if (!isGithubDbConfigured()) {
      return interaction.editReply({
        content: 'Database sync is not configured on this bot.'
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
            title: 'Database sync complete',
            description: 'Downloaded the latest backup and uploaded local changes.',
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
        console.error('Manual db sync failed:', res?.error || res?.reason);
        return interaction.editReply({
          content: '**Sync failed.** Try again. The error has been logged.'
        });
      }
    } catch (err) {
      console.error("Manual db sync failed:", err.message);
      return interaction.editReply({
        content: '**Sync failed.** Try again. The error has been logged.'
      });
    }
  }


  if (sub === 'db-pull') {
    if (!isBotOwner(interaction)) {
      return interaction.reply({ content: 'Only the bot owner can use this command.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { restoreFromGithubStructured, isGithubDbConfigured } = await import('../database/githubDbSync.js');
    if (!isGithubDbConfigured()) {
      return interaction.editReply({
        content: 'Database restore is not configured on this bot.'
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
            title: partial ? 'Database restore incomplete' : 'Database restore complete',
            description: partial
              ? `Restored ${res.tablesRestored || 0} tables, but **${(res.failedTables || []).length} failed**. Those tables are stale — re-run this command.`
              : 'Latest backup restored.',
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
        console.error('Manual db pull failed:', res?.error || res?.reason);
        return interaction.editReply({
          content: '**Restore failed.** Try again. The error has been logged.'
        });
      }
    } catch (err) {
      console.error("Manual db pull failed:", err.message);
      return interaction.editReply({
        content: '**Restore failed.** Try again. The error has been logged.'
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
      content: '**All members are registered.** No unregistered members in the server.',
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
      .setPlaceholder('Members to invite (deselect to skip)')
      .setMinValues(1)
      .setMaxValues(pageMembers.length)
      .addOptions(selectMenuOptions)
  );


  const navRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_addprofile_prev_${adminId}`)
      .setLabel('Previous page')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page === 0),
    new ButtonBuilder()
      .setCustomId(`btn_addprofile_page_indicator_${adminId}`)
      .setLabel(`Page ${page + 1} of ${totalPages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`btn_addprofile_next_${adminId}`)
      .setLabel('Next page')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page >= totalPages - 1)
  );


  const sendRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_send_addprofile_${adminId}`)
      .setLabel('Send to selected members')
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
    : 'No members selected on this page.';

  const noteText = unregistered.length > PAGE_SIZE ? `\n*(Showing members ${startIdx + 1} - ${Math.min(startIdx + PAGE_SIZE, unregistered.length)} of ${unregistered.length} unregistered)*` : '';

  return {
    content: `**Members without a profile (page ${page + 1} of ${totalPages})**\n\nDeselect anyone you do not want to message, then select **Send to selected members**.\n\n${listText}${noteText}\n\n**Registration DMs will be sent to:**\n${tagsText}`,
    components: [selectRow, navRow, sendRow]
  };
}






export function renderAddProfileManualMessage(adminId) {
  const userSelectRow = new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder()
      .setCustomId(`select_addprofilemanual_${adminId}`)
      .setPlaceholder('Search and select member(s) to send the registration DM')
      .setMinValues(1)
      .setMaxValues(25)
  );

  const sendRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_send_addprofilemanual_${adminId}`)
      .setLabel('Send registration DM to selected members')
      .setStyle(ButtonStyle.Success)
      .setDisabled(true)
  );

  return {
    content: [
      '📨 **Manual Registration DM — Member Picker**',
      '',
      'Search for and select the member(s) you want to send the **Profile registration DM** to.',
      'You can pick up to **25 members** at once. Already-registered members can also be re-sent the DM.',
      '',
      '1️⃣  Use the **search field** below to find members by name or Discord tag.',
      '2️⃣  Click **Send Registration DM to Selected** once you’re happy with your picks.',
    ].join('\n'),
    components: [userSelectRow, sendRow]
  };
}
