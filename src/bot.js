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

import { startHourlyLogger } from './utils/hourlyLogger.js';
import { syncActiveMemberThreads, setStatusChannelOnline, setStatusChannelOffline } from './utils/activeMemberSync.js';
import { startBotDreamsScheduler, stopBotDreamsScheduler } from './utils/botDreams.js';
import { startBackgroundThinkingScheduler, stopBackgroundThinkingScheduler } from './utils/backgroundThinking.js';
import { scheduleAFKMaintenance, stopAFKMaintenance } from './utils/maintenance.js';
import { stopLockCleanup } from './game/gameStateLock.js';
import { stopRaidCleanup } from './game/raid/raidEngine.js';
import { getGuildApproval, saveGuildApproval, stopWelcomeDmCacheCleanup } from './database/db.js';
import { closeDb as closeMemoryDb, initMemoryDb } from './database/memoryDb.js';
import { setClient } from './utils/clientInstance.js';

import { startEventScheduler } from './services/eventSyncService.js';

// Always initialize the memory DB schema first — this must complete before any DB queries.
await initMemoryDb();

let closeRpgDb = null;
try {
  const gameMod = await import('./game/database/db.js');
  closeRpgDb = gameMod.closeDb;
  await gameMod.initGameDb();
} catch (err) {
  console.log('ℹ️ [Game Plugin] Game database module not found or failed to initialize. Skipping.');
}
import { startSyncManager, isBotActive, executeShutdownBackup, registerActivationCallback, stopSyncManager } from './utils/syncManager.js';

// Import newly refactored event handlers
import { handleMessageCreate } from './events/messageCreate.js';
import { handleInteractionCreate } from './events/interactionCreate.js';
import { registerGuildEvents, sendPendingWelcomeDMs, sendPendingGameUsernameDMs } from './events/guildEvents.js';
import { registerCommands } from './register-commands.js';

// Sync local database with Turso primary database at startup
import { syncDatabases } from './database/turso.js';
await syncDatabases();


// Create Discord Client
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildMessages,      // Needed to receive messageCreate events in servers
    GatewayIntentBits.MessageContent       // Needed to read message content/mentions in servers
  ],
  partials: [
    Partials.Channel,
    Partials.Message
  ]
});

// Initialize Commands
client.commands = new Collection();
client.commands.set(profileCmd.data.name, profileCmd);
client.commands.set(vacationCmd.data.name, vacationCmd);
client.commands.set(adminCmd.data.name, adminCmd);
client.commands.set(lookupCmd.data.name, lookupCmd);
client.commands.set(statsCmd.data.name, statsCmd);
client.commands.set(helpCmd.data.name, helpCmd);
client.commands.set(inviteCmd.data.name, inviteCmd);
client.commands.set(keyCmd.data.name, keyCmd);
client.commands.set(statusCmd.data.name, statusCmd);
client.commands.set(registerCmd.data.name, registerCmd);
client.commands.set(serverCmd.data.name, serverCmd);
client.commands.set(playercardCmd.data.name, playercardCmd);
client.commands.set(wikiCmd.data.name, wikiCmd);
client.commands.set(myStatsCmd.data.name, myStatsCmd);
client.commands.set(memoriesCmd.data.name, memoriesCmd);
client.commands.set(eventCmd.data.name, eventCmd);
client.commands.set(giveawayCmd.data.name, giveawayCmd);
client.commands.set(tournamentCmd.data.name, tournamentCmd);

// Register event modules
client.on('messageCreate', async (message) => {
  await handleMessageCreate(client, message);
});

client.on('interactionCreate', async (interaction) => {
  await handleInteractionCreate(client, interaction);
});

registerGuildEvents(client);

let schedulersStarted = false;
let heartbeatInterval = null;
let dailySyncInterval = null;

async function activateBot(c) {
  if (schedulersStarted) {
    console.log('[SyncManager] activateBot called, but operations are already active. Skipping.');
    return;
  }
  schedulersStarted = true;

  // Sync with Turso primary database upon activation to pull any updates written while standby
  try {
    const { getDbMode, syncDatabases } = await import('./database/turso.js');
    if (getDbMode() === 'turso') {
      console.log('🔄 [Activation Sync] Syncing local replica with Turso cloud before activation...');
      await syncDatabases(true); // Force full sync on activation
    }
  } catch (err) {
    console.error('❌ [Activation Sync] Failed to sync with Turso:', err.message);
  }

  console.log('⚡ [SyncManager] Activating Bot operations, starting schedulers and initial sweeps...');

  try {
    console.log('🔄 [Auto-Register] Automatically registering commands on startup...');
    await registerCommands(c.user.id, process.env.DISCORD_TOKEN, process.env.DISCORD_TEST_GUILD_ID, false);
    console.log('✅ [Auto-Register] Commands registered successfully.');
  } catch (err) {
    console.error('❌ [Auto-Register] Failed to register commands:', err.message);
  }


  // Start the centralized Background Thinking Queue Processor
  startBackgroundThinkingScheduler(c);

  // Start the Bot Dreams nightly scheduler
  startBotDreamsScheduler(c);

  // Start the daily AFK maintenance scheduler
  scheduleAFKMaintenance();

  // Start the event reminder & lifecycle ticker
  startEventScheduler(c);

  // Run initial sync and sweeps in the background asynchronously
  (async () => {
    for (const [guildId, guild] of c.guilds.cache) {
      // Ensure guild is in the approval DB
      const approval = getGuildApproval(guild.id);
      if (approval.status === 'unknown') {
        saveGuildApproval(guild.id, guild.name, 'pending', null, { game: true, nameplate: true, ai: true });
        console.log(`📋 [Startup] Initialized guild approval status as PENDING for new/unregistered server: ${guild.name} (${guild.id})`);
      }

      console.log(`🔄 [Startup] Syncing active members for guild: ${guild.name}`);
      // Warm up members cache once on startup
      await guild.members.fetch().catch(err => console.error(`⚠️ Failed to warm up member cache for ${guild.name}:`, err.message));
      await syncActiveMemberThreads(guild).catch(err => {
        console.error(`❌ Error during initial sync for ${guild.name}:`, err);
      });
      // Set status channel to online
      await setStatusChannelOnline(guild).catch(err => console.error('Error setting status channel online:', err));
    }

    // ── Send welcome DMs to anyone who missed them while bot was offline ───────
    await sendPendingWelcomeDMs(c).catch(err => {
      console.error('❌ Error during pending welcome DM sweep:', err);
    });

    // ── Sweep and send DMs for missing in-game usernames ──────────────────────
    await sendPendingGameUsernameDMs(c).catch(err => {
      console.error('❌ Error during pending game username DM sweep:', err);
    });
  })();
}

// Ready Event
client.once('clientReady', async (c) => {
  setClient(c);
  console.log(`🤖 MoonStomper is online! Logged in as ${c.user.tag}`);
  console.log(`🔗 Invite link: https://discord.com/oauth2/authorize?client_id=${c.user.id}&permissions=275146411008&scope=bot%20applications.commands`);

  // Start the hourly log shipper
  startHourlyLogger(c);

  // Register activation callback BEFORE starting sync manager
  registerActivationCallback(async (clientObj) => {
    await activateBot(clientObj);
  });

  // Start the Failover and Sync Manager
  await startSyncManager(c);

  // Dashboard server is now handled by src/web.js

  if (!isBotActive()) {
    console.log('[SyncManager] Bot initialized in STANDBY state. Schedulers and sweeps deferred.');
  }

  // ── Feature H: 30-minute periodic sync heartbeat ─────────────────────
  // Ensures channels stay up-to-date even when no interactions happen
  const SYNC_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
  heartbeatInterval = setInterval(async () => {
    if (!isBotActive()) return;
    console.log('🔄 [Heartbeat] Running 30-minute sync sweep...');
    for (const [guildId, guild] of c.guilds.cache) {
      await syncActiveMemberThreads(guild).catch(err => {
        console.error(`❌ [Heartbeat] Error syncing guild ${guild.name}:`, err);
      });
      // Yield the event loop to prevent blocking ping/pong heartbeats
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }, SYNC_INTERVAL_MS);

  // ── Daily Automatic Turso Sync ─────────────────────────────────────
  const DAILY_SYNC_INTERVAL = 24 * 60 * 60 * 1000; // 24 hours
  dailySyncInterval = setInterval(async () => {
    if (!isBotActive()) return;
    console.log('🔄 [Daily Sync] Running automatic 24-hour Turso database sync...');
    try {
      await syncDatabases();
      console.log('✅ [Daily Sync] Automatic Turso database sync complete.');
    } catch (err) {
      console.error('❌ [Daily Sync] Automatic database sync failed:', err.message);
    }
  }, DAILY_SYNC_INTERVAL);
});


// Shutdown Handler
let isShuttingDown = false;
async function handleShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n🛑 Received signal ${signal}. Shutting down gracefully...`);
  
  // Stop all background schedulers
  stopBotDreamsScheduler();
  stopBackgroundThinkingScheduler();
  stopAFKMaintenance();
  stopLockCleanup();
  stopRaidCleanup();

  // Clear all interval handles so process.exit() can terminate immediately
  if (heartbeatInterval) { clearInterval(heartbeatInterval); heartbeatInterval = null; }
  if (dailySyncInterval) { clearInterval(dailySyncInterval); dailySyncInterval = null; }
  stopSyncManager();
  stopWelcomeDmCacheCleanup();
  
  // Execute sync database backup on shutdown
  await executeShutdownBackup().catch(err => console.error("❌ Shutdown backup error:", err.message));
  
  // Set status channel to offline — fire-and-forget, don't await (can hang if gateway is disconnecting)
  try {
    for (const [guildId, guild] of client.guilds.cache) {
      setStatusChannelOffline(guild).catch(() => null);
    }
  } catch (err) {}
  
  // Drain pending non-critical Discord sync jobs before tearing down the
  // gateway, so queued role/embed/notification writes are not silently lost.
  try {
    const { discordSyncQueue } = await import('./services/discordSyncQueue.js');
    await discordSyncQueue.close();
  } catch (_) {}

  // Destroy Discord client to close WebSocket connection
  try { client.destroy(); } catch (e) {}
  
  // closeDb now flushes chat history before closing
  try {
    const { closeClients } = await import('./database/turso.js');
    closeClients();
  } catch (_) {}
  try {
    closeMemoryDb();
    if (closeRpgDb) closeRpgDb();
  } catch (dbErr) {
    console.error("❌ Error closing databases during shutdown:", dbErr.message);
  }
  console.log("👋 Graceful shutdown complete. Exiting.");
  process.exit(0);
}

// Register listeners for terminal and OS shutdown exit signals
process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('SIGHUP', () => handleShutdown('SIGHUP'));
process.on('SIGBREAK', () => handleShutdown('SIGBREAK'));

// Global Error Catching to prevent crashes
process.on('unhandledRejection', (reason, promise) => {
  console.error('⚠️ Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('⚠️ Uncaught Exception:', error);
  // Synchronous cleanup — close DB, clear timers. Avoid async work.
  if (heartbeatInterval) { clearInterval(heartbeatInterval); heartbeatInterval = null; }
  if (dailySyncInterval) { clearInterval(dailySyncInterval); dailySyncInterval = null; }
  stopSyncManager();
  stopWelcomeDmCacheCleanup();
  try { client.destroy(); } catch (_) {}
  try {
    // Dynamic import of closeClients — safe because libsql module already loaded
    import('./database/turso.js').then(m => m.closeClients()).catch(() => null);
  } catch (_) {}
  try {
    closeMemoryDb();
    if (closeRpgDb) closeRpgDb();
  } catch (dbErr) {
    console.error("❌ Error closing databases during crash:", dbErr.message);
  }
  process.exit(1);
});

// Log In
if (process.env.DISCORD_TOKEN && process.env.DISCORD_TOKEN !== "YOUR_DISCORD_BOT_TOKEN_HERE") {
  client.login(process.env.DISCORD_TOKEN).catch(err => {
    console.error("❌ Failed to log in to Discord. Check if your token is correct.");
    console.error(err);
  });
} else {
  console.warn("⚠️ DISCORD_TOKEN is missing or set to placeholder. Configure your .env file to run the live bot.");
  console.log("👉 Tests are archived under archive/dev-tests/.");
}
