import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getStatsData } from '../database/db.js';
import { WEAPON_PATHS } from '../utils/innerWays.js';

export const data = new SlashCommandBuilder()
  .setName('stats')
  .setDescription('View guild-wide build statistics — sect distribution, top weapons & martial arts paths');

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: '❌ This command can only be used inside a server.', ephemeral: true });
  }

  await interaction.deferReply(); // public reply — visible to everyone

  const rows = getStatsData();
  const totalWanderers = rows.length;

  if (totalWanderers === 0) {
    return interaction.editReply({ content: '❌ No registered Wanderer profiles found in the database.' });
  }

  // ── Breakdown maps ─────────────────────────────────────────────────────────
  const sectCounts   = {};
  const weaponCounts = {};
  const pathCounts   = {};

  rows.forEach(p => {
    // Sect
    const sect = p.sect || 'None';
    sectCounts[sect] = (sectCounts[sect] || 0) + 1;

    // Weapons
    const primary = p.primary_weapon || 'None';
    const secondary = p.secondary_weapon || 'None';

    if (primary !== 'None') {
      weaponCounts[primary] = (weaponCounts[primary] || 0) + 1;
    }
    if (secondary !== 'None') {
      weaponCounts[secondary] = (weaponCounts[secondary] || 0) + 1;
    }

    // Martial Arts Paths — derived from the user's equipped weapons via WEAPON_PATHS.
    // Use a Set so each path is counted ONCE per user, even if both weapons share the
    // same path (e.g. Nameless Sword + Nameless Spear → Bellstrike Splendor counts as 1).
    // If the user equips weapons from two different paths, they count in both.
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
      title: '📊 Guild Build & Roster Statistics',
      description: `Statistics compiled from all **${totalWanderers}** registered Wanderer nameplates in **${interaction.guild.name}**.`,
      fields: [
        { name: '🏰 Sect Distribution',       value: sectText,   inline: false },
        { name: '⚔️ Top 7 Weapons',            value: weaponText, inline: true  },
        { name: '☯️ Top 7 Martial Arts Path',  value: pathText,   inline: true  }
      ],
      timestamp: new Date().toISOString(),
      footer: { text: 'MoonStomper Analytics • Where Winds Meet' }
    }]
  });
}
