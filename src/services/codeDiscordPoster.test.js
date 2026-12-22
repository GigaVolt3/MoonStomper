import { describe, it, expect } from 'vitest';
import { EmbedBuilder } from 'discord.js';
import { buildCodeBatchEmbed, buildCodeComponents, ensurePostedCodeComponents, markPostedCodesExpired } from './codeDiscordPoster.js';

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
    // Stub of the one query markPostedCodesExpired runs (no real database needed).
    const db = {
      prepare: () => ({ all: () => [{ guild_id: 'g1', message_id: 'm1', channel_id: 'c1' }] }),
    };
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

  it('builds a checkmark button for each code, five per row', () => {
    const codes = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'].map((code) => ({ code }));
    const rows = buildCodeComponents(codes);
    expect(rows).toHaveLength(2);
    const firstRow = rows[0].toJSON();
    const secondRow = rows[1].toJSON();
    expect(firstRow.components).toHaveLength(5);
    expect(firstRow.components[0]).toMatchObject({
      custom_id: 'code_used:C1',
      label: 'C1',
      style: 3,
      emoji: { name: '✅' }
    });
    expect(secondRow.components).toHaveLength(1);
    expect(secondRow.components[0]).toMatchObject({ custom_id: 'code_used:C6', label: 'C6' });
  });

  it('adds buttons to existing posted messages that have none', async () => {
    const db = {
      prepare: (sql) => ({
        all: () => sql.includes('posted_codes p JOIN') ? [{ guild_id: 'g1', message_id: 'm1', channel_id: 'c1' }] : [{ code: 'AAA111' }, { code: 'BBB222' }]
      })
    };
    const edits = [];
    const client = {
      isDummy: false,
      channels: {
        fetch: async () => ({
          messages: {
            fetch: async () => ({
              components: [],
              edit: async (payload) => { edits.push(payload); }
            })
          }
        })
      }
    };
    const res = await ensurePostedCodeComponents({ client, db });
    expect(res).toEqual({ updated: 1, failed: 0, processed: 1, truncated: false });
    expect(edits[0].components).toHaveLength(1);
    expect(edits[0].components[0].toJSON().components.map((c) => c.custom_id))
      .toEqual(['code_used:AAA111', 'code_used:BBB222']);
  });

  it('caps rows processed per run and reports truncation', async () => {
    const allRows = [1, 2, 3].map((i) => ({ guild_id: 'g1', message_id: `m${i}`, channel_id: 'c1' }));
    let seenLimit = null;
    const db = {
      prepare: (sql) => ({
        all: (n) => {
          if (sql.includes('posted_codes p JOIN')) {
            seenLimit = n;
            return allRows.slice(0, n);
          }
          return [{ code: 'AAA111' }];
        },
      }),
    };
    let fetches = 0;
    const client = {
      isDummy: false,
      channels: {
        fetch: async () => ({
          messages: {
            fetch: async () => {
              fetches++;
              return { components: [], edit: async () => {} };
            },
          },
        }),
      },
    };
    const res = await ensurePostedCodeComponents({ client, db, limit: 1 });
    expect(seenLimit).toBe(1);
    expect(fetches).toBe(1);
    expect(res.processed).toBe(1);
    expect(res.updated).toBe(1);
    expect(res.truncated).toBe(true);
  });
});
