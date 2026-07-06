import { createItem, getItem, deleteItem, updatePlayer, updatePlayerGold, getPlayer, getPlayerItems } from '../database/db.js';
import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;

const lootLocks = new Map();

export const RARITIES = {
  'Common': { name: 'Common', color: 0x95a5a6, multiplier: 0.8, slots: 1 },
  'Uncommon': { name: 'Uncommon', color: 0x2ecc71, multiplier: 1.0, slots: 2 },
  'Rare': { name: 'Rare', color: 0x3498db, multiplier: 1.25, slots: 3 },
  'Epic': { name: 'Epic', color: 0x9b59b6, multiplier: 1.5, slots: 4 },
  'Legendary': { name: 'Legendary', color: 0xf1c40f, multiplier: 1.9, slots: 5 },
  'Mythic': { name: 'Mythic', color: 0xe67e22, multiplier: 2.4, slots: 5 },
  'Divine': { name: 'Divine', color: 0xe74c3c, multiplier: 3.0, slots: 5 }
};

const ITEM_NAMES = {
  weapon: {
    'Sword': ['Nameless Sword', 'Strategic Sword', 'Heaven Breaking Sword', 'Frostbite Blade', 'Shadowfang Sword', 'Vermilion Saber'],
    'Spear': ['Nameless Spear', 'Heavenquaker Spear', 'Stormbreaker Spear', 'Dragonscale Pike', 'Ironwood Lance', 'Soulpiercer Spear'],
    'Fan': ['Simple Fan', 'Panacea Fan', 'Inkwell Fan', 'Zephyr Breeze', 'Iron Ribbed Fan', 'Lotus Flutter'],
    'Umbrella': ['Bamboo Umbrella', 'Soulshade Umbrella', 'Vernal Umbrella', 'Everspring Umbrella', 'Cloudweave Canopy'],
    'Twin Blades': ['Dull Twinblades', 'Infernal Twinblades', 'Dual Wind-Carvers', 'Shattered Shadows', 'Crimson Daggers'],
    'Rope Dart': ['Mortal Rope Dart', 'Unfettered Rope Dart', 'Meteor Chain Dart', 'Serpent Thread', 'Spiders Web']
  },
  armor: {
    'head': ['Cloth Hood', 'Leather Headband', 'Iron Barbute', 'Gilded Crown', 'Ascendant Visor'],
    'chest': ['Tattered Robes', 'Leather Jerkin', 'Brigandine Vest', 'Scale Mail', 'Imperial Breastplate'],
    'arms': ['Bracers', 'Leather Wraps', 'Vambraces', 'Gale Gauntlets', 'Divine Vaguards'],
    'legs': ['Worn Greaves', 'Iron Greaves', 'Calmwaters Greaves', 'Whirlsnow Boots', 'Ascended Treads']
  },
  accessory: {
    'pendant': ['Jade Pendant', 'Amulet of Clarity', 'Tiger Tooth Necklace', 'Dragon Heart Relic'],
    'disc': ['Ebon Disc', 'Bronze Mirror', 'Qi Focusing Lens', 'Celestial Orb'],
    'ring': ['Iron Band', 'Signet of Agility', 'Weakness Ring', 'Archers Loop']
  }
};

export function generateLoot(level, type = null) {
  // Determine Type
  const roll = Math.random();
  if (!type) {
    if (roll < 0.35) type = 'weapon';
    else if (roll < 0.75) type = 'armor';
    else type = 'accessory';
  }

  // Determine Rarity
  let rarity = 'Common';
  const rarityRoll = Math.random();
  if (rarityRoll < 0.01) rarity = 'Divine';
  else if (rarityRoll < 0.03) rarity = 'Mythic';
  else if (rarityRoll < 0.08) rarity = 'Legendary';
  else if (rarityRoll < 0.20) rarity = 'Epic';
  else if (rarityRoll < 0.45) rarity = 'Rare';
  else if (rarityRoll < 0.75) rarity = 'Uncommon';

  const rarityMeta = RARITIES[rarity];
  const mult = rarityMeta.multiplier * (1 + level * 0.1);

  // Generate Stats
  let name = '';
  let slot = '';
  let weaponType = '';
  let atkMin = 0;
  let atkMax = 0;
  let def = 0;
  let hp = 0;

  if (type === 'weapon') {
    const types = ['Sword', 'Spear', 'Fan', 'Umbrella', 'Twin Blades', 'Rope Dart'];
    weaponType = types[Math.floor(Math.random() * types.length)];
    const names = ITEM_NAMES.weapon[weaponType];
    name = names[Math.floor(Math.random() * names.length)];
    slot = 'primary'; // can be equipped primary or secondary
    
    atkMin = Math.floor(10 * mult);
    atkMax = Math.floor(20 * mult);
  } else if (type === 'armor') {
    const slots = ['head', 'chest', 'arms', 'legs'];
    slot = slots[Math.floor(Math.random() * slots.length)];
    const names = ITEM_NAMES.armor[slot];
    name = names[Math.floor(Math.random() * names.length)];

    hp = Math.floor(35 * mult);
    def = Math.floor(5 * mult);
  } else {
    const slots = ['pendant', 'disc', 'ring'];
    slot = slots[Math.floor(Math.random() * slots.length)];
    const names = ITEM_NAMES.accessory[slot];
    name = names[Math.floor(Math.random() * names.length)];

    if (slot === 'pendant') atkMax = Math.floor(8 * mult);
    if (slot === 'disc') atkMin = Math.floor(6 * mult);
    if (slot === 'ring') hp = Math.floor(25 * mult);
  }

  // Set Unique Identifier
  // Note: Generate manually to avoid full UUID import errors or keep it simple
  const id = Math.random().toString(36).substring(2, 9) + '-' + Math.random().toString(36).substring(2, 9);

  return {
    id,
    item_type: type,
    name: `[${rarity}] ${name}`,
    rarity,
    slot,
    weapon_type: weaponType,
    stat_atk_min: atkMin,
    stat_atk_max: atkMax,
    stat_def: def,
    stat_hp: hp,
    tuning_slots: rarityMeta.slots,
    quantity: 1,
    description: `A level ${level} ${rarity} quality gear piece.`
  };
}

export function buildLootEmbed(item) {
  const rarityColor = RARITIES[item.rarity]?.color || 0x3498db;
  
  const fields = [];
  if (item.stat_atk_max > 0) {
    fields.push({ name: '⚔️ Attack Power', value: `${item.stat_atk_min} - ${item.stat_atk_max}`, inline: true });
  }
  if (item.stat_def > 0) {
    fields.push({ name: '🛡️ Defense (Mitigation)', value: `+${item.stat_def}`, inline: true });
  }
  if (item.stat_hp > 0) {
    fields.push({ name: '❤️ Max HP Bonus', value: `+${item.stat_hp}`, inline: true });
  }

  fields.push({ name: '✨ Tuning Slots', value: `${item.tuning_slots} empty slot(s)`, inline: true });

  return {
    color: rarityColor,
    title: `🎁 Loot Found: ${item.name}`,
    thumbnail: { url: 'attachment://loot_thumbnail.png' },
    description: item.description,
    fields,
    timestamp: new Date().toISOString()
  };
}

export function getLootButtons(item) {
  const row = new ActionRowBuilder();
  if (item.item_type === 'weapon') {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`game_loot_equip_1_${item.id}`)
        .setLabel('Equip Primary')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`game_loot_equip_2_${item.id}`)
        .setLabel('Equip Secondary')
        .setStyle(ButtonStyle.Secondary)
    );
  } else {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`game_loot_equip_auto_${item.id}`)
        .setLabel('Equip Gear')
        .setStyle(ButtonStyle.Primary)
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId(`game_loot_scrap_${item.id}`)
      .setLabel('Dismantle Gear')
      .setStyle(ButtonStyle.Danger)
  );
  return [row];
}

// Handling looting interactions
export async function handleLootButton(interaction) {
  const parts = interaction.customId.split('_');
  const action = parts[2]; // 'equip' or 'scrap'
  let itemId;
  let slotRoll;

  if (action === 'equip') {
    slotRoll = parts[3]; // '1', '2', or 'auto'
    itemId = parts.slice(4).join('_');
  } else {
    itemId = parts.slice(3).join('_');
  }

  const userId = interaction.user.id;

  if (lootLocks.get(userId)) return;
  lootLocks.set(userId, true);
  try {

  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({ content: '❌ You do not have an active character. Use `/start` first.', ephemeral: true });
  }

  const item = getItem(itemId, userId);
  if (!item) {
    return interaction.reply({ content: '❌ This item no longer exists in your inventory/loot temporary space.', ephemeral: true });
  }

  if (action === 'equip') {
    if (item.item_type === 'weapon') {
      if (slotRoll === '1') {
        updatePlayer(userId, { primary_weapon_id: itemId });
        await interaction.reply({ content: `✅ Equipped **${item.name}** as your Primary Weapon!`, ephemeral: true });
      } else {
        updatePlayer(userId, { secondary_weapon_id: itemId });
        await interaction.reply({ content: `✅ Equipped **${item.name}** as your Secondary Weapon!`, ephemeral: true });
      }
    } else {
      // Auto-equip armor/accessories into matching slots
      const updateField = {};
      if (item.slot === 'head') updateField.head_id = itemId;
      if (item.slot === 'chest') updateField.chest_id = itemId;
      if (item.slot === 'arms') updateField.arms_id = itemId;
      if (item.slot === 'legs') updateField.legs_id = itemId;
      if (item.slot === 'pendant') updateField.pendant_id = itemId;
      if (item.slot === 'disc') updateField.disc_id = itemId;
      if (item.slot === 'ring') updateField.ring_id = itemId;

      updatePlayer(userId, updateField);
      await interaction.reply({ content: `✅ Equipped **${item.name}** into your ${item.slot} slot!`, ephemeral: true });
    }
  } else if (action === 'scrap') {
    // Scrap mechanics: delete item and reward materials/coins
    const rarity = item.rarity;
    let rewardGold = 50;
    if (rarity === 'Uncommon') rewardGold = 100;
    if (rarity === 'Rare') rewardGold = 250;
    if (rarity === 'Epic') rewardGold = 600;
    if (rarity === 'Legendary') rewardGold = 1500;
    if (rarity === 'Mythic') rewardGold = 3500;
    if (rarity === 'Divine') rewardGold = 10000;

    deleteItem(itemId, userId);
    updatePlayerGold(userId, rewardGold);

    await interaction.reply({
      content: `♻️ Dismantled **${item.name}**! Received **${rewardGold} Coins** and scrap materials.`,
      ephemeral: true
    });
  }
  } finally {
    lootLocks.delete(userId);
  }
}
