import 'dotenv/config';







import { closeDb as closeMemoryDb, initMemoryDb, registerCacheManager as registerMemoryCacheManager } from './database/memoryDb.js';

import resourceManager, { StartupScheduler } from './utils/resourceManager.js';
import { flushAllBeforeExit } from './utils/shutdown.js';







import fs from 'fs';
globalThis.__exitReason = 'unset';
globalThis.__setExitReason = (r) => { globalThis.__exitReason = r; };
// Dashboard embedded in this process: its signal handler closes HTTP only
// and never calls process.exit (index.js owns shutdown below).
globalThis.__embeddedDashboard = true;
process.on('exit', (code) => {
  try {
    fs.writeSync(2, `\n[Exit] process exiting code=${code} reason=${globalThis.__exitReason}\n`);
  } catch {}
});

const scheduler = new StartupScheduler(resourceManager);




const MEM_PROFILE = process.env.MEM_PROFILE || 'full';
const PROFILE_RANK = { bare: 0, db: 1, http: 2, discord: 3, full: 4 }[MEM_PROFILE] ?? 4;
if (process.env.MEM_PROFILE) {
  console.log(`[MEM_PROFILE] mode=${MEM_PROFILE}`);
  const t0 = Date.now();
  setInterval(() => {
    const m = process.memoryUsage();
    const handles = process._getActiveHandles?.().length ?? 0;
    console.log(`[MEM_PROFILE:${MEM_PROFILE}] t=${Math.round((Date.now() - t0) / 1000)}s rss=${Math.round(m.rss / 1048576)}MB heap=${Math.round(m.heapUsed / 1048576)}MB ext=${Math.round(m.external / 1048576)}MB ab=${Math.round((m.arrayBuffers || 0) / 1048576)}MB handles=${handles}`);
  }, 5000);
}



resourceManager.start();
console.log(`[Resource] RAM ceiling ${resourceManager.memoryLimitMb}MB (cgroup/env/host), OOM guard exits 40MB short`);




resourceManager.on('oomApproaching', (rssMb, limitMb) => {
  console.error(`[OOMGuard] RSS ${rssMb}MB at ceiling (${limitMb}MB) — forcing traced restart`);
  globalThis.__setExitReason(`oom-guard:${rssMb}mb-of-${limitMb}mb`);
  flushAllBeforeExit('oom-guard', { budgetMs: 8000 }).finally(() => process.exit(70));
});



const { memCheckpoint } = await import('./utils/resourceManager.js');
try {
  const { startMemoryTelemetry } = await import('./utils/memoryTelemetry.js');
  startMemoryTelemetry(5000);
} catch {}
try {
  const { startPressureController, registerCacheTrimmer } = await import('./utils/memoryPressure.js');
  startPressureController(5000);

  registerCacheTrimmer(() => import('./database/turso.js').then(m => m.invalidateTursoCache?.()).catch(() => null));
  registerCacheTrimmer(() => import('./database/db.js').then(m => m.clearDbCaches?.()).catch(() => null));
} catch {}
try {
  const { enableDiagnostics } = await import('./utils/diagnostics.js');
  enableDiagnostics();
} catch {}
memCheckpoint('boot:start');
if (PROFILE_RANK >= 1) {
  try {
    await initMemoryDb();
  } catch (err) {
    console.warn('[Startup] Early DB init notice:', err.message);
  }
  try {
    const { restoreAppChatDbIfNeeded } = await import('./database/appChatGithubSync.js');
    await restoreAppChatDbIfNeeded();
  } catch (err) {
    console.warn('[AppChatSync] Boot restore notice:', err.message);
  }
}
// Fail-fast: never serve an empty DB when GitHub is the durable store.
// Platform restart (Render) retries hydration instead of serving empty state
// that could later overwrite the remote snapshot.
if (PROFILE_RANK >= 1) {
  try {
    const { isGithubDbConfigured, isGithubExportBlocked, reloadExportManifest } = await import('./database/githubDbSync.js');
    reloadExportManifest();
    if (isGithubDbConfigured() && isGithubExportBlocked()) {
      const { db, memoryDbHasUserRows } = await import('./database/memoryDb.js');
      let hasRows = false;
      try { hasRows = memoryDbHasUserRows(db); } catch {}
      if (!hasRows) {
        console.error('[Startup] GitHub DB configured but boot restore failed (exports blocked) — exiting so the platform restarts instead of serving empty/stale state.');
        process.exit(1);
      }
      console.warn('[Startup] Boot GitHub restore failed, but local database has user rows (e.g. from peer restore) — serving with GitHub exports blocked until a GitHub pull succeeds.');
    }
    // Same rule for app accounts (app-chat.db): if its snapshot could not be
    // restored, logins would fail for every user and new signups would never
    // be backed up. Exit so the platform retries the restore.
    const { isAppChatBackupConfigured, isAppChatBootRestoreFailed, restoreAppChatDbIfNeeded: retryAppChatRestore } = await import('./database/appChatGithubSync.js');
    // Retry a transient GitHub failure a couple of times before restarting.
    for (const waitMs of [5000, 15000]) {
      if (!isAppChatBackupConfigured() || !isAppChatBootRestoreFailed()) break;
      console.warn(`[AppChatSync] Boot restore failed — retrying in ${waitMs / 1000}s.`);
      await new Promise((r) => setTimeout(r, waitMs));
      await retryAppChatRestore().catch(() => null);
    }
    if (isAppChatBackupConfigured() && isAppChatBootRestoreFailed()) {
      console.error('[Startup] App accounts backup configured but app-chat.db restore failed — exiting so the platform restarts instead of serving an empty accounts table.');
      process.exit(1);
    }
  } catch (err) {
    console.warn('[Startup] Empty-DB fail-fast check skipped:', err.message);
  }
}
memCheckpoint('boot:after-initMemoryDb(restore+schema)');

// One-time correction for the Tuesday -> Monday 15:00 cycle: reports filed
// under the old Sunday cutoff are re-filed and their weekly snapshots rebuilt.
if (PROFILE_RANK >= 1) {
  try {
    const { markTableDirty } = await import('./database/githubDbSync.js');
    markTableDirty('reward_schedules');
    markTableDirty('reward_campaigns');
  } catch {}
  try {
    const { reconcileWeeklyTiming } = await import('./database/guildActivityDb.js');
    const fixed = reconcileWeeklyTiming();
    if (fixed.moved) {
      console.log(`[reward-timing] re-filed ${fixed.moved} report(s); rebuilt ${fixed.rebuilt.length} week(s)`);
    }
  } catch (err) {
    console.warn('[reward-timing] reconciliation skipped:', err.message);
  }
}


if (PROFILE_RANK >= 2) {
  try {
    const { startDashboardServer } = await import('./dashboard/server.js');
    startDashboardServer();
    import('./database/appChatGithubSync.js')
      .then(({ startAppChatBackupScheduler }) => startAppChatBackupScheduler())
      .catch((err) => console.warn('[AppChatSync] Scheduler start skipped:', err.message));
    import('./utils/cpuProfiler.js')
      .then(({ startCpuDiagnostics }) => startCpuDiagnostics())
      .catch((err) => console.warn('[CpuProfile] Start skipped:', err.message));
    import('./utils/groqModelCatalog.js')
      .then(({ startGroqModelCatalog }) => startGroqModelCatalog())
      .catch((err) => console.warn('[GroqCatalog] Startup skipped:', err.message));
  } catch (err) {
    console.error('[Dashboard] Early startup warning:', err.message);
  }
}
memCheckpoint('boot:after-dashboard-bind');


scheduler.addPhase('Core', [

  () => {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      console.error('[Security] JWT_SECRET must be set and at least 32 characters long.');
      process.exit(1);
    }
  },

  () => registerMemoryCacheManager(),
  async () => {
    const { registerCacheManager } = await import('./database/db.js');
    registerCacheManager();
  },
], { concurrency: 2, delay: 0 });


scheduler.addPhase('Services', [
  async () => {

    await import('./utils/syncManager.js');
    await import('./events/messageCreate.js');
    await import('./events/interactionCreate.js');
    await import('./events/guildEvents.js');
  },

  async () => {
    const { syncDatabases } = await import('./database/turso.js');
    await syncDatabases().catch(err => console.warn('[Startup] DB sync notice:', err.message));
    // On a new release the old server still runs for a while and writes a final
    // save when it stops. The sync above can be too early for it.
    const lateSave = setTimeout(() => {
      import('./database/githubDbSync.js').then((m) => m.pullFromGithub({ addOnly: true })).catch(() => null);
    }, 2 * 60 * 1000);
    lateSave.unref?.();
  },
], { concurrency: 2, delay: 500, dependsOn: ['Core'] });





let client;
scheduler.addPhase('DiscordClient', [
  async () => {
    const _discordPkg = (await import('discord.js')).default;
    const { Client, GatewayIntentBits, Collection, Partials, Options } = _discordPkg;
    const { installBotSilenceGuard, startSilenceWatcher } = await import('./utils/botSilence.js');

    client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.MessageContent,
      ],
      partials: [Partials.Channel, Partials.Message],
      // User text never pings @everyone or @here. AI replies also block role pings.
      // deliberate @everyone posts opt in per-send.
      allowedMentions: { parse: ['users', 'roles'], repliedUser: true },
      makeCache: Options.cacheWithLimits({
        ...Options.DefaultMakeCacheSettings,
        MessageManager: 50,




        ReactionManager: 0,
        PresenceManager: 0,
        ThreadManager: 20,
        ThreadMemberManager: 0,



        VoiceStateManager: Infinity,
        GuildMemberManager: {
          maxSize: 200,
          keepOverLimit: member => member.id === client.user.id,
        },
        UserManager: 200,
      }),




      sweepers: {
        ...Options.DefaultSweeperSettings,
        users: {
          interval: 900,
          filter: () => (user) => user.bot && user.id !== user.client.user.id,
        },
        presences: { interval: 900, filter: () => () => true },
        emojis: { interval: 900, filter: () => () => true },
        stickers: { interval: 900, filter: () => () => true },
        voiceStates: { interval: 900, filter: () => () => true },
        bans: { interval: 900, filter: () => () => true },
        stageInstances: { interval: 900, filter: () => () => true },
        invites: { interval: 900, lifetime: 600 },
        messages: { interval: 900, lifetime: 600 },
        threadMembers: { interval: 900, filter: () => () => true },
      },
    });

    installBotSilenceGuard();
    startSilenceWatcher();


    client.commands = new Collection();



    const { readFileSync } = await import('fs');
    const { dirname, join } = await import('path');
    const { fileURLToPath } = await import('url');
    const manifestPath = join(dirname(fileURLToPath(import.meta.url)), 'commands', 'manifest.json');
    for (const entry of JSON.parse(readFileSync(manifestPath, 'utf8'))) {
      client.commands.set(entry.name, {
        data: { name: entry.name },
        execute: async (interaction) => {
          const mod = await import(`./commands/${entry.name}.js`);
          return mod.execute(interaction);
        },
      });
    }
  },
], { concurrency: 1, delay: 0, dependsOn: ['Services'] });



let heartbeatInterval = null;
let dailySyncInterval = null;

scheduler.addPhase('DiscordLogin', [
  async () => {
    const { handleMessageCreate } = await import('./events/messageCreate.js');
    const { handleInteractionCreate } = await import('./events/interactionCreate.js');
    const { registerGuildEvents, sendPendingWelcomeDMs, sendPendingGameUsernameDMs } = await import('./events/guildEvents.js');
    const { recordPresence, recordGameActivity, primeFromClient, startPresenceRefreshScheduler } = await import('./services/discordPresence.js');
    const { setClient } = await import('./utils/clientInstance.js');
    const { registerCommands } = await import('./register-commands.js');
    const { startEventScheduler } = await import('./services/eventSyncService.js');

    client.on('messageCreate', async (message) => {
      await handleMessageCreate(client, message);
    });
    client.on('interactionCreate', async (interaction) => {
      await handleInteractionCreate(client, interaction);
    });

    client.on('presenceUpdate', (_old, newP) => {
      const uid = newP?.userId ?? newP?.member?.id;
      if (uid) recordPresence(uid, newP.status);
      if (uid) recordGameActivity(uid, newP.activities);
    });
    registerGuildEvents(client);


    client.once('clientReady', async (c) => {
      setClient(c);
      primeFromClient(c);



      try {
        startPresenceRefreshScheduler(c);
      } catch {}
      console.log(`🤖 MoonStomper is online! Logged in as ${c.user.tag}`);




      try {
        const { startDashboardServer, setDashboardClient } = await import('./dashboard/server.js');
        if (setDashboardClient) setDashboardClient(c);
        startDashboardServer(c);
        const { setupDashboardEvents } = await import('./events/dashboardEvents.js');
        setupDashboardEvents(c);
        const { registerCodeDiscordListener } = await import('./services/codeDiscordPoster.js');
        registerCodeDiscordListener(c);
      } catch (err) {
        console.error('❌ Failed to start dashboard server:', err.message);
      }


      try {
        await registerCommands(c.user.id, process.env.DISCORD_TOKEN, process.env.DISCORD_TEST_GUILD_ID, false);
        console.log('✅ [Auto-Register] Commands registered successfully.');
      } catch (err) {
        console.error('❌ [Auto-Register] Failed to register commands:', err.message);
      }


      startEventScheduler(c);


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
            const { startCodeSyncScheduler } = await import('./services/codeSyncService.js');
            startCodeSyncScheduler();
            const { ensurePostedCodeComponents } = await import('./services/codeDiscordPoster.js');
            await ensurePostedCodeComponents({ client: clientObj }).catch(() => null);
          } catch (err) {
            console.error('[Activation] Failed to start schedulers:', err.message);
          }
        });
        await startSyncManager(c);
      } catch (err) {
        console.error('❌ Failed to initialize sync manager:', err.message);
      }
    });


    if (process.env.DISCORD_TOKEN && process.env.DISCORD_TOKEN !== "YOUR_DISCORD_BOT_TOKEN_HERE") {
      await client.login(process.env.DISCORD_TOKEN);
    } else {
      console.warn("⚠️ DISCORD_TOKEN is missing or set to placeholder.");
    }
    memCheckpoint('boot:after-discord-login');
  },
], { concurrency: 1, delay: 1000, dependsOn: ['DiscordClient'] });




if (PROFILE_RANK >= 4) scheduler.addPhase('GuildSync', [
  async () => {
    const { isBotActive } = await import('./utils/syncManager.js');
    if (!isBotActive()) {
      console.log('[Startup] Node is in STANDBY mode — skipping eager guild approvals & member sync.');
      return;
    }


    const { getGuildApproval, saveGuildApproval } = await import('./database/db.js');
    const { setStatusChannelOnline } = await import('./utils/activeMemberSync.js');
    const batchSize = resourceManager.getConfig().guildSync.batchSize;
    const guilds = [...client.guilds.cache.values()];
    console.log(`[Startup] Registering ${guilds.length} guild approvals (lightweight)...`);

    for (let i = 0; i < guilds.length; i += batchSize) {
      const batch = guilds.slice(i, i + batchSize);
      for (const guild of batch) {
        if (resourceManager.isHigh || resourceManager.isEmergency) break;
        const approval = getGuildApproval(guild.id);
        if (approval.status === 'unknown') {
          saveGuildApproval(guild.id, guild.name, 'pending', null, { nameplate: true, ai: true });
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
    const { isBotActive } = await import('./utils/syncManager.js');
    if (!isBotActive()) {
      console.log('[DeferredSync] Node is STANDBY — skipping deferred member sync.');
      return;
    }
    console.log(`[DeferredSync] Starting deferred member sync for ${guilds.length} guilds...`);
    const { syncActiveMemberThreads } = await import('./utils/activeMemberSync.js');
    const tick = async () => {
      if (!isBotActive()) return;
      if (idx >= guilds.length) { console.log('[DeferredSync] All guilds synced.'); return; }
      if (rm.isHigh || rm.isEmergency) { setTimeout(tick, 30000); return; }
      const guild = guilds[idx++];



      if (guild.members.cache.size === 0) {
        await guild.members.fetch({ limit: 200 }).catch(() => null);
      }
      syncActiveMemberThreads(guild).catch(() => null);
      setTimeout(tick, rm.isBusy ? 5000 : 2000);
    };
    tick();
  }, SYNC_DELAY_MS);
}


if (PROFILE_RANK >= 4) scheduler.addPhase('CacheWarm', [
  async () => {
    const { isBotActive } = await import('./utils/syncManager.js');
    if (!isBotActive()) return;

    const { sendPendingWelcomeDMs, sendPendingGameUsernameDMs } = await import('./events/guildEvents.js');
    if (client.isReady()) {
      await sendPendingWelcomeDMs(client).catch(() => null);
      await sendPendingGameUsernameDMs(client).catch(() => null);
    }
  },
], { concurrency: 1, delay: 1000, dependsOn: ['GuildSync'] });



if (PROFILE_RANK >= 4) scheduler.addPhase('Background', [

  async () => {
    const SYNC_INTERVAL_MS = 30 * 60 * 1000;
    heartbeatInterval = setInterval(async () => {
      if (!client.isReady()) return;
      if (resourceManager.isEmergency) return;
      const { isBotActive } = await import('./utils/syncManager.js');
      if (!isBotActive()) return;
      const { syncActiveMemberThreads } = await import('./utils/activeMemberSync.js');
      for (const guild of client.guilds.cache.values()) {
        if (resourceManager.isHigh) break;
        await syncActiveMemberThreads(guild).catch(() => null);
        await new Promise(r => setTimeout(r, 50));
      }
    }, SYNC_INTERVAL_MS);
  },

  async () => {
    const DAILY_SYNC_INTERVAL = 24 * 60 * 60 * 1000;
    dailySyncInterval = setInterval(async () => {
      if (resourceManager.isHigh || resourceManager.isEmergency) return;
      const { isBotActive } = await import('./utils/syncManager.js');
      if (!isBotActive()) return;
      try {
        const { syncDatabases } = await import('./database/turso.js');
        await syncDatabases();
      } catch (err) {
        console.error('❌ [Daily Sync] Failed:', err.message);
      }
    }, DAILY_SYNC_INTERVAL);
  },

  async () => {
    const { startRewardScheduler } = await import('./services/rewardScheduler.js');
    startRewardScheduler();
  },

  async () => {
    const { isBotActive } = await import('./utils/syncManager.js');
    if (!isBotActive()) return;
    const { startCodeSyncScheduler } = await import('./services/codeSyncService.js');
    startCodeSyncScheduler();
  },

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

if (PROFILE_RANK >= 3) {
  if (process.env.DISCORD_TOKEN && process.env.DISCORD_TOKEN !== "YOUR_DISCORD_BOT_TOKEN_HERE") {
    scheduler.execute().catch(err => {
      console.error('❌ Startup failed:', err);
      process.exit(1);
    });
  } else {
    console.warn("⚠️ DISCORD_TOKEN is missing or set to placeholder. Configure your .env file to run the live bot.");
  }
}















const SHUTDOWN_BACKUP_BUDGET_MS = parseInt(process.env.SHUTDOWN_BACKUP_BUDGET_MS || '25000', 10);
const APP_CHAT_SHUTDOWN_BUDGET_MS = 18000;
let isShuttingDown = false;

async function handleShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  globalThis.__shutdownInProgress = true;
  globalThis.__setExitReason?.(`signal:${signal}`);
  console.log(`\n🛑 Received signal ${signal}. Shutting down gracefully...`);



  const maxBackupBudget = Math.max(SHUTDOWN_BACKUP_BUDGET_MS, APP_CHAT_SHUTDOWN_BUDGET_MS);
  const hardExit = setTimeout(() => {
    console.error('[Shutdown] Budget exhausted — forcing exit.');
    process.exit(0);
  }, Math.max(3000, maxBackupBudget + 7000));
  hardExit.unref?.();

  resourceManager.stop();
  // Requests that are still writing must finish before the last backup.
  try { await globalThis.__closeDashboardHttp?.(); } catch {}
  try {
    const { stopBotDreamsScheduler } = await import('./utils/botDreams.js');
    stopBotDreamsScheduler();
  } catch {}
  try {
    const { stopBackgroundThinkingScheduler } = await import('./utils/backgroundThinking.js');
    stopBackgroundThinkingScheduler();
  } catch {}
  try {
    const { stopAFKMaintenance } = await import('./utils/maintenance.js');
    stopAFKMaintenance();
  } catch {}

  if (heartbeatInterval) { clearInterval(heartbeatInterval); heartbeatInterval = null; }
  if (dailySyncInterval) { clearInterval(dailySyncInterval); dailySyncInterval = null; }
  try {
    const { stopEventScheduler } = await import('./services/eventSyncService.js');
    stopEventScheduler();
  } catch {}
  try {
    const { stopCodeSyncScheduler } = await import('./services/codeSyncService.js');
    stopCodeSyncScheduler();
  } catch {}
  try {
    const { stopSyncManager } = await import('./utils/syncManager.js');
    stopSyncManager();
  } catch {}
  try {
    const { stopGithubDbPullScheduler } = await import('./database/githubDbSync.js');
    stopGithubDbPullScheduler();
  } catch {}
  try {
    const { stopWelcomeDmCacheCleanup } = await import('./database/db.js');
    stopWelcomeDmCacheCleanup();
  } catch {}
  try {
    const { stopAppChatBackupScheduler } = await import('./database/appChatGithubSync.js');
    stopAppChatBackupScheduler();
  } catch {}



  const backup = import('./utils/syncManager.js')
    .then(m => m.executeShutdownBackup())
    .catch(() => null);
  const appChatBackup = import('./database/appChatGithubSync.js')
    .then(m => m.flushAppChatOnShutdown({ timeoutMs: APP_CHAT_SHUTDOWN_BUDGET_MS }))
    .catch(() => null);
  // Screenshot backups that waited out a GitHub pause; the disk is wiped after this.
  const imageBackup = import('./services/guildActivityImageStore.js')
    .then(m => (m.pendingImageMirrorCount() ? m.flushPendingImageMirrors() : 0))
    .catch(() => null);
  let backupTimedOut = false;
  await Promise.all([
    Promise.race([
      backup,
      new Promise((r) => {
        const t = setTimeout(() => { backupTimedOut = true; r(); }, SHUTDOWN_BACKUP_BUDGET_MS);
        t.unref?.();
      }),
    ]),
    Promise.race([
      imageBackup,
      new Promise((r) => {
        const t = setTimeout(() => r(), APP_CHAT_SHUTDOWN_BUDGET_MS);
        t.unref?.();
      }),
    ]),
    Promise.race([
      appChatBackup,
      new Promise((r) => {
        const t = setTimeout(() => r(), APP_CHAT_SHUTDOWN_BUDGET_MS);
        t.unref?.();
      }),
    ]),
  ]);
  if (backupTimedOut) console.warn('[Shutdown] GitHub snapshot exceeded its budget — closing anyway.');

  try {
    for (const guild of client.guilds.cache.values()) {
      const { setStatusChannelOffline } = await import('./utils/activeMemberSync.js');
      setStatusChannelOffline(guild).catch(() => null);
    }
  } catch {}

  try { client.destroy(); } catch {}
  try {
    const { closeClients } = await import('./database/turso.js');
    closeClients();
  } catch {}
  try {
    const { closeAppDb } = await import('./database/appChatDb.js');
    closeAppDb();
  } catch {}
  try {
    await closeMemoryDb();
  } catch {}
  clearTimeout(hardExit);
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
  globalThis.__setExitReason?.('uncaughtException');

  try { fs.writeSync(2, `⚠️ Uncaught Exception: ${error?.stack || error}\n`); } catch {}
  console.error('⚠️ Uncaught Exception:', error);
  if (heartbeatInterval) { clearInterval(heartbeatInterval); }
  if (dailySyncInterval) { clearInterval(dailySyncInterval); }

  flushAllBeforeExit('uncaughtException', { budgetMs: 10000 }).finally(() => {
    try { client.destroy(); } catch {}
    process.exit(1);
  });
});
