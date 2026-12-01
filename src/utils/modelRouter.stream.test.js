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

const { callGroqAPIWithChainStreaming } = await import('./modelRouter.js');

const enc = new TextEncoder();
const sse = (text) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;

function streamingResponse(chunks, failWith = null) {
  let i = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (i < chunks.length) {
        controller.enqueue(enc.encode(chunks[i++]));
      } else if (failWith) {
        controller.error(new Error(failWith));
      } else {
        controller.close();
      }
    }
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const RETRY_DELTAS = ['<should_reply>true</should_reply>', '<reply>FINAL</reply>'];
const RETRY_TEXT = RETRY_DELTAS.join('');
const CHAIN = ['openai/gpt-oss-20b', 'qwen/qwen3.6-27b'];

describe('streaming failover is atomic (PRJ-32 #2)', () => {
  const realFetch = global.fetch;
  beforeEach(() => { process.env.GROQ_API_KEY = 'gsk_test_stream_reset'; });
  afterEach(() => { global.fetch = realFetch; vi.restoreAllMocks(); });

  it('emits only the retry model text when the first stream dies after 2 chunks', async () => {
    let call = 0;
    global.fetch = vi.fn(async () => {
      call++;
      if (call === 1) {
        return streamingResponse([sse('AAA'), sse('BBB')], 'provider dropped mid-stream');
      }
      return streamingResponse(RETRY_DELTAS.map(sse));
    });

    const seen = [];
    const receivedBeforeCommit = [];
    const result = await callGroqAPIWithChainStreaming(
      [{ role: 'user', content: 'hello' }],
      (delta) => {

        receivedBeforeCommit.push(delta);
        seen.push(delta);
      },
      CHAIN,
      100
    );

    expect(call).toBe(2);

    expect(seen).toEqual(RETRY_DELTAS);
    expect(seen.join('')).toBe(RETRY_TEXT);
    expect(seen.join('')).not.toContain('AAA');
    expect(receivedBeforeCommit.join('')).toBe(RETRY_TEXT);

    expect(result.content).toBe(RETRY_TEXT);
    expect(result.content).not.toContain('AAA');
  });

  it('emits only the retry text when failover happens before any chunk was emitted', async () => {
    let call = 0;
    global.fetch = vi.fn(async () => {
      call++;
      if (call === 1) return streamingResponse([], 'connection reset before first token');
      return streamingResponse(RETRY_DELTAS.map(sse));
    });

    const seen = [];
    const result = await callGroqAPIWithChainStreaming(
      [{ role: 'user', content: 'hello' }],
      (delta) => seen.push(delta),
      CHAIN,
      100
    );

    expect(call).toBe(2);
    expect(seen).toEqual(RETRY_DELTAS);
    expect(result.content).toBe(RETRY_TEXT);
  });

  it('never emits a failed attempt even without a reset hook', async () => {
    let call = 0;
    global.fetch = vi.fn(async () => {
      call++;
      if (call === 1) return streamingResponse([sse('PARTIAL')], 'provider dropped mid-stream');
      return streamingResponse(RETRY_DELTAS.map(sse));
    });

    const seen = [];
    const result = await callGroqAPIWithChainStreaming(
      [{ role: 'user', content: 'hello' }],
      (delta) => seen.push(delta),
      CHAIN,
      100
    );

    expect(call).toBe(2);
    expect(seen).toEqual(RETRY_DELTAS);
    expect(result.content).toBe(RETRY_TEXT);
  });
});
