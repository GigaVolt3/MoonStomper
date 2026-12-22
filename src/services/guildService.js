import { getGuildConfig, saveGuildConfig } from '../database/db.js';
import { eventBus, Events } from './eventBus.js';
import { encryptApiKey } from '../utils/crypto.js';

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
