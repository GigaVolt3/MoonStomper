import _discordPkg from 'discord.js';
const { SlashCommandBuilder, MessageFlags } = _discordPkg;
import { dashboardUrl } from '../utils/dashboardLinks.js';

export const data = new SlashCommandBuilder()
  .setName('reward')
  .setDescription('Get the Guild Rewards website link');

export async function execute(interaction) {
  const url = dashboardUrl('guild-rewards', interaction.guildId ? { guild: interaction.guildId } : {});
  const isAbsolute = /^https?:\/\//.test(url);
  return interaction.reply({
    content: isAbsolute ? url : 'Open the dashboard Guild Rewards page.',
    flags: MessageFlags.Ephemeral,
  });
}
