import _discordPkg from 'discord.js';
const { SlashCommandBuilder, MessageFlags } = _discordPkg;
import { createEvent, updateEvent } from '../database/eventsDb.js';
import { buildEventEmbed, buildEventComponents } from '../services/eventSyncService.js';
import crypto from 'crypto';

export const data = new SlashCommandBuilder()
  .setName('giveaway')
  .setDescription('Create and manage giveaway events (Open to all members)')
  .addSubcommand(sub =>
    sub.setName('create')
      .setDescription('Create a new random winner giveaway')
      .addStringOption(opt => opt.setName('title').setDescription('Giveaway title').setRequired(true))
      .addStringOption(opt => opt.setName('reward').setDescription('Prize/Reward description').setRequired(true))
      .addIntegerOption(opt => opt.setName('winner_count').setDescription('Number of winners (default: 1)').setRequired(false))
      .addStringOption(opt => opt.setName('description').setDescription('Giveaway details/rules').setRequired(false))
  );

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: '❌ This command can only be used in a server.', flags: MessageFlags.Ephemeral });
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'create') {
    const title = interaction.options.getString('title');
    const reward = interaction.options.getString('reward');
    const winnerCount = interaction.options.getInteger('winner_count') || 1;
    const description = interaction.options.getString('description') || 'Click 🎉 Enter Giveaway below to enter!';

    const eventId = crypto.randomUUID();
    const startTime = Date.now();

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

    const embed = await buildEventEmbed(eventId, interaction.guild);
    const components = await buildEventComponents(eventId, interaction.guild);

    const sentMsg = await interaction.channel.send({ embeds: [embed], components: components });
    if (sentMsg) {
      updateEvent(eventId, { message_id: sentMsg.id });
    }

    return interaction.reply({ content: '🎉 **Giveaway created and published successfully to this channel!**', flags: MessageFlags.Ephemeral });
  }
}
