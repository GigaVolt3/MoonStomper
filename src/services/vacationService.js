import { saveProfile, getProfile, getGuildConfig } from '../database/db.js';
import { getClient } from '../utils/clientInstance.js';
import { parseVacationDuration } from '../utils/vacationScheduler.js';

export async function startVacation(userId, username, durationStr, reason, isPrivate, adminFiler = null) {
  const endDate = parseVacationDuration(durationStr);

  const profile = saveProfile(userId, {
    leave_status: {
      on_leave: true,
      return_date: durationStr,
      reason: isPrivate ? "🔒 Private" : reason
    },
    vacation: {
      on_vacation: true,
      start_date: new Date().toISOString(),
      end_date: endDate.toISOString(),
      duration_raw: durationStr,
      reason: reason,
      is_private: isPrivate,
      dm_stage: 0,
      next_dm_time: endDate.toISOString(),
      last_prompt_message_id: "",
      channel_message_id: "",
      channel_message_ids: {}
    }
  }, username);

  // Notify leave channels
  const client = getClient();
  if (client) {
    for (const [guildId, guild] of client.guilds.cache) {
      try {
        const member = await guild.members.fetch(userId).catch(() => null);
        if (member) {
          const guildConfig = getGuildConfig(guildId);
          if (guildConfig && guildConfig.leave_channel_id) {
            const channel = guild.channels.cache.get(guildConfig.leave_channel_id);
            if (channel && channel.isTextBased()) {
              const channelReason = isPrivate ? "🔒 Private Reason" : (reason || "None");
              let contentText = `📅 **Leave of Absence Filed:** <@${userId}> (IGN: \`${profile.game_username || 'None'}\`) has filed for leave.`;
              if (adminFiler) {
                contentText = `📅 **Leave of Absence Filed by Admin:** <@${userId}> (IGN: \`${profile.game_username || 'None'}\`) has been set on leave by admin **${adminFiler}**.`;
              }
              await channel.send({
                content: `${contentText}\n• **Expected Return:** ${durationStr} (approx. ${endDate.toLocaleDateString()})\n• **Reason:** ${channelReason}`
              }).catch(err => console.error("Failed to send LOA channel alert:", err));
            }
          }

          if (isPrivate && reason.trim() !== "") {
            const leaders = guild.members.cache.filter(m =>
              m.roles.cache.some(r => r.name.toLowerCase() === 'leader')
            );
            for (const [leaderId, leader] of leaders) {
              leader.send(`🔒 **Private Leave Reason:** <@${userId}> submitted a private leave reason.\n**Reason:** ${reason}`).catch(() => {});
            }
          }
        }
      } catch (e) {
        console.error("Error notifying guild", e);
      }
    }
  }

  return { success: true, profile, endDate };
}

export async function extendVacation(userId, username, additionalDurationStr) {
  const profile = getProfile(userId);
  if (!profile || !profile.vacation || !profile.vacation.on_vacation) {
    return { success: false, error: 'You are not currently on an active vacation.' };
  }

  let currentEnd = new Date(profile.vacation.end_date);
  if (isNaN(currentEnd.getTime())) currentEnd = new Date();

  // Very naive extension logic mimicking the original code
  const daysMatch = additionalDurationStr.match(/(\d+)\s*d/i);
  const weeksMatch = additionalDurationStr.match(/(\d+)\s*w/i);
  const monthsMatch = additionalDurationStr.match(/(\d+)\s*m/i);
  let addMs = 0;
  if (daysMatch) addMs += parseInt(daysMatch[1]) * 24 * 60 * 60 * 1000;
  if (weeksMatch) addMs += parseInt(weeksMatch[1]) * 7 * 24 * 60 * 60 * 1000;
  if (monthsMatch) addMs += parseInt(monthsMatch[1]) * 30 * 24 * 60 * 60 * 1000;
  
  if (addMs === 0) {
    return { success: false, error: 'Invalid extension duration format.' };
  }

  const newEndDate = new Date(currentEnd.getTime() + addMs);
  const newDurationRaw = `${profile.vacation.duration_raw} + ${additionalDurationStr}`;

  saveProfile(userId, {
    leave_status: {
      on_leave: true,
      return_date: newDurationRaw,
      reason: profile.vacation.reason
    },
    vacation: {
      ...profile.vacation,
      end_date: newEndDate.toISOString(),
      duration_raw: newDurationRaw,
      next_dm_time: newEndDate.toISOString()
    }
  }, username);

  return { success: true, newEndDate, newDurationRaw };
}
