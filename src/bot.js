import 'dotenv/config';

import _discordPkg from 'discord.js';
const { Client, GatewayIntentBits, Collection, Partials, Options  } = _discordPkg;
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
import * as clusterCmd from './commands/cluster.js';
import * as setCmd from './commands/set.js';
import * as exchangeCodeCmd from './commands/exchangecode.js';

import { startHourlyLogger } from './utils/hourlyLogger.js';
import { syncActiveMemberThreads, setStatusChannelOnline, setStatusChannelOffline } from './utils/activeMemberSync.js';
import { startBotDreamsScheduler, stopBotDreamsScheduler } from './utils/botDreams.js';
import { startBackgroundThinkingScheduler, stopBackgroundThinkingScheduler } from './utils/backgroundThinking.js';
import { scheduleAFKMaintenance, stopAFKMaintenance } from './utils/maintenance.js';
import { getGuildApproval, saveGuildApproval, stopWelcomeDmCacheCleanup } from './database/db.js';
import { closeDb as closeMemoryDb, initMemoryDb } from './database/memoryDb.js';
import { setClient } from './utils/clientInstance.js';

import { startEventScheduler } from './services/eventSyncService.js';
import { installBotSilenceGuard, startSilenceWatcher } from './utils/botSilence.js';
import { startBridgeServer } from './services/voiceBridge.js';


await initMemoryDb();

import { startSyncManager, isBotActive, executeShutdownBackup, registerActivationCallback, stopSyncManager } from './utils/syncManager.js';
import { flushAllBeforeExit } from './utils/shutdown.js';
import { startClusterMonitor } from './utils/instanceRegistry.js';
import { recordPresence, primeFromClient } from './services/discordPresence.js';


import { handleMessageCreate } from './events/messageCreate.js';
import { handleInteractionCreate } from './events/interactionCreate.js';
import { registerGuildEvents, sendPendingWelcomeDMs, sendPendingGameUsernameDMs } from './events/guildEvents.js';
import { registerCommands } from './register-commands.js';


import { syncDatabases } from './database/turso.js';
await syncDatabases().catch(() => null);



const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.MessageContent
  ],
  partials: [
    Partials.Channel,
    Partials.Message
  ],
  makeCache: Options.cacheWithLimits({
    ...Options.DefaultMakeCacheSettings,
    MessageManager: 50,
    PresenceManager: 0,
    ThreadManager: 20,
    ThreadMemberManager: 0,




    VoiceStateManager: Infinity,
    GuildMemberManager: {
      maxSize: 200,
      keepOverLimit: member => member.id === client.user.id,
    },
    UserManager: 200,
  })
});



installBotSilenceGuard();
startSilenceWatcher();

startBridgeServer();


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
client.commands.set(clusterCmd.data.name, clusterCmd);
client.commands.set(setCmd.data.name, setCmd);
client.commands.set(exchangeCodeCmd.data.name, exchangeCodeCmd);


client.on('messageCreate', async (message) => {
  await handleMessageCreate(client, message);
});

client.on('interactionCreate', async (interaction) => {
  await handleInteractionCreate(client, interaction);
});



client.on('presenceUpdate', (_old, newP) => {
  const uid = newP?.userId ?? newP?.member?.id;
  if (uid) recordPresence(uid, newP.status);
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


  try {
    const { syncGithubDatabaseBidirectional, isGithubDbConfigured } = await import('./database/githubDbSync.js');
    if (isGithubDbConfigured()) {
      console.log('🔄 [Activation Sync] Checking Git version and smart syncing with GitHub repository...');
      await syncGithubDatabaseBidirectional();
    }
  } catch (err) {
    console.error('❌ [Activation Sync] Failed to sync with GitHub Database:', err.message);
  }

  console.log('⚡ [SyncManager] Activating Bot operations, starting schedulers and initial sweeps...');

  try {
    console.log('🔄 [Auto-Register] Automatically registering commands on startup...');
    await registerCommands(c.user.id, process.env.DISCORD_TOKEN, process.env.DISCORD_TEST_GUILD_ID, false);
    console.log('✅ [Auto-Register] Commands registered successfully.');
  } catch (err) {
    console.error('❌ [Auto-Register] Failed to register commands:', err.message);
  }



  startBackgroundThinkingScheduler(c);


  startBotDreamsScheduler(c);


  scheduleAFKMaintenance();


  startEventScheduler(c);


  (async () => {
    for (const [, guild] of c.guilds.cache) {

      const approval = getGuildApproval(guild.id);
      if (approval.status === 'unknown') {
        saveGuildApproval(guild.id, guild.name, 'pending', null, { nameplate: true, ai: true });
        console.log(`📋 [Startup] Initialized guild approval status as PENDING for new/unregistered server: ${guild.name} (${guild.id})`);
      }

      console.log(`🔄 [Startup] Syncing active members for guild: ${guild.name}`);




      await syncActiveMemberThreads(guild).catch(err => {
        console.error(`❌ Error during initial sync for ${guild.name}:`, err);
      });

      await setStatusChannelOnline(guild).catch(err => console.error('Error setting status channel online:', err));
    }


    await sendPendingWelcomeDMs(c).catch(err => {
      console.error('❌ Error during pending welcome DM sweep:', err);
    });


    await sendPendingGameUsernameDMs(c).catch(err => {
      console.error('❌ Error during pending game username DM sweep:', err);
    });
  })();
}


client.once('clientReady', async (c) => {
  setClient(c);
  primeFromClient(c);


  try {
    const { startPresenceRefreshScheduler } = await import('./services/discordPresence.js');
    startPresenceRefreshScheduler(c);
  } catch {}
  console.log(`🤖 MoonStomper is online! Logged in as ${c.user.tag}`);
  console.log(`🔗 Invite link: https://discord.com/oauth2/authorize?client_id=${c.user.id}&permissions=275146411008&scope=bot%20applications.commands`);


  startHourlyLogger(c);


  registerActivationCallback(async (clientObj) => {
    await activateBot(clientObj);
  });


  await startSyncManager(c);


  startClusterMonitor();



  if (!isBotActive()) {
    console.log('[SyncManager] Bot initialized in STANDBY state. Schedulers and sweeps deferred.');
  }



  const SYNC_INTERVAL_MS = 30 * 60 * 1000;
  heartbeatInterval = setInterval(async () => {
    if (!isBotActive()) return;
    console.log('🔄 [Heartbeat] Running 30-minute sync sweep...');
    for (const [, guild] of c.guilds.cache) {
      await syncActiveMemberThreads(guild).catch(err => {
        console.error(`❌ [Heartbeat] Error syncing guild ${guild.name}:`, err);
      });

      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }, SYNC_INTERVAL_MS);



  const PERIODIC_SYNC_INTERVAL = 4 * 60 * 60 * 1000;
  dailySyncInterval = setInterval(async () => {
    if (!isBotActive()) return;
    try {
      const { syncGithubDatabaseBidirectional, isGithubDbConfigured } = await import('./database/githubDbSync.js');
      if (isGithubDbConfigured()) {
        console.log('🔄 [Periodic Sync] Running 4-hour 2-way GitHub database synchronization with Git diff check...');
        await syncGithubDatabaseBidirectional();
      }
    } catch (err) {
      console.error('❌ [Periodic Sync] Automatic database sync failed:', err.message);
    }
  }, PERIODIC_SYNC_INTERVAL);
});



let isShuttingDown = false;
async function handleShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n🛑 Received signal ${signal}. Shutting down gracefully...`);


  stopBotDreamsScheduler();
  stopBackgroundThinkingScheduler();
  stopAFKMaintenance();


  if (heartbeatInterval) { clearInterval(heartbeatInterval); heartbeatInterval = null; }
  if (dailySyncInterval) { clearInterval(dailySyncInterval); dailySyncInterval = null; }
  stopSyncManager();
  stopWelcomeDmCacheCleanup();


  // Bounded so a hung GitHub push cannot run into the platform's hard kill
  // before the databases are closed cleanly.
  const budgetMs = parseInt(process.env.SHUTDOWN_BACKUP_BUDGET_MS || '', 10) || 25000;
  await Promise.race([
    executeShutdownBackup().catch(err => console.error("❌ Shutdown backup error:", err.message)),
    new Promise((resolve) => setTimeout(() => {
      console.error(`[Shutdown] Backup exceeded ${budgetMs}ms — closing anyway.`);
      resolve();
    }, budgetMs)),
  ]);


  try {
    for (const [, guild] of client.guilds.cache) {
      setStatusChannelOffline(guild).catch(() => null);
    }
  } catch {}


  try { client.destroy(); } catch {}


  try {
    const { closeClients } = await import('./database/turso.js');
    closeClients();
  } catch {}
  try {
    await closeMemoryDb();
  } catch (dbErr) {
    console.error("❌ Error closing databases during shutdown:", dbErr.message);
  }
  console.log("👋 Graceful shutdown complete. Exiting.");
  process.exit(0);
}


process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('SIGHUP', () => handleShutdown('SIGHUP'));
process.on('SIGBREAK', () => handleShutdown('SIGBREAK'));


process.on('unhandledRejection', (reason, promise) => {
  console.error('⚠️ Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('⚠️ Uncaught Exception:', error);

  if (heartbeatInterval) { clearInterval(heartbeatInterval); heartbeatInterval = null; }
  if (dailySyncInterval) { clearInterval(dailySyncInterval); dailySyncInterval = null; }
  stopSyncManager();
  stopWelcomeDmCacheCleanup();
  flushAllBeforeExit('uncaughtException', { budgetMs: 10000 }).finally(() => {
    try { client.destroy(); } catch {}
    process.exit(1);
  });
});


if (process.env.DISCORD_TOKEN && process.env.DISCORD_TOKEN !== "YOUR_DISCORD_BOT_TOKEN_HERE") {
  client.login(process.env.DISCORD_TOKEN).catch(err => {
    console.error("❌ Failed to log in to Discord. Check if your token is correct.");
    console.error(err);
  });
} else {
  console.warn("⚠️ DISCORD_TOKEN is missing or set to placeholder. Configure your .env file to run the live bot.");
  console.log("👉 Tests are archived under archive/dev-tests/.");
}
