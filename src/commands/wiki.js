import _discordPkg from 'discord.js';
const { SlashCommandBuilder, EmbedBuilder  } = _discordPkg;

const WIKI_URL = (process.env.DASHBOARD_URL || 'https://moonstomper.wisp.uno') + '/#wiki';

export const data = new SlashCommandBuilder()
  .setName('wiki')
  .setDescription('Open the game wiki in your browser');

export async function execute(interaction) {
  const embed = new EmbedBuilder()
    .setColor(0x3498db)
    .setTitle('MoonStomper Wiki')
    .setDescription('Click the link below to open the wiki in your browser:')
    .addFields({ name: 'Wiki URL', value: WIKI_URL });

  await interaction.reply({ embeds: [embed], ephemeral: true });
}
