import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits , MessageFlags } = _discordPkg;
import { isBotOwner } from '../utils/constants.js';
import { getGuildApproval, saveGuildApproval } from '../database/db.js';
import { getBotOwnerId } from '../utils/constants.js';

export const data = new SlashCommandBuilder()
  .setName('register')
  .setDescription('Request access for this server to use MoonStomper bot')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }


  const isOwner = interaction.user.id === interaction.guild.ownerId;
  const isAdmin = interaction.member && interaction.member.permissions && interaction.member.permissions.has(PermissionFlagsBits.Administrator);

  if (!isOwner && !isAdmin && !isBotOwner(interaction.user.id)) {
    return interaction.reply({
      content: 'Only the server owner or an administrator can request approval for this server.',
      flags: MessageFlags.Ephemeral
    });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guildId = interaction.guildId;
  const guildName = interaction.guild.name;
  const approval = getGuildApproval(guildId);

  if (approval.status === 'approved') {
    return interaction.editReply({ content: 'This server is already approved.' });
  }

  if (approval.status === 'blocked') {
    return interaction.editReply({ content: 'This server has not been approved. Contact the bot owner.' });
  }


  saveGuildApproval(guildId, guildName, 'pending', null, approval.modules || { nameplate: true, ai: true });


  const OWNER_ID = getBotOwnerId();
  try {
    const ownerUser = await interaction.client.users.fetch(OWNER_ID).catch(() => null);
    if (!ownerUser) {
      return interaction.editReply({ content: 'Could not contact the bot owner. Try again later.' });
    }


    const guildOwner = await interaction.guild.fetchOwner().catch(() => null);
    const ownerTag = guildOwner ? `@${guildOwner.user.username}` : 'Unknown';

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
      `**Server approval request**\n\n` +
      `**Server:** ${guildName}\n` +
      `**Members:** ${interaction.guild.memberCount}\n` +
      `**Owner:** ${ownerTag}\n` +
      `**Channel:** <#${interaction.channelId}>`;

    await ownerUser.send({
      content: requestMessage,
      components: [row]
    });

    return interaction.editReply({
      content: 'Approval requested. The bot owner has been notified and will reply in this channel after review.'
    });

  } catch (err) {
    console.error("Failed to send registration request to owner:", err);
    return interaction.editReply({
      content: 'The approval request could not be sent. The bot owner may have direct messages turned off. Try again later.'
    });
  }
}
