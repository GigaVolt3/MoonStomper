import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder, AttachmentBuilder  } = _discordPkg;
import path from 'path';
import { fileURLToPath } from 'url';
import { getPlayer } from '../database/db.js';
import { isActionLocked, acquireActionLock, releaseActionLock } from '../gameStateLock.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const data = new SlashCommandBuilder()
  .setName('map')
  .setDescription('View the Jianghu World Map, Region Maps, and Local Mini-Maps.');

// Map Configuration Assets mapping
const MAP_ASSETS = {
  world: {
    title: '📜 Jianghu World Map',
    file: 'world_map.png',
    desc: 'The complete realm map of the Where Winds Meet Jianghu, showing all regions.'
  },
  qinghe: {
    title: '🌳 Region Map: Qinghe Forest',
    file: 'qinghe_region_map.png',
    desc: 'Deep wilderness and bamboo groves. Home of Greenwood bandits and the Wraith Village.'
  },
  kaifeng: {
    title: '⛰️ Region Map: Kaifeng Outskirts',
    file: 'kaifeng_region_map.png',
    desc: 'High rocky peaks and valleys surrounding the grand ancient Imperial City.'
  },
  wraith: {
    title: '💀 Mini-Map: Wraith Outpost',
    file: 'mini_map_wraith.png',
    desc: 'A heavily fortified outpost deep in the Qinghe woods occupied by phantom guards.'
  },
  city: {
    title: '🏙️ Mini-Map: Kaifeng City Center',
    file: 'mini_map_city.png',
    desc: 'The bustling trade streets, gates, and markets inside Kaifeng.'
  }
};

export async function execute(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  if (isActionLocked(userId)) {
    return interaction.reply({
      content: '❌ **Action Locked**: You are busy with another action.',
      ephemeral: true
    });
  }

  acquireActionLock(userId);
  try {
    await interaction.deferReply();
    const response = renderMapInterface('world');
    return interaction.editReply(response);
  } finally {
    releaseActionLock(userId);
  }
}

function renderMapInterface(selectedKey) {
  const mapMeta = MAP_ASSETS[selectedKey] || MAP_ASSETS.world;
  const imagePath = path.join(__dirname, '../generated_art/', mapMeta.file);
  const attachment = new AttachmentBuilder(imagePath, { name: mapMeta.file });

  // 1. World Map Tier Select Menu
  const worldMenu = new StringSelectMenuBuilder()
    .setCustomId('game_map_select_world')
    .setPlaceholder('🌍 Choose a World View...')
    .addOptions([
      { label: 'Jianghu World Map', value: 'world', default: selectedKey === 'world' }
    ]);

  // 2. Region Map Tier Select Menu
  const regionMenu = new StringSelectMenuBuilder()
    .setCustomId('game_map_select_region')
    .setPlaceholder('🗺️ Choose a Region Map...')
    .addOptions([
      { label: 'Qinghe Forest Map', value: 'qinghe', default: selectedKey === 'qinghe' },
      { label: 'Kaifeng Outskirts Map', value: 'kaifeng', default: selectedKey === 'kaifeng' }
    ]);

  // 3. Mini-Map Tier Select Menu
  const miniMenu = new StringSelectMenuBuilder()
    .setCustomId('game_map_select_mini')
    .setPlaceholder('📍 Choose a Local Mini-Map...')
    .addOptions([
      { label: 'Wraith Outpost Mini-Map', value: 'wraith', default: selectedKey === 'wraith' },
      { label: 'Kaifeng City Center Mini-Map', value: 'city', default: selectedKey === 'city' }
    ]);

  const row1 = new ActionRowBuilder().addComponents(worldMenu);
  const row2 = new ActionRowBuilder().addComponents(regionMenu);
  const row3 = new ActionRowBuilder().addComponents(miniMenu);

  return {
    embeds: [{
      color: 0xe67e22,
      title: mapMeta.title,
      description: mapMeta.desc,
      image: { url: `attachment://${mapMeta.file}` },
      timestamp: new Date().toISOString()
    }],
    attachments: [],
    files: [attachment],
    components: [row1, row2, row3]
  };
}

export async function handleMapInteraction(interaction) {
  if (!interaction.isStringSelectMenu()) return;

  const userId = interaction.user.id;
  if (isActionLocked(userId)) {
    return interaction.reply({
      content: '❌ **Action Locked**: You are busy with another action.',
      ephemeral: true
    });
  }

  acquireActionLock(userId);
  try {
    await interaction.deferUpdate();
    const selectedKey = interaction.values[0];
    const response = renderMapInterface(selectedKey);
    await interaction.editReply(response).catch(() => null);
  } finally {
    releaseActionLock(userId);
  }
}

