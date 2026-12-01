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
  async function settle() {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 10));
    }
  }

  it('compress with gzip when Accept-Encoding includes gzip', async () => {
    const { res, headers, chunks } = makeRes();
    const mw = createCompression();
    mw({ headers: { 'accept-encoding': 'gzip' } }, res, () => {});
    res.setHeader('content-type', 'application/json');
    res.write(JSON.stringify({ hello: 'world'.repeat(50) }));
    res.end();
    await settle();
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
    await settle();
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
