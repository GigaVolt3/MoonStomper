import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let activeKeys = [];

vi.mock('../database/memoryDb.js', () => ({
  getActiveKeys: () => activeKeys,
  getModelPerformanceScores: () => [],
  incrementKeyUsage: (...args) => incrementKeyUsage(...args),
  incrementKeyTokens: (...args) => incrementKeyTokens(...args),
  incrementRequestsServed: () => {},
  disableKeyAutomatically: () => {},
  incrementDailyModelUsage: () => {},
}));
vi.mock('../database/db.js', () => ({ getGuildConfig: () => null }));
vi.mock('../database/turso.js', () => ({
  // costOf() reads prices through this layer; mocked so the test never
  // touches a real database.
  memoryAll: async () => [
    { model_id: 'groq/db-priced', price_input_per_m: 0.1, price_output_per_m: 0.4 },
  ],
}));

const incrementKeyUsage = vi.fn();
const incrementKeyTokens = vi.fn();

const {
  recordReservedKeyUsage,
  getReservedKeyUsage,
  resetReservedKeyUsage,
  registerModelPrices,
  costOf,
  callGroqAPIWithChain,
} = await import('./modelRouter.js');

describe('reserved-key usage ledger (PRJ-60)', () => {
  beforeEach(() => {
    resetReservedKeyUsage();
  });

  it('records requests and tokens under the reserved id', () => {
    recordReservedKeyUsage('DEFAULT', 500);
    recordReservedKeyUsage('DEFAULT', 300);

    const usage = getReservedKeyUsage('DEFAULT');
    expect(usage.requests).toBe(2);
    expect(usage.tokens).toBe(800);
    expect(usage.lastUsedMs).toBeGreaterThan(0);
  });

  it('falls back to the DEFAULT id when none is given', () => {
    recordReservedKeyUsage(null, 10);
    expect(getReservedKeyUsage('DEFAULT').tokens).toBe(10);
  });

  it('returns null for an unknown id, and lists all entries when none is given', () => {
    expect(getReservedKeyUsage('NOPE')).toBeNull();

    recordReservedKeyUsage('DEFAULT', 5);
    const all = getReservedKeyUsage();
    expect(all.map((entry) => entry.id)).toEqual(['DEFAULT']);
    expect(all[0].tokens).toBe(5);
  });
});

describe('costOf (PRJ-60)', () => {
  it('computes USD from the stored catalog prices on first use (lazy refresh path)', async () => {
    // pricesLoadedAt starts at 0, so this call refreshes from the mocked
    // turso layer — the same path production takes on a cold process.
    const usd = await costOf('groq/db-priced', 500_000, 250_000);
    expect(usd).toBe(0.15);
  });

  it('computes from registered prices without another database read', async () => {
    registerModelPrices([{ modelId: 'openai/gpt-oss-20b', inputPerM: 0.075, outputPerM: 0.3 }]);

    expect(await costOf('openai/gpt-oss-20b', 1_000_000, 1_000_000)).toBe(0.375);
    expect(await costOf('openai/gpt-oss-20b', 0, 0)).toBe(0);
  });

  it('returns null for an unknown model — it never guesses a price', async () => {
    expect(await costOf('groq/unpriced-model', 1000, 1000)).toBeNull();
  });

  it('returns null when the stored price is not a finite number', async () => {
    registerModelPrices([{ modelId: 'groq/bad-price', inputPerM: null, outputPerM: 0.2 }]);
    expect(await costOf('groq/bad-price', 1000, 1000)).toBeNull();
  });
});

describe('default-key accounting through the gateway (PRJ-60)', () => {
  const realFetch = global.fetch;

  afterEach(() => {
    global.fetch = realFetch;
    vi.restoreAllMocks();
    delete process.env.GROQ_API_KEY;
    activeKeys = [];
    resetReservedKeyUsage();
  });

  function stubFetch(content = 'ok', totalTokens = 123) {
    global.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        choices: [{ message: { content } }],
        usage: { total_tokens: totalTokens },
      }),
    }));
  }

  it('records the default/env key under the reserved DEFAULT id, not in contributed_keys', async () => {
    process.env.GROQ_API_KEY = 'gsk_test_default';
    resetReservedKeyUsage();
    incrementKeyUsage.mockClear();
    incrementKeyTokens.mockClear();
    stubFetch();

    const result = await callGroqAPIWithChain(
      [{ role: 'user', content: 'hi' }],
      ['openai/gpt-oss-20b'],
      10,
      'general'
    );

    expect(result.content).toBe('ok');

    const usage = getReservedKeyUsage('DEFAULT');
    expect(usage.requests).toBe(1);
    expect(usage.tokens).toBe(123);

    expect(incrementKeyUsage).not.toHaveBeenCalled();
    expect(incrementKeyTokens).not.toHaveBeenCalled();
  });

  it('still records contributed keys through memoryDb and leaves the reserved ledger empty', async () => {
    delete process.env.GROQ_API_KEY;
    activeKeys = [{ key_id: 'CONTRIB_1', api_key: 'gsk_contrib', owner_username: 'alice' }];
    resetReservedKeyUsage();
    incrementKeyUsage.mockClear();
    incrementKeyTokens.mockClear();
    stubFetch('contrib ok', 456);

    const result = await callGroqAPIWithChain(
      [{ role: 'user', content: 'hi' }],
      ['openai/gpt-oss-20b'],
      10,
      'general'
    );

    expect(result.content).toBe('contrib ok');

    expect(getReservedKeyUsage()).toEqual([]);
    expect(incrementKeyUsage).toHaveBeenCalled();
    expect(incrementKeyTokens).toHaveBeenCalled();
  });
});
