import _discordPkg from 'discord.js';
const { MessageFlags, PermissionFlagsBits } = _discordPkg;
import { acceptReport, withdrawReport, getReport } from '../database/guildActivityDb.js';
import { claimReward, confirmReceived, confirmPromotion } from '../database/rewardDb.js';
import { updateAnnouncementMessage } from '../services/rewardDiscordService.js';

function isRewardAdminInteraction(interaction) {
  try {
    if (interaction.guild?.ownerId === interaction.user.id) return true;
    const perms = interaction.memberPermissions;
    if (perms?.has(PermissionFlagsBits.Administrator)) return true;
    if (perms?.has(PermissionFlagsBits.ManageGuild)) return true;
    const roleNames = new Set(['leader', 'admin', 'officer', 'reward manager', 'guild leader']);
    return Boolean(interaction.member?.roles?.cache?.some((r) => roleNames.has(String(r.name).toLowerCase())));
  } catch {
    return false;
  }
}

function claimErrorMessage(err) {
  switch (err.code) {
    case 'NOT_ELIGIBLE': {
      const results = err.evaluation?.results || [];
      const detail = results.map((r) => `${r.field} ${r.op} ${r.expected} (you: ${r.actual ?? 'no data'})`).join('\n');
      return `You are not eligible for this reward yet.\n${detail}`;
    }
    case 'NOT_GUILD_MEMBER':
      return 'A guild leader must accept you as a guild member before you can reserve rewards. Request membership on the website (Guild Rewards page) or ask a leader to approve you.';
    case 'ALREADY_HAS_REWARD':
      return 'You already hold a reward in this campaign (one per player).';
    case 'ITEM_FULL':
      return 'This reward is full and has no waitlist.';
    case 'CAMPAIGN_NOT_OPEN':
      return 'This campaign is not open for reservations right now.';
    case 'CAMPAIGN_CLOSED':
      return 'This campaign has closed.';
    case 'ITEM_NOT_ACTIVE':
      return 'This reward item is not active.';
    default:
      return `Could not reserve reward: ${err.message}`;
  }
}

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

  if (customId.startsWith('reward_claim:')) {
    const [, campaignId, itemId] = customId.split(':');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const result = claimReward({
        campaignId, itemId, guildId, userId: interaction.user.id, actorId: interaction.user.id,
        bypassMembership: isRewardAdminInteraction(interaction),
      });
      const claim = result.claim;
      const text = claim.status === 'applied'
        ? 'Application received. We will confirm your slot after this week\'s points lock (Sunday 18:00 UTC).'
        : claim.status === 'reserved'
        ? `Reserved. You are slot #${claim.slot_number}. Reward is held until ${claim.reserved_expires_at ? new Date(claim.reserved_expires_at).toUTCString() : 'campaign close'}.`
        : claim.status === 'waitlisted'
          ? (claim.queue_kind === 'standby'
            ? 'Reward full. You are on standby - if a slot frees up you get next priority.'
            : 'Reward full. You are on the waitlist - you will be promoted if a slot frees up.')
          : `Claim status: ${claim.status}`;
      await interaction.editReply(text);
      updateAnnouncementMessage(interaction.client, campaignId, guildId).catch(() => {});
    } catch (err) {
      await interaction.editReply(claimErrorMessage(err)).catch(() => {});
    }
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
