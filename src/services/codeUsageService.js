import { db as memoryDb } from '../database/memoryDb.js';
import { markTableDirty } from '../database/githubDbSync.js';
import { MessageFlags } from '../utils/discordConstants.js';

export const CODE_USED_BUTTON_PREFIX = 'code_used:';

function safeMarkDirty(markDirtyFn, table) {
  try {
    markDirtyFn?.(table);
  } catch {}
}

function findRedeemCode(db, rawCode) {
  const code = String(rawCode || '').trim();
  if (!code || code.length > 64) return null;
  const exact = db.prepare('SELECT code, status FROM redeem_codes WHERE code = ?').get(code);
  if (exact) return exact;
  return db.prepare('SELECT code, status FROM redeem_codes WHERE code = ? COLLATE NOCASE LIMIT 1').get(code) || null;
}

export function countUsedCodesForUser(db, userId) {
  const accountId = String(userId || '').trim();
  if (!accountId) return 0;
  const row = db.prepare(
    "SELECT COUNT(*) AS cnt FROM code_usage WHERE account_id = ? AND state = 'used'"
  ).get(accountId);
  return Number(row?.cnt || 0);
}

/**
 * Toggle one redeem code's used state for a Discord user. The same account_id
 * is the Discord user id used by the website and app, so the mark and the
 * profile count follow the user across all clients.
 */
export function toggleDiscordCodeUsage({
  db = memoryDb,
  userId,
  guildId,
  code: rawCode,
  nowFn = Date.now,
  markDirty = markTableDirty
} = {}) {
  const accountId = String(userId || '').trim();
  if (!accountId) {
    return { ok: false, code: 'INVALID_USER', error: 'Could not identify your Discord account.' };
  }

  const found = findRedeemCode(db, rawCode);
  if (!found || found.status === 'removed') {
    return { ok: false, code: 'CODE_NOT_FOUND', error: 'This redeem code is no longer available.' };
  }

  if (guildId) {
    const posted = db.prepare(
      'SELECT 1 AS ok FROM posted_codes WHERE guild_id = ? AND code = ?'
    ).get(String(guildId), found.code);
    if (!posted) {
      return { ok: false, code: 'NOT_POSTED', error: 'This code is not active in this server.' };
    }
  }

  const existing = db.prepare(
    'SELECT state FROM code_usage WHERE account_id = ? AND code = ?'
  ).get(accountId, found.code);
  const wasUsed = existing?.state === 'used';

  if (wasUsed) {
    db.prepare('DELETE FROM code_usage WHERE account_id = ? AND code = ?').run(accountId, found.code);
  } else {
    db.prepare(`
      INSERT INTO code_usage (account_id, code, state, marked_at, source)
      VALUES (?, ?, 'used', ?, 'discord')
      ON CONFLICT(account_id, code) DO UPDATE SET
        state = 'used',
        marked_at = excluded.marked_at,
        source = 'discord'
    `).run(accountId, found.code, nowFn());
  }

  safeMarkDirty(markDirty, 'code_usage');

  const used = !wasUsed;
  return {
    ok: true,
    code: found.code,
    used,
    state: used ? 'used' : null,
    usedCount: countUsedCodesForUser(db, accountId)
  };
}

export async function handleCodeUsedButton(interaction, deps = {}) {
  const ephemeral = { flags: MessageFlags.Ephemeral };
  if (!interaction.guildId) {
    return interaction.reply({ content: 'Code buttons only work inside a Discord server.', ...ephemeral });
  }

  const customId = String(interaction.customId || '');
  const rawCode = customId.startsWith(CODE_USED_BUTTON_PREFIX)
    ? customId.slice(CODE_USED_BUTTON_PREFIX.length)
    : '';

  let result;
  try {
    result = toggleDiscordCodeUsage({
      ...deps,
      userId: interaction.user?.id,
      guildId: interaction.guildId,
      code: rawCode
    });
  } catch (err) {
    console.error('[CodeUsage] Could not save code usage:', err?.message || err);
    return interaction.reply({ content: 'Could not save that code right now. Try again.', ...ephemeral });
  }

  if (!result.ok) {
    return interaction.reply({ content: result.error, ...ephemeral });
  }

  const codeLabel = `\`${result.code}\``;
  const countLabel = `You have used ${result.usedCount} code${result.usedCount === 1 ? '' : 's'}.`;
  const content = result.used
    ? `✅ Marked ${codeLabel} as used. ${countLabel} Synced to your profile on the website and app.`
    : `↩️ Unmarked ${codeLabel}. ${countLabel}`;

  return interaction.reply({ content, ...ephemeral });
}
