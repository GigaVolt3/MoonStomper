import { getClusterSecret } from './clusterHosts.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { simpleGit } from 'simple-git';
import { getRenderServiceHealth, isRenderApiConfigured } from './renderApi.js';
import { getBotOwnerId } from './constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


let BOT_ROLE = 'PRIMARY';
let INSTANCE_ID = 'self';
const ROLE_PRIORITY = { PRIMARY: 1, SECONDARY: 2, TERTIARY: 3 };
const TAKEOVER_RANK_DELAY_MS = 30000;
function takeoverDelayMsForRole(role) {
  const rank = ROLE_PRIORITY[role] ?? 1;
  return Math.max(0, rank - 1) * TAKEOVER_RANK_DELAY_MS;
}
let botState = 'PENDING';
let clientInstance = null;
let syncChannel = null;
let heartbeatInterval = null;
let failoverMonitorInterval = null;
let updateCheckInterval = null;
let renderWakeupInterval = null;
let ownHeartbeatMessageId = null;
let lastHeartbeatTime = Date.now();
let syncManagerStartTime = Date.now();
let lastRenderWarnTime = 0;




export async function notifyOwner(event, details = {}) {
  const role = details.role || BOT_ROLE;
  const primaryRole = details.primaryRole || 'PRIMARY';
  const onlineRole = details.onlineRole || 'PRIMARY';
  const timestamp = new Date().toISOString();

  let message = '';
  if (event === 'FAILOVER_ACTIVATED') {
    message = `🚨 **MoonStomper Cluster Alert: Failover Activated!**\n` +
      `• **Status:** \`${primaryRole}\` is unreachable / suspended (quota or offline).\n` +
      `• **Active Node:** \`${role}\` has assumed cluster leadership.\n` +
      `• **Action Taken:** Handling all Discord bot commands & web traffic. Render auto-wake probes active.\n` +
      `• **Time:** ${timestamp}`;
  } else if (event === 'FAILOVER_RESTORED') {
    message = `✅ **MoonStomper Cluster Alert: Primary Restored!**\n` +
      `• **Status:** \`${onlineRole}\` is back online and broadcasting heartbeats.\n` +
      `• **Active Node:** \`${role}\` has automatically stepped down to \`STANDBY\`.\n` +
      `• **Action Taken:** Standby mode engaged to prevent duplicate executions.\n` +
      `• **Time:** ${timestamp}`;
  } else if (event === 'BANDWIDTH_THRESHOLD_REACHED') {
    const usedMb = details.usedMb || 4500;
    const remainingMb = details.remainingMb || 500;
    const maxMb = details.maxMb || 5120;
    const nextUrl = details.nextTargetUrl || 'Next cluster tier';
    message = `⚡ **MoonStomper Bandwidth Alert: Graceful Drain Activated!**\n` +
      `• **Usage:** ${usedMb} MB used of ${maxMb} MB (Only **${remainingMb} MB remaining**).\n` +
      `• **Action Taken:** Entering \`DEPLETING\` mode. Incoming web visitors and Discord links are now automatically redirecting to **${nextUrl}**.\n` +
      `• **Remaining 500MB Buffer:** Reserved for handling seamless redirects with zero downtime.\n` +
      `• **Time:** ${timestamp}`;
  } else if (event === 'STAGING_NODE_WOKEN') {
    const currPri = details.currentPriority || 1;
    const nextPri = details.nextPriority || 2;
    const nextName = details.nextNodeName || 'Render Staging';
    const nextUrl = details.nextNodeUrl || '';
    message = `⚡ **MoonStomper Cluster Alert: Staging Node Unsuspended (95% Bandwidth Trigger)**\n` +
      `• **Current Node:** Priority ${currPri} reached 95% bandwidth limit.\n` +
      `• **Staging Node:** \`${nextName}\` (Priority ${nextPri})${nextUrl ? ` — [${nextUrl}](${nextUrl})` : ''}\n` +
      `• **Action Taken:** Unsuspended via Render API and pre-warming initiated. Ready for instant zero-downtime cutover.\n` +
      `• **Time:** ${timestamp}`;
  } else if (event === 'MONTH_ROLLOVER_RESET') {
    message = `📅 **MoonStomper Cluster Update: Billing Month Rollover Reset**\n` +
      `• **Notice:** New billing month detected. Monthly bandwidth counters reset to 0 MB.\n` +
      `• **Leadership:** \`Render 1 (moonstomper)\` restored as ACTIVE PRIMARY.\n` +
      `• **Standby Nodes:** Render 2 through 6 placed into sleep SUSPENSION via Render API.\n` +
      `• **Time:** ${timestamp}`;
  } else if (event === 'TURSO_CLOUD_RESTORED') {
    const added = details.added || 0;
    const updated = details.updated || 0;
    const durationMs = details.durationMs || 0;
    message = `✅ **MoonStomper Database Update: Turso Cloud Restored & Synced!**\n` +
      `• **Status:** Turso Cloud connection re-established.\n` +
      `• **Offline Reconciled:** +${added} rows added, ~${updated} rows updated (${durationMs}ms).\n` +
      `• **Action Taken:** Local SQLite state fully mirrored to cloud. Standard replication resumed.\n` +
      `• **Time:** ${timestamp}`;
  } else if (event === 'TURSO_OFFLINE_DAILY_REMINDER') {
    const nodeName = details.currentNode || 'Render Active Leader';
    const priority = details.priority || 1;
    message = `⚠️ **MoonStomper Daily Alert: Operating in Local SQLite Mode**\n` +
      `• **Database Status:** Turso Cloud is currently blocked / offline. The cluster is safely operating on the local SQLite replica on Render.\n` +
      `• **Active Node:** \`${nodeName}\` (Priority ${priority})\n` +
      `• **Peer-to-Peer Relay:** Active — if this instance hits bandwidth limits, the latest SQLite state is directly streamed to the next Render instance.\n` +
      `• **Action Reminder:** Please check your Turso quota/dashboard. Once Turso is restored, MoonStomper will automatically mirror all data back to the cloud.\n` +
      `• **Time:** ${timestamp}`;
  } else {
    message = details.message || `ℹ️ **Cluster Notice:** ${event} at ${timestamp}`;
  }


  if (syncChannel) {
    await syncChannel.send(message).catch(err => {
      console.warn('[SyncManager] Failed to post alert to sync channel:', err.message);
    });
  }


  const shouldSendDm = process.env.ENABLE_FAILOVER_DM_ALERTS === 'true' || event === 'TURSO_OFFLINE_DAILY_REMINDER';
  if (shouldSendDm && clientInstance) {
    try {
      const ownerId = getBotOwnerId();
      const ownerUser = await clientInstance.users.fetch(ownerId).catch(() => null);
      if (ownerUser) {
        await ownerUser.send(message).catch(err => {
          console.warn(`[SyncManager] Could not DM owner ${ownerId} (DMs might be closed):`, err.message);
        });
      }
    } catch (err) {
      console.warn('[SyncManager] Error fetching bot owner for DM alert:', err.message);
    }
  }



  const webhookUrl = process.env.FAILOVER_WEBHOOK_URL;
  if (webhookUrl && /^https?:\/\//.test(webhookUrl)) {
    try {
      await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: message }),
        signal: AbortSignal.timeout(5000)
      });
    } catch (err) {
      console.warn('[SyncManager] Failed to send alert to FAILOVER_WEBHOOK_URL:', err.message);
    }
  }
}





export async function probeRenderWakeup() {
  if (BOT_ROLE === 'PRIMARY' || botState !== 'ACTIVE') return;
  try {
    const { getPrimaryConfiguredUrl } = await import('./instanceRegistry.js');
    const primaryUrl = getPrimaryConfiguredUrl();
    if (!primaryUrl) return;

    console.log(`[SyncManager] [AutoWake] Probing primary instance (${primaryUrl}/health) to trigger cold-start if quota refreshed...`);
    const res = await fetch(`${primaryUrl}/health`, {
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': 'MoonStomper-Cluster-AutoWake/1.0' }
    });
    if (res.ok) {
      console.log(`[SyncManager] [AutoWake] Primary instance (${primaryUrl}) responded OK (status: ${res.status}). Awaiting primary heartbeat.`);
    }
  } catch (err) {

    console.log(`[SyncManager] [AutoWake] Primary instance still offline (${err.name === 'AbortError' ? 'timeout' : err.message}). Will retry next cycle.`);
  }
}

export function startRenderWakeupProbe(intervalMs = 10 * 60 * 1000) {
  if (renderWakeupInterval) return;
  const configuredMs = parseInt(process.env.RENDER_AUTO_WAKE_INTERVAL_MS || '', 10) || intervalMs;
  renderWakeupInterval = setInterval(() => {
    probeRenderWakeup().catch(() => null);
  }, configuredMs);
  renderWakeupInterval.unref?.();
}

export function stopRenderWakeupProbe() {
  if (renderWakeupInterval) {
    clearInterval(renderWakeupInterval);
    renderWakeupInterval = null;
  }
}

let workerPrewarmInterval = null;






export async function prewarmWorkerTargets() {
  if (botState !== 'ACTIVE') return;

  try {
    const { getBandwidthStats, getActiveWorkerTarget } = await import('./bandwidthMeter.js');
    const { getClusterStatus, getSelf } = await import('./instanceRegistry.js');

    const bw = getBandwidthStats();
    const self = getSelf() || { id: 'self', priority: 1 };


    if (bw.isStaging) {
      try {
        const { wakeNextStagingNode } = await import('./renderLifecycleManager.js');
        await wakeNextStagingNode(self.priority);
      } catch {}
    }


    if (!bw.isDepleting && !bw.isExhausted) return;

    const clusterStatus = await getClusterStatus();




    const target = getActiveWorkerTarget(clusterStatus, self);

    if (target && target.url) {
      console.log(`[SyncManager] [Prewarm] Node ${self.id} is DEPLETING (${bw.remainingMb} MB left). Pre-warming worker target: ${target.url}`);
      const start = Date.now();
      const res = await fetch(`${target.url}/health`, {
        signal: AbortSignal.timeout(6000),
        redirect: 'error',
        headers: { 'User-Agent': 'MoonStomper-Worker-Prewarm/1.0', 'x-cluster-secret': getClusterSecret() }
      }).catch(err => ({ ok: false, status: 0, error: err.message }));

      if (res && res.ok) {
        console.log(`[SyncManager] [Prewarm] Successfully pre-warmed ${target.url} (${Date.now() - start}ms).`);
      } else {
        console.warn(`[SyncManager] [Prewarm] Ping to ${target.url} failed (${res?.error || res?.status}). Triggering cluster re-probe.`);
        const { probeAll } = await import('./instanceRegistry.js');
        await probeAll().catch(() => null);
      }
    } else if (target) {
      console.warn(`[SyncManager] [Prewarm] Active worker target ${target.id || '(unknown id)'} has no url; skipping pre-warm.`);
    }
  } catch (err) {
    console.warn('[SyncManager] [Prewarm] Error in worker prewarm routine:', err.message);
  }
}

export function startWorkerPrewarmLoop(intervalMs = 5 * 60 * 1000) {
  if (workerPrewarmInterval) return;
  const configuredMs = parseInt(process.env.WORKER_PREWARM_INTERVAL_MS || '', 10) || intervalMs;
  setTimeout(() => {
    prewarmWorkerTargets().catch(() => null);
  }, 4000);
  workerPrewarmInterval = setInterval(() => {
    prewarmWorkerTargets().catch(() => null);
  }, configuredMs);
  workerPrewarmInterval.unref?.();
}

export function stopWorkerPrewarmLoop() {
  if (workerPrewarmInterval) {
    clearInterval(workerPrewarmInterval);
    workerPrewarmInterval = null;
  }
}

function deriveRoleFromPriority() {
  const priority = parseInt(process.env.INSTANCE_PRIORITY || '', 10);
  if (priority === 1) return 'PRIMARY';
  if (priority === 2) return 'SECONDARY';
  if (priority >= 3) return 'TERTIARY';
  return 'PRIMARY';
}

export function isBotActive() {
  return botState === 'ACTIVE';
}

export function getBotState() {
  return botState;
}

export function getBotRole() {
  return BOT_ROLE;
}

export function getLastHeartbeatTime() {
  return lastHeartbeatTime;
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

function channelIsUsable(channel) {
  if (!channel || channel.type !== 0) return false;
  try {
    const perms = channel.permissionsFor(clientInstance.user.id);
    return !perms || perms.has(['ViewChannel', 'SendMessages', 'ReadMessageHistory']);
  } catch {
    return false;
  }
}

async function getOrCreateSyncChannel() {
  const envChannelId = process.env.DISCORD_SYNC_CHANNEL_ID;
  if (envChannelId) {
    const channel = await clientInstance.channels.fetch(envChannelId).catch(() => null);
    if (channelIsUsable(channel)) return channel;
    console.warn(`[SyncManager] DISCORD_SYNC_CHANNEL_ID channel ${envChannelId} missing or not readable by this bot. Falling back to name lookup.`);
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
  if (channelIsUsable(channel)) return channel;






  if (BOT_ROLE !== 'PRIMARY') {
    console.warn(`[SyncManager] ${BOT_ROLE} cannot find a readable shared #${channelName} channel. Staying silent (STANDBY) — backups never create their own sync channel. Set DISCORD_SYNC_CHANNEL_ID (and DISCORD_CLUSTER_BOT_IDS for multi-token clusters) on every host.`);
    return null;
  }

  try {
    const overwrites = [
      {
        id: guild.roles.everyone.id,
        deny: ['ViewChannel']
      },
      {
        id: clientInstance.user.id,
        allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory']
      },
      {
        id: getBotOwnerId(),
        allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory']
      }
    ];


    for (const botId of (process.env.DISCORD_CLUSTER_BOT_IDS || '').split(',').map(s => s.trim()).filter(Boolean)) {
      if (botId !== clientInstance.user.id && !overwrites.some(o => o.id === botId)) {
        overwrites.push({ id: botId, allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory'] });
      }
    }
    channel = await guild.channels.create({
      name: channelName,
      type: 0,
      permissionOverwrites: overwrites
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
  syncManagerStartTime = Date.now();

  BOT_ROLE = process.env.BOT_ROLE || deriveRoleFromPriority();
  if (process.env.INSTANCE_ID) {
    INSTANCE_ID = process.env.INSTANCE_ID;
  } else {
    try {
      const { getSelf } = await import('./instanceRegistry.js');
      INSTANCE_ID = getSelf()?.id || BOT_ROLE;
    } catch {
      INSTANCE_ID = BOT_ROLE;
    }
  }







  botState = 'PENDING';

  syncChannel = await getOrCreateSyncChannel();
  if (!syncChannel) {
    console.error('❌ [SyncManager] Failed to find or create sync channel. Failover features are disabled.');




    if (BOT_ROLE === 'PRIMARY') {
      // Standbys cannot see the channel either, so they stay quiet. Waiting here
      // as well would leave nobody running the bot.
      botState = 'ACTIVE';
      await triggerActivationCallback();
      // DB backup schedulers must run even without a sync channel — otherwise
      // an ACTIVE primary would never push to GitHub except at shutdown.
      await startDbSyncSchedulers();
    } else {
      botState = 'STANDBY';
      console.log(`[SyncManager] No sync channel available. ${BOT_ROLE} staying silent (STANDBY) to avoid double-running with the PRIMARY. Set DISCORD_SYNC_CHANNEL_ID to a channel all cluster bots can read.`);
    }
    return;
  }

  console.log(`[SyncManager] Initialized as ${INSTANCE_ID} (role: ${BOT_ROLE}, priority ${ROLE_PRIORITY[BOT_ROLE]}, Current State: ${botState})`);
  console.log(`[SyncManager] Active sync channel: #${syncChannel.name} in server: ${syncChannel.guild.name}`);

  if (BOT_ROLE === 'PRIMARY') {
    updateCheckInterval = setInterval(checkForGitUpdates, 120000);
  }




  heartbeatInterval = setInterval(sendOwnHeartbeat, 30000);





  failoverMonitorInterval = setInterval(monitorFailover, 30000);
  await monitorFailover();
  if (botState === 'ACTIVE') {
    sendOwnHeartbeat();
  }

  if (botState === 'ACTIVE') {
    if (BOT_ROLE !== 'PRIMARY') {
      startRenderWakeupProbe();
    }
    startWorkerPrewarmLoop();
    await startDbSyncSchedulers();
    await triggerActivationCallback();
  }
}


export function stopSyncManager() {
  if (updateCheckInterval) { clearInterval(updateCheckInterval); updateCheckInterval = null; }
  if (heartbeatInterval) { clearInterval(heartbeatInterval); heartbeatInterval = null; }
  if (failoverMonitorInterval) { clearInterval(failoverMonitorInterval); failoverMonitorInterval = null; }
  stopRenderWakeupProbe();
  stopWorkerPrewarmLoop();
  stopDbSyncSchedulers();
}



let dbSyncStarted = false;
async function startDbSyncSchedulers() {
  if (dbSyncStarted) return;
  dbSyncStarted = true;
  try {
    const m = await import('../database/githubDbSync.js');
    m.startPriorityDbSyncScheduler();
    m.startGithubDbBackupScheduler(m.getGithubDbFullSyncIntervalMs());
  } catch (err) {
    dbSyncStarted = false;
    console.error('[SyncManager] Failed to start DB sync schedulers:', err.message);
  }
}
function stopDbSyncSchedulers() {
  dbSyncStarted = false;
  try {
    import('../database/githubDbSync.js').then(m => {
      m.stopPriorityDbSyncScheduler();
      m.stopGithubDbBackupScheduler();
    }).catch(() => null);
  } catch {}
}



async function updatePinnedLeaderState(leaderRole) {
  if (!syncChannel) return;
  try {

    const pinsResult = await syncChannel.messages.fetchPins().catch(() => ({ items: [] }));
    const existingPin = pinsResult.items.map(p => p.message).find(m => m.content.includes('CLUSTER_LEADER:'));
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

export function getHeartbeatTimestamp(message) {
  const edited = message?.editedTimestamp;
  return edited ?? message?.createdTimestamp ?? 0;
}

export function parseHeartbeatTag(content) {
  const match = /^(PRIMARY|SECONDARY|TERTIARY)_HEARTBEAT:([^ ]*)/.exec(content || '');
  if (!match) return null;
  return {
    role: match[1],
    instanceId: (match[2] || '').replace(/:$/, '')
  };
}

export function parseStandbyAck(content) {
  const match = /^BACKUP_STATUS: STANDBY:([^: ]+):/.exec(content || '');
  return match ? match[1] : null;
}

// Negative means A outranks B (PRIMARY < SECONDARY < TERTIARY, then instance id).
function compareHostRank(aRole, aId, bRole, bId) {
  const aPri = ROLE_PRIORITY[aRole] ?? 99;
  const bPri = ROLE_PRIORITY[bRole] ?? 99;
  if (aPri !== bPri) return aPri - bPri;
  const aName = String(aId || aRole || '');
  const bName = String(bId || bRole || '');
  if (aName === bName) return 0;
  return aName < bName ? -1 : 1;
}

async function sendOwnHeartbeat() {
  if (!syncChannel) return;


  try {
    const { getBandwidthStats } = await import('./bandwidthMeter.js');
    const bw = getBandwidthStats();
    if (bw && bw.isExhausted) {
      console.warn(`[SyncManager] Node bandwidth EXHAUSTED (${bw.egressMb} MB used). Stepping down from leadership.`);
      botState = 'STANDBY';
      stopWorkerPrewarmLoop();
      stopDbSyncSchedulers();
      return;
    }
  } catch {}




  if (BOT_ROLE !== 'PRIMARY' && botState !== 'ACTIVE') return;
  const tag = `${BOT_ROLE}_HEARTBEAT:${INSTANCE_ID}:`;
  const content = `${tag} ${Date.now()}`;

  if (ownHeartbeatMessageId) {
    try {
      let message = syncChannel.messages.cache.get(ownHeartbeatMessageId) ||
                    await syncChannel.messages.fetch(ownHeartbeatMessageId).catch(() => null);
      if (message) {
        await message.edit(content);
        return;
      }
    } catch {
      ownHeartbeatMessageId = null;
    }
  }

  try {



    const [recent, pinsResult] = await Promise.all([
      syncChannel.messages.fetch({ limit: 50 }).catch(() => []),
      syncChannel.messages.fetchPins().catch(() => ({ items: [] }))
    ]);
    const candidates = new Map();
    for (const pin of pinsResult.items || []) {
      if (pin?.message) candidates.set(pin.message.id, pin.message);
    }
    const recentMessages = Array.isArray(recent) ? recent : [...recent.values()];
    for (const msg of recentMessages) candidates.set(msg.id, msg);
    const own = [...candidates.values()].filter(
      msg => msg.author.id === clientInstance.user.id && msg.content.startsWith(tag)
    );
    let target = ownHeartbeatMessageId ? own.find(msg => msg.id === ownHeartbeatMessageId) : null;
    if (!target && own.length > 0) {
      target = own.sort((a, b) => getHeartbeatTimestamp(b) - getHeartbeatTimestamp(a))[0];
    }
    for (const msg of own) {
      if (msg.id !== target?.id) await msg.delete().catch(() => null);
    }
    let message = target;
    if (message) {
      try {
        await message.edit(content);
      } catch {

        await message.delete().catch(() => null);
        message = null;
      }
    }
    if (!message) {
      message = await syncChannel.send(content);
    }
    ownHeartbeatMessageId = message.id;


    if (!message.pinned) {
      await message.pin().catch(() => null);
    }
  } catch (err) {
    console.error(`[SyncManager] Error sending ${BOT_ROLE} heartbeat:`, err.message);
  }
}














async function monitorFailover() {
  if (!syncChannel) return;


  if (BOT_ROLE !== 'PRIMARY' && botState === 'STANDBY' && isRenderApiConfigured()) {
    try {
      const renderHealth = await getRenderServiceHealth();
      if (renderHealth && renderHealth.healthy === true) {
        return;
      }
    } catch {}
  }
  try {
    const [pinsResult, recent] = await Promise.all([
      syncChannel.messages.fetchPins().catch(() => ({ items: [] })),
      syncChannel.messages.fetch({ limit: 50 }).catch(() => [])
    ]);
    const allMessages = new Map();
    for (const pin of pinsResult.items || []) {
      if (pin?.message) allMessages.set(pin.message.id, pin.message);
    }
    const recentMessages = Array.isArray(recent) ? recent : [...recent.values()];
    for (const msg of recentMessages) allMessages.set(msg.id, msg);

    let anyOtherFresh = false;
    let freshFrom = null;
    let bestFresh = null;
    let anyOtherSeen = false;
    let newestOtherTs = null;
    let releasedAckTs = null;
    for (const msg of allMessages.values()) {
      const hb = parseHeartbeatTag(msg.content);
      if (hb) {




        const isSelf = hb.instanceId
          ? hb.instanceId === INSTANCE_ID
          : hb.role === BOT_ROLE && msg.createdTimestamp < syncManagerStartTime;
        if (isSelf) continue;
        anyOtherSeen = true;
        const heartbeatTs = getHeartbeatTimestamp(msg);
        if (heartbeatTs > lastHeartbeatTime) lastHeartbeatTime = heartbeatTs;
        const timeDiff = Date.now() - heartbeatTs;
        if (newestOtherTs === null || heartbeatTs > newestOtherTs) newestOtherTs = heartbeatTs;
        if (timeDiff >= -60000 && timeDiff < 90000) {
          anyOtherFresh = true;
          if (!bestFresh || compareHostRank(hb.role, hb.instanceId || hb.role, bestFresh.role, bestFresh.instanceId || bestFresh.role) < 0) {
            bestFresh = hb;
            freshFrom = hb.instanceId || hb.role;
          }
        }
      } else {
        const ackId = parseStandbyAck(msg.content);
        if (ackId && ackId !== INSTANCE_ID) {
          if (releasedAckTs === null || msg.createdTimestamp > releasedAckTs) releasedAckTs = msg.createdTimestamp;
        }
      }
    }

    if (anyOtherFresh) {
      const shouldStepDown = botState !== 'ACTIVE' || compareHostRank(
        bestFresh.role,
        bestFresh.instanceId || bestFresh.role,
        BOT_ROLE,
        INSTANCE_ID
      ) < 0;
      if (shouldStepDown) {
        if (botState !== 'STANDBY') {
          const wasActive = botState === 'ACTIVE';
          botState = 'STANDBY';
          if (BOT_ROLE !== 'PRIMARY' && wasActive) {
            stopRenderWakeupProbe();
            stopWorkerPrewarmLoop();
            await syncChannel.send(`BACKUP_STATUS: STANDBY:${INSTANCE_ID}: (${freshFrom} is online)`).catch(() => null);
            await notifyOwner('FAILOVER_RESTORED', { role: BOT_ROLE, onlineRole: freshFrom });
          } else if (wasActive) {
            stopWorkerPrewarmLoop();
          }
          stopDbSyncSchedulers();
          console.log(`[SyncManager] ${freshFrom} is ACTIVE (fresh heartbeat seen). ${BOT_ROLE} stepping to STANDBY to prevent double-handling.`);
        }
        return;
      }
      console.log(`[SyncManager] Lower-ranked fresh heartbeat from ${freshFrom} ignored; ${INSTANCE_ID} (${BOT_ROLE}) remains ACTIVE.`);
    }






    if (BOT_ROLE !== 'PRIMARY' && botState === 'ACTIVE' && isRenderApiConfigured()) {
      const renderHealth = await getRenderServiceHealth();
      if (renderHealth && renderHealth.healthy === true) {
        botState = 'STANDBY';
        stopRenderWakeupProbe();
        stopWorkerPrewarmLoop();
        stopDbSyncSchedulers();
        await syncChannel.send(`BACKUP_STATUS: STANDBY:${INSTANCE_ID}: (Render confirms PRIMARY is alive)`).catch(() => null);
        await notifyOwner('FAILOVER_RESTORED', { role: BOT_ROLE, onlineRole: 'PRIMARY' });
        console.log(`[SyncManager] Render confirms PRIMARY service ALIVE. ${BOT_ROLE} stepping to STANDBY (no double-handling).`);
        return;
      }
    }




    if (botState === 'PENDING') {
      botState = BOT_ROLE === 'PRIMARY' ? 'ACTIVE' : 'STANDBY';
      if (botState === 'ACTIVE') {
        startWorkerPrewarmLoop();
        console.log('[SyncManager] First monitor: no other heartbeat seen. PRIMARY claiming leadership.');
      } else {
        stopWorkerPrewarmLoop();
        console.log('[SyncManager] First monitor: PRIMARY heartbeat not confirmed stale yet. Staying silent (STANDBY).');
      }
    }

    if (botState === 'STANDBY') {
      const staleMs = 90000 + takeoverDelayMsForRole(BOT_ROLE);
      const allOtherStale = anyOtherSeen && newestOtherTs !== null && (Date.now() - newestOtherTs) >= staleMs;
      const releasedRecently = releasedAckTs !== null && (Date.now() - releasedAckTs) < 120000;







      const emptyChannelGrace = BOT_ROLE === 'PRIMARY' || (Date.now() - syncManagerStartTime) > 300000;
      if ((releasedRecently || allOtherStale || !anyOtherSeen) && emptyChannelGrace) {





        if (BOT_ROLE !== 'PRIMARY' && isRenderApiConfigured()) {
          const renderHealth = await getRenderServiceHealth();
          if (renderHealth && renderHealth.healthy === true) {
            const now = Date.now();
            if (now - lastRenderWarnTime > 5 * 60 * 1000) {
              console.warn(`[SyncManager] Render reports MoonStomper service ALIVE (deploy ${renderHealth.lastDeploy?.status}). Holding ${BOT_ROLE} takeover — heartbeat gap is not a confirmed PRIMARY death.`);
              lastRenderWarnTime = now;
            }
            return;
          }
          if (renderHealth && renderHealth.healthy === false) {
            console.warn(`[SyncManager] Render confirms MoonStomper service DOWN (${renderHealth.lastDeploy?.status}${renderHealth.service?.suspended ? ', suspended' : ''}). Proceeding with ${BOT_ROLE} takeover.`);
          } else if (renderHealth && renderHealth.healthy === null) {


            return;
          }
        }
        // Re-read heartbeats right before activating: a peer may have claimed
        // leadership while the render check was running.
        try {
          const [freshPins, freshRecent] = await Promise.all([
            syncChannel.messages.fetchPins().catch(() => ({ items: [] })),
            syncChannel.messages.fetch({ limit: 50 }).catch(() => [])
          ]);
          const freshMessages = new Map();
          for (const pin of freshPins.items || []) {
            if (pin?.message) freshMessages.set(pin.message.id, pin.message);
          }
          const recentList = Array.isArray(freshRecent) ? freshRecent : [...freshRecent.values()];
          for (const msg of recentList) freshMessages.set(msg.id, msg);
          for (const msg of freshMessages.values()) {
            const hb = parseHeartbeatTag(msg.content);
            if (!hb) continue;
            const isSelf = hb.instanceId
              ? hb.instanceId === INSTANCE_ID
              : hb.role === BOT_ROLE && msg.createdTimestamp < syncManagerStartTime;
            if (isSelf) continue;
            const ts = getHeartbeatTimestamp(msg);
            const diff = Date.now() - ts;
            if (diff < -60000 || diff >= 90000) continue;
            console.log(`[SyncManager] Fresh heartbeat from ${hb.instanceId || hb.role} appeared before activation — deferring ${BOT_ROLE} takeover.`);
            return;
          }
        } catch {}
        botState = 'ACTIVE';
        try {
          const { restoreFromGithubStructured, getDirtyTables } = await import('../database/githubDbSync.js');
          await restoreFromGithubStructured(null, getDirtyTables());
        } catch (err) {
          console.warn('[SyncManager] Pre-activation GitHub restore failed (continuing with local data):', err.message);
        }
        startWorkerPrewarmLoop();
        await startDbSyncSchedulers();
        if (BOT_ROLE !== 'PRIMARY') {
          console.log(`[SyncManager] Higher-priority heartbeats lost. ${BOT_ROLE} activating.`);
          startRenderWakeupProbe();
          await notifyOwner('FAILOVER_ACTIVATED', { role: BOT_ROLE, primaryRole: 'PRIMARY' });
        } else {
          console.log('[SyncManager] Takeover released leadership. Primary resuming ACTIVE.');
        }
        await updatePinnedLeaderState(BOT_ROLE);
        await triggerActivationCallback();
      }
    }
  } catch (err) {
    console.error(`[SyncManager] Error monitoring failover (${BOT_ROLE}):`, err.message);
  }
}

export async function handleSyncCommand(message) {
  const isSyncChannel = message.channelId === syncChannel?.id;
  const isOwner = message.author.id === getBotOwnerId();
  if (!isSyncChannel && !isOwner) return false;

  const content = message.content.trim();

  if (isOwner && content.startsWith('!db-status')) {
    let ghInfo = 'Not Configured';
    try {
      const { getGithubDbSyncStatus } = await import('../database/githubDbSync.js');
      const gh = getGithubDbSyncStatus();
      if (gh.configured) {
        const adaptive = gh.adaptiveSync || {};
        const fullHours = gh.fullSyncIntervalMs ? Math.round((gh.fullSyncIntervalMs / 3600000) * 10) / 10 : 24;
        ghInfo = `\`${gh.repo}\` (${gh.branch})\n- **Last Sync:** ${gh.lastSyncTime ? new Date(gh.lastSyncTime).toLocaleTimeString() : 'Never'} (${gh.lastSyncStatus})\n- **Last Commit SHA:** \`${gh.lastCommitSha ? gh.lastCommitSha.substring(0, 7) : 'None'}\`\n- **Tables Synced:** ${gh.tablesCount} (${gh.rowsCount} total rows)\n- **Full Dump Cadence:** Every ${fullHours}h\n- **Adaptive Flush:** commits last hr ${adaptive.commitsLastHour ?? 0}, last 24h ${adaptive.commitsLastDay ?? 0}, oldest dirty ${Math.round((adaptive.oldestDirtyAgeMs ?? 0) / 1000)}s, min gap ${Math.round((adaptive.currentMinGapMs ?? 0) / 1000)}s — ${(gh.priorityDirtyTables || []).length} table(s) pending (last: ${gh.lastPrioritySyncStatus || 'never'})`;
      }
    } catch {}

    await message.reply(`📊 **Database & Cluster Status:**\n- **Role:** \`${BOT_ROLE}\` (priority ${ROLE_PRIORITY[BOT_ROLE]})\n- **State:** \`${botState}\`\n- **GitHub Database Repo:** ${ghInfo}\n- **Sync Channel:** <#${syncChannel?.id}>\n- **Last Heartbeat Seen:** ${new Date(lastHeartbeatTime).toLocaleString()}`);
    return true;
  }

  if (isOwner && content.startsWith('!db-sync')) {
    const statusMsg = await message.reply('⏳ **Initiating GitHub Database Sync...**');
    try {
      const { saveAllGithubTables } = await import('../database/githubDbSync.js');
      const res = await saveAllGithubTables();
      if (res.success) {
        await statusMsg.edit(`✅ **GitHub Database Sync Complete!**\n- **Repo:** \`sujoykar0308-sys/MoonStomper-Database\`\n- **Tables Synced:** ${res.tablesCount} (${res.rowsCount} rows)\n- **Commit SHA:** \`${res.commitSha?.substring(0, 7)}\`\n- **Duration:** ${res.durationMs}ms`);
      } else {
        await statusMsg.edit(`⚠️ **GitHub Database Sync Failed:** ${res.error || res.reason}`);
      }
    } catch (err) {
      await statusMsg.edit(`❌ **Sync Error:** ${err.message}`);
    }
    return true;
  }

  return false;
}


// How long shutdown waits for an in-flight periodic sync before flushing.
// Was 15s, which with a full export left the dirty-table push no time inside
// the shutdown budget, so edits made just before a deploy were lost.
const SHUTDOWN_IDLE_WAIT_MS = 6000;

export async function executeShutdownBackup() {
  const customPath = process.env.MEM_DB_PATH ? path.resolve(process.env.MEM_DB_PATH) : null;
  const memoryPath = path.resolve(__dirname, '../database/memory.db');
  const webMemoryPath = path.resolve(__dirname, '../database/memory.web.db');
  const hasDb = customPath
    ? fs.existsSync(customPath)
    : (fs.existsSync(memoryPath) || fs.existsSync(webMemoryPath));
  if (!hasDb) return;

  try {
    try {
      const mem = await import('../database/memoryDb.js');
      if (typeof mem.flushChatHistory === 'function') {
        mem.flushChatHistory();
        await new Promise((r) => setImmediate(r));
      }
    } catch {}
    const { saveAllGithubTables, flushDirtyTables, waitForSyncIdle, getDirtyTables } = await import('../database/githubDbSync.js');
    // Never snapshot over (or into) an in-flight periodic sync: wait for it
    // to finish, then flush dirty tables. Only the active host pushes a full snapshot.
    if (typeof waitForSyncIdle === 'function') {
      await waitForSyncIdle(SHUTDOWN_IDLE_WAIT_MS).catch(() => null);
    }
    const active = isBotActive();
    let flushed = null;
    if (active || (typeof getDirtyTables === 'function' && getDirtyTables().length > 0)) {
      flushed = await flushDirtyTables().catch(() => null);
      if (flushed && !Array.isArray(flushed) && flushed.reason === 'already_syncing') {
        if (typeof waitForSyncIdle === 'function') await waitForSyncIdle(SHUTDOWN_IDLE_WAIT_MS).catch(() => null);
        flushed = await flushDirtyTables().catch(() => null);
      }
    }
    if (!active) {
      if (Array.isArray(flushed) && flushed.some(r => r && r.success === false)) {
        console.warn('[SyncManager] Standby shutdown dirty flush incomplete.');
      }
      return;
    }
    let saved = await saveAllGithubTables().catch(() => null);
    if (saved && saved.reason === 'already_syncing') {
      if (typeof waitForSyncIdle === 'function') await waitForSyncIdle(SHUTDOWN_IDLE_WAIT_MS).catch(() => null);
      saved = await saveAllGithubTables().catch(() => null);
    }
    if (saved && saved.success === false && saved.reason && saved.reason !== 'empty_db') {
      console.warn('[SyncManager] GitHub shutdown snapshot incomplete:', saved.reason || saved.error || 'unknown');
    }
  } catch (err) {
    console.warn('[SyncManager] GitHub shutdown snapshot skipped:', err.message);
  }
}


export async function createDatabaseZipFile() {
  const dbPath = process.env.MEM_DB_PATH
    ? path.resolve(process.env.MEM_DB_PATH)
    : path.resolve(__dirname, '../database/memory.db');
  if (!fs.existsSync(dbPath)) {
    throw new Error('No database files found to backup');
  }
  const zipPath = path.resolve(__dirname, '../../logs/backup_' + Date.now() + '.zip');
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });

  const entryName = path.basename(dbPath);
  const stat = fs.statSync(dbPath);
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  let crc = 0xffffffff;
  const fdRead = fs.openSync(dbPath, 'r');
  const buf = Buffer.alloc(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fdRead, buf, 0, buf.length, null)) > 0) {
      for (let i = 0; i < n; i++) crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
  } finally {
    fs.closeSync(fdRead);
  }
  crc = (crc ^ 0xffffffff) >>> 0;

  const mtime = stat.mtime instanceof Date ? stat.mtime : new Date();
  const dosTime = ((mtime.getHours() & 0x1f) << 11) | ((mtime.getMinutes() & 0x3f) << 5) | Math.floor(mtime.getSeconds() / 2);
  const dosDate = (((Math.max(1980, mtime.getFullYear()) - 1980) & 0x7f) << 9) | (((mtime.getMonth() + 1) & 0x0f) << 5) | (mtime.getDate() & 0x1f);
  const nameBuf = Buffer.from(entryName, 'utf8');
  const size = stat.size;

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(0, 8);
  localHeader.writeUInt16LE(dosTime, 10);
  localHeader.writeUInt16LE(dosDate, 12);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(size, 18);
  localHeader.writeUInt32LE(size, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);

  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0, 8);
  centralHeader.writeUInt16LE(0, 10);
  centralHeader.writeUInt16LE(dosTime, 12);
  centralHeader.writeUInt16LE(dosDate, 14);
  centralHeader.writeUInt32LE(crc, 16);
  centralHeader.writeUInt32LE(size, 20);
  centralHeader.writeUInt32LE(size, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  centralHeader.writeUInt32LE(0, 38);
  centralHeader.writeUInt32LE(0, 42);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralHeader.length + nameBuf.length, 12);
  eocd.writeUInt32LE(localHeader.length + nameBuf.length + size, 16);
  eocd.writeUInt16LE(0, 20);

  const fd = fs.openSync(zipPath, 'w');
  try {
    fs.writeSync(fd, localHeader);
    fs.writeSync(fd, nameBuf);
    const rs = fs.createReadStream(dbPath, { highWaterMark: 1024 * 1024 });
    for await (const chunk of rs) fs.writeSync(fd, chunk);
    fs.writeSync(fd, centralHeader);
    fs.writeSync(fd, nameBuf);
    fs.writeSync(fd, eocd);
  } finally {
    fs.closeSync(fd);
  }
  return zipPath;
}

export async function createDatabaseZip() {


  const zipPath = await createDatabaseZipFile();
  try {
    return fs.readFileSync(zipPath);
  } finally {
    try { fs.unlinkSync(zipPath); } catch {}
  }
}




let gitUpdateFailCount = 0;
let gitUpdateCheckDisabled = false;
let gitNoOriginWarned = false;

async function checkForGitUpdates() {
  if (gitUpdateCheckDisabled) return;
  if (BOT_ROLE !== 'PRIMARY' || botState !== 'ACTIVE') return;

  const gitDir = path.resolve(__dirname, '../../.git');
  if (!fs.existsSync(gitDir)) return;

  try {
    const git = simpleGit(path.resolve(__dirname, '../..'));


    const remotes = await git.getRemotes();
    if (!remotes.some((r) => r.name === 'origin')) {
      if (!gitNoOriginWarned) {
        gitNoOriginWarned = true;
        console.warn('[SyncManager] No origin remote in local repo — git auto-update check skipped.');
      }
      return;
    }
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



      const { beginShutdown, flushAllBeforeExit } = await import('./shutdown.js');
      if (!beginShutdown()) return;
      globalThis.__setExitReason?.('git-update-restart');
      await flushAllBeforeExit('git-update-restart').catch(() => null);
      process.exit(0);
    }
    gitUpdateFailCount = 0;
  } catch (err) {
    gitUpdateFailCount++;
    if (gitUpdateFailCount >= 3) {
      gitUpdateCheckDisabled = true;
      console.warn('[SyncManager] Git update check disabled after 3 consecutive failures:', err.message);
      return;
    }
    console.warn('[SyncManager] git update check failed:', err.message);
  }
}
