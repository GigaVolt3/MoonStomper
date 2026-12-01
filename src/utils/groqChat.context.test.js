import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  userFacts: [],
  serverFacts: [],
  profile: null,
  summary: null,
  recordMemoryUsage: vi.fn(),
  recordServerMemoryUsage: vi.fn(),
}));

vi.mock('../database/memoryDb.js', () => ({
  getUserMemoryObjects: () => h.userFacts,
  getServerMemoryObjects: () => h.serverFacts,
  saveUserMemoryList: () => {},
  getUserMemoryFormatted: () => '(None)',
  applyMemoryUpdates: () => {},
  cleanFact: (s) => String(s ?? '').trim(),
  updateModelScore: () => {},
  getLastAssistantMessage: () => null,
  recordMemoryUsage: h.recordMemoryUsage,
  recordServerMemoryUsage: h.recordServerMemoryUsage,
  applyPersonalityPatch: () => {},
  formatPersonalityForPrompt: () => 'PERSONALITY',
  getChannelSummary: () => h.summary,
  parseFactLine: (line) => {
    const m = String(line ?? '').match(/^\[(\d+)\]\s*(.*)$/);
    return m ? { text: m[2], importance: Number(m[1]) } : { text: String(line ?? ''), importance: 5 };
  },

  getActiveKeys: () => [],
  getModelPerformanceScores: () => [],
  incrementKeyUsage: () => {},
  incrementKeyTokens: () => {},
  incrementRequestsServed: () => {},
  disableKeyAutomatically: () => {},
  incrementDailyModelUsage: () => {},
  getDailyModelUsage: () => ({}),
  getImageDescription: () => null,
  saveImageDescription: () => {},
}));

vi.mock('../database/db.js', () => ({
  getProfile: () => h.profile,
  hasProfile: () => h.profile !== null,
  getGuildConfig: () => null,
}));

vi.mock('./messageClassifier.js', () => ({
  classifyComplexity: () => 1,
  analyzeMessageIntent: async () => ({}),
  needsContextHistory: () => false,
  routeMessage: () => 'TEXT_ONLY',
  getUniqueAccountsCount: () => 0,
  getModelDailyUsagePercent: () => 0,
  getHealthyModelsCount: () => 0,
  getModelHealthScore: () => 100,
  shouldDisableRacing: () => false,
  calculateCapacity: () => 1,
  determineIntelligenceTier: () => 1,
  judgeMessageTrigger: () => false,
  clampContextBudget: (b) => b,
}));

vi.mock('./criticPasses.js', () => ({
  getJudgeCriticModel: () => 'm',
  getArchitectModel: () => 'm',
  getCriticModel: () => 'm',
  getAlternativeThinkerModel: () => 'm',
  getSpeedRunnerModel: () => 'm',
  runCriticPass: async () => 'OK',
  runFinalizerPass: async () => ({ text: '', modelUsed: '' }),
  runDebateMode: async () => ({ content: '', model: '' }),
}));

vi.mock('./mediaHandlers.js', () => ({
  transcribeAudio: async () => '',
  analyzeImage: async () => '',
  getOrAnalyzeImage: async () => '',
  generateImageBuffer: async () => null,
}));

vi.mock('./modelPipeline.js', () => ({
  isPipelineEnabled: () => false,
  buildContextBlock: () => '',
  recallMemoryModel: async () => null,
  buildPipelineSystemPrompt: (base) => base,
  invalidateUserMemoryCache: () => {},
}));

const { buildOptimizedContext } = await import('./groqChat.js');
const { estimateTokens } = await import('./modelRouter.js');

const fact = (i) => ({
  text: `preference number ${i} ${'x'.repeat(120)}`,
  importance: 5,
  type: 'preference',
  last_used: Date.now(),
});

const usedTokens = (formatted) =>
  formatted
    .split('\n')
    .reduce((acc, line, i) => acc + estimateTokens(`[${i + 1}] ${line}\n`), 0);

beforeEach(() => {
  h.userFacts = [];
  h.serverFacts = [];
  h.profile = null;
  h.summary = null;
  h.recordMemoryUsage.mockClear();
  h.recordServerMemoryUsage.mockClear();
});

describe('buildOptimizedContext', () => {
  it('trims a large fact list down to the memory budget', () => {
    h.userFacts = Array.from({ length: 50 }, (_, i) => fact(i));

    const out = buildOptimizedContext('u1', 'DM', 'preference number', [], null, null, { memory: 45 });

    expect(out.userMemoryFormatted).not.toBe('(None)');
    const lines = out.userMemoryFormatted.split('\n');
    expect(lines.length).toBeLessThan(50);
    expect(lines.length).toBe(1);
    expect(usedTokens(out.userMemoryFormatted)).toBeLessThanOrEqual(45);
    expect(h.recordMemoryUsage).toHaveBeenCalledWith('u1', [h.userFacts[0].text]);
  });

  it('spends one shared memory budget across user and server facts', () => {
    h.serverFacts = Array.from({ length: 50 }, (_, i) => fact(i));

    const out = buildOptimizedContext('u1', 'g1', 'preference number', [], null, null, { memory: 45 });

    expect(out.userMemoryFormatted).toBe('(None)');
    expect(out.serverMemoryFormatted.split('\n')).toHaveLength(1);
    expect(usedTokens(out.serverMemoryFormatted)).toBeLessThanOrEqual(45);
    expect(h.recordServerMemoryUsage).toHaveBeenCalledWith('g1', [h.serverFacts[0].text]);
  });

  it('returns the documented sections in a stable order', () => {
    const out = buildOptimizedContext('u1', 'DM', 'hello');
    expect(Object.keys(out)).toEqual([
      'profileSummary',
      'personalityBlock',
      'userMemoryFormatted',
      'serverMemoryFormatted',
      'channelSummaryFormatted',
    ]);
  });

  it('truncates the profile block to the profile budget', () => {
    h.profile = { game_username: 'x'.repeat(300), sect: 'None', loadout: {}, inner_ways: {} };

    const out = buildOptimizedContext('u1', 'DM', 'hello', [], null, null, { user_profile: 20 });

    expect(out.profileSummary).toHaveLength(80);
    expect(out.profileSummary.startsWith('Your Profile: IGN: "')).toBe(true);
  });

  it('prefixes continuation context and keeps the personality block', () => {
    const out = buildOptimizedContext('u1', 'DM', 'tell me more', [], 'We discussed swords.');

    expect(out.profileSummary).toContain('We discussed swords.');
    expect(out.personalityBlock).toBe('PERSONALITY');
  });

  it('reports (None) when there is nothing to rank', () => {
    const out = buildOptimizedContext('u1', 'DM', 'hello');
    expect(out.userMemoryFormatted).toBe('(None)');
    expect(out.serverMemoryFormatted).toBe('');
    expect(h.recordMemoryUsage).not.toHaveBeenCalled();
  });
});
