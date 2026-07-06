import { getPlayerStory, getStoryNode, createPlayerStory } from '../database/db.js';
import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder  } = _discordPkg;
import { initCanonicalStoryline, preGenerateChoicesForNode } from './storyEngine.js';

/**
 * Returns the Discord presentation payload (embed + components) for the player's current story node.
 */
export async function getStoryPayload(userId) {
  // Ensure default nodes are loaded
  await initCanonicalStoryline();

  let story;
  let currentNode;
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
      const nodeRes = await gClient.execute({
        sql: 'SELECT * FROM story_nodes WHERE node_id = ?',
        args: [story.current_node_id]
      });
      currentNode = nodeRes.rows[0];
    } catch (err) {
      console.error("Error reading story state from Turso in getStoryPayload:", err.message);
    }
  } else {
    story = getPlayerStory(userId);
    if (!story) {
      story = createPlayerStory(userId, 'root');
    }
    currentNode = getStoryNode(story.current_node_id);
  }

  if (!currentNode) {
    return {
      embeds: [{
        color: 0xe74c3c,
        title: "❌ Quest Error",
        description: "Your story node is missing. Please contact system admin.",
        timestamp: new Date().toISOString()
      }],
      components: []
    };
  }

  // Trigger background pre-generation of choice branches
  await preGenerateChoicesForNode(currentNode);

  // Load Choice Buttons
  const row = new ActionRowBuilder();
  const choices = JSON.parse(currentNode.choices || '[]');

  choices.forEach((choice, idx) => {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`game_story_choice_${choice.value}_${idx}`)
        .setLabel(choice.label)
        .setStyle(ButtonStyle.Primary)
    );
  });

  // Only add custom action button if it's not the final restart/reset node and fits within row limit
  const isHubOrRestartNode = currentNode.node_id === 'kaifeng_square';
  if (choices.length < 4 && !isHubOrRestartNode) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('game_story_custom_action')
        .setLabel('📝 Custom Action')
        .setStyle(ButtonStyle.Success)
    );
  }

  const navRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('game_state_to_town')
      .setLabel('🏡 Return to Town')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('game_menu_inventory')
      .setLabel('🎒 Inventory')
      .setStyle(ButtonStyle.Secondary)
  );

  // Handle Image attachment or public URL caching
  const files = [];
  let embedImageUrl = '/generated_art/default_wuxia.png';

  if (currentNode.image_url) {
    if (currentNode.image_url.startsWith('data:image/')) {
      const base64Data = currentNode.image_url.split(',')[1];
      const buffer = Buffer.from(base64Data, 'base64');
      files.push(new AttachmentBuilder(buffer, { name: 'scene.png' }));
      embedImageUrl = 'attachment://scene.png';
    } else if (currentNode.image_url.startsWith('http')) {
      embedImageUrl = currentNode.image_url;
    } else {
      // Resolve local public file path
      const path = await import('path');
      const fs = await import('fs');
      const { fileURLToPath } = await import('url');
      const __filename = fileURLToPath(import.meta.url);
      const __dirname = path.dirname(__filename);
      
      const resolvedPath = path.resolve(__dirname, '..', '..', 'dashboard', 'public', currentNode.image_url);
      const basePath = path.resolve(__dirname, '..', '..', 'dashboard', 'public');
      if (resolvedPath.startsWith(basePath) && fs.existsSync(resolvedPath)) {
        files.push(new AttachmentBuilder(resolvedPath, { name: 'scene.png' }));
        embedImageUrl = 'attachment://scene.png';
      } else {
        embedImageUrl = (process.env.DASHBOARD_URL || 'http://localhost:3000') + currentNode.image_url;
      }
    }
  }

  // Define depth path label
  const isBranchText = currentNode.is_canonical ? 'Canonical Timeline' : 'Branched Timeline';
  
  return {
    embeds: [{
      color: currentNode.is_canonical ? 0x9b59b6 : 0xf39c12,
      title: `📜 Jianghu Chronicles [${isBranchText}]`,
      description: `${currentNode.story_text}`,
      image: { url: embedImageUrl },
      footer: { text: `Node: ${currentNode.node_id} | Depth: ${currentNode.depth}` },
      timestamp: new Date().toISOString()
    }],
    components: row.components.length > 0 ? [row, navRow] : [navRow],
    files
  };
}
