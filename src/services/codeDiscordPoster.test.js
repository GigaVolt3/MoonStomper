import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { EmbedBuilder } from 'discord.js';
import { buildCodeBatchEmbed, markPostedCodesExpired } from './codeDiscordPoster.js';

describe('code embed', () => {
  it('puts every code in its own code block with an Active status and no expiry date', () => {
    const embed = buildCodeBatchEmbed(
      [{ code: 'AAA111', addedAt: '2026-12-14T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z' }, { code: 'BBB222' }],
      { totalCount: 2, updatedAt: '2026-12-14T00:00:00Z' },
    );
    const fields = embed.toJSON().fields;
    expect(fields).toHaveLength(2);
    expect(fields[0].value).toBe('```\nAAA111\n```\nStatus: Active');
    expect(fields[1].value).toContain('BBB222');
    expect(JSON.stringify(embed.toJSON())).not.toMatch(/expires/i);
  });

  it('edits the posted message so only the expired code flips to Expired', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE guild_code_channels (guild_id TEXT, channel_id TEXT);
      CREATE TABLE posted_codes (guild_id TEXT, code TEXT, message_id TEXT, posted_at INTEGER);
      INSERT INTO guild_code_channels VALUES ('g1', 'c1');
      INSERT INTO posted_codes VALUES ('g1', 'AAA111', 'm1', 1), ('g1', 'BBB222', 'm1', 1);
    `);
    const embed = buildCodeBatchEmbed([{ code: 'AAA111' }, { code: 'BBB222' }], { totalCount: 2 });
    let edited = null;
    const message = { embeds: [embed.toJSON()], edit: async (payload) => { edited = payload; } };
    const client = { channels: { fetch: async () => ({ messages: { fetch: async () => message } }) } };
    const res = await markPostedCodesExpired({ client, codes: [{ code: 'AAA111' }], db });
    expect(res.edited).toBe(1);
    const fields = edited.embeds[0].toJSON().fields;
    expect(fields[0].value).toBe('```\nAAA111\n```\nStatus: Expired');
    expect(fields[1].value).toBe('```\nBBB222\n```\nStatus: Active');
    expect(edited.embeds[0]).toBeInstanceOf(EmbedBuilder);
  });
});
