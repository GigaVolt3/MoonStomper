import { 
  db, 
  getUserMemoryList, 
  saveUserMemoryList 
} from '../database/memoryDb.js';
import { waitForDb } from './dbLock.js';

import { 
  callGroqAPIWithChain, 
  PRIMARY_MODEL, 
  TEXT_MODEL_CHAIN,
  estimateTokens, 
  cleanResponse 
} from './groqChat.js';

/** Max number of concurrent LLM consolidation calls to avoid API flooding. */
const CONSOLIDATION_CONCURRENCY = 5;

/**
 * Runs consolidation for a single user's memories.
 * @param {string} userId
 */
async function consolidateUserMemories(userId) {
  const facts = getUserMemoryList(userId);
  if (facts.length < 2) return;

  console.log(`   - Consolidating ${facts.length} memories for user ${userId}...`);

  const systemPrompt = `You are the background database optimizer for the Discord bot "MoonStomper".
Your job is to optimize a list of user memories/facts by:
1. Removing case-insensitive duplicate facts.
2. Merging highly similar or redundant facts into a single concise fact.
3. Keeping the total list under 5 facts.
4. Keeping each fact under 60 characters.
5. Retaining all critical user preferences (such as name, nickname, role, and correction/failure details so the bot doesn't forget them).

Output the optimized facts as a clean JSON string array (e.g., ["fact 1", "fact 2"]). Output ONLY the valid JSON array and nothing else. Do not output any markdown formatting or explanation.`;

  const userPrompt = `Optimize the following memory facts for user ${userId}:\n${JSON.stringify(facts)}`;

  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];

  const estTokens = estimateTokens(systemPrompt) + estimateTokens(userPrompt);
  const result = await callGroqAPIWithChain(messages, TEXT_MODEL_CHAIN, estTokens, 'general');

  if (result && result.content) {
    const cleaned = cleanResponse(result.content);
    let parsedArray;
    try {
      parsedArray = JSON.parse(cleaned);
    } catch (pe) {
      const match = cleaned.match(/\[\s*[\s\S]*?\s*\]/);
      if (match) parsedArray = JSON.parse(match[0]);
    }

    if (Array.isArray(parsedArray)) {
      console.log(`     • User ${userId}: Consolidated from ${facts.length} down to ${parsedArray.length} facts.`);
      console.log(`       Old: ${JSON.stringify(facts)}`);
      console.log(`       New: ${JSON.stringify(parsedArray)}`);
      saveUserMemoryList(userId, parsedArray);
    } else {
      console.warn(`     ⚠️ Failed to parse LLM consolidation response for user ${userId}.`);
    }
  }
}

/**
 * Runs the complete Bot Dreams (offline learning & optimization) process.
 */
export async function runBotDreams(client = null) {
  await waitForDb();
  console.log("\n💤 [Bot Dreams] MoonStomper has fallen asleep. Starting offline learning and database optimization... 💤");

  try {
    // 1. Analyze Model Performance
    console.log("💤 [Bot Dreams] 1. Analyzing model performance stats...");
    const performanceRows = db.prepare('SELECT model_name, category, score, requests_served FROM model_performance').all();
    if (performanceRows.length === 0) {
      console.log("   - No model performance metrics found in DB yet.");
    } else {
      console.log("   - Model stats summary:");
      performanceRows.forEach(row => {
        console.log(`     • ${row.model_name} [${row.category}]: Score = ${row.score.toFixed(1)}% | Requests served = ${row.requests_served}`);
      });
    }

    // 2. Analyze Failed Answers (Corrections)
    console.log("💤 [Bot Dreams] 2. Reviewing correction learning logs...");
    const memoryRows = db.prepare('SELECT user_id, facts FROM user_memories').all();
    let correctionCount = 0;
    
    memoryRows.forEach(row => {
      let factsList = [];
      try {
        const parsed = JSON.parse(row.facts);
        factsList = Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        // legacy newline separated format
        factsList = row.facts.split('\n').map(f => f.trim()).filter(Boolean);
      }
      
      const corrections = factsList.filter(f => {
        const text = typeof f === 'string' ? f : (f.text || '');
        return text.startsWith('Correction:');
      });
      
      if (corrections.length > 0) {
        correctionCount += corrections.length;
        console.log(`     • User ${row.user_id} has ${corrections.length} correction(s) stored.`);
        corrections.forEach(c => {
          const text = typeof c === 'string' ? c : c.text;
          console.log(`       - "${text}"`);
        });
      }
    });
    console.log(`   - Found ${correctionCount} total correction learning facts across all users.`);

    // 3. Analyze Popular Topics
    console.log("💤 [Bot Dreams] 3. Aggregating popular server topics...");
    const personalityRows = db.prepare('SELECT user_id, personality_data FROM user_personality').all();
    const topicCounts = {};
    
    personalityRows.forEach(row => {
      try {
        const profile = JSON.parse(row.personality_data);
        const topics = profile?.communication?.topics || [];
        topics.forEach(t => {
          const cleanT = t.toLowerCase().trim();
          topicCounts[cleanT] = (topicCounts[cleanT] || 0) + 1;
        });
      } catch (e) {
        // Ignore JSON errors
      }
    });

    const popularTopics = Object.entries(topicCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    if (popularTopics.length === 0) {
      console.log("   - No aggregated user topics/interests found.");
    } else {
      console.log("   - Top 5 popular interests discussed by users:");
      popularTopics.forEach(([topic, count], idx) => {
        console.log(`     ${idx + 1}. "${topic}" (${count} users interested)`);
      });
    }

    // 4. Memory Cleanup and Consolidation via LLM (parallel, batched)
    console.log("💤 [Bot Dreams] 4. Consolidating redundant user memories...");
    const userIds = memoryRows.map(r => r.user_id);

    // Process in batches of CONSOLIDATION_CONCURRENCY to avoid flooding the API
    for (let i = 0; i < userIds.length; i += CONSOLIDATION_CONCURRENCY) {
      const batch = userIds.slice(i, i + CONSOLIDATION_CONCURRENCY);
      const results = await Promise.allSettled(batch.map(uid => consolidateUserMemories(uid)));
      results.forEach((res, idx) => {
        if (res.status === 'rejected') {
          console.error(`     ❌ Error consolidating memories for user ${batch[idx]}:`, res.reason?.message);
        }
      });
    }

    console.log("💤 [Bot Dreams] Offline learning and database optimization completed successfully! 💤\n");
  } catch (globalErr) {
    console.error("❌ [Bot Dreams Error] Global failure in Bot Dreams optimizer:", globalErr);
  }
}

/**
 * Calculates the number of milliseconds until the next occurrence of a given hour.
 * @param {number} targetHour - Hour in local time (0–23).
 * @returns {number} Milliseconds until that hour.
 */
function msUntilHour(targetHour) {
  const now = new Date();
  const next = new Date(now);
  next.setHours(targetHour, 0, 0, 0);
  if (next <= now) {
    // Already past today's target hour — aim for tomorrow
    next.setDate(next.getDate() + 1);
  }
  return next.getTime() - now.getTime();
}

let nextDreamTimeout = null;

export function stopBotDreamsScheduler() {
  if (nextDreamTimeout) {
    clearTimeout(nextDreamTimeout);
    nextDreamTimeout = null;
  }
}

/**
 * Initializes the background scheduler to trigger Bot Dreams nightly at 3:00 AM.
 * Uses a precise setTimeout chain instead of polling to avoid unnecessary wakeups.
 */
export function startBotDreamsScheduler(client) {
  const TARGET_HOUR = 3;

  function scheduleNextRun() {
    const delay = msUntilHour(TARGET_HOUR);
    const nextRun = new Date(Date.now() + delay);
    console.log(`⏰ [Bot Dreams] Next run scheduled for ${nextRun.toLocaleString()} (in ${Math.round(delay / 60000)} minutes).`);

    nextDreamTimeout = setTimeout(async () => {
      try {
        await runBotDreams(client);
      } catch (err) {
        console.error('❌ Error in Bot Dreams scheduler:', err);
      } finally {
        // Schedule the next run after completing this one
        scheduleNextRun();
      }
    }, delay);
  }

  scheduleNextRun();
}
