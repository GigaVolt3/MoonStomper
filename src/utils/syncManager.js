import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import simpleGit from 'simple-git';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Environment Settings & State
let BOT_ROLE = 'PRIMARY';
let OWNER_ID = '533451328014385182';
let botState = 'ACTIVE'; 
let clientInstance = null;
let syncChannel = null;
let heartbeatInterval = null;
let secondaryMonitorInterval = null;
let updateCheckInterval = null;
let lastHeartbeatTime = Date.now();
let lastSeenHeartbeatId = null;
let lastHeartbeatSeenTime = Date.now();

export function isBotActive() {
  return botState === 'ACTIVE';
}

export function getBotState() {
  return botState;
}

let activationCallback = null;

export function registerActivationCallback(cb) {
  activationCallback = cb;
}

async function triggerActivationCallback() {
  if (activationCallback) {
    try {
      await activationCallback(clientInstance);
    } catch (err) {
      console.error('[SyncManager] Error running activation callback:', err.message);
    }
  }
}

async function getOrCreateSyncChannel() {
  const envChannelId = process.env.DISCORD_SYNC_CHANNEL_ID;
  if (envChannelId) {
    const channel = await clientInstance.channels.fetch(envChannelId).catch(() => null);
    if (channel) return channel;
  }

  const guildId = process.env.DISCORD_TEST_GUILD_ID;
  let guild = null;
  if (guildId) {
    guild = await clientInstance.guilds.fetch(guildId).catch(() => null);
  }
  if (!guild) {
    guild = clientInstance.guilds.cache.first();
  }
  if (!guild) return null;

  const channelName = 'bot-sync-status';
  let channel = guild.channels.cache.find(c => c.name === channelName && c.type === 0);
  if (channel) return channel;

  try {
    channel = await guild.channels.create({
      name: channelName,
      type: 0,
      permissionOverwrites: [
        {
          id: guild.roles.everyone.id,
          deny: ['ViewChannel']
        },
        {
          id: clientInstance.user.id,
          allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory']
        },
        {
          id: OWNER_ID,
          allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory']
        }
      ]
    });
    console.log(`[SyncManager] Created private sync channel #${channelName} in guild: ${guild.name}`);
    return channel;
  } catch (err) {
    console.error(`[SyncManager] Failed to create sync channel in guild ${guild.name}:`, err.message);
    return null;
  }
}

export async function startSyncManager(client) {
  clientInstance = client;

  BOT_ROLE = process.env.BOT_ROLE || 'PRIMARY';
  OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';
  botState = BOT_ROLE === 'PRIMARY' ? 'ACTIVE' : 'STANDBY';
  
  syncChannel = await getOrCreateSyncChannel();
  if (!syncChannel) {
    console.error('❌ [SyncManager] Failed to find or create sync channel. Failover features are disabled.');
    if (botState === 'ACTIVE') {
      await triggerActivationCallback();
    }
    return;
  }

  console.log(`[SyncManager] Initialized as role: ${BOT_ROLE} (Current State: ${botState})`);
  console.log(`[SyncManager] Active sync channel: #${syncChannel.name} in server: ${syncChannel.guild.name}`);

  if (BOT_ROLE === 'PRIMARY') {
    updateCheckInterval = setInterval(checkForGitUpdates, 120000);
    heartbeatInterval = setInterval(sendPrimaryHeartbeat, 30000);
    if (botState === 'ACTIVE') {
      sendPrimaryHeartbeat();
    }
  } else {
    secondaryMonitorInterval = setInterval(monitorPrimaryHeartbeat, 30000);
    await monitorPrimaryHeartbeat();
  }

  if (botState === 'ACTIVE') {
    await triggerActivationCallback();
  }
}

export function stopSyncManager() {
  if (updateCheckInterval) { clearInterval(updateCheckInterval); updateCheckInterval = null; }
  if (heartbeatInterval) { clearInterval(heartbeatInterval); heartbeatInterval = null; }
  if (secondaryMonitorInterval) { clearInterval(secondaryMonitorInterval); secondaryMonitorInterval = null; }
}

async function updatePinnedLeaderState(leaderRole) {
  if (!syncChannel) return;
  try {
    const pins = await syncChannel.messages.fetchPinned().catch(() => new Map());
    const existingPin = Array.from(pins.values()).find(m => m.content.includes('CLUSTER_LEADER:'));
    const content = `CLUSTER_LEADER: ${leaderRole} (Updated: ${new Date().toISOString()})`;
    if (existingPin) {
      if (existingPin.content !== content) {
        await existingPin.edit(content);
        console.log(`[SyncManager] Pinned cluster leader status updated to: ${leaderRole}`);
      }
    } else {
      const msg = await syncChannel.send(content);
      await msg.pin().catch(() => null);
      console.log(`[SyncManager] New cluster leader status pinned: ${leaderRole}`);
    }
  } catch (err) {
    console.error('[SyncManager] Failed to update pinned leader state:', err.message);
  }
}

async function sendPrimaryHeartbeat() {
  if (BOT_ROLE !== 'PRIMARY' || botState !== 'ACTIVE' || !syncChannel) return;
  try {
    const messages = await syncChannel.messages.fetch({ limit: 10 }).catch(() => []);
    for (const msg of messages.values()) {
      if (msg.author.id === clientInstance.user.id && msg.content.startsWith('PRIMARY_HEARTBEAT:')) {
        await msg.delete().catch(() => null);
      }
    }
    await syncChannel.send(`PRIMARY_HEARTBEAT: ${Date.now()}`);
  } catch (err) {
    console.error('[SyncManager] Error sending heartbeat:', err.message);
  }
}

async function monitorPrimaryHeartbeat() {
  if (BOT_ROLE !== 'SECONDARY' || !syncChannel) return;
  try {
    const messages = await syncChannel.messages.fetch({ limit: 20 }).catch(() => []);
    
    let newestHeartbeatMsg = null;
    for (const msg of messages.values()) {
      if (msg.content.startsWith('PRIMARY_HEARTBEAT:')) {
        if (!newestHeartbeatMsg || msg.createdTimestamp > newestHeartbeatMsg.createdTimestamp) {
          newestHeartbeatMsg = msg;
        }
      }
    }

    let primaryAlive = false;
    if (newestHeartbeatMsg) {
      const timeDiff = Date.now() - newestHeartbeatMsg.createdTimestamp;
      if (lastSeenHeartbeatId === null) {
        lastSeenHeartbeatId = newestHeartbeatMsg.id;
        lastHeartbeatSeenTime = newestHeartbeatMsg.createdTimestamp; // Set to the message time, not Date.now()
      }
      
      // Only consider primary alive if the heartbeat is actually recent (within 90s)
      if (timeDiff > 0 && timeDiff < 90000) {
        primaryAlive = true;
        lastSeenHeartbeatId = newestHeartbeatMsg.id;
        lastHeartbeatSeenTime = Date.now();
      } else if (newestHeartbeatMsg.id !== lastSeenHeartbeatId) {
        // We saw a new heartbeat message, but we still need to check if it's recent
        lastSeenHeartbeatId = newestHeartbeatMsg.id;
        if (timeDiff > 0 && timeDiff < 90000) {
          lastHeartbeatSeenTime = Date.now();
          primaryAlive = true;
        }
      } else {
        const timeSinceLastNewHeartbeat = Date.now() - lastHeartbeatSeenTime;
        if (timeSinceLastNewHeartbeat < 90000) {
          primaryAlive = true;
        }
      }
    }

    if (primaryAlive) {
      if (newestHeartbeatMsg) {
        lastHeartbeatTime = newestHeartbeatMsg.createdTimestamp;
      }
      if (botState !== 'STANDBY') {
        botState = 'STANDBY';
        const timeDiffStr = newestHeartbeatMsg ? `${Date.now() - newestHeartbeatMsg.createdTimestamp}ms` : 'unknown';
        await syncChannel.send(`BACKUP_STATUS: STANDBY (Primary is online, timestamp delta: ${timeDiffStr})`);
      }
    } else {
      if (botState === 'STANDBY') {
        console.log('[SyncManager] WARNING: Primary heartbeat lost! Activating Backup Bot.');
        botState = 'ACTIVE';
        await syncChannel.send('🚨 **Backup Bot Activated!** Primary heartbeat lost for > 60s. Taking over operations.');
        await updatePinnedLeaderState('SECONDARY');
        await triggerActivationCallback();
      }
    }
  } catch (err) {
    console.error('[SyncManager] Error monitoring heartbeat:', err.message);
  }
}

export async function handleSyncCommand(message) {
  const isSyncChannel = message.channelId === syncChannel?.id;
  const isOwner = message.author.id === OWNER_ID;
  if (!isSyncChannel && !isOwner) return false;

  const content = message.content.trim();

  if (isOwner && content.startsWith('!db-status')) {
    await message.reply(`📊 **Sync Status:**\n- **Role:** \`${BOT_ROLE}\`\n- **State:** \`${botState}\`\n- **Sync Channel:** <#${syncChannel?.id}>\n- **Last Heartbeat:** ${new Date(lastHeartbeatTime).toLocaleString()}`);
    return true;
  }

  return false;
}

export async function executeShutdownBackup() {
  // Database shutdown logic removed because Turso natively replicates.
  return;
}

export async function createDatabaseZip() {
  const zipPath = path.resolve(__dirname, '../../logs/backup_' + Date.now() + '.zip');
  const memoryPath = path.resolve(__dirname, '../database/memory.db');
  const gamePath = path.resolve(__dirname, '../game/database/game.db');

  const files = [];
  if (fs.existsSync(memoryPath)) files.push(memoryPath);
  if (fs.existsSync(gamePath)) files.push(gamePath);

  if (files.length === 0) {
    throw new Error('No database files found to backup');
  }

  // Use Compress-Archive via powershell for zip creation
  const zipArgs = ['-Command', `Compress-Archive -Path '${files.join("','")}' -DestinationPath '${zipPath}' -Force`];
  await new Promise((resolve, reject) => {
    execFile('powershell', zipArgs, { stdio: 'pipe', windowsHide: true, timeout: 60000 }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });

  const buffer = fs.readFileSync(zipPath);
  fs.unlinkSync(zipPath);
  return buffer;
}

async function checkForGitUpdates() {
  if (BOT_ROLE !== 'PRIMARY' || botState !== 'ACTIVE') return;

  const gitDir = path.resolve(__dirname, '../../.git');
  if (!fs.existsSync(gitDir)) return;

  try {
    const git = simpleGit(path.resolve(__dirname, '../..'));
    await git.fetch('origin', 'main');

    const localSha = (await git.revparse(['HEAD'])).trim();
    const remoteSha = (await git.revparse(['origin/main'])).trim();

    if (localSha !== remoteSha) {
      console.log(`[SyncManager] New commit detected on remote: ${remoteSha.substring(0, 7)}. Pulling updates...`);

      let pullSuccess = false;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          await git.pull('origin', 'main', { '--rebase': null });
          pullSuccess = true;
          break;
        } catch (pullErr) {
          console.warn(`[SyncManager] Pull attempt ${attempt}/3 failed:`, pullErr.message);
          if (attempt < 3) await new Promise(r => setTimeout(r, 2000));
        }
      }

      if (!pullSuccess) {
        console.error('[SyncManager] All pull attempts failed. Skipping update.');
        return;
      }

      console.log('[SyncManager] Pull complete. Restarting bot to apply changes...');

      if (syncChannel) {
        await syncChannel.send(`🔄 **New updates pulled from GitHub.** Restarting bot to apply... (Commit: \`${remoteSha.substring(0, 7)}\`)`).catch(() => null);
      }

      execFile('pm2', ['restart', 'moon-bot'], { windowsHide: true }, (err) => {
        if (err) {
          console.error('[SyncManager] PM2 restart failed, falling back to process.exit:', err.message);
          process.exit(0);
        }
      });
    }
  } catch (err) {
    console.warn('[SyncManager] git update check failed:', err.message);
  }
}
