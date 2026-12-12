import _discordPkg from 'discord.js';
const { SlashCommandBuilder, EmbedBuilder  } = _discordPkg;
import { getAPIKeysPool, TEXT_MODEL_CHAIN } from '../utils/groqChat.js';
import { getRequestsServedCount, getContributorLeaderboard, getGardenRank, getModelSkills } from '../database/memoryDb.js';

export const data = new SlashCommandBuilder()
  .setName('status')
  .setDescription('View AI network capacity and status');

export async function execute(interaction) {
  const pool = getAPIKeysPool();
  const totalKeys = pool.length;


  let healthText = '🔴 Limited Capacity (Heavy Load)';
  let healthColor = 0xE74C3C;
  let detailsText = 'Using short context sizes and optimized tokens. Add more keys to unlock balanced mode!';

  if (totalKeys === 2) {
    healthText = '🟡 Balanced Capacity (Busy)';
    healthColor = 0xF1C40F;
    detailsText = 'Using normal context sizes and balanced history matching.';
  } else if (totalKeys >= 3) {
    healthText = '🟢 Excellent Capacity (Healthy)';
    healthColor = 0x2ECC71;
    detailsText = 'Maximum context size and deep reasoning unlocked for all users!';
  }


  const contributors = new Set(pool.filter(k => k.id !== 'DEFAULT').map(k => k.owner));
  const totalContributorsCount = contributors.size;

  const totalRequestsServed = getRequestsServedCount();
  const leaderboard = getContributorLeaderboard(5);


  function getCleanModelName(modelId) {
    if (modelId.includes('llama-3.1-8b')) return 'Llama 3.1 8B';
    if (modelId.includes('llama-3.3-70b')) return 'Llama 3.3 70B';
    if (modelId.includes('qwen3-32b')) return 'Qwen 3 32B';
    if (modelId.includes('allam-2-7b')) return 'Allam 2 7B';
    if (modelId.includes('gpt-oss-120b')) return 'GPT-OSS 120B';
    if (modelId.includes('gpt-oss-20b')) return 'GPT-OSS 20B';
    return modelId.split('/').pop();
  }


  const displayModels = TEXT_MODEL_CHAIN.slice(0, 4);
  const skillsText = displayModels.map(model => {
    const skills = getModelSkills(model);
    const name = getCleanModelName(model);
    return `• **${name}** — Coding: \`${skills.coding}%\` | Roleplay: \`${skills.roleplay}%\` | Math: \`${skills.math}%\` | Casual: \`${skills.general}%\``;
  }).join('\n');

  const embed = new EmbedBuilder()
    .setTitle('AI network status')
    .setColor(healthColor)
    .addFields(
      { name: 'System Health', value: healthText, inline: false },
      { name: 'Active keys', value: `${totalKeys} in rotation`, inline: true },
      { name: 'Contributors', value: `${totalContributorsCount}`, inline: true },
      { name: 'Requests today', value: `${totalRequestsServed}`, inline: true },
      { name: 'AI models', value: skillsText || 'No active models', inline: false }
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
    embed.addFields({ name: 'Top contributors', value: leaderboardText, inline: false });
  } else {
    embed.addFields({ name: 'Top contributors', value: 'No contributions yet. Use `/key` to add an API key.', inline: false });
  }

  return interaction.reply({ embeds: [embed] });
}
