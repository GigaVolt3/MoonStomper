import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getPlayer, updatePlayer, createItem } from '../database/db.js';

export const data = new SlashCommandBuilder()
  .setName('craft')
  .setDescription('Craft items, talismans, or brew medicines using coins and materials.')
  .addStringOption(option =>
    option.setName('recipe')
      .setDescription('Select what to craft')
      .setRequired(true)
      .addChoices(
        { name: 'Attunement Stone (Cost: 200 Coins)', value: 'attunement_stone' },
        { name: 'Talisman of Defense (Scholar; Cost: 150 Coins)', value: 'talisman' },
        { name: 'Panacea Potion (Healer; Cost: 100 Coins)', value: 'potion' }
      )
  );

export async function execute(interaction) {
  const userId = interaction.user.id;
  const recipe = interaction.options.getString('recipe');
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  let cost = 0;
  let successMsg = '';

  if (recipe === 'attunement_stone') {
    cost = 200;
    if (player.gold < cost) return interaction.reply({ content: `❌ Insufficient coins. Required: **${cost}**, Available: **${player.gold}**`, ephemeral: true });

    const itemId = 'mat_' + Math.random().toString(36).substring(2, 9);
    const stone = {
      id: itemId,
      item_type: 'material',
      name: 'Attunement Stone',
      rarity: 'Rare',
      quantity: 1,
      description: 'Used to tune stat attributes on Epic and Legendary weapons.'
    };

    createItem(userId, stone);
    updatePlayer(userId, { gold: player.gold - cost });
    successMsg = `💎 Crafted an **Attunement Stone**!`;

  } else if (recipe === 'talisman') {
    if (player.career !== 'Scholar') {
      return interaction.reply({ content: '❌ **Career Restricted**: Only players on the **Scholar** career path can craft talismans.', ephemeral: true });
    }
    cost = 150;
    if (player.gold < cost) return interaction.reply({ content: `❌ Insufficient coins.`, ephemeral: true });

    const itemId = 'con_' + Math.random().toString(36).substring(2, 9);
    const talisman = {
      id: itemId,
      item_type: 'consumable',
      name: 'Talisman of Defense',
      rarity: 'Uncommon',
      quantity: 1,
      description: 'A glowing script that boosts defense in boss battles.'
    };

    createItem(userId, talisman);
    updatePlayer(userId, { gold: player.gold - cost });
    successMsg = `📜 Crafted a **Talisman of Defense**!`;

  } else if (recipe === 'potion') {
    if (player.career !== 'Healer') {
      return interaction.reply({ content: '❌ **Career Restricted**: Only players on the **Healer** career path can brew potions.', ephemeral: true });
    }
    cost = 100;
    if (player.gold < cost) return interaction.reply({ content: `❌ Insufficient coins.`, ephemeral: true });

    const itemId = 'con_' + Math.random().toString(36).substring(2, 9);
    const potion = {
      id: itemId,
      item_type: 'consumable',
      name: 'Panacea Potion',
      rarity: 'Uncommon',
      quantity: 1,
      description: 'A herbal mixture that restores 100 health points during battle.'
    };

    createItem(userId, potion);
    updatePlayer(userId, { gold: player.gold - cost });
    successMsg = `🧪 Brewed a **Panacea Potion**!`;
  }

  return interaction.reply({ content: `✅ ${successMsg} Expended **${cost} Coins**.`, ephemeral: true });
}
