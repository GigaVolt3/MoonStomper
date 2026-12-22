import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = _discordPkg;
import { db as memoryDb } from '../database/memoryDb.js';
import { markTableDirty } from '../database/githubDbSync.js';
import { eventBus, Events } from './eventBus.js';
import { isCodesEnabled } from './codeSyncService.js';
import { CODE_USED_BUTTON_PREFIX } from './codeUsageService.js';
import { dashboardUrl } from '../utils/dashboardLinks.js';
import { isBotActive } from '../utils/syncManager.js';
import { pooledMap } from '../utils/bounded.js';

export const MAX_FIELDS_PER_EMBED = 10;
export const MAX_FOLLOWUP_MESSAGES = 3;
export const MAX_MESSAGES_PER_BATCH = 1 + MAX_FOLLOWUP_MESSAGES; // 4 messages max (40 codes)
export const GUILD_POST_THROTTLE_MS = 1000;

function defaultSleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

function safeMarkDirty(markDirtyFn, table) {
  try {
    markDirtyFn?.(table);
  } catch {}
}

function formatMonthDay(isoOrMs) {
  const d = isoOrMs ? new Date(isoOrMs) : new Date();
  if (Number.isNaN(d.getTime())) return 'today';
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

function defaultCodesPageUrl() {
  try {
    return dashboardUrl('codes');
  } catch {
    return 'https://moonstomper.onrender.com/codes';
  }
}

export function isChannelGoneError(err) {
  if (!err) return false;
  const status = Number(err.status ?? err.httpStatus ?? 0);
  const code = Number(err.code ?? 0);
  if (status === 403 || status === 404) return true;
  if (code === 10003 || code === 50001 || code === 50013) return true;
  return false;
}

function codeFieldValue(code, statusLabel) {
  return `\`\`\`\n${code}\n\`\`\`\nStatus: ${statusLabel}`;
}

const CODE_FIELD_RE = /```\n?([^\n`]+)\n?```/;

/**
 * Flip the status line of already-posted codes to "Expired" by editing the
 * messages they were posted in. Best effort: a missing message or channel is skipped.
 */
export async function markPostedCodesExpired({ client, codes, db = memoryDb } = {}) {
  const expired = new Set((codes || []).map((c) => c?.code).filter(Boolean));
  if (!client || client.isDummy || !expired.size) return { edited: 0 };
  const rows = db.prepare(`
    SELECT p.guild_id, p.message_id, b.channel_id
    FROM posted_codes p JOIN guild_code_channels b ON b.guild_id = p.guild_id
    WHERE p.message_id IS NOT NULL AND p.code IN (${[...expired].map(() => '?').join(',')})
    GROUP BY p.guild_id, p.message_id
  `).all(...expired);
  let edited = 0;
  for (const row of rows) {
    try {
      const channel = await client.channels.fetch(row.channel_id);
      const message = await channel?.messages?.fetch(row.message_id);
      const current = message?.embeds?.[0];
      if (!current) continue;
      const embed = EmbedBuilder.from(current);
      let changed = false;
      const fields = (current.fields || []).map((f) => {
        const match = CODE_FIELD_RE.exec(f.value || '');
        if (match && expired.has(match[1].trim()) && !/Status: Expired/.test(f.value)) {
          changed = true;
          return { ...f, value: codeFieldValue(match[1].trim(), 'Expired') };
        }
        return { name: f.name, value: f.value, inline: f.inline };
      });
      if (!changed) continue;
      embed.setFields(fields);
      await message.edit({ embeds: [embed] });
      edited++;
    } catch (err) {
      console.warn('[CodePoster] Could not mark a posted code as expired:', err?.message || err);
    }
  }
  return { edited };
}

export function buildCodeBatchEmbed(batch, { totalCount, updatedAt, codesPageUrl, chunkIndex = 0, totalChunks = 1, truncatedRemaining = 0 } = {}) {
  const addedLabel = formatMonthDay(updatedAt);
  const pageLink = codesPageUrl || defaultCodesPageUrl();

  const descParts = [
    `New redeem codes (${totalCount}) — added ${addedLabel}`,
    'Click a code button below to mark it used on your profile.',
    `Full list: ${pageLink}`,
    'Source: codes.yar.gg'
  ];
  if (totalChunks > 1) {
    descParts.push(`Part ${chunkIndex + 1}/${totalChunks}`);
  }
  if (truncatedRemaining > 0 && chunkIndex === totalChunks - 1) {
    descParts.push(`+${truncatedRemaining} more code(s) on the website.`);
  }

  const embed = new EmbedBuilder()
    .setTitle('New redeem codes')
    .setDescription(descParts.join('\n'))
    .setColor(0xF59E0B);

  for (const item of batch) {
    // The source gives no expiry date, so show only a status. A code block
    // gives every code its own copy button in Discord.
    const addedPart = item.addedAt ? `Added ${formatMonthDay(item.addedAt)}` : `Added ${addedLabel}`;
    embed.addFields({
      name: addedPart,
      value: codeFieldValue(item.code, item.status === 'expired' ? 'Expired' : 'Active'),
      inline: false
    });
  }

  return embed;
}

export function buildCodeComponents(batch) {
  const items = (Array.isArray(batch) ? batch : [])
    .filter((item) => item && item.code)
    .slice(0, 25);
  const rows = [];

  for (let i = 0; i < items.length; i += 5) {
    const row = new ActionRowBuilder();
    for (const item of items.slice(i, i + 5)) {
      const code = String(item.code);
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`${CODE_USED_BUTTON_PREFIX}${code}`)
          .setLabel(code.slice(0, 80))
          .setEmoji('✅')
          .setStyle(ButtonStyle.Success)
      );
    }
    rows.push(row);
  }

  return rows;
}

function codeButtonIdsFromMessage(message) {
  const ids = [];
  for (const row of message?.components || []) {
    const components = Array.isArray(row?.components) ? row.components : (row?.toJSON?.().components || []);
    for (const component of components) {
      const customId = component?.customId ?? component?.custom_id;
      if (typeof customId === 'string' && customId.startsWith(CODE_USED_BUTTON_PREFIX)) {
        ids.push(customId);
      }
    }
  }
  return ids;
}

/**
 * Best effort: attach code buttons to messages posted before buttons existed.
 */
export const ENSURE_COMPONENTS_DEFAULT_LIMIT = 200;
export const ENSURE_COMPONENTS_DEFAULT_TIMEOUT_MS = 30000;

export async function ensurePostedCodeComponents({
  client,
  db = memoryDb,
  limit = ENSURE_COMPONENTS_DEFAULT_LIMIT,
  timeoutMs = ENSURE_COMPONENTS_DEFAULT_TIMEOUT_MS,
  concurrency = 3,
  nowFn = Date.now,
} = {}) {
  if (!client || client.isDummy) return { updated: 0, failed: 0, processed: 0, truncated: false };

  const maxRows = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : ENSURE_COMPONENTS_DEFAULT_LIMIT;
  const rows = db.prepare(`
    SELECT p.guild_id, p.message_id, b.channel_id
    FROM posted_codes p JOIN guild_code_channels b ON b.guild_id = p.guild_id
    WHERE p.message_id IS NOT NULL AND b.enabled = 1
    GROUP BY p.guild_id, p.message_id
    LIMIT ?
  `).all(maxRows);
  const selectCodes = db.prepare(
    'SELECT code FROM posted_codes WHERE guild_id = ? AND message_id = ? ORDER BY rowid'
  );

  const deadline = timeoutMs > 0 ? nowFn() + timeoutMs : Infinity;
  const channelCache = new Map();
  const fetchChannel = async (channelId) => {
    if (!channelCache.has(channelId)) channelCache.set(channelId, await client.channels.fetch(channelId));
    return channelCache.get(channelId);
  };

  let updated = 0;
  let failed = 0;
  let processed = 0;
  let truncated = rows.length >= maxRows;
  const results = await pooledMap(rows, async (row) => {
    if (nowFn() > deadline) {
      truncated = true;
      return 'skipped';
    }
    processed++;
    try {
      const codes = selectCodes.all(row.guild_id, row.message_id).map((r) => r.code).filter(Boolean);
      if (codes.length === 0) return 'ok';
      const expectedIds = codes.map((code) => `${CODE_USED_BUTTON_PREFIX}${code}`);
      const channel = await fetchChannel(row.channel_id);
      const message = await channel?.messages?.fetch(row.message_id);
      if (!message) return 'failed';
      const currentIds = codeButtonIdsFromMessage(message);
      if (currentIds.length === expectedIds.length && expectedIds.every((id) => currentIds.includes(id))) {
        return 'ok';
      }
      await message.edit({ components: buildCodeComponents(codes.map((code) => ({ code }))) });
      return 'updated';
    } catch (err) {
      console.warn('[CodePoster] Could not add code buttons to an existing post:', err?.message || err);
      return 'failed';
    }
  }, concurrency);
  for (const r of results) {
    if (r === 'updated') updated++;
    else if (r === 'failed') failed++;
  }

  return { updated, failed, processed, truncated };
}

async function disableGoneGuildChannel({ db, client, binding, markDirty }) {
  const wasAlreadyGone = binding.disabled_reason === 'channel_gone';
  db.prepare(`
    UPDATE guild_code_channels
    SET enabled = 0, disabled_reason = 'channel_gone'
    WHERE guild_id = ?
  `).run(binding.guild_id);
  safeMarkDirty(markDirty, 'guild_code_channels');

  if (!wasAlreadyGone && binding.enabled_by && client?.users?.fetch) {
    try {
      const user = await client.users.fetch(binding.enabled_by);
      if (user && typeof user.send === 'function') {
        await user.send(
          `Redeem code notifications in <#${binding.channel_id}> were automatically disabled because the channel is missing or the bot no longer has permission to post there. Re-run \`/exchangecode enable\` in an accessible channel to turn them back on.`
        );
      }
    } catch {}
  }
}

export async function postNewCodesToGuilds({
  client,
  codes,
  updatedAt,
  db = memoryDb,
  markDirty = markTableDirty,
  nowFn = Date.now,
  sleepFn = defaultSleep,
  isEnabled = isCodesEnabled,
  isActiveFn = isBotActive,
  throttleMs = GUILD_POST_THROTTLE_MS,
  codesPageUrl = defaultCodesPageUrl()
} = {}) {
  if (!isEnabled() || !isActiveFn()) {
    return { skipped: true, reason: 'disabled_or_standby', guildsPosted: 0, codesPosted: 0 };
  }
  if (!client || client.isDummy) {
    return { skipped: true, reason: 'no_client', guildsPosted: 0, codesPosted: 0 };
  }
  if (!Array.isArray(codes) || codes.length === 0) {
    return { skipped: true, reason: 'no_codes', guildsPosted: 0, codesPosted: 0 };
  }

  const syncState = db.prepare('SELECT stale FROM code_sync_state WHERE id = 1').get();
  if (syncState?.stale) {
    return { skipped: true, reason: 'source_stale', guildsPosted: 0, codesPosted: 0 };
  }

  const bindings = db.prepare('SELECT * FROM guild_code_channels WHERE enabled = 1').all();
  if (!bindings.length) {
    return { skipped: false, guildsPosted: 0, codesPosted: 0 };
  }

  const selectPosted = db.prepare('SELECT code FROM posted_codes WHERE guild_id = ?');
  const insertPosted = db.prepare(`
    INSERT OR IGNORE INTO posted_codes (guild_id, code, message_id, posted_at)
    VALUES (?, ?, ?, ?)
  `);
  const touchGuild = db.prepare('UPDATE guild_code_channels SET last_posted_at = ? WHERE guild_id = ?');

  let guildsPosted = 0;
  let codesPosted = 0;
  let guildsDisabled = 0;

  for (const binding of bindings) {
    const already = new Set(selectPosted.all(binding.guild_id).map((r) => r.code));
    const unposted = codes.filter((c) => c && c.code && !already.has(c.code));
    if (unposted.length === 0) continue;

    let channel = null;
    try {
      channel = await client.channels.fetch(binding.channel_id);
    } catch (err) {
      if (isChannelGoneError(err)) {
        await disableGoneGuildChannel({ db, client, binding, markDirty });
        guildsDisabled++;
      }
      continue;
    }

    if (!channel || typeof channel.send !== 'function') {
      await disableGoneGuildChannel({ db, client, binding, markDirty });
      guildsDisabled++;
      continue;
    }

    const chunks = [];
    for (let i = 0; i < unposted.length && chunks.length < MAX_MESSAGES_PER_BATCH; i += MAX_FIELDS_PER_EMBED) {
      chunks.push(unposted.slice(i, i + MAX_FIELDS_PER_EMBED));
    }
    const maxDeliverable = chunks.reduce((sum, ch) => sum + ch.length, 0);
    const truncatedRemaining = Math.max(0, unposted.length - maxDeliverable);

    let sentForGuild = false;
    for (let idx = 0; idx < chunks.length; idx++) {
      if (idx > 0 && throttleMs > 0) {
        await sleepFn(throttleMs);
      }

      const chunk = chunks[idx];
      const embed = buildCodeBatchEmbed(chunk, {
        totalCount: unposted.length,
        updatedAt,
        codesPageUrl,
        chunkIndex: idx,
        totalChunks: chunks.length,
        truncatedRemaining
      });

      try {
        const sent = await channel.send({
          embeds: [embed],
          components: buildCodeComponents(chunk)
        });
        const now = nowFn();
        const messageId = sent?.id ? String(sent.id) : null;
        db.transaction(() => {
          for (const item of chunk) {
            insertPosted.run(binding.guild_id, item.code, messageId, now);
          }
          touchGuild.run(now, binding.guild_id);
        })();
        safeMarkDirty(markDirty, 'posted_codes');
        safeMarkDirty(markDirty, 'guild_code_channels');
        sentForGuild = true;
        codesPosted += chunk.length;
      } catch (err) {
        if (isChannelGoneError(err)) {
          await disableGoneGuildChannel({ db, client, binding, markDirty });
          guildsDisabled++;
        } else {
          console.warn(`[CodePoster] Failed posting to guild ${binding.guild_id}:`, err?.message || err);
        }
        break;
      }
    }

    if (sentForGuild) {
      guildsPosted++;
    }
  }

  return { skipped: false, guildsPosted, codesPosted, guildsDisabled };
}

let _boundHandler = null;
let _boundBus = null;
let _boundExpired = null;

export function registerCodeDiscordListener(client, opts = {}) {
  const bus = opts.bus || eventBus;
  if (_boundHandler && _boundBus) {
    _boundBus.off?.(Events.CODES_NEW, _boundHandler);
    if (_boundExpired) _boundBus.off?.(Events.CODES_EXPIRED, _boundExpired);
  }
  _boundBus = bus;
  // One batch after another: two at once would both see a code as not posted yet.
  let lastBatch = Promise.resolve();
  _boundHandler = (payload) => {
    lastBatch = lastBatch.then(() => postBatch(payload));
    return lastBatch;
  };
  const postBatch = async (payload) => {
    try {
      await postNewCodesToGuilds({
        client,
        codes: payload?.codes || [],
        updatedAt: payload?.updatedAt,
        ...opts
      });
    } catch (err) {
      console.warn('[CodePoster] Unhandled listener error:', err?.message || err);
    }
  };
  bus.on(Events.CODES_NEW, _boundHandler);
  const expiredHandler = async (payload) => {
    try {
      await markPostedCodesExpired({ client, codes: payload?.codes || [], db: opts.db });
    } catch (err) {
      console.warn('[CodePoster] Expired-code update failed:', err?.message || err);
    }
  };
  _boundExpired = expiredHandler;
  bus.on(Events.CODES_EXPIRED, expiredHandler);
  return () => {
    bus.off?.(Events.CODES_NEW, _boundHandler);
    bus.off?.(Events.CODES_EXPIRED, expiredHandler);
    if (_boundBus === bus) {
      _boundHandler = null;
      _boundExpired = null;
      _boundBus = null;
    }
  };
}
