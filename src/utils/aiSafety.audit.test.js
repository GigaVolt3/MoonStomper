import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const m = vi.hoisted(() => ({ calls: [], answers: [], applied: [], userFacts: [], members: null, critic: vi.fn(async () => 'OK') }));

vi.mock('./modelRouter.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getAPIKeysPool: () => [{ id: 'k', key: 'x' }],
  callGroqAPIWithChain: async (messages) => {
    m.calls.push(messages);
    const next = m.answers.length > 1 ? m.answers.shift() : m.answers[0];
    if (next instanceof Error) throw next;
    return { content: next, model: 'test', keyId: 'k', originalContent: next };
  }
}));
vi.mock('./messageClassifier.js', async (importOriginal) => ({
  ...(await importOriginal()),
  classifyComplexity: () => 1,
  calculateCapacity: () => 1,
  determineIntelligenceTier: () => 1,
  analyzeMessageIntent: async () => ({ needs_context: true, category: 'general', emotion: 'serious', routing_mode: 'FAST', complexity: 1 })
}));
vi.mock('./clientInstance.js', () => ({
  getClient: () => ({ guilds: { cache: new Map([['g1', { members: { cache: m.members } }]]) } })
}));
vi.mock('../database/memoryDb.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getUserMemoryObjects: () => m.userFacts,
  getServerMemoryObjects: () => [],
  applyMemoryUpdates: (...args) => { m.applied.push(args); },
  updateModelScore: () => {},
  getLastAssistantMessage: () => null,
  recordMemoryUsage: () => {},
  recordServerMemoryUsage: () => {},
  formatPersonalityForPrompt: () => '',
  getChannelSummary: () => null
}));
vi.mock('../database/db.js', async (importOriginal) => ({ ...(await importOriginal()), getProfile: () => ({}), hasProfile: () => false }));

const { runChatWorker, buildOptimizedContext } = await import('./groqChat.js');
const { checkConsolidatedFacts } = await import('./botDreams.js');
const { readBodyWithLimit } = await import('./mediaHandlers.js');
const { performWebSearch } = await import('../services/webSearchService.js');

const answer = (reply, { should = true, memory = '' } = {}) =>
  `<should_reply>${should}</should_reply><required_action>TEXT_ONLY</required_action><memory_updates>${memory}</memory_updates><reply>${reply}</reply>`;
const ask = ({ passive = false, prompt = 'tell me about my build', options } = {}) =>
  runChatWorker('1', { username: 'ann', displayName: 'Ann' }, 'c', prompt, [], 'Guild', passive, null, 'text', true, false, 'g1', null, false, options);

beforeEach(() => {
  m.calls.length = 0;
  m.applied.length = 0;
  m.userFacts = [];
  m.members = new Map();
});

describe('chat answers', () => {
  it('always answers someone who addressed the bot directly', async () => {
    m.answers = [answer('hello', { should: false })];
    expect((await ask()).text).toBe('hello');
    expect((await ask({ passive: true })).text).toBe('[IGNORE]');
  });

  it('tries again when the reply is empty', async () => {
    m.answers = [answer(''), answer('second try')];
    expect((await ask()).text).toBe('second try');
  });

  it('runs memory commands once even when an attempt is repeated', async () => {
    m.answers = [answer('', { memory: 'DELETE_USER_FACT: 1' }), answer('ok', { memory: 'DELETE_USER_FACT: 1' })];
    await ask({ options: { canManageServerFacts: true } });
    expect(m.applied).toHaveLength(1);
    expect(m.applied[0]).toEqual(['1', 'DELETE_USER_FACT: 1', 'g1', { canManageServerFacts: true }]);
  });
});

describe('facts in the prompt', () => {
  it('shows the stored number of a fact, which UPDATE and DELETE use', () => {
    m.userFacts = ['likes tea', 'has a cat', 'plays the umbrella weapon'].map((text) => ({ text, importance: 5, last_used: Date.now() }));
    const out = buildOptimizedContext('1', 'DM', 'umbrella weapon', []);
    expect(out.userMemoryFormatted.split('\n')[0]).toBe('[3] plays the umbrella weapon');
  });
});

describe('memory consolidation', () => {
  const facts = ['name is Ann', 'Correction: gear: wrong set', 'likes tea', 'loves tea'];
  it('refuses answers that would lose data', () => {
    for (const bad of [null, [], [1, 2], ['only one'], [...facts, 'made up']]) expect(checkConsolidatedFacts(facts, bad)).toBeNull();
  });
  it('accepts a merge and restores a dropped correction', () => {
    expect(checkConsolidatedFacts(facts, ['name is Ann', 'loves tea'])).toEqual(['name is Ann', 'loves tea', 'Correction: gear: wrong set']);
  });
});

describe('outside services', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; vi.unstubAllEnvs(); });

  it('stops reading a body that is larger than the limit', async () => {
    await expect(readBodyWithLimit(new Response(new Uint8Array(50)), 10)).rejects.toThrow(/limit/);
    expect((await readBodyWithLimit(new Response(new Uint8Array(5)), 10)).length).toBe(5);
  });

  it('adds the game name only to questions about the game', async () => {
    vi.stubEnv('TAVILY_API_KEY', '');
    const urls = [];
    global.fetch = async (url) => {
      urls.push(decodeURIComponent(url));
      return new Response(JSON.stringify({ AbstractText: 'x', AbstractURL: 'u' }));
    };
    await performWebSearch('latest Node.js LTS version');
    await performWebSearch('best umbrella gear');
    expect(urls[0]).not.toContain('Where Winds Meet');
    expect(urls[1]).toContain('Where Winds Meet');
  });
});
