import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  chunks: [],
  lastMessages: null
}));

vi.mock('./modelRouter.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    callGroqAPIWithChainStreaming: async (messages, onChunk) => {
      m.lastMessages = messages;
      for (const chunk of m.chunks) onChunk(chunk);
      return { model: 'test-model', content: m.chunks.join('') };
    },
    getActiveRequestsCount: () => 0,
    incrementActiveRequests: () => {},
    decrementActiveRequests: () => {}
  };
});

vi.mock('./messageClassifier.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    classifyComplexity: () => 1,
    calculateCapacity: () => 1,
    determineIntelligenceTier: () => 1,
    shouldDisableRacing: () => false,
    analyzeMessageIntent: async () => ({})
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

vi.mock('../database/db.js', () => ({ getProfile: () => ({}), hasProfile: () => false }));

const { generateChatStreamResponse, WEB_STREAM_PROMPT_BUDGET } = await import('./groqChat.js');
const { estimateTokens } = await import('./modelRouter.js');

const USER = '111111111111111111';

function callStream(history = []) {
  return generateChatStreamResponse(
    USER,
    { username: 'alice', displayName: 'Alice' },
    'chan-1',
    'hello there',
    history,
    'Test Guild',
    null,
    null,
    null,
    null
  );
}

describe('web stream applies the prompt budget (PRJ-42 #1)', () => {
  beforeEach(() => {
    m.chunks = ['<reply>ok</reply>'];
    m.lastMessages = null;
  });

  it('trims a 10-turn long history before it reaches the model', () => {
    const history = Array.from({ length: 10 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `turn-${i}: ` + 'x'.repeat(2000)
    }));

    return callStream(history).then(() => {
      const messages = m.lastMessages;
      const system = messages[0];
      const historyMessages = messages.slice(1, -1);
      const finalUser = messages[messages.length - 1];

      expect(system.role).toBe('system');
      expect(finalUser.role).toBe('user');
      expect(finalUser.content).toContain('hello there');


      expect(historyMessages.length).toBeLessThan(10);
      expect(historyMessages.length).toBeGreaterThan(0);


      const kept = historyMessages.map((msg) => msg.content);
      const expectedSuffix = history
        .slice(history.length - kept.length)
        .map((msg) => (msg.role === 'user'
          ? `Alice (@alice): ${msg.content}`
          : `<should_reply>true</should_reply>\n<required_action>TEXT_ONLY</required_action>\n<reply>${msg.content}</reply>`));
      expect(kept).toEqual(expectedSuffix);

      const rawKept = history.slice(history.length - kept.length);
      const rawPromptTokens = estimateTokens(system.content) +
        estimateTokens('hello there') +
        rawKept.reduce((acc, msg) => acc + estimateTokens(msg.content), 0);
      expect(rawPromptTokens).toBeLessThanOrEqual(WEB_STREAM_PROMPT_BUDGET);
    });
  });

  it('returns <reply> when the model emits both <intent> and <reply>', async () => {
    m.chunks = [
      '<should_reply>true</should_reply>\n<required_action>TEXT_ONLY</required_action>\n',
      '<intent>USER WANTS A JOKE</intent>\n',
      '<reply>Why did the chicken cross the road?</reply>'
    ];

    const result = await callStream();
    expect(result.text).toBe('Why did the chicken cross the road?');
    expect(result.text).not.toContain('USER WANTS A JOKE');
  });

  it('never falls back to <intent> when no <reply> block exists', async () => {
    m.chunks = [
      '<should_reply>true</should_reply>\n',
      '<intent>SECRET CLASSIFICATION TEXT</intent>\n'
    ];

    const result = await callStream();
    expect(result.text).not.toContain('SECRET CLASSIFICATION TEXT');
  });
});
