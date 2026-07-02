import { 
  getRecentHistory, 
  getUserMemoryFormatted, 
  getServerMemoryFormatted, 
  applyMemoryUpdates, 
  applyPersonalityPatch, 
  updateModelScore,
  getChannelSummary,
  saveChannelSummary
} from '../database/memoryDb.js';

import { 
  getAPIKeysPool, 
  callGroqAPIWithChain, 
  TEXT_MODEL_CHAIN, 
  cleanResponse, 
  estimateTokens 
} from './groqChat.js';

import { isBotActive } from './syncManager.js';
import { waitForDb } from './dbLock.js';

function repairTruncatedJSON(jsonStr) {
  let inString = false;
  let escaped = false;
  let cleanStr = "";

  for (let i = 0; i < jsonStr.length; i++) {
    const char = jsonStr[i];
    if (escaped) {
      cleanStr += char;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      cleanStr += char;
      escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      cleanStr += char;
      continue;
    }
    cleanStr += char;
  }

  if (inString) {
    cleanStr += '"';
  }

  cleanStr = cleanStr.trim().replace(/,$/, '');

  let stack = [];
  inString = false;
  escaped = false;
  for (let i = 0; i < cleanStr.length; i++) {
    const char = cleanStr[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (char === '{') stack.push('}');
      if (char === '[') stack.push(']');
      if (char === '}') {
        if (stack[stack.length - 1] === '}') stack.pop();
      }
      if (char === ']') {
        if (stack[stack.length - 1] === ']') stack.pop();
      }
    }
  }

  while (stack.length > 0) {
    cleanStr += stack.pop();
  }

  return cleanStr;
}

export function safeExtractJSON(rawText) {
  const defaultFallback = {
    feedback: { user_sentiment: 'neutral', explanation: 'Fallback due to parsing failure' },
    personality_patch: {},
    memory_updates: '',
    channel_summary: ''
  };

  if (!rawText) return defaultFallback;

  let cleaned = rawText.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();

  try {
    return JSON.parse(cleaned);
  } catch (e) {
    const startIndex = cleaned.indexOf('{');
    if (startIndex !== -1) {
      let candidate = cleaned.slice(startIndex);
      candidate = candidate.replace(/,(\s*[\]}])/g, '$1');
      try {
        return JSON.parse(candidate);
      } catch (subErr) {
        try {
          const repaired = repairTruncatedJSON(candidate);
          return JSON.parse(repaired);
        } catch (repairErr) {
          console.error("❌ [safeExtractJSON] Repair failed:", repairErr.message);
          return defaultFallback;
        }
      }
    }
    return defaultFallback;
  }
}

/**
 * Background worker that runs when a conversation ends.
 * Analyzes the last 20 messages of the conversation to:
 * 1. Determine user sentiment/feedback on bot answers and update model scores.
 * 2. Update user personality profile.
 * 3. Update user interests.
 * 4. Improve user/server long-term memory.
 */
export async function triggerBackgroundThinking(channelId, userId, username, guildId = 'DM') {
  const userDisplay = typeof username === 'object'
    ? (username.displayName || username.username || 'unknown')
    : (username || 'unknown');
  console.log(`🧠 [Background Thinking] Starting analysis for channel ${channelId}, user ${userId} (${userDisplay})...`);
  try {
    // 1. Fetch last 20 messages
    const history = getRecentHistory(channelId, 20);
    if (!history || history.length === 0) {
      console.log(`🧠 [Background Thinking] No message history found for channel ${channelId}. Skipping.`);
      return;
    }

    // Check if there are any assistant messages to evaluate
    const hasAssistantMsg = history.some(msg => msg.role === 'assistant');
    if (!hasAssistantMsg) {
      console.log(`🧠 [Background Thinking] No bot replies in the last 20 messages of channel ${channelId}. Skipping.`);
      return;
    }

    // 2. Fetch current memories and channel summary
    const userFacts = getUserMemoryFormatted(userId) || '(None)';
    const serverFacts = (guildId && guildId !== 'DM') ? (getServerMemoryFormatted(guildId) || '(None)') : '(None)';
    const currentSummary = getChannelSummary(channelId) || '(None)';

    // Format the conversation history for the prompt
    const historyText = history.map(msg => {
      const roleName = msg.role === 'assistant' ? 'MoonStomper (Bot)' : msg.username;
      const modelInfo = msg.model_used ? ` [Model: ${msg.model_used}]` : '';
      return `${roleName}${modelInfo}: ${msg.content}`;
    }).join('\n');

    // 3. Construct prompt
    const systemPrompt = `You are a background analysis worker for the Discord bot "MoonStomper".
Your job is to analyze the last 20 messages of a conversation and output a JSON object containing:
1. "feedback": Sentiment analysis of the user's reaction to the bot's replies.
   - "user_sentiment": "positive" (user liked the answers, thanked the bot, was satisfied), "negative" (user corrected the bot, expressed frustration, called it wrong, or clicked regenerate), or "neutral" (no clear sentiment).
   - "explanation": A very brief sentence explaining why.
2. "personality_patch": A JSON patch updating the user's personality profile (tone, depth, nickname, topics/interests, knowledge, avoidances, relationship). Only include fields with clear evidence.
   - "tone": "casual" | "formal" | "playful" | "blunt" | null
   - "depth": "short" | "medium" | "detailed" | null
   - "nickname": string or null (only if they explicitly stated their name/nickname)
   - "topics_add": string[] (1-3 recurring topics/interests they talked about in this conversation)
   - "knowledge_add": string[] (new facts about their job, skills, playstyle, role)
   - "avoidances_add": string[] (things they explicitly disliked in responses)
   - "relationship": a nested object containing:
     - "familiarity": number 0.0-1.0 (increase familiarity when user shares personal details or uses casual, friendly slang; e.g. friendly teasing is a sign of high familiarity)
     - "communication_confidence": number 0.0-1.0 (how well user and bot understand each other; e.g., if there are no corrections, confidence should be high)
     - "humor_match": number 0.0-1.0 (how well the user matches the bot's jokes/banter)
     - "correction_style": "polite" | "direct" | "sarcastic" (the style in which user corrects the bot, e.g. "bro that code is trash fix it 💀" is "direct" or "sarcastic", not a negative trust delta)
3. "memory_updates": String list of memory commands (one command per line) to ADD, UPDATE, or DELETE user/server facts.
   - Available commands:
     ADD_USER_FACT: <fact>
     UPDATE_USER_FACT: <idx> | <new_fact>
     DELETE_USER_FACT: <idx>
     ADD_SERVER_FACT: <fact> (only if guildId is not "DM")
     UPDATE_SERVER_FACT: <idx> | <new_fact> (only if guildId is not "DM")
     DELETE_SERVER_FACT: <idx> (only if guildId is not "DM")
   - Facts MUST be under 60 characters and relate only to the user/server (never bot details).
   - Refer to the provided index of current facts if updating or deleting.
   - **User Correction Learning**: Look closely at the history to see if the user corrected the bot (e.g. "no that's wrong", "you got it wrong", "that is incorrect"). If a correction occurred, analyze why the previous bot response failed (e.g. misunderstood context, too generic, lacked code). Generate an ADD_USER_FACT command to store this failure reason exactly in this format: "Correction: Previous answer on [topic] failed because [misunderstood context/too generic/lacked code]".
4. "channel_summary": An updated, consolidated summary of the conversation history for this channel.
   - Review the last 20 messages and consolidate them with the existing channel summary.
   - Focus on historical continuity: summarize the main topics discussed, problems faced, and solutions found.
   - Keep it extremely concise, under 200 characters (e.g., "User is debugging Discord bot. Problem was queue latency. Solution discussed workers.").

Output ONLY valid JSON. Nothing else.`;

    const userPrompt = `--- CONTEXT ---
User ID: ${userId}
Username: ${userDisplay}
Guild ID: ${guildId}

Current User Facts:
${userFacts}

Current Server Facts:
${serverFacts}

Existing Channel Summary:
${currentSummary}

--- CONVERSATION HISTORY (LAST 20 MESSAGES) ---
${historyText}

--- REQUIRED OUTPUT FORMAT ---
{
  "feedback": {
    "user_sentiment": "positive" | "negative" | "neutral",
    "explanation": "string"
  },
  "personality_patch": {
    "tone": "casual"|"formal"|"playful"|"blunt",
    "depth": "short"|"medium"|"detailed",
    "nickname": "string",
    "topics_add": [],
    "knowledge_add": [],
    "avoidances_add": [],
    "relationship": {
      "familiarity": 0.0-1.0,
      "communication_confidence": 0.0-1.0,
      "humor_match": 0.0-1.0,
      "correction_style": "polite"|"direct"|"sarcastic"
    }
  },
  "memory_updates": "string",
  "channel_summary": "string"
}`;

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ];

    console.log(`🧠 [Background Thinking] Requesting LLM analysis for ${userId}...`);
    const keysPool = getAPIKeysPool();
    if (keysPool.length === 0) {
      console.warn('⚠️ [Background Thinking] No Groq API keys available for background analysis.');
      return;
    }
    
    const modelChain = TEXT_MODEL_CHAIN;
    const estimatedTokens = estimateTokens(systemPrompt) + estimateTokens(userPrompt);

    // Call API using the chain
    const result = await callGroqAPIWithChain(messages, modelChain, estimatedTokens, 'memory');
    if (!result || !result.content) {
      console.warn('⚠️ [Background Thinking] Empty response from Groq API.');
      return;
    }

    const parsed = safeExtractJSON(result.content);

    console.log(`🧠 [Background Thinking] LLM Analysis successful! Parsed results:`, JSON.stringify(parsed, null, 2));

    // 1. Process feedback / model scores
    const feedback = parsed.feedback;
    if (feedback && feedback.user_sentiment && feedback.user_sentiment !== 'neutral') {
      const sentiment = feedback.user_sentiment;
      const explanation = feedback.explanation || 'None';
      console.log(`🧠 [Background Thinking] User Sentiment: ${sentiment.toUpperCase()} (${explanation})`);

      const uniqueModels = new Map();
      for (const msg of history) {
        if (msg.role === 'assistant' && msg.model_used) {
          uniqueModels.set(msg.model_used, msg.category || 'general');
        }
      }

      for (const [model, category] of uniqueModels) {
        const delta = sentiment === 'positive' ? 0.05 : -0.10;
        console.log(`🧠 [Background Thinking] Updating score for model "${model}" in category "${category}": delta = ${delta}`);
        updateModelScore(model, category, delta);
      }
    }

    // 2. Process personality patch
    const patch = parsed.personality_patch;
    if (patch && Object.keys(patch).length > 0) {
      console.log(`🧠 [Background Thinking] Applying personality patch for ${userId}:`, JSON.stringify(patch));
      applyPersonalityPatch(userId, patch);
    }

    // 3. Process memory updates
    const memoryUpdates = parsed.memory_updates;
    if (memoryUpdates && memoryUpdates.trim()) {
      console.log(`🧠 [Background Thinking] Applying memory updates for ${userId}:`, memoryUpdates);
      applyMemoryUpdates(userId, memoryUpdates, guildId);
    }

    // 4. Process channel summary
    const channelSummary = parsed.channel_summary;
    if (channelSummary && channelSummary.trim()) {
      console.log(`🧠 [Background Thinking] Saving channel summary for channel ${channelId}:`, channelSummary);
      saveChannelSummary(channelId, channelSummary.trim());
    }

    console.log(`🧠 [Background Thinking] Completed background analysis for channel ${channelId}, user ${userId}.`);
  } catch (err) {
    console.error(`❌ [Background Thinking] Error running background thinker:`, err);
  }
}

let isProcessingQueue = false;
let backgroundThinkingInterval = null;

export function stopBackgroundThinkingScheduler() {
  if (backgroundThinkingInterval) {
    clearInterval(backgroundThinkingInterval);
    backgroundThinkingInterval = null;
  }
}

export async function startBackgroundThinkingScheduler(client) {
  console.log("🧠 Starting Centralized Background Thinking Queue Processor...");
  
  backgroundThinkingInterval = setInterval(async () => {
    if (!isBotActive()) return;
    if (isProcessingQueue) return; // Prevent concurrent queue sweeps
    isProcessingQueue = true;
    
    try {
      await waitForDb();
      
      // Get all pending conversations quiet for at least 2 minutes (120,000 ms)
      const now = Date.now();
      const cutoff = now - (2 * 60 * 1000);
      
      const { getExpiredPendingConversations, removePendingConversation } = await import('../database/memoryDb.js');
      const pending = getExpiredPendingConversations(cutoff);
      
      if (pending && pending.length > 0) {
        console.log(`🧠 [Queue Processor] Found ${pending.length} quiet channels requiring background analysis. Processing sequentially...`);
        for (const convo of pending) {
          try {
            await triggerBackgroundThinking(convo.channel_id, convo.user_id, convo.username, convo.guild_id);
          } catch (err) {
            console.error(`❌ [Queue Processor] Error processing channel ${convo.channel_id}:`, err);
          } finally {
            removePendingConversation(convo.channel_id);
          }
        }
      }
    } catch (err) {
      console.error('❌ Error in background thinking queue loop:', err);
    } finally {
      isProcessingQueue = false;
    }
  }, 30000); // Check every 30 seconds
}
