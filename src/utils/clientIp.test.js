import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getClientIp, normalizeIp, isTrustedProxyPeer, trustedProxyHops } from './clientIp.js';

const ENV_KEYS = ['TRUSTED_PROXY_HOPS', 'TRUSTED_CLIENT_IP_HEADER', 'TRUSTED_PROXY_IPS'];
let saved;

function req(peer, headers = {}) {
  return { socket: { remoteAddress: peer }, headers };
}

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('normalizeIp', () => {
  it('unwraps IPv4-mapped IPv6 and strips ports, brackets and zones', () => {
    expect(normalizeIp('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect(normalizeIp('203.0.113.5:4321')).toBe('203.0.113.5');
    expect(normalizeIp('[2001:db8::1]:443')).toBe('2001:db8::1');
    expect(normalizeIp('fe80::1%eth0')).toBe('fe80::1');
    expect(normalizeIp(' 10.0.0.1 ')).toBe('10.0.0.1');
  });

  it('rejects non-addresses instead of guessing', () => {
    expect(normalizeIp('unknown')).toBe('');
    expect(normalizeIp('999.1.1.1')).toBe('');
    expect(normalizeIp('')).toBe('');
    expect(normalizeIp(undefined)).toBe('');
    expect(normalizeIp('evil.example.com')).toBe('');
  });
});

describe('isTrustedProxyPeer', () => {
  it('trusts loopback, RFC1918 and IPv6 local addresses', () => {
    for (const ip of ['127.0.0.1', '10.0.0.2', '192.168.1.1', '172.16.5.5', '169.254.1.1', '::1', 'fd00::1', 'fe80::1']) {
      expect(isTrustedProxyPeer(ip)).toBe(true);
    }
  });

  it('does not trust public peers by default', () => {
    for (const ip of ['8.8.8.8', '203.0.113.9', '2001:db8::1']) {
      expect(isTrustedProxyPeer(ip)).toBe(false);
    }
  });

  it('accepts extra peers from TRUSTED_PROXY_IPS', () => {
    process.env.TRUSTED_PROXY_IPS = '198.51.100.20, 2001:db8::20';
    expect(isTrustedProxyPeer('198.51.100.20')).toBe(true);
    expect(isTrustedProxyPeer('2001:db8::20')).toBe(true);
    expect(isTrustedProxyPeer('198.51.100.21')).toBe(false);
  });
});

describe('trustedProxyHops', () => {
  it('defaults to one hop and honours overrides', () => {
    expect(trustedProxyHops()).toBe(1);
    process.env.TRUSTED_PROXY_HOPS = '2';
    expect(trustedProxyHops()).toBe(2);
    process.env.TRUSTED_PROXY_HOPS = '0';
    expect(trustedProxyHops()).toBe(0);
    process.env.TRUSTED_PROXY_HOPS = 'nonsense';
    expect(trustedProxyHops()).toBe(1);
  });
});

describe('getClientIp', () => {
  it('uses the peer when the request did not come through a trusted proxy', () => {
    const request = req('8.8.8.4', { 'x-forwarded-for': '203.0.113.99' });
    expect(getClientIp(request)).toBe('8.8.8.4');
  });

  it('uses the right-most X-Forwarded-For hop behind the Render proxy', () => {
    const request = req('10.0.0.2', { 'x-forwarded-for': '9.9.9.9, 198.51.100.7' });
    expect(getClientIp(request)).toBe('198.51.100.7');
  });

  it('ignores a forged prefix entirely', () => {
    const a = getClientIp(req('10.0.0.2', { 'x-forwarded-for': '1.1.1.1, 198.51.100.7' }));
    const b = getClientIp(req('10.0.0.2', { 'x-forwarded-for': '2.2.2.2, 198.51.100.7' }));
    expect(a).toBe('198.51.100.7');
    expect(b).toBe(a);
  });

  it('walks one more hop for a Cloudflare -> Render chain when configured', () => {
    process.env.TRUSTED_PROXY_HOPS = '2';

    const request = req('10.0.0.2', { 'x-forwarded-for': '198.51.100.7, 172.70.0.9' });
    expect(getClientIp(request)).toBe('198.51.100.7');
  });

  it('ignores all forwarding headers when TRUSTED_PROXY_HOPS=0', () => {
    process.env.TRUSTED_PROXY_HOPS = '0';
    const request = req('10.0.0.2', { 'x-forwarded-for': '198.51.100.7' });
    expect(getClientIp(request)).toBe('10.0.0.2');
  });

  it('falls back to the peer when the header is absent or unparseable', () => {
    expect(getClientIp(req('10.0.0.2'))).toBe('10.0.0.2');
    expect(getClientIp(req('10.0.0.2', { 'x-forwarded-for': 'unknown' }))).toBe('10.0.0.2');
    expect(getClientIp(req('10.0.0.2', { 'x-forwarded-for': 'not-an-ip' }))).toBe('10.0.0.2');
  });

  it('honours a configured platform header only from a trusted peer', () => {
    process.env.TRUSTED_CLIENT_IP_HEADER = 'cf-connecting-ip';
    expect(getClientIp(req('10.0.0.2', { 'cf-connecting-ip': '198.51.100.7' }))).toBe('198.51.100.7');

    expect(getClientIp(req('8.8.8.4', { 'cf-connecting-ip': '198.51.100.7' }))).toBe('8.8.8.4');
  });

  it('returns a stable key for IPv4-mapped peers', () => {
    expect(getClientIp(req('::ffff:10.0.0.2', { 'x-forwarded-for': '198.51.100.7' }))).toBe('198.51.100.7');
  });
});
