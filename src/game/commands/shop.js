import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getPlayer, updatePlayer, createItem } from '../database/db.js';

export const data = new SlashCommandBuilder()
  .setName('shop')
  .setDescription('Visit the Jianghu Town Merchant to buy items and materials.')
  .addStringOption(option =>
    option.setName('item')
      .setDescription('Select the item to purchase')
      .setRequired(true)
      .addChoices(
        { name: 'Panacea Potion (Restores health; Cost: 100 Coins)', value: 'potion' },
        { name: 'Attunement Stone (Tuning gear; Cost: 250 Coins)', value: 'stone' },
        { name: 'Ebon Iron (Upgrading skills; Cost: 400 Coins)', value: 'iron' }
      )
  );

export async function execute(interaction) {
  const userId = interaction.user.id;
  const itemName = interaction.options.getString('item');
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  let cost = 0;
  let successMsg = '';

  if (itemName === 'potion') {
    cost = 100;
    if (player.gold < cost) return interaction.reply({ content: `❌ Insufficient coins.`, ephemeral: true });

    const itemId = 'con_' + Math.random().toString(36).substring(2, 9);
    createItem(userId, {
      id: itemId,
      item_type: 'consumable',
      name: 'Panacea Potion',
      rarity: 'Uncommon',
      quantity: 1,
      description: 'Restores 100 HP in combat.'
    });
    updatePlayer(userId, { gold: player.gold - cost });
    successMsg = 'Bought a **Panacea Potion**!';
  } else if (itemName === 'stone') {
    cost = 250;
    if (player.gold < cost) return interaction.reply({ content: `❌ Insufficient coins.`, ephemeral: true });

    const itemId = 'mat_' + Math.random().toString(36).substring(2, 9);
    createItem(userId, {
      id: itemId,
      item_type: 'material',
      name: 'Attunement Stone',
      rarity: 'Rare',
      quantity: 1,
      description: 'Used to tune stat attributes.'
    });
    updatePlayer(userId, { gold: player.gold - cost });
    successMsg = 'Bought an **Attunement Stone**!';
  } else if (itemName === 'iron') {
    cost = 400;
    if (player.gold < cost) return interaction.reply({ content: `❌ Insufficient coins.`, ephemeral: true });

    const itemId = 'mat_' + Math.random().toString(36).substring(2, 9);
    createItem(userId, {
      id: itemId,
      item_type: 'material',
      name: 'Ebon Iron',
      rarity: 'Rare',
      quantity: 1,
      description: 'Used to upgrade Mystic Skills.'
    });
    updatePlayer(userId, { gold: player.gold - cost });
    successMsg = 'Bought **Ebon Iron**!';
  }

  return interaction.reply({ content: `🛒 ${successMsg} Expended **${cost} Coins**.`, ephemeral: true });
}
