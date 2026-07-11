import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { getProfile, hasProfile, saveProfile } from '../database/db.js';
import { createNameplateEmbed } from '../utils/nameplate.js';

export const data = new SlashCommandBuilder()
  .setName('profile')
  .setDescription('View a player\'s Wanderer Nameplate')
  .addUserOption(option =>
    option.setName('member')
      .setDescription('Select a guild member to view (defaults to yourself)')
      .setRequired(false)
  );

/**
 * Generates the ActionRow with buttons for updating nameplates.
 *
 * @param {string}  userId   - The profile owner's user ID.
 * @param {boolean} onLeave  - Whether the user is currently on leave.
 * @param {boolean} isSelf   - Whether the viewer is the profile owner.
 * @param {boolean} isReg    - Whether the profile is registered.
 */
export function getProfileComponents(userId, onLeave = false, isSelf = true, isReg = true) {
  // Feature J: If viewing someone else's unregistered profile, show no buttons.
  // There is nothing for a viewer to do, and the owner hasn't set anything up yet.
  if (!isSelf && !isReg) {
    return [];
  }

  const profile = getProfile(userId);
  const hasIgn = profile.game_username && profile.game_username.trim().length > 0;

  const row = new ActionRowBuilder();

  if (!hasIgn) {
    // Setting IGN is the first part: Set IGN is enabled and placed first, others are disabled
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_edit_game_username_${userId}`)
        .setLabel('🎮 Set IGN')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`btn_loadout_${userId}`)
        .setLabel('🔄 Update Loadout')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`btn_inner_ways_${userId}`)
        .setLabel('📑 Modify Inner Ways')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`btn_manage_profile_${userId}`)
        .setLabel('👥 Manage Profile')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`btn_leave_${userId}`)
        .setLabel('📅 File Leave')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(true)
    );
  } else {
    // Regular active buttons when IGN is set
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_loadout_${userId}`)
        .setLabel('🔄 Update Loadout')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`btn_inner_ways_${userId}`)
        .setLabel('📑 Modify Inner Ways')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`btn_manage_profile_${userId}`)
        .setLabel('👥 Manage Profile')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`btn_edit_game_username_${userId}`)
        .setLabel('🎮 Edit IGN')
        .setStyle(ButtonStyle.Success)
    );

    if (onLeave) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_return_leave_${userId}`)
          .setLabel('☀️ Return from Leave')
          .setStyle(ButtonStyle.Success)
      );
    } else {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`btn_leave_${userId}`)
          .setLabel('📅 File Leave')
          .setStyle(ButtonStyle.Danger)
      );
    }
  }

  // Second row: Help button (always shown when buttons are visible)
  const helpRow = new ActionRowBuilder()
    .addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_help_${userId}`)
        .setLabel('❓ Help — View All Commands')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setLabel('🌐 Open Dashboard')
        .setStyle(ButtonStyle.Link)
        .setURL((process.env.DASHBOARD_URL || 'https://moonstomper.wisp.uno') + '/#user-profile')
    );

  return [row, helpRow];
}

export async function execute(interaction) {
  await interaction.deferReply();

  const targetUser = interaction.options.getUser('member') || interaction.user;

  const isSelf = targetUser.id === interaction.user.id;
  const isReg = hasProfile(targetUser.id);
  const profile = getProfile(targetUser.id);

  // Autofetch username if missing
  if (isReg && !profile.username) {
    profile.username = targetUser.username;
    saveProfile(targetUser.id, { username: targetUser.username }, targetUser.username);
  }

  // Sync member roles if in guild
  const targetMember = interaction.guild ? await interaction.guild.members.fetch(targetUser.id).catch(() => null) : null;
  if (targetMember && isReg && profile.loadout) {
    const { syncMemberRoles } = await import('../utils/roles.js');
    await syncMemberRoles(targetMember, profile.loadout.primary || 'Strategic Sword', profile.loadout.secondary || 'None').catch(err => console.error("Role sync failed:", err));
  }

  const embed = createNameplateEmbed(profile, targetUser, isReg, isSelf);
  const components = getProfileComponents(targetUser.id, profile.leave_status?.on_leave, isSelf, isReg);

  const replyMsg = await interaction.editReply({
    embeds: [embed],
    components: components
  });

  // Save last message reference to support background updates only if viewing own profile
  if (isSelf) {
    saveProfile(targetUser.id, {
      last_message_id: replyMsg.id,
      last_channel_id: interaction.channelId
    }, targetUser.username);
  }
}
