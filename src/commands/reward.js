import _discordPkg from 'discord.js';
const {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  MessageFlags, PermissionFlagsBits,
} = _discordPkg;
import { extractGuildScreenshot } from '../services/guildActivityExtractor.js';
import {
  getGlobalIgnRegistry, saveExtractorReport, listReports,
} from '../database/guildActivityDb.js';
import {
  listWeeklyRows, listCampaigns, getRewardItemById,
  addRewardItem, openCampaign, claimReward, confirmReceived, listClaims,
  markDistributed, releaseClaim, getCampaignCounters,
  createSchedule, listSchedules, listScheduleItems, replaceScheduleItems,
  setScheduleEnabled, generateCampaignsForSchedule, generateDueCampaigns,
  getGuildMembership, requestGuildMembership, reviewGuildMembership, listGuildMemberships,
} from '../database/rewardDb.js';
import { buildWeeklySnapshot } from '../database/guildActivityDb.js';
import { saveGuildActivityImage } from '../services/guildActivityImageStore.js';
import { getProfile } from '../database/db.js';
import {
  buildAnnouncementPayloadForCampaign, recordAnnouncementMessage, updateAnnouncementMessage, criteriaSummary,
} from '../services/rewardDiscordService.js';
import {
  isoWeekKeyFromYmd, shiftWeekKey, isSubmissionOpenAt, parseWeekKey,
} from '../services/rewardEngine.js';

const ACTIVITY_FIELDS = [
  { name: 'Last Week Activity', value: 'last_week_activity' },
  { name: 'Weekly Activity (table)', value: 'weekly_activity_table' },
  { name: 'Hero Realm Clears', value: 'hero_realm_clears' },
  { name: 'Level', value: 'level' },
  { name: 'Activity Rank (<= top N style, use <=)', value: 'activity_rank' },
];
const OPS = [
  { name: '>= at least', value: '>=' },
  { name: '<= at most', value: '<=' },
  { name: '= exactly', value: '=' },
];

export const data = new SlashCommandBuilder()
  .setName('reward')
  .setDescription('Guild activity screenshots, overview and dynamic rewards')
  .addSubcommand((s) => s
    .setName('submit')
    .setDescription('Submit a full guild screenshot for this week')
    .addAttachmentOption((o) => o.setName('screenshot').setDescription('FULL guild screenshot (not cropped)').setRequired(true))
    .addStringOption((o) => o.setName('ign').setDescription('Your in-game name (default: your nameplate)').setRequired(false).setMaxLength(60))
    .addStringOption((o) => o.setName('uid').setDescription('Your in-game UID (default: your nameplate)').setRequired(false).setMaxLength(20)))
  .addSubcommand((s) => s
    .setName('update')
    .setDescription('Submit an updated screenshot replacing your previous one')
    .addAttachmentOption((o) => o.setName('screenshot').setDescription('FULL updated guild screenshot (not cropped)').setRequired(true))
    .addStringOption((o) => o.setName('ign').setDescription('Your in-game name (default: your nameplate)').setRequired(false).setMaxLength(60))
    .addStringOption((o) => o.setName('uid').setDescription('Your in-game UID if you want it cross-checked').setRequired(false).setMaxLength(20)))
  .addSubcommand((s) => s
    .setName('my-status')
    .setDescription('Your latest screenshot verification, activity and rewards'))
  .addSubcommand((s) => s
    .setName('overview')
    .setDescription('Locked guild activity overview')
    .addStringOption((o) => o.setName('week').setDescription('Activity week YYYY-Www (default: latest locked)').setRequired(false)))
  .addSubcommand((s) => s
    .setName('rewards')
    .setDescription('List open reward campaigns and reserve with buttons'))
  .addSubcommand((s) => s
    .setName('claim')
    .setDescription('Reserve a reward item by its item ID')
    .addStringOption((o) => o.setName('item_id').setDescription('Reward item ID from /reward rewards').setRequired(true)))
  .addSubcommand((s) => s
    .setName('received')
    .setDescription('Confirm you received your distributed reward')
    .addStringOption((o) => o.setName('claim_id').setDescription('Claim ID from /reward my-status').setRequired(true)))
  .addSubcommand((s) => s
    .setName('add-item')
    .setDescription('[Admin] Add a reward item (+ button) to a campaign')
    .addStringOption((o) => o.setName('campaign_id').setDescription('Campaign ID').setRequired(true))
    .addStringOption((o) => o.setName('name').setDescription('Reward name').setRequired(true).setMaxLength(80))
    .addIntegerOption((o) => o.setName('quantity').setDescription('How many slots').setRequired(true).setMinValue(1))
    .addStringOption((o) => o.setName('field').setDescription('Activity field for the criteria').setRequired(true).addChoices(...ACTIVITY_FIELDS))
    .addStringOption((o) => o.setName('op').setDescription('Operator').setRequired(true).addChoices(...OPS))
    .addIntegerOption((o) => o.setName('value').setDescription('Required value').setRequired(true).setMinValue(0))
    .addStringOption((o) => o.setName('description').setDescription('Optional description').setRequired(false).setMaxLength(300)))
  .addSubcommand((s) => s
    .setName('items')
    .setDescription('[Admin] Reward items and counters for a campaign')
    .addStringOption((o) => o.setName('campaign_id').setDescription('Campaign ID (default: latest)').setRequired(false)))
  .addSubcommand((s) => s
    .setName('campaigns')
    .setDescription('[Admin] List reward campaigns'))
  .addSubcommand((s) => s
    .setName('open')
    .setDescription('[Admin] Open a draft campaign (needs locked snapshot)')
    .addStringOption((o) => o.setName('campaign_id').setDescription('Campaign ID').setRequired(true)))
  .addSubcommand((s) => s
    .setName('announce')
    .setDescription('[Admin] Post/update the public announcement for a campaign')
    .addStringOption((o) => o.setName('campaign_id').setDescription('Campaign ID').setRequired(true))
    .addChannelOption((o) => o.setName('channel').setDescription('Channel to post in (default: here)').setRequired(false)))
  .addSubcommand((s) => s
    .setName('distribute')
    .setDescription('[Admin] Mark a member claim as distributed (reward given in-game)')
    .addUserOption((o) => o.setName('user').setDescription('Member who received the reward').setRequired(true)))
  .addSubcommand((s) => s
    .setName('release')
    .setDescription('[Admin] Release a member claim slot (promotes waitlist)')
    .addUserOption((o) => o.setName('user').setDescription('Member whose slot to release').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason (logged)').setRequired(false).setMaxLength(200)))
  .addSubcommand((s) => s
    .setName('schedule-create')
    .setDescription('[Admin] Create a recurring reward schedule template')
    .addStringOption((o) => o.setName('name').setDescription('Schedule name').setRequired(true).setMaxLength(80))
    .addStringOption((o) => o.setName('recurrence_type').setDescription('How often campaigns generate').setRequired(true)
      .addChoices(
        { name: 'One-off', value: 'none' },
        { name: 'Daily', value: 'daily' },
        { name: 'Weekly', value: 'weekly' },
        { name: 'Custom weekdays', value: 'custom_weekdays' },
        { name: 'Monthly by day', value: 'monthly_day' },
        { name: 'Monthly by weekday (e.g. 2nd Monday)', value: 'monthly_weekday' },
      ))
    .addStringOption((o) => o.setName('start_at').setDescription('First run ISO datetime, e.g. 2026-01-05T10:00:00Z').setRequired(true))
    .addIntegerOption((o) => o.setName('interval').setDescription('Every N days/weeks/months (default 1)').setRequired(false).setMinValue(1).setMaxValue(52))
    .addStringOption((o) => o.setName('run_time').setDescription('HH:MM in timezone (default: start time)').setRequired(false))
    .addStringOption((o) => o.setName('timezone').setDescription('IANA timezone, e.g. Asia/Kolkata (default UTC)').setRequired(false))
    .addStringOption((o) => o.setName('weekdays').setDescription('For custom weekdays: comma list 1=Mon..7=Sun, e.g. 1,3,5').setRequired(false))
    .addIntegerOption((o) => o.setName('duration_hours').setDescription('Campaign open window in hours (default 48)').setRequired(false).setMinValue(1))
    .addBooleanOption((o) => o.setName('auto_open').setDescription('Auto-open when snapshot locked (default false)').setRequired(false)))
  .addSubcommand((s) => s
    .setName('schedule-add-item')
    .setDescription('[Admin] Add a reward item template to a schedule')
    .addStringOption((o) => o.setName('schedule_id').setDescription('Schedule ID').setRequired(true))
    .addStringOption((o) => o.setName('name').setDescription('Reward name').setRequired(true).setMaxLength(80))
    .addIntegerOption((o) => o.setName('quantity').setDescription('How many slots per occurrence').setRequired(true).setMinValue(1))
    .addStringOption((o) => o.setName('field').setDescription('Activity field for the criteria').setRequired(true).addChoices(...ACTIVITY_FIELDS))
    .addStringOption((o) => o.setName('op').setDescription('Operator').setRequired(true).addChoices(...OPS))
    .addIntegerOption((o) => o.setName('value').setDescription('Required value').setRequired(true).setMinValue(0)))
  .addSubcommand((s) => s
    .setName('schedules')
    .setDescription('[Admin] List recurring schedules'))
  .addSubcommand((s) => s
    .setName('schedule-toggle')
    .setDescription('[Admin] Pause or resume a schedule')
    .addStringOption((o) => o.setName('schedule_id').setDescription('Schedule ID').setRequired(true))
    .addBooleanOption((o) => o.setName('enabled').setDescription('True = enabled, false = paused').setRequired(true)))
  .addSubcommand((s) => s
    .setName('schedule-run')
    .setDescription('[Admin] Generate due recurring campaigns now')
    .addStringOption((o) => o.setName('schedule_id').setDescription('One schedule ID (default: all enabled)').setRequired(false)))
  .addSubcommand((s) => s
    .setName('lock-week')
    .setDescription('[Admin] Build weekly consensus and lock snapshot')
    .addStringOption((o) => o.setName('week').setDescription('Submission week YYYY-Www (default: current week)').setRequired(false)))
  .addSubcommand((s) => s
    .setName('members')
    .setDescription('[Admin] List pending guild membership requests'))
  .addSubcommand((s) => s
    .setName('approve-member')
    .setDescription('[Admin] Accept a user as guild member')
    .addUserOption((o) => o.setName('user').setDescription('Member to accept').setRequired(true)))
  .addSubcommand((s) => s
    .setName('reject-member')
    .setDescription('[Admin] Reject a guild membership request')
    .addUserOption((o) => o.setName('user').setDescription('Member to reject').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason (sent to user)').setRequired(false).setMaxLength(200)));

function isRewardAdmin(interaction) {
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

function currentIsoWeek(date = new Date()) {
  return isoWeekKeyFromYmd(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

async function processSubmission(interaction, isUpdate) {
  const guildId = interaction.guildId;
  const attachment = interaction.options.getAttachment('screenshot');
  // Nameplate is the identity source: typed IGN/UID are optional overrides,
  // normally the registered profile values are used with no repeated entry.
  const profile = getProfile(interaction.user.id);
  const profileIgn = profile?.game_username && String(profile.game_username).trim() ? String(profile.game_username).trim() : null;
  const profileUid = profile?.game_uid ? String(profile.game_uid) : null;
  const ign = profileIgn || interaction.options.getString('ign', false);
  const uid = profileUid || interaction.options.getString('uid', false);
  if (!ign) {
    return interaction.reply({
      content: 'Set your in-game name on your nameplate once (use /profile), then /reward submit needs only the screenshot. You can also type ign: here this one time.',
      flags: MessageFlags.Ephemeral,
    });
  }
  // Guild membership gate: owner/admin must accept the user as guild member.
  if (!isRewardAdmin(interaction)) {
    const membership = getGuildMembership(guildId, interaction.user.id);
    if (!membership || membership.status !== 'approved') {
      const reqRow = requestGuildMembership(guildId, interaction.user.id, ign, interaction.user.id);
      return interaction.reply({
        content: `You are not accepted as a guild member yet (status: ${reqRow.status}). A guild leader must approve you first — request sent with your profile name ${ign}. A leader can approve with /reward approve-member or from the dashboard.`,
        flags: MessageFlags.Ephemeral,
      });
    }
  }
  if (!attachment.contentType?.startsWith('image/')) {
    return interaction.reply({ content: 'Screenshot must be an image file.', flags: MessageFlags.Ephemeral });
  }
  if (attachment.size > 12_000_000) {
    return interaction.reply({ content: 'Image too large (max 12 MB). Upload the original PNG.', flags: MessageFlags.Ephemeral });
  }
  const submissionWeek = currentIsoWeek();
  if (!isSubmissionOpenAt(new Date(), submissionWeek)) {
    return interaction.reply({
      content: 'Proof submissions for this week are closed. Default deadline is Sunday 18:00 UTC (customizable per guild). Updates after lock go through an admin.',
      flags: MessageFlags.Ephemeral,
    });
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  let buffer;
  try {
    const res = await fetch(attachment.url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`download failed ${res.status}`);
    buffer = Buffer.from(await res.arrayBuffer());
  } catch (err) {
    return interaction.editReply(`Could not download screenshot: ${err.message}`);
  }

  let supersedesReportId = null;
  if (isUpdate) {
    const prev = listReports(guildId, { weekKey: submissionWeek, submittedBy: interaction.user.id, status: 'accepted', limit: 1 })[0];
    supersedesReportId = prev?.id || null;
  }

  const result = await extractGuildScreenshot(buffer, {
    guildId,
    submittedBy: interaction.user.id,
    source: 'discord',
    submitterIgn: ign,
    submitterUid: uid,
    registry: getGlobalIgnRegistry(),
    supersedesReportId,
  });

  if (['failed_retry', 'deferred_memory'].includes(result.status)) {
    return interaction.editReply(`Screenshot processing deferred (${result.reasons.join(', ')}). Please try again shortly.`);
  }

  const dbStatus = result.status === 'rejected' ? 'rejected' : result.status === 'flagged' ? 'flagged' : 'awaiting_confirm';
  let imageStorageRef = null;
  try { imageStorageRef = await saveGuildActivityImage(buffer, guildId, result.report.image_sha256); } catch {}
  const saved = saveExtractorReport(result.report, {
    guildId,
    submittedBy: interaction.user.id,
    source: 'discord',
    status: dbStatus,
    imageStorageRef,
  });
  if (saved.duplicate) {
    return interaction.editReply('This exact screenshot was already submitted. Use /reward update with a new screenshot if your data changed.');
  }

  const report = result.report;
  const ver = report.verification || {};
  const embed = new EmbedBuilder()
    .setTitle(isUpdate ? 'Updated Guild Screenshot' : 'Guild Screenshot')
    .setColor(result.status === 'accepted' ? 0x57F287 : 0xFEE75C)
    .addFields(
      { name: 'Verification', value: `${ver.status || 'unknown'} — IGN match: ${ver.ign_match_method || 'none'}${ver.extracted_uid ? `, UID ${ver.extracted_uid}` : ''}`, inline: false },
      { name: 'Extracted rows', value: report.rows.map((r) => `${r.row_index + 1}. ${r.name_raw || '(unreadable)'} — ${r.activity_value ?? '-'} pts`).join('\n').slice(0, 1024) || 'None', inline: false },
      { name: 'Status', value: result.status, inline: true },
      { name: 'Report ID', value: saved.reportId, inline: true },
    );
  if (result.reasons?.length) embed.addFields({ name: 'Issues', value: result.reasons.join('\n').slice(0, 1024), inline: false });

  const shown = result.status !== 'rejected';
  const components = shown ? [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`ga_confirm:${saved.reportId}`).setLabel('Confirm').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`ga_discard:${saved.reportId}`).setLabel('Discard').setStyle(ButtonStyle.Danger),
    ),
  ] : [];
  return interaction.editReply({ embeds: [embed], components });
}

function findUserActiveClaim(guildId, userId, statuses) {
  let found = null;
  for (const campaign of listCampaigns(guildId)) {
    const claims = listClaims(campaign.id, guildId, { userId }).filter((c) => statuses.includes(c.status));
    for (const c of claims) {
      if (!found || c.claimed_at > found.claimed_at) found = c;
    }
  }
  return found;
}

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }
  const guildId = interaction.guildId || interaction.guild.id;
  const sub = interaction.options.getSubcommand();
  const adminOnly = new Set([
    'add-item', 'items', 'campaigns', 'open', 'announce', 'distribute', 'release',
    'schedule-create', 'schedule-add-item', 'schedules', 'schedule-toggle', 'schedule-run', 'lock-week',
    'members', 'approve-member', 'reject-member',
  ]);
  if (adminOnly.has(sub) && !isRewardAdmin(interaction)) {
    return interaction.reply({ content: 'You need Administrator/Manage Guild permission or a leader/officer role for that.', flags: MessageFlags.Ephemeral });
  }

  try {
    if (sub === 'submit') return await processSubmission(interaction, false);
    if (sub === 'update') return await processSubmission(interaction, true);

    if (sub === 'my-status') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const userId = interaction.user.id;
      const latest = listReports(guildId, { submittedBy: userId, limit: 5 });
      const curWeek = currentIsoWeek();
      const weekly = [shiftWeekKey(curWeek, -1), curWeek]
        .flatMap((w) => listWeeklyRows(guildId, w, { lockedOnly: true }))
        .find((r) => String(r.user_id) === String(userId));
      const embed = new EmbedBuilder().setTitle('My Guild Activity & Rewards').setColor(0x5865F2);
      const lr = latest[0];
      embed.addFields({
        name: 'Latest screenshot',
        value: lr
          ? `Report ${lr.id.slice(0, 8)} — status ${lr.status}, verification ${lr.verification?.status || 'unknown'}`
          : 'No screenshot submitted yet. Use /reward submit.',
        inline: false,
      });
      embed.addFields({
        name: 'Locked weekly activity',
        value: weekly
          ? `${weekly.ign_registered || ''} — ${weekly.last_week_activity ?? weekly.weekly_activity_table ?? '-'} pts, position ${weekly.position || '-'}, level ${weekly.level ?? '-'}`
          : 'No locked weekly row yet.',
        inline: false,
      });
      const claimLines = [];
      const buttons = [];
      for (const campaign of listCampaigns(guildId)) {
        for (const c of listClaims(campaign.id, guildId, { userId })) {
          claimLines.push(`${campaign.title} — ${c.status}${c.slot_number ? `, slot #${c.slot_number}` : ''} (claim ${c.id.slice(0, 8)})`);
          if (c.status === 'distributed' && buttons.length < 5) {
            buttons.push(new ButtonBuilder().setCustomId(`reward_received:${c.id}`).setLabel('Confirm Received').setStyle(ButtonStyle.Success));
          }
          if (c.status === 'pending_confirmation' && buttons.length < 5) {
            buttons.push(new ButtonBuilder().setCustomId(`reward_promote_confirm:${c.id}`).setLabel('Confirm Promotion').setStyle(ButtonStyle.Primary));
          }
        }
      }
      embed.addFields({ name: 'My claims', value: claimLines.length ? claimLines.join('\n').slice(0, 1024) : 'No claims yet.', inline: false });
      const components = buttons.length ? [new ActionRowBuilder().addComponents(...buttons)] : [];
      return interaction.editReply({ embeds: [embed], components });
    }

    if (sub === 'overview') {
      const weekOpt = interaction.options.getString('week', false);
      if (weekOpt && !parseWeekKey(weekOpt)) {
        return interaction.reply({ content: 'Week must look like 2026-W01.', flags: MessageFlags.Ephemeral });
      }
      const curWeek = currentIsoWeek();
      const candidates = weekOpt ? [weekOpt] : [shiftWeekKey(curWeek, -1), curWeek];
      let rows = [];
      let usedWeek = null;
      for (const w of candidates) {
        rows = listWeeklyRows(guildId, w, { lockedOnly: true });
        if (rows.length) { usedWeek = w; break; }
      }
      const embed = new EmbedBuilder().setTitle('Guild Activity Overview').setColor(0x5865F2);
      if (!rows.length) {
        embed.setDescription('No locked weekly snapshot yet. Players submit with /reward submit; an admin locks with /reward lock-week after the Sunday 18:00 UTC deadline (customizable).');
      } else {
        embed.setDescription(`Week ${usedWeek} — ${rows.length} players`);
        embed.addFields({
          name: 'Top activity',
          value: rows.slice(0, 15).map((r) => `${r.activity_rank || ''}. ${r.ign_registered || r.user_id} — ${r.last_week_activity ?? r.weekly_activity_table ?? '-'} pts (${r.position || '-'}, Lv${r.level ?? '-'})`).join('\n').slice(0, 1024),
          inline: false,
        });
      }
      return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    if (sub === 'rewards') {
      const open = listCampaigns(guildId, { status: 'open' });
      if (!open.length) {
        return interaction.reply({ content: 'No open reward campaign right now.', flags: MessageFlags.Ephemeral });
      }
      const payload = buildAnnouncementPayloadForCampaign(open[0].id, guildId);
      return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
    }

    if (sub === 'claim') {
      const itemId = interaction.options.getString('item_id', true);
      const item = getRewardItemById(itemId, guildId);
      if (!item) return interaction.reply({ content: 'Reward item not found in this server.', flags: MessageFlags.Ephemeral });
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        const { claim, existing } = claimReward({ campaignId: item.campaign_id, itemId: item.id, guildId, userId: interaction.user.id, actorId: interaction.user.id, bypassMembership: isRewardAdmin(interaction) });
        updateAnnouncementMessage(interaction.client, item.campaign_id, guildId).catch(() => {});
        return interaction.editReply(existing
          ? `You already have this claim: status ${claim.status}${claim.slot_number ? `, slot #${claim.slot_number}` : ''}.`
          : claim.status === 'reserved'
            ? `Reserved slot #${claim.slot_number} for ${item.name}.`
            : `Joined waitlist for ${item.name}.`);
      } catch (err) {
        return interaction.editReply(`Could not claim: ${err.message}${err.evaluation ? ` (${err.evaluation.results.map((r) => `${r.field} ${r.op} ${r.expected}, you: ${r.actual ?? 'no data'}`).join('; ')})` : ''}`);
      }
    }

    if (sub === 'received') {
      const claimId = interaction.options.getString('claim_id', true);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        const claim = confirmReceived(claimId, guildId, interaction.user.id);
        updateAnnouncementMessage(interaction.client, claim.campaign_id, guildId).catch(() => {});
        return interaction.editReply('Marked as received.');
      } catch (err) {
        return interaction.editReply(`Could not confirm receipt: ${err.message}`);
      }
    }

    if (sub === 'add-item') {
      const campaignId = interaction.options.getString('campaign_id', true);
      const item = addRewardItem(campaignId, guildId, {
        name: interaction.options.getString('name', true),
        quantity: interaction.options.getInteger('quantity', true),
        description: interaction.options.getString('description', false),
        criteria: {
          logic: 'AND',
          conditions: [{
            field: interaction.options.getString('field', true),
            op: interaction.options.getString('op', true),
            value: interaction.options.getInteger('value', true),
          }],
        },
      }, interaction.user.id, 'admin');
      updateAnnouncementMessage(interaction.client, campaignId, guildId).catch(() => {});
      return interaction.reply({
        content: `Reward item added: **${item.name}** x${item.quantity} — ${criteriaSummary(item.criteria)} (ID \`${item.id}\`)`,
        flags: MessageFlags.Ephemeral,
      });
    }

    if (sub === 'items' || sub === 'campaigns') {
      if (sub === 'campaigns') {
        const list = listCampaigns(guildId).slice(0, 10);
        const embed = new EmbedBuilder().setTitle('Reward Campaigns').setColor(0x5865F2)
          .setDescription(list.length
            ? list.map((c) => `${c.title} — week ${c.week_key}, ${c.status} (ID \`${c.id}\`)`).join('\n').slice(0, 4000)
            : 'No campaigns yet. Create one from the website dashboard.');
        return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
      }
      const campaignId = interaction.options.getString('campaign_id', false)
        || listCampaigns(guildId, { status: 'open' })[0]?.id
        || listCampaigns(guildId)[0]?.id;
      if (!campaignId) return interaction.reply({ content: 'No campaigns yet.', flags: MessageFlags.Ephemeral });
      const counters = getCampaignCounters(campaignId, guildId);
      const embed = new EmbedBuilder()
        .setTitle(`${counters.campaign.title} — items`)
        .setColor(0x5865F2)
        .setDescription(counters.items.map(({ item, eligible, counts, remaining }) =>
          `**${item.name}** x${item.quantity} [${item.status}] — criteria: ${criteriaSummary(item.criteria)} | eligible ${eligible} | reserved ${counts.reserved || 0} | distributed ${counts.distributed || 0} | received ${counts.received || 0} | waitlist ${counts.waitlisted || 0} | remaining ${remaining} (ID \`${item.id}\`)`,
        ).join('\n').slice(0, 4000) || 'No items yet. Use /reward add-item.');
      return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    if (sub === 'open') {
      const campaignId = interaction.options.getString('campaign_id', true);
      const campaign = openCampaign(campaignId, guildId, interaction.user.id, 'admin');
      updateAnnouncementMessage(interaction.client, campaignId, guildId).catch(() => {});
      return interaction.reply({ content: `Campaign opened: **${campaign.title}** (week ${campaign.week_key}, snapshot v${campaign.snapshot_version}).`, flags: MessageFlags.Ephemeral });
    }

    if (sub === 'announce') {
      const campaignId = interaction.options.getString('campaign_id', true);
      const channel = interaction.options.getChannel('channel', false) || interaction.channel;
      if (!channel?.isTextBased?.()) {
        return interaction.reply({ content: 'Pick a text channel for the announcement.', flags: MessageFlags.Ephemeral });
      }
      const payload = buildAnnouncementPayloadForCampaign(campaignId, guildId);
      if (!payload) return interaction.reply({ content: 'Campaign not found in this server.', flags: MessageFlags.Ephemeral });
      const msg = await channel.send(payload);
      recordAnnouncementMessage(campaignId, guildId, channel.id, msg.id);
      return interaction.reply({ content: `Announcement posted in ${channel}.`, flags: MessageFlags.Ephemeral });
    }

    if (sub === 'distribute') {
      const target = interaction.options.getUser('user', true);
      const claim = findUserActiveClaim(guildId, target.id, ['reserved', 'pending_confirmation']);
      if (!claim) return interaction.reply({ content: 'No reserved/pending claim found for that member.', flags: MessageFlags.Ephemeral });
      const updated = markDistributed(claim.id, guildId, interaction.user.id, 'admin');
      updateAnnouncementMessage(interaction.client, claim.campaign_id, guildId).catch(() => {});
      return interaction.reply({ content: `Marked distributed for <@${target.id}> (${updated.ign_registered || ''}).`, flags: MessageFlags.Ephemeral });
    }

    if (sub === 'release') {
      const target = interaction.options.getUser('user', true);
      const reason = interaction.options.getString('reason', false);
      const claim = findUserActiveClaim(guildId, target.id, ['reserved', 'pending_confirmation', 'waitlisted']);
      if (!claim) return interaction.reply({ content: 'No active claim found for that member.', flags: MessageFlags.Ephemeral });
      const { promoted } = releaseClaim(claim.id, guildId, interaction.user.id, 'admin', { reason });
      updateAnnouncementMessage(interaction.client, claim.campaign_id, guildId).catch(() => {});
      return interaction.reply({
        content: `Released claim for <@${target.id}>.${promoted ? ` <@${promoted.user_id}> promoted from waitlist (confirm window open).` : ''}`,
        flags: MessageFlags.Ephemeral,
      });
    }

    if (sub === 'schedule-create') {
      const weekdaysRaw = interaction.options.getString('weekdays', false);
      const schedule = createSchedule(guildId, {
        name: interaction.options.getString('name', true),
        recurrence_type: interaction.options.getString('recurrence_type', true),
        start_at: interaction.options.getString('start_at', true),
        recurrence_interval: interaction.options.getInteger('interval', false) || 1,
        run_time: interaction.options.getString('run_time', false) || undefined,
        timezone: interaction.options.getString('timezone', false) || 'UTC',
        recurrence_weekdays: weekdaysRaw ? weekdaysRaw.split(',').map((s) => Number.parseInt(s.trim(), 10)) : [],
        duration_hours: interaction.options.getInteger('duration_hours', false) || 48,
        auto_open: interaction.options.getBoolean('auto_open', false) || false,
      }, interaction.user.id, 'admin');
      return interaction.reply({
        content: `Schedule created: **${schedule.name}** (${schedule.recurrence_type}) ID \`${schedule.id}\`. Add reward templates with /reward schedule-add-item. Full customization (deadline day/time, templates, monthly rules) is in the website dashboard.`,
        flags: MessageFlags.Ephemeral,
      });
    }

    if (sub === 'schedule-add-item') {
      const scheduleId = interaction.options.getString('schedule_id', true);
      const existing = listScheduleItems(scheduleId, guildId);
      const merged = [
        ...existing.map((i) => ({ name: i.name, description: i.description, quantity: i.quantity, criteria: i.criteria, sort_order: i.sort_order })),
        {
          name: interaction.options.getString('name', true),
          quantity: interaction.options.getInteger('quantity', true),
          criteria: {
            logic: 'AND',
            conditions: [{
              field: interaction.options.getString('field', true),
              op: interaction.options.getString('op', true),
              value: interaction.options.getInteger('value', true),
            }],
          },
        },
      ];
      const items = replaceScheduleItems(scheduleId, guildId, merged, interaction.user.id, 'admin');
      const added = items[items.length - 1];
      return interaction.reply({ content: `Template item added to schedule: **${added.name}** x${added.quantity} — ${criteriaSummary(added.criteria)}`, flags: MessageFlags.Ephemeral });
    }

    if (sub === 'schedules') {
      const list = listSchedules(guildId);
      const embed = new EmbedBuilder().setTitle('Reward Schedules').setColor(0x5865F2)
        .setDescription(list.length
          ? list.map((s) => `${s.enabled ? 'On' : 'Paused'} — **${s.name}** (${s.recurrence_type}) next: ${s.next_run_at ? new Date(s.next_run_at).toUTCString() : 'n/a'} (ID \`${s.id}\`)`).join('\n').slice(0, 4000)
          : 'No schedules yet. Create one with /reward schedule-create or the website.');
      return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    if (sub === 'schedule-toggle') {
      const scheduleId = interaction.options.getString('schedule_id', true);
      const enabled = interaction.options.getBoolean('enabled', true);
      const schedule = setScheduleEnabled(scheduleId, guildId, enabled, interaction.user.id, 'admin');
      if (!schedule) return interaction.reply({ content: 'Schedule not found in this server.', flags: MessageFlags.Ephemeral });
      return interaction.reply({ content: `Schedule **${schedule.name}** ${enabled ? 'enabled' : 'paused'}.`, flags: MessageFlags.Ephemeral });
    }

    if (sub === 'schedule-run') {
      const scheduleId = interaction.options.getString('schedule_id', false);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      let generated = [];
      if (scheduleId) {
        generated = generateCampaignsForSchedule(scheduleId, guildId, {});
      } else {
        generated = generateDueCampaigns({});
      }
      return interaction.editReply(`Generated ${generated.length} campaign(s)${generated.length ? `: ${generated.map((c) => `${c.title} (${c.week_key})`).join(', ')}` : ''}.`);
    }

    if (sub === 'members') {
      const pending = listGuildMemberships(guildId, { status: 'pending' });
      const embed = new EmbedBuilder().setTitle('Pending Guild Memberships').setColor(0x5865F2)
        .setDescription(pending.length
          ? pending.map((m) => `<@${m.user_id}> ${m.ign_snapshot ? `(${m.ign_snapshot})` : ''} — requested ${new Date(m.requested_at).toUTCString()}`).join('\n').slice(0, 4000)
          : 'No pending requests.');
      return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    if (sub === 'approve-member' || sub === 'reject-member') {
      const target = interaction.options.getUser('user', true);
      const approve = sub === 'approve-member';
      const reason = interaction.options.getString('reason', false);
      let existing = getGuildMembership(guildId, target.id);
      if (!existing && approve) {
        const targetProfile = getProfile(target.id);
        existing = requestGuildMembership(guildId, target.id, targetProfile?.game_username || null, interaction.user.id);
      }
      if (!existing) {
        return interaction.reply({ content: 'No membership request found for that user. They can send one with /reward submit or the website.', flags: MessageFlags.Ephemeral });
      }
      const updated = reviewGuildMembership(guildId, target.id, { approve, reason }, interaction.user.id, 'admin');
      try {
        const dmUser = await interaction.client.users.fetch(target.id).catch(() => null);
        if (dmUser) {
          await dmUser.send(approve
            ? 'You have been accepted as a guild member. You can now submit screenshots and reserve rewards.'
            : `Your guild membership request was not approved${reason ? `: ${reason}` : ''}.`);
        }
      } catch {}
      return interaction.reply({
        content: `${approve ? 'Accepted' : 'Rejected'} <@${target.id}> as guild member (status: ${updated.status}).`,
        flags: MessageFlags.Ephemeral,
      });
    }

    if (sub === 'lock-week') {
      const week = interaction.options.getString('week', false) || currentIsoWeek();
      if (!parseWeekKey(week)) {
        return interaction.reply({ content: 'Week must look like 2026-W01.', flags: MessageFlags.Ephemeral });
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const built = buildWeeklySnapshot(guildId, week, { lock: true, actorId: interaction.user.id });
      const summary = built.targets.map((t) => `${t.week_key}: ${t.rows} rows, locked v${t.locked_version ?? '-'}${t.error ? ` (${t.error})` : ''}`).join('\n');
      return interaction.editReply(`Snapshot built from ${built.reports} report(s), excluded late ${built.excluded_late}.\n${summary || 'No reports found for that submission week.'}`);
    }

    return interaction.reply({ content: 'Unknown /reward subcommand.', flags: MessageFlags.Ephemeral });
  } catch (err) {
    console.error('[reward] command failed:', err);
    const msg = `Error: ${err.message}`;
    try {
      if (interaction.deferred || interaction.replied) await interaction.editReply(msg);
      else await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
    } catch {}
    return undefined;
  }
}
