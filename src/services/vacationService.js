import { saveProfile, getProfile, getGuildConfig } from '../database/db.js';
import { getClient } from '../utils/clientInstance.js';
import { parseVacationDuration, MAX_LEAVE_DAYS } from '../utils/vacationScheduler.js';
import { guildLeaderMembers } from '../utils/guildMembers.js';

export async function startVacation(userId, username, durationStr, rawReason, isPrivate, adminFiler = null) {
  const reason = String(rawReason ?? '');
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
              const channelReason = isPrivate ? "Private reason" : (reason || "None");
              let contentText = `**Leave recorded:** <@${userId}> is on leave.`;
              if (adminFiler) {
                contentText = `**Leave recorded:** <@${userId}> is on leave. Recorded by **${adminFiler}**.`;
              }
              await channel.send({
                content: `${contentText}\n• **Expected return:** ${durationStr} (approx. ${endDate.toLocaleDateString()})\n• **Reason:** ${channelReason}`,
                allowedMentions: { parse: ['users'] }
              }).catch(err => console.error("Failed to send LOA channel alert:", err));
            }
          }

          if (isPrivate && reason.trim() !== "") {
            const leaders = await guildLeaderMembers(guild);
            for (const leader of leaders) {
              leader.send({
                content: `**Private leave reason:** <@${userId}> is on leave.\n**Reason:** ${reason.slice(0, 1500)}`,
                allowedMentions: { parse: ['users'] }
              }).catch(() => {});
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


  // "10m" is not accepted: it could mean minutes and used to add ten months.
  const text = String(additionalDurationStr ?? '');
  const daysMatch = text.match(/\b(\d+)\s*(?:d|days?)\b/i);
  const weeksMatch = text.match(/\b(\d+)\s*(?:w|weeks?)\b/i);
  const monthsMatch = text.match(/\b(\d+)\s*(?:mo|months?)\b/i);
  let addMs = 0;
  if (daysMatch) addMs += parseInt(daysMatch[1]) * 24 * 60 * 60 * 1000;
  if (weeksMatch) addMs += parseInt(weeksMatch[1]) * 7 * 24 * 60 * 60 * 1000;
  if (monthsMatch) addMs += parseInt(monthsMatch[1]) * 30 * 24 * 60 * 60 * 1000;

  if (addMs === 0 || addMs > MAX_LEAVE_DAYS * 24 * 60 * 60 * 1000) {
    return { success: false, error: 'Invalid extension duration format.' };
  }

  const newEndDate = new Date(currentEnd.getTime() + addMs);
  const newDurationRaw = `${profile.vacation.duration_raw} + ${additionalDurationStr}`;

  saveProfile(userId, {
    leave_status: {
      on_leave: true,
      return_date: newDurationRaw,
      reason: profile.vacation.is_private ? '🔒 Private' : profile.vacation.reason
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
