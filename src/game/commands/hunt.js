import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getPlayer, getPlayerItems, updatePlayer, createItem, getCooldown, setCooldown } from '../database/db.js';
import { calculatePlayerStats, generateEnemy, runCombat } from '../combat/combat.js';
import { generateLoot, buildLootEmbed, getLootButtons } from '../inventory/loot.js';
import { getLevelCap } from './adventure.js';

export const data = new SlashCommandBuilder()
  .setName('hunt')
  .setDescription('Hunt a challenging Elite Adversary for premium loot drops.');

export async function execute(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  // Level Restriction: Hunt requires Level 10+
  if (player.level < 10) {
    return interaction.reply({
      content: '❌ **Underlevelled**: You must be at least **Level 10** to hunt elite adversaries.',
      ephemeral: true
    });
  }

  // Check Cooldown
  const now = Math.floor(Date.now() / 1000);
  const cdEnds = getCooldown(userId, 'hunt');
  if (cdEnds > now) {
    const diff = cdEnds - now;
    return interaction.reply({
      content: `⏳ **Hunt Cooldown**: You must wait **${diff} seconds** before hunting another elite.`,
      ephemeral: true
    });
  }

  // Set Cooldown
  setCooldown(userId, 'hunt', 60); // 60 seconds CD

  await interaction.deferReply();

  const items = getPlayerItems(userId);
  const stats = calculatePlayerStats(player, items);

  // Generate Elite adversary: Player Level + [1 to 5]
  const enemyLevel = player.level + Math.floor(Math.random() * 5) + 1;
  const { renderCombatPrep } = await import('../combat/combat.js');
  await renderCombatPrep(interaction, userId, 'hnt', enemyLevel.toString());
}
