import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits  } = _discordPkg;
import { getGuildApproval, saveGuildApproval } from '../database/db.js';

export const data = new SlashCommandBuilder()
  .setName('register')
  .setDescription('Request access for this server to use MoonStomper bot')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: '❌ This command can only be used inside a server.', ephemeral: true });
  }

  // Check if sender is owner or has Admin permissions
  const isOwner = interaction.user.id === interaction.guild.ownerId;
  const isAdmin = interaction.member && interaction.member.permissions && interaction.member.permissions.has(PermissionFlagsBits.Administrator);

  if (!isOwner && !isAdmin) {
    return interaction.reply({
      content: '❌ Only the Server Owner or an Administrator can use this command to register the bot.',
      ephemeral: true
    });
  }

  await interaction.deferReply({ ephemeral: true });

  const guildId = interaction.guildId;
  const guildName = interaction.guild.name;
  const approval = getGuildApproval(guildId);

  if (approval.status === 'approved') {
    return interaction.editReply({ content: '✅ This server is already approved and whitelisted!' });
  }

  if (approval.status === 'blocked') {
    return interaction.editReply({ content: '❌ This server has been blocked from accessing MoonStomper.' });
  }

  // Set/save state as pending
  saveGuildApproval(guildId, guildName, 'pending', null, approval.modules || { game: true, nameplate: true, ai: true });

  // Send request to bot owner: 533451328014385182
  const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';
  try {
    const ownerUser = await interaction.client.users.fetch(OWNER_ID).catch(() => null);
    if (!ownerUser) {
      return interaction.editReply({ content: '❌ Could not reach the bot owner. Please contact the bot support.' });
    }

    // Resolve server owner tag
    const guildOwner = await interaction.guild.fetchOwner().catch(() => null);
    const ownerTag = guildOwner ? `${guildOwner.user.username} (ID: ${guildOwner.id})` : `ID: ${interaction.guild.ownerId}`;

    const approveButton = new ButtonBuilder()
      .setCustomId(`btn_owner_approve_${guildId}_${interaction.channelId}`)
      .setLabel('Approve')
      .setStyle(ButtonStyle.Success);

    const denyButton = new ButtonBuilder()
      .setCustomId(`btn_owner_deny_${guildId}_${interaction.channelId}`)
      .setLabel('Deny')
      .setStyle(ButtonStyle.Danger);

    const row = new ActionRowBuilder().addComponents(approveButton, denyButton);

    const requestMessage = 
      `📝 **NEW BOT ACCESS REQUEST**\n\n` +
      `**Server:** ${guildName}\n` +
      `**Members:** ${interaction.guild.memberCount}\n` +
      `**Owner:** ${ownerTag}\n` +
      `**Server ID:** \`${guildId}\`\n` +
      `**Channel:** <#${interaction.channelId}>`;

    await ownerUser.send({
      content: requestMessage,
      components: [row]
    });

    return interaction.editReply({
      content: '⏳ **Registration request sent!** The bot owner has been notified. You will receive a notification in this channel once the request is reviewed.'
    });

  } catch (err) {
    console.error("Failed to send registration request to owner:", err);
    return interaction.editReply({
      content: '❌ Failed to send registration request. The bot owner may have their DMs closed.'
    });
  }
}
