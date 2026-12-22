import _discordPkg from 'discord.js';
const { SlashCommandBuilder , MessageFlags } = _discordPkg;
import { getStatsData, getRegisteredUserIds } from '../database/db.js';
import { fetchMembersByIds } from '../utils/guildMembers.js';
import { WEAPON_PATHS } from '../utils/innerWays.js';

export const data = new SlashCommandBuilder()
  .setName('stats')
  .setDescription('View server sect, weapon, and martial art totals');

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply();

  const members = await fetchMembersByIds(interaction.guild, getRegisteredUserIds());
  const rows = getStatsData([...members.keys()]);
  const totalMembers = rows.length;

  if (totalMembers === 0) {
    return interaction.editReply({ content: 'No profiles registered on this server yet.' });
  }


  const sectCounts   = {};
  const weaponCounts = {};
  const pathCounts   = {};

  rows.forEach(p => {

    const sect = p.sect || 'None';
    sectCounts[sect] = (sectCounts[sect] || 0) + 1;


    const primary = p.primary_weapon || 'None';
    const secondary = p.secondary_weapon || 'None';

    if (primary !== 'None') {
      weaponCounts[primary] = (weaponCounts[primary] || 0) + 1;
    }
    if (secondary !== 'None') {
      weaponCounts[secondary] = (weaponCounts[secondary] || 0) + 1;
    }





    const userPaths = new Set();
    [primary, secondary].forEach(weapon => {
      if (weapon === 'None') return;
      const path = WEAPON_PATHS[weapon];
      if (path) userPaths.add(path);
    });
    for (const path of userPaths) {
      pathCounts[path] = (pathCounts[path] || 0) + 1;
    }
  });

  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣', '6️⃣', '7️⃣'];

  const sortedSects   = Object.entries(sectCounts).sort((a, b) => b[1] - a[1]);
  const sortedWeapons = Object.entries(weaponCounts).sort((a, b) => b[1] - a[1]).slice(0, 7);
  const sortedPaths   = Object.entries(pathCounts).sort((a, b) => b[1] - a[1]).slice(0, 7);

  const sectText = sortedSects
    .map(([name, count]) => `• **${name}**: ${count} wanderer${count !== 1 ? 's' : ''}`)
    .join('\n') || '*None*';

  const weaponText = sortedWeapons
    .map(([name, count], i) => `${medals[i]} **${name}** — ${count} equipped`)
    .join('\n') || '*None*';

  const pathText = sortedPaths
    .map(([name, count], i) => `${medals[i]} **${name}** — ${count} user${count !== 1 ? 's' : ''}`)
    .join('\n') || '*None*';

  return interaction.editReply({
    embeds: [{
      color: 0x5865F2,
      title: 'Server build statistics',
      description: `Totals from **${totalMembers}** registered profiles in **${interaction.guild.name}**.`,
      fields: [
        { name: 'Sect Distribution',       value: sectText,   inline: false },
        { name: 'Top weapons',            value: weaponText, inline: true  },
        { name: 'Top martial art paths',  value: pathText,   inline: true  }
      ],
      timestamp: new Date().toISOString(),
      footer: { text: 'MoonStomper Analytics • Where Winds Meet' }
    }]
  });
}
