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

let tickInFlight = null;

export function tickRewardScheduler(args = {}) {
  // One tick at a time: overlapping callers share the running tick.
  if (tickInFlight) return tickInFlight;
  tickInFlight = tickRewardSchedulerInner(args).finally(() => { tickInFlight = null; });
  return tickInFlight;
}

async function tickRewardSchedulerInner({ now = new Date() } = {}) {
  const summary = { generated: 0, closed: 0, expired: 0, lockedWeeks: [] };
  try {
    const moved = refileLateReports();
    if (moved) console.log(`[reward-scheduler] moved ${moved} late screenshot report(s) into the new week`);
  } catch (err) {
    console.error('[reward-scheduler] refile failed:', err.message);
  }
  // Save the finished week first. A round that ends at the same minute as the
  // upload deadline would otherwise close before anyone's points were judged.
  for (const guildId of listRewardGuildIds()) {
    try {
      const built = autoBuildAndLockDueWeeks(guildId, { now });
      for (const b of built || []) summary.lockedWeeks.push({ guildId, ...b });
    } catch (err) {
      console.error(`[reward-scheduler] weekly build failed for guild ${guildId}:`, err.message);
    }
  }
  try {
    const result = runRewardScheduler({ now });
    summary.generated = result.generated;
    summary.closed = result.closed;
    summary.expired = result.expired;
  } catch (err) {
    console.error('[reward-scheduler] run failed:', err.message);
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
  let stopped = false;
  const scheduleNext = (delay) => {
    timer = setTimeout(async () => {
      // During a deploy two servers run side by side; only the active one may
      // create rounds, or both would create the same one.
      let active = true;
      try { active = (await import('../utils/syncManager.js')).isBotActive(); } catch {}
      try { if (active) await tickRewardScheduler(); } catch {}
      if (!stopped) scheduleNext(intervalMs);
    }, delay);
    timer.unref?.();
  };
  // Run once shortly after startup to catch anything due while offline.
  scheduleNext(15000);
  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
