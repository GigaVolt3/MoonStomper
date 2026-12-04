import 'dotenv/config';
import { syncDatabases } from './database/turso.js';
import { closeDb as closeMemoryDb, initMemoryDb } from './database/memoryDb.js';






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
          headers: { Authorization: `Bot ${token}` }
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
          headers: { Authorization: `Bot ${token}` }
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


async function startWeb() {
  console.log('🚀 Starting MoonStomper Web Dashboard Process...');


  try {
    await syncDatabases();
    console.log('✅ Databases synced for Web Dashboard.');
  } catch (err) {
    console.error('❌ Failed to sync databases for Web Dashboard:', err);
  }


  await initMemoryDb();

  try {
    const { restoreAppChatDbIfNeeded } = await import('./database/appChatGithubSync.js');
    await restoreAppChatDbIfNeeded();
  } catch (err) {
    console.warn('[AppChatSync] Boot restore notice:', err.message);
  }


  fetchAndCacheAvatars().catch(() => {});

  try {
    const { startDashboardServer } = await import('./dashboard/server.js');

    const dummyClient = {
      isDummy: true,
      ws: { ping: 0, readyStatus: 0 },
      guilds: {
        cache: {
          get: () => null,
          size: 0,
          reduce: () => 0
        }
      },
      channels: {
        cache: { size: 0 }
      },
      users: {
        cache: { get: () => null },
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

  try {
    const { stopAppChatBackupScheduler, flushAppChatOnShutdown } = await import('./database/appChatGithubSync.js');
    stopAppChatBackupScheduler();
    await flushAppChatOnShutdown({ timeoutMs: 8000 });
  } catch {}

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
  process.exit(1);
});

startWeb();
