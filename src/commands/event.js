import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder, MessageFlags } = _discordPkg;
import { createEvent } from '../database/eventsDb.js';
import { dashboardUrl } from '../utils/dashboardLinks.js';
import crypto from 'crypto';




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
  .setDescription('Manage events and signups')
  .addSubcommand(subcommand =>
    subcommand
      .setName('create')
      .setDescription('Create a new event using the interactive wizard')
  )
  .addSubcommand(subcommand =>
    subcommand
      .setName('manage')
      .setDescription('Get a link to manage events via the Web Dashboard')
  );

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: '❌ This command can only be used in a server.', flags: MessageFlags.Ephemeral });
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'manage') {
    const url = dashboardUrl('guild-events', { guild: interaction.guild.id });
    return interaction.reply({
      content: `🌐 Manage this server's events, custom registration fields, and templates here:\n**${url}**`,
      flags: MessageFlags.Ephemeral
    });
  }

  if (subcommand === 'create') {
    const isLeaderOrAdmin = interaction.member.permissions.has('ManageGuild') || interaction.member.roles.cache.some(r => r.name.toLowerCase() === 'leader');
    if (!isLeaderOrAdmin) {
      return interaction.reply({
        content: '❌ Standard event creation is restricted to Server Leaders and Admins. Server members can use `/giveaway create` or `/tournament create` to host community events!',
        flags: MessageFlags.Ephemeral
      });
    }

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
      flags: MessageFlags.Ephemeral
    });
  }
}
