import _discordPkg from 'discord.js';
const { MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle } = _discordPkg;
import { acceptReport, withdrawReport, getReport } from '../database/guildActivityDb.js';
import { confirmReceived, confirmPromotion } from '../database/rewardDb.js';
import { updateAnnouncementMessage, rewardsRegisterUrl } from '../services/rewardDiscordService.js';

export async function handleRewardInteraction(interaction) {
  const customId = interaction.customId || '';
  const guildId = interaction.guildId || interaction.guild?.id;
  if (!guildId) return false;

  if (customId.startsWith('ga_confirm:')) {
    const reportId = customId.slice('ga_confirm:'.length);
    const report = getReport(reportId, guildId);
    if (!report) {
      await interaction.reply({ content: 'Report not found.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    if (String(report.submitted_by) !== String(interaction.user.id)) {
      await interaction.reply({ content: 'Only the submitter can confirm this screenshot.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    try {
      acceptReport(reportId, guildId, interaction.user.id, 'player');
      await interaction.update({
        content: `Screenshot confirmed and added to this week's guild data. Report \`${reportId.slice(0, 8)}\``,
        components: [],
      });
    } catch (err) {
      await interaction.reply({ content: `Could not confirm: ${err.message}`, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    return true;
  }

  if (customId.startsWith('ga_discard:')) {
    const reportId = customId.slice('ga_discard:'.length);
    try {
      withdrawReport(reportId, guildId, interaction.user.id, { isAdmin: false, reason: 'discarded at preview' });
      await interaction.update({ content: 'Screenshot discarded. Nothing was added to guild data.', components: [] });
    } catch (err) {
      await interaction.reply({ content: `Could not discard: ${err.message}`, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    return true;
  }

  // Old announcement posts carried per-reward Apply buttons that claimed
  // directly in Discord, with no screenshot to verify. Registration now
  // happens on the website (upload + OCR), so redirect late clicks there
  // instead of reserving unverified.
  if (customId.startsWith('reward_claim:')) {
    const url = rewardsRegisterUrl();
    const payload = {
      content: 'Registration happens on the website now: sign in, open Guild Rewards, upload your guild screenshot (OCR reads your points and verifies you), then pick your reward there.',
      flags: MessageFlags.Ephemeral,
    };
    if (url) {
      payload.components = [new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setLabel('Register on website (upload screenshot)')
          .setStyle(ButtonStyle.Link)
          .setURL(url),
      )];
    }
    await interaction.reply(payload).catch(() => {});
    return true;
  }

  if (customId.startsWith('reward_promote_confirm:')) {
    const claimId = customId.slice('reward_promote_confirm:'.length);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const claim = confirmPromotion(claimId, guildId, interaction.user.id);
      await interaction.editReply(`Promotion confirmed. Slot #${claim.slot_number} is reserved for you.`);
      updateAnnouncementMessage(interaction.client, claim.campaign_id, guildId).catch(() => {});
    } catch (err) {
      await interaction.editReply(`Could not confirm promotion: ${err.message}`).catch(() => {});
    }
    return true;
  }

  if (customId.startsWith('reward_received:')) {
    const claimId = customId.slice('reward_received:'.length);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const claim = confirmReceived(claimId, guildId, interaction.user.id);
      await interaction.editReply('Marked as received. Thank you!');
      updateAnnouncementMessage(interaction.client, claim.campaign_id, guildId).catch(() => {});
    } catch (err) {
      await interaction.editReply(`Could not confirm receipt: ${err.message}`).catch(() => {});
    }
    return true;
  }

  return false;
}
