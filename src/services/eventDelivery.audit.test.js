import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-event-delivery-'));
process.env.NODE_ENV = 'test';
process.env.MEM_DB_PATH = path.join(tmpDir, 'memory.db');
process.env.GITHUB_DB_LOCAL_DIR = path.join(tmpDir, 'ghdb');
process.env.SPAWN_LEDGER_FILE = path.join(tmpDir, 'ledger.json');
delete process.env.DISCORD_TOKEN;

vi.mock('../utils/syncManager.js', () => ({ isBotActive: () => true }));
vi.mock('../utils/instanceRegistry.js', () => ({ getCachedPrimaryUrl: () => 'https://example.test' }));

const HOUR = 3600000;
const discordError = (code) => Object.assign(new Error(`code ${code}`), { code });
let db;
let events;
let sync;
let ui;

beforeAll(async () => {
  const memoryDb = await import('../database/memoryDb.js');
  memoryDb.initializeMemorySchemas();
  db = memoryDb.db;
  events = await import('../database/eventsDb.js');
  sync = await import('./eventSyncService.js');
  ui = await import('../interactions/eventsInteraction.js');
}, 30000);

beforeEach(() => {
  for (const table of ['event_reminders', 'event_participants', 'events']) db.prepare(`DELETE FROM ${table}`).run();
});

afterAll(() => {
  try { db.close(); } catch {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

function seed(overrides = {}) {
  events.createEvent({
    id: 'e1', guild_id: 'g1', channel_id: 'c1', title: 'Raid', leader_id: 'lead', status: 'published',
    timestamp: Date.now() + 48 * HOUR, start_time: Date.now() + 48 * HOUR, ...overrides
  });
  return events.getEvent('e1');
}

function bot({ send = async () => ({ id: 'm-new' }), fetchMessage = async () => null } = {}) {
  const channel = { id: 'c1', guildId: 'g1', isTextBased: () => true, send: vi.fn(send), messages: { fetch: vi.fn(fetchMessage) } };
  const client = { channels: { fetch: vi.fn(async () => channel) }, guilds: { cache: new Map() }, users: { fetch: async () => null } };
  return { client, channel };
}

describe('event post updates', () => {
  it('does not post a second message when Discord is only slow', async () => {
    seed();
    events.updateEvent('e1', { message_id: 'm1', ping_everyone: 1 });
    const slow = bot({ fetchMessage: async () => { throw new Error('timeout'); } });
    await sync.syncEventDiscordEmbed(slow.client, 'e1');
    expect(slow.channel.send).not.toHaveBeenCalled();
    expect(events.getEvent('e1').message_id).toBe('m1');

    const deleted = bot({ fetchMessage: async () => { throw discordError(10008); } });
    await sync.syncEventDiscordEmbed(deleted.client, 'e1');
    expect(deleted.channel.send).toHaveBeenCalledTimes(1);
  });

  it('keeps huge rosters and bad image links within Discord limits', async () => {
    seed({ banner_url: 'http://bad url', description: 'd'.repeat(3000) });
    for (let i = 0; i < 200; i++) {
      events.upsertParticipant({ event_id: 'e1', user_id: `u${i}`, username: `player-number-${i}`, status: i % 2 ? 'accepted' : 'absent', approval_status: 'approved' });
    }
    const embed = (await sync.buildEventEmbed('e1', null)).data;
    const total = embed.title.length + embed.description.length + embed.footer.text.length + embed.fields.reduce((n, f) => n + f.name.length + f.value.length, 0);
    expect(total).toBeLessThanOrEqual(6000);
    expect(Math.max(...embed.fields.map((f) => f.value.length))).toBeLessThanOrEqual(1024);
    expect(embed.image).toBeUndefined();
  });
});

describe('scheduled announcements', () => {
  const soon = () => ({ timestamp: Date.now() + HOUR, start_time: Date.now() + HOUR });

  it('tries again after an outage and then posts once', async () => {
    seed(soon());
    const down = bot({ send: async () => { throw new Error('socket hang up'); } });
    await sync.runEventSchedulerTick(down.client);
    expect(events.getEvent('e1').announcement_9hr_sent).toBe(0);

    const up = bot();
    await sync.runEventSchedulerTick(up.client);
    await sync.runEventSchedulerTick(up.client);
    expect(up.channel.send).toHaveBeenCalledTimes(1);
  });

  it('pings everyone only when the event asks for it', async () => {
    seed(soon());
    const { client, channel } = bot();
    await sync.runEventSchedulerTick(client);
    expect(channel.send.mock.calls[0][0].content).toBeUndefined();
  });

  it('gives up when the bot has no permission', async () => {
    seed(soon());
    const { client } = bot({ send: async () => { throw discordError(50013); } });
    await sync.runEventSchedulerTick(client);
    expect(events.getEvent('e1').announcement_9hr_sent).toBe(1);
  });

  it('claims a reminder once', () => {
    seed();
    db.prepare("INSERT INTO event_reminders (id, event_id, remind_at, status, created_at) VALUES ('r1', 'e1', 1, 'pending', 1)").run();
    expect(events.claimReminder('r1')).toBe(true);
    expect(events.claimReminder('r1')).toBe(false);
    events.releaseReminder('r1');
    expect(events.claimReminder('r1')).toBe(true);
  });
});

describe('recurring events', () => {
  it('moves the sign-up window along and leaves paused series alone', async () => {
    const start = Date.now() - 4 * HOUR;
    seed({ timestamp: start, start_time: start, end_time: start + HOUR, reg_open_time: start - 48 * HOUR, reg_close_time: start - HOUR, recurrence_type: 'weekly', status: 'paused' });
    const { client } = bot();
    await sync.processRecurringEvents(client);
    expect(db.prepare('SELECT COUNT(*) AS n FROM events').get().n).toBe(1);

    events.updateEvent('e1', { status: 'published' });
    await sync.processRecurringEvents(client);
    const next = db.prepare("SELECT * FROM events WHERE id != 'e1'").get();
    expect(next.start_time).toBeGreaterThan(Date.now());
    expect(next.start_time - next.reg_close_time).toBe(HOUR);
  });
});

describe('event buttons', () => {
  function click(customId, { userId = 'lead', guildId = 'g1', manager = false } = {}) {
    const channel = { send: vi.fn(async () => ({ id: 'm9' })) };
    return {
      customId, guildId, channelId: 'c1', channel, guild: null, client: bot().client,
      user: { id: userId, username: userId },
      member: { permissions: { has: (p) => manager && p === 'ManageGuild' } },
      reply: vi.fn(async () => {}), update: vi.fn(async () => {}), deferUpdate: vi.fn(async () => {}),
      deferReply: vi.fn(async () => {}), editReply: vi.fn(async () => {}), followUp: vi.fn(async () => {})
    };
  }

  it('publishes a staged event once and only for its creator or staff', async () => {
    seed({ status: 'cancelled' });
    const stranger = click('event_publish_e1', { userId: 'x' });
    await ui.handleEventButton(stranger);
    expect(stranger.channel.send).not.toHaveBeenCalled();

    const owner = click('event_publish_e1');
    await ui.handleEventButton(owner);
    expect(owner.deferUpdate).toHaveBeenCalled();
    expect(events.getEvent('e1')).toMatchObject({ status: 'published', message_id: 'm9' });

    const again = click('event_publish_e1');
    await ui.handleEventButton(again);
    expect(again.channel.send).not.toHaveBeenCalled();
  });

  it('cannot cancel a live event through the wizard button or from another server', async () => {
    seed();
    await ui.handleEventButton(click('event_cancel_e1'));
    await ui.handleEventButton(click('event_cancel_e1', { guildId: 'g2', manager: true }));
    expect(events.getEvent('e1').status).toBe('published');
  });

  it('refuses a forged healer click from someone who never registered', async () => {
    seed({ event_type: 'tournament', tournament_format: '3v3', team_mode: 'random' });
    const stranger = click('event_healer_1_e1', { userId: '11111111111111111' });
    await ui.handleEventButton(stranger);
    expect(stranger.reply).toHaveBeenCalled();
    expect(events.getParticipants('e1')).toEqual([]);
  });

  it('keeps a registered healer click from upgrading their status or check-in', async () => {
    seed({ event_type: 'tournament', tournament_format: '3v3', team_mode: 'random', require_approval: 1 });
    events.upsertParticipant({
      event_id: 'e1', user_id: '11111111111111111', username: 'Healer', status: 'waitlist',
      approval_status: 'pending', checked_in: 0
    });
    const member = click('event_healer_1_e1', { userId: '11111111111111111' });
    await ui.handleEventButton(member);
    const [p] = events.getParticipants('e1');
    expect(p.status).toBe('waitlist');
    expect(p.approval_status).toBe('pending');
    expect(p.is_healer).toBe(1);
    expect(p.checked_in).toBe(0);
    expect(member.deferUpdate).toHaveBeenCalled();
  });

  it('answers a giveaway draw through the deferred reply', async () => {
    seed({ event_type: 'giveaway' });
    const draw = click('event_giveaway_draw_e1');
    await ui.handleEventButton(draw);
    expect(draw.deferReply).toHaveBeenCalled();
    expect(draw.editReply).toHaveBeenCalled();
  });
});
