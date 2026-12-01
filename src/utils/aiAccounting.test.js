import { describe, it, expect, vi, afterEach } from 'vitest';

const incrementDailyModelUsage = vi.fn();

vi.mock('../database/memoryDb.js', () => ({
  getActiveKeys: () => [],
  getModelPerformanceScores: () => [],
  incrementKeyUsage: () => {},
  incrementKeyTokens: () => {},
  incrementRequestsServed: () => {},
  disableKeyAutomatically: () => {},
  incrementDailyModelUsage: (...args) => incrementDailyModelUsage(...args),
  getDailyModelUsage: () => ({}),
  getImageDescription: () => null,
  saveImageDescription: () => {},
}));
vi.mock('../database/db.js', () => ({ getGuildConfig: () => null }));

const { analyzeMessageIntent, judgeMessageTrigger } = await import('./messageClassifier.js');
const { runCriticPass, runDebateMode, getCriticModel } = await import('./criticPasses.js');

const realFetch = global.fetch;

function stubFetch(responder) {
  global.fetch = vi.fn(async (input, init = {}) => {
    const out = typeof responder === 'function' ? responder({ input, init }) : { content: responder };
    if (out instanceof Response) return out;
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ choices: [{ message: { content: out.content } }] }),
    };
  });
}

const pool = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: `K${i + 1}`, key: `gsk_${i + 1}`, owner: `o${i + 1}`, isDefault: i === 0 }));

describe('per-site daily usage accounting (PRJ-61)', () => {
  afterEach(() => {
    global.fetch = realFetch;
    vi.restoreAllMocks();
    incrementDailyModelUsage.mockClear();
    delete process.env.GROQ_API_KEY;
  });

  it('records the intent analyzer call', async () => {
    stubFetch('{"needs_context": true}');
    await analyzeMessageIntent('hello there bot', 'gsk_x');
    expect(incrementDailyModelUsage).toHaveBeenCalledWith('openai/gpt-oss-20b');
  });

  it('records the reply/ignore judge call', async () => {
    stubFetch('REPLY');
    const verdict = await judgeMessageTrigger({ author: 'player', content: 'hi bot' }, [], pool(1));
    expect(verdict).toBe('REPLY');
    expect(incrementDailyModelUsage).toHaveBeenCalledWith('openai/gpt-oss-20b');
  });

  it('records the critic pass under its critic model', async () => {
    stubFetch('OK');
    await runCriticPass('draft reply', 'user prompt', 'brief context', 'gsk_x');
    expect(incrementDailyModelUsage).toHaveBeenCalledWith(getCriticModel());
  });

  it('records the debate judge call on top of the two gateway candidate calls', async () => {
    let call = 0;
    stubFetch(() => {
      call++;
      if (call <= 2) return { content: 'eval-candidate' };
      return { content: '<pick>A</pick>\n<critique>OK</critique>' };
    });

    const result = await runDebateMode(
      [{ role: 'user', content: 'eval question' }],
      pool(3),
      ['openai/gpt-oss-20b', 'qwen/qwen3.6-27b', 'openai/gpt-oss-120b'],
      20,
      'general'
    );

    expect(result.content).toBe('eval-candidate');
    // Two candidates go through executeRequest, which the gateway already
    // records. The third call is the direct judge fetch this card added:
    // without it the count would be 2.
    expect(incrementDailyModelUsage).toHaveBeenCalledTimes(3);
    expect(incrementDailyModelUsage).toHaveBeenCalledWith(getCriticModel());
  });

  it('records the whisper transcription under the model that served it', async () => {
    process.env.GROQ_API_KEY = 'gsk_test_audio';
    global.fetch = vi.fn(async (_input, init = {}) => {
      if (init.body instanceof FormData) {
        return { ok: true, status: 200, json: async () => ({ text: 'transcribed words' }) };
      }
      return { ok: true, status: 200, headers: { get: () => '2048' }, arrayBuffer: async () => new ArrayBuffer(2048) };
    });

    const { transcribeAudio } = await import('./mediaHandlers.js');
    const { AUDIO_MODEL } = await import('./modelRouter.js');
    const text = await transcribeAudio('https://example.test/audio.ogg', 'audio/ogg');

    expect(text).toBe('transcribed words');
    expect(incrementDailyModelUsage).toHaveBeenCalledWith(AUDIO_MODEL);
  });
});
