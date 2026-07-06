import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder  } = _discordPkg;
import { getPlayer, updatePlayer } from '../database/db.js';
import { SECTS } from '../core/sects.js';

export const data = new SlashCommandBuilder()
  .setName('sect')
  .setDescription('Join a faction to unlock passive buffs, unique styles, and sect shops.');

export async function execute(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  // Generate Sect choices list
  const options = Object.keys(SECTS).map(key => {
    const sect = SECTS[key];
    return {
      label: sect.name,
      description: sect.passiveDescription.slice(0, 100),
      value: sect.name
    };
  });

  const selectRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('game_sect_join')
      .setPlaceholder('Choose a Sect to join')
      .addOptions(options)
  );

  return interaction.reply({
    embeds: [{
      color: 0xe67e22,
      title: '🏫 Factions & Sects of Jianghu',
      description: `Sects define your faction alignment, combat passive bonus, and unlock special items.\n\n**Current Sect**: **${player.sect}**`,
      fields: Object.keys(SECTS).filter(key => key !== 'Sectless').map(key => {
        const sect = SECTS[key];
        return {
          name: sect.name,
          value: `• **Style**: ${sect.weaponStyle}\n• **Passive**: ${sect.passiveDescription}\n• **Precept Restrictions**: ${sect.preceptDescription}`,
          inline: false
        };
      }),
      timestamp: new Date().toISOString()
    }],
    components: [selectRow]
  });
}

export async function handleSectButton(interaction) {
  if (!interaction.isStringSelectMenu()) return;
  
  const userId = interaction.user.id;
  const selectedSect = interaction.values[0];
  const player = getPlayer(userId);

  if (!player) return;

  updatePlayer(userId, { sect: selectedSect });

  await interaction.update({
    content: `✅ You have successfully aligned with the **${selectedSect}** sect! Your passive combat attributes have been recalculated.`,
    embeds: [],
    components: []
  });
}
