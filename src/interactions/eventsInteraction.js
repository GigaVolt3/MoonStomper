import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder, StringSelectMenuBuilder  } = _discordPkg;
import { getEvent, updateEvent, upsertParticipant, getParticipants, saveTemplate, getTemplate } from '../database/eventsDb.js';

export async function handleEventWizardSelect(interaction) {
  // customId: event_wizard_<uuid>
  const eventId = interaction.customId.slice('event_wizard_'.length);
  const selected = interaction.values[0];

  const event = getEvent(eventId);
  if (!event || event.leader_id !== interaction.user.id) {
    return interaction.reply({ content: '❌ You cannot edit this event.', ephemeral: true });
  }

  if (selected === 'title') {
    const modal = new ModalBuilder()
      .setCustomId(`event_modal_title_${eventId}`)
      .setTitle('Edit Event Title');
    
    const input = new TextInputBuilder()
      .setCustomId('title_input')
      .setLabel('Title')
      .setStyle(TextInputStyle.Short)
      .setValue(event.title || '')
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (selected === 'description') {
    const modal = new ModalBuilder()
      .setCustomId(`event_modal_desc_${eventId}`)
      .setTitle('Edit Event Description');
    
    const input = new TextInputBuilder()
      .setCustomId('desc_input')
      .setLabel('Description')
      .setStyle(TextInputStyle.Paragraph)
      .setValue(event.description || '')
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (selected === 'time') {
    const modal = new ModalBuilder()
      .setCustomId(`event_modal_time_${eventId}`)
      .setTitle('Edit Event Date & Time');
    
    const input = new TextInputBuilder()
      .setCustomId('time_input')
      .setLabel('Date & Time (YYYY-MM-DD HH:MM)')
      .setPlaceholder('e.g. 2026-07-10 18:00')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  } else if (selected === 'roles') {
    const modal = new ModalBuilder()
      .setCustomId(`event_modal_roles_${eventId}`)
      .setTitle('Define Custom Roles');
    
    const input = new TextInputBuilder()
      .setCustomId('roles_input')
      .setLabel('Roles (comma separated)')
      .setPlaceholder('e.g. Tank, Healer, Ranged DPS, Melee DPS')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
  }
}

export async function handleEventModal(interaction) {
  // customId format: event_modal_<type>_<uuid>
  // e.g. event_modal_title_550e8400-e29b-41d4-a716-446655440000
  const withoutPrefix = interaction.customId.slice('event_modal_'.length); // 'title_<uuid>'
  const firstUnderscoreIdx = withoutPrefix.indexOf('_');
  const type = withoutPrefix.slice(0, firstUnderscoreIdx);    // 'title' | 'desc' | 'time'
  const eventId = withoutPrefix.slice(firstUnderscoreIdx + 1); // full UUID

  const event = getEvent(eventId);
  if (!event || event.leader_id !== interaction.user.id) {
    return interaction.reply({ content: '❌ You cannot edit this event.', ephemeral: true });
  }

  const updates = {};
  if (type === 'title') {
    updates.title = interaction.fields.getTextInputValue('title_input');
  } else if (type === 'desc') {
    updates.description = interaction.fields.getTextInputValue('desc_input');
  } else if (type === 'time') {
    const timeInput = interaction.fields.getTextInputValue('time_input');
    // basic parsing
    const parsed = new Date(timeInput);
    if (!isNaN(parsed.getTime())) {
      updates.timestamp = parsed.getTime();
    }
  } else if (type === 'roles') {
    const rolesStr = interaction.fields.getTextInputValue('roles_input');
    const rolesArr = rolesStr.split(',').map(r => r.trim()).filter(r => r.length > 0);
    if (rolesArr.length > 0) {
      const templateId = `evt_tpl_${eventId}`;
      saveTemplate({
        id: templateId,
        guild_id: interaction.guildId || 'global',
        name: `Custom Event Template`,
        roles: rolesArr.map(r => ({ name: r, max: 0 })),
        layout_config: {},
        created_by: interaction.user.id
      });
      updates.template_id = templateId;
    }
  }

  if (Object.keys(updates).length > 0) {
    updateEvent(eventId, updates);
  }

  // After modal submit, we can't call interaction.update() — use reply instead
  await refreshWizardAfterModal(interaction, eventId);
}

async function refreshWizardAfterModal(interaction, eventId) {
  const event = getEvent(eventId);
  if (!event) return;

  const embed = new EmbedBuilder()
    .setTitle('Event Creation Wizard')
    .setDescription('Select an option from the menu below to configure your event. Click **Publish** when done.')
    .addFields(
      { name: 'Title', value: event.title, inline: true },
      { name: 'Date & Time', value: `<t:${Math.floor(event.timestamp/1000)}:F>`, inline: true },
      { name: 'Description', value: event.description || 'No description provided.' }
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

  // Use update() to modify the original ephemeral wizard message
  await interaction.update({ embeds: [embed], components: [row1, row2] }).catch(() => null);
}

export async function handleEventButton(interaction) {
  const customId = interaction.customId;

  if (customId.startsWith('event_publish_')) {
    const eventId = customId.slice('event_publish_'.length); // full UUID
    const event = getEvent(eventId);
    if (!event) return interaction.reply({ content: '❌ Event not found.', ephemeral: true });

    updateEvent(eventId, { status: 'published' });

    const embed = buildEventEmbed(eventId);
    const row = buildEventButtons(eventId);

    await interaction.channel.send({ embeds: [embed], components: [row] });
    await interaction.update({ content: '✅ Event published!', embeds: [], components: [] });
  } else if (customId.startsWith('event_cancel_')) {
    const eventId = customId.slice('event_cancel_'.length); // full UUID
    updateEvent(eventId, { status: 'cancelled' });
    await interaction.update({ content: '❌ Event creation cancelled.', embeds: [], components: [] });
  } else if (customId.startsWith('event_signup_')) {
    // format: event_signup_<status>_<uuid> — UUID contains hyphens, so slice after 3rd underscore
    const prefix = 'event_signup_';
    const remainder = customId.slice(prefix.length); // e.g. 'accepted_some-uuid-here'
    const underscoreIdx = remainder.indexOf('_');
    const status = remainder.slice(0, underscoreIdx); // 'accepted'
    const eventId = remainder.slice(underscoreIdx + 1); // full UUID

    upsertParticipant({
      event_id: eventId,
      user_id: interaction.user.id,
      username: interaction.user.displayName || interaction.user.username,
      status: status
    });

    // Refresh embed
    const embed = buildEventEmbed(eventId);
    await interaction.update({ embeds: [embed] });
  }
}

export async function handleEventSignupSelect(interaction) {
  const eventId = interaction.customId.slice('event_signup_select_'.length);
  const selected = interaction.values[0];

  let status = selected;
  let role_selected = null;
  if (selected.startsWith('accepted_')) {
    status = 'accepted';
    role_selected = selected.slice('accepted_'.length);
  }

  upsertParticipant({
    event_id: eventId,
    user_id: interaction.user.id,
    username: interaction.user.displayName || interaction.user.username,
    status: status,
    role_selected: role_selected
  });

  const embed = buildEventEmbed(eventId);
  await interaction.update({ embeds: [embed] });
}

function buildEventEmbed(eventId) {
  const event = getEvent(eventId);
  const participants = getParticipants(eventId);

  const embed = new EmbedBuilder()
    .setTitle(event.title)
    .setDescription(event.description || '*No description*')
    .setColor('#5865F2')
    .setFooter({ text: `Event ID: ${eventId}` });

  embed.addFields({ name: '📅 Date & Time', value: `<t:${Math.floor(event.timestamp/1000)}:F>\n<t:${Math.floor(event.timestamp/1000)}:R>`, inline: false });

  if (event.template_id) {
    const template = getTemplate(event.template_id);
    if (template && template.roles) {
      for (const role of template.roles) {
        const roleParticipants = participants.filter(p => p.status === 'accepted' && p.role_selected === role.name);
        const name = role.max > 0 ? `${role.name} (${roleParticipants.length}/${role.max})` : `${role.name} (${roleParticipants.length})`;
        const value = roleParticipants.length > 0 ? roleParticipants.map(p => `✅ ${p.username}`).join('\n') : '*None*';
        embed.addFields({ name, value, inline: true });
      }
    }
  } else {
    const accepted = participants.filter(p => p.status === 'accepted');
    let acceptedStr = accepted.length > 0 ? accepted.map(p => `✅ ${p.username}`).join('\n') : '*None*';
    embed.addFields({ name: `Accepted (${accepted.length})`, value: acceptedStr, inline: true });
  }

  const tentative = participants.filter(p => p.status === 'tentative');
  const late = participants.filter(p => p.status === 'late');
  const absent = participants.filter(p => p.status === 'absent');

  embed.addFields(
    { name: `Tentative (${tentative.length})`, value: tentative.length > 0 ? tentative.map(p => `❔ ${p.username}`).join('\n') : '*None*', inline: true },
    { name: `Late (${late.length})`, value: late.length > 0 ? late.map(p => `⏰ ${p.username}`).join('\n') : '*None*', inline: true },
    { name: `Absent (${absent.length})`, value: absent.length > 0 ? absent.map(p => `❌ ${p.username}`).join('\n') : '*None*', inline: false }
  );

  return embed;
}

function buildEventButtons(eventId) {
  const event = getEvent(eventId);
  
  if (event.template_id) {
    const template = getTemplate(event.template_id);
    if (template && template.roles && template.roles.length > 0) {
      const selectMenu = new StringSelectMenuBuilder()
        .setCustomId(`event_signup_select_${eventId}`)
        .setPlaceholder('Select your role to sign up...')
        .addOptions(
          ...template.roles.map((r, i) => ({ label: r.name, value: `accepted_${r.name}`, emoji: '✅' })).slice(0, 22),
          { label: 'Tentative', value: 'tentative', emoji: '❔' },
          { label: 'Late', value: 'late', emoji: '⏰' },
          { label: 'Decline / Absent', value: 'absent', emoji: '❌' }
        );
      return new ActionRowBuilder().addComponents(selectMenu);
    }
  }

  const btnAccept = new ButtonBuilder()
    .setCustomId(`event_signup_accepted_${eventId}`)
    .setLabel('Accept')
    .setStyle(ButtonStyle.Success)
    .setEmoji('✅');
    
  const btnTentative = new ButtonBuilder()
    .setCustomId(`event_signup_tentative_${eventId}`)
    .setLabel('Tentative')
    .setStyle(ButtonStyle.Secondary)
    .setEmoji('❔');
    
  const btnLate = new ButtonBuilder()
    .setCustomId(`event_signup_late_${eventId}`)
    .setLabel('Late')
    .setStyle(ButtonStyle.Primary)
    .setEmoji('⏰');
    
  const btnAbsent = new ButtonBuilder()
    .setCustomId(`event_signup_absent_${eventId}`)
    .setLabel('Decline')
    .setStyle(ButtonStyle.Danger)
    .setEmoji('❌');

  return new ActionRowBuilder().addComponents(btnAccept, btnTentative, btnLate, btnAbsent);
}
