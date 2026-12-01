import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder, PermissionFlagsBits , MessageFlags } = _discordPkg;
import { getAllGuildApprovals, getGuildApprovalStats, getGuildApproval } from '../database/db.js';
import { getBotOwnerId } from '../utils/constants.js';

export const data = new SlashCommandBuilder()
  .setName('server')
  .setDescription('Manage server approval whitelist (Bot Owner Only)')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction) {
  const OWNER_ID = getBotOwnerId();
  if (interaction.user.id !== OWNER_ID) {
    return interaction.reply({ content: '❌ Only the bot owner can use this command.', flags: MessageFlags.Ephemeral });
  }

  const payload = await renderMainPanel(interaction.client);
  return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

export async function renderMainPanel(client) {
  const stats = getGuildApprovalStats();
  const allApprovals = getAllGuildApprovals();


  allApprovals.sort((a, b) => {
    const order = { pending: 1, approved: 2, blocked: 3, unknown: 4 };
    return (order[a.status] || 4) - (order[b.status] || 4);
  });

  const embed = new EmbedBuilder()
    .setTitle('🌐 Bot Network Status')
    .setColor(0x5865F2)
    .addFields(
      { name: 'Total Registered Servers', value: `${stats.total}`, inline: true },
      { name: '🟢 Approved', value: `${stats.approved}`, inline: true },
      { name: '🟡 Pending', value: `${stats.pending}`, inline: true },
      { name: '🔴 Blocked', value: `${stats.blocked}`, inline: true }
    );

  const pendingList = allApprovals
    .filter(s => s.status === 'pending')
    .map((s, i) => `${i + 1}. **${s.guild_name}** (ID: \`${s.guild_id}\`)`);

  if (pendingList.length > 0) {
    embed.addFields({ name: '🟡 Pending Requests', value: pendingList.join('\n') });
  } else {
    embed.addFields({ name: '🟡 Pending Requests', value: '*None*' });
  }

  const rows = [];

  if (allApprovals.length > 0) {
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_owner_manage_server')
      .setPlaceholder('⚙️ Select a server to manage...')
      .setMaxValues(1)
      .setMinValues(1);


    const options = allApprovals.slice(0, 25).map(s => {
      let emoji = '🟡';
      if (s.status === 'approved') emoji = '🟢';
      else if (s.status === 'blocked') emoji = '🔴';

      const guild = client.guilds.cache.get(s.guild_id);
      const members = guild ? ` | Members: ${guild.memberCount}` : '';

      return {
        label: s.guild_name.slice(0, 50),
        description: `Status: ${s.status.toUpperCase()} | ID: ${s.guild_id}${members}`,
        value: `manage_${s.guild_id}`,
        emoji: emoji
      };
    });

    select.addOptions(options);
    rows.push(new ActionRowBuilder().addComponents(select));
  }

  const clusterBtn = new ButtonBuilder()
    .setCustomId('btn_view_cluster_status')
    .setLabel('🖥️ Live Cluster & Render Telemetry')
    .setStyle(ButtonStyle.Primary);

  rows.push(new ActionRowBuilder().addComponents(clusterBtn));

  return {
    embeds: [embed],
    components: rows
  };
}

export async function renderManagePanel(client, guildId) {
  const approval = getGuildApproval(guildId);
  const guild = client.guilds.cache.get(guildId);

  const name = guild ? guild.name : approval.guild_name;
  const memberCount = guild ? guild.memberCount : 'Unknown';
  let ownerTag = 'Unknown';

  if (guild) {
    const owner = await guild.fetchOwner().catch(() => null);
    if (owner) ownerTag = `@${owner.user.username}`;
  }

  const embed = new EmbedBuilder()
    .setTitle(`🛠️ Manage Server: ${name}`)
    .setDescription(`**Server ID:** \`${guildId}\``)
    .setColor(0x5865F2)
    .addFields(
      { name: 'Status', value: getStatusLabel(approval.status), inline: true },
      { name: 'Members', value: `${memberCount}`, inline: true },
      { name: 'Owner', value: ownerTag, inline: true },
      {
        name: 'Modules Config',
        value: `📋 **Nameplate Module:** ${approval?.modules?.nameplate ? '✅ Enabled' : '❌ Disabled'}\n` +
               `💬 **AI Chatbot:** ${approval?.modules?.ai ? '✅ Enabled' : '❌ Disabled'}`
      }
    );

  const row1 = new ActionRowBuilder();
  const row2 = new ActionRowBuilder();


  if (approval.status === 'approved') {
    row1.addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_manage_status_${guildId}_pending`)
        .setLabel('Revoke (Set Pending)')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`btn_manage_status_${guildId}_blocked`)
        .setLabel('Block Server')
        .setStyle(ButtonStyle.Danger)
    );
  } else if (approval.status === 'blocked') {
    row1.addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_manage_status_${guildId}_approved`)
        .setLabel('Unblock & Approve')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`btn_manage_status_${guildId}_pending`)
        .setLabel('Set Pending')
        .setStyle(ButtonStyle.Secondary)
    );
  } else {

    row1.addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_manage_status_${guildId}_approved`)
        .setLabel('Approve Server')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`btn_manage_status_${guildId}_blocked`)
        .setLabel('Block Server')
        .setStyle(ButtonStyle.Danger)
    );
  }


  row2.addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_manage_toggle_${guildId}_nameplate`)
      .setLabel('Toggle Nameplate')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`btn_manage_toggle_${guildId}_ai`)
      .setLabel('Toggle AI')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('btn_manage_back')
      .setLabel('⬅️ Back')
      .setStyle(ButtonStyle.Secondary)
  );

  return {
    embeds: [embed],
    components: [row1, row2]
  };
}

function getStatusLabel(status) {
  switch (status) {
    case 'approved': return '🟢 Approved & Whitelisted';
    case 'blocked': return '🔴 Blocked';
    case 'pending': return '🟡 Pending Review';
    default: return '❓ Unknown';
  }
}
