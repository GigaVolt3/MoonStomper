import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder } = _discordPkg;
import { createEvent, getEvent, upsertParticipant } from '../database/eventsDb.js';
import { buildEventEmbed, buildEventComponents, syncEventDiscordEmbed } from '../services/eventSyncService.js';
import crypto from 'crypto';

/**
 * Formats a timestamp to UTC 24-hour format (YYYY-MM-DD HH:MM UTC)
 */
function formatUtcTime(timestamp) {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
}

export const data = new SlashCommandBuilder()
  .setName('event')
  .setDescription('Manage events, signups, and check-ins')
  .addSubcommand(subcommand =>
    subcommand
      .setName('create')
      .setDescription('Create a new event using the interactive wizard')
  )
  .addSubcommand(subcommand =>
    subcommand
      .setName('manage')
      .setDescription('Get a link to manage events via the Web Dashboard')
  )
  .addSubcommand(subcommand =>
    subcommand
      .setName('checkin')
      .setDescription('Check in to an event')
      .addStringOption(option =>
        option.setName('event_id')
          .setDescription('The ID of the event to check in for')
          .setRequired(true)
      )
  );

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'manage') {
    const dashboardUrl = process.env.DASHBOARD_URL || 'http://localhost:3000';
    return interaction.reply({ 
      content: `🌐 Manage your server events, custom registration fields, and templates here:\n**${dashboardUrl}/events**`, 
      ephemeral: true 
    });
  }

  if (subcommand === 'checkin') {
    const eventId = interaction.options.getString('event_id');
    const event = getEvent(eventId);
    if (!event || event.guild_id !== interaction.guild.id) {
      return interaction.reply({ content: '❌ Event not found or not in this server.', ephemeral: true });
    }

    upsertParticipant({
      event_id: eventId,
      user_id: interaction.user.id,
      username: interaction.user.displayName || interaction.user.username,
      status: 'accepted',
      approval_status: 'approved',
      check_in_time: Date.now()
    });

    await syncEventDiscordEmbed(interaction.client, eventId);
    return interaction.reply({ content: `✅ **Checked in!** You have successfully checked in for **${event.title}**.`, ephemeral: true });
  }

  if (subcommand === 'create') {
    const eventId = crypto.randomUUID();
    const startTime = Date.now() + 86400000;
    
    createEvent({
      id: eventId,
      guild_id: interaction.guild.id,
      channel_id: interaction.channel.id,
      title: 'New Event',
      description: 'No description provided.',
      timestamp: startTime,
      start_time: startTime,
      leader_id: interaction.user.id,
      status: 'draft'
    });

    const embed = new EmbedBuilder()
      .setTitle('Event Creation Wizard')
      .setDescription('Select an option from the menu below to configure your event. Click **Publish** when ready.')
      .addFields(
        { name: 'Title', value: 'New Event', inline: true },
        { name: 'Date & Time', value: `<t:${Math.floor(startTime / 1000)}:F> (\`${formatUtcTime(startTime)}\`)`, inline: true },
        { name: 'Description', value: 'No description provided.' }
      )
      .setColor('#0099ff');

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(`event_wizard_${eventId}`)
      .setPlaceholder('Select a field to edit...')
      .addOptions([
        { label: 'Title', description: 'Set the event title', value: 'title', emoji: '📝' },
        { label: 'Description', description: 'Set the event description', value: 'description', emoji: '🗒️' },
        { label: 'Start Time', description: 'Set start date and time UTC', value: 'time', emoji: '⏰' },
        { label: 'Active Duration (24h)', description: 'Set active duration in HH:MM (e.g. 02:00)', value: 'duration', emoji: '⏱️' },
        { label: 'Recurrence & Days', description: 'Set repeat frequency and days (e.g. Mon, Wed)', value: 'recurrence', emoji: '🔄' },
        { label: 'Mention @everyone', description: 'Toggle @everyone ping on embed posting', value: 'ping', emoji: '📢' },
        { label: 'Banner Image', description: 'Set image URL banner', value: 'banner', emoji: '🖼️' },
        { label: 'Max Participants', description: 'Set max capacity limit', value: 'capacity', emoji: '👥' },
        { label: 'Custom Roles', description: 'Define custom sign-up roles', value: 'roles', emoji: '🎭' }
      ]);

    const publishBtn = new ButtonBuilder()
      .setCustomId(`event_publish_${eventId}`)
      .setLabel('Publish Event')
      .setStyle(ButtonStyle.Success)
      .setEmoji('✅');
      
    const cancelBtn = new ButtonBuilder()
      .setCustomId(`event_cancel_${eventId}`)
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Danger)
      .setEmoji('✖️');

    const row1 = new ActionRowBuilder().addComponents(selectMenu);
    const row2 = new ActionRowBuilder().addComponents(publishBtn, cancelBtn);

    await interaction.reply({
      embeds: [embed],
      components: [row1, row2],
      ephemeral: true
    });
  }
}
