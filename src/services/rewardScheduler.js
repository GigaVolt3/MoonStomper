import { db } from '../database/memoryDb.js';
import { runRewardScheduler } from '../database/rewardDb.js';
import { autoBuildAndLockDueWeeks, refileLateReports } from '../database/guildActivityDb.js';
import { getClientInstance } from '../utils/clientInstance.js';
import { updateWeekAnnouncements } from './rewardDiscordService.js';

let timer = null;
let lastAnnouncementRefreshAt = 0;

export function listRewardGuildIds() {
  try {
    const rows = db.prepare(`
      SELECT guild_id FROM reward_schedules WHERE enabled = 1
      UNION
      SELECT guild_id FROM reward_campaigns WHERE status IN ('open', 'distributing', 'draft')
      UNION
      SELECT guild_id FROM guild_activity_reports WHERE status = 'accepted'
    `).all() || [];
    return rows.map((r) => String(r.guild_id)).filter(Boolean);
  } catch {
    return [];
  }
}

export async function tickRewardScheduler({ now = new Date() } = {}) {
  const summary = { generated: 0, closed: 0, expired: 0, lockedWeeks: [] };
  try {
    const moved = refileLateReports();
    if (moved) console.log(`[reward-scheduler] moved ${moved} late screenshot report(s) into the new week`);
  } catch (err) {
    console.error('[reward-scheduler] refile failed:', err.message);
  }
  try {
    const result = runRewardScheduler({ now });
    summary.generated = result.generated;
    summary.closed = result.closed;
    summary.expired = result.expired;
  } catch (err) {
    console.error('[reward-scheduler] run failed:', err.message);
  }
  for (const guildId of listRewardGuildIds()) {
    try {
      const built = autoBuildAndLockDueWeeks(guildId, { now });
      for (const b of built || []) summary.lockedWeeks.push({ guildId, ...b });
    } catch (err) {
      console.error(`[reward-scheduler] weekly build failed for guild ${guildId}:`, err.message);
    }
  }
  // Keep announced embeds fresh (registered count, left, closes time) without
  // editing on every claim. Five minutes is well inside Discord's edit limits.
  const nowMs = now.getTime();
  if (nowMs - lastAnnouncementRefreshAt >= 5 * 60 * 1000) {
    lastAnnouncementRefreshAt = nowMs;
    const client = getClientInstance();
    if (client && !client.isDummy) {
      try {
        const rows = db.prepare(`
          SELECT DISTINCT guild_id, week_key FROM reward_campaigns
          WHERE status IN ('open', 'distributing') AND message_id IS NOT NULL
        `).all() || [];
        for (const row of rows) {
          await updateWeekAnnouncements(client, String(row.guild_id), row.week_key);
        }
      } catch (err) {
        console.error('[reward-scheduler] announcement refresh failed:', err.message);
      }
    }
  }
  if (summary.generated || summary.closed || summary.expired || summary.lockedWeeks.length) {
    console.log(`[reward-scheduler] generated=${summary.generated} closed=${summary.closed} expired=${summary.expired} lockedWeeks=${summary.lockedWeeks.length}`);
  }
  return summary;
}

export function startRewardScheduler({ intervalMs = 60000 } = {}) {
  if (timer) return timer;
  timer = setInterval(() => {
    tickRewardScheduler().catch(() => {});
  }, intervalMs);
  timer.unref?.();
  // Run once shortly after startup to catch anything due while offline.
  setTimeout(() => { tickRewardScheduler().catch(() => {}); }, 15000).unref?.();
  return {
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
