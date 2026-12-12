import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle , MessageFlags } = _discordPkg;
import { parseVacationDuration, VACATION_DURATIONS } from '../utils/vacationScheduler.js';
import { getProfile } from '../database/db.js';

export const data = new SlashCommandBuilder()
  .setName('vacation')
  .setDescription('Record your leave');

export async function execute(interaction) {
  const userId = interaction.user.id;
  const profile = getProfile(userId);

  if (!profile.game_username || !profile.game_username.trim()) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_edit_game_username_${userId}`)
        .setLabel('Set in-game name')
        .setStyle(ButtonStyle.Success)
    );
    return interaction.reply({
      content: `**In-game name required**\n\nSet your in-game name before recording leave. Use the button below.`,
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
      .setPlaceholder('Choose leave duration')
      .addOptions(options)
  );

  const buttonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_vacation_submit_public_none_${userId}`)
      .setLabel('Post with public reason')
      .setStyle(ButtonStyle.Success)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`btn_vacation_submit_private_none_${userId}`)
      .setLabel('Post with private reason')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(true)
  );

  await interaction.reply({
    content: `**Record leave**\n\n1. Choose how long you will be away. The return date is shown.\n2. Choose whether your reason is public (shown in the leave channel) or private (leaders only).\n\nSelected duration: **None**`,
    components: [selectRow, buttonRow],
    flags: MessageFlags.Ephemeral
  });
}
