import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';
import { applySchemaMigrations } from '../database/schema/index.js';
import {
  CODE_USED_BUTTON_PREFIX,
  countUsedCodesForUser,
  handleCodeUsedButton,
  toggleDiscordCodeUsage
} from './codeUsageService.js';

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-usage-test-'));
  const db = new Database(path.join(dir, 'test.db'));
  applySchemaMigrations(db);
  return { dir, db };
}

function seedCode(db, code, status = 'active') {
  db.prepare(`
    INSERT INTO redeem_codes (code, status, added_at, verified_at, expires_at, expired_at, source, first_seen_at, last_synced_at)
    VALUES (?, ?, NULL, NULL, NULL, NULL, 'yar.gg', 1000, 1000)
  `).run(code, status);
}

function seedPosted(db, guildId, code, messageId = 'm1') {
  db.prepare(`
    INSERT INTO posted_codes (guild_id, code, message_id, posted_at)
    VALUES (?, ?, ?, 1000)
  `).run(guildId, code, messageId);
}

describe('codeUsageService', () => {
  let tmpDir;
  let db;

  beforeEach(() => {
    const setup = makeTempDb();
    tmpDir = setup.dir;
    db = setup.db;
    seedCode(db, 'ACTIVE1', 'active');
    seedCode(db, 'OLDEXP', 'expired');
    seedCode(db, 'GONE1', 'removed');
    seedPosted(db, 'guild-1', 'ACTIVE1');
    seedPosted(db, 'guild-1', 'OLDEXP');
    seedPosted(db, 'guild-1', 'GONE1');
  });

  afterEach(() => {
    try { db.close(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it('marks and unmarks a posted code for a Discord user with source discord', () => {
    let now = 5000;
    const marked = toggleDiscordCodeUsage({
      db,
      userId: 'discord-1',
      guildId: 'guild-1',
      code: 'ACTIVE1',
      nowFn: () => now,
      markDirty: null
    });

    expect(marked).toMatchObject({ ok: true, code: 'ACTIVE1', used: true, state: 'used', usedCount: 1 });
    const row = db.prepare('SELECT account_id, code, state, source, marked_at FROM code_usage WHERE account_id = ?')
      .get('discord-1');
    expect(row).toMatchObject({ account_id: 'discord-1', code: 'ACTIVE1', state: 'used', source: 'discord', marked_at: 5000 });

    now = 9000;
    const unmarked = toggleDiscordCodeUsage({
      db,
      userId: 'discord-1',
      guildId: 'guild-1',
      code: 'ACTIVE1',
      nowFn: () => now,
      markDirty: null
    });
    expect(unmarked).toMatchObject({ ok: true, code: 'ACTIVE1', used: false, state: null, usedCount: 0 });
    expect(db.prepare('SELECT COUNT(*) AS cnt FROM code_usage WHERE account_id = ?').get('discord-1').cnt).toBe(0);
  });

  it('counts all used codes including expired ones, but not reported ones', () => {
    toggleDiscordCodeUsage({ db, userId: 'discord-1', guildId: 'guild-1', code: 'ACTIVE1', markDirty: null });
    toggleDiscordCodeUsage({ db, userId: 'discord-1', guildId: 'guild-1', code: 'OLDEXP', markDirty: null });
    db.prepare(`
      INSERT INTO code_usage (account_id, code, state, marked_at, source)
      VALUES ('discord-1', 'GONE1', 'reported_expired', 1000, 'discord')
    `).run();
    db.prepare(`
      INSERT INTO code_usage (account_id, code, state, marked_at, source)
      VALUES ('discord-2', 'ACTIVE1', 'used', 1000, 'web')
    `).run();

    expect(countUsedCodesForUser(db, 'discord-1')).toBe(2);
    expect(countUsedCodesForUser(db, 'discord-2')).toBe(1);
    expect(countUsedCodesForUser(db, 'nobody')).toBe(0);
  });

  it('promotes a reported_expired row to used when the user marks it used', () => {
    db.prepare(`
      INSERT INTO code_usage (account_id, code, state, marked_at, source)
      VALUES ('discord-1', 'ACTIVE1', 'reported_expired', 1000, 'web')
    `).run();

    const res = toggleDiscordCodeUsage({
      db,
      userId: 'discord-1',
      guildId: 'guild-1',
      code: 'ACTIVE1',
      markDirty: null
    });
    expect(res).toMatchObject({ ok: true, used: true, state: 'used', usedCount: 1 });
    expect(db.prepare('SELECT state, source FROM code_usage WHERE account_id = ? AND code = ?')
      .get('discord-1', 'ACTIVE1')).toMatchObject({ state: 'used', source: 'discord' });
  });

  it('rejects unknown, removed, and not-posted-in-this-guild codes', () => {
    expect(toggleDiscordCodeUsage({ db, userId: 'u1', guildId: 'guild-1', code: 'NOPE', markDirty: null }))
      .toMatchObject({ ok: false, code: 'CODE_NOT_FOUND' });
    expect(toggleDiscordCodeUsage({ db, userId: 'u1', guildId: 'guild-1', code: 'GONE1', markDirty: null }))
      .toMatchObject({ ok: false, code: 'CODE_NOT_FOUND' });
    expect(toggleDiscordCodeUsage({ db, userId: 'u1', guildId: 'other-guild', code: 'ACTIVE1', markDirty: null }))
      .toMatchObject({ ok: false, code: 'NOT_POSTED' });
  });

  it('handles the button interaction with an ephemeral synced reply', async () => {
    const replies = [];
    const interaction = {
      guildId: 'guild-1',
      user: { id: 'discord-9' },
      customId: `${CODE_USED_BUTTON_PREFIX}ACTIVE1`,
      reply: async (payload) => { replies.push(payload); return payload; }
    };

    await handleCodeUsedButton(interaction, { db, markDirty: null });
    expect(replies).toHaveLength(1);
    expect(replies[0].flags).toBe(64);
    expect(replies[0].content).toContain('Marked `ACTIVE1` as used');
    expect(replies[0].content).toContain('You have used 1 code.');
    expect(replies[0].content).toContain('website and app');

    await handleCodeUsedButton(interaction, { db, markDirty: null });
    expect(replies[1].content).toContain('Unmarked `ACTIVE1`');
    expect(replies[1].content).toContain('You have used 0 codes.');
  });
});
