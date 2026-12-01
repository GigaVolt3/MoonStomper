import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../database/memoryDb.js', () => ({
  getActiveKeys: () => [],
  getModelPerformanceScores: () => [],
  incrementKeyUsage: () => {},
  incrementKeyTokens: () => {},
  incrementRequestsServed: () => {},
  disableKeyAutomatically: () => {},
  incrementDailyModelUsage: () => {},
  getDailyModelUsage: () => ({})
}));
vi.mock('../database/db.js', () => ({ getGuildConfig: () => null }));

const {
  selectAndSortModels,
  fitMessagesToTokenBudget,
  estimateMessagesTokens,
  callGroqAPIWithChain,
  ROUTING_OUTPUT_RESERVE
} = await import('./modelRouter.js');

const EIGHT_K = 'openai/gpt-oss-20b';
const CHAIN = [EIGHT_K, 'groq/compound-mini', 'groq/compound'];

function tier3Messages() {
  const system = { role: 'system', content: 'S'.repeat(4000) };
  const history = Array.from({ length: 40 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `history-${i}: ` + 'h'.repeat(1600)
  }));
  const last = { role: 'user', content: 'deep question' };
  return [system, ...history, last];
}

describe('router fits a Tier 3 prompt to an 8k model (PRJ-37 #1)', () => {
  const realFetch = global.fetch;
  beforeEach(() => { process.env.GROQ_API_KEY = 'gsk_test_router_budget'; });
  afterEach(() => { global.fetch = realFetch; vi.restoreAllMocks(); });

  it('sorts the 8k model ahead of compound when history is trimmable', () => {
    const messages = tier3Messages();
    const order = selectAndSortModels(CHAIN, 12000, 'general', messages);

    expect(order[0]).toBe(EIGHT_K);
    expect(order.indexOf(EIGHT_K)).toBeLessThan(order.indexOf('groq/compound'));
  });

  it('trims oldest history while keeping the system prompt and final user message', () => {
    const messages = tier3Messages();
    const maxInput = 8000 - ROUTING_OUTPUT_RESERVE;
    const fitted = fitMessagesToTokenBudget(messages, maxInput);

    expect(fitted.trimmedMessages).toBeGreaterThan(0);
    expect(fitted.estimatedTokens).toBeLessThanOrEqual(maxInput);
    expect(fitted.messages[0]).toBe(messages[0]);
    expect(fitted.messages.at(-1)).toBe(messages.at(-1));
    expect(fitted.messages.length).toBeLessThan(messages.length);
  });

  it('still routes a genuinely oversized prompt to compound', () => {
    const messages = [
      { role: 'system', content: 'S'.repeat(24000) },
      { role: 'user', content: 'U'.repeat(12000) }
    ];
    const order = selectAndSortModels(CHAIN, 12000, 'general', messages);
    expect(order[0]).toContain('compound');

    const fitted = fitMessagesToTokenBudget(messages, 8000 - ROUTING_OUTPUT_RESERVE);
    expect(fitted.trimmedMessages).toBe(0);
    expect(fitted.estimatedTokens).toBeGreaterThan(8000 - ROUTING_OUTPUT_RESERVE);
  });

  it('sends the trimmed messages to the 8k model end to end', async () => {
    let sentBody = null;
    global.fetch = vi.fn(async (_url, options) => {
      sentBody = JSON.parse(String(options.body));
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          choices: [{ message: { content: '<reply>ok</reply>' } }],
          usage: { total_tokens: 20 }
        })
      };
    });

    const messages = tier3Messages();
    const result = await callGroqAPIWithChain(messages, CHAIN, 12000, 'general');

    expect(result.model).toBe(EIGHT_K);
    expect(sentBody.model).toBe(EIGHT_K);
    expect(sentBody.messages.length).toBeLessThan(messages.length);
    expect(estimateMessagesTokens(sentBody.messages)).toBeLessThanOrEqual(8000 - ROUTING_OUTPUT_RESERVE);
  });
});
