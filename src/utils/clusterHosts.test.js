import { describe, it, expect } from 'vitest';
import { isLocalRequestHost, requestHostMatchesPrimary, isClusterInfoRequestAllowed } from './clusterHosts.js';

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
    // Old check: target.includes('://' + host) passed this.
    expect(requestHostMatchesPrimary('evil.com', 'https://evil.com.attacker.io')).toBe(false);
    expect(requestHostMatchesPrimary('example.com', 'https://notexample.com')).toBe(false);
    expect(requestHostMatchesPrimary('www.evil.com', 'https://evil.com.attacker.io')).toBe(false);
    expect(requestHostMatchesPrimary('', 'https://primary.example.com')).toBe(false);
    expect(requestHostMatchesPrimary('primary.example.com', 'not a url')).toBe(false);
    expect(requestHostMatchesPrimary('primary.example.com', '')).toBe(false);
  });
});

describe('isClusterInfoRequestAllowed (origin allowlist for cluster disclosure)', () => {
  it('allows same-origin requests', () => {
    expect(isClusterInfoRequestAllowed({ headers: { origin: 'http://127.0.0.1:9303', host: '127.0.0.1:9303' } })).toBe(true);
    expect(isClusterInfoRequestAllowed({ headers: { origin: 'https://dashboard.example.com', host: 'dashboard.example.com' } })).toBe(true);
  });

  it('allows explicitly configured origins only when they match exactly', () => {
    process.env.CLUSTER_INFO_ORIGINS = 'https://ops.example.com, https://other.example.com';
    try {
      expect(isClusterInfoRequestAllowed({ headers: { origin: 'https://ops.example.com', host: 'app.example.com' } })).toBe(true);
      expect(isClusterInfoRequestAllowed({ headers: { origin: 'https://other.example.com', host: 'app.example.com' } })).toBe(true);
      expect(isClusterInfoRequestAllowed({ headers: { origin: 'https://evil.example.com', host: 'app.example.com' } })).toBe(false);
    } finally {
      delete process.env.CLUSTER_INFO_ORIGINS;
    }
  });

  it('allows browser same-site signals and redacts everyone else', () => {
    expect(isClusterInfoRequestAllowed({ headers: { 'sec-fetch-site': 'same-origin' } })).toBe(true);
    expect(isClusterInfoRequestAllowed({ headers: { 'sec-fetch-site': 'same-site' } })).toBe(true);
    expect(isClusterInfoRequestAllowed({ headers: {} })).toBe(false);
    expect(isClusterInfoRequestAllowed({ headers: { 'sec-fetch-site': 'cross-site' } })).toBe(false);
    expect(isClusterInfoRequestAllowed({ headers: { origin: 'https://evil.example', host: '127.0.0.1:9303' } })).toBe(false);
    expect(isClusterInfoRequestAllowed({ headers: { origin: '::not an origin::', host: '127.0.0.1:9303' } })).toBe(false);
  });
});
