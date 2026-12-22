import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const m = vi.hoisted(() => ({ applyMemoryUpdates: vi.fn() }));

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
  applyMemoryUpdates: m.applyMemoryUpdates,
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

const { generateChatResponse } = await import('./groqChat.js');

describe('groqChat raw fallback omits provider reasoning (PRJ-35 #3)', () => {
  const realFetch = global.fetch;
  beforeEach(() => {
    process.env.GROQ_API_KEY = 'gsk_test_reasoning_groqchat';
    m.applyMemoryUpdates.mockClear();
  });
  afterEach(() => { global.fetch = realFetch; vi.restoreAllMocks(); });

  it('uses only content when the reply has no <reply> tag', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        choices: [{
          message: {
            content: 'PLAIN ANSWER WITH NO TAGS',
            reasoning_content: 'SECRET CHAIN OF THOUGHT'
          }
        }],
        usage: { total_tokens: 20 }
      })
    }));

    const reply = await generateChatResponse(
      '111111111111111111',
      { username: 'alice', displayName: 'Alice' },
      'chan-1',
      'hello',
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

    expect(reply).toContain('PLAIN ANSWER WITH NO TAGS');
    expect(reply).not.toContain('SECRET CHAIN OF THOUGHT');
  });

  it('uses only content in the silent-error recovery path', async () => {
    let calls = 0;
    global.fetch = vi.fn(async (_url, options) => {
      calls++;
      const body = JSON.parse(String(options.body));
      const systemText = String(body.messages?.[0]?.content || '');

      if (!systemText.includes('Keep your answer under 2 sentences')) {
        throw new Error('provider boom');
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          choices: [{
            message: {
              content: 'RECOVERY ANSWER',
              reasoning_content: 'SECRET CHAIN OF THOUGHT'
            }
          }],
          usage: { total_tokens: 20 }
        })
      };
    });

    const reply = await generateChatResponse(
      '111111111111111111',
      { username: 'alice', displayName: 'Alice' },
      'chan-1',
      'hello',
      [],
      'Test Guild',
      false,
      null,
      'text',
      false,
      false,
      'DM',
      null,
      false,
      'openai/gpt-oss-20b'
    );

    expect(calls).toBeGreaterThan(1);
    expect(reply).toContain('RECOVERY ANSWER');
    expect(reply).not.toContain('SECRET CHAIN OF THOUGHT');
  });

  it('applies a parsed memory update exactly once per reply', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        choices: [{
          message: {
            content: '<should_reply>true</should_reply><memory_updates>ADD_USER_FACT: likes jasmine tea</memory_updates><reply>Noted.</reply>'
          }
        }],
        usage: { total_tokens: 20 }
      })
    }));

    const reply = await generateChatResponse(
      '111111111111111111',
      { username: 'alice', displayName: 'Alice' },
      'chan-1',
      'remember that I like jasmine tea',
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

    expect(reply).toBe('Noted.');
    expect(m.applyMemoryUpdates).toHaveBeenCalledTimes(1);
    expect(m.applyMemoryUpdates).toHaveBeenCalledWith(
      '111111111111111111',
      'ADD_USER_FACT: likes jasmine tea',
      'DM', { canManageServerFacts: false });
  });
});
