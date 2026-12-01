import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

let server;
let baseUrl;
let createApiRateLimiter;
let API_RATE_LIMIT_CONFIG;



beforeAll(async () => {
  delete process.env.TRUSTED_PROXY_HOPS;
  delete process.env.TRUSTED_CLIENT_IP_HEADER;
  delete process.env.TRUSTED_PROXY_IPS;
  process.env.JWT_SECRET ||= 'rate-limit-wiring-test-secret-0123456789';
  process.env.BOT_OWNER_ID ||= 'owner-1';
  ({ createApiRateLimiter, API_RATE_LIMIT_CONFIG } = await import('./server.js'));



  const app = express();
  app.set('trust proxy', 1);
  app.use('/api/', createApiRateLimiter());
  app.get('/api/ping', (_req, res) => res.json({ ok: true }));
  app.get('/api/beta/voice/ice', (_req, res) => res.json({ ok: true }));

  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}, 60000);

afterAll(async () => {
  await new Promise((r) => server.close(r));
});

const LIMIT = 500;

describe('production API limiter wiring', () => {
  it('applies the production window and limit', () => {
    expect(API_RATE_LIMIT_CONFIG.windowMs).toBe(15 * 60 * 1000);
    expect(API_RATE_LIMIT_CONFIG.limit).toBe(LIMIT);
    expect(API_RATE_LIMIT_CONFIG.standardHeaders).toBe('draft-7');
  });

  it('lets 500 requests through, then returns 429 with the production message', async () => {
    let allowed = 0;
    let limited = 0;
    let body = null;
    for (let i = 0; i < LIMIT + 1; i++) {
      const res = await fetch(`${baseUrl}/api/ping`, {
        headers: { 'X-Forwarded-For': '198.51.100.10' },
      });
      if (res.status === 429) {
        limited++;
        body = await res.json();
      } else {
        allowed++;
      }
    }
    expect(allowed).toBe(LIMIT);
    expect(limited).toBe(1);
    expect(body).toEqual(API_RATE_LIMIT_CONFIG.message);
  }, 60000);

  it('cannot be bypassed by forging the left side of X-Forwarded-For', async () => {



    let allowed = 0;
    let limited = 0;
    for (let i = 0; i < LIMIT + 1; i++) {
      const res = await fetch(`${baseUrl}/api/ping`, {
        headers: { 'X-Forwarded-For': `10.0.0.${i % 250}, 198.51.100.7` },
      });
      if (res.status === 429) limited++; else allowed++;
    }
    expect(allowed).toBe(LIMIT);
    expect(limited).toBe(1);


    const after = await fetch(`${baseUrl}/api/ping`, {
      headers: { 'X-Forwarded-For': '9.9.9.9, 198.51.100.7' },
    });
    expect(after.status).toBe(429);
  }, 60000);

  it('gives a different edge-appended client its own bucket', async () => {
    const fresh = await fetch(`${baseUrl}/api/ping`, {
      headers: { 'X-Forwarded-For': '198.51.100.8' },
    });
    expect(fresh.status).toBe(200);
  });

  it('skips /api/beta/voice because it has its own limiter', async () => {
    const res = await fetch(`${baseUrl}/api/beta/voice/ice`, {
      headers: { 'X-Forwarded-For': '198.51.100.7' },
    });
    expect(res.status).toBe(200);
  });

  it('server.js mounts the exported factory rather than an inline limiter', () => {
    const serverSrc = readFileSync(join(__dirname, 'server.js'), 'utf8');
    expect(serverSrc).toContain('createApiRateLimiter(rateLimitKey)');
    expect(serverSrc).toContain("app.use('/api/', apiLimiter)");
  });

  it('does not trip express-rate-limit IPv6 key validation', () => {
    expect(typeof ipKeyGenerator).toBe('function');
    expect(ipKeyGenerator('::1')).toBeTypeOf('string');
  });

  it('normalizes IPv6 addresses to one subnet bucket', () => {


    const a = ipKeyGenerator('2001:db8:85a3:0:0:8a2e:370:7334');
    const b = ipKeyGenerator('2001:db8:85a3:0:ffff:ffff:ffff:ffff');
    expect(a).toBe(b);
  });
});
