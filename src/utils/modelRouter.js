import { getActiveKeys, getModelPerformanceScores, incrementKeyUsage, incrementKeyTokens, incrementRequestsServed, disableKeyAutomatically, incrementDailyModelUsage } from '../database/memoryDb.js';
import { getGuildConfig } from '../database/db.js';

let loggedDedup = false;

export const GROQ_BASE_URL = (process.env.GROQ_BASE_URL || process.env.GROQ_API_BASE || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
export const GROQ_URL = `${GROQ_BASE_URL}/chat/completions`;

// ── Model chains (each model has its own independent rate-limit pool on Groq) ──
// Text/Chat: fastest first, cascade through fallbacks on rate-limit or block
export const PRIMARY_MODEL  = process.env.GROQ_MODEL    || 'llama-3.1-8b-instant';
export const FALLBACK_MODEL = process.env.GROQ_MODEL_F1 || 'qwen/qwen3-32b';
export const FALLBACK_MODEL2= process.env.GROQ_MODEL_F2 || 'llama-3.3-70b-versatile';

// Full ordered chain — reads all 8 slots from .env, filters out blanks
export const TEXT_MODEL_CHAIN = [
  PRIMARY_MODEL,
  process.env.GROQ_MODEL_F1 || 'qwen/qwen3-32b',
  process.env.GROQ_MODEL_F2 || 'llama-3.3-70b-versatile',
  process.env.GROQ_MODEL_F3 || 'openai/gpt-oss-120b',
  process.env.GROQ_MODEL_F4 || 'openai/gpt-oss-20b',
  process.env.GROQ_MODEL_F5 || 'groq/compound-mini',
  process.env.GROQ_MODEL_F6 || 'groq/compound',
  process.env.GROQ_MODEL_F7 || 'allam-2-7b',
  process.env.GROQ_MODEL_F8 || 'qwen/qwen3.6-27b',
].filter((m, i, a) => m && a.indexOf(m) === i);

// Vision: multimodal model, text-only fallback handled separately
export const VISION_MODEL   = process.env.GROQ_VISION_MODEL  || 'meta-llama/llama-4-scout-17b-16e-instruct';

// Audio STT: turbo (faster) → full v3 (more accurate) as fallback
export const AUDIO_MODEL    = process.env.GROQ_AUDIO_MODEL    || 'whisper-large-v3-turbo';
export const AUDIO_FALLBACK = process.env.GROQ_AUDIO_FALLBACK || 'whisper-large-v3';

// Dedicated model for background memory extraction tasks.
export const MEMORY_MODEL = process.env.GROQ_MEMORY_MODEL || 'allam-2-7b';

// Sleep helper for rate-limit backoff
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const signal = options.signal || controller.signal;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener('abort', () => controller.abort());
    }
  }

  const defaultHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 MoonStomperBot/1.0',
    'Accept': 'application/json, text/plain, */*'
  };

  const mergedHeaders = { ...defaultHeaders, ...(options.headers || {}) };

  try {
    return await fetch(url, { ...options, headers: mergedHeaders, signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

// ── Per-model Groq API limits (source: Groq Console → Settings → Limits) ────
export const MODEL_LIMITS = {
  'llama-3.1-8b-instant':                        { tpm: 6000,  rpd: 14400, rpm: 30 },
  'allam-2-7b':                                  { tpm: 6000,  rpd: 7000,  rpm: 30 },
  'qwen/qwen3-32b':                              { tpm: 6000,  rpd: 1000,  rpm: 60 },
  'qwen/qwen3.6-27b':                            { tpm: 8000,  rpd: 1000,  rpm: 30 },
  'openai/gpt-oss-20b':                          { tpm: 8000,  rpd: 1000,  rpm: 30 },
  'openai/gpt-oss-120b':                         { tpm: 8000,  rpd: 1000,  rpm: 30 },
  'openai/gpt-oss-safeguard-20b':                { tpm: 8000,  rpd: 1000,  rpm: 30 },
  'llama-3.3-70b-versatile':                     { tpm: 12000, rpd: 1000,  rpm: 30 },
  'meta-llama/llama-prompt-guard-2-22m':         { tpm: 15000, rpd: 14400, rpm: 30 },
  'meta-llama/llama-prompt-guard-2-86m':         { tpm: 15000, rpd: 14400, rpm: 30 },
  'meta-llama/llama-4-scout-17b-16e-instruct':   { tpm: 30000, rpd: 1000,  rpm: 30 },
  'groq/compound-mini':                          { tpm: 70000, rpd: 250,   rpm: 30 },
  'groq/compound':                               { tpm: 70000, rpd: 250,   rpm: 30 },
};


export function getModelTPM(model) {
  return MODEL_LIMITS[model]?.tpm ?? 6000;
}

export function getPromptBudget(model) {
  return Math.floor(getModelTPM(model) * 0.60);
}

// ── Per-model per-minute token usage tracker ─────────────────────────────────
const modelTokenUsage = new Map();
let activeRequestsCount = 0;

export function getActiveRequestsCount() { return activeRequestsCount; }
export function incrementActiveRequests() { activeRequestsCount++; }
export function decrementActiveRequests() { activeRequestsCount = Math.max(0, activeRequestsCount - 1); }

export function isPeakUsage() {
  if (process.env.TESTING === 'true' || process.env.NODE_ENV === 'test') {
    return false;
  }
  const hour = new Date().getHours();
  return hour >= 14 && hour < 22;
}

export function recordTokenUsage(model, tokens) {
  const now = Date.now();
  const entry = modelTokenUsage.get(model) || { count: 0, windowStart: now };
  if (now - entry.windowStart >= 60000) {
    entry.count = 0;
    entry.windowStart = now;
  }
  entry.count += tokens;
  modelTokenUsage.set(model, entry);
  console.log(`📊 [Token Tracker] "${model}": ~${entry.count} tok/min used (TPM limit: ${getModelTPM(model)})`);
}

export function getTokensUsed(model) {
  const entry = modelTokenUsage.get(model);
  if (!entry) return 0;
  const now = Date.now();
  if (now - entry.windowStart >= 60000) return 0;
  return entry.count;
}

export function getTokensRemaining(model) {
  return Math.max(0, getModelTPM(model) - getTokensUsed(model));
}

export function isModelNearLimit(model) {
  const used = getTokensUsed(model);
  const threshold = Math.floor(getModelTPM(model) * 0.80);
  return used >= threshold;
}

export function selectAndSortModels(modelChain, estimatedInputTokens, category = 'general') {
  const requiredTPM = (estimatedInputTokens || 0) + 500;
  const categoryScores = getModelPerformanceScores(category);

  return [...modelChain]
    .map(model => {
      const limits = MODEL_LIMITS[model] || { tpm: 6000, rpd: 1000 };
      const tokensRemaining = getTokensRemaining(model);
      const isNearLimit = isModelNearLimit(model);
      const tpmFits = limits.tpm >= requiredTPM;

      const perfEntry = categoryScores.find(p => p.model_name === model);
      const perfScore = perfEntry ? perfEntry.score : 80.0;

      return {
        model,
        rpd: limits.rpd,
        tpmFits,
        tokensRemaining,
        isNearLimit,
        perfScore
      };
    })
    .sort((a, b) => {
      if (a.tpmFits !== b.tpmFits) {
        return a.tpmFits ? -1 : 1;
      }
      if (a.isNearLimit !== b.isNearLimit) {
        return a.isNearLimit ? 1 : -1;
      }
      if (a.perfScore !== b.perfScore) {
        return b.perfScore - a.perfScore;
      }
      const indexA = TEXT_MODEL_CHAIN.indexOf(a.model);
      const indexB = TEXT_MODEL_CHAIN.indexOf(b.model);
      if (indexA !== -1 && indexB !== -1 && indexA !== indexB) {
        return indexA - indexB;
      }
      if (a.rpd !== b.rpd) {
        return b.rpd - a.rpd;
      }
      return b.tokensRemaining - a.tokensRemaining;
    })
    .map(item => item.model);
}

export function sortByMostRemaining(modelChain) {
  return selectAndSortModels(modelChain, 0, 'general');
}

export function getAPIKeysPool(guildId = null) {
  const defaultKey = process.env.GROQ_API_KEY;
  const contributedKeys = getActiveKeys('groq');

  const seenKeyValues = new Set();
  const pool = [];

  if (guildId) {
    try {
      const config = getGuildConfig(guildId);
      if (config && config.groq_api_key && config.groq_api_key.trim().startsWith('gsk_')) {
        const sKey = config.groq_api_key.trim();
        seenKeyValues.add(sKey);
        pool.push({
          id: 'GUILD_SPECIFIC',
          key: sKey,
          owner: 'Server Admin',
          isDefault: true,
          failureCount: 0,
          lastUsedMs: 0
        });
      }
    } catch (err) {
      console.warn(`[Key Pool] Failed to fetch config for guild ${guildId}:`, err.message);
    }
  }

  for (const row of contributedKeys) {
    if (!seenKeyValues.has(row.api_key)) {
      seenKeyValues.add(row.api_key);
      pool.push({
        id: row.key_id,
        key: row.api_key,
        owner: row.owner_username,
        isDefault: false,
        failureCount: 0,
        lastUsedMs: 0
      });
    }
  }

  if (defaultKey && defaultKey !== 'YOUR_GROQ_API_KEY_HERE' && !seenKeyValues.has(defaultKey)) {
    pool.unshift({
      id: 'DEFAULT',
      key: defaultKey,
      owner: 'System',
      isDefault: true,
      failureCount: 0,
      lastUsedMs: 0
    });
  } else if (defaultKey && seenKeyValues.has(defaultKey)) {
    if (!loggedDedup) {
      loggedDedup = true;
      console.log(`🔑 [Key Pool] GROQ_API_KEY matches a contributed key — skipping duplicate DEFAULT entry.`);
    }
  }

  return pool;
}

// ── Per-key failure rate tracking ──────────────────────────────────────────
const keyFailureCounts = new Map();
const keyLastUsedMs    = new Map();
const keyRateLimitedUntil = new Map();

export function markKeyFailure(keyId) {
  keyFailureCounts.set(keyId, (keyFailureCounts.get(keyId) || 0) + 1);
}

export function markKeyRateLimited(keyId, cooldownMs = 60000) {
  keyRateLimitedUntil.set(keyId, Date.now() + cooldownMs);
}

export function isKeyRateLimited(keyId) {
  const until = keyRateLimitedUntil.get(keyId);
  return until && Date.now() < until;
}

export function selectBestKey(keysPool, purpose = 'main', excludeIds = new Set()) {
  const available = keysPool.filter(k => !excludeIds.has(k.id));
  if (available.length === 0) {
    return keysPool[0];
  }

  const scored = available.map(k => {
    const failures  = keyFailureCounts.get(k.id) || 0;
    const lastUsed  = keyLastUsedMs.get(k.id)    || 0;
    const rateLimited = isKeyRateLimited(k.id) ? 1 : 0;

    const score = (rateLimited * 1000) + (failures * 10) + (lastUsed / 1000000);
    return { keyObj: k, score };
  });

  scored.sort((a, b) => a.score - b.score);
  if (!scored[0]) {
    console.warn(`⚠️ [Key Select] No valid keys available for purpose="${purpose}" (pool=${keysPool?.length ?? 0}, after exclude=${available.length})`);
    return null;
  }
  const best = scored[0].keyObj;
  keyLastUsedMs.set(best.id, Date.now());
  console.log(`🔑 [Key Select] Purpose="${purpose}" → key from ${best.owner} (${best.id}) | score=${scored[0].score.toFixed(2)}`);
  return best;
}

/**
 * Parses a Groq rate-limit reset header value (e.g. "1s", "250ms", "1m30s") into milliseconds.
 */
export function parseResetMs(resetStr) {
  if (!resetStr) return 2000;
  let ms = 0;
  const minutes = resetStr.match(/(\d+)m(?!s)/);
  const seconds = resetStr.match(/(\d+)s/);
  const millis  = resetStr.match(/(\d+)ms/);
  if (minutes) ms += parseInt(minutes[1]) * 60000;
  if (seconds) ms += parseInt(seconds[1]) * 1000;
  if (millis)  ms += parseInt(millis[1]);
  return ms > 0 ? ms : 2000;
}

export class Semaphore {
  constructor(max, maxQueueSize = 100) {
    this.max = max;
    this.current = 0;
    this.queue = [];
    this.maxQueueSize = maxQueueSize;
  }

  async acquire() {
    if (this.current < this.max) {
      this.current++;
      return;
    }
    if (this.queue.length >= this.maxQueueSize) {
      throw new Error('Semaphore queue full; request rejected');
    }
    return new Promise(resolve => {
      this.queue.push(resolve);
    });
  }

  release() {
    this.current--;
    if (this.queue.length > 0) {
      this.current++;
      const next = this.queue.shift();
      next();
    }
  }
}

export const requestSemaphore = new Semaphore(5);

/**
 * Estimates token count based on character count (approx. 4 characters per token).
 */
export function estimateTokens(text) {
  return Math.ceil((text || '').length / 4);
}

/**
 * Cleans raw model output:
 *  1. Strips <think>...</think> blocks (Qwen / reasoning models output these)
 *  2. Strips leading self-name prefix  (e.g. "MoonStomper: ...", "(MoonStomper)")
 */
export function cleanResponse(text) {
  if (!text) return text;
  let out = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*/gi, '')
    .trim();
  out = out
    .replace(/^\(MoonStomper\)\s*/i, '')
    .replace(/^MoonStomper\s*(?:\(Bot\))?\s*:\s*/i, '')
    .trim();
  out = out.replace(/@+<@(\d+)>/g, '<@$1>');
  return out;
}

/**
 * Performs the actual HTTP request to Groq API.
 */
export async function executeRequest(messages, model, apiKey, estimatedInputTokens = 0, abortSignal = null) {
  await requestSemaphore.acquire();
  try {
    if (estimatedInputTokens > 0) {
      recordTokenUsage(model, estimatedInputTokens);
    }

    let requestMessages = messages;
    if (model === 'groq/compound' || model === 'groq/compound-mini') {
      requestMessages = messages.map(msg => {
        if (msg.role === 'system') {
          let content = msg.content;
          const contextMarker = '--- CURRENT CONTEXT ---';
          if (content.includes(contextMarker)) {
            const parts = content.split(contextMarker);

            const shortInstructions = `You are "MoonStomper", a witty Discord bot for a Where Winds Meet RPG server.
  Analyze the user message and respond with this XML format:
  <should_reply>true|false</should_reply>
  <required_action>NONE|TEXT_ONLY|TEXT_AND_IMAGE|IMAGE_ONLY</required_action>
  <image_prompt>[image prompt or blank]</image_prompt>
  <self_reflection>[planning/reasoning]</self_reflection>
  <memory_updates>[memory commands: ADD_USER_FACT: <fact> or ADD_SERVER_FACT: <fact>]</memory_updates>
  <reply>[your response text]</reply>
  
  Rules: Keep replies short and conversational. Cite search sources if routing is SEARCH.`;

            let dynamicContext = parts[1];
            
            dynamicContext = dynamicContext.replace(/Registered players:[\s\S]*$/, '');
            
            dynamicContext = dynamicContext.replace(/(Conversation summary[\s\S]*?\n)/, (match) => {
              return match.length > 300 ? match.slice(0, 300) + '...\n' : match;
            });
  
            return {
              role: 'system',
              content: `${shortInstructions}\n\n${contextMarker}\n${dynamicContext.trim()}`
            };
          }
        }
        return msg;
      });
    }
  
    const bodyObj = {
      model: model,
      messages: requestMessages,
      temperature: 0.7,
      max_tokens: 500
    };
  
    if (model === 'groq/compound' || model === 'groq/compound-mini') {
      console.log(`[Compound Debug] Request body size: ${JSON.stringify(bodyObj).length} chars, Messages content: ${JSON.stringify(requestMessages)}`);
    }
  
    const response = await fetchWithTimeout(GROQ_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(bodyObj),
      signal: abortSignal || undefined
    });
  
    const remainingTokens = parseInt(response.headers.get('x-ratelimit-remaining-tokens') || '-1');
    const resetTokensHeader = response.headers.get('x-ratelimit-reset-tokens');
    response._remainingTokens = remainingTokens;
    response._resetTokensMs   = parseResetMs(resetTokensHeader);
  
    if (!response.ok) {
      const errText = await response.text();
      const err = new Error(`Groq API returned HTTP ${response.status}: ${errText}`);
      err._resetTokensMs = response._resetTokensMs;
      throw err;
    }
  
    const data = await response.json();
    const msgObj = data.choices?.[0]?.message || {};
    let content = msgObj.content;
    const reasoning = msgObj.reasoning || msgObj.reasoning_content || data.choices?.[0]?.reasoning || data.choices?.[0]?.reasoning_content;
    if (reasoning) {
      content = (content || '') + '\n' + reasoning;
    }
  
    if (!content || !content.trim()) {
      throw new Error(`Groq API returned empty or missing content.`);
    }
  
    const actualTokens = data.usage?.total_tokens;
    if (actualTokens && actualTokens > 0) {
      const entry = modelTokenUsage.get(model);
      if (entry) {
        entry.count = Math.max(0, entry.count - estimatedInputTokens) + actualTokens;
      }
    }
  
    if (remainingTokens >= 0) {
      const limit = getModelTPM(model);
      const usedByGroq = limit - remainingTokens;
      const entry = modelTokenUsage.get(model);
      if (entry) {
        entry.count = Math.max(entry.count, usedByGroq);
      }
    }
  
    const cacheHit = data.usage?.prompt_tokens_details?.cache_read_input_tokens;
    if (cacheHit && cacheHit > 0) {
      console.log(`💾 [Prompt Cache] "${model}": ${cacheHit} tokens served from cache (50% discount applied by Groq).`);
    }
  
    try {
      incrementDailyModelUsage(model);
    } catch (err) {
      console.error(`⚠️ [Daily Model Usage Error] Failed to log usage for ${model}:`, err.message);
    }
  
    return { content, actualTokens: actualTokens || estimatedInputTokens || 100, originalContent: msgObj.content };
  } finally {
    requestSemaphore.release();
  }
}

// ── Model chain execution ──────────────────────────────────────────────────
let lastSuccessfulModel = null;

export function getLastSuccessfulModel() { return lastSuccessfulModel; }
export function setLastSuccessfulModel(m) { lastSuccessfulModel = m; }

export async function callGroqAPIWithChain(messages, modelChain = TEXT_MODEL_CHAIN, estimatedInputTokens = 0, category = 'general', abortSignal = null, guildId = null) {
  const keysPool = getAPIKeysPool(guildId);
  if (keysPool.length === 0) {
    throw new Error('No Groq API Keys are configured (neither env key nor contributed keys).');
  }

  const isVisionRequest = messages.some(msg => 
    Array.isArray(msg.content) && 
    msg.content.some(item => item.type === 'image_url')
  );

  let orderedChain;
  const isSearchRequest = messages.some(msg => 
    msg.role === 'system' && 
    (msg.content.includes('Routing: SEARCH') || msg.content.includes('[SEARCH Mode]'))
  );

  if (isVisionRequest) {
    const [visionModel, ...rest] = modelChain;
    orderedChain = [visionModel, ...selectAndSortModels(rest, estimatedInputTokens, category)];
  } else if (isSearchRequest) {
    const compoundModels = ['groq/compound', 'groq/compound-mini'].filter(m => modelChain.includes(m));
    const rest = modelChain.filter(m => !compoundModels.includes(m));
    orderedChain = [...compoundModels, ...selectAndSortModels(rest, estimatedInputTokens, category)];
  } else {
    orderedChain = selectAndSortModels(modelChain, estimatedInputTokens, category);
  }

  const chainSummary = orderedChain
    .map(m => {
      const modelName = m.split('/').pop();
      const limits = MODEL_LIMITS[m] || { tpm: 6000, rpd: 1000 };
      return `${modelName}(RPD:${limits.rpd}|TPM:${limits.tpm})`;
    })
    .join(' → ');
  const nearLimitCount = orderedChain.filter(m => isModelNearLimit(m)).length;
  console.log(`🔀 [Model Rotation] Smart Selection Order: ${chainSummary}${nearLimitCount > 0 ? ` | ⚠️ ${nearLimitCount} near-limit` : ''}`);

  let lastErr = null;

  const availableModels = orderedChain.filter(m => !isModelNearLimit(m));
  const nearLimitModels = orderedChain.filter(m => isModelNearLimit(m));

  const tryOrder = availableModels.length > 0
    ? availableModels
    : (() => {
        console.warn(`⚠️ [Model Rotation] All models near TPM limit — attempting best-remaining fallback...`);
        return orderedChain;
      })();

  for (const model of tryOrder) {
    if (isModelNearLimit(model) && availableModels.length > 0) {
      console.warn(`⏩ [Token Tracker] Skipping "${model}" — near TPM limit. Trying next model...`);
      continue;
    }

    const triedKeyIds = new Set();
    while (triedKeyIds.size < keysPool.length) {
      const keyObj = selectBestKey(keysPool, 'chain', triedKeyIds);
      triedKeyIds.add(keyObj.id);

      try {
        console.log(`📡 [Key Rotation] Trying model "${model}" with key from ${keyObj.owner} (${keyObj.id})...`);
        const { content, actualTokens, originalContent } = await executeRequest(messages, model, keyObj.key, estimatedInputTokens, abortSignal);

        if (!keyObj.isDefault) {
          incrementKeyUsage(keyObj.id);
          incrementKeyTokens(keyObj.id, actualTokens);
        }
        incrementRequestsServed();

        if (model !== orderedChain[0]) {
          console.log(`✅ [Model Rotation] Succeeded with "${model}" using key ${keyObj.id}`);
        }
        lastSuccessfulModel = model;
        return { content, actualTokens, model, keyId: keyObj.id, originalContent };
      } catch (err) {
        if (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted')) {
          console.log(`🛑 [Key Rotation] Request aborted for model "${model}".`);
          throw err;
        }
        lastErr = err;
        const msg = err.message;
        const lowerMsg = msg.toLowerCase();
        const isRateLimit    = msg.includes('429') || lowerMsg.includes('rate limit');
        const isBlocked      = msg.includes('403') || lowerMsg.includes('blocked') || lowerMsg.includes('permission');
        const isUnauthorized = msg.includes('401') || lowerMsg.includes('unauthorized') || lowerMsg.includes('invalid api key');
        const isTcpError     = lowerMsg.includes('tcp connect error') || lowerMsg.includes('connection timed out') || lowerMsg.includes('etimedout') || lowerMsg.includes('econnrefused') || lowerMsg.includes('econnreset') || lowerMsg.includes('fetch failed');

        if (!isTcpError) markKeyFailure(keyObj.id);

        if (isUnauthorized) {
          console.error(`🚫 [Key Rotation] Key from ${keyObj.owner} (${keyObj.id}) returned 401 Unauthorized. Disabling...`);
          if (!keyObj.isDefault) disableKeyAutomatically(keyObj.id);
        }

        if (isRateLimit) {
          const resetMs = err._resetTokensMs || 2000;
          markKeyRateLimited(keyObj.id, Math.min(resetMs + 5000, 65000));
          console.warn(`⚠️ [Rate Limit] Model "${model}" hit rate limit with key ${keyObj.id}. Waiting ${resetMs}ms then trying next key...`);
          await sleep(Math.min(resetMs, 3000));
        } else if (isBlocked) {
          markKeyRateLimited(keyObj.id, 120000);
          console.warn(`🚫 [Key Rotation] Model "${model}" failed with key ${keyObj.id}: Access Denied (HTTP 403). Check network settings/region/API key permissions. Trying next key...`);
        } else if (isTcpError) {
          console.warn(`🌐 [Network Error] Model "${model}" TCP error with key ${keyObj.id}: ${err.message}. Key not penalized, trying next...`);
          await sleep(2000);
        } else {
          console.warn(`❌ [API Error] Model "${model}" failed with key ${keyObj.id}: ${err.message}. Trying next key...`);
        }
      }
    }
  }

  if (availableModels.length > 0 && nearLimitModels.length > 0) {
    console.warn(`⚠️ [Model Rotation] Available models exhausted — trying near-limit models as last resort...`);
    for (const model of nearLimitModels) {
      const triedKeyIds = new Set();
      while (triedKeyIds.size < keysPool.length) {
        const keyObj = selectBestKey(keysPool, 'last-resort', triedKeyIds);
        triedKeyIds.add(keyObj.id);
        try {
          console.log(`📡 [Key Rotation] Last Resort: Trying near-limit "${model}" with key ${keyObj.id}...`);
          const { content, actualTokens, originalContent } = await executeRequest(messages, model, keyObj.key, estimatedInputTokens, abortSignal);
          if (!keyObj.isDefault) {
            incrementKeyUsage(keyObj.id);
            incrementKeyTokens(keyObj.id, actualTokens);
          }
          incrementRequestsServed();
          lastSuccessfulModel = model;
          console.log(`✅ [Model Rotation] Last-resort success with near-limit model "${model}" using key ${keyObj.id}`);
          return { content, actualTokens, model, originalContent };
        } catch (err) {
          if (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted')) {
            console.log(`🛑 [Key Rotation] Last Resort: Request aborted for model "${model}".`);
            throw err;
          }
          lastErr = err;
          const lowerMsg = err.message.toLowerCase();
          const isTcpError = lowerMsg.includes('tcp connect error') || lowerMsg.includes('connection timed out') || lowerMsg.includes('etimedout') || lowerMsg.includes('econnrefused') || lowerMsg.includes('econnreset') || lowerMsg.includes('fetch failed');
          if (!isTcpError) markKeyFailure(keyObj.id);
          const isUnauthorized = err.message.includes('401') || err.message.toLowerCase().includes('unauthorized') || err.message.toLowerCase().includes('invalid api key');
          if (isUnauthorized && !keyObj.isDefault) disableKeyAutomatically(keyObj.id);
          if (isTcpError) {
            console.warn(`🌐 [Last Resort] Model "${model}" TCP error with key ${keyObj.id}: ${err.message}. Key not penalized.`);
            await sleep(2000);
          } else {
            console.warn(`❌ [Last Resort] Model "${model}" failed with key ${keyObj.id}: ${err.message}`);
          }
        }
      }
    }
  }

  throw new Error(`All models and API keys in rotation exhausted. Last error: ${lastErr?.message}`);
}

/**
 * Performs a streaming HTTP request to Groq API using SSE chunks.
 */
export async function executeStreamRequest(messages, model, apiKey, onChunk, estimatedInputTokens = 0, abortSignal = null) {
  await requestSemaphore.acquire();
  try {
    if (estimatedInputTokens > 0) {
      recordTokenUsage(model, estimatedInputTokens);
    }

    let requestMessages = messages;
    if (model === 'groq/compound' || model === 'groq/compound-mini') {
      requestMessages = messages.map(msg => {
        if (msg.role === 'system' && msg.content.includes('--- CURRENT CONTEXT ---')) {
          const parts = msg.content.split('--- CURRENT CONTEXT ---');
          const shortInstructions = `You are "MoonStomper", a witty Discord bot for a Where Winds Meet RPG server. Keep replies short and conversational.`;
          return { role: 'system', content: `${shortInstructions}\n\n--- CURRENT CONTEXT ---\n${parts[1].trim()}` };
        }
        return msg;
      });
    }

    const bodyObj = {
      model: model,
      messages: requestMessages,
      temperature: 0.7,
      max_tokens: 1000,
      stream: true
    };

    const response = await fetchWithTimeout(GROQ_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(bodyObj),
      signal: abortSignal || undefined
    }, 60000);

    const remainingTokens = parseInt(response.headers.get('x-ratelimit-remaining-tokens') || '-1');
    const resetTokensHeader = response.headers.get('x-ratelimit-reset-tokens');
    response._remainingTokens = remainingTokens;
    response._resetTokensMs = parseResetMs(resetTokensHeader);

    if (!response.ok) {
      const errText = await response.text();
      const err = new Error(`Groq API returned HTTP ${response.status}: ${errText}`);
      err._resetTokensMs = response._resetTokensMs;
      throw err;
    }

    let fullText = '';

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':') || trimmed === 'data: [DONE]') continue;
          if (trimmed.startsWith('data: ')) {
            try {
              const parsed = JSON.parse(trimmed.slice(6));
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                fullText += delta;
                if (typeof onChunk === 'function') {
                  onChunk(delta);
                }
              }
            } catch (e) {}
          }
        }
      }

      if (buffer.trim().startsWith('data: ') && buffer.trim() !== 'data: [DONE]') {
        try {
          const parsed = JSON.parse(buffer.trim().slice(6));
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            fullText += delta;
            if (typeof onChunk === 'function') {
              onChunk(delta);
            }
          }
        } catch (e) {}
      }
    } else if (response.body && typeof response.body[Symbol.asyncIterator] === 'function') {
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':') || trimmed === 'data: [DONE]') continue;
          if (trimmed.startsWith('data: ')) {
            try {
              const parsed = JSON.parse(trimmed.slice(6));
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                fullText += delta;
                if (typeof onChunk === 'function') {
                  onChunk(delta);
                }
              }
            } catch (e) {}
          }
        }
      }
    } else {
      const text = await response.text();
      const lines = text.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':') || trimmed === 'data: [DONE]') continue;
        if (trimmed.startsWith('data: ')) {
          try {
            const parsed = JSON.parse(trimmed.slice(6));
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              fullText += delta;
              if (typeof onChunk === 'function') {
                onChunk(delta);
              }
            }
          } catch (e) {}
        }
      }
    }

    if (!fullText || !fullText.trim()) {
      throw new Error(`Groq API returned empty stream content.`);
    }

    try {
      incrementDailyModelUsage(model);
    } catch (err) {}

    return { content: fullText, actualTokens: Math.ceil(fullText.length / 4) };
  } finally {
    requestSemaphore.release();
  }
}

export async function callGroqAPIWithChainStreaming(messages, onChunk, modelChain = TEXT_MODEL_CHAIN, estimatedInputTokens = 0, category = 'general', abortSignal = null, guildId = null) {
  const keysPool = getAPIKeysPool(guildId);
  if (keysPool.length === 0) {
    throw new Error('No Groq API Keys are configured (neither env key nor contributed keys).');
  }

  const orderedChain = selectAndSortModels(modelChain, estimatedInputTokens, category);
  let lastErr = null;

  for (const model of orderedChain) {
    if (isModelNearLimit(model)) continue;

    const triedKeyIds = new Set();
    while (triedKeyIds.size < keysPool.length) {
      const keyObj = selectBestKey(keysPool, 'chain', triedKeyIds);
      triedKeyIds.add(keyObj.id);

      try {
        console.log(`📡 [Key Rotation Stream] Trying model "${model}" with key from ${keyObj.owner} (${keyObj.id})...`);
        const { content, actualTokens } = await executeStreamRequest(messages, model, keyObj.key, onChunk, estimatedInputTokens, abortSignal);

        if (!keyObj.isDefault) {
          incrementKeyUsage(keyObj.id);
          incrementKeyTokens(keyObj.id, actualTokens);
        }
        incrementRequestsServed();
        lastSuccessfulModel = model;
        return { content, actualTokens, model, keyId: keyObj.id };
      } catch (err) {
        if (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted')) {
          throw err;
        }
        lastErr = err;
        const msg = err.message;
        const lowerMsg = msg.toLowerCase();
        const isRateLimit = msg.includes('429') || lowerMsg.includes('rate limit');
        const isUnauthorized = msg.includes('401') || lowerMsg.includes('unauthorized');

        if (!lowerMsg.includes('tcp connect error')) markKeyFailure(keyObj.id);
        if (isUnauthorized && !keyObj.isDefault) disableKeyAutomatically(keyObj.id);
        if (isRateLimit) {
          markKeyRateLimited(keyObj.id, 10000);
        }
      }
    }
  }

  throw lastErr || new Error('All model and key attempts failed for streaming request.');
}

/**
 * Legacy 2-model wrapper kept for internal callers that pass explicit model names.
 */
export async function callGroqAPIWithFallback(messages, primaryModel, fallbackModel = FALLBACK_MODEL, estimatedInputTokens = 0) {
  const chain = [...new Set([primaryModel, fallbackModel, ...TEXT_MODEL_CHAIN])];
  const res = await callGroqAPIWithChain(messages, chain, estimatedInputTokens, 'general');
  return res.content;
}

