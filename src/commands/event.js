import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder  } = _discordPkg;
import { createEvent, updateEvent } from '../database/eventsDb.js';
import crypto from 'crypto';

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
    return interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'manage') {
    const dashboardUrl = process.env.DASHBOARD_URL || 'http://localhost:3000';
    return interaction.reply({ 
      content: `Manage your events and templates here: ${dashboardUrl}/events`, 
      ephemeral: true 
    });
  }

  if (subcommand === 'create') {
    // Initiate Event Wizard
    const eventId = crypto.randomUUID();
    
    // Create a draft event in DB
    createEvent({
      id: eventId,
      guild_id: interaction.guild.id,
      channel_id: interaction.channel.id,
      title: 'New Event',
      description: 'No description provided.',
      timestamp: Date.now() + 86400000, // +1 day default
      leader_id: interaction.user.id,
      status: 'draft'
    });

    const embed = new EmbedBuilder()
      .setTitle('Event Creation Wizard')
      .setDescription('Select an option from the menu below to configure your event. Click **Publish** when done.')
      .addFields(
        { name: 'Title', value: 'New Event', inline: true },
        { name: 'Date & Time', value: `<t:${Math.floor((Date.now() + 86400000)/1000)}:F>`, inline: true },
        { name: 'Description', value: 'No description provided.' }
      )
      .setColor('#0099ff');

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(`event_wizard_${eventId}`)
      .setPlaceholder('Select a field to edit...')
      .addOptions([
        { label: 'Title', description: 'Set the event title', value: 'title', emoji: '📝' },
        { label: 'Description', description: 'Set the event description', value: 'description', emoji: '🗒️' },
        { label: 'Date & Time', description: 'Set when the event occurs', value: 'time', emoji: '⏰' },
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
