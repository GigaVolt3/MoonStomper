import _discordPkg from 'discord.js';
import { db } from '../database/memoryDb.js';
import { markTableDirty } from '../database/githubDbSync.js';
import {
  getCampaign,
  listRewardItems,
  getCampaignCounters,
  listClaims,
  listCampaigns,
} from '../database/rewardDb.js';
import { getCachedPrimaryUrl } from '../utils/instanceRegistry.js';

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = _discordPkg;

// Registrations on the website count against "left", including applied claims
// that have not been locked into a slot yet.
const REGISTERED_STATUSES = ['applied', 'reserved', 'pending_confirmation', 'waitlisted', 'distributed', 'received'];

export function criteriaSummary(criteria) {
  if (!criteria?.conditions?.length) return 'No criteria set';
  const parts = criteria.conditions.map((c) => {
    const field = String(c.field).replace(/_/g, ' ');
    const value = Array.isArray(c.value) ? c.value.join(', ') : c.value;
    return `${field} ${c.op} ${value}`;
  });
  return parts.join(criteria.logic === 'OR' ? ' OR ' : ' AND ');
}

function registeredOf(entry) {
  if (entry.registered != null) return Math.max(0, Number(entry.registered) || 0);
  return REGISTERED_STATUSES.reduce((s, st) => s + (entry.counts?.[st] || 0), 0);
}

function progressBar(filled, total) {
  if (!total || total > 20) return `${filled}/${total}`;
  return '▰'.repeat(Math.min(filled, total)) + '▱'.repeat(Math.max(0, total - filled)) + ` ${filled}/${total}`;
}

// Registration happens on the website, not in Discord: the player signs in,
// opens Guild Rewards and uploads their guild screenshot there. OCR reads
// the points from that image and verifies the player, so a Discord click
// alone can never reserve a reward without an image to verify.
export function rewardsRegisterUrl(baseUrl) {
  const base = String(baseUrl || getCachedPrimaryUrl() || '').replace(/\/+$/, '');
  return base ? `${base}/#guild-rewards` : '';
}

function remainingOf(entry) {
  if (entry.remaining != null) return Math.max(0, Number(entry.remaining) || 0);
  return Math.max(0, (Number(entry.item.quantity) || 0) - registeredOf(entry));
}

export function buildAnnouncementPayload({ campaign, perItem, registerUrl }) {
  const url = rewardsRegisterUrl(registerUrl);
  const embed = new EmbedBuilder()
    .setTitle(String(campaign.title || 'Guild Rewards').slice(0, 256))
    .setColor(0x5865F2)
    .setFooter({ text: `Guild Rewards • Week ${campaign.week_key} • ${campaign.status}` })
    .setTimestamp(campaign.opens_at ? new Date(campaign.opens_at) : new Date());
  const intro = [
    campaign.description ? String(campaign.description) : '',
    url
      ? '📸 **Register on the website** — press the button below, sign in, open Guild Rewards, upload your guild screenshot (OCR reads your points and verifies you), then pick your reward there. A Discord click alone does not register.'
      : '📸 Register on the website: sign in, open Guild Rewards, upload your guild screenshot (OCR verifies you), then pick your reward there.',
    campaign.closes_at ? `Closes <t:${Math.floor(Number(campaign.closes_at) / 1000)}:R>` : '',
  ].filter(Boolean).join('\n');
  if (intro) embed.setDescription(intro.slice(0, 4096));

  for (const entry of perItem || []) {
    const item = entry.item;
    const filled = registeredOf(entry);
    const left = remainingOf(entry);
    const requirement = item.criteria?.conditions?.length
      ? criteriaSummary(item.criteria)
      : 'Open to all registered guild members';
    const lines = [
      `Requirement: ${requirement}`,
      `Left: **${left}** of ${item.quantity}${filled ? ` · ${filled} registered` : ''}`,
      progressBar(filled, item.quantity),
    ];
    const names = entry.reservedNames || [];
    // Do not list every registered player in Discord: it gets noisy. The
    // registered count is already in the "Left" line; standby names are the
    // useful ones because they are waiting after the slots fill.
    const standbyNames = names.filter((n) => n.status === 'waitlisted').slice(0, 10);
    if (standbyNames.length) {
      const moreStandby = names.filter((n) => n.status === 'waitlisted').length - standbyNames.length;
      lines.push(`Standby/waitlist: ${standbyNames.map((n) => `\`${n.ign}\``).join(', ')}${moreStandby > 0 ? ` +${moreStandby} more` : ''}`);
    } else if (entry.counts?.waitlisted) {
      lines.push(`Standby/waitlist: ${entry.counts.waitlisted}`);
    }
    const statusSuffix = item.status && item.status !== 'active' ? ` (${item.status})` : '';
    embed.addFields({
      name: `${String(item.name).slice(0, 220)} — ${left} left${statusSuffix}`.slice(0, 256),
      value: lines.join('\n').slice(0, 1024),
      inline: false,
    });
  }
  if (!perItem?.length) {
    embed.addFields({ name: 'No reward items yet', value: 'An admin can add rewards with /reward add-item or the dashboard.', inline: false });
  }

  const components = [];
  if (url) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('Register on website (upload screenshot)')
        .setStyle(ButtonStyle.Link)
        .setURL(url),
    ));
  }
  return { embeds: [embed], components };
}

// A reward round can have more than one open campaign for the same week
// (schedules and manual batches). The announcement shows every active reward
// for that week, not just the campaign whose message it is.
function campaignsForWeek(campaign, guildId) {
  let siblings = [];
  try { siblings = listCampaigns(guildId, { weekKey: campaign.week_key }); } catch {}
  const active = siblings.filter((c) => c.id === campaign.id || ['open', 'distributing'].includes(c.status));
  return active.length ? active : [campaign];
}

export function buildAnnouncementPayloadForCampaign(campaignId, guildId) {
  const campaign = getCampaign(campaignId, guildId);
  if (!campaign) return null;
  const campaigns = campaignsForWeek(campaign, guildId);
  const perItem = [];
  const seen = new Set();
  let closesAt = campaign.closes_at;
  let anyOpen = campaign.status === 'open';
  for (const c of campaigns) {
    if (c.status === 'open') anyOpen = true;
    if (Number(c.closes_at) > Number(closesAt || 0)) closesAt = c.closes_at;
    let counters;
    try { counters = getCampaignCounters(c.id, guildId); } catch { continue; }
    for (const { item, counts, remaining, registered } of counters.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const claims = listClaims(c.id, guildId, { itemId: item.id });
      const reservedNames = claims
        .filter((cl) => REGISTERED_STATUSES.includes(cl.status))
        .map((cl) => ({ ign: cl.ign_registered || cl.user_id, status: cl.status, queue_kind: cl.queue_kind || null }));
      perItem.push({ item, counts, remaining, registered, reservedNames });
    }
  }
  const limit = perItem.length > 25 ? 24 : 25; // leave room for the "+N more" field
  const payload = buildAnnouncementPayload({
    campaign: { ...campaign, closes_at: closesAt, status: anyOpen ? 'open' : campaign.status },
    perItem: perItem.slice(0, limit),
  });
  if (perItem.length > limit) {
    payload.embeds[0].addFields({
      name: `+${perItem.length - limit} more rewards`,
      value: 'Open Guild Rewards on the website to see the full list.',
      inline: false,
    });
  }
  return payload;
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

// Edit every announced message for a week. Claims can land in a different
// campaign than the one whose message is pinned, so refreshing one message is
// not enough once a week has multiple reward batches.
export async function updateWeekAnnouncements(client, guildId, weekKey) {
  let campaigns = [];
  try { campaigns = listCampaigns(guildId, { weekKey }); } catch { return 0; }
  let updated = 0;
  for (const campaign of campaigns) {
    if (!campaign.message_id) continue;
    if (await updateAnnouncementMessage(client, campaign.id, guildId)) updated++;
  }
  return updated;
}

export { listRewardItems };
