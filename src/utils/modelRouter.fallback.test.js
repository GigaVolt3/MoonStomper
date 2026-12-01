/**
 * PRJ-30 — model fallback/retry chain.
 *
 * Drives the REAL callGroqAPIWithChain in src/utils/modelRouter.js with a fake
 * global fetch. Only the key pool / performance-score inputs are stubbed (they
 * read the repo DB and the admin contribution table), so the rotation order,
 * near-limit skip, last-resort pass and exhausted error are production code.
 * Nothing here touches the network.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../database/memoryDb.js', () => ({
  getActiveKeys: () => [],
  getModelPerformanceScores: () => [],
  incrementKeyUsage: () => {},
  incrementKeyTokens: () => {},
  incrementRequestsServed: () => {},
  disableKeyAutomatically: () => {},
  incrementDailyModelUsage: () => {},
}));

vi.mock('../database/db.js', () => ({
  getGuildConfig: () => null,
}));

process.env.GROQ_API_KEY = 'gsk_prj30_chain_test_key';

const { callGroqAPIWithChain, recordTokenUsage } = await import('./modelRouter.js');

const messages = [{ role: 'user', content: 'hello' }];

const ok = (content, totalTokens = 42) =>
  new Response(JSON.stringify({
    choices: [{ message: { content } }],
    usage: { total_tokens: totalTokens },
  }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-ratelimit-remaining-tokens': '1000' },
  });



const rateLimited = () =>
  new Response('rate limit exceeded', {
    status: 429,
    headers: { 'x-ratelimit-reset-tokens': '1ms' },
  });

let calls;
let handler;

beforeEach(() => {
  calls = [];
  handler = () => ok('default');
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const model = JSON.parse(init.body).model;
    calls.push(model);
    expect(String(url)).toContain('/chat/completions');
    return handler(model, calls.length);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('callGroqAPIWithChain fallback', () => {
  it('falls through from a rate-limited model to the next in the chain', async () => {
    handler = (model) => (model === 'test/alpha' ? rateLimited() : ok('beta says hi'));

    const res = await callGroqAPIWithChain(messages, ['test/alpha', 'test/beta']);

    expect(calls).toEqual(['test/alpha', 'test/beta']);
    expect(res.model).toBe('test/beta');
    expect(res.content).toBe('beta says hi');
    expect(res.actualTokens).toBe(42);
    expect(res.keyId).toBe('DEFAULT');
  });

  it('tries every model exactly once, in order, when all are rate limited', async () => {
    handler = () => rateLimited();

    await expect(
      callGroqAPIWithChain(messages, ['test/alpha', 'test/beta', 'test/gamma'])
    ).rejects.toThrow(
      /All models and API keys in rotation exhausted\. Last error: Groq API returned HTTP 429: rate limit exceeded/
    );

    expect(calls).toEqual(['test/alpha', 'test/beta', 'test/gamma']);
  });

  it('stops immediately when the caller aborts, without trying the next model', async () => {
    handler = () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    };

    await expect(
      callGroqAPIWithChain(messages, ['test/alpha', 'test/beta'])
    ).rejects.toThrow('aborted');

    expect(calls).toEqual(['test/alpha']);
  });

  it('skips a model already near its TPM limit and uses it only as last resort', async () => {

    recordTokenUsage('test/near', 5000);
    handler = (model) => (model === 'test/fresh' ? rateLimited() : ok('rescued by near-limit model'));

    const res = await callGroqAPIWithChain(messages, ['test/near', 'test/fresh']);



    expect(calls).toEqual(['test/fresh', 'test/near']);
    expect(res.model).toBe('test/near');
    expect(res.content).toBe('rescued by near-limit model');
  });

  it('rotates models on a 401 from the default key instead of disabling auth', async () => {


    handler = (model) => (model === 'test/alpha'
      ? new Response('unauthorized', { status: 401, headers: { 'x-ratelimit-reset-tokens': '1ms' } })
      : ok('beta survived'));

    const res = await callGroqAPIWithChain(messages, ['test/alpha', 'test/beta']);

    expect(calls).toEqual(['test/alpha', 'test/beta']);
    expect(res.model).toBe('test/beta');
  });

  it('surfaces the configured-keys precondition instead of calling fetch', async () => {
    const saved = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = '';
    try {
      await expect(callGroqAPIWithChain(messages, ['test/alpha']))
        .rejects.toThrow('No Groq API Keys are configured');
      expect(calls).toEqual([]);
    } finally {
      process.env.GROQ_API_KEY = saved;
    }
  });
});
