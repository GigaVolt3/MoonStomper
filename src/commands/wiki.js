import _discordPkg from 'discord.js';
const { SlashCommandBuilder, EmbedBuilder , MessageFlags } = _discordPkg;
import { dashboardUrl } from '../utils/dashboardLinks.js';

export const data = new SlashCommandBuilder()
  .setName('wiki')
  .setDescription('Open the game wiki in your browser');

export async function execute(interaction) {
  const wikiUrl = dashboardUrl('wiki');
  const embed = new EmbedBuilder()
    .setColor(0x3498db)
    .setTitle('MoonStomper Wiki')
    .setDescription('Click the link below to open the wiki in your browser:')
    .addFields({ name: 'Wiki URL', value: wikiUrl });

  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}
