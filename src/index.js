import 'dotenv/config';

import _discordPkg from 'discord.js';
const { Client, GatewayIntentBits, Collection, Partials  } = _discordPkg;
import * as profileCmd from './commands/profile.js';
import * as vacationCmd from './commands/vacation.js';
import * as adminCmd from './commands/admin.js';
import * as lookupCmd from './commands/lookup.js';
import * as statsCmd from './commands/stats.js';
import * as helpCmd from './commands/help.js';
import * as inviteCmd from './commands/invite.js';
import * as keyCmd from './commands/key.js';
import * as statusCmd from './commands/status.js';
import * as registerCmd from './commands/register.js';
import * as serverCmd from './commands/server.js';
import * as playercardCmd from './commands/playercard.js';
import * as wikiCmd from './commands/wiki.js';
import * as myStatsCmd from './commands/mystats.js';
import * as memoriesCmd from './commands/memories.js';
import * as eventCmd from './commands/event.js';
import * as giveawayCmd from './commands/giveaway.js';
import * as tournamentCmd from './commands/tournament.js';

import { syncActiveMemberThreads, setStatusChannelOnline, setStatusChannelOffline, syncMemberProfileInAllGuilds } from './utils/activeMemberSync.js';
import { startBotDreamsScheduler, stopBotDreamsScheduler } from './utils/botDreams.js';
import { startBackgroundThinkingScheduler, stopBackgroundThinkingScheduler } from './utils/backgroundThinking.js';
import { scheduleAFKMaintenance, stopAFKMaintenance } from './utils/maintenance.js';
import { stopLockCleanup } from './game/gameStateLock.js';
import { stopRaidCleanup } from './game/raid/raidEngine.js';
import { getGuildApproval, saveGuildApproval, syncPlayerProfilesAndPaths, stopWelcomeDmCacheCleanup, registerCacheManager as registerProfileCacheManager } from './database/db.js';
import { closeDb as closeMemoryDb, initMemoryDb, db as memoryDb, registerCacheManager as registerMemoryCacheManager } from './database/memoryDb.js';
import { setClient } from './utils/clientInstance.js';
import { registerCommands } from './register-commands.js';
import { startEventScheduler } from './services/eventSyncService.js';

import resourceManager, { StartupScheduler } from './utils/resourceManager.js';

const scheduler = new StartupScheduler(resourceManager);

// Start resource manager IMMEDIATELY — before any phase definitions execute,
// so it is monitoring CPU/RAM from the very first phase.
resourceManager.start();

// ── Phase 1: Core (config, env, logger, DB, HTTP) ───────────────────────
scheduler.addPhase('Core', [
  // Validate JWT_SECRET early
  () => {
    if (!process.env.JWT_SECRET) {
      console.error('[Security] JWT_SECRET is not set in environment.');
      process.exit(1);
    }
  },
  // Initialize memory DB
  () => initMemoryDb(),
  // Register memory pressure callbacks with resource manager
  () => registerMemoryCacheManager(),
  () => registerProfileCacheManager(),
  // Start Web Server immediately on container launch to satisfy Cloudflare health-checks
  async () => {
    try {
      const { startDashboardServer } = await import('./dashboard/server.js');
      startDashboardServer();
    } catch (err) {
      console.error('[Dashboard] Early startup warning:', err.message);
    }
  },
], { concurrency: 2, delay: 0 });

// ── Phase 1b: Game DB (parallel with core) ──────────────────────────────
let closeRpgDb = null;
scheduler.addPhase('GameDB', [
  async () => {
    try {
      const gameMod = await import('./game/database/db.js');
      closeRpgDb = gameMod.closeDb;
      await gameMod.initGameDb();
      gameMod.registerCacheManager();
    } catch (err) {
      console.log('ℹ️ [Game Plugin] Game database module not found. Skipping closeDb initialization.');
    }
  },
], { concurrency: 1, delay: 0, dependsOn: ['Core'] });

// ── Phase 2: Import event handlers, start sync manager ──────────────────
scheduler.addPhase('Services', [
  async () => {
    // Trigger dynamic imports
    await import('./utils/syncManager.js');
    await import('./events/messageCreate.js');
    await import('./events/interactionCreate.js');
    await import('./events/guildEvents.js');
  },
  // Sync databases
  async () => {
    const { syncDatabases } = await import('./database/turso.js');
    await syncDatabases();
  },
], { concurrency: 2, delay: 500, dependsOn: ['Core'] });

// ── Phase 3: Create Discord client, register commands ───────────────────
let client;
scheduler.addPhase('DiscordClient', [
  async () => {
    client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
      ],
      partials: [Partials.Channel, Partials.Message],
    });

    client.commands = new Collection();
    const allCmds = [profileCmd, vacationCmd, adminCmd, lookupCmd, statsCmd,
      helpCmd, inviteCmd, keyCmd, statusCmd, registerCmd, serverCmd,
      playercardCmd, wikiCmd, myStatsCmd, memoriesCmd];
    for (const cmd of allCmds) {
      client.commands.set(cmd.data.name, cmd);
    }
  },
], { concurrency: 1, delay: 0, dependsOn: ['Services'] });

// ── Phase 4: Login Discord, register ready handler BEFORE login ─────────
// The ready handler must be registered before client.login() or it will be missed.
let heartbeatInterval = null;
let dailySyncInterval = null;

scheduler.addPhase('DiscordLogin', [
  async () => {
    const { handleMessageCreate } = await import('./events/messageCreate.js');
    const { handleInteractionCreate } = await import('./events/interactionCreate.js');
    const { registerGuildEvents, sendPendingWelcomeDMs, sendPendingGameUsernameDMs } = await import('./events/guildEvents.js');

    client.on('messageCreate', async (message) => {
      await handleMessageCreate(client, message);
    });
    client.on('interactionCreate', async (interaction) => {
      await handleInteractionCreate(client, interaction);
    });
    registerGuildEvents(client);

    // Register ready handler BEFORE login so it catches the event
    client.once('clientReady', async (c) => {
      setClient(c);
      console.log(`🤖 MoonStomper is online! Logged in as ${c.user.tag}`);

      // Start dashboard server
      try {
        const { startDashboardServer } = await import('./dashboard/server.js');
        startDashboardServer(c);
        const { setupDashboardEvents } = await import('./events/dashboardEvents.js');
        setupDashboardEvents(c);
      } catch (err) {
        console.error('❌ Failed to start dashboard server:', err.message);
      }

      // Auto-register slash commands globally
      try {
        await registerCommands(c.user.id, process.env.DISCORD_TOKEN, process.env.DISCORD_TEST_GUILD_ID, false);
        console.log('✅ [Auto-Register] Commands registered successfully.');
      } catch (err) {
        console.error('❌ [Auto-Register] Failed to register commands:', err.message);
      }

      // Start event scheduler
      startEventScheduler(c);

      // Register activation callback with sync manager
      try {
        const { registerActivationCallback, startSyncManager } = await import('./utils/syncManager.js');
        registerActivationCallback(async (clientObj) => {
          console.log('[SyncManager] Bot activated, starting background schedulers...');
          try {
            const { startBackgroundThinkingScheduler } = await import('./utils/backgroundThinking.js');
            const { startBotDreamsScheduler } = await import('./utils/botDreams.js');
            const { scheduleAFKMaintenance } = await import('./utils/maintenance.js');
            startBackgroundThinkingScheduler(clientObj);
            startBotDreamsScheduler(clientObj);
            scheduleAFKMaintenance();
          } catch (err) {
            console.error('[Activation] Failed to start schedulers:', err.message);
          }
        });
        await startSyncManager(c);
      } catch (err) {
        console.error('❌ Failed to initialize sync manager:', err.message);
      }
    });

    // Login (this triggers clientReady on first connect)
    if (process.env.DISCORD_TOKEN && process.env.DISCORD_TOKEN !== "YOUR_DISCORD_BOT_TOKEN_HERE") {
      await client.login(process.env.DISCORD_TOKEN);
    } else {
      console.warn("⚠️ DISCORD_TOKEN is missing or set to placeholder.");
    }
  },
], { concurrency: 1, delay: 1000, dependsOn: ['DiscordClient'] });

// ── Phase 5: Guild sync — LIGHTWEIGHT (no full member fetch / thread sync) ──
// Heavy member iteration is deferred to after startup via scheduleDeferredGuildSync.
// The ready handler (Phase 4) already started syncManager + schedulers.
scheduler.addPhase('GuildSync', [
  async () => {
    const batchSize = resourceManager.getConfig().guildSync.batchSize;
    const guilds = [...client.guilds.cache.values()];
    console.log(`[Startup] Registering ${guilds.length} guild approvals (lightweight)...`);

    for (let i = 0; i < guilds.length; i += batchSize) {
      const batch = guilds.slice(i, i + batchSize);
      for (const guild of batch) {
        if (resourceManager.isHigh || resourceManager.isEmergency) break;
        const approval = getGuildApproval(guild.id);
        if (approval.status === 'unknown') {
          saveGuildApproval(guild.id, guild.name, 'pending', null, { game: true, nameplate: true, ai: true });
        }
        await setStatusChannelOnline(guild).catch(() => null);
      }
      if (i + batchSize < guilds.length) {
        await new Promise(r => setTimeout(r, 500));
      }
    }

    scheduleDeferredGuildSync(client, resourceManager);
  },
], { concurrency: 1, delay: 2000, dependsOn: ['DiscordLogin'] });

function scheduleDeferredGuildSync(client, rm) {
  const SYNC_DELAY_MS = 5000;
  const guilds = [...client.guilds.cache.values()];
  let idx = 0;

  setTimeout(async () => {
    console.log(`[DeferredSync] Starting deferred member sync for ${guilds.length} guilds...`);
    const tick = () => {
      if (idx >= guilds.length) { console.log('[DeferredSync] All guilds synced.'); return; }
      if (rm.isHigh || rm.isEmergency) { setTimeout(tick, 30000); return; }
      const guild = guilds[idx++];
      guild.members.fetch().catch(() => null);
      syncActiveMemberThreads(guild).catch(() => null);
      setTimeout(tick, rm.isBusy ? 5000 : 2000);
    };
    tick();
  }, SYNC_DELAY_MS);
}

// ── Phase 6: Warm caches, lightweight operations ────────────────────────
scheduler.addPhase('CacheWarm', [
  async () => {
    // Warm up simple caches
    const { sendPendingWelcomeDMs, sendPendingGameUsernameDMs } = await import('./events/guildEvents.js');
    if (client.isReady()) {
      await sendPendingWelcomeDMs(client).catch(() => null);
      await sendPendingGameUsernameDMs(client).catch(() => null);
    }
  },
], { concurrency: 1, delay: 1000, dependsOn: ['GuildSync'] });

// ── Phase 7: Heartbeat & background intervals ───────────────────────────
// (Background schedulers already started by activation callback in Phase 4)
scheduler.addPhase('Background', [
  // Heartbeat intervals
  async () => {
    const SYNC_INTERVAL_MS = 30 * 60 * 1000;
    heartbeatInterval = setInterval(async () => {
      if (!client.isReady()) return;
      if (resourceManager.isEmergency) return;
      for (const guild of client.guilds.cache.values()) {
        if (resourceManager.isHigh) break;
        await syncActiveMemberThreads(guild).catch(() => null);
        await new Promise(r => setTimeout(r, 50));
      }
    }, SYNC_INTERVAL_MS);
  },
  // Daily Turso sync
  async () => {
    const DAILY_SYNC_INTERVAL = 24 * 60 * 60 * 1000;
    dailySyncInterval = setInterval(async () => {
      if (resourceManager.isHigh || resourceManager.isEmergency) return;
      try {
        const { syncDatabases } = await import('./database/turso.js');
        await syncDatabases();
      } catch (err) {
        console.error('❌ [Daily Sync] Failed:', err.message);
      }
    }, DAILY_SYNC_INTERVAL);
  },
  // Scheduled Auto-Restart (default 24 hours to prevent memory creep & stale WebSocket streams)
  async () => {
    const restartHours = parseFloat(process.env.AUTO_RESTART_HOURS || '24');
    if (restartHours > 0) {
      const restartMs = restartHours * 60 * 60 * 1000;
      console.log(`⏰ [Auto-Restart] Scheduled automatic restart in ${restartHours} hours.`);
      setTimeout(async () => {
        console.log(`⏰ [Auto-Restart] ${restartHours}-hour runtime limit reached. Triggering graceful restart...`);
        await handleShutdown('AUTO_RESTART');
      }, restartMs);
    }
  },
], { concurrency: 3, delay: 2000, dependsOn: ['GuildSync'] });

if (process.env.DISCORD_TOKEN && process.env.DISCORD_TOKEN !== "YOUR_DISCORD_BOT_TOKEN_HERE") {
  scheduler.execute().catch(err => {
    console.error('❌ Startup failed:', err);
    process.exit(1);
  });
} else {
  console.warn("⚠️ DISCORD_TOKEN is missing or set to placeholder. Configure your .env file to run the live bot.");
}

// ── Shutdown Handler ────────────────────────────────────────────────────
let isShuttingDown = false;
async function handleShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n🛑 Received signal ${signal}. Shutting down gracefully...`);

  resourceManager.stop();
  stopBotDreamsScheduler();
  const { stopBackgroundThinkingScheduler } = await import('./utils/backgroundThinking.js');
  stopBackgroundThinkingScheduler();
  const { stopAFKMaintenance } = await import('./utils/maintenance.js');
  stopAFKMaintenance();
  stopLockCleanup();
  stopRaidCleanup();

  if (heartbeatInterval) { clearInterval(heartbeatInterval); heartbeatInterval = null; }
  if (dailySyncInterval) { clearInterval(dailySyncInterval); dailySyncInterval = null; }
  const { stopSyncManager } = await import('./utils/syncManager.js');
  stopSyncManager();
  stopWelcomeDmCacheCleanup();

  const { executeShutdownBackup } = await import('./utils/syncManager.js');
  await executeShutdownBackup().catch(() => null);

  try {
    for (const guild of client.guilds.cache.values()) {
      const { setStatusChannelOffline } = await import('./utils/activeMemberSync.js');
      setStatusChannelOffline(guild).catch(() => null);
    }
  } catch (_) {}

  // Drain queued non-critical Discord sync jobs before tearing down the client.
  try {
    const { discordSyncQueue } = await import('./services/discordSyncQueue.js');
    await discordSyncQueue.close();
  } catch (_) {}

  try { client.destroy(); } catch (_) {}
  try {
    const { closeClients } = await import('./database/turso.js');
    closeClients();
  } catch (_) {}
  try {
    closeMemoryDb();
    if (closeRpgDb) closeRpgDb();
  } catch (_) {}
  console.log("👋 Graceful shutdown complete.");
  process.exit(0);
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('SIGHUP', () => handleShutdown('SIGHUP'));
process.on('SIGBREAK', () => handleShutdown('SIGBREAK'));

process.on('unhandledRejection', (reason) => {
  console.error('⚠️ Unhandled Rejection:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('⚠️ Uncaught Exception:', error);
  if (heartbeatInterval) { clearInterval(heartbeatInterval); }
  if (dailySyncInterval) { clearInterval(dailySyncInterval); }
  stopWelcomeDmCacheCleanup();
  try { client.destroy(); } catch (_) {}
  try { closeMemoryDb(); if (closeRpgDb) closeRpgDb(); } catch (_) {}
  process.exit(1);
});
