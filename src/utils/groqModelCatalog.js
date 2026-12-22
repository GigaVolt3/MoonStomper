import {
  TEXT_MODEL_CHAIN,
  MODEL_LIMITS,
  GROQ_BASE_URL,
  getAPIKeysPool,
  selectBestKey,
  fetchWithTimeout,
  readJsonWithDeadline,
  readTextWithDeadline,
  requestSemaphore,
} from './modelRouter.js';
import { memoryAll, memoryRun } from '../database/turso.js';
import { incrementDailyModelUsage } from '../database/memoryDb.js';
import { GROQ_CATALOG_SCHEMA_SQL } from '../database/schema/features.js';
import { splitSqlStatements } from '../database/schema/runner.js';

const BASE_TEXT_MODEL_CHAIN = [...TEXT_MODEL_CHAIN];
const SCHEDULER_TICK_MS = 60 * 60 * 1000;
const MIN_CONTEXT_WINDOW = 2048;
const EVALUATOR_LIMIT = 3;
const DOCS_MAX_CHARS = 12000;

const EXCLUDED_MODEL_PATTERNS = [
  'whisper',
  'transcrib',
  'speech',
  'tts',
  'orpheus',
  'playai',
  'embed',
  'rerank',
  'prompt-guard',
  'safeguard',
  'moderation',
];

let refreshInFlight = null;
let schedulerStarted = false;
let schedulerTimer = null;

export function isCatalogDiscoveryDisabled() {
  return process.env.GROQ_MODEL_DISCOVERY_DISABLED === 'true';
}

export async function ensureCatalogSchema() {
  for (const statement of splitSqlStatements(GROQ_CATALOG_SCHEMA_SQL)) {
    await memoryRun(statement);
  }
}

export function getDiscoveryIntervalMs() {
  const hours = Number.parseFloat(process.env.GROQ_MODEL_DISCOVERY_INTERVAL_HOURS ?? '24');
  return Math.max(1, Number.isFinite(hours) ? hours : 24) * 60 * 60 * 1000;
}

export function isCatalogRefreshDue(lastCheckedAt, now = Date.now(), intervalMs = getDiscoveryIntervalMs()) {
  const last = Number(lastCheckedAt) || 0;
  return last <= 0 || now - last >= intervalMs;
}

export function isChatCapableModel(modelId) {
  const id = String(modelId || '').toLowerCase();
  if (!id) return false;
  return !EXCLUDED_MODEL_PATTERNS.some((pattern) => id.includes(pattern));
}

export function parseCompactNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value ?? '').replace(/,/g, '').trim();
  const match = text.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const number = Number.parseFloat(match[0]);
  if (!Number.isFinite(number)) return null;
  const suffix = text.slice(match.index + match[0].length).trim().toUpperCase().charAt(0);
  const multiplier = suffix === 'K' ? 1e3 : suffix === 'M' ? 1e6 : suffix === 'B' ? 1e9 : 1;
  return Math.round(number * multiplier);
}

function decodeHtmlEntities(value) {
  return String(value ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
    const key = entity.toLowerCase();
    if (key === 'amp') return '&';
    if (key === 'lt') return '<';
    if (key === 'gt') return '>';
    if (key === 'quot') return '"';
    if (key === 'apos') return "'";
    if (key === 'nbsp') return ' ';
    if (key.startsWith('#x')) {
      const code = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (key.startsWith('#')) {
      const code = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return match;
  });
}

export function stripHtml(value) {
  return decodeHtmlEntities(
    String(value ?? '')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRateLimits(text) {
  const tpmMatch = String(text).match(/([\d.,]+)\s*([KMB]?)\s*TPM/i);
  const rpmMatch = String(text).match(/([\d.,]+)\s*([KMB]?)\s*RPM/i);
  return {
    tpm: tpmMatch ? parseCompactNumber(`${tpmMatch[1]}${tpmMatch[2]}`) : null,
    rpm: rpmMatch ? parseCompactNumber(`${rpmMatch[1]}${rpmMatch[2]}`) : null,
  };
}

function parsePrice(text) {
  const match = String(text).match(/\$([\d.,]+)\s*input\s*\$([\d.,]+)\s*output/i);
  if (!match) return { input: null, output: null };
  return {
    input: Number.parseFloat(match[1].replace(/,/g, '')),
    output: Number.parseFloat(match[2].replace(/,/g, '')),
  };
}

function parseInteger(value) {
  const number = parseCompactNumber(String(value ?? '').replace(/,/g, ''));
  return number == null ? null : Math.round(number);
}

export function parseGroqDocsHtml(html) {
  let current = String(html ?? '');
  const deprecatedIndex = current.search(/id=["']deprecated-models["']/i);
  const deprecatedHeadingIndex = current.search(/>\s*Deprecated Models\s*</i);
  const cutoff = [deprecatedIndex, deprecatedHeadingIndex].filter((index) => index >= 0);
  if (cutoff.length > 0) current = current.slice(0, Math.min(...cutoff));

  const models = [];
  const rowPattern = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowPattern.exec(current)) !== null) {
    const rowHtml = rowMatch[1];
    // Match any div id in the row, not one exact CSS class: a docs restyle
    // must not silently turn this parser into an empty result.
    const idMatch = rowHtml.match(/<div[^>]*\bid="([^"]+)"/i);
    if (!idMatch) continue;

    const cells = [...rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => stripHtml(match[1]));
    if (cells.length < 6) continue;

    const modelId = decodeHtmlEntities(idMatch[1]).trim();
    if (!modelId || /\s/.test(modelId)) continue;

    const nameMatch = rowHtml.match(/<a\b[^>]*>([\s\S]*?)<\/a>/i);
    const displayName = nameMatch ? stripHtml(nameMatch[1]) || modelId : modelId;
    const limits = parseRateLimits(cells[3]);
    const price = parsePrice(cells[2]);
    const contextWindow = parseInteger(cells[4]);
    const chatCapable = isChatCapableModel(modelId) && (contextWindow == null || contextWindow >= MIN_CONTEXT_WINDOW);

    models.push({
      modelId,
      displayName,
      source: 'docs',
      active: true,
      chatCapable,
      contextWindow,
      maxCompletionTokens: parseInteger(cells[5]),
      tpm: limits.tpm,
      rpm: limits.rpm,
      speedTps: parseCompactNumber(cells[1]),
      priceInputPerM: Number.isFinite(price.input) ? price.input : null,
      priceOutputPerM: Number.isFinite(price.output) ? price.output : null,
      maxFileSize: cells[6] || null,
      ownedBy: null,
    });
  }

  const seen = new Set();
  return models.filter((model) => {
    if (seen.has(model.modelId)) return false;
    seen.add(model.modelId);
    return true;
  });
}

function normalizeApiModels(payload) {
  const rows = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
  return rows
    .map((row) => ({
      modelId: String(row?.id || '').trim(),
      active: row?.active !== false,
      contextWindow: Number.isFinite(row?.context_window) ? row.context_window : null,
      ownedBy: row?.owned_by || null,
    }))
    .filter((row) => row.modelId);
}

export function mergeModelData(docsModels, apiModels) {
  const docs = Array.isArray(docsModels) ? docsModels : [];
  const api = normalizeApiModels(apiModels);
  const apiById = new Map(api.map((row) => [row.modelId, row]));
  const docsIds = new Set(docs.map((row) => row.modelId));
  const merged = [];

  for (const row of docs) {
    const live = apiById.get(row.modelId);
    merged.push({
      ...row,
      active: api.length === 0 ? true : Boolean(live && live.active),
      contextWindow: row.contextWindow ?? live?.contextWindow ?? null,
      ownedBy: row.ownedBy || live?.ownedBy || null,
    });
  }

  for (const row of api) {
    if (docsIds.has(row.modelId)) continue;
    merged.push({
      modelId: row.modelId,
      displayName: row.modelId,
      source: 'api',
      active: row.active,
      chatCapable: isChatCapableModel(row.modelId),
      contextWindow: row.contextWindow,
      maxCompletionTokens: null,
      tpm: null,
      rpm: null,
      speedTps: null,
      priceInputPerM: null,
      priceOutputPerM: null,
      maxFileSize: null,
      ownedBy: row.ownedBy,
    });
  }

  return merged.sort((a, b) => {
    if (a.chatCapable !== b.chatCapable) return a.chatCapable ? -1 : 1;
    return a.modelId.localeCompare(b.modelId);
  });
}

export function shouldEvaluateCatalogModel(row, prior, { isBootstrap = false, baseChain = BASE_TEXT_MODEL_CHAIN } = {}) {
  if (!row?.chatCapable || !row?.active) return false;
  if (!prior || !prior.active) return true;
  return isBootstrap && !baseChain.includes(row.modelId);
}

export function heuristicModelPriority(model) {
  const id = String(model?.modelId || '').toLowerCase();
  const context = Number(model?.contextWindow) || 0;
  const speed = Number(model?.speedTps) || 0;
  let score = 50;

  if (context >= 200000) score += 20;
  else if (context >= 128000) score += 18;
  else if (context >= 64000) score += 14;
  else if (context >= 32000) score += 10;
  else if (context >= 8192) score += 5;

  if (speed >= 500) score += 10;
  else if (speed >= 250) score += 7;
  else if (speed >= 100) score += 4;
  else if (speed > 0) score += 2;

  if (id.includes('120b')) score += 8;
  else if (id.includes('70b')) score += 6;
  else if (id.includes('32b') || id.includes('27b')) score += 5;
  else if (id.includes('20b')) score += 3;
  else if (id.includes('8b') || id.includes('7b')) score += 1;

  if (id.includes('compound')) score += 12;
  if (id.includes('reason')) score += 3;
  if (id.includes('qwen')) score += 4;
  if (id.includes('gpt-oss')) score += 4;
  if (id.includes('allam')) score -= 8;

  return Math.max(0, Math.min(100, Math.round(score * 10) / 10));
}

export function buildDiscoveredChain(rows, baseChain = BASE_TEXT_MODEL_CHAIN) {
  const base = new Set(baseChain);
  const seen = new Set();
  return [...(Array.isArray(rows) ? rows : [])]
    .filter((row) => row.chatCapable && row.active)
    .sort((a, b) => {
      const priority = (Number(b.priority) || 0) - (Number(a.priority) || 0);
      if (priority !== 0) return priority;
      return (Number(b.contextWindow) || 0) - (Number(a.contextWindow) || 0);
    })
    .map((row) => row.modelId)
    .filter((id) => {
      if (!id || base.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}

export function applyCatalogToRuntime(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return;

  for (const row of rows) {
    if (!row?.modelId || (!row.tpm && !row.rpm)) continue;
    const existing = MODEL_LIMITS[row.modelId] || {};
    MODEL_LIMITS[row.modelId] = {
      tpm: Number(row.tpm) || existing.tpm || 6000,
      rpm: Number(row.rpm) || existing.rpm || 30,
      rpd: Number(existing.rpd) || Number(row.rpd) || 1000,
    };
  }

  const additions = buildDiscoveredChain(rows);
  const next = [...BASE_TEXT_MODEL_CHAIN, ...additions];
  TEXT_MODEL_CHAIN.splice(0, TEXT_MODEL_CHAIN.length, ...next);
}

export function parseEvaluationResponse(content, candidateIds) {
  const allowed = new Set(candidateIds);
  const text = String(content ?? '').replace(/```(?:json)?/gi, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return [];

  let parsed;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }

  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.models) ? parsed.models : [];
  const result = [];
  for (const row of rows) {
    const modelId = String(row?.id || row?.model_id || row?.modelId || '').trim();
    if (!allowed.has(modelId)) continue;
    const priority = Number(row?.priority);
    result.push({
      modelId,
      chatCapable: row?.chat_capable !== false && row?.chatCapable !== false,
      priority: Number.isFinite(priority) ? Math.max(0, Math.min(100, priority)) : null,
      tier: typeof row?.tier === 'string' ? row.tier.slice(0, 32) : null,
      reason: typeof row?.reason === 'string' ? row.reason.slice(0, 500) : null,
    });
  }
  return result;
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

export function aggregateEvaluations(candidates, evaluations) {
  return (Array.isArray(candidates) ? candidates : []).map((candidate) => {
    const votes = [];
    for (const evaluation of Array.isArray(evaluations) ? evaluations : []) {
      for (const ranking of evaluation?.rankings || []) {
        if (ranking.modelId === candidate.modelId) votes.push(ranking);
      }
    }

    const priorities = votes.map((vote) => vote.priority).filter((value) => Number.isFinite(value));
    const positiveVotes = votes.filter((vote) => vote.chatCapable !== false).length;
    const chatCapable = votes.length === 0 ? true : positiveVotes >= Math.ceil(votes.length / 2);
    const tierCounts = new Map();
    for (const vote of votes) {
      if (vote.tier) tierCounts.set(vote.tier, (tierCounts.get(vote.tier) || 0) + 1);
    }
    const tier = [...tierCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;

    return {
      modelId: candidate.modelId,
      chatCapable,
      priority: median(priorities) ?? heuristicModelPriority(candidate),
      tier,
      reason: votes.find((vote) => vote.reason)?.reason || null,
      votes: votes.length,
    };
  });
}

export function buildCatalogPrompt(models, candidates, existingChain) {
  const rows = (Array.isArray(models) ? models : [])
    .filter((model) => model.chatCapable)
    .slice(0, 40)
    .map((model) => [
      model.modelId,
      model.contextWindow ?? '?',
      model.maxCompletionTokens ?? '?',
      model.tpm ?? '?',
      model.rpm ?? '?',
      model.speedTps ?? '?',
      model.priceInputPerM ?? '?',
      model.priceOutputPerM ?? '?',
    ].join('\t'));

  const candidateIds = new Set((candidates || []).map((model) => model.modelId));
  const candidateLines = (Array.isArray(models) ? models : [])
    .filter((model) => candidateIds.has(model.modelId))
    .map((model) => `- ${model.modelId} | ${model.displayName} | context ${model.contextWindow ?? 'unknown'} | speed ${model.speedTps ?? 'unknown'} t/s | TPM ${model.tpm ?? 'unknown'} | RPM ${model.rpm ?? 'unknown'}`);

  return [
    'Official Groq model data (console.groq.com/docs/models):',
    'model_id\tcontext\tmax_out\ttpm\trpm\tspeed_tps\tprice_in_per_m\tprice_out_per_m',
    ...rows,
    '',
    `Existing fallback chain: ${(existingChain || []).join(', ')}`,
    '',
    'Newly available candidates:',
    ...candidateLines,
    '',
    'Rank each candidate for a Discord text-chat fallback chain. Prefer reliable chat-completions models with useful context, good speed, and usable free/developer rate limits. Reject speech, transcription, embedding, moderation, prompt-guard, and safeguard models.',
    'Return only JSON: {"models":[{"id":"exact_model_id","chat_capable":true,"priority":0-100,"tier":"primary|balanced|fast|specialist","reason":"short reason"}]}',
  ].join('\n').slice(0, DOCS_MAX_CHARS);
}

export function chooseEvaluatorModels(models, excludeIds = [], limit = EVALUATOR_LIMIT) {
  const excluded = new Set(excludeIds);
  const available = (Array.isArray(models) ? models : [])
    .filter((model) => model.chatCapable && model.active && !excluded.has(model.modelId))
    .sort((a, b) => heuristicModelPriority(b) - heuristicModelPriority(a));

  const preferred = available.filter((model) => BASE_TEXT_MODEL_CHAIN.includes(model.modelId));
  const rest = available.filter((model) => !BASE_TEXT_MODEL_CHAIN.includes(model.modelId));
  return [...preferred, ...rest].slice(0, limit);
}

export function catalogRecord(row, now, existing) {
  const prior = existing || {};
  return {
    modelId: row.modelId,
    displayName: row.displayName || prior.displayName || row.modelId,
    ownedBy: row.ownedBy || prior.ownedBy || null,
    source: row.source || prior.source || 'docs',
    active: row.active === false ? 0 : 1,
    chatCapable: prior.chatCapable == null ? (row.chatCapable === false ? 0 : 1) : (prior.chatCapable ? 1 : 0),
    contextWindow: row.contextWindow ?? prior.contextWindow ?? null,
    maxCompletionTokens: row.maxCompletionTokens ?? prior.maxCompletionTokens ?? null,
    tpm: row.tpm ?? prior.tpm ?? null,
    rpm: row.rpm ?? prior.rpm ?? null,
    rpd: prior.rpd ?? null,
    speedTps: row.speedTps ?? prior.speedTps ?? null,
    priceInputPerM: row.priceInputPerM ?? prior.priceInputPerM ?? null,
    priceOutputPerM: row.priceOutputPerM ?? prior.priceOutputPerM ?? null,
    maxFileSize: row.maxFileSize ?? prior.maxFileSize ?? null,
    priority: prior.priority ?? heuristicModelPriority(row),
    tier: prior.tier ?? null,
    reason: prior.reason ?? null,
    evaluationJson: prior.evaluationJson ?? null,
    firstSeenAt: prior.firstSeenAt ?? now,
    updatedAt: now,
    evaluatedAt: prior.evaluatedAt ?? null,
  };
}

async function readMeta() {
  const rows = await memoryAll('SELECT meta_key, meta_value FROM groq_model_catalog_meta');
  return Object.fromEntries(rows.map((row) => [row.meta_key, row.meta_value]));
}

async function setMeta(key, value, now = Date.now()) {
  await memoryRun(
    `INSERT INTO groq_model_catalog_meta (meta_key, meta_value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(meta_key) DO UPDATE SET meta_value = excluded.meta_value, updated_at = excluded.updated_at`,
    [key, String(value), now]
  );
}

async function upsertModel(record) {
  await memoryRun(
    `INSERT INTO groq_model_catalog (
       model_id, display_name, owned_by, source, active, chat_capable,
       context_window, max_completion_tokens, tpm, rpm, rpd, speed_tps,
       price_input_per_m, price_output_per_m, max_file_size, priority, tier,
       reason, evaluation_json, first_seen_at, updated_at, evaluated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(model_id) DO UPDATE SET
       display_name = excluded.display_name,
       owned_by = excluded.owned_by,
       source = excluded.source,
       active = excluded.active,
       chat_capable = excluded.chat_capable,
       context_window = excluded.context_window,
       max_completion_tokens = excluded.max_completion_tokens,
       tpm = excluded.tpm,
       rpm = excluded.rpm,
       rpd = excluded.rpd,
       speed_tps = excluded.speed_tps,
       price_input_per_m = excluded.price_input_per_m,
       price_output_per_m = excluded.price_output_per_m,
       max_file_size = excluded.max_file_size,
       priority = excluded.priority,
       tier = excluded.tier,
       reason = excluded.reason,
       evaluation_json = excluded.evaluation_json,
       updated_at = excluded.updated_at,
       evaluated_at = excluded.evaluated_at`,
    [
      record.modelId, record.displayName, record.ownedBy, record.source,
      record.active, record.chatCapable, record.contextWindow, record.maxCompletionTokens,
      record.tpm, record.rpm, record.rpd, record.speedTps,
      record.priceInputPerM, record.priceOutputPerM, record.maxFileSize, record.priority,
      record.tier, record.reason, record.evaluationJson, record.firstSeenAt,
      record.updatedAt, record.evaluatedAt,
    ]
  );
}

async function loadCatalogRows() {
  const rows = await memoryAll('SELECT * FROM groq_model_catalog');
  return rows.map((row) => ({
    modelId: row.model_id,
    displayName: row.display_name,
    ownedBy: row.owned_by,
    source: row.source,
    active: Boolean(row.active),
    chatCapable: Boolean(row.chat_capable),
    contextWindow: row.context_window,
    maxCompletionTokens: row.max_completion_tokens,
    tpm: row.tpm,
    rpm: row.rpm,
    rpd: row.rpd,
    speedTps: row.speed_tps,
    priceInputPerM: row.price_input_per_m,
    priceOutputPerM: row.price_output_per_m,
    maxFileSize: row.max_file_size,
    priority: row.priority,
    tier: row.tier,
    reason: row.reason,
    evaluationJson: row.evaluation_json,
    firstSeenAt: row.first_seen_at,
    updatedAt: row.updated_at,
    evaluatedAt: row.evaluated_at,
    _raw: row,
  }));
}

async function fetchGroqDocs() {
  const url = process.env.GROQ_MODELS_PAGE_URL || 'https://console.groq.com/docs/models';
  const response = await fetchWithTimeout(url, {
    headers: { Accept: 'text/html,application/xhtml+xml' },
    cache: 'no-store',
  }, 25000);
  if (!response.ok) throw new Error(`Groq models docs returned HTTP ${response.status}`);
  const models = parseGroqDocsHtml(await readTextWithDeadline(response));
  if (models.length === 0) {
    console.warn('[GroqCatalog] Models docs page parsed to 0 models — page markup may have changed.');
  }
  return models;
}

async function fetchGroqModelList(apiKey) {
  const response = await fetchWithTimeout(`${GROQ_BASE_URL}/models`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    cache: 'no-store',
  }, 20000);
  if (!response.ok) throw new Error(`Groq models API returned HTTP ${response.status}`);
  return normalizeApiModels(await readJsonWithDeadline(response));
}

function getCatalogKey() {
  try {
    const pool = getAPIKeysPool();
    if (!pool.length) return null;
    return selectBestKey(pool, 'catalog').key;
  } catch {
    return null;
  }
}

async function callCatalogModel(modelId, messages, apiKey, maxTokens) {
  await requestSemaphore.acquire();
  try {
  const response = await fetchWithTimeout(`${GROQ_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      model: modelId,
      messages,
      temperature: 0.1,
      max_tokens: maxTokens,
      response_format: { type: 'json_object' },
    }),
  }, 30000);
  if (!response.ok) {
    try { await response.body?.cancel?.(); } catch {}
    throw new Error(`HTTP ${response.status}`);
  }
  const payload = await readJsonWithDeadline(response);
  try { incrementDailyModelUsage(modelId); } catch (usageErr) { console.error(`⚠️ [Daily Model Usage Error] Failed to log usage for ${modelId}:`, usageErr.message); }
  return payload?.choices?.[0]?.message?.content || '';
  } finally {
    requestSemaphore.release();
  }
}

async function evaluateWithModels(candidates, evaluatorModels, allModels, apiKey) {
  if (candidates.length === 0 || evaluatorModels.length === 0) return [];
  const prompt = buildCatalogPrompt(allModels, candidates, TEXT_MODEL_CHAIN);
  const messages = [
    { role: 'system', content: 'You are a model-routing analyst. Return only valid JSON.' },
    { role: 'user', content: prompt },
  ];
  const candidateIds = candidates.map((model) => model.modelId);

  const results = await Promise.allSettled(
    evaluatorModels.map(async (model) => {
      const content = await callCatalogModel(model.modelId, messages, apiKey, 1200);
      return { modelId: model.modelId, rankings: parseEvaluationResponse(content, candidateIds) };
    })
  );

  return results.map((result, index) => {
    const modelId = evaluatorModels[index].modelId;
    if (result.status === 'fulfilled') return result.value;
    return { modelId, rankings: [], error: result.reason?.message || 'evaluation failed' };
  });
}

async function smokeTestModel(modelId, apiKey) {
  await requestSemaphore.acquire();
  let response = null;
  try {
    response = await fetchWithTimeout(`${GROQ_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        temperature: 0,
        max_tokens: 32,
      }),
    }, 25000);
    if (!response.ok) return false;
    try { incrementDailyModelUsage(modelId); } catch (usageErr) { console.error(`⚠️ [Daily Model Usage Error] Failed to log usage for ${modelId}:`, usageErr.message); }
    return true;
  } catch {
    return false;
  } finally {
    // Cancel the body so the connection is not left hanging open.
    try { await response?.body?.cancel?.(); } catch {}
    requestSemaphore.release();
  }
}

async function refreshCatalog({ force = false } = {}) {
  if (isCatalogDiscoveryDisabled()) return { skipped: 'disabled' };

  await ensureCatalogSchema();
  const apiKey = getCatalogKey();
  if (!apiKey) return { skipped: 'no_api_key' };

  const now = Date.now();
  const meta = await readMeta();
  if (!force && !isCatalogRefreshDue(meta.last_checked_at, now)) {
    return { skipped: 'fresh', lastCheckedAt: Number(meta.last_checked_at) || null };
  }

  const [docsResult, apiResult] = await Promise.allSettled([
    fetchGroqDocs(),
    fetchGroqModelList(apiKey),
  ]);

  if (docsResult.status === 'rejected' && apiResult.status === 'rejected') {
    throw new Error(`Groq catalog sources unavailable: ${docsResult.reason?.message}; ${apiResult.reason?.message}`);
  }

  if (docsResult.status === 'rejected') {
    console.warn('[GroqCatalog] Official models page unavailable:', docsResult.reason?.message);
  }
  if (apiResult.status === 'rejected') {
    console.warn('[GroqCatalog] Groq models API unavailable:', apiResult.reason?.message);
  }

  const docsModels = docsResult.status === 'fulfilled' ? docsResult.value : [];
  const apiModels = apiResult.status === 'fulfilled' ? apiResult.value : [];
  const merged = mergeModelData(docsModels, apiModels);
  const existingRows = await loadCatalogRows();
  const existingById = new Map(existingRows.map((row) => [row.modelId, row]));
  const bootstrapped = Boolean(meta.bootstrapped_at);
  const isBootstrap = !bootstrapped && existingRows.length === 0;
  let knownById = existingById;

  if (isBootstrap) {
    for (const row of merged) {
      const record = catalogRecord(row, now, null);
      record.tier = row.chatCapable ? 'seeded' : null;
      await upsertModel(record);
    }
    knownById = new Map((await loadCatalogRows()).map((row) => [row.modelId, row]));
    console.log(`[GroqCatalog] Seeded ${merged.filter((row) => row.chatCapable).length} chat models from official Groq data.`);
  } else {
    for (const row of merged) {
      await upsertModel(catalogRecord(row, now, existingById.get(row.modelId)));
    }
  }

  const pending = merged.filter((row) => shouldEvaluateCatalogModel(row, knownById.get(row.modelId), {
    isBootstrap,
    baseChain: BASE_TEXT_MODEL_CHAIN,
  }));

  let evaluated = [];
  if (pending.length > 0) {
    const evaluators = chooseEvaluatorModels(merged, pending.map((row) => row.modelId));
    const evaluations = await evaluateWithModels(pending, evaluators, merged, apiKey);
    const aggregated = aggregateEvaluations(pending, evaluations);
    const approved = aggregated.filter((entry) => entry.chatCapable);

    for (const entry of approved) {
      const valid = await smokeTestModel(entry.modelId, apiKey);
      if (!valid) {
        console.warn(`[GroqCatalog] Skipping ${entry.modelId}: validation request failed.`);
        const row = merged.find((model) => model.modelId === entry.modelId);
        const record = catalogRecord(row, now, knownById.get(entry.modelId));
        record.chatCapable = 0;
        record.reason = 'Failed validation request';
        record.evaluatedAt = now;
        await upsertModel(record);
        continue;
      }
      const row = merged.find((model) => model.modelId === entry.modelId);
      const prior = knownById.get(entry.modelId);
      const record = catalogRecord(row, now, prior);
      record.chatCapable = 1;
      record.priority = entry.priority;
      record.tier = entry.tier || 'evaluated';
      record.reason = entry.reason;
      record.evaluationJson = JSON.stringify({
        votes: entry.votes,
        evaluators: evaluations.map((evaluation) => ({
          model: evaluation.modelId,
          error: evaluation.error || null,
          rankings: evaluation.rankings?.filter((ranking) => ranking.modelId === entry.modelId),
        })),
        validated: true,
      });
      record.evaluatedAt = now;
      await upsertModel(record);
      evaluated.push(entry.modelId);
    }

    for (const entry of aggregated.filter((item) => !item.chatCapable)) {
      const row = merged.find((model) => model.modelId === entry.modelId);
      const record = catalogRecord(row, now, knownById.get(entry.modelId));
      record.chatCapable = 0;
      record.reason = entry.reason || 'Rejected by evaluator models';
      record.evaluatedAt = now;
      await upsertModel(record);
    }
  }

  await setMeta('bootstrapped_at', meta.bootstrapped_at || now, now);
  await setMeta('last_checked_at', now, now);
  await setMeta('last_new_models', JSON.stringify(evaluated), now);

  const rows = await loadCatalogRows();
  applyCatalogToRuntime(rows);

  if (evaluated.length > 0) {
    console.log(`[GroqCatalog] Evaluated and added ${evaluated.length} new model(s): ${evaluated.join(', ')}`);
  } else {
    console.log('[GroqCatalog] Official Groq model catalog unchanged.');
  }

  return { newModels: evaluated, checkedAt: now };
}

export async function refreshGroqModelCatalog(options = {}) {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = refreshCatalog(options).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export async function applyPersistedGroqCatalog() {
  await ensureCatalogSchema();
  const rows = await loadCatalogRows();
  applyCatalogToRuntime(rows);
  return rows;
}

export function startGroqModelCatalog({ initialDelayMs } = {}) {
  if (isCatalogDiscoveryDisabled() || schedulerStarted) return null;
  schedulerStarted = true;

  const delayValue = Number.parseInt(
    initialDelayMs ?? process.env.GROQ_MODEL_DISCOVERY_INITIAL_DELAY_MS ?? '30000',
    10
  );
  const delay = Number.isFinite(delayValue) && delayValue >= 0 ? delayValue : 30000;

  applyPersistedGroqCatalog().catch((error) => {
    console.warn('[GroqCatalog] Could not apply persisted catalog:', error.message);
  });

  const initialTimer = setTimeout(() => {
    refreshGroqModelCatalog().catch((error) => {
      console.warn('[GroqCatalog] Refresh failed:', error.message);
    });
  }, delay);
  initialTimer.unref?.();

  schedulerTimer = setInterval(() => {
    refreshGroqModelCatalog().catch((error) => {
      console.warn('[GroqCatalog] Refresh failed:', error.message);
    });
  }, Math.min(getDiscoveryIntervalMs(), SCHEDULER_TICK_MS));
  schedulerTimer.unref?.();

  return () => {
    clearTimeout(initialTimer);
    if (schedulerTimer) clearInterval(schedulerTimer);
    schedulerTimer = null;
    schedulerStarted = false;
  };
}





