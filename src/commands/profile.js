import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { getProfile, hasProfile, saveProfile } from '../database/db.js';
import { createNameplateEmbed } from '../utils/nameplate.js';
import { dashboardUrl } from '../utils/dashboardLinks.js';

export const data = new SlashCommandBuilder()
  .setName('profile')
  .setDescription('View a player\'s Wanderer Nameplate')
  .addUserOption(option =>
    option.setName('member')
      .setDescription('Select a guild member to view (defaults to yourself)')
      .setRequired(false)
  );









export function getProfileComponents(userId, onLeave = false, isSelf = true, isReg = true) {


  if (!isSelf && !isReg) {
    return [];
  }

  const profile = getProfile(userId);
  const hasIgn = profile.game_username && profile.game_username.trim().length > 0;

  const row = new ActionRowBuilder();

  if (!hasIgn) {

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


  const helpRow = new ActionRowBuilder()
    .addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_help_${userId}`)
        .setLabel('❓ Help — View All Commands')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setLabel('👤 Open My Profile')
        .setStyle(ButtonStyle.Link)
        .setURL(dashboardUrl('user-profile'))
    );


  if (isSelf) {
    const hasUid = profile.game_uid && /^\d{10}$/.test(profile.game_uid);
    helpRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_edit_game_uid_${userId}`)
        .setLabel(hasUid ? '🪪 Edit UID' : '🪪 Set UID')
        .setStyle(ButtonStyle.Success)
    );
  }

  return [row, helpRow];
}

export async function execute(interaction) {
  await interaction.deferReply();

  const targetUser = interaction.options.getUser('member') || interaction.user;

  const isSelf = targetUser.id === interaction.user.id;
  const isReg = hasProfile(targetUser.id);
  const profile = getProfile(targetUser.id);


  if (isReg && !profile.username) {
    profile.username = targetUser.username;
    saveProfile(targetUser.id, { username: targetUser.username }, targetUser.username);
  }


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


  if (isSelf) {
    saveProfile(targetUser.id, {
      last_message_id: replyMsg.id,
      last_channel_id: interaction.channelId
    }, targetUser.username);
  }
}
