import { db, getActiveKeys, disableKeyAutomatically, decayAndPruneMemories, getRequestsServedCount, getContributorLeaderboard, decayModelPerformanceScores } from '../database/memoryDb.js';
import { waitForDb } from './dbLock.js';
import { runWikiMediaGC } from './wikiMediaGC.js';
import { GROQ_BASE_URL, fetchWithTimeout } from './modelRouter.js';





export async function testApiKey(apiKey) {
  try {
    const response = await fetchWithTimeout(`${GROQ_BASE_URL}/models`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${apiKey}` }
    }, 15000);
    // 429 and 5xx say nothing about the key, only a refusal does.
    return response.status !== 401;
  } catch (err) {

    console.error(`⚠️ [AFK Maintenance] Network error while testing key:`, err.message);
    return true;
  }
}




function getLastMaintenanceTime() {
  try {
    const stmt = db.prepare("SELECT stat_value FROM system_stats WHERE stat_key = 'last_afk_maintenance_time'");
    const row = stmt.get();
    return row ? parseInt(row.stat_value, 10) : 0;
  } catch (e) {
    return 0;
  }
}




function setLastMaintenanceTime(time) {
  try {
    const stmt = db.prepare(`
      INSERT INTO system_stats (stat_key, stat_value)
      VALUES ('last_afk_maintenance_time', ?)
      ON CONFLICT(stat_key) DO UPDATE SET stat_value = excluded.stat_value
    `);
    stmt.run(time.toString());
  } catch (e) {
    console.error("❌ Failed to set last maintenance time:", e.message);
  }
}







export async function runAFKMaintenance() {
  console.log('\n💤 [AFK Maintenance] Starting quiet hours maintenance...');

  console.log('🔑 [AFK Maintenance] Testing contributed keys pool...');
  const activeKeys = getActiveKeys('groq');
  let disabledCount = 0;

  for (const k of activeKeys) {
    const isValid = await testApiKey(k.api_key);
    if (!isValid) {
      console.log(`🚫 [AFK Maintenance] Key ID ${k.key_id} owned by @${k.owner_username} returned 401. Disabling...`);
      disableKeyAutomatically(k.key_id);
      disabledCount++;
    }
  }
  console.log('🔑 [AFK Maintenance] Key checks complete. Disabled ' + disabledCount + ' dead key(s).');


  console.log('🧠 [AFK Maintenance] Compressing and pruning memories...');
  decayAndPruneMemories();
  decayModelPerformanceScores();


  console.log('🗑️ [AFK Maintenance] Pruning old chat history (> 14 days) and image descriptions (> 30 days)...');
  const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;

  try {
    const chatStmt = db.prepare('DELETE FROM chat_history WHERE timestamp < ?');
    const resChat = chatStmt.run(fourteenDaysAgo);
    console.log(`🗑️ [AFK Maintenance] Pruned ${resChat.changes} old chat history messages from memory.db.`);
  } catch (err) {
    console.error('❌ Failed to prune chat history:', err.message);
  }

  try {
    const imgStmt = db.prepare('DELETE FROM image_descriptions WHERE created_at < ?');
    const resImg = imgStmt.run(thirtyDaysAgo);
    console.log(`🗑️ [AFK Maintenance] Pruned ${resImg.changes} old image descriptions from memory.db.`);
  } catch (err) {
    console.error('❌ Failed to prune image descriptions:', err.message);
  }











  console.log('\n📊 [AFK Maintenance] CONSOLIDATED SYSTEM REPORT:');
  console.log(`- Total requests served: ${getRequestsServedCount()}`);
  console.log(`- Active keys rotating: ${getActiveKeys('groq').length}`);

  const leaderboard = getContributorLeaderboard(5);
  if (leaderboard.length > 0) {
    console.log('❤️ Top Key Contributors:');
    leaderboard.forEach((user, idx) => {
      console.log(`  ${idx + 1}. @${user.owner_username} — Helped ${user.total_helped} request(s), Contributed ${user.total_tokens || 0} token(s)`);
    });
  }
  console.log('💤 [AFK Maintenance] System maintenance complete. Returning to sleep mode.\n');
  // Stamp only on completion, so a crash mid-run retries instead of
  // suppressing maintenance for a day.
  setLastMaintenanceTime(Date.now());
}

let maintenanceInterval = null;
let maintenanceInitialTimeout = null;
let isMaintenanceRunning = false;




export function stopAFKMaintenance() {
  if (maintenanceInterval) {
    clearInterval(maintenanceInterval);
    maintenanceInterval = null;
  }
  if (maintenanceInitialTimeout) {
    clearTimeout(maintenanceInitialTimeout);
    maintenanceInitialTimeout = null;
  }
}





export function scheduleAFKMaintenance() {


  if (maintenanceInterval || maintenanceInitialTimeout) return;
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  const checkAndRun = async () => {

    if (isMaintenanceRunning) return;

    try {
      const { isBotActive } = await import('./syncManager.js');
      if (!isBotActive()) return;
    } catch {}
    await waitForDb();
    const lastRun = getLastMaintenanceTime();
    const now = Date.now();

    if (now - lastRun >= ONE_DAY_MS) {
      isMaintenanceRunning = true;
      console.log('💤 [Scheduler] More than 24 hours since last maintenance. Running now...');
      try {
        await runAFKMaintenance();
      } catch (err) {
        console.error('❌ Error in scheduled maintenance run:', err);
      } finally {
        isMaintenanceRunning = false;
      }

      try {
        await runWikiMediaGC();
      } catch (err) {
        console.error('❌ Error running Wiki Media GC:', err);
      }
    } else {
      const hoursLeft = ((ONE_DAY_MS - (now - lastRun)) / (1000 * 60 * 60)).toFixed(1);
      console.log(`💤 [Scheduler] AFK Maintenance skipped. Last run was ${((now - lastRun) / (1000 * 60 * 60)).toFixed(1)} hours ago. Next run in ${hoursLeft} hours.`);
    }
  };


  maintenanceInitialTimeout = setTimeout(() => {
    checkAndRun().catch(err => console.error('❌ Error in initial maintenance check:', err));
  }, 5000);
  maintenanceInitialTimeout.unref?.();

  maintenanceInterval = setInterval(() => {
    checkAndRun().catch(err => console.error('❌ Error in hourly maintenance check:', err));
  }, 60 * 60 * 1000);
  maintenanceInterval.unref?.();

  console.log('💤 [Scheduler] AFK Maintenance scheduler initialized (checks hourly, runs every 24 hours).');
}
