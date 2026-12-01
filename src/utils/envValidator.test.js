import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const ENV_KEYS = [
  'DISCORD_TOKEN',
  'DISCORD_CLIENT_ID',
  'JWT_SECRET',
  'BOT_OWNER_ID',
  'GROQ_API_KEY',
  'ENCRYPTION_SECRET'
];
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

function loadValidator() {
  vi.resetModules();
  return import('./envValidator.js');
}

function setValidEnv() {
  process.env.DISCORD_TOKEN = 'test-token';
  process.env.DISCORD_CLIENT_ID = '123456789012345678';
  process.env.JWT_SECRET = 'a'.repeat(32);
  delete process.env.BOT_OWNER_ID;
  delete process.env.GROQ_API_KEY;
  delete process.env.ENCRYPTION_SECRET;
}

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('validateEnv', () => {
  it('accepts the required variables and valid optional values', async () => {
    setValidEnv();
    process.env.BOT_OWNER_ID = '123456789012345678';
    process.env.GROQ_API_KEY = 'gsk_test';
    process.env.ENCRYPTION_SECRET = 'a'.repeat(64);
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {});
    const { validateEnv } = await loadValidator();

    expect(() => validateEnv()).not.toThrow();
    expect(exit).not.toHaveBeenCalled();
  });

  it('exits 1 when DISCORD_TOKEN or DISCORD_CLIENT_ID is missing', async () => {
    process.env.JWT_SECRET = 'a'.repeat(32);
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw Object.assign(new Error('process.exit'), { code });
    });
    const { validateEnv } = await loadValidator();

    expect(() => validateEnv()).toThrow('process.exit');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('rejects a JWT_SECRET shorter than 32 characters', async () => {
    setValidEnv();
    process.env.JWT_SECRET = 'too-short';
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw Object.assign(new Error('process.exit'), { code });
    });
    const { validateEnv } = await loadValidator();

    expect(() => validateEnv()).toThrow('process.exit');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it.each([
    ['BOT_OWNER_ID', 'not-a-snowflake'],
    ['GROQ_API_KEY', 'sk-not-groq'],
    ['ENCRYPTION_SECRET', 'not-hex']
  ])('rejects an invalid %s', async (key, value) => {
    setValidEnv();
    process.env[key] = value;
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw Object.assign(new Error('process.exit'), { code });
    });
    const { validateEnv } = await loadValidator();

    expect(() => validateEnv()).toThrow('process.exit');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('validates only once per module instance', async () => {
    setValidEnv();
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {});
    const { validateEnv } = await loadValidator();

    validateEnv();
    delete process.env.DISCORD_TOKEN;
    expect(() => validateEnv()).not.toThrow();
    expect(exit).not.toHaveBeenCalled();
  });
});
