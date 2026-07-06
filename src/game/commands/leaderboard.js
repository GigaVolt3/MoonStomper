import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getLeaderboard } from '../database/db.js';

export const data = new SlashCommandBuilder()
  .setName('leaderboard')
  .setDescription('View global rankings of players in the server.')
  .addStringOption(option =>
    option.setName('category')
      .setDescription('The category of leaderboard to view')
      .setRequired(true)
      .addChoices(
        { name: 'Highest Level (Cultivation)', value: 'level' },
        { name: 'Richest Players (Wealth)', value: 'wealth' },
        { name: 'Elite Boss Slayers (Slayer)', value: 'slayer' }
      )
  );

// Cache variables
let cachedRanks = {
  level: null,
  wealth: null,
  slayer: null
};
let cacheTimes = {
  level: 0,
  wealth: 0,
  slayer: 0
};

const CACHE_LIFETIME = 30 * 1000; // 30 seconds

function getCachedLeaderboard(category) {
  const now = Date.now();
  if (!cachedRanks[category] || (now - cacheTimes[category]) > CACHE_LIFETIME) {
    cachedRanks[category] = getLeaderboard(category);
    cacheTimes[category] = now;
  }
  return cachedRanks[category];
}

export async function execute(interaction) {
  const category = interaction.options.getString('category');
  const ranks = getCachedLeaderboard(category);

  if (ranks.length === 0) {
    return interaction.reply({ content: '📭 **Leaderboard Empty**: No players have registered in this category yet.', ephemeral: true });
  }

  let title = '';
  let lines = [];

  if (category === 'level') {
    title = '🥋 Global Cultivation Leaderboard';
    lines = ranks.map((r, idx) => `${idx + 1}. **${r.username}** — Lv. ${r.level} (${r.realm}) [${r.sect}]`);
  } else if (category === 'wealth') {
    title = '🪙 Global Wealth Leaderboard';
    lines = ranks.map((r, idx) => `${idx + 1}. **${r.username}** — 🪙 **${r.gold} Coins** [${r.sect}]`);
  } else if (category === 'slayer') {
    title = '👹 Global Elite Slayer Leaderboard';
    lines = ranks.map((r, idx) => `${idx + 1}. **${r.username}** — ⚔️ **${r.boss_kills} Bosses Slain** [${r.sect}]`);
  }

  return interaction.reply({
    embeds: [{
      color: 0xf1c40f,
      title,
      description: lines.join('\n'),
      timestamp: new Date().toISOString()
    }]
  });
}
