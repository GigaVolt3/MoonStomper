import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getPlayer } from '../database/db.js';

export const data = new SlashCommandBuilder()
  .setName('story')
  .setDescription('Progress through your Wuxia RPG story quest chapters.');

export async function execute(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  await interaction.deferReply();
  const { getStoryPayload } = await import('../story/story.js');
  const payload = await getStoryPayload(userId);
  return interaction.editReply(payload);
}

export async function handleStoryInteraction(interaction) {
  const customId = interaction.customId;
  const userId = interaction.user.id;

  // 1. Show Custom Action Modal
  if (customId === 'game_story_custom_action') {
    const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = await import('discord.js');
    const modal = new ModalBuilder()
      .setCustomId('game_story_modal_action')
      .setTitle('Cultivation Choice');

    const textInput = new TextInputBuilder()
      .setCustomId('game_story_input_text')
      .setLabel('What will you do next?')
      .setStyle(TextInputStyle.Paragraph)
      .setPlaceholder('Describe your action in a few words...')
      .setMaxLength(200)
      .setRequired(true);

    const row = new ActionRowBuilder().addComponents(textInput);
    modal.addComponents(row);

    await interaction.showModal(modal);
    return;
  }

  // 2. Handle Custom Action Modal Submission
  if (customId === 'game_story_modal_action') {
    await interaction.deferUpdate().catch(() => null);
    const actionText = interaction.fields.getTextInputValue('game_story_input_text');

    const { progressStory } = await import('../story/storyEngine.js');
    try {
      await progressStory(userId, actionText);
      const { getStoryPayload } = await import('../story/story.js');
      const payload = await getStoryPayload(userId);
      await interaction.editReply(payload).catch(() => null);
    } catch (err) {
      await interaction.followUp({ content: `⚠️ **Story Error**: ${err.message}`, ephemeral: true }).catch(() => null);
    }
    return;
  }

  // 3. Handle Choice Buttons
  if (customId.startsWith('game_story_choice_')) {
    await interaction.deferUpdate().catch(() => null);
    const parts = customId.split('_');
    const choiceIdx = parseInt(parts[parts.length - 1], 10);

    const { getPlayerStory, getStoryNode } = await import('../database/db.js');
    const playerStory = getPlayerStory(userId);
    if (!playerStory) return;

    const currentNode = getStoryNode(playerStory.current_node_id);
    if (!currentNode) return;

    let choices = [];
    try {
      choices = JSON.parse(currentNode.choices || '[]');
    } catch (e) {
      console.error('[Story] Failed to parse choices for node', playerStory.current_node_id, e);
      await interaction.followUp({ content: '⚠️ There was an error reading the story choices. Please try again.', ephemeral: true }).catch(() => null);
      return;
    }
    const choice = choices[choiceIdx];
    if (!choice) return;

    const { progressStory } = await import('../story/storyEngine.js');
    try {
      await progressStory(userId, choice.label);
      const { getStoryPayload } = await import('../story/story.js');
      const payload = await getStoryPayload(userId);
      await interaction.editReply(payload).catch(() => null);
    } catch (err) {
      await interaction.followUp({ content: `⚠️ **Story Error**: ${err.message}`, ephemeral: true }).catch(() => null);
    }
    return;
  }

  // 4. Fallback Advance
  if (customId === 'game_story_advance') {
    await interaction.deferUpdate().catch(() => null);
    const { getStoryPayload } = await import('../story/story.js');
    const payload = await getStoryPayload(userId);
    await interaction.editReply(payload).catch(() => null);
  }
}
