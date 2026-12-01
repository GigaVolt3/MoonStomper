import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle , MessageFlags } = _discordPkg;
import { parseVacationDuration, VACATION_DURATIONS } from '../utils/vacationScheduler.js';
import { getProfile } from '../database/db.js';

export const data = new SlashCommandBuilder()
  .setName('vacation')
  .setDescription('File a vacation / leave of absence');

export async function execute(interaction) {
  const userId = interaction.user.id;
  const profile = getProfile(userId);

  if (!profile.game_username || !profile.game_username.trim()) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_edit_game_username_${userId}`)
        .setLabel('🎮 Set In-Game Name (IGN)')
        .setStyle(ButtonStyle.Success)
    );
    return interaction.reply({
      content: `❌ **In-Game Name (IGN) Required**\n\nYou must register your In-Game Name (IGN) before you can file a Leave of Absence/Vacation.\n\nPlease click the button below to set your IGN first!`,
      components: [row],
      flags: MessageFlags.Ephemeral
    });
  }

  const options = [];
  for (const dur of VACATION_DURATIONS) {
    const targetDate = parseVacationDuration(dur.value);
    const dateString = targetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' });
    options.push({
      label: `${dur.label} (Until ${dateString})`,
      value: dur.value,
      description: `Set return date to approx. ${dateString}`
    });
  }

  const selectRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`select_vacation_duration_${userId}`)
      .setPlaceholder('📅 Choose Vacation Duration (Calendar)')
      .addOptions(options)
  );

  const buttonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_vacation_submit_public_none_${userId}`)
      .setLabel('🔓 Submit Publicly')
      .setStyle(ButtonStyle.Success)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`btn_vacation_submit_private_none_${userId}`)
      .setLabel('🔒 Submit Privately')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(true)
  );

  await interaction.reply({
    content: `📅 **File Vacation / Leave of Absence**\n\n1. Select your leave duration from the dropdown below (shows calculated return date).\n2. Choose whether your reason should be public (visible in the vacation channel) or private (only Leaders can see).\n\n*Selected Duration:* **None**`,
    components: [selectRow, buttonRow],
    flags: MessageFlags.Ephemeral
  });
}
