import { getGuildConfig, saveGuildConfig } from '../database/db.js';
import { eventBus, Events } from './eventBus.js';

export function updateGuildSettings(guildId, updates) {
  const current = getGuildConfig(guildId) || { id: guildId };
  
  if (updates.leave_channel_id !== undefined) current.leave_channel_id = updates.leave_channel_id;
  if (updates.verification_role_id !== undefined) current.verification_role_id = updates.verification_role_id;
  if (updates.welcome_channel_id !== undefined) current.welcome_channel_id = updates.welcome_channel_id;
  if (updates.bot_prefix !== undefined) current.bot_prefix = updates.bot_prefix;
  
  saveGuildConfig(guildId, current);

  // Instantly dispatch to EventBus so bot catches it
  eventBus.emit(Events.SETTINGS_UPDATED, { guildId });

  return { success: true, config: current };
}

export function setLeaveChannel(guildId, channelId) {
  return updateGuildSettings(guildId, { leave_channel_id: channelId });
}
