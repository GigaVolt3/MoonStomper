import { isKeyRateLimited, isModelNearLimit, TEXT_MODEL_CHAIN, PRIMARY_MODEL, MODEL_LIMITS, fetchWithTimeout, readJsonWithDeadline, readTextWithDeadline, selectBestKey, GROQ_URL, markKeyFailure, markKeyRateLimited } from './modelRouter.js';
import { getDailyModelUsage, disableKeyAutomatically } from '../database/memoryDb.js';

export function classifyComplexity(userPrompt) {
  const prompt = userPrompt.trim().toLowerCase();

  const isSimpleGreeting = /^(hi|hello|sup|howdy|hey|yo|lol|test|greetings|good morning|good evening|good afternoon|bye|goodbye|ok|okay|cool|thx|thanks)(\s+.*)?$/i.test(prompt);

  const contextTriggers = [
    'above', 'below', 'that', 'these', 'those', 'it', 'them', 'him', 'her',
    'prev', 'previous', 'earlier', 'before', 'stats', 'status', 'explain',
    'what did', 'why did', 'how did', 'who did', 'what was', 'why was',
    'how was', 'who was', 'again', 'last', 'latter', 'former', 'referred',
    'referring', 'replied', 'reply', 'translate', 'summarize', 'summary',
    'bot', 'moonstomper', 'stomper'
  ];
  const isReplying = prompt.includes('[replying to');
  const forcesContext = isReplying || contextTriggers.some(trigger => {
    const regex = new RegExp(`\\b${trigger}\\b`, 'i');
    return regex.test(prompt);
  });

  const isVeryShort = prompt.length < 25;
  if ((isSimpleGreeting || isVeryShort) && !forcesContext) {
    return 0;
  }

  const isExtremeLength = prompt.length > 2500;
  const extremeKeywords = ['agent', 'debate', 'multiple reviews', 'architectural audit', 'systems design'];
  const hasExtremeKeyword = extremeKeywords.some(kw => prompt.includes(kw));
  if (isExtremeLength || hasExtremeKeyword) {
    return 4;
  }

  const isDeepLength = prompt.length > 800;
  const deepKeywords = [
    'architecture', 'system design', 'performance audit', 'memory leak',
    'concurrency', 'multithreading', 'math reasoning', 'mathematics',
    'proof', 'equation', 'refactor', 'database structure', 'complex logic'
  ];
  const hasDeepKeyword = deepKeywords.some(kw => prompt.includes(kw));
  if (isDeepLength || hasDeepKeyword) {
    return 3;
  }

  const smartKeywords = [
    'code', 'function', 'bug', 'error', 'write a', 'script', 'program',
    'plan', 'analyze', 'review', 'optimization', 'database', 'sqlite',
    'class', 'import', 'const', 'let', 'how do i fix', 'how to implement'
  ];
  const hasSmartKeyword = smartKeywords.some(kw => prompt.includes(kw));
  if (hasSmartKeyword || prompt.length > 300) {
    return 2;
  }

  return 1;
}

export function getUniqueAccountsCount(keysPool) {
  const uniqueOwners = new Set();
  let hasActiveDefault = false;

  for (const k of keysPool) {
    if (isKeyRateLimited(k.id)) continue;
    if (k.isDefault || k.owner_id === 'SYSTEM') {
      hasActiveDefault = true;
    } else {
      uniqueOwners.add(k.owner_id);
    }
  }
  return uniqueOwners.size + (hasActiveDefault ? 1 : 0);
}

export function getModelDailyUsagePercent(model) {
  const limit = MODEL_LIMITS[model]?.rpd || 1000;
  const used = getDailyModelUsage(model);
  return used / limit;
}

export function getHealthyModelsCount() {
  return TEXT_MODEL_CHAIN.filter(model => {
    const usagePercent = getModelDailyUsagePercent(model);
    return usagePercent < 0.70;
  }).length;
}

export function getModelHealthScore(model) {
  if (isModelNearLimit(model)) {
    return 0;
  }
  return 1;
}

export function shouldDisableRacing() {
  const primaryUsage = getModelDailyUsagePercent(PRIMARY_MODEL);
  const smartModel = 'openai/gpt-oss-120b';
  const smartUsage = getModelDailyUsagePercent(smartModel);
  return primaryUsage >= 0.50 || smartUsage >= 0.50;
}

export function calculateCapacity(keysPool) {
  const uniqueAccounts = getUniqueAccountsCount(keysPool);
  const healthyModels = getHealthyModelsCount();

  let maxAllowedTier = 1;
  if (uniqueAccounts >= 4 && healthyModels >= 4) {
    maxAllowedTier = 4;
  } else if (uniqueAccounts >= 3 && healthyModels >= 3) {
    maxAllowedTier = 3;
  } else if (uniqueAccounts >= 2 && healthyModels >= 2) {
    maxAllowedTier = 2;
  }

  return maxAllowedTier;
}

export function determineIntelligenceTier(complexity, maxAllowedTier) {
  if (complexity === 0) return 0;

  const tier = Math.min(complexity, maxAllowedTier);
  return Math.max(1, tier);
}

















export const CONTEXT_BUDGET_LIMITS = Object.freeze({
  history:      Object.freeze({ min: 300,  max: 3000, fallback: 1000 }),
  memory:       Object.freeze({ min: 100,  max: 800,  fallback: 500  }),
  user_profile: Object.freeze({ min: 100,  max: 400,  fallback: 200  })
});

export function clampContextBudget(raw, defaults = { history: 1000, memory: 500, user_profile: 200 }) {
  const clampOne = (key) => {
    const limit = CONTEXT_BUDGET_LIMITS[key];
    const value = raw?.[key];
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
      return defaults[key] ?? limit.fallback;
    }
    const candidate = Number(value);
    if (!Number.isFinite(candidate)) return defaults[key] ?? limit.fallback;


    if (!Number.isInteger(candidate)) return defaults[key] ?? limit.fallback;
    return Math.min(limit.max, Math.max(limit.min, candidate));
  };
  return {
    history: clampOne('history'),
    memory: clampOne('memory'),
    user_profile: clampOne('user_profile')
  };
}





export async function analyzeMessageIntent(userPrompt, apiKey) {
  try {
    const classificationPrompt = `You are an advanced message intent, complexity, and context budget analyzer for an AI Discord bot.
Analyze this message:
User: "${userPrompt}"

Topic Categories:
- "coding": Coding, software development, debugging, syntax questions.
- "math": Mathematics, calculations, algebra, logic puzzles, builds optimization.
- "creative": Creative writing, storytelling, poetry, brainstorms.
- "roleplay": Persona-based chatting, wuxia guild talk, in-character banter.
- "general": Basic questions, facts, definitions, greeting, or others.

Emotional States:
- "happy", "angry", "sad", "confused", "joking", "serious".

Routing Modes:
- "FAST": short greetings, reactions, simple yes/no, jokes, one-word replies, casual banter.
- "DEEP": coding help, math, detailed analysis, game build optimization, long explanations, or complex reasoning.
- "MEMORY": user mentions their own loadout, preferences, profile, weapons, play style, or asks to remember something.
- "TOOL": explicitly requests an image, mentions a file, asks about another player's profile.
- "DEBATE": highly ambiguous question, bot is uncertain how to best answer.
- "SEARCH": queries about current news, recent events, real-time facts, things that change frequently, or questions asking for up-to-date information that require a web search to prevent hallucination.

Complexity Tiers:
- 0: Greetings, lol, short banter, very simple queries.
- 1: Standard questions, general chat.
- 2: Multi-step questions, minor coding, profile settings.
- 3: Detailed code analysis, math puzzles, complex game builds.
- 4: Extremely long audits, multi-file changes, systems architecture.

Context Budget Guidelines:
- "history": Token budget for conversation history.
  - Tier 0/1: 300 to 500 tokens.
  - Tier 2: 1000 tokens.
  - Tier 3/4: 2000 to 3000 tokens.
- "memory": Token budget for user/server memories.
  - Generic: 200 tokens.
  - Technical/Wuxia: 500 to 800 tokens.
- "user_profile": Token budget for user profile nameplates.
  - Standard: 200 tokens.

Respond with a JSON object in this format (no explanation or extra text):
{
  "needs_context": true or false,
  "needs_memory": true or false,
  "category": "coding" | "math" | "creative" | "roleplay" | "general",
  "emotion": "happy" | "angry" | "sad" | "confused" | "joking" | "serious",
  "complexity": 0 | 1 | 2 | 3 | 4,
  "routing_mode": "FAST" | "DEEP" | "MEMORY" | "TOOL" | "DEBATE" | "SEARCH",
  "expected_tokens": number,
  "conversation_type": "technical" | "casual" | "creative",
  "confidence": number,
  "context_budget": {
    "history": number,
    "memory": number,
    "user_profile": number
  }
}`;

    const response = await fetchWithTimeout(GROQ_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'openai/gpt-oss-20b',
        messages: [{ role: 'user', content: classificationPrompt }],
        temperature: 0,
        max_tokens: 150,
        response_format: { type: "json_object" }
      })
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await readJsonWithDeadline(response);
    const parsed = JSON.parse(data.choices?.[0]?.message?.content?.trim() || '{}');

    return {
      needs_context: typeof parsed.needs_context === 'boolean' ? parsed.needs_context : true,
      needs_memory: typeof parsed.needs_memory === 'boolean' ? parsed.needs_memory : true,
      category: ['coding', 'math', 'creative', 'roleplay', 'general'].includes(parsed.category) ? parsed.category : 'general',
      emotion: ['happy', 'angry', 'sad', 'confused', 'joking', 'serious'].includes(parsed.emotion) ? parsed.emotion : 'serious',
      complexity: typeof parsed.complexity === 'number' ? Math.max(0, Math.min(4, parsed.complexity)) : 1,
      routing_mode: ['FAST', 'DEEP', 'MEMORY', 'TOOL', 'DEBATE', 'SEARCH'].includes(parsed.routing_mode) ? parsed.routing_mode : 'FAST',
      expected_tokens: typeof parsed.expected_tokens === 'number' ? parsed.expected_tokens : 500,
      conversation_type: ['technical', 'casual', 'creative'].includes(parsed.conversation_type) ? parsed.conversation_type : 'casual',
      confidence: typeof parsed.confidence === 'number' ? Math.max(0, Math.min(1, parsed.confidence)) : 0.85,
      context_budget: clampContextBudget(parsed.context_budget, { history: 1000, memory: 500, user_profile: 200 })
    };
  } catch (err) {
    console.error("⚠️ [analyzeMessageIntent Error] Using default fallback:", err.message);
    return {
      needs_context: true,
      needs_memory: true,
      category: 'general',
      emotion: 'serious',
      complexity: 1,
      routing_mode: 'FAST',
      expected_tokens: 500,
      conversation_type: 'casual',
      confidence: 0.75,
      context_budget: { history: 1000, memory: 500, user_profile: 200 }
    };
  }
}




export async function needsContextHistory(userPrompt, apiKey) {
  const analysis = await analyzeMessageIntent(userPrompt, apiKey);
  return {
    needsHistory: analysis.needs_context,
    category: analysis.category,
    emotion: analysis.emotion,
    routingMode: analysis.routing_mode
  };
}

export async function routeMessage(userPrompt, apiKey, category = 'general') {
  try {
    if (category === 'coding' || category === 'math') {
      console.log(`🧭 [Brain Router] Fast-path → DEEP (category: ${category})`);
      return { mode: 'DEEP', confidence: 0.95 };
    }

    const routingPrompt = `You are a message router for an AI Discord bot. Classify the user message into exactly one routing mode.

Modes:
- FAST: short greetings, reactions, simple yes/no, jokes, one-word replies, casual banter
- DEEP: coding help, math, detailed analysis, game build optimization, long explanations
- MEMORY: user mentions their own loadout, preferences, profile, weapons, play style, or asks to remember something
- TOOL: explicitly requests an image, mentions a file, asks about another player's profile
- DEBATE: highly ambiguous question, bot is uncertain how to best answer

Respond with JSON only (no explanation):
{ "mode": "FAST"|"DEEP"|"MEMORY"|"TOOL"|"DEBATE", "confidence": 0.0-1.0 }

Message: "${userPrompt.slice(0, 300)}"`;

    const response = await fetchWithTimeout(GROQ_URL, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'openai/gpt-oss-20b',
        messages: [{ role: 'user', content: routingPrompt }],
        temperature: 0,
        max_tokens: 25,
        response_format: { type: 'json_object' }
      })
    });

    if (!response.ok) return { mode: 'FAST', confidence: 0.5 };
    const data = await readJsonWithDeadline(response);
    const parsed = JSON.parse(data.choices?.[0]?.message?.content?.trim() || '{}');
    const validModes = ['FAST', 'DEEP', 'MEMORY', 'TOOL', 'DEBATE'];
    const mode = validModes.includes(parsed.mode) ? parsed.mode : 'FAST';
    const confidence = typeof parsed.confidence === 'number' ? Math.min(1, Math.max(0, parsed.confidence)) : 0.7;

    console.log(`🧭 [Brain Router] Mode=${mode} | Confidence=${(confidence * 100).toFixed(0)}% | Prompt: "${userPrompt.slice(0, 40)}..."`);
    return { mode, confidence };
  } catch (err) {
    console.error('⚠️ [Brain Router Error] Defaulting to FAST:', err.message);
    return { mode: 'FAST', confidence: 0.5 };
  }
}

export function parseJudgeVerdict(rawOutput) {
  const text = String(rawOutput ?? '').trim();
  if (!text) return 'IGNORE';

  const words = text
    .toUpperCase()
    .replace(/[^A-Z' ]+/g, ' ')
    .replace(/['\u2019]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  if (words.length === 0) return 'IGNORE';
  if (words[0] === 'REPLY') return 'REPLY';

  const replyIndex = words.indexOf('REPLY');
  if (replyIndex === -1) return 'IGNORE';

  const NEGATIONS = new Set([
    'NOT', 'NO', 'NEVER', 'DONT', 'DOESNT', 'SHOULDNT', 'WONT', 'CANNOT', 'CANT', 'IGNORE',
  ]);
  const preceding = words.slice(Math.max(0, replyIndex - 3), replyIndex);
  if (preceding.some((word) => NEGATIONS.has(word))) return 'IGNORE';

  return 'REPLY';
}

export async function judgeMessageTrigger(newMessage, recentMessages, keysPool) {
  if (!keysPool || keysPool.length === 0) {
    return 'IGNORE';
  }

  const contextString = recentMessages.map((m, idx) => `${idx + 1}. ${m.author}: ${m.content}`).join('\n');

  const prompt = `You are the trigger classification brain for the Discord bot "MoonStomper".
Analyze the conversation context and decide if the new message is addressed to MoonStomper.

Channel Context (recent messages):
${contextString}

New Message:
${newMessage.author}: "${newMessage.content}"

Is the user addressing the bot directly, continuing a conversation with it, or talking about AI/bots in general but not to it?
Reply with exactly one word: REPLY or IGNORE.

Decision:`;

  const triedKeyIds = new Set();

  while (triedKeyIds.size < keysPool.length) {
    const keyObj = selectBestKey(keysPool, 'llm-judge', triedKeyIds);
    if (!keyObj) break;
    triedKeyIds.add(keyObj.id);

    try {
      const response = await fetchWithTimeout(GROQ_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${keyObj.key}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-20b',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0,
          max_tokens: 3
        })
      }, 8000);

      if (!response.ok) {
        const errText = await readTextWithDeadline(response).catch(() => '');
        throw new Error(`HTTP ${response.status}${errText ? `: ${errText}` : ''}`);
      }

      const data = await readJsonWithDeadline(response);
      const rawResult = data.choices?.[0]?.message?.content?.trim() || '';
      const verdict = parseJudgeVerdict(rawResult);

      console.log(`🤖 [LLM Judge] Raw Output: "${rawResult}" | Verdict: ${verdict} (Key: ${keyObj.owner}/${keyObj.id})`);

      return verdict;
    } catch (err) {
      const msg = err.message;
      const lowerMsg = msg.toLowerCase();
      const isRateLimit = msg.includes('429') || lowerMsg.includes('rate limit');
      const isUnauthorized = msg.includes('401') || lowerMsg.includes('unauthorized') || lowerMsg.includes('invalid api key');
      const isForbidden = msg.includes('403') || lowerMsg.includes('forbidden');

      markKeyFailure(keyObj.id);
      if (isRateLimit) {
        markKeyRateLimited(keyObj.id, 60000);
      }
      if (isUnauthorized || isForbidden) {
        if (!keyObj.isDefault) {
          disableKeyAutomatically(keyObj.id);
        }
      }

      console.error(`⚠️ [LLM Judge] Key ${keyObj.owner}/${keyObj.id} failed (${msg}). ${triedKeyIds.size < keysPool.length ? 'Trying next key...' : 'Failing closed.'}`);
    }
  }

  return 'IGNORE';
}
