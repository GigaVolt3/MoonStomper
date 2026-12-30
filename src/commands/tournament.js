import _discordPkg from 'discord.js';
const { SlashCommandBuilder, MessageFlags } = _discordPkg;
import { isBotOwner } from '../utils/constants.js';
import { createEvent, getEvent, updateEvent, addTournamentJudge, removeTournamentJudge } from '../database/eventsDb.js';
import { buildEventEmbed, buildEventComponents, syncEventDiscordEmbed } from '../services/eventSyncService.js';
import crypto from 'crypto';

export const data = new SlashCommandBuilder()
  .setName('tournament')
  .setDescription('Create and manage tournaments')
  .addSubcommand(sub =>
    sub.setName('create')
      .setDescription('Create a new tournament (1v1, 1v1v1, 3v3)')
      .addStringOption(opt => opt.setName('title').setDescription('Tournament title').setRequired(true))
      .addStringOption(opt => opt.setName('format').setDescription('Tournament format').setRequired(true).addChoices(
        { name: '1v1 (Pairs)', value: '1v1' },
        { name: '1v1v1 (3-way FFA)', value: '1v1v1' },
        { name: '3v3 (Teams of 3)', value: '3v3' }
      ))
      .addStringOption(opt => opt.setName('reward').setDescription('Prize/Reward description').setRequired(false))
      .addStringOption(opt => opt.setName('description').setDescription('Tournament details/rules').setRequired(false))
      .addStringOption(opt => opt.setName('team_mode').setDescription('3v3 only: fixed teams register together, random redraws teams every round').setRequired(false).addChoices(
        { name: 'Fixed teams (register as team)', value: 'fixed' },
        { name: 'Random teams (redrawn each round)', value: 'random' }
      ))
      .addIntegerOption(opt => opt.setName('hours').setDescription('Hours until it starts; people can register until then (default: 24)').setMinValue(1).setMaxValue(720).setRequired(false))
  )
  .addSubcommand(sub =>
    sub.setName('judge')
      .setDescription('Assign or remove a tournament judge')
      .addStringOption(opt => opt.setName('action').setDescription('Add or remove judge').setRequired(true).addChoices(
        { name: 'Add Judge', value: 'add' },
        { name: 'Remove Judge', value: 'remove' }
      ))
      .addUserOption(opt => opt.setName('user').setDescription('Target member').setRequired(true))
      .addStringOption(opt => opt.setName('event_id').setDescription('Tournament Event ID').setRequired(true))
  );

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'create') {
    // Reserve 20 chars for the "Tournament (1v1v1): " embed title prefix.
    const title = String(interaction.options.getString('title') || '').slice(0, 236);
    const format = interaction.options.getString('format');
    const reward = interaction.options.getString('reward') || null;
    const description = String(interaction.options.getString('description') || 'Click ⚔️ Register Tournament below to join!').slice(0, 4096);
    const teamMode = format === '3v3' && interaction.options.getString('team_mode') === 'fixed' ? 'fixed' : 'random';

    const eventId = crypto.randomUUID();
    // The website closes sign-ups at the start time. Starting "now" closed them at once.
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
      event_type: 'tournament',
      reward: reward,
      tournament_format: format,
      team_mode: teamMode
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

    return interaction.editReply({ content: `**${format} tournament posted.**${format === '3v3' ? ` Team mode: **${teamMode === 'fixed' ? 'Fixed — register with your team name' : 'Random — teams redrawn every round'}**.` : ''}` });
  }

  if (subcommand === 'judge') {
    const action = interaction.options.getString('action');
    const targetUser = interaction.options.getUser('user');
    const eventId = interaction.options.getString('event_id');

    const event = getEvent(eventId);
    if (!event || event.event_type !== 'tournament' || event.guild_id !== interaction.guild?.id) {
      return interaction.reply({ content: 'Tournament event not found.', flags: MessageFlags.Ephemeral });
    }

    if (event.leader_id !== interaction.user.id && !interaction.member.permissions.has('ManageGuild') && !isBotOwner(interaction.user.id)) {
      return interaction.reply({ content: 'Only the event creator or server admins can assign judges.', flags: MessageFlags.Ephemeral });
    }

    if (action === 'add') {
      addTournamentJudge(eventId, targetUser.id, interaction.user.id);
      syncEventDiscordEmbed(interaction.client, eventId).catch(() => null);
      return interaction.reply({ content: `Added <@${targetUser.id}> as a judge for **${event.title}**.`, flags: MessageFlags.Ephemeral });
    } else {
      removeTournamentJudge(eventId, targetUser.id);
      syncEventDiscordEmbed(interaction.client, eventId).catch(() => null);
      return interaction.reply({ content: `Removed <@${targetUser.id}> as a judge for **${event.title}**.`, flags: MessageFlags.Ephemeral });
    }
  }
}
