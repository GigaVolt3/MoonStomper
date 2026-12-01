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

const { readJsonWithDeadline, readTextWithDeadline, executeRequest, callGroqAPIWithChain, callGroqAPIWithFallback, requestSemaphore } = await import('./modelRouter.js');

describe('body read deadlines (PRJ-35 #2)', () => {
  const realFetch = global.fetch;
  beforeEach(() => { process.env.GROQ_API_KEY = 'gsk_test_body_deadline'; });
  afterEach(() => { global.fetch = realFetch; vi.restoreAllMocks(); });

  it('rejects when the provider sends headers and never finishes the JSON body', async () => {
    const response = {
      json: () => new Promise(() => {}),
      body: { cancel: vi.fn() }
    };
    const started = Date.now();
    await expect(readJsonWithDeadline(response, 30)).rejects.toThrow(/timed out after 30ms/);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(response.body.cancel).toHaveBeenCalledTimes(1);
  });

  it('rejects when the error-path text body stalls', async () => {
    await expect(readTextWithDeadline({ text: () => new Promise(() => {}) }, 30))
      .rejects.toThrow(/timed out after 30ms/);
  });

  it('resolves normally when the body arrives before the deadline', async () => {
    await expect(readJsonWithDeadline({ json: async () => ({ ok: 1 }) }, 1000)).resolves.toEqual({ ok: 1 });
  });

  it('executeRequest rejects inside the deadline when headers arrive but the body stalls, and frees the semaphore', async () => {
    const baseline = requestSemaphore.current;
    const stalled = {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: () => new Promise(() => {}),
      body: { cancel: vi.fn() }
    };
    global.fetch = vi.fn(async () => stalled);

    const started = Date.now();
    await expect(executeRequest(
      [{ role: 'user', content: 'hi' }],
      'openai/gpt-oss-20b',
      'gsk_test_body_stall',
      10,
      null,
      1200,
      40
    )).rejects.toThrow(/timed out after 40ms/);

    expect(Date.now() - started).toBeLessThan(2000);
    expect(stalled.body.cancel).toHaveBeenCalledTimes(1);

    expect(requestSemaphore.current).toBe(baseline);
  });

  it('executeRequest succeeds on a fast body and frees the semaphore', async () => {
    const baseline = requestSemaphore.current;
    global.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ choices: [{ message: { content: 'fast body' } }] })
    }));

    const result = await executeRequest(
      [{ role: 'user', content: 'hi' }],
      'openai/gpt-oss-20b',
      'gsk_test_body_fast',
      10,
      null,
      1200,
      1000
    );

    expect(result.content).toBe('fast body');
    expect(requestSemaphore.current).toBe(baseline);
  });
});

describe('reasoning/content separation (PRJ-35 #3)', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; vi.restoreAllMocks(); });

  const reasoningResponse = () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({
      choices: [{ message: { content: 'CLEAN CONTENT', reasoning_content: 'SECRET CHAIN OF THOUGHT' } }],
      usage: { total_tokens: 12 }
    })
  });

  it('returns reasoning in its own field and leaves content clean', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        choices: [{ message: { content: '<reply>Hello</reply>', reasoning: 'SECRET CHAIN OF THOUGHT' } }],
        usage: { total_tokens: 12 }
      })
    }));

    const result = await executeRequest(
      [{ role: 'user', content: 'hi' }],
      'openai/gpt-oss-20b',
      'gsk_test_reasoning',
      10
    );

    expect(result.content).toBe('<reply>Hello</reply>');
    expect(result.content).not.toContain('SECRET CHAIN OF THOUGHT');
    expect(result.reasoning).toBe('SECRET CHAIN OF THOUGHT');
    expect(result.originalContent).toBe('<reply>Hello</reply>');
  });

  it('still rejects a response whose content is empty', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ choices: [{ message: { content: '', reasoning: 'only reasoning' } }] })
    }));

    await expect(executeRequest([{ role: 'user', content: 'hi' }], 'openai/gpt-oss-20b', 'gsk_test_reasoning', 10))
      .rejects.toThrow(/empty or missing content/);
  });

  it('callGroqAPIWithChain returns clean content and reasoning separately', async () => {
    process.env.GROQ_API_KEY = 'gsk_test_reasoning_chain';
    global.fetch = vi.fn(async () => reasoningResponse());

    const result = await callGroqAPIWithChain(
      [{ role: 'user', content: 'hi' }],
      ['openai/gpt-oss-20b'],
      10
    );

    expect(result.content).toBe('CLEAN CONTENT');
    expect(result.originalContent).toBe('CLEAN CONTENT');
    expect(result.content).not.toContain('SECRET CHAIN OF THOUGHT');
    expect(result.reasoning).toBe('SECRET CHAIN OF THOUGHT');
  });

  it('callGroqAPIWithFallback returns a clean string only', async () => {
    process.env.GROQ_API_KEY = 'gsk_test_reasoning_fallback';
    global.fetch = vi.fn(async () => reasoningResponse());

    const text = await callGroqAPIWithFallback(
      [{ role: 'user', content: 'hi' }],
      'openai/gpt-oss-20b',
      'qwen/qwen3.6-27b',
      10
    );

    expect(text).toBe('CLEAN CONTENT');
    expect(text).not.toContain('SECRET CHAIN OF THOUGHT');
  });
});
