import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const SETTINGS = {
  name: 'personality extractor',
  sentinel: 'SENTINEL_PII_9f3c'
};

vi.mock('./messageClassifier.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    classifyComplexity: () => 1,
    calculateCapacity: () => 1,
    determineIntelligenceTier: () => 1,
    shouldDisableRacing: () => false,
    getModelHealthScore: () => 1,
    judgeMessageTrigger: () => true,
    analyzeMessageIntent: async () => ({
      needs_context: true,
      category: 'general',
      emotion: 'serious',
      routing_mode: 'FAST',
      complexity: 1,
      context_budget: { history: 1000, memory: 500, user_profile: 200 }
    })
  };
});

vi.mock('./criticPasses.js', () => ({
  getJudgeCriticModel: () => 'openai/gpt-oss-20b',
  getArchitectModel: () => 'openai/gpt-oss-120b',
  getCriticModel: () => 'openai/gpt-oss-20b',
  getAlternativeThinkerModel: () => 'qwen/qwen3.6-27b',
  getSpeedRunnerModel: () => 'openai/gpt-oss-20b',
  runCriticPass: async () => 'OK',
  runFinalizerPass: async () => ({ text: '', modelUsed: '' }),
  runDebateMode: async () => ({ content: '', model: '' })
}));

vi.mock('./mediaHandlers.js', () => ({
  transcribeAudio: async () => '',
  analyzeImage: async () => '',
  getOrAnalyzeImage: async () => '',
  generateImageBuffer: async () => null
}));

vi.mock('./modelPipeline.js', () => ({
  isPipelineEnabled: () => false,
  buildContextBlock: () => '',
  recallMemoryModel: async () => null,
  buildPipelineSystemPrompt: (base) => base,
  invalidateUserMemoryCache: () => {}
}));

vi.mock('../database/memoryDb.js', () => ({
  getUserMemoryObjects: () => [],
  getServerMemoryObjects: () => [],
  saveUserMemoryList: () => {},
  getUserMemoryFormatted: () => '(None)',
  applyMemoryUpdates: () => {},
  cleanFact: (s) => s,
  updateModelScore: () => {},
  getLastAssistantMessage: () => null,
  recordMemoryUsage: () => {},
  recordServerMemoryUsage: () => {},
  applyPersonalityPatch: () => {},
  formatPersonalityForPrompt: () => '',
  getChannelSummary: () => null,
  parseFactLine: (line) => ({ text: typeof line === 'string' ? line : '' }),
  getActiveKeys: () => [],
  getModelPerformanceScores: () => [],
  incrementKeyUsage: () => {},
  incrementKeyTokens: () => {},
  incrementRequestsServed: () => {},
  disableKeyAutomatically: () => {},
  incrementDailyModelUsage: () => {},
  getDailyModelUsage: () => ({})
}));

vi.mock('../database/db.js', () => ({
  getProfile: () => ({}),
  hasProfile: () => false,
  getGuildConfig: () => null
}));

const { generateChatResponse, updateUserMemoryBackground } = await import('./groqChat.js');

function jsonResponse(content) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({ choices: [{ message: { content } }], usage: { total_tokens: 20 } })
  };
}

const S = SETTINGS.sentinel;

describe('groqChat logs metadata, never prompt text (PRJ-42 #3)', () => {
  const realFetch = global.fetch;
  let spies;

  beforeEach(() => {
    process.env.GROQ_API_KEY = 'gsk_test_pii_groqchat';
    spies = ['log', 'warn', 'error', 'info', 'debug'].map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}));
  });

  afterEach(() => {
    global.fetch = realFetch;
    spies.forEach((spy) => spy.mockRestore());
    vi.restoreAllMocks();
  });

  function allLogText() {
    return spies.flatMap((spy) => spy.mock.calls).map((args) => args.map((a) => {
      try { return typeof a === 'string' ? a : JSON.stringify(a); } catch { return String(a); }
    }).join(' ')).join('\n');
  }

  it('never logs the raw prompt, self-reflection or personality patch', async () => {
    global.fetch = vi.fn(async (_url, options) => {
      const body = JSON.parse(String(options.body));
      const systemText = String(body.messages?.[0]?.content || '');

      if (systemText.includes(SETTINGS.name)) {
        return jsonResponse(JSON.stringify({ nickname: `${S}_NICKNAME`, topics_add: [`${S}_TOPIC`] }));
      }
      if (systemText.includes('memory extraction engine')) {
        return jsonResponse('(None)');
      }

      return jsonResponse(
        `<should_reply>true</should_reply>` +
        `<required_action>TEXT_ONLY</required_action>` +
        `<self_reflection>${S}_REFLECTION confidence: 80%</self_reflection>` +
        `<memory_updates></memory_updates>` +
        `<reply>Here is your answer.</reply>`
      );
    });

    const reply = await generateChatResponse(
      '333333333333333333',
      { username: 'alice', displayName: 'Alice' },
      'chan-1',
      `tell me about the previous result ${S}_PROMPT`,
      [],
      'Test Guild',
      false,
      null,
      'text',
      false,
      false,
      'DM',
      null,
      false
    );
    expect(reply).toContain('Here is your answer.');

    await updateUserMemoryBackground(
      '444444444444444444',
      { username: 'bob', displayName: 'Bob' },
      `${S}_EXCHANGE_PROMPT`,
      `${S}_EXCHANGE_REPLY`,
      'DM'
    );

    const text = allLogText();
    expect(text).not.toContain(S);

    expect(text).toContain('promptChars=');
    expect(text).toContain('planningChars=');
    expect(text).toContain('patchChars=');
    expect(text).toContain('keys=nickname,topics_add');
  });
});
