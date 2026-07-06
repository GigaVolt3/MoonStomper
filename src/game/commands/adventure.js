import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getPlayer, getPlayerItems, updatePlayer, createItem, getCooldown, setCooldown } from '../database/db.js';
import { calculatePlayerStats, generateEnemy, runCombat } from '../combat/combat.js';
import { generateLoot, buildLootEmbed, getLootButtons } from '../inventory/loot.js';

export const data = new SlashCommandBuilder()
  .setName('adventure')
  .setDescription('Wander the wilderness to find and battle level-scaled enemies.');

export function getLevelCap(realm) {
  if (realm === 'Beginner') return 15;
  if (realm === 'Martial Disciple') return 20;
  if (realm === 'Martial Expert') return 30;
  if (realm === 'Master') return 40;
  if (realm === 'Grandmaster') return 50;
  if (realm === 'Legend') return 60;
  return 70; // Immortal
}

export async function execute(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  // Check Cooldown
  const now = Math.floor(Date.now() / 1000);
  const cdEnds = getCooldown(userId, 'adventure');
  if (cdEnds > now) {
    const diff = cdEnds - now;
    return interaction.reply({
      content: `⏳ **Combat Cooldown**: You must wait **${diff} seconds** before seeking another battle.`,
      ephemeral: true
    });
  }

  // Set Cooldown
  setCooldown(userId, 'adventure', 6); // 6 seconds CD

  await interaction.deferReply();

  const items = getPlayerItems(userId);
  const stats = calculatePlayerStats(player, items);
  
  // Match Enemy Level: Range [Player Level - 2, Player Level + 3]
  const enemyLevel = Math.max(1, player.level + Math.floor(Math.random() * 6) - 2);
  const { renderCombatPrep } = await import('../combat/combat.js');
  await renderCombatPrep(interaction, userId, 'adv', enemyLevel.toString());
}
