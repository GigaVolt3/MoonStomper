import _discordPkg from 'discord.js';
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = _discordPkg;
import { isBotOwner } from '../utils/constants.js';
import { db as memoryDb } from '../database/memoryDb.js';
import { markTableDirty } from '../database/githubDbSync.js';
import { CODES_SYNC_INTERVAL_MS, isCodesEnabled, getSyncTimes } from '../services/codeSyncService.js';
import { dashboardUrl } from '../utils/dashboardLinks.js';

export const REQUIRED_CHANNEL_PERMS = [
  { flag: PermissionFlagsBits.ViewChannel, label: 'View Channel' },
  { flag: PermissionFlagsBits.SendMessages, label: 'Send Messages' },
  { flag: PermissionFlagsBits.EmbedLinks, label: 'Embed Links' }
];

export const data = new SlashCommandBuilder()
  .setName('exchangecode')
  .setDescription('Configure automatic redeem code alerts for this server')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub.setName('enable')
      .setDescription('Bind the current channel to receive new redeem codes')
  )
  .addSubcommand((sub) =>
    sub.setName('disable')
      .setDescription('Stop posting redeem codes in this server')
  )
  .addSubcommand((sub) =>
    sub.setName('status')
      .setDescription('Check the bound redeem code channel and sync status')
  );

function safeMarkDirty(markDirtyFn, table) {
  try {
    markDirtyFn?.(table);
  } catch {}
}

function getCodesPageLink() {
  try {
    return dashboardUrl('codes');
  } catch {
    return 'https://moonstomper.onrender.com/codes';
  }
}

async function resolveBotMember(guild) {
  if (!guild?.members) return null;
  if (guild.members.me) return guild.members.me;
  if (typeof guild.members.fetchMe === 'function') {
    return await guild.members.fetchMe().catch(() => null);
  }
  const botId = guild.client?.user?.id;
  if (botId && typeof guild.members.fetch === 'function') {
    return await guild.members.fetch(botId).catch(() => null);
  }
  return null;
}

function formatDiscordRelative(ms) {
  if (!ms || !Number.isFinite(Number(ms))) return 'Never';
  const sec = Math.floor(Number(ms) / 1000);
  return `<t:${sec}:R>`;
}

export function createExchangeCodeExecutor(deps = {}) {
  const {
    db = memoryDb,
    isEnabled = isCodesEnabled,
    markDirty = markTableDirty,
    nowFn = Date.now,
    syncIntervalMs = CODES_SYNC_INTERVAL_MS
  } = deps;

  return async function executeExchangeCode(interaction) {
    if (!interaction.guildId || !interaction.guild) {
      return interaction.reply({
        content: 'This command can only be used inside a Discord server.',
        flags: MessageFlags.Ephemeral
      });
    }

    const canManage = isBotOwner(interaction.user?.id) || Boolean(
      interaction.memberPermissions?.has?.(PermissionFlagsBits.ManageGuild)
      || interaction.memberPermissions?.has?.(PermissionFlagsBits.Administrator)
    );
    if (!canManage) {
      return interaction.reply({
        content: 'You need the **Manage Server** permission to use `/exchangecode`.',
        flags: MessageFlags.Ephemeral
      });
    }

    const sub = interaction.options?.getSubcommand?.();
    const guildId = String(interaction.guildId);

    if (!isEnabled()) {
      return interaction.reply({
        content: 'Redeem codes notifications are currently unavailable.',
        flags: MessageFlags.Ephemeral
      });
    }

    if (sub === 'enable') {
      const channel = interaction.channel;
      if (!channel || !interaction.channelId || (typeof channel.isTextBased === 'function' && !channel.isTextBased())) {
        return interaction.reply({
          content: 'Please run `/exchangecode enable` inside a text channel.',
          flags: MessageFlags.Ephemeral
        });
      }

      // fetchMe can be slow on cold start; acknowledge before it.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const botMember = await resolveBotMember(interaction.guild);
      const perms = botMember && typeof channel.permissionsFor === 'function'
        ? channel.permissionsFor(botMember)
        : null;

      if (!perms || typeof perms.has !== 'function') {
        return interaction.editReply({
          content: 'Could not verify my channel permissions here. Make sure I can **View Channel**, **Send Messages**, and **Embed Links**.'
        });
      }

      const missing = REQUIRED_CHANNEL_PERMS
        .filter((p) => !perms.has(p.flag))
        .map((p) => p.label);

      if (missing.length > 0) {
        return interaction.editReply({
          content: `Cannot bind <#${interaction.channelId}> because I am missing permission(s): **${missing.join(', ')}**.`
        });
      }

      const existing = db.prepare('SELECT channel_id, enabled FROM guild_code_channels WHERE guild_id = ?').get(guildId);
      const now = nowFn();
      const channelId = String(interaction.channelId);
      const userId = String(interaction.user?.id || '');

      db.prepare(`
        INSERT INTO guild_code_channels (guild_id, channel_id, enabled, enabled_by, enabled_at, disabled_reason)
        VALUES (?, ?, 1, ?, ?, NULL)
        ON CONFLICT(guild_id) DO UPDATE SET
          channel_id = excluded.channel_id,
          enabled = 1,
          enabled_by = excluded.enabled_by,
          enabled_at = excluded.enabled_at,
          disabled_reason = NULL
      `).run(guildId, channelId, userId, now);

      safeMarkDirty(markDirty, 'guild_code_channels');

      const movedNote = existing && existing.channel_id && existing.channel_id !== channelId
        ? ` (moved from <#${existing.channel_id}>)`
        : '';

      return interaction.editReply({
        content: [
          `Redeem code notifications enabled in <#${channelId}>${movedNote}.`,
          `I will post batched embeds whenever new Where Winds Meet redeem codes are discovered (with links to ${getCodesPageLink()}).`
        ].join('\n')
      });
    }

    if (sub === 'disable') {
      const existing = db.prepare('SELECT channel_id, enabled FROM guild_code_channels WHERE guild_id = ?').get(guildId);
      if (!existing) {
        return interaction.reply({
          content: 'Redeem code notifications are not configured for this server yet.',
          flags: MessageFlags.Ephemeral
        });
      }

      db.prepare(`
        UPDATE guild_code_channels
        SET enabled = 0, disabled_reason = 'manual'
        WHERE guild_id = ?
      `).run(guildId);

      safeMarkDirty(markDirty, 'guild_code_channels');

      return interaction.reply({
        content: `Redeem code notifications disabled (previously bound to <#${existing.channel_id}>). History is preserved; run \`/exchangecode enable\` in a channel to re-enable.`,
        flags: MessageFlags.Ephemeral
      });
    }

    if (sub === 'status') {
      const binding = db.prepare('SELECT * FROM guild_code_channels WHERE guild_id = ?').get(guildId);
      const syncState = db.prepare('SELECT last_ok_at, last_attempt_at, stale, last_error FROM code_sync_state WHERE id = 1').get();
      const syncTimes = getSyncTimes(db);
      const lastAttemptAt = syncTimes.lastAttemptAt ?? (syncState?.last_attempt_at != null ? Number(syncState.last_attempt_at) : null);
      const lastSuccessAt = syncTimes.lastSuccessAt ?? (syncState?.last_ok_at != null ? Number(syncState.last_ok_at) : null);

      const nextPollText = lastAttemptAt
        ? formatDiscordRelative(lastAttemptAt + syncIntervalMs)
        : 'Within 5 minutes';

      const freshnessLine = syncState?.stale
        ? `Stale (last ok ${formatDiscordRelative(lastSuccessAt)})`
        : lastSuccessAt
          ? `Fresh (last ok ${formatDiscordRelative(lastSuccessAt)})`
          : 'Not synced yet';

      if (!binding) {
        return interaction.reply({
          content: [
            '**Redeem Code Notifications Status**',
            '• **Channel:** Not bound',
            '• **Status:** Disabled',
            `• **Source freshness:** ${freshnessLine}`,
            `• **Next poll:** ${nextPollText}`,
            'Run `/exchangecode enable` in the target channel to start receiving codes.'
          ].join('\n'),
          flags: MessageFlags.Ephemeral
        });
      }

      const enabledLabel = binding.enabled
        ? 'Enabled'
        : `Disabled${binding.disabled_reason ? ` (${binding.disabled_reason})` : ''}`;

      return interaction.reply({
        content: [
          '**Redeem Code Notifications Status**',
          `• **Channel:** <#${binding.channel_id}>`,
          `• **Status:** ${enabledLabel}`,
          `• **Enabled by:** ${binding.enabled_by ? `<@${binding.enabled_by}>` : 'Unknown'}`,
          `• **Last post:** ${formatDiscordRelative(binding.last_posted_at)}`,
          `• **Source freshness:** ${freshnessLine}`,
          `• **Next poll:** ${nextPollText}`
        ].join('\n'),
        flags: MessageFlags.Ephemeral
      });
    }

    return interaction.reply({
      content: 'Unknown subcommand.',
      flags: MessageFlags.Ephemeral
    });
  };
}

const defaultExecute = createExchangeCodeExecutor();

export async function execute(interaction) {
  return defaultExecute(interaction);
}
