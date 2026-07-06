import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder  } = _discordPkg;
import { getPlayer, getPlayerSkills, updatePlayer, createItem, getPlayerItems } from '../database/db.js';
import { performExploration } from '../exploration/exploration.js';
import { generateLoot, buildLootEmbed, getLootButtons } from '../inventory/loot.js';
import { generateEnemy, runCombat, calculatePlayerStats } from '../combat/combat.js';
import { getLevelCap } from './adventure.js';
import { isActionLocked, acquireActionLock, releaseActionLock } from '../gameStateLock.js';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const data = new SlashCommandBuilder()
  .setName('explore')
  .setDescription('Explore regions using stamina to discover treasures, puzzle rooms, or encounters.')
  .addStringOption(option =>
    option.setName('region')
      .setDescription('Select the region to explore')
      .setRequired(true)
      .addChoices(
        { name: 'Qinghe Forest (Level 1+; Stamina: 10)', value: 'Qinghe' },
        { name: 'Kaifeng Outskirts (Level 25+; Stamina: 15)', value: 'Kaifeng' }
      )
  );

export async function execute(interaction) {
  // If run as a slash command, fallback to calling the inline router directly
  const userId = interaction.user.id;
  const regionName = interaction.options.getString('region') || 'Qinghe';
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({ content: '❌ Start your journey first using `/start`.', ephemeral: true });
  }

  if (regionName === 'Kaifeng' && player.level < 25) {
    return interaction.reply({ content: '❌ Level 25+ required for Kaifeng Outskirts.', ephemeral: true });
  }

  if (isActionLocked(userId)) {
    return interaction.reply({ content: '❌ **Action Locked**: You are busy with another action.', ephemeral: true });
  }

  await interaction.deferReply();
  await executeExploreInline(interaction, userId, regionName, true);
}

// Inline state-machine explore router
export async function executeExploreInline(interaction, userId, regionName, isSlash = false) {
  if (isActionLocked(userId)) {
    const payload = { content: '❌ **Action Locked**: You are busy with another action.', embeds: [], components: [], files: [], attachments: [] };
    if (isSlash) await interaction.editReply(payload);
    else await interaction.editReply(payload).catch(() => null);
    return;
  }

  if (!acquireActionLock(userId)) {
    const payload = { content: '❌ **Action Locked**: You are busy with another action.', embeds: [], components: [], files: [], attachments: [] };
    if (isSlash) await interaction.editReply(payload);
    else await interaction.editReply(payload).catch(() => null);
    return;
  }

  try {
    const result = performExploration(userId, regionName);
    const player = getPlayer(userId);

    if (!result.success) {
      const payload = { content: result.message, embeds: [], components: [], files: [], attachments: [] };
      if (isSlash) await interaction.editReply(payload);
      else await interaction.editReply(payload).catch(() => null);
      return;
    }

    const embed = {
      color: 0x3498db,
      title: `🗺️ Exploration: ${regionName === 'Qinghe' ? 'Qinghe Forest' : 'Kaifeng Outskirts'}`,
      description: result.description,
      fields: [
        { name: '⚡ Stamina Expended', value: `-${result.cost} Stamina`, inline: true }
      ],
      timestamp: new Date().toISOString()
    };

    const embeds = [embed];
    const components = [];

    if (result.type === 'fortune') {
      embed.color = 0x2ecc71;
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`game_state_explore_${regionName}`).setLabel('🧭 Venture Again').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
      );
      components.push(row);
    } else if (result.type === 'puzzle') {
      const skills = getPlayerSkills(userId);
      const hasSkill = skills.some(s => s.skill_name.toLowerCase() === result.puzzle.skillNeeded.toLowerCase());

      if (hasSkill) {
        embed.color = 0x9b59b6;
        embed.description += `\n\n🧩 **Puzzle Discovered**: You have the required skill **${result.puzzle.skillNeeded}**! Click below to resolve the puzzle.`;
        
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`game_explore_solve_${regionName}_${result.puzzle.skillNeeded}`).setLabel('🌟 Solve Puzzle').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏃 Avoid Puzzle').setStyle(ButtonStyle.Secondary)
        );
        components.push(row);
      } else {
        embed.color = 0xe67e22;
        embed.description += `\n\n⚠️ **Blocked Puzzle**: Solving this puzzle requires the Mystic Skill: **${result.puzzle.skillNeeded}** (which you do not have equipped).`;
        
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`game_state_explore_${regionName}`).setLabel('🧭 Venture Again').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
        );
        components.push(row);
      }
    } else if (result.type === 'combat') {
      try {
        const { renderCombatPrep } = await import('../combat/combat.js');
        await renderCombatPrep(interaction, userId, 'exp', regionName);
      } catch (err) {
        throw err;
      }
      return;
    }

    const payload = { embeds, components, files: [], attachments: [] };
    if (isSlash) await interaction.editReply(payload);
    else await interaction.editReply(payload).catch(() => null);
  } finally {
    releaseActionLock(userId);
  }
}

// Puzzle Resolver Button click
export async function executePuzzleInline(interaction, userId, regionName, skillName) {
  try {
    const player = getPlayer(userId);
    if (!player) return;

    const rewardGold = Math.floor(100 + Math.random() * 150);
    const lootDropped = generateLoot(player.level);
    createItem(userId, lootDropped);

    updatePlayer(userId, { gold: player.gold + rewardGold });

    const skillsThumbPath = path.join(__dirname, '../generated_art/skills_thumbnail.png');
    const skillsAttachment = new AttachmentBuilder(skillsThumbPath, { name: 'skills_thumbnail.png' });
    const files = [skillsAttachment];

    const embeds = [{
      color: 0x2ecc71,
      title: `🧩 Puzzle Solved!`,
      thumbnail: { url: 'attachment://skills_thumbnail.png' },
      description: `You successfully used the Mystic Skill **${skillName}** to solve the puzzle in **${regionName}**!`,
      fields: [
        { name: '💰 Gold Gained', value: `+${rewardGold} Coins`, inline: true }
      ],
      timestamp: new Date().toISOString()
    }];

    const components = [];
    const actionRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`game_state_explore_${regionName}`).setLabel('🧭 Venture Again').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
    );
    components.push(actionRow);

    if (lootDropped) {
      const lootThumbPath = path.join(__dirname, '../generated_art/loot_thumbnail.png');
      const lootAttachment = new AttachmentBuilder(lootThumbPath, { name: 'loot_thumbnail.png' });
      files.push(lootAttachment);

      embeds.push(buildLootEmbed(lootDropped));
      components.push(...getLootButtons(lootDropped));
    }

    await interaction.editReply({ embeds, components, files, attachments: [] }).catch(() => null);
  } finally {
    releaseActionLock(userId);
  }
}

// State explore button Router callback
export async function handleExploreButton(interaction) {
  const parts = interaction.customId.split('_');
  const action = parts[2];
  const userId = interaction.user.id;

  if (action === 'solve') {
    const region = parts[3];
    const skill = parts[4];
    await executePuzzleInline(interaction, userId, region, skill);
  }
}

