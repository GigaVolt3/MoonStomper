import 'dotenv/config';
import { syncDatabases } from './database/turso.js';
import { closeDb as closeMemoryDb, initMemoryDb } from './database/memoryDb.js';

let closeRpgDb = null;
try {
  const gameDb = await import('./game/database/db.js');
  closeRpgDb = gameDb.closeDb;
} catch (err) {
  console.log('ℹ️ [Game Plugin] Game database module not found. Skipping closeDb initialization.');
}

// Initialize the web server
async function startWeb() {
  console.log('🚀 Starting MoonStomper Web Dashboard Process...');
  
  // Sync databases for web layer to ensure it has latest approval states on boot
  try {
    await syncDatabases();
    console.log('✅ Databases synced for Web Dashboard.');
  } catch (err) {
    console.error('❌ Failed to sync databases for Web Dashboard:', err);
  }

  // Initialize memory database schemas (creates tables like guild_approval)
  await initMemoryDb();

  try {
    const { startDashboardServer } = await import('./dashboard/server.js');
    // Start dashboard with dummy clientInstance since bot runs in a separate process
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
  } catch (err) {
    console.error('❌ Failed to start dashboard server:', err);
  }
}

// Shutdown Handler
let isShuttingDown = false;
async function handleShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n🛑 Received signal ${signal}. Shutting down gracefully...`);

  // Drain queued non-critical Discord sync jobs before exiting so mirrors
  // enqueued from web routes are not lost.
  try {
    const { discordSyncQueue } = await import('./services/discordSyncQueue.js');
    await discordSyncQueue.close();
  } catch (_) {}

  // closeDb now flushes before closing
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
