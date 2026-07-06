import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getPlayer, updatePlayer } from '../database/db.js';

export const data = new SlashCommandBuilder()
  .setName('upgrade')
  .setDescription('Train your core attributes to permanently increase your stats.')
  .addStringOption(option =>
    option.setName('attribute')
      .setDescription('Select the attribute to train (+1 point)')
      .setRequired(true)
      .addChoices(
        { name: 'Body (+15 HP Max)', value: 'body' },
        { name: 'Power (+3.5 Max Attack)', value: 'power' },
        { name: 'Defense (+1.2 flat mitigation)', value: 'defense' },
        { name: 'Agility (+Crit Chance & Min Attack)', value: 'agility' },
        { name: 'Momentum (+Affinity Rate)', value: 'momentum' }
      )
  );

export async function execute(interaction) {
  const userId = interaction.user.id;
  const attribute = interaction.options.getString('attribute');
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  const currentValue = player[attribute] || 10;
  const cost = currentValue * 100; // training cost scales with score

  if (player.gold < cost) {
    return interaction.reply({
      content: `❌ **Insufficient Coins**: Training **${attribute.toUpperCase()}** to **${currentValue + 1}** requires **${cost} Coins**.\n*Available gold: ${player.gold} Coins.*`,
      ephemeral: true
    });
  }

  // Update
  const updateFields = {
    gold: player.gold - cost,
    [attribute]: currentValue + 1
  };
  
  updatePlayer(userId, updateFields);

  return interaction.reply({
    content: `🏋️ **Attribute Trained**: You trained your **${attribute.toUpperCase()}** from **${currentValue}** to **${currentValue + 1}**!\n*Expended ${cost} Coins.*`,
    ephemeral: true
  });
}
