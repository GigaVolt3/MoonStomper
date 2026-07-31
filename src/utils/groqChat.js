import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getUserMemory, saveUserMemory, getUserMemoryList, getUserMemoryObjects, getServerMemoryObjects, saveUserMemoryList, getUserMemoryFormatted, applyMemoryUpdates, getServerMemoryFormatted, getServerMemoryList, cleanFact, getActiveKeys, incrementKeyUsage, incrementRequestsServed, disableKeyAutomatically, getModelPerformanceScores, updateModelScore, getLastAssistantMessage, recordMemoryUsage, recordServerMemoryUsage, incrementKeyTokens, applyPersonalityPatch, formatPersonalityForPrompt, getRecentHistory, getChannelSummary, parseFactLine, getImageDescription, saveImageDescription, incrementDailyModelUsage, getDailyModelUsage } from '../database/memoryDb.js';
import { getProfile, hasProfile, getGuildConfig } from '../database/db.js';

import {
  PRIMARY_MODEL, FALLBACK_MODEL, TEXT_MODEL_CHAIN, VISION_MODEL, AUDIO_MODEL, AUDIO_FALLBACK, MEMORY_MODEL,
  MODEL_LIMITS, GROQ_URL,
  sleep, fetchWithTimeout, getModelTPM, getPromptBudget, isPeakUsage,
  recordTokenUsage, getTokensUsed, getTokensRemaining, isModelNearLimit,
  selectAndSortModels, sortByMostRemaining, getAPIKeysPool,
  markKeyFailure, markKeyRateLimited, isKeyRateLimited, selectBestKey,
  Semaphore, requestSemaphore, parseResetMs,
  executeRequest, callGroqAPIWithChain, callGroqAPIWithChainStreaming, callGroqAPIWithFallback,
  cleanResponse, estimateTokens,
  getActiveRequestsCount, incrementActiveRequests, decrementActiveRequests
} from './modelRouter.js';

import {
  classifyComplexity, analyzeMessageIntent, needsContextHistory, routeMessage,
  getUniqueAccountsCount, getModelDailyUsagePercent, getHealthyModelsCount,
  getModelHealthScore, shouldDisableRacing, calculateCapacity,
  determineIntelligenceTier, judgeMessageTrigger
} from './messageClassifier.js';

import {
  getJudgeCriticModel, getArchitectModel, getCriticModel,
  getAlternativeThinkerModel, getSpeedRunnerModel,
  runCriticPass, runFinalizerPass, runDebateMode
} from './criticPasses.js';

import {
  transcribeAudio, analyzeImage, getOrAnalyzeImage, generateImageBuffer
} from './mediaHandlers.js';

import {
  isPipelineEnabled, buildContextBlock, recallMemoryModel, buildPipelineSystemPrompt,
  invalidateUserMemoryCache, getPipelineStats
} from './modelPipeline.js';

let getPlayer = null;
try {
  const gameDb = await import('../game/database/db.js');
  getPlayer = gameDb.getPlayer;
} catch (err) {
  console.log('ℹ️ [Game Plugin] Game database getPlayer query disabled.');
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Re-export everything for backwards compatibility
export {
  PRIMARY_MODEL, TEXT_MODEL_CHAIN, VISION_MODEL, AUDIO_MODEL, AUDIO_FALLBACK, MEMORY_MODEL,
  MODEL_LIMITS, GROQ_URL,
  sleep, fetchWithTimeout, getModelTPM, getPromptBudget, isPeakUsage,
  recordTokenUsage, getTokensUsed, getTokensRemaining, isModelNearLimit,
  selectAndSortModels, sortByMostRemaining, getAPIKeysPool,
  markKeyFailure, markKeyRateLimited, isKeyRateLimited, selectBestKey,
  Semaphore, requestSemaphore, parseResetMs,
  executeRequest, callGroqAPIWithChain, callGroqAPIWithFallback,
  cleanResponse, estimateTokens,
  classifyComplexity, analyzeMessageIntent, needsContextHistory, routeMessage,
  getUniqueAccountsCount, getModelDailyUsagePercent, getHealthyModelsCount,
  getModelHealthScore, shouldDisableRacing, calculateCapacity,
  determineIntelligenceTier, judgeMessageTrigger,
  getJudgeCriticModel, getArchitectModel, getCriticModel,
  getAlternativeThinkerModel, getSpeedRunnerModel,
  runCriticPass, runFinalizerPass, runDebateMode,
  transcribeAudio, analyzeImage, getOrAnalyzeImage, generateImageBuffer
};

// ── Player paths cache ───────────────────────────────────────────────────────
let playerPathsCache = null;
let playerPathsMtime = 0;

function loadPlayerPathsCache(indexPath) {
  let mtime = 0;
  try {
    mtime = fs.statSync(indexPath).mtimeMs;
  } catch (e) {
    return {};
  }
  if (playerPathsCache !== null && mtime <= playerPathsMtime) {
    return playerPathsCache;
  }
  try {
    const raw = fs.readFileSync(indexPath, 'utf-8');
    playerPathsCache = JSON.parse(raw);
    playerPathsMtime = mtime;
    return playerPathsCache;
  } catch (e) {
    return {};
  }
}

// ── Memory update debounce ────────────────────────────────────────────────────
const MEMORY_DEBOUNCE_MS = 3 * 60 * 1000;
const MAP_TTL_MS = 30 * 60 * 1000;
const lastMemoryUpdateTime = new Map();

function shouldRunMemoryUpdate(userId) {
  const last = lastMemoryUpdateTime.get(userId);
  if (!last) return true;
  return Date.now() - last >= MEMORY_DEBOUNCE_MS;
}

function markMemoryUpdateRan(userId) {
  lastMemoryUpdateTime.set(userId, Date.now());
}

export function pruneStaleMaps() {
  const now = Date.now();
  for (const [key, ts] of lastMemoryUpdateTime) {
    if (now - ts > MAP_TTL_MS) lastMemoryUpdateTime.delete(key);
  }
  for (const [key, ts] of lastPersonalityUpdateMs) {
    if (now - ts > MAP_TTL_MS) lastPersonalityUpdateMs.delete(key);
  }
}

// Auto-prune stale maps every 30 minutes
setInterval(() => pruneStaleMaps(), MAP_TTL_MS).unref();

// Keep old name as alias for any external callers
const stripSelfPrefix = cleanResponse;

/**
 * Trims message history to ensure the total estimated prompt tokens stay under
 * the specified limit. Removes oldest messages one by one until under budget.
 */
export function enforceTokenBudget(systemPrompt, history, userPrompt, tokenLimit) {
  const estimatedTotal = estimateTokens(systemPrompt) + estimateTokens(userPrompt);
  
  if (estimatedTotal >= tokenLimit) {
    return [];
  }

  const tokenCounts = history.map(msg => estimateTokens(msg.content));
  let historyTokens = tokenCounts.reduce((acc, t) => acc + t, 0);
  let startIdx = 0;

  while (estimatedTotal + historyTokens > tokenLimit && startIdx < tokenCounts.length) {
    historyTokens -= tokenCounts[startIdx];
    startIdx++;
  }

  return startIdx === 0 ? history : history.slice(startIdx);
}

/**
 * Resolves any malformed user mentions in the bot's response (e.g. <@username> or plain @username)
 * to valid Discord numeric mentions (e.g. <@userID>).
 */
export function resolveUserMentions(text, usernameToId) {
  if (!text || !usernameToId || usernameToId.size === 0) return text;

  let resolved = text.replace(/<@([^>]+)>/g, (match, name) => {
    if (/^[&!]?\d+$/.test(name)) {
      return match;
    }

    const cleanName = name.replace(/^@/, '').trim().toLowerCase();
    for (const [key, id] of usernameToId.entries()) {
      if (key.toLowerCase() === cleanName) {
        return `<@${id}>`;
      }
    }
    return match;
  });

  const sortedNames = [...usernameToId.keys()].sort((a, b) => b.length - a.length);

  for (const name of sortedNames) {
    if (name.length < 3) continue;
    if (['none', 'null', 'undefined', 'unknown'].includes(name.toLowerCase())) continue;

    const id = usernameToId.get(name);
    const escapedName = name.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
    const regex = new RegExp(`(?<![\\w<])@${escapedName}(?![\\w])`, 'gi');
    resolved = resolved.replace(regex, `<@${id}>`);
  }

  return resolved;
}

/**
 * Utility to parse the Central Brain decision format.
 */
export function parseBrainResponse(responseText) {
  if (!responseText) {
    return { text: '', action: 'TEXT_ONLY', imagePrompt: '', memoryUpdates: null };
  }

  const trimmed = responseText.trim();
  if (trimmed === '[IGNORE]' || cleanResponse(trimmed) === '[IGNORE]') {
    return { text: '[IGNORE]', action: 'TEXT_ONLY', imagePrompt: '', memoryUpdates: null };
  }

  let action = 'TEXT_ONLY';
  let imagePrompt = '';
  let replyText = '';
  let memoryUpdates = null;

  const actionMatch = responseText.match(/<action>([\s\S]*?)<\/action>/i);
  if (actionMatch) {
    const act = actionMatch[1].trim().toUpperCase();
    if (['TEXT_ONLY', 'TEXT_AND_IMAGE', 'IMAGE_ONLY'].includes(act)) {
      action = act;
    } else if (act.includes('IMAGE') && act.includes('TEXT')) {
      action = 'TEXT_AND_IMAGE';
    } else if (act.includes('IMAGE')) {
      action = 'IMAGE_ONLY';
    }
  }

  const promptMatch = responseText.match(/<image_prompt>([\s\S]*?)<\/image_prompt>/i);
  if (promptMatch) {
    imagePrompt = promptMatch[1].trim();
  }

  const memoryMatch = responseText.match(/<memory_update>([\s\S]*?)<\/memory_update>/i);
  if (memoryMatch) {
    memoryUpdates = memoryMatch[1].trim();
  }

  const replyMatch = responseText.match(/<reply>([\s\S]*?)<\/reply>/i);
  if (replyMatch) {
    replyText = replyMatch[1].trim();
  } else {
    replyText = responseText.replace(/<decision>[\s\S]*?<\/decision>/gi, '').trim();
    replyText = replyText.replace(/<\/?reply>/gi, '').trim();
  }

  replyText = cleanResponse(replyText);

  if ((action === 'TEXT_AND_IMAGE' || action === 'IMAGE_ONLY') && !imagePrompt) {
    action = 'TEXT_ONLY';
  }

  return { text: replyText, action, imagePrompt, memoryUpdates };
}

// ── Hybrid Semantic Memory Helpers ─────────────────────────────────────────────

const CONCEPT_MAP = [
  new Set(['fps', 'shooter', 'shooters', 'shooting']),
  new Set(['gaming', 'games', 'game', 'play', 'playing']),
  new Set(['coding', 'developer', 'develop', 'programming', 'programmer', 'code', 'script', 'software']),
  new Set(['like', 'enjoy', 'love', 'prefer', 'fan', 'hobby', 'hobbies']),
  new Set(['discord', 'bot', 'companion', 'chat', 'chatbot']),
  new Set(['wuxia', 'martial', 'combat', 'fight', 'arts', 'swordplay']),
  new Set(['weapon', 'weapons', 'sword', 'blade', 'fan', 'umbrella', 'spear', 'dart']),
  new Set(['partner', 'partners', 'relationship', 'disciple', 'disciples', 'friend', 'friends'])
];

export function areSynonyms(word1, word2) {
  for (const conceptSet of CONCEPT_MAP) {
    if (conceptSet.has(word1) && conceptSet.has(word2)) {
      return true;
    }
  }
  return false;
}

export function getCharBigrams(word) {
  const bigrams = new Set();
  for (let i = 0; i < word.length - 1; i++) {
    bigrams.add(word.substring(i, i + 2));
  }
  return bigrams;
}

export function bigramSimilarity(word1, word2) {
  const b1 = getCharBigrams(word1);
  const b2 = getCharBigrams(word2);
  if (b1.size === 0 || b2.size === 0) return 0;
  
  let intersection = 0;
  for (const val of b1) {
    if (b2.has(val)) {
      intersection++;
    }
  }
  return intersection / (b1.size + b2.size - intersection);
}

function detectFactType(text, importance) {
  if (!text) return 'preference';
  const lower = text.toLowerCase();
  if (lower.includes('name') || lower.includes('born') || lower.includes('age') || lower.includes('live')) return 'identity';
  if (importance >= 8) return 'identity';
  if (lower.includes('favorite') || lower.includes('prefer') || lower.includes('like') || lower.includes('enjoy')) return 'preference';
  if (lower.includes('can') || lower.includes('know') || lower.includes('skill') || lower.includes('use')) return 'skill';
  if (lower.includes('today') || lower.includes('now') || lower.includes('currently') || lower.includes('today')) return 'temporary';
  return 'preference';
}

/**
 * Ranks facts based on keyword overlap and semantic concept/stem similarity with the current user prompt and recent history.
 */
export function rankFacts(factsList, userPrompt, historyText, limit = 3) {
  if (!factsList || factsList.length === 0) return [];

  const stopWords = new Set([
    'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'else', 'to', 'for', 
    'in', 'on', 'at', 'by', 'from', 'with', 'about', 'against', 'between', 
    'into', 'through', 'during', 'before', 'after', 'above', 'below', 'of',
    'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 
    'had', 'having', 'do', 'does', 'did', 'doing', 'i', 'you', 'he', 'she', 
    'it', 'we', 'they', 'my', 'your', 'his', 'her', 'its', 'our', 'their',
    'me', 'him', 'them', 'us', 'what', 'which', 'who', 'whom', 'this', 'that',
    'these', 'those', 'please', 'can', 'could', 'would', 'should', 'will'
  ]);

  const cleanWords = (text) => {
    return (text || '')
      .toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 1 && !stopWords.has(w));
  };

  const queryWords = cleanWords(userPrompt);
  const historyWords = cleanWords(historyText);
  const allQueryWords = new Set([...queryWords, ...historyWords]);

  const mapToText = (fact) => {
    if (fact && typeof fact === 'object') return fact.text || '';
    return parseFactLine(fact).text;
  };

  if (allQueryWords.size === 0) {
    return factsList.slice(0, limit).map(mapToText);
  }

  const scored = factsList.map((fact, idx) => {
    let factText = '';
    let importanceScore = 5;
    let type = 'preference';
    let lastUsedMs = Date.now();

    if (fact && typeof fact === 'object') {
      factText = fact.text || '';
      importanceScore = typeof fact.importance === 'number' ? fact.importance : 5;
      type = fact.type || 'preference';
      lastUsedMs = typeof fact.last_used === 'number' ? fact.last_used : Date.now();
    } else {
      const parsed = parseFactLine(fact);
      factText = parsed.text;
      importanceScore = parsed.importance;
      type = detectFactType(parsed.text, parsed.importance);
      lastUsedMs = Date.now();
    }

    const decayRates = {
      identity: 0,
      preference: 0.005,
      skill: 0.01,
      temporary: 0.1
    };

    const ageDays = (Date.now() - lastUsedMs) / (1000 * 60 * 60 * 24);
    const decayRate = decayRates[type] !== undefined ? decayRates[type] : 0.005;
    const decay = Math.exp(-ageDays * decayRate);

    const factWords = cleanWords(factText);

    let keywordScore = 0;
    for (const w of factWords) {
      if (allQueryWords.has(w)) {
        keywordScore += 10;
      }
    }

    let semanticScore = 0;
    for (const fw of factWords) {
      let foundSynonym = false;
      for (const qw of allQueryWords) {
        if (areSynonyms(fw, qw)) {
          semanticScore += 10;
          foundSynonym = true;
          break;
        }
      }
      
      if (!foundSynonym) {
        let maxSim = 0;
        for (const qw of allQueryWords) {
          const sim = bigramSimilarity(fw, qw);
          if (sim > maxSim) maxSim = sim;
        }
        if (maxSim > 0.6) {
          semanticScore += maxSim * 10;
        }
      }
    }

    const recencyBoost = (factsList.length - idx) * 0.01;

    let finalScore = (keywordScore * 0.4) + (semanticScore * 0.6) + (importanceScore * 0.2 * decay) + recencyBoost;

    if (factText.startsWith('Correction:')) {
      finalScore += 100;
    }

    return { text: factText, score: finalScore };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(item => item.text);
}

/**
 * Builds a highly optimized context string for the user and server.
 */
export function buildOptimizedContext(userId, guildId, userPrompt, history = [], lastBotReply = null, channelId = null, budgets = {}) {
  const historyText = history.slice(-3).map(m => m.content).join(' ');

  let profileSummary = '';
  let ignSeed = null;

  let rpgStats = '';
  try {
    if (getPlayer) {
      const rpgPlayer = getPlayer(userId);
      if (rpgPlayer) {
        rpgStats = `Game Level: ${rpgPlayer.level} | Cultivation Realm: ${rpgPlayer.realm} | Sect: ${rpgPlayer.sect || 'Sectless'} | Gold: ${rpgPlayer.gold} coins | HP: ${rpgPlayer.hp} | Qi: ${rpgPlayer.qi} | Stamina: ${rpgPlayer.stamina}/${rpgPlayer.max_stamina}`;
      }
    }
  } catch (err) {
  }

  if (hasProfile(userId)) {
    const p = getProfile(userId);
    const parts = [];
    if (p.game_username) {
      parts.push(`IGN: "${p.game_username}"`);
      ignSeed = p.game_username;
    }
    if (p.sect && p.sect !== 'None') parts.push(`Sect: ${p.sect}`);
    
    const weapons = [];
    if (p.loadout?.primary && p.loadout.primary !== 'None') weapons.push(p.loadout.primary);
    if (p.loadout?.secondary && p.loadout.secondary !== 'None') weapons.push(p.loadout.secondary);
    if (weapons.length > 0) parts.push(`Weapons: ${weapons.join('/')}`);

    const arts = [];
    if (p.inner_ways) {
      for (const slot of Object.values(p.inner_ways)) {
        if (slot && slot.name && slot.name !== 'None') arts.push(slot.name);
      }
    }
    if (arts.length > 0) parts.push(`Inner Ways: ${arts.join(', ')}`);

    if (p.vacation?.on_vacation || p.leave_status?.on_leave) {
      parts.push(`Status: On Leave/Vacation`);
    }

    if (parts.length > 0) {
      profileSummary = `Your Profile: ${parts.join(' | ')}`;
      if (rpgStats) {
        profileSummary += `\nYour RPG Game Stats: ${rpgStats}`;
      }
    } else if (rpgStats) {
      profileSummary = `Your RPG Game Stats: ${rpgStats}`;
    }
  } else if (rpgStats) {
    profileSummary = `Your RPG Game Stats: ${rpgStats}`;
  }

  const isContinuation = /^(why|explain|tell me more|continue|do that|how|what|go on)\??$/i.test(userPrompt.trim());
  if (isContinuation && lastBotReply) {
    profileSummary = `\nContext: This is a continuation of the bot's last reply. Last reply from MoonStomper was:\n"${lastBotReply}"\n${profileSummary}`;
  }

  const profileBudget = budgets.user_profile || 200;
  if (profileSummary && estimateTokens(profileSummary) > profileBudget) {
    profileSummary = profileSummary.slice(0, profileBudget * 4);
  }

  const personalityBlock = formatPersonalityForPrompt(userId, ignSeed);

  const memoryBudget = budgets.memory || 500;
  let currentMemoryTokens = 0;

  const userFactsRaw = getUserMemoryObjects(userId);
  const relevantUserFacts = rankFacts(userFactsRaw, userPrompt, historyText, 5);

  const chosenUserFacts = [];
  for (const fact of relevantUserFacts) {
    const tokens = estimateTokens(`[${chosenUserFacts.length + 1}] ${fact}\n`);
    if (currentMemoryTokens + tokens <= memoryBudget) {
      chosenUserFacts.push(fact);
      currentMemoryTokens += tokens;
    } else {
      break;
    }
  }

  if (chosenUserFacts.length > 0) {
    recordMemoryUsage(userId, chosenUserFacts);
  }
  const userMemoryFormatted = chosenUserFacts.length > 0
    ? chosenUserFacts.map((f, i) => `[${i+1}] ${f}`).join('\n')
    : '(None)';

  let serverMemoryFormatted = '';
  if (guildId && guildId !== 'DM') {
    const serverFactsRaw = getServerMemoryObjects(guildId);
    const relevantServerFacts = rankFacts(serverFactsRaw, userPrompt, historyText, 5);

    const chosenServerFacts = [];
    for (const fact of relevantServerFacts) {
      const tokens = estimateTokens(`[${chosenServerFacts.length + 1}] ${fact}\n`);
      if (currentMemoryTokens + tokens <= memoryBudget) {
        chosenServerFacts.push(fact);
        currentMemoryTokens += tokens;
      } else {
        break;
      }
    }

    if (chosenServerFacts.length > 0) {
      recordServerMemoryUsage(guildId, chosenServerFacts);
      serverMemoryFormatted = chosenServerFacts.map((f, i) => `[${i+1}] ${f}`).join('\n');
    }
  }

  let channelSummaryFormatted = '';
  if (channelId) {
    const rawSummary = getChannelSummary(channelId);
    if (rawSummary) {
      channelSummaryFormatted = rawSummary;
    }
  }

  return {
    profileSummary,
    personalityBlock,
    userMemoryFormatted,
    serverMemoryFormatted,
    channelSummaryFormatted
  };
}

/**
 * Parses the Compound Model response XML tags.
 */
function extractTagContent(text, tagName) {
  if (!text) return null;
  const selfClosingRegex = new RegExp(`<${tagName}\\s*\\/>`, 'i');
  if (selfClosingRegex.test(text)) {
    return '';
  }
  const pairRegex = new RegExp(`<${tagName}(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/\\s*${tagName}\\s*>`, 'i');
  const match = text.match(pairRegex);
  return match ? match[1] : null;
}

export function parseCompoundResponse(responseText) {
  let shouldReply = false;
  let intent = '';
  let userBehavior = '';
  let memoryUpdates = '';
  let requiredAction = 'NONE';
  let imagePrompt = '';
  let selfReflection = '';

  if (!responseText) {
    return { shouldReply, intent, userBehavior, memoryUpdates, requiredAction, imagePrompt, selfReflection };
  }

  const clean = cleanResponse(responseText);

  const replyContent = extractTagContent(clean, 'should_reply');
  if (replyContent !== null) {
    shouldReply = replyContent.trim().toLowerCase() === 'true';
  }

  const intentContent = extractTagContent(clean, 'intent');
  if (intentContent !== null) intent = intentContent.trim();

  const behaviorContent = extractTagContent(clean, 'user_behavior');
  if (behaviorContent !== null) userBehavior = behaviorContent.trim();

  const memoryContent = extractTagContent(clean, 'memory_updates') ?? extractTagContent(clean, 'memory_update');
  if (memoryContent !== null) memoryUpdates = memoryContent.trim();

  const actionContent = extractTagContent(clean, 'required_action');
  if (actionContent !== null) requiredAction = actionContent.trim().toUpperCase();

  const imgContent = extractTagContent(clean, 'image_prompt');
  if (imgContent !== null) imagePrompt = imgContent.trim();

  const reflectionContent = extractTagContent(clean, 'self_reflection');
  if (reflectionContent !== null) selfReflection = reflectionContent.trim();

  return { shouldReply, intent, userBehavior, memoryUpdates, requiredAction, imagePrompt, selfReflection };
}

function buildPlayerDirectoryHint(playerPathsIndex) {
  if (!playerPathsIndex.players || Object.keys(playerPathsIndex.players).length === 0) return '';
  const entries = Object.entries(playerPathsIndex.players).map(([id, info]) => {
    const name = info.game_username || info.username || id;
    return `${name} → <@${id}>`;
  });
  return entries.join('\n');
}

/**
 * Response Quality Predictor: Evaluates a draft response against quality guidelines using llama-3.1-8b-instant.
 */
export async function runResponseQualityCheck(userPrompt, draftReply, systemPrompt) {
  const keysPool = getAPIKeysPool();
  if (keysPool.length === 0) {
    throw new Error('No Groq API Keys available for quality check.');
  }

  const qualityPrompt = `You are a Response Quality Evaluator. Analyze the draft response against the user prompt and instructions.

Evaluate these metrics for the draft response:
1. "accuracy": score 1-10 (how accurate/correct is the information?)
2. "personality": score 1-10 (how well does it match the character/style guidelines?)
3. "answered_question": "yes" | "no" (did it actually address the user's question?)
4. "too_long": "yes" | "no" (is the response too long/wordy/overly detailed?)
5. "score": score 1-10 (overall quality score, representing the minimum of accuracy/personality, or low if unanswered/too long)

Rules for "score":
- If "answered_question" is "no", "score" must be < 5.
- If "too_long" is "yes", "score" must be < 6.
- The overall "score" should reflect a balanced evaluation of accuracy and personality.

Context:
User Prompt: "${userPrompt}"
System Guidelines: "${systemPrompt.slice(0, 1500)}..."

Draft Response to Evaluate:
"${draftReply}"

Output ONLY a valid JSON object. Do NOT copy any placeholder example values. Calculate the actual grades for the draft response.
Format template (do not output these literal strings for numbers, insert the actual calculated grades):
{
  "accuracy": <integer 1-10>,
  "personality": <integer 1-10>,
  "answered_question": "yes" | "no",
  "too_long": "yes" | "no",
  "score": <number 1-10>
}`;

  const messages = [
    { role: 'user', content: qualityPrompt }
  ];

  const key = selectBestKey(keysPool, 'classifier');
  const response = await fetchWithTimeout(GROQ_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${key.key}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'llama-3.1-8b-instant',
      messages,
      temperature: 0,
      max_tokens: 100,
      response_format: { type: "json_object" }
    })
  });

  if (!response.ok) {
    throw new Error(`Groq API returned status ${response.status}`);
  }

  const data = await response.json();
  const text = data.choices?.[0]?.message?.content?.trim() || '';
  const parsed = JSON.parse(text);

  return {
    accuracy: typeof parsed.accuracy === 'number' ? parsed.accuracy : 8,
    personality: typeof parsed.personality === 'number' ? parsed.personality : 8,
    answered_question: parsed.answered_question === 'yes' ? 'yes' : 'no',
    too_long: parsed.too_long === 'yes' ? 'yes' : 'no',
    score: typeof parsed.score === 'number' ? parsed.score : 8
  };
}

async function runSpeculativeExecution(combinedMessages, modelChain, estimatedInputTokens, category, keysPool, analysis, systemPrompt, userPrompt, guildId) {
  const fastController = new AbortController();
  const smartController = new AbortController();
  
  let smartAborted = false;
  let smartTriggered = false;
  let smartPromiseResolver;
  let smartPromiseRejecter;
  
  const smartPromise = new Promise((resolve, reject) => {
    smartPromiseResolver = resolve;
    smartPromiseRejecter = reject;
  });

  const fastPromise = (async () => {
    console.log("📡 [Speculative Execution] Starting fast model call concurrently...");
    const fastChain = [PRIMARY_MODEL, ...TEXT_MODEL_CHAIN.filter(m => m !== PRIMARY_MODEL)];
    const result = await callGroqAPIWithChain(combinedMessages, fastChain, estimatedInputTokens, category, fastController.signal, guildId);
    
    const parsed = parseCompoundResponse(result.content);
    let selfConfidence = 0.8;
    if (parsed.selfReflection) {
      const match = parsed.selfReflection.match(/confidence:\s*(\d+)%/i);
      if (match) {
        selfConfidence = parseInt(match[1], 10) / 100;
      }
    }
    
    let replyText = parsed.intent || '';
    const replyTagMatch = result.content.match(/<reply>([\s\S]*?)<\/reply>/i);
    if (replyTagMatch) {
      replyText = cleanResponse(replyTagMatch[1].trim());
    }
    
    let judgeScore = 0.8;
    try {
      console.log(`🔍 [Speculative Execution] Evaluating fast model response quality...`);
      const quality = await runResponseQualityCheck(userPrompt, replyText, systemPrompt);
      judgeScore = quality.score / 10;
      console.log(`🔍 [Speculative Execution] Fast model judge score: ${quality.score}/10`);
    } catch (err) {
      console.warn("⚠️ [Speculative Execution] Quality check failed, using default judgeScore:", err.message);
    }
    
    const complexity = analysis?.complexity !== undefined ? analysis.complexity : 1;
    const difficultyMapping = { 0: 1.0, 1: 0.9, 2: 0.7, 3: 0.4, 4: 0.1 };
    const taskDifficultyMatch = difficultyMapping[complexity] !== undefined ? difficultyMapping[complexity] : 0.5;
    
    const combinedConfidence = (selfConfidence * 0.4) + (judgeScore * 0.4) + (taskDifficultyMatch * 0.2);
    console.log(`🧠 [Speculative Execution] Calibrated confidence calculation:
       - Self-reflection confidence: ${(selfConfidence * 100).toFixed(0)}%
       - Judge score confidence: ${(judgeScore * 100).toFixed(0)}%
       - Task difficulty match: ${(taskDifficultyMatch * 100).toFixed(0)}%
       - COMBINED CONFIDENCE: ${(combinedConfidence * 100).toFixed(0)}% (threshold >= 75%)`);
    
    if (combinedConfidence >= 0.75) {
      console.log(`✅ [Speculative Execution] Fast model accepted (confidence ${(combinedConfidence * 100).toFixed(0)}% >= 75%). Aborting smart model.`);
      smartAborted = true;
      smartController.abort();
      return { content: result.content, actualTokens: result.actualTokens, model: result.model, source: 'fast', keyId: result.keyId, originalContent: result.originalContent };
    } else {
      console.log(`⏩ [Speculative Execution] Fast model rejected (confidence ${(combinedConfidence * 100).toFixed(0)}% < 75%). Defaulting to smart model.`);
      if (!smartTriggered) {
        triggerSmartModel();
      }
      throw new Error('Low confidence');
    }
  })();

  const triggerSmartModel = async () => {
    if (smartTriggered || smartAborted) return;
    smartTriggered = true;
    
    try {
      console.log("📡 [Speculative Execution] Starting smart model call...");
      const smartChain = modelChain.filter(m => m !== PRIMARY_MODEL);
      if (smartChain.length === 0) smartChain.push(FALLBACK_MODEL);
      
      const result = await callGroqAPIWithChain(combinedMessages, smartChain, estimatedInputTokens, category, smartController.signal, guildId);
      smartPromiseResolver({ content: result.content, actualTokens: result.actualTokens, model: result.model, source: 'smart', keyId: result.keyId, originalContent: result.originalContent });
    } catch (err) {
      smartPromiseRejecter(err);
    }
  };

  sleep(500).then(() => {
    if (!smartAborted) {
      triggerSmartModel();
    }
  });

  try {
    const winner = await Promise.race([
      fastPromise,
      smartPromise
    ]);
    if (winner.source === 'smart') {
      fastController.abort();
    } else {
      smartController.abort();
    }
    return winner;
  } catch (err) {
    console.log(`📡 [Speculative Execution] Race promise rejected/fallback triggered: ${err.message}. Awaiting smart model...`);
    if (!smartTriggered) {
      triggerSmartModel();
    }
    return await smartPromise;
  }
}

/**
 * Generates a chatbot response customized for the user, server, and past memories.
 */
export async function generateChatResponse(userId, username, channelId, userPrompt, history = [], guildName = 'Wanderer Guild', isPassive = false, imageUrl = null, inputMedium = 'text', returnObject = false, isFollowUp = false, guildId = 'DM', lastBotReply = null, isRegenerate = false, requestedModel = null) {
  incrementActiveRequests();
  try {
    let displayName = username;
    let rawUsername = username;
    if (typeof username === 'object' && username !== null) {
      rawUsername = username.username;
      displayName = username.displayName || rawUsername;
    }

    const keysPool = getAPIKeysPool(guildId);
    const complexity = classifyComplexity(userPrompt);
    const capacity = calculateCapacity(keysPool);
    const tierNumber = determineIntelligenceTier(complexity, capacity);

    let historyLimit = 5;
    let tokenBudget = 3600;
    let passes = 1;
    let intelligenceMode = 'Tier 1: Normal';

    if (tierNumber === 0) {
      historyLimit = 0;
      tokenBudget = 3600;
      passes = 1;
      intelligenceMode = 'Tier 0: Instant';
    } else if (tierNumber === 1) {
      historyLimit = 5;
      tokenBudget = 3600;
      passes = 1;
      intelligenceMode = 'Tier 1: Normal';
    } else if (tierNumber === 2) {
      historyLimit = 15;
      tokenBudget = 7200;
      passes = 2;
      intelligenceMode = 'Tier 2: Smart';
    } else if (tierNumber === 3) {
      historyLimit = 30;
      tokenBudget = 18000;
      passes = 3;
      intelligenceMode = 'Tier 3: Deep';
    } else if (tierNumber === 4) {
      historyLimit = 30;
      tokenBudget = 18000;
      passes = 4;
      intelligenceMode = 'Tier 4: Extreme';
    }

    const isCheapBudget = (tierNumber === 0) && !imageUrl;

    let useHistory = true;
    let category = 'general';
    let routingMode = 'FAST';
    let emotion = 'serious';
    let needsCriticPass = false;
    let needsDebateMode = false;
    let analysis = null;

    if (isCheapBudget) {
      console.log(`⚡ [Thinking Budget] Simple/short prompt detected. Routing to FAST/CHEAP budget.`);
      useHistory = false;
      routingMode = 'FAST';
      passes = 1;
      intelligenceMode = 'Tier 0: Instant';
    } else {
      if (isRegenerate) {
        historyLimit = Math.max(historyLimit, 15);
        tokenBudget = 18000;
        passes = Math.max(passes, 1);
        intelligenceMode = `Regeneration Mode (Upgraded model + context)`;
      }

      console.log(`🏆 [Intelligence Tier] ${intelligenceMode} | Complexity=${complexity} | Capacity=${capacity} | Passes=${passes}`);

      if (keysPool.length > 0) {
        const classifierKey = selectBestKey(keysPool, 'classifier');
        analysis = await analyzeMessageIntent(userPrompt, classifierKey.key);
        useHistory = analysis.needs_context;
        category = analysis.category;
        
        const lowerPrompt = userPrompt.toLowerCase();
        const contextTriggers = [
          'above', 'below', 'that', 'these', 'those', 'it', 'them', 'him', 'her',
          'prev', 'previous', 'earlier', 'before', 'stats', 'status', 'explain',
          'what did', 'why did', 'how did', 'who did', 'what was', 'why was',
          'how was', 'who was', 'again', 'last', 'latter', 'former', 'referred',
          'referring', 'replied', 'reply', 'translate', 'summarize', 'summary',
          'bot', 'moonstomper', 'stomper'
        ];
        const isReplying = lowerPrompt.includes('[replying to');
        const forcesContext = isReplying || contextTriggers.some(trigger => {
          const regex = new RegExp(`\\b${trigger}\\b`, 'i');
          return regex.test(lowerPrompt);
        });
        if (forcesContext) {
          console.log(`🧠 [Heuristic Override] Forcing useHistory = true due to context keywords/reply status (Prompt: "${userPrompt.slice(0, 40)}...")`);
          useHistory = true;
        }
        emotion = analysis.emotion || 'serious';
        routingMode = analysis.routing_mode || 'FAST';

        if (emotion === 'joking' || category === 'creative') {
          category = 'roleplay';
        }

        if (category === 'coding' || category === 'math') {
          routingMode = 'DEEP';
        }
      }

      needsCriticPass = passes >= 3 && (routingMode === 'DEEP' || routingMode === 'DEBATE');
      needsDebateMode  = passes >= 4 && routingMode === 'DEEP';

      console.log(`🧭 [Routing] Mode=${routingMode} | Critic=${needsCriticPass} | Debate=${needsDebateMode} | Category=${category} | Emotion=${emotion}`);
    }

    try {
      const lastBotMsg = getLastAssistantMessage(channelId);
      if (lastBotMsg && lastBotMsg.model_used) {
        const rewardCategory = lastBotMsg.category || category;
        updateModelScore(lastBotMsg.model_used, rewardCategory, 0.05);
        console.log(`👍 [A/B Feedback] User replied in channel. Rewarded "${lastBotMsg.model_used}" under category "${rewardCategory}" (+0.05).`);
      }
    } catch (err) {
      console.error("⚠️ [A/B Feedback Error] Failed to update model score:", err.message);
    }

    const contextBudget = analysis?.context_budget || { history: 1000, memory: 500, user_profile: 200 };

    let activeHistory = useHistory ? history.slice(-historyLimit) : [];

    let historyTokens = activeHistory.reduce((acc, msg) => acc + estimateTokens(msg.content), 0);
    while (historyTokens > contextBudget.history && activeHistory.length > 0) {
      activeHistory.shift();
      historyTokens = activeHistory.reduce((acc, msg) => acc + estimateTokens(msg.content), 0);
    }

    // ── 3-Model Pipeline: compress context via template (M1) + memory recall (M2) ──
    let pipelineContextBlock = null;
    let pipelineMemoryBlock = null;
    const usePipeline = isPipelineEnabled() && tierNumber >= 1 && routingMode !== 'FAST' && !imageUrl && !isRegenerate && useHistory;

    if (usePipeline) {
      const pipelineStart = Date.now();
      try {
        const contextBlock = buildContextBlock({
          guildName, displayName, rawUsername, userId, emotion,
          routingMode, intelligenceMode, useHistory, guildId, isFollowUp, isPassive
        });

        // Build context data needed for memory recall
        const ctx = buildOptimizedContext(userId, guildId, userPrompt, activeHistory, lastBotReply, channelId, contextBudget);

        const memResult = await recallMemoryModel({
          userId, guildId, userPrompt, channelId,
          existingMemory: ctx.userMemoryFormatted,
          existingPersonality: ctx.personalityBlock,
          existingProfile: ctx.profileSummary,
          existingChannelSummary: ctx.channelSummaryFormatted
        }).catch(() => null);

        if (contextBlock && memResult) {
          pipelineContextBlock = contextBlock;
          pipelineMemoryBlock = memResult;
          console.log(`🔀 [Pipeline] Compressed in ${Date.now() - pipelineStart}ms | Context: ${estimateTokens(contextBlock)} tokens, Memory: ${estimateTokens(memResult)} tokens`);
        } else {
          console.log(`🔀 [Pipeline] Memory recall failed. Falling back to full context.`);
        }
      } catch (pipeErr) {
        console.warn(`🔀 [Pipeline] Failed: ${pipeErr.message}. Using full prompt.`);
      }
    }

    let profileSummary, personalityBlock, userMemoryFormatted, serverMemoryFormatted, channelSummaryFormatted;

    if (pipelineContextBlock && pipelineMemoryBlock) {
      profileSummary = '';
      personalityBlock = '';
      userMemoryFormatted = pipelineMemoryBlock;
      serverMemoryFormatted = '';
      channelSummaryFormatted = '';
    } else {
      const ctx = useHistory
        ? buildOptimizedContext(userId, guildId, userPrompt, activeHistory, lastBotReply, channelId, contextBudget)
        : { profileSummary: '', personalityBlock: '', userMemoryFormatted: '(None)', serverMemoryFormatted: '', channelSummaryFormatted: '' };
      profileSummary = ctx.profileSummary;
      personalityBlock = ctx.personalityBlock;
      userMemoryFormatted = ctx.userMemoryFormatted;
      serverMemoryFormatted = ctx.serverMemoryFormatted;
      channelSummaryFormatted = ctx.channelSummaryFormatted;
    }

    let playerPathsIndex = {};
    try {
      const indexPath = path.join(__dirname, '../database/player_paths.json');
      playerPathsIndex = loadPlayerPathsCache(indexPath);
    } catch (err) {
      console.error("Failed to read player_paths.json:", err.message);
    }

    const playerDirectoryHint = useHistory ? buildPlayerDirectoryHint(playerPathsIndex) : '';

    const playerPathMap = playerPathsIndex.players || {};

    const hasUserFacts = userMemoryFormatted !== '(None)';
    const memoryCommandDocs = hasUserFacts
      ? `Memory commands (inside <memory_updates> tag, one per line):
    ADD_USER_FACT: <fact> | UPDATE_USER_FACT: <idx> | <new_fact> | DELETE_USER_FACT: <idx> | CLEAR_USER_FACT
    ADD_SERVER_FACT: <fact> | UPDATE_SERVER_FACT: <idx> | <new_fact> | DELETE_SERVER_FACT: <idx> | CLEAR_SERVER_FACT
    (Facts max 60 chars each; max 5 user facts, 10 server facts)`
      : `To remember something new about the user or server, use ADD_USER_FACT: <fact> or ADD_SERVER_FACT: <fact> inside <memory_updates>.`;

    const combinedSystemPrompt = [
      `You are "MoonStomper", a witty and adaptive AI assistant for a Discord server. The server is called "${guildName}".`,
      `You CAN act as an RPG Game Master, but ONLY if the user is actively playing the game or explicitly asks about game mechanics. Otherwise, act like a normal, helpful, and witty Discord chatbot. Do NOT force Wuxia, cultivation lore, or archaic speech in casual conversations unless the user initiates it.`,
      ``,
      `TASK: Analyze the user message and output a single structured XML response containing both your decision (should the bot reply?) and your reply text.`,
      ``,
      `REPLY DECISION RULES:`,
      `- Reply (should_reply: true) if: directly mentioned/tagged, user replies to bot, user calls bot "moon/moonstomper/stomper/bot/clanker", asks a question the bot can answer, or continues an active bot conversation.`,
      (guildId === 'DM' || guildName === 'Web Dashboard') ? `- ALWAYS reply (should_reply: true). The user is talking to you in a direct 1-on-1 private chat interface. Never ignore.` : `- Stay silent (should_reply: false) if: users chat among themselves, casual reactions, jokes not directed at bot, or message doesn't need AI.`,
      ``,
      `STYLE RULES:`,
      `- Match the chat atmosphere (casual → casual reply; roleplay → roleplay).`,
      `- Keep replies SHORT and conversational. No walls of text.`,
      `- Completely drop the Wuxia/Game Master persona during normal technical, casual, or off-topic chats. Only bring it up if the topic is specifically about the RPG.`,
      `- If asked what you can do or how to use the bot, simply tell the user to run the \`/help\` command.`,
      ``,
      `PERSONALITY ADAPTATION: If a user personality profile is provided in context, adapt your tone naturally — use their nickname, match their preferred depth, respect their avoidances. Also, adapt to the user's current emotional tone (happy, angry, sad, confused, joking, serious). If they are sad or frustrated, be empathetic; if happy, match their energy; if joking, be witty. Do NOT announce that you're adapting. Just do it.`,
      ``,
      memoryCommandDocs,
      ``,
      `If you need full profile details for a player, output EXACTLY: [READ_FILE: <path>] and nothing else.`,
      ``,
      `OUTPUT FORMAT (always use these XML tags):`,
      `<should_reply>true|false</should_reply>`,
      `<required_action>NONE|TEXT_ONLY|TEXT_AND_IMAGE|IMAGE_ONLY</required_action>`,
      `<image_prompt>[prompt if image needed, else blank]</image_prompt>`,
      `<self_reflection>[optional; for complex tasks, write your brief planning/reasoning and estimated answer confidence, e.g. 'confidence: 85%']</self_reflection>`,
      `<memory_updates>[optional memory commands]</memory_updates>`,
      `<reply>[your in-character reply if should_reply is true. If self-reflection confidence is <75% due to unclear user input, write a clarifying question here instead]</reply>`,
      ``,
      `--- CURRENT CONTEXT ---`,
      `Server: "${guildName}"`,
      `Mode: ${isFollowUp ? 'COOLDOWN' : isPassive ? 'PASSIVE' : 'DIRECT'} | Intelligence: ${intelligenceMode} | Routing: ${routingMode} | Context Needed: ${useHistory ? 'YES' : 'NO'}`,
      routingMode === 'DEEP' ? `[DEEP Mode]: Provide thorough, accurate answers. Prioritize correctness over brevity for complex questions.` : '',
      routingMode === 'MEMORY' ? `[MEMORY Mode]: User is asking about or sharing personal info. Update memory facts if appropriate.` : '',
      routingMode === 'TOOL' ? `[TOOL Mode]: User wants file lookup, image generation, or profile info. Use appropriate tools.` : '',
      routingMode === 'DEBATE' ? `[DEBATE Mode]: Question is ambiguous. Acknowledge uncertainty and provide the best available answer, noting any assumptions.` : '',
      routingMode === 'SEARCH' ? `[SEARCH Mode]: The user is asking about recent events, current facts, or up-to-date news. Use your web search tools to search for facts and verify them to prevent hallucination and outdated answers. Cite your sources where appropriate.` : '',
      isFollowUp
        ? `Mode Note: COOLDOWN — bot recently replied. Default to should_reply: false UNLESS user clearly continues the bot's topic or directly addresses it.`
        : isPassive
          ? `Mode Note: PASSIVE — only reply if unmistakably addressed or asked a direct question.`
          : `Mode Note: DIRECT — user mentioned/DM'd the bot directly. Reply naturally.`,
      `Talking to: "${displayName}" (@${rawUsername}, mention: <@${userId}>)`,
      `- When addressing the user directly, tag them as <@${userId}> (do NOT prepend another '@' symbol, i.e., never write '@<@${userId}>').`,
      emotion ? `User's current emotional tone: ${emotion}` : '',
      profileSummary ? `Profile: ${profileSummary}` : '',
      personalityBlock || '',
      `User facts: ${userMemoryFormatted}`,
      serverMemoryFormatted ? `Server facts: ${serverMemoryFormatted}` : '',
      channelSummaryFormatted ? `Conversation summary (long-term context): ${channelSummaryFormatted}` : '',
      playerDirectoryHint ? `Registered players: ${playerDirectoryHint}` : '',
    ].filter(Boolean).join('\n');

    const activeModel = imageUrl ? VISION_MODEL : PRIMARY_MODEL;
    const promptBudget = imageUrl ? Math.min(tokenBudget, getPromptBudget(activeModel)) : tokenBudget;

    const effectiveSystemPrompt = pipelineContextBlock
      ? buildPipelineSystemPrompt(combinedSystemPrompt, pipelineContextBlock, pipelineMemoryBlock)
      : combinedSystemPrompt;

    const combinedMessages = [
      { role: 'system', content: effectiveSystemPrompt }
    ];

    const budgetedHistory = enforceTokenBudget(effectiveSystemPrompt, activeHistory, userPrompt, promptBudget);

    const formatHistoryMessage = (msg) => {
      if (msg.role === 'user') {
        const senderName = msg.displayName ? `${msg.displayName} (@${msg.username})` : msg.username;
        return `${senderName}: ${msg.content}`;
      } else {
        const isAlreadyXML = msg.content.includes('<reply>') && msg.content.includes('</should_reply>');
        return isAlreadyXML 
          ? msg.content 
          : `<should_reply>true</should_reply>\n<required_action>TEXT_ONLY</required_action>\n<reply>${msg.content}</reply>`;
      }
    };

    for (const msg of budgetedHistory) {
      combinedMessages.push({
        role: msg.role,
        content: formatHistoryMessage(msg)
      });
    }

    if (imageUrl) {
      combinedMessages.push({
        role: 'user',
        content: [
          { type: 'text', text: `${displayName} (@${rawUsername}): ${userPrompt}` },
          { type: 'image_url', image_url: { url: imageUrl } }
        ]
      });
    } else {
      combinedMessages.push({ role: 'user', content: `${displayName} (@${rawUsername}): ${userPrompt}` });
    }

    const estimatedInputTokens = estimateTokens(effectiveSystemPrompt) + estimateTokens(userPrompt) +
      budgetedHistory.reduce((a, m) => a + estimateTokens(m.content), 0);

    let modelChain = imageUrl ? [VISION_MODEL, ...TEXT_MODEL_CHAIN] : TEXT_MODEL_CHAIN;
    if (routingMode === 'SEARCH') {
      const compoundModels = ['groq/compound', 'groq/compound-mini'].filter(m => TEXT_MODEL_CHAIN.includes(m));
      modelChain = [...compoundModels, ...TEXT_MODEL_CHAIN.filter(m => !compoundModels.includes(m))];
      console.log(`🧭 [Routing] Search detected. Prioritized model chain: ${modelChain.join(', ')}`);
    } else if (tierNumber >= 2 && !imageUrl) {
      const architect = getArchitectModel();
      modelChain = [architect, ...TEXT_MODEL_CHAIN.filter(m => m !== architect)];
    }
    if (isCheapBudget) {
      if (routingMode !== 'SEARCH') {
        modelChain = [PRIMARY_MODEL, ...TEXT_MODEL_CHAIN.filter(m => m !== PRIMARY_MODEL)];
      }
    } else if (isRegenerate) {
      modelChain = modelChain.filter(m => m !== PRIMARY_MODEL);
      if (modelChain.length === 0) modelChain = imageUrl ? [VISION_MODEL, ...TEXT_MODEL_CHAIN] : TEXT_MODEL_CHAIN;
    }

    if (requestedModel) {
      modelChain = [requestedModel];
    }

    try {
      let replyText = '';
      let originalContent = '';
      let modelUsed = '';
      let parsed = { shouldReply: false, requiredAction: 'NONE', imagePrompt: '', memoryUpdates: '', selfReflection: '' };
      let attempts = 0;
      const maxAttempts = 2;

      while (attempts < maxAttempts) {
        attempts++;
        console.log(`📡 [Reply Generation] Attempt ${attempts} of ${maxAttempts}...`);
        try {
          const activeKeysCount = keysPool.filter(k => !isKeyRateLimited(k.id)).length;
          const tier = tierNumber;
          const queuePressure = getActiveRequestsCount();
          const tokensRemaining = getTokensRemaining(PRIMARY_MODEL);
          const threshold = 2000;
          const canUseSpeculative = 
            !requestedModel &&
            activeKeysCount >= 4 && 
            tier >= 3 && 
            !shouldDisableRacing() && 
            queuePressure < 50 && 
            tokensRemaining > threshold && 
            !isPeakUsage() && 
            !needsDebateMode && 
            !isCheapBudget &&
            routingMode !== 'SEARCH';

          let rawResponse;
          let debateCritique = null;
          let activeKeyId = null;
          let debateUsedKeys = null;
          if (needsDebateMode && !requestedModel) {
            console.log(`📡 [Pass 1] Ensemble + DEEP — entering Debate Mode (2 parallel candidates)...`);
            const debateResult = await runDebateMode(combinedMessages, keysPool, modelChain, estimatedInputTokens, category);
            rawResponse = debateResult.content;
            modelUsed   = debateResult.model;
            debateCritique = debateResult.critique;
            debateUsedKeys = debateResult.usedKeys;
          } else if (canUseSpeculative) {
            console.log(`📡 [Pass 1] Key pool healthy (${activeKeysCount} active keys), queue pressure low (${queuePressure}) — entering Speculative Execution Mode...`);
            const speculativeResult = await runSpeculativeExecution(
              combinedMessages,
              modelChain,
              estimatedInputTokens,
              category,
              keysPool,
              analysis,
              effectiveSystemPrompt,
              userPrompt,
              guildId
            );
            rawResponse = speculativeResult.content;
            modelUsed   = speculativeResult.model;
            activeKeyId = speculativeResult.keyId;
            originalContent = speculativeResult.originalContent;
          } else {
            console.log(`📡 [Pass 1] Calling decision+reply model chain sequentially...`);
            const result = await callGroqAPIWithChain(combinedMessages, modelChain, estimatedInputTokens, category, null, guildId);
            rawResponse = result.content;
            modelUsed   = result.model;
            activeKeyId = result.keyId;
            originalContent = result.originalContent;
          }

          parsed = parseCompoundResponse(rawResponse);

          if (parsed.selfReflection) {
            console.log(`🧠 [Self Reflection] Planning/Confidence: "${parsed.selfReflection}"`);
          }

          if (parsed.memoryUpdates) {
            applyMemoryUpdates(userId, parsed.memoryUpdates, guildId);
            invalidateUserMemoryCache(userId);
          }

          if (!parsed.shouldReply) {
            if (guildId === 'DM' || guildName === 'Web Dashboard') {
              console.log(`🔇 [Reply Gate] Decision layer decided NOT to reply, but this is a DM/Dashboard. Forcing reply!`);
              parsed.shouldReply = true;
            } else {
              console.log(`🔇 [Reply Gate] Decision layer decided NOT to reply. Silently ignoring.`);
              return returnObject ? { text: '[IGNORE]', action: 'TEXT_ONLY', imagePrompt: '', memoryUpdates: parsed.memoryUpdates, modelUsed } : '[IGNORE]';
            }
          }

          console.log(`📡 [Reply] Generating in-character response...`);

          replyText = parsed.intent;
          const replyTagMatch = rawResponse.match(/<reply>([\s\S]*?)<\/reply>/i);
          if (replyTagMatch) {
            replyText = cleanResponse(replyTagMatch[1].trim());
          } else if (originalContent && originalContent.trim()) {
            const tagsToStrip = [
              'should_reply', 'required_action', 'image_prompt', 'self_reflection',
              'memory_updates', 'memory_update', 'user_behavior', 'intent', 'analysis'
            ];
            let cleanedContent = originalContent;
            for (const tag of tagsToStrip) {
              const openRegex = new RegExp(`<${tag}>[\\s\\S]*?<\\/${tag}>`, 'gi');
              cleanedContent = cleanedContent.replace(openRegex, '');
              cleanedContent = cleanedContent.replace(new RegExp(`<\\/?${tag}>`, 'gi'), '');
            }
            replyText = cleanResponse(cleanedContent.trim());
          }

          const needsFinalizerPass = tierNumber >= 2 && routingMode !== 'SEARCH';
          if (needsFinalizerPass && replyText && !replyText.includes('[READ_FILE:')) {
            let critique = 'OK';
            const usedKeyIds = new Set();
            if (debateUsedKeys) {
              debateUsedKeys.forEach(id => usedKeyIds.add(id));
            } else if (activeKeyId) {
              usedKeyIds.add(activeKeyId);
            }

            if (needsCriticPass) {
              if (needsDebateMode && debateCritique) {
                console.log(`🔍 [Pass 2] Reusing critique from consolidated Debate Judge/Critic pass: "${debateCritique.slice(0, 120)}"`);
                critique = debateCritique;
              } else {
                console.log(`🔍 [Pass 2] Running Critic pass (routing=${routingMode})...`);
                const criticKey = selectBestKey(keysPool, 'critic', usedKeyIds);
                usedKeyIds.add(criticKey.id);

                const contextSnippet = `Server: ${guildName} | User: ${displayName} | Mode: ${routingMode}`;
                critique = await runCriticPass(replyText, userPrompt, contextSnippet, criticKey.key);
              }
            } else {
              console.log(`🔍 [Pass 2] Smart Mode (Tier 2) skipped Critic pass — using default style polish instruction.`);
              critique = "POLISH: Format the response nicely for Discord, keep it short, and ensure it fits MoonStomper's witty and casual character.";
            }

            console.log(`✏ [Pass 3] Running Finalizer pass...`);
            const finalizerKey = selectBestKey(keysPool, 'finalizer', usedKeyIds);
            const finalizerChain = [getSpeedRunnerModel(), getAlternativeThinkerModel(), ...TEXT_MODEL_CHAIN].filter((v, i, a) => a.indexOf(v) === i);
            const { text: finalizedReply, modelUsed: finalizerModel } = await runFinalizerPass(
              replyText,
              critique,
              userPrompt,
              effectiveSystemPrompt,
              budgetedHistory,
              finalizerKey.key,
              finalizerChain,
              category
            );

            if (finalizedReply && finalizedReply.trim()) {
              replyText = finalizedReply;
              modelUsed = finalizerModel;
            }
          }

          const profileTagMatch = replyText.match(/\[READ_PROFILE:\s*(\d{10,20})\s*\]/)
            || replyText.match(/\[READ_FILE:[^\]]*?(\d{10,20})[^\]]*\]/);

          if (profileTagMatch) {
            const targetUserId = profileTagMatch[1];
            console.log(`📂 [Profile Tool] Agent requested profile for user ID: ${targetUserId}`);
            try {
              const profilesDir = path.resolve(__dirname, '../database/profiles');
              const safeFilePath = path.join(profilesDir, `${targetUserId}.json`);

              let fileContent = '';
              let fileExists = false;

              if (fs.existsSync(safeFilePath)) {
                fileContent = fs.readFileSync(safeFilePath, 'utf-8');
                fileExists = true;
              } else {
                fileContent = `[Profile for user ID "${targetUserId}" does not exist. This user is unregistered or has no profile/nameplate files saved in the database.]`;
              }

              const fileMessages = [
                { role: 'system', content: effectiveSystemPrompt },
                ...budgetedHistory.map(msg => {
                  return {
                    role: msg.role,
                    content: formatHistoryMessage(msg)
                  };
                }),
                { role: 'user', content: `${displayName} (@${rawUsername}): ${userPrompt}` },
                {
                  role: 'system',
                  content: fileExists
                    ? `Profile data for user <@${targetUserId}>:\n${fileContent}\n\nUsing this data, write your <reply> in character. Tag the player with their Discord ID if known. Do not output any [READ_PROFILE:] or [READ_FILE:] tags.`
                    : `${fileContent}\n\nExplain in character that you don't have their profile info on record and they need to register first (using the buttons or /profile). Do not output any [READ_PROFILE:] or [READ_FILE:] tags.`
                }
              ];

              console.log(`📂 [Profile Tool] Re-running generation with file data...`);
              const fileKey = selectBestKey(keysPool, 'tool-reply');
              const fileResult = await callGroqAPIWithChain(fileMessages, modelChain, estimatedInputTokens + estimateTokens(fileContent), category, null, guildId);
              
              const parsedFile = parseCompoundResponse(fileResult.content);
              let toolReplyText = parsedFile.intent;
              const toolReplyTagMatch = fileResult.content.match(/<reply>([\s\S]*?)<\/reply>/i);
              if (toolReplyTagMatch) {
                toolReplyText = cleanResponse(toolReplyTagMatch[1].trim());
              }

              replyText = toolReplyText;
              modelUsed = fileResult.model;

              if (parsedFile.memoryUpdates) {
                applyMemoryUpdates(userId, parsedFile.memoryUpdates, guildId);
                invalidateUserMemoryCache(userId);
              }
            } catch (fileErr) {
              console.error("📂 [Profile Tool Error] Safe read failed, keeping original reply:", fileErr.message);
            }
          }

          if (needsCriticPass && replyText && !replyText.includes('[READ_FILE:')) {
            try {
              console.log(`🔍 [Quality Predictor] Running check on draft response (length: ${replyText.length})...`);
              const quality = await runResponseQualityCheck(userPrompt, replyText, effectiveSystemPrompt);
              console.log(`🔍 [Quality Predictor] Score: ${quality.score}/10 | Accuracy: ${quality.accuracy}/10 | Personality: ${quality.personality}/10 | Answered: ${quality.answered_question} | Too Long: ${quality.too_long}`);
              
              if (quality.score < 7.0 && attempts < maxAttempts) {
                console.warn(`⚠️ [Quality Predictor] Failed with score ${quality.score}/10. Regenerating...`);
                combinedMessages.push({
                  role: 'system',
                  content: 'CRITICAL INSTRUCTION FOR REGENERATION: The previous draft reply failed quality validation. Ensure the new reply is highly accurate, strictly matches MoonStomper\'s character, answers the user\'s question directly, and is NOT too long (conversational length only).'
                });
                continue;
              } else {
                if (quality.score < 7.0) {
                  console.warn(`⚠️ [Quality Predictor] Failed with score ${quality.score}/10, but reached maximum attempts limit. Sending anyway.`);
                }
                break;
              }
            } catch (qualityErr) {
              console.error("❌ [Quality Predictor Error] Failed to run quality check, sending response anyway:", qualityErr.message);
              break;
            }
          }

          break;

        } catch (err) {
          console.error(`❌ Chatbot execution attempt ${attempts} failed:`, err.message);
          if (attempts >= maxAttempts) {
            throw err;
          }
        }
      }

      const usernameToId = new Map();
      if (userId) {
        if (rawUsername) usernameToId.set(rawUsername, userId);
        if (displayName) usernameToId.set(displayName, userId);
      }
      if (history && Array.isArray(history)) {
        for (const msg of history) {
          const id = msg.userId || msg.user_id;
          if (id) {
            if (msg.username) usernameToId.set(msg.username, id);
            if (msg.displayName) usernameToId.set(msg.displayName, id);
          }
        }
      }
      if (playerPathMap) {
        for (const [id, info] of Object.entries(playerPathMap)) {
          if (info.username && info.username.toLowerCase() !== 'none') {
            usernameToId.set(info.username, id);
          }
          if (info.game_username && info.game_username.toLowerCase() !== 'none') {
            usernameToId.set(info.game_username, id);
          }
        }
      }

      replyText = resolveUserMentions(replyText, usernameToId);

      const parsedResponse = {
        text: replyText,
        action: parsed.requiredAction,
        imagePrompt: parsed.imagePrompt,
        memoryUpdates: parsed.memoryUpdates,
        modelUsed: modelUsed,
        category: category
      };

      return returnObject ? parsedResponse : parsedResponse.text;
    } catch (err) {
      console.error("❌ Chatbot execution failed, initiating silent error recovery:", err.message);
      
      const fallbackText = "*(Adjusts straw hat)* Apologies, traveller, my inner energy is currently blocked and my mind is clouded. Ask me again in a moment!";
      
      try {
        console.log("🔄 [Silent Error Recovery] Attempting fast recovery with smaller model...");
        const recoveryMessages = [
          { 
            role: 'system', 
            content: `You are "MoonStomper", a witty and adaptive AI assistant for a Discord server themed around Where Winds Meet. Keep your answer under 2 sentences and match a casual Discord tone. Respond to the user's message as best as you can.`
          },
          { 
            role: 'user', 
            content: userPrompt 
          }
        ];
        
        const recoveryResult = await callGroqAPIWithChain(
          recoveryMessages, 
          TEXT_MODEL_CHAIN, 
          estimateTokens(userPrompt) + 100, 
          'general',
          null,
          guildId
        );
        
        if (recoveryResult && recoveryResult.content) {
          console.log(`✅ [Silent Error Recovery] Recovery successful using model "${recoveryResult.model}"!`);
          const parsedResponse = {
            text: cleanResponse(recoveryResult.content),
            action: 'TEXT_ONLY',
            imagePrompt: '',
            memoryUpdates: '',
            modelUsed: recoveryResult.model,
            category: 'general'
          };
          return returnObject ? parsedResponse : parsedResponse.text;
        }
      } catch (recoveryErr) {
        console.error("❌ [Silent Error Recovery] Fast recovery failed:", recoveryErr.message);
      }
      
      console.warn("⚠️ [Silent Error Recovery] Falling back to thematic answer.");
      const parsedResponse = {
        text: fallbackText,
        action: 'TEXT_ONLY',
        imagePrompt: '',
        memoryUpdates: '',
        modelUsed: 'fallback-static',
        category: 'general'
      };
      return returnObject ? parsedResponse : parsedResponse.text;
    }
  } finally {
    decrementActiveRequests();
  }
}

// Personality extraction debounce — 5 minutes per user, separate from facts debounce
const PERSONALITY_DEBOUNCE_MS = 5 * 60 * 1000;
const lastPersonalityUpdateMs = new Map();

function shouldRunPersonalityUpdate(userId) {
  const last = lastPersonalityUpdateMs.get(userId) || 0;
  return Date.now() - last >= PERSONALITY_DEBOUNCE_MS;
}

export async function updateUserMemoryBackground(userId, username, userPrompt, botResponse, guildId = 'DM') {
  if (!shouldRunMemoryUpdate(userId)) {
    console.log(`🧠 [Memory] Skipping background update for ${userId} (debounced — last ran < 3 min ago)`);
    return;
  }

  try {
    let displayName = username;
    let rawUsername = username;
    if (typeof username === 'object' && username !== null) {
      rawUsername = username.username;
      displayName = username.displayName || rawUsername;
    }

    const currentMemoryObjects = getUserMemoryObjects(userId);
    const currentMemoryList = currentMemoryObjects.map(obj => obj.text);
    const currentMemoryStr = currentMemoryObjects.map(obj => `- [${obj.importance || 5}] ${obj.text}`).join('\n');

    const systemPrompt = [
      `You are a memory extraction engine. Your task is to maintain a facts list for the user "${displayName}" (@${rawUsername}).`,
      `CRITICAL RULES:`,
      `1. Only extract facts ABOUT THE USER (e.g., their playstyle, preferences, build, weapons they use, questions they ask about their own setup, or traits).`,
      `2. NEVER extract facts about the bot (e.g., what the bot is doing/drinking), general game guides, lore, or advice the bot gives.`,
      `3. Each fact must be a single, short sentence (under 60 characters). Do NOT use bold (**), lists, or headers.`,
      `4. Output at most 5 facts as concise bullet points starting with "- [importance_score] ".`,
      `   IMPORTANCE SCORING GUIDELINES (1-10):`,
      `   - 1 to 3 (Temporary): Casual, conversational, transient details (e.g., what they ate today, current mood, minor one-off statements).`,
      `   - 4 to 7 (Monthly): General preferences, habits, current project, or topics they talk about (e.g., uses Javascript, plays Wuxia games, works on Groq bot).`,
      `   - 8 to 10 (Permanent Profile): Deep identity, personality traits, permanent facts, or core setup details (e.g., software developer, disabled, nickname/core preferences).`,
      `5. If the new exchange does not reveal any new details about the user's preferences or status, return the Current Facts exactly as they are.`
    ].join('\n');

    const prompt = [
      `Current Facts for ${displayName}:`,
      currentMemoryStr || '(None)',
      `\nNew Exchange:`,
      `User (${displayName}): ${userPrompt}`,
      `Bot (MoonStomper): ${botResponse}`,
      `\nUpdated facts list for ${displayName} (following the critical rules):`
    ].join('\n');

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: prompt }
    ];

    const estimatedTokens = estimateTokens(systemPrompt) + estimateTokens(prompt);

    const updatedFacts = await callGroqAPIWithFallback(messages, MEMORY_MODEL, MEMORY_MODEL, estimatedTokens);
    const cleaned = cleanResponse(updatedFacts);

    markMemoryUpdateRan(userId);

    if (cleaned && cleaned.toLowerCase() !== '(none)') {
      const lines = cleaned.split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0);
      
      const seen = new Set();
      const uniqueLines = [];
      for (const line of lines) {
        const match = line.match(/^[-*•\s\d.]*(?:\[(\d+)\]\s*)?(.*)$/);
        const coreText = match ? cleanFact(match[2]).toLowerCase() : line.toLowerCase();
        
        if (coreText && !seen.has(coreText)) {
          seen.add(coreText);
          uniqueLines.push(line);
        }
      }

      const finalLines = uniqueLines.slice(0, 10);
      
      const finalTexts = finalLines.map(line => {
        const match = line.match(/^[-*•\s\d.]*(?:\[(\d+)\]\s*)?(.*)$/);
        return match ? cleanFact(match[2]) : cleanFact(line);
      });
      const currentJSON = JSON.stringify(currentMemoryList);
      const newJSON = JSON.stringify(finalTexts);
      
      if (newJSON !== currentJSON) {
        console.log(`🧠 [Memory Update Background] Refining memory for ${username} (${userId})`);
        saveUserMemoryList(userId, finalLines);
      }
    }
  } catch (err) {
    console.error(`❌ [Memory Update Error] Failed to update memory for user ${userId}:`, err.message);
  }

  if (!shouldRunPersonalityUpdate(userId)) return;

  try {
    let displayName = typeof username === 'object' ? (username.displayName || username.username) : username;

    const personalityPrompt = `You are a personality extractor for a Discord chatbot. Analyze this exchange and return a JSON patch to update the user's personality profile.

Only include fields where you have CLEAR evidence from this specific exchange. Leave out fields you're unsure about.

Patch schema (all fields optional):
- "tone": "casual"|"formal"|"playful"|"blunt" — how the user communicates
- "depth": "short"|"medium"|"detailed" — their preference for response length
- "nickname": string — only if they explicitly say "call me X" or "my name is X" or sign off with a name
- "topics_add": string[] — 1-3 recurring topics or interests they mention
- "knowledge_add": string[] — facts about them (job, skills, tools, game role) under 60 chars each
- "avoidances_add": string[] — things they explicitly dislike in responses (e.g. "stop being formal")

User: ${displayName}
Exchange:
User: "${userPrompt.slice(0, 300)}"
Bot: "${botResponse.slice(0, 300)}"

Output ONLY valid JSON. If nothing to extract, output {}.`;

    const keysPool = getAPIKeysPool(guildId);
    if (keysPool.length === 0) return;
    const patchKey = selectBestKey(keysPool, 'personality-extract');

    const patchResponse = await fetchWithTimeout(GROQ_URL, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${patchKey.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'llama-3.1-8b-instant',
        messages: [{ role: 'user', content: personalityPrompt }],
        temperature: 0.1,
        max_tokens: 120,
        response_format: { type: 'json_object' }
      })
    });

    if (!patchResponse.ok) return;
    const patchData = await patchResponse.json();
    const rawPatch = patchData.choices?.[0]?.message?.content?.trim() || '{}';
    const patch = JSON.parse(rawPatch);

    if (Object.keys(patch).length > 0) {
      applyPersonalityPatch(userId, patch);
      lastPersonalityUpdateMs.set(userId, Date.now());
      console.log(`🎨 [Personality Engine] Applied patch for ${displayName}: ${rawPatch.slice(0, 120)}`);
    }
  } catch (patchErr) {
    console.warn(`⚠️ [Personality Engine] Extraction failed for ${userId}:`, patchErr.message);
  }
}

/**
 * Generates an immersive wuxia-style narration of a combat outcome using the Groq API.
 */
export async function narrateCombatWithLLM(username, logLines, success, enemyName) {
  try {
    const logText = Array.isArray(logLines) ? logLines.join('\n') : logLines;
    const systemPrompt = `You are a legendary Wuxia Storyteller and Game Master. Your task is to write a dramatic, immersive, and vivid narrative of a combat encounter.
The participant is a cultivator named "${username}". They fought against "${enemyName}".
The combat ended in a ${success ? 'VICTORY' : 'DEFEAT'} for the cultivator.

Use the provided combat log to write a cinematic 2-3 paragraph narration. Use rich sensory details, martial arts style descriptions, inner energy flow (Qi), dramatic clashes, and dynamic movement. Make it feel authentic to classic wuxia and xianxia cultivation novels. Avoid generic game stats/numbers in your narration; translate mechanics like "shield", "critical strike", "meridian touch", or "healing" into flavorful narrative descriptions (e.g., "summoned a wall of crystalline Qi", "struck a fatal pressure point", "channeled vital healing winds").

Keep the response under 800 characters, concise but highly evocative and dramatic.`;

    const userPrompt = `Here is the combat log of the battle:\n\`\`\`\n${logText}\n\`\`\`\nProvide the dramatic narration:`;

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ];

    const result = await callGroqAPIWithChain(messages, TEXT_MODEL_CHAIN, 800, 'general');
    return result.content ? result.content.trim() : null;
  } catch (err) {
    console.error('❌ Error narrating combat with LLM:', err);
    return null;
  }
}

/**
 * Executes generateChatResponse in-process concurrently without blocking the main event loop.
 */
export async function runChatWorker(userId, username, channelId, userPrompt, history = [], guildName = 'Wanderer Guild', isPassive = false, imageUrl = null, inputMedium = 'text', returnObject = false, isFollowUp = false, guildId = 'DM', lastBotReply = null, isRegenerate = false) {
  return generateChatResponse(
    userId,
    username,
    channelId,
    userPrompt,
    history,
    guildName,
    isPassive,
    imageUrl,
    inputMedium,
    returnObject,
    isFollowUp,
    guildId,
    lastBotReply,
    isRegenerate
  );
}

/**
 * Generates a streaming response for the web chat interface.
 */
export async function generateChatStreamResponse(userId, username, channelId, userPrompt, history = [], guildName = 'Web Dashboard', imageUrl = null, onChunk = null, requestedModel = null) {
  incrementActiveRequests();
  try {
    let displayName = username;
    let rawUsername = username;
    if (typeof username === 'object' && username !== null) {
      rawUsername = username.username;
      displayName = username.displayName || rawUsername;
    }

    const activeHistory = history.slice(-10);
    const contextBudget = { history: 1000, memory: 500, user_profile: 200 };
    const ctx = getUserMemoryFormatted(userId);

    const systemPrompt = [
      `You are "MoonStomper", a witty and adaptive AI assistant for the MoonStomper Web Dashboard.`,
      `Keep replies friendly, helpful, and conversational. Do NOT output XML tags (like <should_reply> or <reply>). Speak directly to the user in clean Markdown.`,
      `Talking to: "${displayName}" (@${rawUsername}, mention: <@${userId}>)`,
      ctx ? `User facts: ${ctx}` : ''
    ].filter(Boolean).join('\n');

    const combinedMessages = [
      { role: 'system', content: systemPrompt }
    ];

    for (const msg of activeHistory) {
      combinedMessages.push({
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        content: msg.content
      });
    }

    combinedMessages.push({ role: 'user', content: `${displayName} (@${rawUsername}): ${userPrompt}` });

    let modelChain = TEXT_MODEL_CHAIN;
    if (requestedModel) {
      modelChain = [requestedModel];
    }

    let accumulatedText = '';
    const result = await callGroqAPIWithChainStreaming(
      combinedMessages,
      (delta) => {
        accumulatedText += delta;
        if (typeof onChunk === 'function') {
          onChunk(delta);
        }
      },
      modelChain,
      estimateTokens(userPrompt) + 200,
      'general',
      null,
      'DM'
    );

    const cleanedText = cleanResponse(accumulatedText);

    return {
      text: cleanedText,
      modelUsed: result.model || 'groq',
      category: 'general'
    };
  } finally {
    decrementActiveRequests();
  }
}

