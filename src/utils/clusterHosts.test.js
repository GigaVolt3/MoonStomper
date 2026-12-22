import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { isLocalRequestHost, requestHostMatchesPrimary, isClusterInfoRequestAllowed, getClusterSecret } from './clusterHosts.js';

const JWT_SECRET = 'cluster-hosts-test-secret-0123456789abcdef';
const OWNER_ID = 'owner-123456789012345678';

describe('isLocalRequestHost (exact local-machine matching)', () => {
  it('accepts exactly the local machine', () => {
    expect(isLocalRequestHost('localhost')).toBe(true);
    expect(isLocalRequestHost('localhost:9303')).toBe(true);
    expect(isLocalRequestHost('127.0.0.1')).toBe(true);
    expect(isLocalRequestHost('127.0.0.1:9303')).toBe(true);
    expect(isLocalRequestHost('[::1]:9303')).toBe(true);
  });

  it('rejects substring lookalikes, subdomains and garbage that host.includes() used to pass', () => {
    expect(isLocalRequestHost('localhost.evil.com')).toBe(false);
    expect(isLocalRequestHost('notlocalhost.example')).toBe(false);
    expect(isLocalRequestHost('127.0.0.1.evil.com')).toBe(false);
    expect(isLocalRequestHost('my-localhost.example')).toBe(false);
    expect(isLocalRequestHost('evil.com')).toBe(false);
    expect(isLocalRequestHost('')).toBe(false);
    expect(isLocalRequestHost(null)).toBe(false);
    expect(isLocalRequestHost('relative/path')).toBe(false);
  });
});

describe('requestHostMatchesPrimary (exact primary matching)', () => {
  it('matches the primary host exactly, ignoring ports', () => {
    expect(requestHostMatchesPrimary('primary.example.com', 'https://primary.example.com')).toBe(true);
    expect(requestHostMatchesPrimary('primary.example.com:443', 'https://primary.example.com')).toBe(true);
  });

  it('keeps the www tolerance only as an exact match', () => {
    expect(requestHostMatchesPrimary('example.com', 'https://www.example.com')).toBe(true);
    expect(requestHostMatchesPrimary('www.example.com', 'https://example.com')).toBe(false);
  });

  it('rejects the substring tricks and malformed input', () => {
    expect(requestHostMatchesPrimary('evil.com', 'https://evil.com.attacker.io')).toBe(false);
    expect(requestHostMatchesPrimary('example.com', 'https://notexample.com')).toBe(false);
    expect(requestHostMatchesPrimary('www.evil.com', 'https://evil.com.attacker.io')).toBe(false);
    expect(requestHostMatchesPrimary('', 'https://primary.example.com')).toBe(false);
    expect(requestHostMatchesPrimary('primary.example.com', 'not a url')).toBe(false);
    expect(requestHostMatchesPrimary('primary.example.com', '')).toBe(false);
  });
});

describe('isClusterInfoRequestAllowed (cluster secret or signed-in owner only)', () => {
  const saved = {};
  const KEYS = ['CLUSTER_SYNC_SECRET', 'JWT_SECRET', 'BOT_OWNER_ID', 'CLUSTER_INFO_ORIGINS'];

  beforeEach(() => {
    for (const k of KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    process.env.JWT_SECRET = JWT_SECRET;
    process.env.BOT_OWNER_ID = OWNER_ID;
    process.env.CLUSTER_SYNC_SECRET = 'peer-shared-secret';
  });

  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('accepts a valid cluster secret header and rejects wrong or missing ones', () => {
    expect(getClusterSecret()).toBe('peer-shared-secret');
    expect(isClusterInfoRequestAllowed({ headers: { 'x-cluster-secret': 'peer-shared-secret' } })).toBe(true);
    expect(isClusterInfoRequestAllowed({ headers: { 'x-cluster-secret': 'wrong' } })).toBe(false);
    expect(isClusterInfoRequestAllowed({ headers: {} })).toBe(false);
  });

  it('does not trust spoofable Origin or Sec-Fetch-Site headers', () => {
    expect(isClusterInfoRequestAllowed({ headers: { origin: 'http://127.0.0.1:9303', host: '127.0.0.1:9303' } })).toBe(false);
    expect(isClusterInfoRequestAllowed({ headers: { origin: 'https://dashboard.example.com', host: 'dashboard.example.com' } })).toBe(false);
    expect(isClusterInfoRequestAllowed({ headers: { 'sec-fetch-site': 'same-origin' } })).toBe(false);
    expect(isClusterInfoRequestAllowed({ headers: { 'sec-fetch-site': 'same-site' } })).toBe(false);
    process.env.CLUSTER_INFO_ORIGINS = 'https://ops.example.com';
    expect(isClusterInfoRequestAllowed({ headers: { origin: 'https://ops.example.com', host: 'app.example.com' } })).toBe(true);
    expect(isClusterInfoRequestAllowed({ headers: { origin: 'https://other.example.com', host: 'app.example.com' } })).toBe(false);
  });

  it('allows a signed-in owner token via cookie, rejects normal users', () => {
    const ownerToken = jwt.sign({ userId: OWNER_ID, role: 'owner' }, JWT_SECRET);
    const userToken = jwt.sign({ userId: 'user-1', role: 'user' }, JWT_SECRET);
    expect(isClusterInfoRequestAllowed({ headers: { cookie: `jwt_token=${ownerToken}` } })).toBe(true);
    expect(isClusterInfoRequestAllowed({ headers: { authorization: `Bearer ${ownerToken}` } })).toBe(true);
    expect(isClusterInfoRequestAllowed({ headers: { cookie: `jwt_token=${userToken}` } })).toBe(false);
    expect(isClusterInfoRequestAllowed({ headers: { cookie: 'jwt_token=not-a-jwt' } })).toBe(false);
  });
});
