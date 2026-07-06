import { getPlayer, updatePlayer, getPlayerItems, createItem, getPlayerSkills, addPlayerSkill, getPlayerStory, createPlayerStory, getStoryNode } from '../database/db.js';
import { calculatePlayerStats } from '../combat/combat.js';
import { getSectBanner } from '../assets/art.js';
import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, StringSelectMenuBuilder  } = _discordPkg;
import { MYSTIC_SKILLS, getUpgradeCost } from './skills.js';
import { acquireActionLock, releaseActionLock } from '../gameStateLock.js';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const raidSelections = new Map();

function safeAttachment(filePath, name) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return new AttachmentBuilder(filePath, { name });
  } catch {
    return null;
  }
}
const RAID_SELECTIONS_TTL = 30 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [key, val] of raidSelections) {
    if (val._ts && now - val._ts > RAID_SELECTIONS_TTL) {
      raidSelections.delete(key);
    }
  }
}, 5 * 60 * 1000).unref();

export async function renderState(userId, state = 'town') {
  const player = getPlayer(userId);
  if (!player) return null;

  const items = getPlayerItems(userId);
  const stats = calculatePlayerStats(player, items);

  const activeSectBanner = getSectBanner(player.sect);

  let embeds = [];
  let components = [];
  let files = [];

  switch (state) {
    case 'town': {
      const thumbPath = path.join(__dirname, '../generated_art/town_thumbnail.png');
      const thumbAttachment = safeAttachment(thumbPath, 'town_thumbnail.png');
      if (thumbAttachment) files.push(thumbAttachment);

      embeds.push({
        color: 0x3498db,
        title: '🏡 Kaifeng Town Square Hub',
        thumbnail: thumbAttachment ? { url: 'attachment://town_thumbnail.png' } : undefined,
        description: `Welcome back to town, **${player.username}**!\nHere, you can prepare for your journey, train your attributes, or browse shops.`,
        fields: [
          { name: '🥋 Realm & Level', value: `• Realm: **${player.realm}**\n• Level: **${player.level}**`, inline: true },
          { name: '🪙 Treasury', value: `• Coins: **${player.gold}**`, inline: true }
        ],
        timestamp: new Date().toISOString()
      });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('game_state_to_explore_select').setLabel('🧗 Explore Wilderness').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('game_state_to_shop').setLabel('🛒 Shop').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('game_state_to_develop').setLabel('🥋 Develop Character').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('game_menu_inventory').setLabel('🎒 Inventory').setStyle(ButtonStyle.Secondary)
      );
      const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('game_state_to_campaign').setLabel('📖 Solo Campaign').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('game_state_to_raid_select').setLabel('⚔️ Co-Op Raids').setStyle(ButtonStyle.Primary)
      );
      components.push(row, row2);
      break;
    }

    case 'shop': {
      const thumbPath = path.join(__dirname, '../generated_art/shop_thumbnail.png');
      const thumbAttachment = safeAttachment(thumbPath, 'shop_thumbnail.png');
      if (thumbAttachment) files.push(thumbAttachment);

      embeds.push({
        color: 0xf1c40f,
        title: '🛒 Town Merchant Shop',
        thumbnail: thumbAttachment ? { url: 'attachment://shop_thumbnail.png' } : undefined,
        description: 'Spend your coins on consumables and upgrade resources.',
        fields: [
          { name: '🪙 Your Gold', value: `${player.gold} Coins` },
          { name: '🧪 Panacea Potion (100g)', value: 'Restores health in battle.' },
          { name: '💎 Attunement Stone (250g)', value: 'Used to tune stat attributes.' }
        ],
        timestamp: new Date().toISOString()
      });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('game_state_buy_potion').setLabel('Buy Potion (100g)').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('game_state_buy_stone').setLabel('Buy Attunement Stone (250g)').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
      );
      components.push(row);
      break;
    }

    case 'training': {
      const thumbPath = path.join(__dirname, '../generated_art/town_thumbnail.png');
      const thumbAttachment = safeAttachment(thumbPath, 'town_thumbnail.png');
      if (thumbAttachment) files.push(thumbAttachment);

      embeds.push({
        color: 0x2ecc71,
        title: '🏋️ Training Hall',
        thumbnail: thumbAttachment ? { url: 'attachment://town_thumbnail.png' } : undefined,
        description: 'Invest your coins to permanently train your attributes.',
        fields: [
          { name: '🪙 Your Gold', value: `${player.gold} Coins` },
          { name: '💪 Power (Max Atk)', value: `Level: **${player.power}** (Cost: ${player.power * 100}g)`, inline: true },
          { name: '❤️ Body (Max HP)', value: `Level: **${player.body}** (Cost: ${player.body * 100}g)`, inline: true },
          { name: '🛡️ Defense (Mitigation)', value: `Level: **${player.defense}** (Cost: ${player.defense * 100}g)`, inline: true }
        ],
        timestamp: new Date().toISOString()
      });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('game_state_train_power').setLabel('Train Power').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('game_state_train_body').setLabel('Train Body').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('game_state_train_defense').setLabel('Train Defense').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
      );
      components.push(row);
      break;
    }

    case 'explore_select': {
      const imagePath = path.join(__dirname, '../generated_art/world_map.png');
      const attachment = safeAttachment(imagePath, 'world_map.png');
      if (attachment) files.push(attachment);

      embeds.push({
        color: 0xe67e22,
        title: '🗺️ Select Exploration Destination',
        description: 'Choose a region to begin your search. Each area consumes stamina.',
        image: attachment ? { url: 'attachment://world_map.png' } : undefined,
        fields: [
          { name: '🌲 Qinghe Forest (Level 1+)', value: 'Requires: 10 Stamina', inline: true },
          { name: '🏯 Kaifeng Outskirts (Level 25+)', value: 'Requires: 15 Stamina', inline: true }
        ],
        timestamp: new Date().toISOString()
      });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('game_state_explore_Qinghe').setLabel('Explore Qinghe Forest').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('game_state_explore_Kaifeng').setLabel('Explore Kaifeng Outskirts').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('game_menu_inventory').setLabel('🎒 Inventory').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
      );
      components.push(row);
      break;
    }

    case 'develop': {
      const activeStats = calculatePlayerStats(player, items);
      
      let story;
      let storyNode;
      let isStandalone = false;
      let gClient;
      try {
        const { isStandaloneTursoMode, getGameClient } = await import('../../database/turso.js');
        if (isStandaloneTursoMode()) {
          isStandalone = true;
          gClient = getGameClient();
        }
      } catch (e) {}

      if (isStandalone && gClient) {
        try {
          const storyRes = await gClient.execute({
            sql: 'SELECT * FROM player_story WHERE user_id = ?',
            args: [userId]
          });
          story = storyRes.rows[0];
          if (!story) {
            await gClient.execute({
              sql: `INSERT OR REPLACE INTO player_story (user_id, current_node_id, history_nodes, last_platform, updated_at)
                    VALUES (?, 'root', '[]', 'discord', ?)`,
              args: [userId, Date.now()]
            });
            const newStoryRes = await gClient.execute({
              sql: 'SELECT * FROM player_story WHERE user_id = ?',
              args: [userId]
            });
            story = newStoryRes.rows[0];
          }
          if (story) {
            const nodeRes = await gClient.execute({
              sql: 'SELECT * FROM story_nodes WHERE node_id = ?',
              args: [story.current_node_id]
            });
            storyNode = nodeRes.rows[0];
          }
        } catch (err) {
          console.error("Error reading story progress from Turso in state manager:", err.message);
        }
      } else {
        story = getPlayerStory(userId) || createPlayerStory(userId);
        storyNode = story ? getStoryNode(story.current_node_id) : null;
      }

      const storyProgress = storyNode 
        ? `• Node ID: **${storyNode.node_id}**\n• Depth: **${storyNode.depth}**\n• Current Scene: *${storyNode.story_text.slice(0, 60)}...*`
        : `• Journey Not Started. Run \`/story\` to begin!`;

      embeds.push({
        color: 0x9b59b6,
        title: '🥋 Character Development & Stats',
        thumbnail: { url: activeSectBanner },
        description: `Manage your attributes, skills, and career path from this panel.`,
        fields: [
          { name: '🥋 Realm & Level', value: `• Realm: **${player.realm}**\n• Level: **${player.level}**\n• XP: **${player.xp}/${player.level * 100}** (Stored: **${player.stored_xp}** XP)`, inline: false },
          { name: '📜 Active Story Quest', value: storyProgress, inline: false },
          { name: '❤️ Vitality & Qi', value: `• HP: **${activeStats.maxHp}** (Body: ${player.body})\n• Qi: **${player.qi}**\n• Stamina: **${player.stamina}/${player.max_stamina}**\n• Energy: **${player.energy}/200**`, inline: true },
          { name: '⚔️ Combat Power', value: `• Atk: **${Math.floor(activeStats.minAtk)} - ${Math.floor(activeStats.maxAtk)}** (Power: ${player.power})\n• Mitigation: **${Math.floor(activeStats.defMit)}** (Defense: ${player.defense})\n• Crit Chance: **${Math.floor(activeStats.critRate)}%** (Agility: ${player.agility})\n• Affinity Rate: **${Math.floor(activeStats.affRate)}%** (Momentum: ${player.momentum})`, inline: true },
          { name: '🪙 Treasury', value: `• Coins: **${player.gold}** Coins`, inline: false },
          { name: '🏋️ Attribute Training Costs', value: `• Power (+Atk): **${player.power * 100}g**\n• Body (+HP): **${player.body * 100}g**\n• Defense (+Mit): **${player.defense * 100}g**\n• Agility (+Crit): **${player.agility * 100}g**\n• Momentum (+Aff): **${player.momentum * 100}g**`, inline: false }
        ],
        timestamp: new Date().toISOString()
      });

      const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('game_state_train_power').setLabel('💪 Power').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('game_state_train_body').setLabel('❤️ Body').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('game_state_train_defense').setLabel('🛡️ Defense').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('game_state_train_agility').setLabel('⚡ Agility').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('game_state_train_momentum').setLabel('🌀 Momentum').setStyle(ButtonStyle.Success)
      );

      const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('game_state_to_skills').setLabel('🧬 Mystic Skills').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('game_state_to_career').setLabel('💼 Align Career').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('game_menu_inventory').setLabel('🎒 Inventory').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
      );

      components.push(row1, row2);
      break;
    }

    case 'campaign': {
      const { getStoryPayload } = await import('../story/story.js');
      return await getStoryPayload(userId);
    }

    case 'raid_select': {
      const { BOSS_ENCOUNTERS } = await import('../raid/raidEngine.js');
      
      if (!raidSelections.has(userId)) {
        raidSelections.set(userId, {
          bossId: 'dalang',
          teamSize: 5,
          multiplier: 1,
          _ts: Date.now()
        });
      }
      
      const selection = raidSelections.get(userId);
      const boss = BOSS_ENCOUNTERS[selection.bossId] || BOSS_ENCOUNTERS.dalang;
      
      const story = getPlayerStory(userId) || { chapter: 1, stage: 1 };
      let unlocked = false;
      let unlockRequirement = 'Complete Chapter 1';
      
      if (selection.bossId === 'dalang') {
        unlocked = story.chapter >= 2;
        unlockRequirement = 'Complete Chapter 1 (Qinghe Outlaws)';
      } else if (selection.bossId === 'swordsman') {
        unlocked = story.chapter >= 3;
        unlockRequirement = 'Complete Chapter 2 (Shadows of Kaifeng)';
      } else if (selection.bossId === 'general') {
        unlocked = story.chapter >= 3;
        unlockRequirement = 'Complete Chapter 2 (Shadows of Kaifeng)';
      }

      embeds.push({
        color: unlocked ? 0xc0392b : 0x7f8c8d,
        title: `⚔️ Raid Commission Bureau`,
        description: `Welcome to the Raid Commission Bureau, **${player.username}**!\nHere, you can adjust parameters to organize a co-op instance.`,
        image: { url: boss.banner },
        fields: [
          { name: '🔥 Current Selection', value: `• **Raid Target**: ${boss.name}\n• **Party Size**: **${selection.teamSize} Players**\n• **Loot Rate**: **${selection.multiplier}x Loot** (Cost: **${60 * selection.multiplier} Energy**)` },
          { name: '⚡ Ledger Status', value: `• **Your Energy**: **${player.energy}/200**\n• **Progression Status**: ${unlocked ? '🔓 **Unlocked**' : `🔒 **Locked** (Requires: *${unlockRequirement}*)`}` }
        ],
        timestamp: new Date().toISOString()
      });

      const rowBoss = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('game_state_raidselect_boss_dalang')
          .setLabel('Dalang')
          .setStyle(selection.bossId === 'dalang' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('game_state_raidselect_boss_swordsman')
          .setLabel('Wandering Swordsman')
          .setStyle(selection.bossId === 'swordsman' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('game_state_raidselect_boss_general')
          .setLabel('Corrupted General')
          .setStyle(selection.bossId === 'general' ? ButtonStyle.Primary : ButtonStyle.Secondary)
      );

      const rowSize = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('game_state_raidselect_size_5')
          .setLabel('5 Players (5P)')
          .setStyle(selection.teamSize === 5 ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('game_state_raidselect_size_10')
          .setLabel('10 Players (10P)')
          .setStyle(selection.teamSize === 10 ? ButtonStyle.Success : ButtonStyle.Secondary)
      );

      const rowMult = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('game_state_raidselect_mult_1')
          .setLabel('1x Loot (60 Energy)')
          .setStyle(selection.multiplier === 1 ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('game_state_raidselect_mult_2')
          .setLabel('2x Loot (120 Energy)')
          .setStyle(selection.multiplier === 2 ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('game_state_raidselect_mult_3')
          .setLabel('3x Loot (180 Energy)')
          .setStyle(selection.multiplier === 3 ? ButtonStyle.Primary : ButtonStyle.Secondary)
      );

      const rowControl = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('game_state_raidselect_create')
          .setLabel(unlocked ? '🚀 Open Raid Lobby' : '🔒 Boss Locked')
          .setStyle(ButtonStyle.Success)
          .setDisabled(!unlocked),
        new ButtonBuilder()
          .setCustomId('game_state_to_town')
          .setLabel('🏡 Return to Town')
          .setStyle(ButtonStyle.Danger)
      );

      components.push(rowBoss, rowSize, rowMult, rowControl);
      break;
    }

    case 'skills': {
      const thumbPath = path.join(__dirname, '../generated_art/skills_thumbnail.png');
      const thumbAttachment = safeAttachment(thumbPath, 'skills_thumbnail.png');
      if (thumbAttachment) files.push(thumbAttachment);

      const skills = getPlayerSkills(userId);
      const activeSkillsText = Object.keys(MYSTIC_SKILLS).map(key => {
        const pSkill = skills.find(s => s.skill_name === key);
        const tier = pSkill ? pSkill.tier : 0;
        const rank = pSkill ? pSkill.rank : 0;
        const cost = getUpgradeCost(rank + 1, tier || 1);
        
        return `• **${key}** (Tier ${tier}, Rank ${rank})\n  *Desc*: ${MYSTIC_SKILLS[key].description}\n  *Upgrade cost*: ${cost.gold} Coins`;
      }).join('\n\n');

      embeds.push({
        color: 0x3498db,
        title: '🧬 Mystic Skills & Development',
        thumbnail: thumbAttachment ? { url: 'attachment://skills_thumbnail.png' } : undefined,
        description: `Upgrade your Mystic Skills using coins to unlock combat perks and puzzle solutions.\n\n**Mystic Skills Roster**:\n${activeSkillsText}`,
        fields: [
          { name: '🪙 Treasury', value: `• Coins: **${player.gold}** Coins`, inline: true }
        ],
        timestamp: new Date().toISOString()
      });

      const upgradeOptions = Object.keys(MYSTIC_SKILLS).map(key => {
        const pSkill = skills.find(s => s.skill_name === key);
        const tier = pSkill ? pSkill.tier : 1;
        const rank = pSkill ? pSkill.rank : 0;
        return {
          label: `Upgrade ${key}`,
          description: `Target: Tier ${tier}, Rank ${rank + 1} (Cost: ${100 * (rank + 1) * tier}g)`,
          value: `up_${key}`
        };
      });

      const upgradeRow = new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('game_state_skills_upgrade_menu')
          .setPlaceholder('Select a skill to learn/upgrade')
          .addOptions(upgradeOptions)
      );

      const controlRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('game_state_to_develop').setLabel('🥋 Back to Develop').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
      );

      components.push(upgradeRow, controlRow);
      break;
    }

    case 'career': {
      const thumbPath = path.join(__dirname, '../generated_art/skills_thumbnail.png');
      const thumbAttachment = safeAttachment(thumbPath, 'skills_thumbnail.png');
      if (thumbAttachment) files.push(thumbAttachment);

      embeds.push({
        color: 0x1abc9c,
        title: '💼 Align Career Path',
        thumbnail: thumbAttachment ? { url: 'attachment://skills_thumbnail.png' } : undefined,
        description: `Align yourself with a career profession to support your status and unlock abilities.\n\nActive Career: **${player.career || 'None'}** (Lv. ${player.career_level})`,
        timestamp: new Date().toISOString()
      });

      const careerRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('game_state_career_Scholar')
          .setLabel('Align Scholar Career')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(player.career === 'Scholar'),
        new ButtonBuilder()
          .setCustomId('game_state_career_Healer')
          .setLabel('Align Healer Career')
          .setStyle(ButtonStyle.Success)
          .setDisabled(player.career === 'Healer'),
        new ButtonBuilder()
          .setCustomId('game_state_to_develop')
          .setLabel('🥋 Back to Develop')
          .setStyle(ButtonStyle.Secondary)
      );
      components.push(careerRow);
      break;
    }
  }

  return { embeds, components, files, attachments: [] };
}

export async function handleStateInteraction(interaction) {
  if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;
  const userId = interaction.user.id;
  const customId = interaction.customId;
  const player = getPlayer(userId);
  if (!player) return;

  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferUpdate().catch(() => null);
  }

  // Route specific actions
  if (customId === 'game_state_to_town') {
    updatePlayer(userId, { active_state: 'town' });
  } else if (customId === 'game_state_to_shop') {
    updatePlayer(userId, { active_state: 'shop' });
  } else if (customId === 'game_state_to_training') {
    updatePlayer(userId, { active_state: 'training' });
  } else if (customId === 'game_state_to_develop') {
    updatePlayer(userId, { active_state: 'develop' });
  } else if (customId === 'game_state_to_skills') {
    updatePlayer(userId, { active_state: 'skills' });
  } else if (customId === 'game_state_to_career') {
    updatePlayer(userId, { active_state: 'career' });
  } else if (customId === 'game_state_to_explore_select') {
    updatePlayer(userId, { active_state: 'explore_select' });
  } else if (customId === 'game_state_to_campaign') {
    updatePlayer(userId, { active_state: 'campaign' });
  } else if (customId === 'game_state_to_raid_select') {
    updatePlayer(userId, { active_state: 'raid_select' });
  } else if (customId.startsWith('game_state_raidselect_')) {
    const parts = customId.split('_');
    const type = parts[3]; // 'boss', 'size', 'mult', or 'create'
    const value = parts[4];

    if (!raidSelections.has(userId)) {
      raidSelections.set(userId, { bossId: 'dalang', teamSize: 5, multiplier: 1, _ts: Date.now() });
    }
    const selection = raidSelections.get(userId);

    if (type === 'boss') {
      selection.bossId = value;
    } else if (type === 'size') {
      selection.teamSize = parseInt(value, 10);
    } else if (type === 'mult') {
      selection.multiplier = parseInt(value, 10);
    } else if (type === 'create') {
      const { createRaidLobby } = await import('../raid/raidEngine.js');
      const raid = createRaidLobby(userId, interaction.user.username, selection.bossId, selection.teamSize, selection.multiplier, []);
      
      const { renderRaidMessage } = await import('../raid/raidVisuals.js');
      const lobbyPayload = renderRaidMessage(raid);
      
      updatePlayer(userId, { active_state: 'raid' });
      await interaction.editReply(lobbyPayload).catch(() => null);
      return;
    }
  } else if (customId === 'game_state_buy_potion') {
    if (!acquireActionLock(userId, 5000)) return;
    try {
      const freshPlayer = getPlayer(userId);
      const cost = 100;
      if (freshPlayer.gold >= cost) {
        createItem(userId, {
          id: 'con_' + crypto.randomUUID(),
          item_type: 'consumable',
          name: 'Panacea Potion',
          rarity: 'Uncommon',
          quantity: 1,
          description: 'Restores 100 HP.'
        });
        updatePlayer(userId, { gold: freshPlayer.gold - cost });
      }
    } finally {
      releaseActionLock(userId);
    }
  } else if (customId === 'game_state_buy_stone') {
    if (!acquireActionLock(userId, 5000)) return;
    try {
      const freshPlayer = getPlayer(userId);
      const cost = 250;
      if (freshPlayer.gold >= cost) {
        createItem(userId, {
          id: 'mat_' + crypto.randomUUID(),
          item_type: 'material',
          name: 'Attunement Stone',
          rarity: 'Rare',
          quantity: 1,
          description: 'Used to tune stat attributes.'
        });
        updatePlayer(userId, { gold: freshPlayer.gold - cost });
      }
    } finally {
      releaseActionLock(userId);
    }
  } else if (customId.startsWith('game_state_train_')) {
    if (!acquireActionLock(userId, 5000)) return;
    try {
      const freshPlayer = getPlayer(userId);
      const attr = customId.split('_')[3]; // 'power', 'body', 'defense', 'agility', or 'momentum'
      const currentValue = freshPlayer[attr] || 10;
      const cost = currentValue * 100;
      if (freshPlayer.gold >= cost) {
        updatePlayer(userId, {
          gold: freshPlayer.gold - cost,
          [attr]: currentValue + 1
        });
      }
    } finally {
      releaseActionLock(userId);
    }
  } else if (customId === 'game_state_skills_upgrade_menu' && interaction.isStringSelectMenu()) {
    if (!acquireActionLock(userId, 5000)) return;
    try {
      const freshPlayer = getPlayer(userId);
      const selectedVal = interaction.values[0];
      if (selectedVal.startsWith('up_')) {
        const skillName = selectedVal.split('_')[1];
        const skills = getPlayerSkills(userId);
        const pSkill = skills.find(s => s.skill_name === skillName);
        const tier = pSkill ? pSkill.tier : 1;
        const rank = pSkill ? pSkill.rank : 0;
        const cost = getUpgradeCost(rank + 1, tier);

        if (freshPlayer.gold >= cost.gold) {
          updatePlayer(userId, { gold: freshPlayer.gold - cost.gold });
          addPlayerSkill(userId, skillName, MYSTIC_SKILLS[skillName].category, tier, rank + 1);
        }
      }
    } finally {
      releaseActionLock(userId);
    }
  } else if (customId.startsWith('game_state_career_')) {
    const careerSelected = customId.split('_')[3];
    updatePlayer(userId, { career: careerSelected, career_level: 1 });
  } else if (customId.startsWith('game_state_explore_')) {
    const region = customId.split('_')[3]; // 'Qinghe' or 'Kaifeng'
    const exploreHandler = await import('../commands/explore.js');
    await exploreHandler.executeExploreInline(interaction, userId, region);
    return;
  }

  const updatedPlayer = getPlayer(userId);
  const statePayload = await renderState(userId, updatedPlayer.active_state);
  await interaction.editReply(statePayload).catch(() => null);
}
