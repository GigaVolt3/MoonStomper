import { describe, it, expect, vi } from 'vitest';
import zlib from 'node:zlib';
import { createCompression } from './compression.js';

function makeRes() {
  const headers = new Map();
  const chunks = [];
  const res = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    getHeader: (n) => headers.get(String(n).toLowerCase()) ?? undefined,
    setHeader: (n, v) => headers.set(String(n).toLowerCase(), v),
    removeHeader: (n) => headers.delete(String(n).toLowerCase()),
    write: (c) => { chunks.push(Buffer.from(c)); return true; },
    end: () => { res.writableEnded = true; },
    once: () => {},
    destroy: vi.fn(),
    on: vi.fn()
  };
  return { res, headers, chunks };
}

function decompress(buf, encoding) {
  if (encoding === 'br') return zlib.brotliDecompressSync(buf);
  if (encoding === 'gzip') return zlib.gunzipSync(buf);
  return buf;
}

describe('createCompression', () => {
  async function finished(res) {
    await vi.waitFor(() => expect(res.writableEnded).toBe(true));
  }

  it('compress with gzip when Accept-Encoding includes gzip', async () => {
    const { res, headers, chunks } = makeRes();
    const mw = createCompression();
    mw({ headers: { 'accept-encoding': 'gzip' } }, res, () => {});
    res.setHeader('content-type', 'application/json');
    res.write(JSON.stringify({ hello: 'world'.repeat(50) }));
    res.end();
    await finished(res);
    expect(headers.get('content-encoding')).toBe('gzip');
    const out = Buffer.concat(chunks);
    expect(decompress(out, 'gzip').toString()).toContain('hello');
  });

  it('uses Brotli when advertised', async () => {
    const { res, headers, chunks } = makeRes();
    const mw = createCompression();
    mw({ headers: { 'accept-encoding': 'br, gzip' } }, res, () => {});
    res.setHeader('content-type', 'text/css');
    res.write('body { color: red; }'.repeat(20));
    res.end();
    await finished(res);
    expect(headers.get('content-encoding')).toBe('br');
    expect(decompress(Buffer.concat(chunks), 'br').toString()).toContain('body');
  });

  it('skips when Accept-Encoding missing', () => {
    const { res, headers, chunks } = makeRes();
    const mw = createCompression();
    mw({ headers: {} }, res, () => {});
    res.setHeader('content-type', 'application/json');
    res.write('raw');
    res.end();
    expect(headers.get('content-encoding')).toBeUndefined();
    expect(Buffer.concat(chunks).toString()).toBe('raw');
  });

  it('skips SSE responses with Cache-Control: no-transform', () => {
    const { res, headers, chunks } = makeRes();
    const mw = createCompression();
    mw({ headers: { 'accept-encoding': 'br' } }, res, () => {});
    res.setHeader('content-type', 'text/event-stream');
    res.setHeader('cache-control', 'no-cache, no-transform');
    res.write('data: ping');
    res.end();
    expect(headers.get('content-encoding')).toBeUndefined();
    expect(Buffer.concat(chunks).toString()).toBe('data: ping');
  });

  it('honours an existing content-encoding', () => {
    const { res, headers, chunks } = makeRes();
    const mw = createCompression();
    mw({ headers: { 'accept-encoding': 'gzip' } }, res, () => {});
    res.setHeader('content-type', 'application/json');
    res.setHeader('content-encoding', 'identity');
    res.write('identity');
    res.end();
    expect(headers.get('content-encoding')).toBe('identity');
    expect(Buffer.concat(chunks).toString()).toBe('identity');
  });

  it('skips 204', () => {
    const { res, headers, chunks } = makeRes();
    const mw = createCompression();
    mw({ headers: { 'accept-encoding': 'gzip' } }, res, () => {});
    res.statusCode = 204;
    res.end();
    expect(headers.get('content-encoding')).toBeUndefined();
    expect(chunks.length).toBe(0);
  });
});

describe('large answers', () => {
  it('arrive complete at a slow reader without piling up listeners', async () => {
    const http = await import('node:http');
    const zlib = await import('node:zlib');
    const { createCompression } = await import('./compression.js');
    const line = `${'abc,def,'.repeat(100)}\n`;
    let mostListeners = 0;
    const server = http.createServer((req, res) => {
      createCompression()(req, res, async () => {
        res.setHeader('content-type', 'text/csv');
        for (let i = 0; i < 3000; i++) {
          const more = res.write(`${i}${line}`);
          mostListeners = Math.max(mostListeners, res.listenerCount('drain'));
          if (!more) await new Promise((resolve) => { res.once('drain', resolve); });
        }
        res.end('end');
      });
    });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    const body = await new Promise((resolve, reject) => {
      http.get({ port: server.address().port, host: '127.0.0.1', headers: { 'accept-encoding': 'gzip' } }, async (res) => {
        const chunks = [];
        for await (const chunk of res) {
          chunks.push(chunk);
          await new Promise((r) => { setTimeout(r, 1); });
        }
        resolve(zlib.gunzipSync(Buffer.concat(chunks)).toString());
      }).on('error', reject);
    });
    await new Promise((resolve) => { server.close(resolve); });
    expect(body.length).toBe(Array.from({ length: 3000 }, (_, i) => `${i}${line}`.length).reduce((a, b) => a + b, 0) + 3);
    expect(body.endsWith('end')).toBe(true);
    expect(mostListeners).toBeLessThan(5);
  });
});
