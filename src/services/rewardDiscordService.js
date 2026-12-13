import _discordPkg from 'discord.js';
import { db } from '../database/memoryDb.js';
import { markTableDirty } from '../database/githubDbSync.js';
import {
  getCampaign,
  listRewardItems,
  getCampaignCounters,
  listClaims,
} from '../database/rewardDb.js';

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = _discordPkg;

const SLOT_STATUSES = ['reserved', 'pending_confirmation', 'distributed', 'received'];

export function criteriaSummary(criteria) {
  if (!criteria?.conditions?.length) return 'No criteria set';
  const parts = criteria.conditions.map((c) => {
    const field = String(c.field).replace(/_/g, ' ');
    const value = Array.isArray(c.value) ? c.value.join(', ') : c.value;
    return `${field} ${c.op} ${value}`;
  });
  return parts.join(criteria.logic === 'OR' ? ' OR ' : ' AND ');
}

function slotCount(counts) {
  return SLOT_STATUSES.reduce((s, st) => s + (counts?.[st] || 0), 0);
}

function progressBar(filled, total) {
  if (!total || total > 20) return `${filled}/${total}`;
  return '▰'.repeat(Math.min(filled, total)) + '▱'.repeat(Math.max(0, total - filled)) + ` ${filled}/${total}`;
}

export function buildAnnouncementPayload({ campaign, perItem }) {
  const embed = new EmbedBuilder()
    .setTitle(String(campaign.title || 'Guild Rewards').slice(0, 256))
    .setColor(0x5865F2)
    .setFooter({ text: `Guild Rewards • Week ${campaign.week_key} • ${campaign.status}` })
    .setTimestamp(campaign.opens_at ? new Date(campaign.opens_at) : new Date());
  if (campaign.description) embed.setDescription(String(campaign.description).slice(0, 4096));

  for (const entry of perItem || []) {
    const item = entry.item;
    const filled = slotCount(entry.counts);
    const lines = [
      criteriaSummary(item.criteria),
      progressBar(filled, item.quantity),
    ];
    const names = (entry.reservedNames || []).slice(0, 10);
    if (names.length) {
      lines.push(names.map((n) => `\`${n.ign}\` (${n.status})`).join(', '));
      if ((entry.reservedNames || []).length > 10) lines.push(`+${entry.reservedNames.length - 10} more`);
    }
    if (entry.counts?.waitlisted) lines.push(`Waitlist/standby: ${entry.counts.waitlisted}`);
    embed.addFields({
      name: `${String(item.name).slice(0, 240)} — ${filled}/${item.quantity}`,
      value: lines.join('\n').slice(0, 1024),
      inline: false,
    });
  }
  if (!perItem?.length) {
    embed.addFields({ name: 'No reward items yet', value: 'An admin can add rewards with /reward add-item or the dashboard.', inline: false });
  }

  const components = [];
  const activeItems = (perItem || []).map((e) => e.item).filter((i) => i.status === 'active').slice(0, 5);
  if (campaign.status === 'open' && activeItems.length) {
    const row = new ActionRowBuilder();
    for (const item of activeItems) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`reward_claim:${campaign.id}:${item.id}`)
          .setLabel(`Apply: ${String(item.name).slice(0, 65)}`)
          .setStyle(ButtonStyle.Primary),
      );
    }
    components.push(row);
  }
  return { embeds: [embed], components };
}

export function buildAnnouncementPayloadForCampaign(campaignId, guildId) {
  const campaign = getCampaign(campaignId, guildId);
  if (!campaign) return null;
  const counters = getCampaignCounters(campaignId, guildId);
  const perItem = counters.items.map(({ item, counts }) => {
    const claims = listClaims(campaignId, guildId, { itemId: item.id });
    const reservedNames = claims
      .filter((c) => SLOT_STATUSES.includes(c.status))
      .map((c) => ({ ign: c.ign_registered || c.user_id, status: c.status }));
    return { item, counts, reservedNames };
  });
  return buildAnnouncementPayload({ campaign, perItem });
}

// Owner DM for a new guild-rewards membership request. Owner only for now
// (testing); admins can be added as extra DM recipients later. The Accept and
// Reject buttons are handled by the bot interaction listener.
export function buildMembershipRequestNotice({ guildId, userId, guildName, requesterName, ign }) {
  const clean = (value, max) => String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
  const guild = clean(guildName, 100) || 'your guild';
  const who = clean(requesterName, 80) || 'A player';
  const gameName = clean(ign, 60);
  const lines = [
    `**New guild membership request for ${guild}**`,
    `${who}${gameName ? ` (IGN: ${gameName})` : ''} asked to join this guild for rewards.`,
    'Accept or reject with the buttons below.',
  ];
  const payload = { content: lines.join('\n').slice(0, 1900) };
  if (guildId && userId) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`membership_review:${guildId}:${userId}:accept`)
        .setLabel('Accept')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`membership_review:${guildId}:${userId}:reject`)
        .setLabel('Reject')
        .setStyle(ButtonStyle.Danger),
    );
    payload.components = [row];
  }
  return payload;
}

export function recordAnnouncementMessage(campaignId, guildId, channelId, messageId) {
  db.prepare('UPDATE reward_campaigns SET channel_id = ?, message_id = ?, updated_at = ? WHERE id = ? AND guild_id = ?')
    .run(channelId, messageId, Date.now(), campaignId, guildId);
  try { markTableDirty('reward_campaigns'); } catch {}
}

export async function updateAnnouncementMessage(client, campaignId, guildId) {
  try {
    const campaign = getCampaign(campaignId, guildId);
    if (!campaign?.channel_id || !campaign?.message_id || !client) return false;
    const channel = await client.channels.fetch(campaign.channel_id).catch(() => null);
    if (!channel?.isTextBased()) return false;
    const message = await channel.messages.fetch(campaign.message_id).catch(() => null);
    if (!message) return false;
    const payload = buildAnnouncementPayloadForCampaign(campaignId, guildId);
    if (!payload) return false;
    await message.edit(payload);
    return true;
  } catch {
    return false;
  }
}

export { listRewardItems };
