import { LRUCache } from 'lru-cache';
import { PRIMARY_MODEL, MEMORY_MODEL } from './modelRouter.js';
import { callGroqAPIWithChain, estimateTokens, getAPIKeysPool } from './modelRouter.js';

const PIPELINE_ENABLED = process.env.THREE_MODEL_PIPELINE === 'true';
const CONTEXT_DELIMITER = '--- CURRENT CONTEXT ---';

const memoryCache = new LRUCache({ max: 500, ttl: 10 * 60 * 1000 });

const pipelineStats = { calls: 0, hits: 0, saved: 0, failures: 0 };

function hashStr(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(36);
}

function normalizeQuery(text) {
  return text.toLowerCase()
    .replace(/['']/g, '')
    .replace(/\b(what|is|are|my|the|do|does|did|i|have|has|tell|me|about|can|you|give|show|help)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

const MEMORY_SYSTEM_PROMPT = `You are a memory selector for a Discord chatbot called "MoonStomper". Given ALL user data (facts, personality, profile, channel summary), pick ONLY what is relevant to the current user question. Be selective — do not include irrelevant facts.

Output format:
<memory>
<relevant_facts>[numbered list of facts relevant to this specific question, or "None" if nothing applies]</relevant_facts>
<personality_tone>[brief 1-line summary of how the user prefers to communicate]</personality_tone>
<profile>[compressed profile data relevant to the question]</profile>
<summary>[relevant portion of channel summary, or omit if not relevant]</summary>
</memory>`;

export function isPipelineEnabled() {
  return PIPELINE_ENABLED;
}

export function getPipelineStats() {
  return { ...pipelineStats };
}

export function buildContextBlock(params) {
  const { guildName, displayName, rawUsername, userId, emotion, routingMode, intelligenceMode, useHistory, guildId, isFollowUp, isPassive } = params;
  const mode = isFollowUp ? 'COOLDOWN' : isPassive ? 'PASSIVE' : guildId === 'DM' ? 'DM' : 'DIRECT';
  return `<context>
<guild>${guildName}</guild>
<user>${displayName} (@${rawUsername}, id: ${userId})</user>
<mode>${mode}</mode>
<emotion>${emotion || 'serious'}</emotion>
<routing>${routingMode || 'FAST'}</routing>
<intelligence>${intelligenceMode || 'Tier 1: Normal'}</intelligence>
<history_needed>${useHistory}</history_needed>
</context>`;
}

export async function recallMemoryModel(params) {
  const { userId, guildId, userPrompt, existingMemory, existingPersonality, existingProfile, existingChannelSummary } = params;

  const cacheKey = `${userId}:${hashStr(normalizeQuery(userPrompt))}`;
  const cached = memoryCache.get(cacheKey);
  if (cached) {
    pipelineStats.hits++;
    console.log(`🔀 [Pipeline] Memory cache HIT for user ${userId}`);
    return cached;
  }

  const keysPool = getAPIKeysPool(guildId);
  if (keysPool.length === 0) return null;

  pipelineStats.calls++;

  const userFacts = existingMemory || '(None)';
  const personalityRaw = existingPersonality || '(None)';
  const profileRaw = existingProfile || '(None)';
  const channelSummary = existingChannelSummary || '(None)';

  const userMessage = `Question: "${userPrompt.slice(0, 200)}"

All user facts:
${userFacts}

Personality:
${personalityRaw}

Profile:
${profileRaw}

Channel summary:
${channelSummary}`;

  const messages = [
    { role: 'system', content: MEMORY_SYSTEM_PROMPT },
    { role: 'user', content: userMessage }
  ];

  try {
    const { content } = await callGroqAPIWithChain(messages, [MEMORY_MODEL, PRIMARY_MODEL], 800, 'general', null, guildId);

    const parsed = content?.match(/<memory>([\s\S]*?)<\/memory>/i);
    if (parsed) {
      const result = parsed[0];
      memoryCache.set(cacheKey, result);
      console.log(`🔀 [Pipeline] Memory compressed for user ${userId} (${estimateTokens(result)} tokens)`);
      return result;
    }
  } catch (err) {
    pipelineStats.failures++;
    console.warn(`🔀 [Pipeline] Memory failed: ${err.message}. Falling back.`);
  }
  return null;
}

export function buildPipelineSystemPrompt(basePrompt, contextBlock, memoryBlock) {
  if (!contextBlock || !memoryBlock) return basePrompt;

  const parts = basePrompt.split(CONTEXT_DELIMITER);
  if (parts.length < 2) return basePrompt;

  const preContext = parts[0].trim();
  const newContextSection = `${CONTEXT_DELIMITER}
${contextBlock}
${memoryBlock}`;

  return `${preContext}\n${newContextSection}`;
}

export function clearMemoryCache() {
  memoryCache.clear();
}

export function formatKnowledgeBlock(knowledgeHits) {
  if (!knowledgeHits || knowledgeHits.length === 0) return '';
  const entries = knowledgeHits.map(k => {
    let blockText = `[WIKI KNOWLEDGE TOPIC: ${k.canonical_name} (${k.category || 'General'})]\n`;
    if (k.summary) blockText += `• Mechanics & Context: ${k.summary}\n`;
    if (k.advantages) blockText += `• Strengths / Advantages: ${k.advantages}\n`;
    if (k.disadvantages) blockText += `• Weaknesses / Low Stat Risks: ${k.disadvantages}\n`;
    if (k.recommendations) blockText += `• Actionable Recommendations: ${k.recommendations}\n`;
    return blockText.trim();
  }).join('\n\n');
  return `<wuxia_wiki_ground_truth>\n${entries}\n\n[RULE: Rely strictly on the above facts. Never fabricate stat caps or percentages outside these records. If an exact number is unknown, state that it is unconfirmed in the wiki and advise checking the in-game Attributes screen.]\n</wuxia_wiki_ground_truth>`;
}

export function invalidateUserMemoryCache(userId) {
  const keys = [...memoryCache.keys()];
  let cleared = 0;
  for (const key of keys) {
    if (key.startsWith(`${userId}:`)) {
      memoryCache.delete(key);
      cleared++;
    }
  }
  if (cleared > 0) {
    console.log(`🔀 [Pipeline] Invalidated ${cleared} memory cache entries for user ${userId}`);
  }
}

