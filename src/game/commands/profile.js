import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getPlayer, updatePlayer } from '../database/db.js';
import { renderState } from '../core/stateManager.js';

export const data = new SlashCommandBuilder()
  .setName('rpg-profile')
  .setDescription('View your Wuxia RPG profile and open the Town Square Interactive Menu.');

export async function execute(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  // Defer reply since rendering state (including file attachments) can exceed 3s gateway limits under load
  await interaction.deferReply();

  // Set active state back to town
  updatePlayer(userId, { active_state: 'town' });

  // Render Town Square State payload
  const payload = await renderState(userId, 'town');

  return interaction.editReply(payload);
}
