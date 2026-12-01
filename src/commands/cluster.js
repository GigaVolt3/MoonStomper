import _discordPkg from 'discord.js';
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = _discordPkg;
import { renderClusterTelemetryPayload } from '../utils/clusterStatusTelemetry.js';
import { getBotOwnerId } from '../utils/constants.js';

export const data = new SlashCommandBuilder()
  .setName('cluster')
  .setDescription('Live telemetry & Render API status for all cluster servers (Bot Owner Only)')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction) {
  const OWNER_ID = getBotOwnerId();
  if (interaction.user.id !== OWNER_ID) {
    return interaction.reply({
      content: '❌ Only the bot owner can view live cluster telemetry.',
      flags: MessageFlags.Ephemeral
    });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const payload = await renderClusterTelemetryPayload();
    return interaction.editReply(payload);
  } catch (err) {
    return interaction.editReply({
      content: `❌ Error gathering cluster telemetry: ${err.message}`
    });
  }
}
