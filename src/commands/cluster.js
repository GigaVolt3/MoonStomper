import _discordPkg from 'discord.js';
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = _discordPkg;
import { renderClusterTelemetryPayload } from '../utils/clusterStatusTelemetry.js';
import { getBotOwnerId } from '../utils/constants.js';

export const data = new SlashCommandBuilder()
  .setName('cluster')
  .setDescription('Cluster status')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction) {
  const OWNER_ID = getBotOwnerId();
  if (interaction.user.id !== OWNER_ID) {
    return interaction.reply({
      content: 'Only the bot owner can use this command.',
      flags: MessageFlags.Ephemeral
    });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const payload = await renderClusterTelemetryPayload();
    return interaction.editReply(payload);
  } catch (err) {
    return interaction.editReply({
      content: 'Could not load cluster status. Try again. The error has been logged.'
    });
  }
}
