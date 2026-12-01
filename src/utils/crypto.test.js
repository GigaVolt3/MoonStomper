import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  isEncryptionConfigured,
  encryptApiKey,
  decryptApiKey,
  encryptBuffer,
  decryptBuffer
} from './crypto.js';

const HEX_64 = 'a'.repeat(64);
const OTHER_HEX_64 = 'b'.repeat(64);
const saved = { ENCRYPTION_SECRET: process.env.ENCRYPTION_SECRET, SYNC_ENCRYPTION_KEY: process.env.SYNC_ENCRYPTION_KEY };

beforeEach(() => {
  delete process.env.ENCRYPTION_SECRET;
  delete process.env.SYNC_ENCRYPTION_KEY;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  if (saved.ENCRYPTION_SECRET === undefined) delete process.env.ENCRYPTION_SECRET;
  else process.env.ENCRYPTION_SECRET = saved.ENCRYPTION_SECRET;
  if (saved.SYNC_ENCRYPTION_KEY === undefined) delete process.env.SYNC_ENCRYPTION_KEY;
  else process.env.SYNC_ENCRYPTION_KEY = saved.SYNC_ENCRYPTION_KEY;
});

describe('API-key encryption', () => {
  it('reports not configured and refuses to encrypt without a valid secret', () => {
    expect(isEncryptionConfigured()).toBe(false);
    expect(() => encryptApiKey('sk-live')).toThrow(/ENCRYPTION_SECRET is not configured/);
  });

  it('rejects a secret shorter than 64 characters', () => {
    process.env.ENCRYPTION_SECRET = 'abc123';
    expect(isEncryptionConfigured()).toBe(false);
  });

  it('round-trips a key with a configured 64-hex secret', () => {
    process.env.ENCRYPTION_SECRET = HEX_64;
    const ciphertext = encryptApiKey('sk-live-123');
    expect(ciphertext.split(':')).toHaveLength(3);
    expect(ciphertext).not.toContain('sk-live-123');
    expect(decryptApiKey(ciphertext)).toBe('sk-live-123');
  });

  it('uses a fresh IV so the same plaintext encrypts differently', () => {
    process.env.ENCRYPTION_SECRET = HEX_64;
    expect(encryptApiKey('same')).not.toBe(encryptApiKey('same'));
  });

  it('returns null for tampered ciphertext instead of leaking garbage', () => {
    process.env.ENCRYPTION_SECRET = HEX_64;
    const parts = encryptApiKey('secret').split(':');
    parts[1] = '00'.repeat(16);
    expect(decryptApiKey(parts.join(':'))).toBeNull();
  });

  it('returns null for empty input and passes through legacy/malformed values', () => {
    process.env.ENCRYPTION_SECRET = HEX_64;
    expect(decryptApiKey('')).toBeNull();
    expect(decryptApiKey('PLAIN:legacy-value')).toBe('legacy-value');
    expect(decryptApiKey('not-a-ciphertext')).toBe('not-a-ciphertext');
  });

  it('refuses decryption when the secret was removed after encryption', () => {
    process.env.ENCRYPTION_SECRET = HEX_64;
    const ciphertext = encryptApiKey('secret');
    delete process.env.ENCRYPTION_SECRET;
    expect(() => decryptApiKey(ciphertext)).toThrow(/not configured/);
  });
});

describe('buffer encryption', () => {
  it('round-trips a buffer and uses a different secret from the API-key path', () => {
    process.env.SYNC_ENCRYPTION_KEY = OTHER_HEX_64;
    const plain = Buffer.from('binary payload \u0000\u0001');
    const encrypted = encryptBuffer(plain);
    expect(encrypted.length).toBeGreaterThan(plain.length);
    expect(encrypted.subarray(0, 12)).not.toEqual(plain.subarray(0, 12));
    expect(decryptBuffer(encrypted)).toEqual(plain);
  });

  it('throws without a valid sync key', () => {
    expect(() => encryptBuffer(Buffer.from('x'))).toThrow(/SYNC_ENCRYPTION_KEY/);
    process.env.SYNC_ENCRYPTION_KEY = 'short';
    expect(() => decryptBuffer(Buffer.from('x'))).toThrow(/SYNC_ENCRYPTION_KEY/);
  });

  it('rejects a too-short encrypted payload', () => {
    process.env.SYNC_ENCRYPTION_KEY = OTHER_HEX_64;
    expect(() => decryptBuffer(Buffer.alloc(10))).toThrow(/too short/);
  });

  it('rejects a tampered buffer', () => {
    process.env.SYNC_ENCRYPTION_KEY = OTHER_HEX_64;
    const encrypted = encryptBuffer(Buffer.from('payload'));
    const last = encrypted.length - 1;
    encrypted[last] ^= 0xff;
    expect(() => decryptBuffer(encrypted)).toThrow();
  });
});
