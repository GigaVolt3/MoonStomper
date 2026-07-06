import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { saveProfile } from '../database/db.js';
import { db } from '../database/memoryDb.js';
import { waitForDb } from './dbLock.js';

/** Canonical list of selectable vacation durations. */
export const VACATION_DURATIONS = [
  { label: '1 Day',    value: '1 day'   },
  { label: '2 Days',   value: '2 days'  },
  { label: '3 Days',   value: '3 days'  },
  { label: '4 Days',   value: '4 days'  },
  { label: '5 Days',   value: '5 days'  },
  { label: '6 Days',   value: '6 days'  },
  { label: '1 Week',   value: '1 week'  },
  { label: '10 Days',  value: '10 days' },
  { label: '2 Weeks',  value: '2 weeks' },
  { label: '3 Weeks',  value: '3 weeks' },
  { label: '4 Weeks',  value: '4 weeks' }
];

/**
 * Parses duration string to target date.
 * Supported formats:
 * - Number + "day" or "days" (e.g. "5 days")
 * - Number + "week" or "weeks" (e.g. "1 week")
 * - Date string (e.g. "June 15th" or "July 1st") -> parses using Date.parse.
 * Returns a Date object.
 */
export function parseVacationDuration(durationStr) {
  const clean = durationStr.trim().toLowerCase();
  
  // Try matching relative days (e.g. "5 days", "5d", "3 days")
  const dayMatch = clean.match(/^(\d+)\s*(d|day|days)$/);
  if (dayMatch) {
    const days = parseInt(dayMatch[1]);
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d;
  }

  // Try matching relative weeks (e.g. "1 week", "2 weeks", "1w")
  const weekMatch = clean.match(/^(\d+)\s*(w|week|weeks)$/);
  if (weekMatch) {
    const weeks = parseInt(weekMatch[1]);
    const d = new Date();
    d.setDate(d.getDate() + (weeks * 7));
    return d;
  }

  // Fallback: Try built-in Date.parse for strings like "June 15th"
  let normalized = clean.replace(/(\d+)(st|nd|rd|th)/g, '$1');
  const parsed = Date.parse(normalized);
  if (!isNaN(parsed)) {
    const d = new Date(parsed);
    const now = new Date();
    if (d < now) {
      if (!normalized.includes(String(now.getFullYear()))) {
        d.setFullYear(now.getFullYear() + 1);
      }
    }
    return d;
  }

  // Fallback: Default to 3 days if we absolutely cannot parse it
  const fallback = new Date();
  fallback.setDate(fallback.getDate() + 3);
  return fallback;
}

/**
 * Vacation scheduler - Progressive DM check-ins have been replaced by
 * automatic AFK-clear on first message (see messageCreate.js vacation auto-clear).
 * This function is intentionally a no-op.
 */
export function startVacationScheduler(client) {
  console.log("⏰ [Vacation Scheduler] Progressive DM check-ins disabled. AFK status clears automatically when users message.");
}

/**
 * Sends check-in prompts to vacationing users whose leave has expired.
 */
async function triggerVacationPrompt(client, userId, profile) {
  try {
    const db = await import('../database/db.js');
    const user = await client.users.fetch(userId).catch(() => null);
    if (!user) {
      console.warn(`Could not fetch user ${userId} for vacation check-in.`);
      return;
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_vacation_back_yes_${userId}`)
        .setLabel('Yes, I am back')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`btn_vacation_back_no_${userId}`)
        .setLabel('No, still on vacation')
        .setStyle(ButtonStyle.Danger)
    );

    let messageContent = `👋 **Welcome back?**\nYour scheduled vacation has ended. Are you back and active now?`;
    let nextStage = profile.vacation.dm_stage + 1;
    let delayMs = 0;

    if (profile.vacation.dm_stage === 0) {
      // T=0 check-in
      messageContent = `👋 **Welcome back?**\nYour scheduled vacation has ended. Are you back and active now?`;
      delayMs = 5 * 60 * 60 * 1000; // 5 hours
    } else if (profile.vacation.dm_stage === 1) {
      // 5h check-in
      messageContent = `⏰ **Friendly Reminder:** Are you back from vacation and active now?`;
      delayMs = 24 * 60 * 60 * 1000; // 1 day (24 hours)
    } else if (profile.vacation.dm_stage === 2) {
      // next day check-in
      messageContent = `🔔 **Daily Check-in:** Just checking in again. Are you back and active?`;
      delayMs = 2 * 24 * 60 * 60 * 1000; // 2 days (48 hours)
    } else if (profile.vacation.dm_stage === 3) {
      // 2 days check-in
      messageContent = `📆 **Follow-up Check-in:** Are you back from your vacation?`;
      delayMs = 5 * 24 * 60 * 60 * 1000; // 5 days (120 hours)
    } else if (profile.vacation.dm_stage === 4) {
      // 5 days check-in
      messageContent = `⏳ **Check-in:** It has been 5 days since our last follow-up. Are you back and active?`;
      delayMs = 7 * 24 * 60 * 60 * 1000; // 1 week (7 days)
    } else if (profile.vacation.dm_stage === 5) {
      // 1 week check-in (final)
      messageContent = `⚠️ **Final Vacation Check-in:** This is our last automated check-in. Are you back?`;
      delayMs = null; // No more next prompt
    } else {
      return; // Already at stage 6 or higher
    }

    const dmMsg = await user.send({
      content: messageContent,
      components: [row]
    }).catch(err => {
      console.error(`Failed to send DM to ${user.tag}:`, err.message);
      return null;
    });

    const nextDmTime = delayMs ? new Date(Date.now() + delayMs).toISOString() : '';
    
    saveProfile(userId, {
      vacation: {
        ...profile.vacation,
        dm_stage: nextStage,
        next_dm_time: nextDmTime,
        last_prompt_message_id: dmMsg ? dmMsg.id : ''
      }
    }, user.username);

    console.log(`✉️ Sent vacation DM check-in (Stage ${profile.vacation.dm_stage}) to ${user.tag}. Next check at: ${nextDmTime || 'None'}`);
  } catch (error) {
    console.error(`❌ Error in triggerVacationPrompt for user ${userId}:`, error);
  }
}
