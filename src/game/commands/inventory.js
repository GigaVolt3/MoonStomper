import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder  } = _discordPkg;
import { getPlayer, getPlayerItems, updatePlayer, deleteItem } from '../database/db.js';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const data = new SlashCommandBuilder()
  .setName('inventory')
  .setDescription('View your equipment and item inventory.');

export async function execute(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);

  if (!player) {
    const errorMsg = { content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!', ephemeral: true };
    if (interaction.isButton()) await interaction.reply(errorMsg);
    else await interaction.reply(errorMsg);
    return;
  }

  const items = getPlayerItems(userId);
  updatePlayer(userId, { active_state: 'inventory' });
  const response = renderInventoryPage(player, items, 0);

  if (interaction.isButton()) {
    await interaction.update(response).catch(() => null);
  } else {
    await interaction.reply(response);
  }
}

function renderInventoryPage(player, items, page) {
  const PAGE_SIZE = 5;
  const totalPages = Math.ceil(items.length / PAGE_SIZE) || 1;
  const clampedPage = Math.max(0, Math.min(page, totalPages - 1));

  const pageItems = items.slice(clampedPage * PAGE_SIZE, (clampedPage + 1) * PAGE_SIZE);

  const fields = pageItems.map((item, idx) => {
    let statText = '';
    if (item.stat_atk_max > 0) statText += `⚔️ Atk: ${item.stat_atk_min}-${item.stat_atk_max}  `;
    if (item.stat_def > 0) statText += `🛡️ Def: +${item.stat_def}  `;
    if (item.stat_hp > 0) statText += `❤️ HP: +${item.stat_hp}  `;

    let activeText = '';
    if (player.primary_weapon_id === item.id) activeText = ' 🔹 **[Equipped Weapon 1]**';
    else if (player.secondary_weapon_id === item.id) activeText = ' 🔸 **[Equipped Weapon 2]**';
    else if (player.head_id === item.id) activeText = ' 👒 **[Equipped Head]**';
    else if (player.chest_id === item.id) activeText = ' 🥋 **[Equipped Chest]**';
    else if (player.legs_id === item.id) activeText = ' 🥾 **[Equipped Legs]**';

    return {
      name: `${clampedPage * PAGE_SIZE + idx + 1}. ${item.name}${activeText}`,
      value: `• Stats: ${statText || 'None'}\n• Slots: ${item.tuning_slots} Tuning Slot(s)\n• Slot: ${item.slot || 'Inventory'}\n• Desc: *${item.description || 'No description.'}*`,
      inline: false
    };
  });

  const thumbPath = path.join(__dirname, '../generated_art/inventory_thumbnail.png');
  const thumbAttachment = new AttachmentBuilder(thumbPath, { name: 'inventory_thumbnail.png' });

  const embeds = [{
    color: 0x9b59b6,
    title: `🎒 Inventory (Page ${clampedPage + 1} of ${totalPages})`,
    thumbnail: { url: 'attachment://inventory_thumbnail.png' },
    description: `Total items: **${items.length}**`,
    fields,
    timestamp: new Date().toISOString()
  }];

  const components = [];
  const navRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`game_inv_prev_${clampedPage}`)
      .setLabel('◀️ Prev')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(clampedPage === 0),
    new ButtonBuilder()
      .setCustomId(`game_inv_page_${clampedPage}`)
      .setLabel(`Pg ${clampedPage + 1}/${totalPages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`game_inv_next_${clampedPage}`)
      .setLabel('Next ▶️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(clampedPage >= totalPages - 1),
    new ButtonBuilder()
      .setCustomId('game_state_to_develop')
      .setLabel('🥋 Develop')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('game_state_to_town')
      .setLabel('🏡 Town')
      .setStyle(ButtonStyle.Secondary)
  );

  // Add action row with equip and dismantle buttons for first 3 items on the page if they aren't equipped
  const equipRow = new ActionRowBuilder();
  const dismantleRow = new ActionRowBuilder();
  let addedEquip = false;
  let addedDismantle = false;

  pageItems.forEach((item, idx) => {
    const isEquipped = [
      player.primary_weapon_id, player.secondary_weapon_id,
      player.head_id, player.chest_id, player.legs_id,
      player.pendant_id, player.disc_id, player.ring_id
    ].includes(item.id);

    if (!isEquipped && idx < 3) {
      equipRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`game_inv_equip_${item.id}_${clampedPage}`)
          .setLabel(`Equip #${clampedPage * PAGE_SIZE + idx + 1}`)
          .setStyle(ButtonStyle.Success)
      );
      addedEquip = true;

      dismantleRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`game_inv_dismantle_${item.id}_${clampedPage}`)
          .setLabel(`Dismantle #${clampedPage * PAGE_SIZE + idx + 1}`)
          .setStyle(ButtonStyle.Danger)
      );
      addedDismantle = true;
    }
  });

  components.push(navRow);
  if (addedEquip) components.push(equipRow);
  if (addedDismantle) components.push(dismantleRow);

  return { embeds, components, files: [thumbAttachment] };
}

export async function handleInventoryButton(interaction) {
  const parts = interaction.customId.split('_');
  const action = parts[2];
  const value = parts[3];
  const pageStr = parts[4] || parts[3];
  
  const userId = interaction.user.id;
  const player = getPlayer(userId);
  if (!player) return;

  let page = parseInt(pageStr, 10) || 0;

  if (action === 'next') {
    page += 1;
  } else if (action === 'prev') {
    page -= 1;
  } else if (action === 'dismantle') {
    const itemId = value;
    const allItems = getPlayerItems(userId);
    const itemToDelete = allItems.find(i => i.id === itemId);
    
    if (itemToDelete) {
      deleteItem(itemId, userId);
      updatePlayer(userId, { gold: player.gold + 50 }); // flat dismantle gold
    }
  } else if (action === 'equip') {
    const itemId = value;
    const allItems = getPlayerItems(userId);
    const itemToEquip = allItems.find(i => i.id === itemId);
    
    if (itemToEquip) {
      const updateFields = {};
      if (itemToEquip.item_type === 'weapon') {
        updateFields.primary_weapon_id = itemId;
      } else if (itemToEquip.item_type === 'armor') {
        if (itemToEquip.slot === 'head') updateFields.head_id = itemId;
        else if (itemToEquip.slot === 'chest') updateFields.chest_id = itemId;
        else if (itemToEquip.slot === 'arms') updateFields.arms_id = itemId;
        else if (itemToEquip.slot === 'legs') updateFields.legs_id = itemId;
      } else if (itemToEquip.item_type === 'accessory') {
        if (itemToEquip.slot === 'pendant') updateFields.pendant_id = itemId;
        else if (itemToEquip.slot === 'disc') updateFields.disc_id = itemId;
        else if (itemToEquip.slot === 'ring') updateFields.ring_id = itemId;
      }
      updatePlayer(userId, updateFields);
    }
  }

  const updatedItems = getPlayerItems(userId);
  const response = renderInventoryPage(player, updatedItems, page);
  await interaction.update(response).catch(() => null);
}
