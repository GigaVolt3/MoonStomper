import { describe, it, expect, vi, beforeEach } from 'vitest';
import _discordPkg from 'discord.js';
const { PermissionFlagsBits } = _discordPkg;

const OWNER_ID = process.env.BOT_OWNER_ID || 'owner-1';

const {
  bindVoiceChannel,
  getGithubSyncStatus,
  isGithubDbConfigured,
  syncGithubDatabaseBidirectional,
  restoreFromGithubStructured,
  bumpAppCacheVersion,
} = vi.hoisted(() => ({
  bindVoiceChannel: vi.fn(async () => {}),
  getGithubSyncStatus: vi.fn(() => ({
    repo: 'owner/repo',
    branch: 'main',
    lastSyncStatus: 'success',
    lastCommitSha: 'abc1234',
    tablesCount: 3,
    rowsCount: 10,
  })),
  isGithubDbConfigured: vi.fn(() => true),
  syncGithubDatabaseBidirectional: vi.fn(async () => ({
    success: true,
    push: { commitSha: 'abc1234', tablesCount: 3 },
    pull: { reason: 'up_to_date', tablesRestored: 0 },
  })),
  restoreFromGithubStructured: vi.fn(async () => ({
    success: true,
    partial: false,
    tablesRestored: 5,
    totalRows: 100,
  })),
  bumpAppCacheVersion: vi.fn(() => '99'),
}));

vi.mock('../services/voiceBridge.js', () => ({ bindVoiceChannel }));
vi.mock('../database/githubDbSync.js', () => ({
  getGithubSyncStatus,
  isGithubDbConfigured,
  syncGithubDatabaseBidirectional,
  restoreFromGithubStructured,
}));
vi.mock('../dashboard/server.js', () => ({ bumpAppCacheVersion }));

const { execute: setExecute } = await import('./set.js');
const { execute: adminExecute } = await import('./admin.js');

const OWNER_ONLY_SUBS = ['db-status', 'db-sync', 'db-pull', 'bump-web-version'];

function makeInteraction({ userId = 'user-1', administrator = false, leader = false, subcommand = null, channel = null, component = null } = {}) {
  const roles = leader ? [{ name: 'Leader' }] : [];
  const calls = { reply: [], editReply: [] };
  const message = {
    awaitMessageComponent: vi.fn(async () => {
      if (component?.mode === 'pending') return component.promise;
      if (component?.mode === 'timeout') throw new Error('collector timeout');
      return component?.interaction ?? null;
    }),
  };
  const interaction = {
    user: { id: userId, username: 'tester' },
    guild: { id: 'g1', name: 'Test Guild', members: { me: { id: 'bot-1' } } },
    guildId: 'g1',
    member: { roles: { cache: { some: (fn) => roles.some(fn) } } },
    memberPermissions: {
      has: (flag) => administrator && flag === PermissionFlagsBits.Administrator,
    },
    inGuild: () => true,
    options: {
      getSubcommand: () => subcommand,
      getChannel: () => channel,
    },
    reply: vi.fn(async (payload) => { calls.reply.push(payload); return message; }),
    editReply: vi.fn(async (payload) => { calls.editReply.push(payload); return {}; }),
    deferReply: vi.fn(async () => {}),
  };
  return { interaction, calls, message };
}

function click(customId, userId) {
  return {
    customId,
    user: { id: userId },
    deferUpdate: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
  };
}

const tick = () => new Promise((r) => setTimeout(r, 10));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('/set voice permissions', () => {
  const channel = {
    id: 'vc1',
    name: 'Gaming',
    permissionsFor: () => ({ has: () => true }),
  };

  it('denies a regular member and does not bind the bot', async () => {
    const { interaction, calls } = makeInteraction({ subcommand: 'voice', channel });
    await setExecute(interaction);
    expect(bindVoiceChannel).not.toHaveBeenCalled();
    expect(calls.reply[0].content).toBe('You do not have permission to use this command.');
  });

  it('allows a member with the Leader role', async () => {
    const { interaction, calls } = makeInteraction({ leader: true, subcommand: 'voice', channel });
    await setExecute(interaction);
    expect(bindVoiceChannel).toHaveBeenCalledTimes(1);
    expect(bindVoiceChannel).toHaveBeenCalledWith(interaction.guild, 'vc1');
    expect(calls.editReply[0].content).toContain('#Gaming');
  });

  it('allows the bot owner without any server role', async () => {
    vi.stubEnv('BOT_OWNER_ID', OWNER_ID);
    const { interaction } = makeInteraction({ userId: OWNER_ID, subcommand: 'voice', channel });
    await setExecute(interaction);
    vi.unstubAllEnvs();
    expect(bindVoiceChannel).toHaveBeenCalledTimes(1);
  });

  it('allows an Administrator', async () => {
    const { interaction, calls } = makeInteraction({ administrator: true, subcommand: 'voice', channel });
    await setExecute(interaction);
    expect(bindVoiceChannel).toHaveBeenCalledTimes(1);
    expect(calls.editReply[0].content).toContain('#Gaming');
  });
});

describe('/admin owner-only subcommands', () => {
  it.each(OWNER_ONLY_SUBS)('%s denies a regular member', async (sub) => {
    const { interaction, calls } = makeInteraction({ subcommand: sub });
    await adminExecute(interaction);
    expect(calls.reply[0].content).toBe('You do not have permission to use this command.');
    expect(getGithubSyncStatus).not.toHaveBeenCalled();
    expect(syncGithubDatabaseBidirectional).not.toHaveBeenCalled();
    expect(restoreFromGithubStructured).not.toHaveBeenCalled();
    expect(bumpAppCacheVersion).not.toHaveBeenCalled();
  });

  it.each(OWNER_ONLY_SUBS)('%s denies a Leader', async (sub) => {
    const { interaction, calls } = makeInteraction({ leader: true, subcommand: sub });
    await adminExecute(interaction);
    expect(calls.reply[0].content).toBe('Only the bot owner can use this command.');
    expect(getGithubSyncStatus).not.toHaveBeenCalled();
    expect(syncGithubDatabaseBidirectional).not.toHaveBeenCalled();
    expect(restoreFromGithubStructured).not.toHaveBeenCalled();
    expect(bumpAppCacheVersion).not.toHaveBeenCalled();
  });

  it.each(OWNER_ONLY_SUBS)('%s denies an Administrator who is not the bot owner', async (sub) => {
    const { interaction, calls } = makeInteraction({ administrator: true, subcommand: sub });
    await adminExecute(interaction);
    expect(calls.reply[0].content).toBe('Only the bot owner can use this command.');
    expect(getGithubSyncStatus).not.toHaveBeenCalled();
    expect(syncGithubDatabaseBidirectional).not.toHaveBeenCalled();
    expect(restoreFromGithubStructured).not.toHaveBeenCalled();
    expect(bumpAppCacheVersion).not.toHaveBeenCalled();
  });

  it('db-status allows the bot owner', async () => {
    const { interaction, calls } = makeInteraction({ userId: OWNER_ID, administrator: true, subcommand: 'db-status' });
    await adminExecute(interaction);
    expect(getGithubSyncStatus).toHaveBeenCalledTimes(1);
    expect(calls.editReply[0].embeds[0].title).toBe('Database backup status');
  });

  it('db-status allows the bot owner even without Administrator or Leader', async () => {
    const { interaction, calls } = makeInteraction({ userId: OWNER_ID, subcommand: 'db-status' });
    await adminExecute(interaction);
    expect(getGithubSyncStatus).toHaveBeenCalledTimes(1);
    expect(calls.editReply[0].embeds[0].title).toBe('Database backup status');
  });

  it.each(['set-leave-channel', 'sync'])('%s still denies the bot owner without Administrator or Leader', async (sub) => {
    const { interaction, calls } = makeInteraction({ userId: OWNER_ID, subcommand: sub });
    await adminExecute(interaction);
    expect(calls.reply[0].content).toBe('You do not have permission to use this command.');
  });

  it('db-pull reaches confirmation for the bot owner without Administrator or Leader', async () => {
    const cancelClick = click('owner_db_cancel', OWNER_ID);
    const { interaction, calls } = makeInteraction({
      userId: OWNER_ID,
      subcommand: 'db-pull',
      component: { interaction: cancelClick },
    });
    await adminExecute(interaction);
    expect(calls.reply[0].content).toContain('replaces the local database');
    expect(restoreFromGithubStructured).not.toHaveBeenCalled();
  });

  it('bump-web-version allows the bot owner', async () => {
    const { interaction, calls } = makeInteraction({ userId: OWNER_ID, administrator: true, subcommand: 'bump-web-version' });
    await adminExecute(interaction);
    expect(bumpAppCacheVersion).toHaveBeenCalledTimes(1);
    expect(calls.editReply[0].embeds[0].title).toBe('Web cache updated');
  });
});

describe('db-sync / db-pull confirmation', () => {
  it('db-sync runs nothing before confirming, then runs once after', async () => {
    let release;
    const promise = new Promise((resolve) => { release = resolve; });
    const confirmClick = click('owner_db_confirm', OWNER_ID);
    const { interaction, message } = makeInteraction({
      userId: OWNER_ID,
      administrator: true,
      subcommand: 'db-sync',
      component: { mode: 'pending', promise },
    });

    const running = adminExecute(interaction);
    await tick();
    expect(message.awaitMessageComponent).toHaveBeenCalledTimes(1);
    expect(syncGithubDatabaseBidirectional).not.toHaveBeenCalled();

    release(confirmClick);
    await running;
    expect(confirmClick.deferUpdate).toHaveBeenCalledTimes(1);
    expect(syncGithubDatabaseBidirectional).toHaveBeenCalledTimes(1);
  });

  it('db-pull runs nothing before confirming, then runs once after', async () => {
    let release;
    const promise = new Promise((resolve) => { release = resolve; });
    const { interaction } = makeInteraction({
      userId: OWNER_ID,
      administrator: true,
      subcommand: 'db-pull',
      component: { mode: 'pending', promise },
    });

    const running = adminExecute(interaction);
    await tick();
    expect(restoreFromGithubStructured).not.toHaveBeenCalled();

    release(click('owner_db_confirm', OWNER_ID));
    await running;
    expect(restoreFromGithubStructured).toHaveBeenCalledTimes(1);
  });

  it('db-sync cancel runs nothing and reports cancellation', async () => {
    const cancelClick = click('owner_db_cancel', OWNER_ID);
    const { interaction } = makeInteraction({
      userId: OWNER_ID,
      administrator: true,
      subcommand: 'db-sync',
      component: { interaction: cancelClick },
    });

    await adminExecute(interaction);
    expect(syncGithubDatabaseBidirectional).not.toHaveBeenCalled();
    expect(cancelClick.update).toHaveBeenCalledTimes(1);
    expect(cancelClick.update.mock.calls[0][0].content).toContain('Cancelled');
  });

  it('db-pull cancel runs nothing', async () => {
    const cancelClick = click('owner_db_cancel', OWNER_ID);
    const { interaction } = makeInteraction({
      userId: OWNER_ID,
      administrator: true,
      subcommand: 'db-pull',
      component: { interaction: cancelClick },
    });

    await adminExecute(interaction);
    expect(restoreFromGithubStructured).not.toHaveBeenCalled();
    expect(cancelClick.update).toHaveBeenCalledTimes(1);
  });

  it('confirmation timeout runs nothing', async () => {
    const { interaction, calls } = makeInteraction({
      userId: OWNER_ID,
      administrator: true,
      subcommand: 'db-pull',
      component: { mode: 'timeout' },
    });

    await adminExecute(interaction);
    expect(restoreFromGithubStructured).not.toHaveBeenCalled();
    expect(calls.editReply[0].content).toContain('timed out');
  });

  it('only the bot owner who started it can confirm (collector filter)', async () => {
    const { interaction, message } = makeInteraction({
      userId: OWNER_ID,
      administrator: true,
      subcommand: 'db-sync',
      component: { interaction: click('owner_db_cancel', OWNER_ID) },
    });

    await adminExecute(interaction);
    const { filter } = message.awaitMessageComponent.mock.calls[0][0];
    expect(filter({ user: { id: OWNER_ID } })).toBe(true);
    expect(filter({ user: { id: 'someone-else' } })).toBe(false);
    expect(filter({ user: { id: 'user-1' } })).toBe(false);
  });

  it('confirmation prompt states what will be replaced (db-pull)', async () => {
    const { interaction, calls } = makeInteraction({
      userId: OWNER_ID,
      administrator: true,
      subcommand: 'db-pull',
      component: { interaction: click('owner_db_cancel', OWNER_ID) },
    });

    await adminExecute(interaction);
    expect(calls.reply[0].content).toContain('replaces the local database');
    expect(calls.reply[0].content).toContain('will be lost');
  });

  it('confirmation prompt states what will be replaced (db-sync)', async () => {
    const { interaction, calls } = makeInteraction({
      userId: OWNER_ID,
      administrator: true,
      subcommand: 'db-sync',
      component: { interaction: click('owner_db_cancel', OWNER_ID) },
    });

    await adminExecute(interaction);
    expect(calls.reply[0].content).toContain('replaces local tables');
    expect(calls.reply[0].content).toContain('will be lost');
  });
});
