import _discordPkg from 'discord.js';
const { SlashCommandBuilder, MessageFlags } = _discordPkg;
import { createEvent, updateEvent } from '../database/eventsDb.js';
import { buildEventEmbed, buildEventComponents } from '../services/eventSyncService.js';
import crypto from 'crypto';

export const data = new SlashCommandBuilder()
  .setName('giveaway')
  .setDescription('Create and manage giveaways')
  .addSubcommand(sub =>
    sub.setName('create')
      .setDescription('Create a giveaway')
      .addStringOption(opt => opt.setName('title').setDescription('Giveaway title').setRequired(true))
      .addStringOption(opt => opt.setName('reward').setDescription('Prize/Reward description').setRequired(true))
      .addIntegerOption(opt => opt.setName('winner_count').setDescription('Number of winners (default: 1)').setRequired(false))
      .addStringOption(opt => opt.setName('description').setDescription('Giveaway details/rules').setRequired(false))
      .addIntegerOption(opt => opt.setName('hours').setDescription('Hours until the draw; people can enter until then (default: 24)').setMinValue(1).setMaxValue(720).setRequired(false))
  );

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'create') {
    // Reserve 10 chars for the "Giveaway: " embed title prefix.
    const title = String(interaction.options.getString('title') || '').slice(0, 246);
    const reward = interaction.options.getString('reward');
    const winnerCount = interaction.options.getInteger('winner_count') || 1;
    const description = String(interaction.options.getString('description') || 'Select Enter giveaway below to enter.').slice(0, 4096);

    const eventId = crypto.randomUUID();
    // The website closes entries at the start time. Starting "now" closed them at once.
    const startTime = Date.now() + (interaction.options.getInteger('hours') || 24) * 3600000;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    createEvent({
      id: eventId,
      guild_id: interaction.guild.id,
      channel_id: interaction.channel.id,
      title: title,
      description: description,
      timestamp: startTime,
      start_time: startTime,
      leader_id: interaction.user.id,
      status: 'published',
      event_type: 'giveaway',
      reward: reward,
      winner_count: Math.max(1, winnerCount)
    });

    try {
      const embed = await buildEventEmbed(eventId, interaction.guild);
      const components = await buildEventComponents(eventId, interaction.guild);
      const sentMsg = await interaction.channel.send({ embeds: [embed], components: components });
      updateEvent(eventId, { message_id: sentMsg.id });
    } catch (err) {
      // Without its message nobody could join it, but it would show as open on the website.
      console.error('[Events] Could not post the new event:', err.message);
      updateEvent(eventId, { status: 'cancelled' });
      return interaction.editReply({ content: 'I could not post in this channel. Check that I may send messages and embeds here, then try again.' });
    }

    return interaction.editReply({ content: '**Giveaway posted to this channel.**' });
  }
}
