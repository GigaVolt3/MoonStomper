import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getPlayer, getPlayerItems, updatePlayer } from '../database/db.js';

export const data = new SlashCommandBuilder()
  .setName('equip')
  .setDescription('Equip a piece of gear or weapon from your inventory by its number/ID.')
  .addStringOption(option =>
    option.setName('item_id')
      .setDescription('The ID of the item to equip')
      .setRequired(true)
  )
  .addStringOption(option =>
    option.setName('slot')
      .setDescription('Where to equip the weapon (only required for weapons)')
      .setRequired(false)
      .addChoices(
        { name: 'Primary Slot (Weapon 1)', value: 'primary' },
        { name: 'Secondary Slot (Weapon 2)', value: 'secondary' }
      )
  );

export async function execute(interaction) {
  const userId = interaction.user.id;
  const itemId = interaction.options.getString('item_id');
  const weaponSlot = interaction.options.getString('slot') || 'primary';
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  const items = getPlayerItems(userId);
  // Match item either by exact ID or by slot-index helper (1-based index)
  let item;
  const num = parseInt(itemId, 10);
  if (!isNaN(num)) {
    const index = num - 1;
    if (index >= 0 && index < items.length) {
      item = items[index];
    }
  } else {
    item = items.find(i => i.id === itemId);
  }

  if (!item) {
    return interaction.reply({
      content: `❌ **Item Not Found**: Could not find an item in your inventory with ID: \`${itemId}\`. Use \`/inventory\` to view your gear IDs.`,
      ephemeral: true
    });
  }

  const updateFields = {};

  if (item.item_type === 'weapon') {
    if (weaponSlot === 'primary') {
      updateFields.primary_weapon_id = item.id;
    } else {
      updateFields.secondary_weapon_id = item.id;
    }
  } else if (item.item_type === 'armor') {
    if (item.slot === 'head') updateFields.head_id = item.id;
    else if (item.slot === 'chest') updateFields.chest_id = item.id;
    else if (item.slot === 'arms') updateFields.arms_id = item.id;
    else if (item.slot === 'legs') updateFields.legs_id = item.id;
  } else if (item.item_type === 'accessory') {
    if (item.slot === 'pendant') updateFields.pendant_id = item.id;
    else if (item.slot === 'disc') updateFields.disc_id = item.id;
    else if (item.slot === 'ring') updateFields.ring_id = item.id;
  }

  updatePlayer(userId, updateFields);

  return interaction.reply({
    content: `✅ Successfully equipped **${item.name}** into your **${item.item_type === 'weapon' ? (weaponSlot === 'primary' ? 'Weapon 1' : 'Weapon 2') : item.slot}** slot!`,
    ephemeral: true
  });
}
