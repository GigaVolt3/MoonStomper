import { getGuildConfig, saveGuildConfig, getAllGuildApprovals } from '../database/db.js';
import { eventBus, Events } from './eventBus.js';
import { encryptApiKey, isEncryptionConfigured } from '../utils/crypto.js';

// Values written by encryptApiKey look like ivHex:authTagHex:ciphertextHex.
const ENCRYPTED_KEY_RE = /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/i;

export function isEncryptedApiKey(value) {
  return typeof value === 'string' && ENCRYPTED_KEY_RE.test(value);
}

// Older rows stored groq_api_key in plaintext. Encrypt those once, at
// startup; already-encrypted values are left alone, so this is idempotent.
// Readers accept both forms, so a missed row still works.
export function migratePlaintextGroqKeys(guildIds) {
  if (!isEncryptionConfigured()) return { migrated: 0, skipped: true };
  let ids = guildIds;
  if (!ids) {
    try { ids = (getAllGuildApprovals() || []).map((row) => row.guild_id); } catch { ids = []; }
  }
  let migrated = 0;
  for (const guildId of new Set((ids || []).map(String))) {
    if (!guildId) continue;
    const current = getGuildConfig(guildId);
    const stored = current?.groq_api_key;
    if (!stored || typeof stored !== 'string') continue;
    if (isEncryptedApiKey(stored)) continue;
    const plaintext = stored.startsWith('PLAIN:') ? stored.slice(6) : stored;
    if (!plaintext) continue;
    saveGuildConfig(guildId, { ...current, groq_api_key: encryptApiKey(plaintext) });
    migrated += 1;
  }
  return { migrated, skipped: false };
}

export function updateGuildSettings(guildId, updates) {
  const current = getGuildConfig(guildId) || { id: guildId };

  if (updates.leave_channel_id !== undefined) current.leave_channel_id = updates.leave_channel_id;
  if (updates.verification_role_id !== undefined) current.verification_role_id = updates.verification_role_id;
  if (updates.welcome_channel_id !== undefined) current.welcome_channel_id = updates.welcome_channel_id;
  if (updates.bot_prefix !== undefined) current.bot_prefix = updates.bot_prefix;
  if (updates.prefix !== undefined) current.prefix = updates.prefix;
  if (updates.language !== undefined) current.language = updates.language;




  if (updates.welcomeMessage !== undefined) current.welcomeMessage = updates.welcomeMessage;
  if (updates.groq_api_key !== undefined) current.groq_api_key = updates.groq_api_key ? encryptApiKey(updates.groq_api_key) : '';
  if (updates.logChannel !== undefined) current.logChannel = updates.logChannel;
  if (updates.welcomeChannel !== undefined) current.welcomeChannel = updates.welcomeChannel;

  saveGuildConfig(guildId, current);


  eventBus.emit(Events.SETTINGS_UPDATED, { guildId });

  return { success: true, config: current };
}

export function setLeaveChannel(guildId, channelId) {
  return updateGuildSettings(guildId, { leave_channel_id: channelId });
}
