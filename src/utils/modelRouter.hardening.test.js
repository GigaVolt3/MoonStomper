import { describe, it, expect, vi, afterEach } from 'vitest';

let activeKeys = [];

vi.mock('../database/memoryDb.js', () => ({
  getActiveKeys: () => activeKeys,
  getModelPerformanceScores: () => [],
  incrementKeyUsage: () => {},
  incrementKeyTokens: () => {},
  incrementRequestsServed: () => {},
  disableKeyAutomatically: (...args) => disableKeyAutomatically(...args),
  incrementDailyModelUsage: () => {},
}));
vi.mock('../database/db.js', () => ({ getGuildConfig: () => null }));

const disableKeyAutomatically = vi.fn();

const { classifyGroqError, callGroqAPIWithChain } = await import('./modelRouter.js');

describe('classifyGroqError (PRJ-62)', () => {
  it('flags rate limits', () => {
    expect(classifyGroqError('Groq API returned HTTP 429: Too Many Requests').isRateLimit).toBe(true);
    expect(classifyGroqError('request hit a rate limit').isRateLimit).toBe(true);
    expect(classifyGroqError('HTTP 500: boom').isRateLimit).toBe(false);
  });

  it('flags unauthorized including the invalid-api-key phrasing the streaming copy used to miss', () => {
    expect(classifyGroqError('Groq API returned HTTP 401: Unauthorized').isUnauthorized).toBe(true);
    expect(classifyGroqError('invalid api key').isUnauthorized).toBe(true);
    expect(classifyGroqError('HTTP 403: Access Denied').isUnauthorized).toBe(false);
  });

  it('flags forbidden and blocked, the cases only one old copy knew about', () => {
    const forbidden = classifyGroqError('HTTP 403: Forbidden');
    expect(forbidden.isForbidden).toBe(true);
    expect(forbidden.isBlocked).toBe(true);

    const blocked = classifyGroqError('this account is blocked from that model, permission denied');
    expect(blocked.isForbidden).toBe(false);
    expect(blocked.isBlocked).toBe(true);
  });

  it('recognises every TCP phrase the copies disagreed over', () => {
    for (const phrase of ['tcp connect error', 'connection timed out', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET was thrown', 'fetch failed']) {
      expect(classifyGroqError(phrase).isTcpError).toBe(true);
    }
    expect(classifyGroqError('HTTP 500: server error').isTcpError).toBe(false);
  });

  it('flags nothing for a benign error', () => {
    const flags = classifyGroqError('HTTP 500: Internal Server Error');
    expect(flags.isRateLimit).toBe(false);
    expect(flags.isUnauthorized).toBe(false);
    expect(flags.isForbidden).toBe(false);
    expect(flags.isBlocked).toBe(false);
    expect(flags.isTcpError).toBe(false);
  });
});

describe('shared classifier wiring through the gateway (PRJ-62)', () => {
  const realFetch = global.fetch;

  afterEach(() => {
    global.fetch = realFetch;
    vi.restoreAllMocks();
    delete process.env.GROQ_API_KEY;
    activeKeys = [];
    disableKeyAutomatically.mockClear();
  });

  function stubFetchFailure({ status, text }) {
    global.fetch = vi.fn(async () => ({
      ok: false,
      status,
      headers: { get: () => null },
      text: async () => text,
    }));
  }

  async function attempt() {
    return callGroqAPIWithChain(
      [{ role: 'user', content: 'hi' }],
      ['openai/gpt-oss-20b'],
      10,
      'general'
    );
  }

  it('disables a contributed key on 401', async () => {
    delete process.env.GROQ_API_KEY;
    activeKeys = [{ key_id: 'CONTRIB_401', api_key: 'gsk_contrib', owner_username: 'alice' }];
    stubFetchFailure({ status: 401, text: 'Unauthorized' });

    await expect(attempt()).rejects.toThrow(/401/);
    expect(disableKeyAutomatically).toHaveBeenCalledTimes(1);
    expect(disableKeyAutomatically).toHaveBeenCalledWith('CONTRIB_401');
  });

  it('does not disable the key on a 403 block', async () => {
    delete process.env.GROQ_API_KEY;
    activeKeys = [{ key_id: 'CONTRIB_403', api_key: 'gsk_contrib', owner_username: 'bob' }];
    stubFetchFailure({ status: 403, text: 'Access Denied' });

    await expect(attempt()).rejects.toThrow(/403/);
    expect(disableKeyAutomatically).not.toHaveBeenCalled();
  });

  it('does not penalise or disable the key on a TCP-level failure', async () => {
    delete process.env.GROQ_API_KEY;
    activeKeys = [{ key_id: 'CONTRIB_TCP', api_key: 'gsk_contrib', owner_username: 'carol' }];
    global.fetch = vi.fn(async () => {
      throw new Error('fetch failed');
    });

    await expect(attempt()).rejects.toThrow(/fetch failed/i);
    expect(disableKeyAutomatically).not.toHaveBeenCalled();
  });
});
