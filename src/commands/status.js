import _discordPkg from 'discord.js';
const { SlashCommandBuilder, EmbedBuilder  } = _discordPkg;
import { getAPIKeysPool, TEXT_MODEL_CHAIN } from '../utils/groqChat.js';
import { getRequestsServedCount, getContributorLeaderboard, getGardenRank, getModelSkills } from '../database/memoryDb.js';

export const data = new SlashCommandBuilder()
  .setName('status')
  .setDescription('View the community AI network capacity, health, and top supporters');

export async function execute(interaction) {
  const pool = getAPIKeysPool();
  const totalKeys = pool.length;

  // Determine system health based on pool size
  let healthText = '🔴 Limited Capacity (Heavy Load)';
  let healthColor = 0xE74C3C; // Red
  let detailsText = 'Using short context sizes and optimized tokens. Add more keys to unlock balanced mode!';

  if (totalKeys === 2) {
    healthText = '🟡 Balanced Capacity (Busy)';
    healthColor = 0xF1C40F; // Yellow
    detailsText = 'Using normal context sizes and balanced history matching.';
  } else if (totalKeys >= 3) {
    healthText = '🟢 Excellent Capacity (Healthy)';
    healthColor = 0x2ECC71; // Green
    detailsText = 'Maximum context size and deep reasoning unlocked for all users!';
  }

  // Count unique contributors (excluding DEFAULT system key)
  const contributors = new Set(pool.filter(k => k.id !== 'DEFAULT').map(k => k.owner));
  const totalContributorsCount = contributors.size;

  const totalRequestsServed = getRequestsServedCount();
  const leaderboard = getContributorLeaderboard(5);

  // Clean names helper for active models
  function getCleanModelName(modelId) {
    if (modelId.includes('llama-3.1-8b')) return 'Llama 3.1 8B';
    if (modelId.includes('llama-3.3-70b')) return 'Llama 3.3 70B';
    if (modelId.includes('qwen3-32b')) return 'Qwen 3 32B';
    if (modelId.includes('allam-2-7b')) return 'Allam 2 7B';
    if (modelId.includes('gpt-oss-120b')) return 'GPT-OSS 120B';
    if (modelId.includes('gpt-oss-20b')) return 'GPT-OSS 20B';
    return modelId.split('/').pop();
  }

  // Display top 4 models' skills
  const displayModels = TEXT_MODEL_CHAIN.slice(0, 4);
  const skillsText = displayModels.map(model => {
    const skills = getModelSkills(model);
    const name = getCleanModelName(model);
    return `• **${name}** — Coding: \`${skills.coding}%\` | Roleplay: \`${skills.roleplay}%\` | Math: \`${skills.math}%\` | Casual: \`${skills.general}%\``;
  }).join('\n');

  const embed = new EmbedBuilder()
    .setTitle('🌎 Community AI Network Status')
    .setColor(healthColor)
    .addFields(
      { name: 'System Health', value: healthText, inline: false },
      { name: 'Active Keys in Pool', value: `🔑 **${totalKeys}** key(s) rotating`, inline: true },
      { name: 'Community Supporters', value: `❤️ **${totalContributorsCount}** member(s)`, inline: true },
      { name: 'Requests Served Today', value: `⚡ **${totalRequestsServed}** AI requests`, inline: true },
      { name: '🤖 AI Model Skill Stats', value: skillsText || '*No active models*', inline: false }
    )
    .setDescription(`*${detailsText}*`)
    .setTimestamp();

  if (leaderboard.length > 0) {
    const leaderboardText = leaderboard
      .map((user, idx) => {
        const rank = getGardenRank(user.total_tokens, user.total_helped);
        return `**${idx + 1}.** ${user.owner_username || 'Anonymous'} — ${rank} (Helped ${user.total_helped} request(s), Contributed ${user.total_tokens || 0} tokens)`;
      })
      .join('\n');
    embed.addFields({ name: '❤️ Top Key Contributors', value: leaderboardText, inline: false });
  } else {
    embed.addFields({ name: '❤️ Top Key Contributors', value: 'No contributions recorded yet. Be the first using `/key`!', inline: false });
  }

  return interaction.reply({ embeds: [embed] });
}
