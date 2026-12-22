import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../database/memoryDb.js', () => ({
  getActiveKeys: () => [
    { key_id: 'K1', api_key: 'gsk_k1', owner_username: 'owner1', owner_id: 'owner1' },
    { key_id: 'K2', api_key: 'gsk_k2', owner_username: 'owner2', owner_id: 'owner2' },
  ],
  getModelPerformanceScores: () => [],
  incrementKeyUsage: () => {},
  incrementKeyTokens: () => {},
  incrementRequestsServed: () => {},
  disableKeyAutomatically: () => {},
  incrementDailyModelUsage: () => {},
  getDailyModelUsage: () => ({}),
}));
vi.mock('../database/db.js', () => ({ getGuildConfig: () => null }));

const {
  callGroqAPIWithChain,
  callGroqAPIWithChainStreaming,
  rateLimitWaitMs,
  getTokensUsed,
  getKeyModelTokensUsed,
  isKeyModelNearLimit,
  recordTokenUsage,
  recordKeyModelTokenUsage,
} = await import('./modelRouter.js');

const saturateModelForAllKeys = (model) => {
  recordTokenUsage(model, 5000);
  recordKeyModelTokenUsage('K1', model, 5000);
  recordKeyModelTokenUsage('K2', model, 5000);
};

const ok = (content = 'ok', remaining = '1000') =>
  new Response(JSON.stringify({
    choices: [{ message: { content } }],
    usage: { total_tokens: 10 },
  }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-ratelimit-remaining-tokens': remaining },
  });

const headersOf = (map) => ({ get: (name) => map[name.toLowerCase()] ?? null });

describe('rateLimitWaitMs date and requests-reset forms (AI-11)', () => {
  it('parses an HTTP-date Retry-After', () => {
    const wait = rateLimitWaitMs(headersOf({ 'retry-after': new Date(Date.now() + 30000).toUTCString() }));
    expect(wait).toBeGreaterThan(20000);
    expect(wait).toBeLessThanOrEqual(30000);
  });

  it('falls back to x-ratelimit-reset-requests', () => {
    expect(rateLimitWaitMs(headersOf({ 'x-ratelimit-reset-requests': '7s' }))).toBe(7000);
  });
});

describe('chain token accounting (AI-11/AI-24/AI-26)', () => {
  const realFetch = global.fetch;
  beforeEach(() => { process.env.GROQ_API_KEY = ''; });
  afterEach(() => { global.fetch = realFetch; vi.restoreAllMocks(); });

  it('refunds estimated tokens when the HTTP call fails', async () => {
    global.fetch = vi.fn(async () => new Response('rate limited', {
      status: 429,
      headers: { 'x-ratelimit-reset-tokens': '1ms' },
    }));

    await expect(callGroqAPIWithChain(
      [{ role: 'user', content: 'hello' }], ['test/refund-a'], 4000, 'general'
    )).rejects.toThrow(/exhausted/);

    expect(getTokensUsed('test/refund-a')).toBe(0);
  });

  it('keeps one key remainingTokens=0 from poisoning the model for other keys', async () => {
    const usedAuth = [];
    global.fetch = vi.fn(async (_url, init) => {
      usedAuth.push(init.headers.Authorization);
      return ok('first answer', '0');
    });

    const first = await callGroqAPIWithChain(
      [{ role: 'user', content: 'hello' }], ['test/poison'], 100, 'general'
    );
    expect(first.content).toBe('first answer');
    expect(usedAuth[0]).toContain('gsk_k1');
    // Per-key tracker for K1 is saturated, the global one is not.
    expect(isKeyModelNearLimit('K1', 'test/poison')).toBe(true);
    expect(isKeyModelNearLimit('K2', 'test/poison')).toBe(false);
    expect(getTokensUsed('test/poison')).toBeLessThan(4800);
    expect(getKeyModelTokensUsed('K1', 'test/poison')).toBeGreaterThanOrEqual(4800);
  });

  it('honours excludeKeyIds so a follow-up pass cannot reuse an earlier key', async () => {
    const usedAuth = [];
    global.fetch = vi.fn(async (_url, init) => {
      usedAuth.push(init.headers.Authorization);
      return ok('second pass');
    });

    const res = await callGroqAPIWithChain(
      [{ role: 'user', content: 'hello' }], ['test/excl'], 10, 'general', null, null, 1200,
      { excludeKeyIds: ['K1'] }
    );
    expect(res.keyId).toBe('K2');
    expect(usedAuth).toEqual(['Bearer gsk_k2']);
  });

  it('skips a model whose TPM cannot fit system+last without calling it', async () => {
    const calledModels = [];
    global.fetch = vi.fn(async (_url, init) => {
      calledModels.push(JSON.parse(init.body).model);
      return ok('big answer');
    });
    const messages = [
      { role: 'system', content: 'S'.repeat(40000) },
      { role: 'user', content: 'U'.repeat(40000) },
    ];

    const res = await callGroqAPIWithChain(messages, ['test/tiny', 'groq/compound'], 10, 'general');
    expect(res.model).toBe('groq/compound');
    expect(calledModels).toEqual(['groq/compound']);
  });

  it('calls a near-limit model as last resort after the healthy model fails (AI-11 regression)', async () => {
    saturateModelForAllKeys('test/b-near2');
    const calledModels = [];
    global.fetch = vi.fn(async (_url, init) => {
      const model = JSON.parse(init.body).model;
      calledModels.push(model);
      if (model === 'test/a-fail2') {
        return new Response('rate limited', { status: 429, headers: { 'x-ratelimit-reset-tokens': '1ms' } });
      }
      return ok('rescued by near-limit B');
    });

    const res = await callGroqAPIWithChain(
      [{ role: 'user', content: 'hello' }], ['test/a-fail2', 'test/b-near2'], 10, 'general'
    );
    expect(res.model).toBe('test/b-near2');
    expect(res.content).toBe('rescued by near-limit B');
    expect(calledModels).toContain('test/b-near2');
  });

  it('still sends a request when every model is near limit (AI-11 regression)', async () => {
    saturateModelForAllKeys('test/all-near-a');
    saturateModelForAllKeys('test/all-near-b');
    let calls = 0;
    global.fetch = vi.fn(async () => { calls++; return ok('best remaining answer'); });

    const res = await callGroqAPIWithChain(
      [{ role: 'user', content: 'hello' }], ['test/all-near-a', 'test/all-near-b'], 10, 'general'
    );
    expect(calls).toBeGreaterThan(0);
    expect(res.content).toBe('best remaining answer');
  });

  it('does not refund tokens for a 200 with empty content (provider spent them)', async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: '' } }],
      usage: { total_tokens: 3000 },
    }), { status: 200, headers: { 'content-type': 'application/json' } }));

    await expect(callGroqAPIWithChain(
      [{ role: 'user', content: 'hello' }], ['test/empty200'], 3000, 'general'
    )).rejects.toThrow(/exhausted/);

    // Both keys were tried and Groq spent the tokens each time: no refund.
    expect(getTokensUsed('test/empty200')).toBe(6000);
  });
});

describe('streaming chain (AI-12)', () => {
  const realFetch = global.fetch;
  beforeEach(() => { process.env.GROQ_API_KEY = ''; });
  afterEach(() => { global.fetch = realFetch; vi.restoreAllMocks(); });

  it('puts compound first for SEARCH, requests usage, and reconciles actual tokens', async () => {
    const bodies = [];
    global.fetch = vi.fn(async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}\n`,
        `data: ${JSON.stringify({ choices: [], usage: { total_tokens: 777 } })}\n`,
        'data: [DONE]\n',
      ].join('');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });

    const chunks = [];
    const res = await callGroqAPIWithChainStreaming(
      [
        { role: 'system', content: 'Routing: SEARCH' },
        { role: 'user', content: 'latest news?' },
      ],
      (d) => chunks.push(d),
      ['openai/gpt-oss-20b', 'groq/compound'],
      100,
      'general'
    );

    expect(bodies[0].model).toBe('groq/compound');
    expect(bodies[0].stream_options).toEqual({ include_usage: true });
    expect(res.actualTokens).toBe(777);
    expect(chunks.join('')).toBe('hi');
  });

  it('calls a near-limit model as last resort after the healthy model fails (AI-12 regression)', async () => {
    saturateModelForAllKeys('test/s-b-near');
    const calledModels = [];
    global.fetch = vi.fn(async (_url, init) => {
      const model = JSON.parse(init.body).model;
      calledModels.push(model);
      if (model === 'test/s-a-fail') {
        return new Response('rate limited', { status: 429, headers: { 'x-ratelimit-reset-tokens': '1ms' } });
      }
      const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: 'streamed B' } }] })}\n`;
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });

    const res = await callGroqAPIWithChainStreaming(
      [{ role: 'user', content: 'hello' }],
      () => {},
      ['test/s-a-fail', 'test/s-b-near'],
      10,
      'general'
    );
    expect(res.model).toBe('test/s-b-near');
    expect(res.content).toContain('streamed B');
    expect(calledModels).toContain('test/s-b-near');
  });
});
