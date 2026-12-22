import { describe, it, expect, vi, beforeAll } from 'vitest';

const store = vi.hoisted(() => new Map());

vi.mock('../database/db.js', () => ({
  getGuildConfig: (guildId) => {
    const row = store.get(String(guildId));
    return row ? JSON.parse(JSON.stringify(row)) : { id: guildId };
  },
  saveGuildConfig: (guildId, config) => {
    const base = { ...(store.get(String(guildId)) || {}), ...config };
    store.set(String(guildId), base);
    return base;
  },
  getAllGuildApprovals: () => [...store.keys()].map((guild_id) => ({ guild_id })),
}));

process.env.ENCRYPTION_SECRET = 'a'.repeat(64);

let svc;
let cryptoMod;

beforeAll(async () => {
  svc = await import('./guildService.js');
  cryptoMod = await import('../utils/crypto.js');
});

describe('migratePlaintextGroqKeys', () => {
  it('encrypts legacy plaintext and PLAIN: values, leaves encrypted ones alone', () => {
    const already = cryptoMod.encryptApiKey('gsk_already');
    store.set('g-plain', { groq_api_key: 'gsk_plain_value' });
    store.set('g-prefix', { groq_api_key: 'PLAIN:gsk_prefixed' });
    store.set('g-enc', { groq_api_key: already });
    store.set('g-empty', { groq_api_key: '' });

    const result = svc.migratePlaintextGroqKeys(['g-plain', 'g-prefix', 'g-enc', 'g-empty', 'g-missing']);

    expect(result.migrated).toBe(2);
    expect(svc.isEncryptedApiKey(store.get('g-plain').groq_api_key)).toBe(true);
    expect(cryptoMod.decryptApiKey(store.get('g-plain').groq_api_key)).toBe('gsk_plain_value');
    expect(cryptoMod.decryptApiKey(store.get('g-prefix').groq_api_key)).toBe('gsk_prefixed');
    expect(store.get('g-enc').groq_api_key).toBe(already);
    expect(store.get('g-empty').groq_api_key).toBe('');
  });

  it('is idempotent on a second run', () => {
    store.set('g-plain', { groq_api_key: 'gsk_plain_value' });
    expect(svc.migratePlaintextGroqKeys(['g-plain']).migrated).toBe(1);
    expect(svc.migratePlaintextGroqKeys(['g-plain']).migrated).toBe(0);
  });
});
