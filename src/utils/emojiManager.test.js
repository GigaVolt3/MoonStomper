import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Collection } from 'discord.js';

import {
  toEmojiName,
  emojiSlotLimit,
  discordEmojiIdFromUrl,
  isImageEmoji,
  ensureGuildEmoji,
  invalidateEmojiCache,
} from './emojiManager.js';

vi.mock('../database/memoryDb.js', () => ({
  db: {
    prepare: (sql) => ({
      get: (id) => {
        if (String(sql).includes('discord_sticker_id')) {

          if (String(id) === '555000555000555000') {
            return { id: 'row-1', storage: 'embedded', data: Buffer.from('local').toString('base64') };
          }
          return undefined;
        }
        return String(id).startsWith('missing')
          ? undefined
          : { id: String(id), storage: 'embedded', data: Buffer.from('img').toString('base64') };
      },
      all: () => [],
    }),
  },
}));


function makeGuild({ premiumTier = 0, emojiCount = 0 } = {}) {
  const cache = new Collection();
  let counter = 0;

  const manager = {
    cache,
    createCalls: 0,
    create: vi.fn(async ({ name }) => {
      manager.createCalls++;
      counter++;
      const created = {
        id: `9000000000000${counter}`,
        name,
        createdTimestamp: Date.now() + counter,
        delete: vi.fn(async function () { cache.delete(this.id); }),
      };
      cache.set(created.id, created);
      return created;
    }),
  };

  const guild = {
    id: `guild-${Math.random().toString(36).slice(2, 8)}`,
    premiumTier,
    emojis: {
      cache,
      create: manager.create,
      fetch: vi.fn(async () => cache),
    },
  };


  for (let i = 0; i < emojiCount; i++) {
    cache.set(`seed-${i}`, {
      id: `seed-${i}`, name: `user_${i}`, createdTimestamp: i, delete: vi.fn(),
    });
  }

  return guild;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('toEmojiName — content-addressed, stable, collision-free', () => {
  it('is deterministic for the same image', () => {
    const a = toEmojiName('/api/stickers/abc-123/file');
    const b = toEmojiName('/api/stickers/abc-123/file');
    expect(a).toBe(b);
  });

  it('differs for two different stickers (old slug hash was identical)', () => {


    const a = toEmojiName('/api/stickers/11111111-1111-1111-1111-111111111111/file');
    const b = toEmojiName('/api/stickers/22222222-2222-2222-2222-222222222222/file');
    expect(a).not.toBe(b);
  });

  it('ignores the cache-busting query string (same sticker, one emoji)', () => {
    expect(toEmojiName('/api/stickers/abc-123/file?v=2'))
      .toBe(toEmojiName('/api/stickers/abc-123/file'));
  });

  it('stays within Discord\'s 32-char name limit even for long identities', () => {
    for (const v of [
      `/uploads/${'a'.repeat(300)}.png`,
      `data:image/png;base64,${'B'.repeat(5000)}`,
      'https://example.com/' + 'x'.repeat(400) + '.png',
    ]) {
      const name = toEmojiName(v);
      expect(name.length).toBeLessThanOrEqual(32);
      expect(name.length).toBeGreaterThanOrEqual(2);
      expect(name.startsWith('ms_')).toBe(true);
    }
  });

  it('keeps uniqueness even when the readable stem is truncated away', () => {
    const a = toEmojiName('https://example.com/aaaaaaaaaaaaaaa1.png');
    const b = toEmojiName('https://example.com/aaaaaaaaaaaaaaa2.png');
    expect(a).not.toBe(b);
  });
});

describe('discordEmojiIdFromUrl', () => {
  it('extracts the snowflake from a Discord CDN emoji URL', () => {
    expect(discordEmojiIdFromUrl('https://cdn.discordapp.com/emojis/123456789012345678.png')).toBe('123456789012345678');
    expect(discordEmojiIdFromUrl('https://cdn.discordapp.com/emojis/123456789012345678.gif')).toBe('123456789012345678');
    expect(discordEmojiIdFromUrl('https://cdn.discordapp.com/emojis/123456789012345678.png?size=64')).toBe('123456789012345678');
  });

  it('returns null for non-emoji images', () => {
    expect(discordEmojiIdFromUrl('/api/stickers/abc/file')).toBeNull();
    expect(discordEmojiIdFromUrl('https://example.com/img.png')).toBeNull();
  });
});

describe('emojiSlotLimit', () => {
  it('maps boost tiers to Discord caps', () => {
    expect(emojiSlotLimit({ premiumTier: 0 })).toBe(50);
    expect(emojiSlotLimit({ premiumTier: 1 })).toBe(50);
    expect(emojiSlotLimit({ premiumTier: 2 })).toBe(100);
    expect(emojiSlotLimit({ premiumTier: 3 })).toBe(250);
  });
});

describe('ensureGuildEmoji — no duplicate uploads', () => {
  it('reuses a Discord CDN emoji instead of re-uploading its image', async () => {
    const guild = makeGuild();
    guild.emojis.cache.set('555555555555555555', {
      id: '555555555555555555', name: 'ms_mystarter', createdTimestamp: 1, delete: vi.fn(),
    });

    const result = await ensureGuildEmoji(guild, 'https://cdn.discordapp.com/emojis/555555555555555555.png');

    expect(result).toEqual({ id: '555555555555555555', name: 'ms_mystarter' });
    expect(guild.emojis.create).not.toHaveBeenCalled();
  });

  it('uploads once, then reuses on every later call', async () => {
    const guild = makeGuild();
    const img = '/api/stickers/abc-123/file';

    const first = await ensureGuildEmoji(guild, img);
    const second = await ensureGuildEmoji(guild, img);
    const third = await ensureGuildEmoji(guild, img);

    expect(guild.emojis.create).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it('shares one upload between concurrent callers (embed + components race)', async () => {
    const guild = makeGuild();
    const img = '/api/stickers/race-1/file';

    const [a, b, c] = await Promise.all([
      ensureGuildEmoji(guild, img),
      ensureGuildEmoji(guild, img),
      ensureGuildEmoji(guild, img),
    ]);

    expect(guild.emojis.create).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
  });

  it('one emoji per image even when several roles reference it', async () => {
    const guild = makeGuild();
    const img = '/api/stickers/shared/file';

    await ensureGuildEmoji(guild, img);
    await ensureGuildEmoji(guild, img);
    await ensureGuildEmoji(guild, img);

    expect(guild.emojis.create).toHaveBeenCalledTimes(1);
    expect(guild.emojis.cache.size).toBe(1);
  });

  it('reuses an emoji already present on the server without uploading', async () => {
    const guild = makeGuild();
    const img = '/api/stickers/preexisting/file';
    const name = toEmojiName(img);
    guild.emojis.cache.set('777', { id: '777', name, createdTimestamp: 1, delete: vi.fn() });

    const result = await ensureGuildEmoji(guild, img);

    expect(guild.emojis.create).not.toHaveBeenCalled();
    expect(result).toEqual({ id: '777', name });
  });

  it('returns null instead of throwing when the image cannot be resolved', async () => {
    const guild = makeGuild();
    const result = await ensureGuildEmoji(guild, '/api/stickers/missing-uuid/file');
    expect(result).toBeNull();
  });

  it('re-fetches from Discord after the cache is invalidated', async () => {
    const guild = makeGuild();
    const img = '/api/stickers/cache-test/file';

    await ensureGuildEmoji(guild, img);
    invalidateEmojiCache(guild.id);
    await ensureGuildEmoji(guild, img);

    expect(guild.emojis.create).toHaveBeenCalledTimes(1);
    expect(guild.emojis.fetch).toHaveBeenCalledTimes(2);
  });
});

describe('ensureGuildEmoji — recovery after a server-side wipe', () => {
  it('rebuilds a deleted CDN emoji from our local copy', async () => {
    const guild = makeGuild();


    const result = await ensureGuildEmoji(guild, 'https://cdn.discordapp.com/emojis/555000555000555000.png');

    expect(result).not.toBeNull();
    expect(guild.emojis.create).toHaveBeenCalledTimes(1);
    expect(Buffer.from(guild.emojis.create.mock.calls[0][0].attachment).toString()).toBe('local');
  });

  it('gives up on a deleted CDN emoji with no local copy, without re-fetching every render', async () => {
    const guild = makeGuild();
    const deadUrl = 'https://cdn.discordapp.com/emojis/999999999999999999.png';

    expect(await ensureGuildEmoji(guild, deadUrl)).toBeNull();
    const fetchesAfterFirst = guild.emojis.fetch.mock.calls.length;


    await ensureGuildEmoji(guild, deadUrl);
    await ensureGuildEmoji(guild, deadUrl);

    expect(guild.emojis.fetch.mock.calls.length).toBe(fetchesAfterFirst);
    expect(guild.emojis.create).not.toHaveBeenCalled();
  });

  it('retries a missed image after the cache is invalidated', async () => {
    const guild = makeGuild();
    const deadUrl = 'https://cdn.discordapp.com/emojis/888888888888888888.png';

    await ensureGuildEmoji(guild, deadUrl);
    invalidateEmojiCache(guild.id);
    await ensureGuildEmoji(guild, deadUrl);

    expect(guild.emojis.fetch.mock.calls.length).toBe(2);
  });
});

describe('ensureGuildEmoji — slot eviction', () => {
  it('evicts oldest bot emojis when the guild is at the cap', async () => {
    const guild = makeGuild({ emojiCount: 48 });
    for (let i = 0; i < 2; i++) {
      const id = `bot-${i}`;
      guild.emojis.cache.set(id, {
        id,
        name: `ms_old_${i}`,
        createdTimestamp: i,
        delete: vi.fn(async function () { guild.emojis.cache.delete(this.id); }),
      });
    }

    const result = await ensureGuildEmoji(guild, '/api/stickers/evict-me/file');

    expect(result).not.toBeNull();
    expect(guild.emojis.cache.size).toBeLessThanOrEqual(50);

    for (let i = 0; i < 48; i++) {
      expect(guild.emojis.cache.has(`seed-${i}`)).toBe(true);
    }
  });

  it('never evicts emojis the bot does not own', async () => {
    const guild = makeGuild({ emojiCount: 50 });
    for (const e of guild.emojis.cache.values()) e.delete = vi.fn();

    const result = await ensureGuildEmoji(guild, '/api/stickers/no-room/file');

    expect(result).toBeNull();
    for (const e of guild.emojis.cache.values()) {
      expect(e.delete).not.toHaveBeenCalled();
    }
  });
});

describe('isImageEmoji', () => {
  it('flags image-backed values, including CDN emoji URLs', () => {
    expect(isImageEmoji('https://cdn.discordapp.com/emojis/123456789012345678.png')).toBe(true);
    expect(isImageEmoji('/api/stickers/x/file')).toBe(true);
    expect(isImageEmoji('/uploads/x.png')).toBe(true);
    expect(isImageEmoji('data:image/png;base64,AAAA')).toBe(true);
  });

  it('does not flag unicode emoji or empties', () => {
    expect(isImageEmoji('⚔️')).toBe(false);
    expect(isImageEmoji('')).toBe(false);
    expect(isImageEmoji(null)).toBe(false);
  });
});