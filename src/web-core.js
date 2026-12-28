import 'dotenv/config';
import { syncDatabases } from './database/turso.js';
import { closeDb as closeMemoryDb, initMemoryDb } from './database/memoryDb.js';
import { flushAllBeforeExit } from './utils/shutdown.js';






async function fetchAndCacheAvatars() {
  const token = process.env.DISCORD_TOKEN;
  if (!token) return;

  try {
    const { upsertDiscordUser } = await import('./database/eventsDb.js');
    const { memoryAll } = await import('./database/turso.js');

    const guilds = await memoryAll("SELECT guild_id FROM guild_approval WHERE status = 'approved'");
    if (!guilds.length) return;

    let cached = 0;
    for (const { guild_id } of guilds) {
      try {
        const resp = await fetch(`https://discord.com/api/v10/guilds/${guild_id}/members?limit=1000`, {
          headers: { Authorization: `Bot ${token}` },
          signal: AbortSignal.timeout(15000)
        });
        if (!resp.ok) continue;
        const members = await resp.json();
        for (const m of members) {
          if (m.user?.bot) continue;
          const avatarHash = m.user?.avatar;
          const avatarUrl = avatarHash
            ? `https://cdn.discordapp.com/avatars/${m.user.id}/${avatarHash}.png?size=128`
            : '';
          upsertDiscordUser(m.user.id, m.user.username, '', '', avatarUrl);
          cached++;
        }
      } catch {}
    }
    if (cached > 0) console.log(`[Avatars] Cached ${cached} member avatars from Discord API.`);


    for (const { guild_id } of guilds) {
      try {
        const resp = await fetch(`https://discord.com/api/v10/guilds/${guild_id}?with_counts=false`, {
          headers: { Authorization: `Bot ${token}` },
          signal: AbortSignal.timeout(15000)
        });
        if (!resp.ok) continue;
        const g = await resp.json();
        if (g.icon) {
          const iconUrl = `https://cdn.discordapp.com/icons/${guild_id}/${g.icon}.png?size=128`;
          try {
            const { memoryRun } = await import('./database/turso.js');
            await memoryRun('UPDATE guild_approval SET guild_icon = ? WHERE guild_id = ?', [iconUrl, guild_id]);
            console.log(`[Avatars] Cached guild icon for ${g.name}`);
          } catch (e) {
            console.warn(`[Avatars] Failed to cache guild icon for ${guild_id}:`, e.message);
          }
        }
      } catch {}
    }
  } catch (e) {
    console.warn('[Avatars] Failed to cache avatars:', e.message);
  }
}


let githubSchedulersStarted = false;

async function startWeb() {
  console.log('🚀 Starting MoonStomper Web Dashboard Process...');


  await initMemoryDb();

  try {
    await syncDatabases();
    console.log('✅ Databases synced for Web Dashboard.');
  } catch (err) {
    console.error('❌ Failed to sync databases for Web Dashboard:', err);
  }

  try {
    const { restoreAppChatDbIfNeeded } = await import('./database/appChatGithubSync.js');
    await restoreAppChatDbIfNeeded();
  } catch (err) {
    console.warn('[AppChatSync] Boot restore notice:', err.message);
  }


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

  fetchAndCacheAvatars().catch(() => {});

  try {
    globalThis.__embeddedDashboard = true;
    const { startDashboardServer } = await import('./dashboard/server.js');

    // An empty Map answers every lookup and loop the routes make; discord.js
    // caches also have reduce().
    const emptyCache = () => Object.assign(new Map(), { reduce: (fn, start) => start });
    const dummyClient = {
      isDummy: true,
      ws: { ping: 0, readyStatus: 0 },
      guilds: {
        cache: emptyCache()
      },
      channels: {
        cache: emptyCache()
      },
      users: {
        cache: emptyCache(),
        fetch: async () => null
      },
      user: {
        username: 'MoonStomper (Web)',
        displayAvatarURL: () => '',
        id: '0'
      }
    };
    startDashboardServer(dummyClient);
    import('./database/appChatGithubSync.js')
      .then(({ startAppChatBackupScheduler }) => startAppChatBackupScheduler())
      .catch((err) => console.warn('[AppChatSync] Scheduler start skipped:', err.message));
    if (!githubSchedulersStarted) {
      const { isBotActive } = await import('./utils/syncManager.js');
      const { isSelfPrimary } = await import('./utils/instanceRegistry.js');
      if (!isBotActive() && !isSelfPrimary()) {
        console.log('[GithubDbSync] Schedulers not started: this instance is not ACTIVE/leader.');
      } else {
        githubSchedulersStarted = true;
        import('./database/githubDbSync.js')
          .then((m) => {
            m.startPriorityDbSyncScheduler();
            m.startGithubDbBackupScheduler(m.getGithubDbFullSyncIntervalMs());
          })
          .catch((err) => { githubSchedulersStarted = false; console.warn('[GithubDbSync] Scheduler start skipped:', err.message); });
      }
    }
    import('./utils/groqModelCatalog.js')
      .then(({ startGroqModelCatalog }) => startGroqModelCatalog())
      .catch((err) => console.warn('[GroqCatalog] Startup skipped:', err.message));
  } catch (err) {
    console.error('❌ Failed to start dashboard server:', err);
  }
}


let isShuttingDown = false;
async function handleShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  globalThis.__shutdownInProgress = true;
  globalThis.__setExitReason?.(`signal:${signal}`);
  console.log(`\n🛑 Received signal ${signal}. Shutting down gracefully...`);

  // Requests that are still writing must finish before the last backup.
  try { await globalThis.__closeDashboardHttp?.(); } catch {}

  // flushAllBeforeExit runs executeShutdownBackup (main DB) plus
  // flushAppChatOnShutdown for the encrypted app-chat snapshot.
  await flushAllBeforeExit(signal).catch(() => null);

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
  flushAllBeforeExit('uncaughtException', { budgetMs: 10000 }).finally(() => process.exit(1));
});

startWeb();
