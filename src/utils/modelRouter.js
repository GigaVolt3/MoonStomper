import { COMPACT_CHAT_RULES, CONTEXT_MARKER } from './chatPrompt.js';
import { getActiveKeys, getModelPerformanceScores, incrementKeyUsage, incrementKeyTokens, incrementRequestsServed, disableKeyAutomatically, incrementDailyModelUsage } from '../database/memoryDb.js';
import { getGuildConfig } from '../database/db.js';
import { decryptApiKey } from './crypto.js';
import dns from 'node:dns';
import { LRUCache } from 'lru-cache';




try { dns.setDefaultResultOrder?.('ipv4first'); } catch {}

let loggedDedup = false;

export const GROQ_BASE_URL = (process.env.GROQ_BASE_URL || process.env.GROQ_API_BASE || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
export const GROQ_URL = `${GROQ_BASE_URL}/chat/completions`;







export const PRIMARY_MODEL  = process.env.GROQ_MODEL    || 'openai/gpt-oss-20b';
export const FALLBACK_MODEL = process.env.GROQ_MODEL_F1 || 'qwen/qwen3.6-27b';
export const FALLBACK_MODEL2= process.env.GROQ_MODEL_F2 || 'openai/gpt-oss-120b';


export const TEXT_MODEL_CHAIN = [
  PRIMARY_MODEL,
  process.env.GROQ_MODEL_F1 || 'qwen/qwen3.6-27b',
  process.env.GROQ_MODEL_F2 || 'openai/gpt-oss-120b',
  process.env.GROQ_MODEL_F3 || 'groq/compound-mini',
  process.env.GROQ_MODEL_F4 || 'groq/compound',
  process.env.GROQ_MODEL_F5 || 'allam-2-7b',
  process.env.GROQ_MODEL_F6 || '',
  process.env.GROQ_MODEL_F7 || '',
].filter((m, i, a) => m && a.indexOf(m) === i);




const RAW_VISION = process.env.GROQ_VISION_MODEL || '';
const KNOWN_VISION_MODELS = [
  'qwen/qwen3.6-27b'
];
export const VISION_MODEL = KNOWN_VISION_MODELS.includes(RAW_VISION)
  ? RAW_VISION
  : 'qwen/qwen3.6-27b';


export const AUDIO_MODEL    = process.env.GROQ_AUDIO_MODEL    || 'whisper-large-v3-turbo';
export const AUDIO_FALLBACK = process.env.GROQ_AUDIO_FALLBACK || 'whisper-large-v3';


export const MEMORY_MODEL = process.env.GROQ_MEMORY_MODEL || 'allam-2-7b';


export const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {






  const controller = new AbortController();
  const callerSignal = options.signal;
  const onCallerAbort = () => controller.abort();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {


      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const defaultHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 MoonStomperBot/1.0',
    'Accept': 'application/json, text/plain, */*'
  };

  const mergedHeaders = { ...defaultHeaders, ...(options.headers || {}) };

  try {
    return await fetch(url, { ...options, headers: mergedHeaders, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
    if (callerSignal) {
      try { callerSignal.removeEventListener('abort', onCallerAbort); } catch {}
    }
  }
}







export const BODY_READ_TIMEOUT_MS = 20000;

export async function withBodyDeadline(promise, response, timeoutMs = BODY_READ_TIMEOUT_MS, label = 'Response body read') {
  let timerId;
  const timeout = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));

      try { response?.body?.cancel?.(); } catch {}
    }, timeoutMs);
    if (typeof timerId?.unref === 'function') timerId.unref();
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timerId);
  }
}

export function readJsonWithDeadline(response, timeoutMs = BODY_READ_TIMEOUT_MS) {
  return withBodyDeadline(response.json(), response, timeoutMs, 'Response JSON read');
}

export function readTextWithDeadline(response, timeoutMs = BODY_READ_TIMEOUT_MS) {
  return withBodyDeadline(response.text(), response, timeoutMs, 'Response text read');
}


export const MODEL_LIMITS = {
  'allam-2-7b':                                  { tpm: 6000,  rpd: 7000,  rpm: 30 },
  'qwen/qwen3.6-27b':                            { tpm: 8000,  rpd: 1000,  rpm: 30 },
  'openai/gpt-oss-20b':                          { tpm: 8000,  rpd: 1000,  rpm: 30 },
  'openai/gpt-oss-120b':                         { tpm: 8000,  rpd: 1000,  rpm: 30 },
  'openai/gpt-oss-safeguard-20b':                { tpm: 8000,  rpd: 1000,  rpm: 30 },
  'meta-llama/llama-prompt-guard-2-22m':         { tpm: 15000, rpd: 14400, rpm: 30 },
  'meta-llama/llama-prompt-guard-2-86m':         { tpm: 15000, rpd: 14400, rpm: 30 },
  'groq/compound-mini':                          { tpm: 70000, rpd: 250,   rpm: 30 },
  'groq/compound':                               { tpm: 70000, rpd: 250,   rpm: 30 },
};


export function getModelTPM(model) {
  return MODEL_LIMITS[model]?.tpm ?? 6000;
}

export function getPromptBudget(model) {
  return Math.floor(getModelTPM(model) * 0.60);
}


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

// TPM is enforced per API key by Groq, so usage is also tracked per
// (key, model): one exhausted key must not mark a model unusable for every
// other key in the pool.
const keyModelTokenUsage = new LRUCache({ max: 500, ttl: 60 * 1000 });
const keyModelKey = (keyId, model) => `${keyId || 'DEFAULT'}\0${model}`;

export function recordKeyModelTokenUsage(keyId, model, tokens) {
  if (!keyId || !tokens) return;
  const now = Date.now();
  const entry = keyModelTokenUsage.get(keyModelKey(keyId, model)) || { count: 0, windowStart: now };
  if (now - entry.windowStart >= 60000) {
    entry.count = 0;
    entry.windowStart = now;
  }
  entry.count += tokens;
  keyModelTokenUsage.set(keyModelKey(keyId, model), entry);
}

export function getKeyModelTokensUsed(keyId, model) {
  const entry = keyModelTokenUsage.get(keyModelKey(keyId, model));
  if (!entry) return 0;
  if (Date.now() - entry.windowStart >= 60000) return 0;
  return entry.count;
}

export function isKeyModelNearLimit(keyId, model) {
  if (!keyId) return false;
  return getKeyModelTokensUsed(keyId, model) >= Math.floor(getModelTPM(model) * 0.80);
}

// Undo a reservation in both trackers after a failed HTTP call.
export function refundTokenUsage(model, tokens, keyId = null) {
  if (!tokens) return;
  const entry = modelTokenUsage.get(model);
  if (entry && Date.now() - entry.windowStart < 60000) {
    entry.count = Math.max(0, entry.count - tokens);
  }
  if (keyId) {
    const keyEntry = keyModelTokenUsage.get(keyModelKey(keyId, model));
    if (keyEntry && Date.now() - keyEntry.windowStart < 60000) {
      keyEntry.count = Math.max(0, keyEntry.count - tokens);
    }
  }
}

function reconcileKeyModelUsage(keyId, model, estimatedTokens, actualTokens) {
  if (!keyId) return;
  const entry = keyModelTokenUsage.get(keyModelKey(keyId, model));
  if (entry) {
    entry.count = Math.max(0, entry.count - (estimatedTokens || 0)) + (actualTokens || 0);
  }
}

const reservedKeyUsage = new Map();

export function recordReservedKeyUsage(keyId, tokens) {
  const id = keyId || 'DEFAULT';
  const entry = reservedKeyUsage.get(id) || { requests: 0, tokens: 0, lastUsedMs: 0 };
  entry.requests += 1;
  entry.tokens += tokens || 0;
  entry.lastUsedMs = Date.now();
  reservedKeyUsage.set(id, entry);
}

export function getReservedKeyUsage(keyId = null) {
  if (keyId) {
    const entry = reservedKeyUsage.get(keyId);
    return entry ? { ...entry } : null;
  }
  return [...reservedKeyUsage.entries()].map(([id, entry]) => ({ id, ...entry }));
}

export function resetReservedKeyUsage() {
  reservedKeyUsage.clear();
}

const MODEL_PRICES = new Map();
const PRICE_REFRESH_MS = 5 * 60 * 1000;
let pricesLoadedAt = 0;

function toPrice(input, output) {
  const inputPerM = input == null ? NaN : Number(input);
  const outputPerM = output == null ? NaN : Number(output);
  return {
    input: Number.isFinite(inputPerM) ? inputPerM : null,
    output: Number.isFinite(outputPerM) ? outputPerM : null,
  };
}

export function registerModelPrices(entries) {
  for (const entry of entries ?? []) {
    if (!entry?.modelId) continue;
    MODEL_PRICES.set(entry.modelId, toPrice(entry.inputPerM, entry.outputPerM));
  }
  pricesLoadedAt = Date.now();
  return MODEL_PRICES.size;
}

export function getModelPrices() {
  return Object.fromEntries(MODEL_PRICES.entries());
}

async function refreshModelPrices() {
  try {
    const { memoryAll } = await import('../database/turso.js');
    const rows = await memoryAll(
      'SELECT model_id, price_input_per_m, price_output_per_m FROM groq_model_catalog'
    );
    for (const row of rows ?? []) {
      MODEL_PRICES.set(row.model_id, toPrice(row.price_input_per_m, row.price_output_per_m));
    }
  } catch (err) {
    console.warn(`⚠️ [Model Prices] Refresh failed — keeping ${MODEL_PRICES.size} cached entries:`, err.message);
  }
  pricesLoadedAt = Date.now();
}

export async function costOf(model, inputTokens = 0, outputTokens = 0) {
  if (Date.now() - pricesLoadedAt > PRICE_REFRESH_MS) {
    await refreshModelPrices();
  }
  const price = MODEL_PRICES.get(model);
  if (!price || !Number.isFinite(price.input) || !Number.isFinite(price.output)) {
    return null;
  }
  const usd = (inputTokens / 1e6) * price.input + (outputTokens / 1e6) * price.output;
  return Number.isFinite(usd) ? Math.round(usd * 1e6) / 1e6 : null;
}



export const ROUTING_OUTPUT_RESERVE = 500;

function messageTokenCost(message) {
  const content = message?.content;
  if (typeof content === 'string') return estimateTokens(content);
  try { return estimateTokens(JSON.stringify(content || '')); } catch { return 0; }
}

export function estimateMessagesTokens(messages) {
  if (!Array.isArray(messages)) return 0;
  return messages.reduce((sum, msg) => sum + messageTokenCost(msg), 0);
}







export function fitMessagesToTokenBudget(messages, maxInputTokens) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { messages: messages || [], estimatedTokens: 0, trimmedMessages: 0 };
  }

  const working = messages.slice();
  let estimatedTokens = estimateMessagesTokens(working);
  let trimmedMessages = 0;

  while (estimatedTokens > maxInputTokens) {

    let dropIdx = -1;
    for (let i = 0; i < working.length - 1; i++) {
      if (working[i]?.role !== 'system') { dropIdx = i; break; }
    }
    if (dropIdx === -1) break;
    working.splice(dropIdx, 1);
    trimmedMessages++;
    estimatedTokens = estimateMessagesTokens(working);
  }

  return { messages: working, estimatedTokens, trimmedMessages };
}

export function selectAndSortModels(modelChain, estimatedInputTokens, category = 'general', messages = null) {
  const categoryScores = getModelPerformanceScores(category);

  return [...modelChain]
    .map(model => {
      const limits = MODEL_LIMITS[model] || { tpm: 6000, rpd: 1000 };
      const tokensRemaining = getTokensRemaining(model);
      const isNearLimit = isModelNearLimit(model);



      const fit = messages
        ? fitMessagesToTokenBudget(messages, Math.max(1, limits.tpm - ROUTING_OUTPUT_RESERVE))
        : null;
      const effectiveTokens = fit ? fit.estimatedTokens : (estimatedInputTokens || 0);
      const requiredTPM = effectiveTokens + ROUTING_OUTPUT_RESERVE;
      const tpmFits = limits.tpm >= requiredTPM;

      const perfEntry = categoryScores.find(p => p.model_name === model);
      const perfScore = perfEntry ? perfEntry.score : 80.0;

      return {
        model,
        rpd: limits.rpd,
        tpmFits,
        isCompound: model.includes('compound'),
        tokensRemaining,
        isNearLimit,
        perfScore
      };
    })
    .sort((a, b) => {
      if (a.tpmFits !== b.tpmFits) {
        return a.tpmFits ? -1 : 1;
      }


      if (a.isCompound !== b.isCompound) {
        return a.isCompound ? 1 : -1;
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

export function getAPIKeysPool(guildId = null) {
  const defaultKey = process.env.GROQ_API_KEY;
  const contributedKeys = getActiveKeys('groq');

  const seenKeyValues = new Set();
  const pool = [];

  if (guildId) {
    try {
      const config = getGuildConfig(guildId);
      // Keys saved before encryption was added are still plain text.
      const sKey = config?.groq_api_key ? String(decryptApiKey(config.groq_api_key) || '').trim() : '';
      if (sKey.startsWith('gsk_')) {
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
        owner_id: row.owner_id ?? row.owner_username,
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


const keyFailureCounts = new Map();
const keyLastUsedMs    = new Map();
const keyRateLimitedUntil = new Map();



const KEY_STATS_MAX_ENTRIES = 500;
function pruneKeyStats() {
  for (const m of [keyFailureCounts, keyLastUsedMs, keyRateLimitedUntil]) {
    while (m.size > KEY_STATS_MAX_ENTRIES) {
      const oldest = m.keys().next().value;
      m.delete(oldest);
    }
  }
}

export function markKeyFailure(keyId) {
  keyFailureCounts.set(keyId, (keyFailureCounts.get(keyId) || 0) + 1);
  pruneKeyStats();
}

export function markKeySuccess(keyId) {
  keyFailureCounts.delete(keyId);
}

export function markKeyRateLimited(keyId, cooldownMs = 60000) {
  keyRateLimitedUntil.set(keyId, Date.now() + cooldownMs);
  pruneKeyStats();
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
  pruneKeyStats();
  console.log(`🔑 [Key Select] Purpose="${purpose}" → key from ${best.owner} (${best.id}) | score=${scored[0].score.toFixed(2)}`);
  return best;
}




export function parseResetMs(resetStr) {
  if (!resetStr) return 2000;
  let ms = 0;
  // Groq sends Go durations with decimals: "7.66s", "2m59.56s", "120ms".
  const unitMs = { h: 3600000, m: 60000, s: 1000, ms: 1 };
  for (const [, amount, unit] of String(resetStr).matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    ms += Number(amount) * unitMs[unit];
  }
  return ms > 0 ? Math.ceil(ms) : 2000;
}

// How long to rest a key after a 429. `retry-after` (seconds) covers request
// limits, which the token-reset header knows nothing about.
export function rateLimitWaitMs(headers) {
  const retryAfterRaw = headers?.get?.('retry-after') ?? '';
  const retryAfter = Number.parseFloat(retryAfterRaw);
  if (Number.isFinite(retryAfter) && retryAfter > 0 && /^\d+(?:\.\d+)?$/.test(String(retryAfterRaw).trim())) {
    return Math.ceil(retryAfter * 1000);
  }
  // Retry-After may also be an HTTP date instead of a number of seconds.
  const retryDateMs = Date.parse(retryAfterRaw);
  if (Number.isFinite(retryDateMs)) {
    const waitMs = retryDateMs - Date.now();
    if (waitMs > 0) return waitMs;
  }
  const resetTokens = headers?.get?.('x-ratelimit-reset-tokens');
  if (resetTokens) return parseResetMs(resetTokens);
  return parseResetMs(headers?.get?.('x-ratelimit-reset-requests'));
}

// gpt-oss models spend output tokens on hidden reasoning before the answer.
// Short classifier calls must keep that small or they return empty content.
export function lowReasoning(model) {
  return String(model).includes('gpt-oss') ? { reasoning_effort: 'low' } : {};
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




const AI_MAX = Math.max(1, parseInt(process.env.AI_MAX_CONCURRENT || '', 10) ||
  (parseInt(process.env.RENDER_MEMORY_MB || '512', 10) <= 512 ? 3 : 5));
export const requestSemaphore = new Semaphore(AI_MAX);








const TOKEN_WEIGHT_ASCII_WORD   = 0.25;
const TOKEN_WEIGHT_ASCII_SYMBOL = 0.5;
const TOKEN_WEIGHT_NARROW       = 0.5;
const TOKEN_WEIGHT_WIDE         = 1;

function isZeroWidthCodePoint(cp) {

  return cp === 0x200D ||
    (cp >= 0x0300 && cp <= 0x036F) ||
    (cp >= 0xFE00 && cp <= 0xFE0F) ||
    (cp >= 0x1F3FB && cp <= 0x1F3FF);
}

function isWideCodePoint(cp) {
  return (cp >= 0x1100 && cp <= 0x11FF) ||
    (cp >= 0x2E80 && cp <= 0x303F) ||
    (cp >= 0x3040 && cp <= 0x30FF) ||
    (cp >= 0x3400 && cp <= 0x4DBF) ||
    (cp >= 0x4E00 && cp <= 0x9FFF) ||
    (cp >= 0xAC00 && cp <= 0xD7AF) ||
    (cp >= 0xF900 && cp <= 0xFAFF) ||
    (cp >= 0xFF00 && cp <= 0xFFEF) ||
    (cp >= 0x1F000 && cp <= 0x1FAFF) ||
    (cp >= 0x2600 && cp <= 0x27BF) ||
    (cp >= 0x2B00 && cp <= 0x2BFF);
}









export function estimateTokens(text) {
  if (!text) return 0;
  const str = typeof text === 'string' ? text : String(text);
  let weighted = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    if (isZeroWidthCodePoint(cp)) continue;
    if (cp < 0x80) {
      weighted += /[A-Za-z0-9 ]/.test(ch) ? TOKEN_WEIGHT_ASCII_WORD : TOKEN_WEIGHT_ASCII_SYMBOL;
    } else if (isWideCodePoint(cp)) {
      weighted += TOKEN_WEIGHT_WIDE;
    } else {
      weighted += TOKEN_WEIGHT_NARROW;
    }
  }
  return Math.ceil(weighted);
}






export function cleanResponse(text) {
  if (!text) return text;
  let out = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*/gi, '')
    .replace(/^(?:Here(?:'s| is) (?:a )?thinking process:?|Thinking Process:|Thought Process:|Analyze User Input:)[\s\S]*?(?=\n\n(?:[1-9]\.|\#{1,4}\s|[A-Z][a-z]+:)|\n\n[A-Z0-9]|\n\n---|\Z)/i, '')
    .trim();
  out = out
    .replace(/^\(MoonStomper\)\s*/i, '')
    .replace(/^MoonStomper\s*(?:\(Bot\))?\s*:\s*/i, '')
    .trim();
  out = out.replace(/@+<@(\d+)>/g, '<@$1>');
  return out;
}






export const STREAM_CHUNK_TIMEOUT_MS = 15000;






export function readStreamChunkWithTimeout(reader, timeoutMs = STREAM_CHUNK_TIMEOUT_MS) {
  let timerId;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      reject(new Error(`Stream chunk activity timeout after ${timeoutMs / 1000}s`));
    }, timeoutMs);
  });
  return Promise.race([
    reader.read(),
    timeoutPromise
  ]).finally(() => {
    clearTimeout(timerId);
  });
}




export async function executeRequest(messages, model, apiKey, estimatedInputTokens = 0, abortSignal = null, maxTokens = 1200, bodyTimeoutMs = BODY_READ_TIMEOUT_MS, keyId = null) {
  await requestSemaphore.acquire();
  let providerSpentTokens = false;
  try {
    if (estimatedInputTokens > 0) {
      recordTokenUsage(model, estimatedInputTokens);
      recordKeyModelTokenUsage(keyId, model, estimatedInputTokens);
    }

    let requestMessages = messages;
    if (model === 'groq/compound' || model === 'groq/compound-mini') {
      requestMessages = messages.map(msg => {
        if (msg.role === 'system') {
          let content = msg.content;
          const contextMarker = CONTEXT_MARKER;
          if (content.includes(contextMarker)) {
            const parts = content.split(contextMarker);

            let dynamicContext = parts[1];

            dynamicContext = dynamicContext.replace(/Registered players:[\s\S]*$/, '');

            dynamicContext = dynamicContext.replace(/(Conversation summary[\s\S]*?\n)/, (match) => {
              return match.length > 300 ? match.slice(0, 300) + '...\n' : match;
            });

            return {
              role: 'system',
              content: `${COMPACT_CHAT_RULES}\n\n${contextMarker}\n${dynamicContext.trim()}`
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
      max_tokens: maxTokens || 1200
    };

    if (model === 'groq/compound' || model === 'groq/compound-mini') {

      console.log(`[Compound Debug] model=${model} bodyChars=${JSON.stringify(bodyObj).length} messages=${requestMessages.length}`);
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
      const errText = await readTextWithDeadline(response, bodyTimeoutMs);
      const err = new Error(`Groq API returned HTTP ${response.status}: ${errText}`);
      err._resetTokensMs = rateLimitWaitMs(response.headers);
      throw err;
    }
    providerSpentTokens = true;

    const data = await readJsonWithDeadline(response, bodyTimeoutMs);
    const msgObj = data.choices?.[0]?.message || {};
    const content = msgObj.content;


    const reasoning = msgObj.reasoning || msgObj.reasoning_content || data.choices?.[0]?.reasoning || data.choices?.[0]?.reasoning_content || null;

    if (!content || !content.trim()) {
      throw new Error(`Groq API returned empty or missing content.`);
    }

    const actualTokens = data.usage?.total_tokens;
    if (actualTokens && actualTokens > 0) {
      const entry = modelTokenUsage.get(model);
      if (entry) {
        entry.count = Math.max(0, entry.count - estimatedInputTokens) + actualTokens;
      }
      reconcileKeyModelUsage(keyId, model, estimatedInputTokens, actualTokens);
    }

    if (remainingTokens >= 0) {
      const limit = getModelTPM(model);
      const usedByGroq = limit - remainingTokens;
      if (keyId) {
        // Groq reports remaining tokens for this key only; raising the global
        // tracker here would poison the model for every healthy key.
        const entry = keyModelTokenUsage.get(keyModelKey(keyId, model));
        if (entry) {
          entry.count = Math.max(entry.count, usedByGroq);
        }
      } else {
        const entry = modelTokenUsage.get(model);
        if (entry) {
          entry.count = Math.max(entry.count, usedByGroq);
        }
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

    return { content, reasoning, actualTokens: actualTokens || estimatedInputTokens || 100, originalContent: msgObj.content };
  } catch (err) {
    // Refund only rejected/no-response calls: after a 2xx Groq spent the
    // tokens even if the content turned out empty or unreadable.
    if (!providerSpentTokens) refundTokenUsage(model, estimatedInputTokens, keyId);
    throw err;
  } finally {
    requestSemaphore.release();
  }
}


export function classifyGroqError(message) {
  const msg = String(message ?? '');
  const lowerMsg = msg.toLowerCase();
  // The status decides whenever there is one. The body is free text full of
  // token counts ("Requested 4013"), so digits in it mean nothing.
  const status = Number(/\bHTTP (\d{3})\b/.exec(msg)?.[1]) || null;
  const says = (...phrases) => status === null && phrases.some((p) => lowerMsg.includes(p));
  return {
    isRateLimit: status === 429 || says('rate limit'),
    isUnauthorized: status === 401 || says('unauthorized', 'invalid api key'),
    isForbidden: status === 403 || says('forbidden'),
    isBlocked: status === 403 || says('forbidden', 'blocked', 'permission'),
    // The model refuses this request whichever key sends it.
    isModelError: [400, 404, 413, 422].includes(status),
    isServerError: status !== null && status >= 500,
    isTcpError:
      lowerMsg.includes('tcp connect error') ||
      lowerMsg.includes('connection timed out') ||
      lowerMsg.includes('etimedout') ||
      lowerMsg.includes('econnrefused') ||
      lowerMsg.includes('econnreset') ||
      lowerMsg.includes('fetch failed'),
  };
}

let lastSuccessfulModel = null;

export async function callGroqAPIWithChain(messages, modelChain = TEXT_MODEL_CHAIN, estimatedInputTokens = 0, category = 'general', abortSignal = null, guildId = null, maxTokens = 1200, options = {}) {
  const keysPool = getAPIKeysPool(guildId);
  if (keysPool.length === 0) {
    throw new Error('No Groq API Keys are configured (neither env key nor contributed keys).');
  }
  // Keys the caller already used (draft/critic) stay out of this call, unless
  // excluding them would leave no key at all.
  const excludeKeyIds = new Set(options?.excludeKeyIds || []);
  const effectiveExclude = excludeKeyIds.size < keysPool.length ? excludeKeyIds : new Set();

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
    orderedChain = [visionModel, ...selectAndSortModels(rest, estimatedInputTokens, category, messages)];
  } else if (isSearchRequest) {
    const compoundModels = ['groq/compound', 'groq/compound-mini'].filter(m => modelChain.includes(m));
    const rest = modelChain.filter(m => !compoundModels.includes(m));
    orderedChain = [...compoundModels, ...selectAndSortModels(rest, estimatedInputTokens, category, messages)];
  } else {
    orderedChain = selectAndSortModels(modelChain, estimatedInputTokens, category, messages);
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

  // A globally near-limit model still counts as available when at least one
  // key is healthy for that specific model.
  const hasHealthyKeyForModel = (m) => keysPool.some(k => !effectiveExclude.has(k.id) && !isKeyRateLimited(k.id) && !isKeyModelNearLimit(k.id, m));
  const availableModels = orderedChain.filter(m => !isModelNearLimit(m) || hasHealthyKeyForModel(m));
  const nearLimitModels = orderedChain.filter(m => isModelNearLimit(m) && !hasHealthyKeyForModel(m));

  const tryOrder = availableModels.length > 0
    ? availableModels
    : (() => {
        console.warn(`⚠️ [Model Rotation] All models near TPM limit — attempting best-remaining fallback...`);
        return orderedChain;
      })();
  // When every model is near limit, the main loop itself is the last resort,
  // so near-limit pairs must not be skipped there.
  const mainLoopIsLastResort = availableModels.length === 0;
  const attemptedPairs = new Set();

  for (const model of tryOrder) {
    // A model whose TPM cannot hold even system+last message will only 413.
    const modelFit = fitMessagesToTokenBudget(messages, Math.max(1, getModelTPM(model) - ROUTING_OUTPUT_RESERVE));
    if (modelFit.estimatedTokens > getModelTPM(model) - ROUTING_OUTPUT_RESERVE) {
      console.warn(`⏩ [Token Tracker] Skipping "${model}" — prompt needs ~${modelFit.estimatedTokens} tokens but TPM is ${getModelTPM(model)}.`);
      lastErr = new Error(`Prompt too large for model "${model}" (TPM ${getModelTPM(model)}).`);
      continue;
    }

    const triedKeyIds = new Set(effectiveExclude);
    while (triedKeyIds.size < keysPool.length) {
      const keyObj = selectBestKey(keysPool, 'chain', triedKeyIds);
      triedKeyIds.add(keyObj.id);
      const pairKey = `${keyObj.id}\0${model}`;
      if (attemptedPairs.has(pairKey)) continue;
      if (!mainLoopIsLastResort && isKeyModelNearLimit(keyObj.id, model)) {
        console.warn(`⏩ [Token Tracker] Skipping key ${keyObj.id} for "${model}" — near TPM limit for this key.`);
        continue;
      }
      attemptedPairs.add(pairKey);

      try {
        console.log(`📡 [Key Rotation] Trying model "${model}" with key from ${keyObj.owner} (${keyObj.id})...`);
        const fitted = fitMessagesToTokenBudget(messages, Math.max(1, getModelTPM(model) - ROUTING_OUTPUT_RESERVE));
        if (fitted.trimmedMessages > 0) {
          console.log(`✂️ [Budget Fit] Trimmed ${fitted.trimmedMessages} message(s) for "${model}" (${fitted.estimatedTokens}/${getModelTPM(model)} TPM).`);
        }
        const fittedInputTokens = fitted.trimmedMessages > 0 ? fitted.estimatedTokens : estimatedInputTokens;
        const { content, reasoning, actualTokens, originalContent } = await executeRequest(fitted.messages, model, keyObj.key, fittedInputTokens, abortSignal, maxTokens, undefined, keyObj.id);

        if (!keyObj.isDefault) {
          incrementKeyUsage(keyObj.id);
          incrementKeyTokens(keyObj.id, actualTokens);
        } else {
          recordReservedKeyUsage(keyObj.id || 'DEFAULT', actualTokens);
        }
        incrementRequestsServed();
        markKeySuccess(keyObj.id);

        if (model !== orderedChain[0]) {
          console.log(`✅ [Model Rotation] Succeeded with "${model}" using key ${keyObj.id}`);
        }
        lastSuccessfulModel = model;
        return { content, reasoning, actualTokens, model, keyId: keyObj.id, originalContent };
      } catch (err) {
        if (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted')) {
          console.log(`🛑 [Key Rotation] Request aborted for model "${model}".`);
          throw err;
        }
        lastErr = err;
        const { isRateLimit, isBlocked, isUnauthorized, isTcpError, isModelError, isServerError } = classifyGroqError(err.message);

        if (isModelError || (isServerError && tryOrder.length > 1)) {
          console.warn(`⏩ [Model Rotation] "${model}" rejected the request (${err.message.slice(0, 160)}). Trying next model...`);
          break;
        }

        if (!isTcpError && !isServerError) markKeyFailure(keyObj.id);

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

  if (nearLimitModels.length > 0) {
    console.warn(`⚠️ [Model Rotation] Available models exhausted — trying near-limit models as last resort...`);
    for (const model of nearLimitModels) {
      const modelFit = fitMessagesToTokenBudget(messages, Math.max(1, getModelTPM(model) - ROUTING_OUTPUT_RESERVE));
      if (modelFit.estimatedTokens > getModelTPM(model) - ROUTING_OUTPUT_RESERVE) {
        lastErr = new Error(`Prompt too large for model "${model}" (TPM ${getModelTPM(model)}).`);
        continue;
      }
      const triedKeyIds = new Set(effectiveExclude);
      while (triedKeyIds.size < keysPool.length) {
        const keyObj = selectBestKey(keysPool, 'last-resort', triedKeyIds);
        triedKeyIds.add(keyObj.id);
        // Near-limit pairs belong here: this loop is the last resort. Only
        // pairs already tried in this call are skipped, never retried.
        const pairKey = `${keyObj.id}\0${model}`;
        if (attemptedPairs.has(pairKey)) continue;
        attemptedPairs.add(pairKey);
        try {
          console.log(`📡 [Key Rotation] Last Resort: Trying near-limit "${model}" with key ${keyObj.id}...`);
          const fitted = fitMessagesToTokenBudget(messages, Math.max(1, getModelTPM(model) - ROUTING_OUTPUT_RESERVE));
          if (fitted.trimmedMessages > 0) {
            console.log(`✂️ [Budget Fit] Trimmed ${fitted.trimmedMessages} message(s) for "${model}" (${fitted.estimatedTokens}/${getModelTPM(model)} TPM).`);
          }
          const fittedInputTokens = fitted.trimmedMessages > 0 ? fitted.estimatedTokens : estimatedInputTokens;
        const { content, reasoning, actualTokens, originalContent } = await executeRequest(fitted.messages, model, keyObj.key, fittedInputTokens, abortSignal, maxTokens, undefined, keyObj.id);
          if (!keyObj.isDefault) {
            incrementKeyUsage(keyObj.id);
            incrementKeyTokens(keyObj.id, actualTokens);
          } else {
            recordReservedKeyUsage(keyObj.id || 'DEFAULT', actualTokens);
          }
          incrementRequestsServed();
          lastSuccessfulModel = model;
          console.log(`✅ [Model Rotation] Last-resort success with near-limit model "${model}" using key ${keyObj.id}`);
          return { content, reasoning, actualTokens, model, keyId: keyObj.id, originalContent };
        } catch (err) {
          if (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted')) {
            console.log(`🛑 [Key Rotation] Last Resort: Request aborted for model "${model}".`);
            throw err;
          }
          lastErr = err;
          const { isTcpError, isUnauthorized, isRateLimit, isBlocked, isModelError, isServerError } = classifyGroqError(err.message);
          if (isModelError) break;
          if (!isTcpError && !isServerError) markKeyFailure(keyObj.id);
          if (isRateLimit) markKeyRateLimited(keyObj.id, Math.min((err._resetTokensMs || 2000) + 5000, 65000));
          else if (isBlocked) markKeyRateLimited(keyObj.id, 120000);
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




export async function executeStreamRequest(messages, model, apiKey, onChunk, estimatedInputTokens = 0, abortSignal = null, keyId = null) {
  await requestSemaphore.acquire();
  let providerSpentTokens = false;
  try {
    if (estimatedInputTokens > 0) {
      recordTokenUsage(model, estimatedInputTokens);
      recordKeyModelTokenUsage(keyId, model, estimatedInputTokens);
    }

    let requestMessages = messages;
    if (model === 'groq/compound' || model === 'groq/compound-mini') {
      requestMessages = messages.map(msg => {
        if (msg.role === 'system' && msg.content.includes(CONTEXT_MARKER)) {
          const parts = msg.content.split(CONTEXT_MARKER);
          return { role: 'system', content: `${COMPACT_CHAT_RULES}\n\n${CONTEXT_MARKER}\n${parts[1].trim()}` };
        }
        return msg;
      });
    }

    const bodyObj = {
      model: model,
      messages: requestMessages,
      temperature: 0.7,
      max_tokens: 1000,
      stream: true,
      stream_options: { include_usage: true }
    };
    let usageTotalTokens = 0;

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
      const errText = await readTextWithDeadline(response, BODY_READ_TIMEOUT_MS);
      const err = new Error(`Groq API returned HTTP ${response.status}: ${errText}`);
      err._resetTokensMs = rateLimitWaitMs(response.headers);
      throw err;
    }
    providerSpentTokens = true;

    let fullText = '';

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      try {
        while (true) {
          const { done, value } = await readStreamChunkWithTimeout(reader);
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
                if (parsed.usage?.total_tokens) usageTotalTokens = parsed.usage.total_tokens;
                const delta = parsed.choices?.[0]?.delta?.content;
                if (delta) {
                  fullText += delta;
                  if (typeof onChunk === 'function') {
                    onChunk(delta);
                  }
                }
              } catch {}
            }
          }
        }

        if (buffer.trim().startsWith('data: ') && buffer.trim() !== 'data: [DONE]') {
          try {
            const parsed = JSON.parse(buffer.trim().slice(6));
            if (parsed.usage?.total_tokens) usageTotalTokens = parsed.usage.total_tokens;
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              fullText += delta;
              if (typeof onChunk === 'function') {
                onChunk(delta);
              }
            }
          } catch {}
        }
      } finally {
        try { await reader.cancel(); } catch {}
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
              if (parsed.usage?.total_tokens) usageTotalTokens = parsed.usage.total_tokens;
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                fullText += delta;
                if (typeof onChunk === 'function') {
                  onChunk(delta);
                }
              }
            } catch {}
          }
        }
      }
    } else {
      const text = await readTextWithDeadline(response, BODY_READ_TIMEOUT_MS);
      const lines = text.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':') || trimmed === 'data: [DONE]') continue;
        if (trimmed.startsWith('data: ')) {
          try {
            const parsed = JSON.parse(trimmed.slice(6));
            if (parsed.usage?.total_tokens) usageTotalTokens = parsed.usage.total_tokens;
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              fullText += delta;
              if (typeof onChunk === 'function') {
                onChunk(delta);
              }
            }
          } catch {}
        }
      }
    }

    if (!fullText || !fullText.trim()) {
      throw new Error(`Groq API returned empty stream content.`);
    }

    try {
      incrementDailyModelUsage(model);
    } catch {}

    const actualTokens = usageTotalTokens > 0
      ? usageTotalTokens
      : (estimatedInputTokens || 0) + estimateTokens(fullText);
    if (usageTotalTokens > 0) {
      const entry = modelTokenUsage.get(model);
      if (entry) {
        entry.count = Math.max(0, entry.count - estimatedInputTokens) + actualTokens;
      }
      reconcileKeyModelUsage(keyId, model, estimatedInputTokens, actualTokens);
    }
    if (remainingTokens >= 0) {
      const usedByGroq = getModelTPM(model) - remainingTokens;
      if (keyId) {
        const entry = keyModelTokenUsage.get(keyModelKey(keyId, model));
        if (entry) entry.count = Math.max(entry.count, usedByGroq);
      } else {
        const entry = modelTokenUsage.get(model);
        if (entry) entry.count = Math.max(entry.count, usedByGroq);
      }
    }

    return { content: fullText, actualTokens };
  } catch (err) {
    // A stream that broke midway still spent tokens; only refund when the
    // request was rejected or never got a response.
    if (!providerSpentTokens) refundTokenUsage(model, estimatedInputTokens, keyId);
    throw err;
  } finally {
    requestSemaphore.release();
  }
}

export async function callGroqAPIWithChainStreaming(messages, onChunk, modelChain = TEXT_MODEL_CHAIN, estimatedInputTokens = 0, category = 'general', abortSignal = null, guildId = null, streamOptions = {}) {
  const keysPool = getAPIKeysPool(guildId);
  if (keysPool.length === 0) {
    throw new Error('No Groq API Keys are configured (neither env key nor contributed keys).');
  }

  const onRetryReset = typeof streamOptions?.onRetryReset === 'function' ? streamOptions.onRetryReset : null;
  const excludeKeyIds = new Set(streamOptions?.excludeKeyIds || []);
  const effectiveExclude = excludeKeyIds.size < keysPool.length ? excludeKeyIds : new Set();

  // Same ordering rules as the non-streaming chain: vision models first for
  // image requests, self-searching compound models first for SEARCH.
  const isVisionRequest = messages.some(msg =>
    Array.isArray(msg.content) &&
    msg.content.some(item => item.type === 'image_url')
  );
  const isSearchRequest = messages.some(msg =>
    msg.role === 'system' &&
    (msg.content.includes('Routing: SEARCH') || msg.content.includes('[SEARCH Mode]'))
  );
  let orderedChain;
  if (isVisionRequest) {
    const [visionModel, ...rest] = modelChain;
    orderedChain = [visionModel, ...selectAndSortModels(rest, estimatedInputTokens, category, messages)];
  } else if (isSearchRequest) {
    const compoundModels = ['groq/compound', 'groq/compound-mini'].filter(m => modelChain.includes(m));
    const rest = modelChain.filter(m => !compoundModels.includes(m));
    orderedChain = [...compoundModels, ...selectAndSortModels(rest, estimatedInputTokens, category, messages)];
  } else {
    orderedChain = selectAndSortModels(modelChain, estimatedInputTokens, category, messages);
  }
  let lastErr = null;

  // Near-limit models go last instead of being dropped, so a busy minute
  // degrades to a slower answer rather than to no answer.
  const tryOrder = [
    ...orderedChain.filter(m => !isModelNearLimit(m)),
    ...orderedChain.filter(m => isModelNearLimit(m)),
  ];
  const attemptedPairs = new Set();

  for (const model of tryOrder) {
    const modelFit = fitMessagesToTokenBudget(messages, Math.max(1, getModelTPM(model) - ROUTING_OUTPUT_RESERVE));
    if (modelFit.estimatedTokens > getModelTPM(model) - ROUTING_OUTPUT_RESERVE) {
      lastErr = new Error(`Prompt too large for model "${model}" (TPM ${getModelTPM(model)}).`);
      continue;
    }
    const attemptedKeyIdsForModel = new Set();
    let modelRejected = false;
    // Healthy (key, model) pairs first; near-limit pairs only on the second
    // pass, so they are a last resort instead of being dropped.
    for (const allowNearPairs of [false, true]) {
    const triedKeyIds = new Set([...effectiveExclude, ...attemptedKeyIdsForModel]);
    while (triedKeyIds.size < keysPool.length) {
      const keyObj = selectBestKey(keysPool, 'chain', triedKeyIds);
      triedKeyIds.add(keyObj.id);
      const pairKey = `${keyObj.id}\0${model}`;
      if (attemptedPairs.has(pairKey)) continue;
      if (!allowNearPairs && isKeyModelNearLimit(keyObj.id, model)) continue;
      attemptedPairs.add(pairKey);
      attemptedKeyIdsForModel.add(keyObj.id);






      const pendingDeltas = [];
      const bufferOnChunk = (delta) => {
        if (delta) pendingDeltas.push(delta);
      };

      try {
        console.log(`📡 [Key Rotation Stream] Trying model "${model}" with key from ${keyObj.owner} (${keyObj.id})...`);
        const fitted = fitMessagesToTokenBudget(messages, Math.max(1, getModelTPM(model) - ROUTING_OUTPUT_RESERVE));
        if (fitted.trimmedMessages > 0) {
          console.log(`✂️ [Budget Fit] Trimmed ${fitted.trimmedMessages} message(s) for "${model}" (${fitted.estimatedTokens}/${getModelTPM(model)} TPM).`);
        }
        const fittedInputTokens = fitted.trimmedMessages > 0 ? fitted.estimatedTokens : estimatedInputTokens;
        const { content, actualTokens } = await executeStreamRequest(fitted.messages, model, keyObj.key, bufferOnChunk, fittedInputTokens, abortSignal, keyObj.id);

        if (!keyObj.isDefault) {
          incrementKeyUsage(keyObj.id);
          incrementKeyTokens(keyObj.id, actualTokens);
        } else {
          recordReservedKeyUsage(keyObj.id || 'DEFAULT', actualTokens);
        }
        incrementRequestsServed();
        markKeySuccess(keyObj.id);
        lastSuccessfulModel = model;


        if (typeof onChunk === 'function') {
          for (const delta of pendingDeltas) onChunk(delta);
        }
        return { content, actualTokens, model, keyId: keyObj.id };
      } catch (err) {
        if (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted')) {
          throw err;
        }
        lastErr = err;


        if (pendingDeltas.length > 0 && onRetryReset) {
          try { onRetryReset({ model, error: err }); } catch {}
        }
        const { isRateLimit, isBlocked, isUnauthorized, isTcpError, isModelError, isServerError } = classifyGroqError(err.message);

        if (isModelError || (isServerError && tryOrder.length > 1)) { modelRejected = true; break; }
        if (!isTcpError && !isServerError) markKeyFailure(keyObj.id);
        if (isUnauthorized && !keyObj.isDefault) disableKeyAutomatically(keyObj.id);
        if (isRateLimit) {
          markKeyRateLimited(keyObj.id, Math.min((err._resetTokensMs || 2000) + 5000, 65000));
        } else if (isBlocked) {
          markKeyRateLimited(keyObj.id, 120000);
        }
      }
    }
    if (modelRejected) break;
    }
  }

  throw lastErr || new Error('All model and key attempts failed for streaming request.');
}




export async function callGroqAPIWithFallback(messages, primaryModel, fallbackModel = FALLBACK_MODEL, estimatedInputTokens = 0) {
  const chain = [...new Set([primaryModel, fallbackModel, ...TEXT_MODEL_CHAIN])];
  const res = await callGroqAPIWithChain(messages, chain, estimatedInputTokens, 'general');
  return res.content;
}
