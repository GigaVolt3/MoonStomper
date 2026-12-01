import { getSelf, getClusterStatus } from './instanceRegistry.js';


const DEFAULT_MAX_BYTES = 5 * 1024 * 1024 * 1024;
const DEFAULT_BUFFER_BYTES = 500 * 1024 * 1024;
const DEFAULT_THRESHOLD_BYTES = DEFAULT_MAX_BYTES - DEFAULT_BUFFER_BYTES;
export const STAGING_PERCENT = 0.95;

let maxBandwidthBytes = parseInt(process.env.MAX_BANDWIDTH_BYTES || '', 10) || DEFAULT_MAX_BYTES;
let customMaxOverride = null;
let customThresholdOverride = null;

let currentMonthKey = getCurrentBillingMonth();
let egressBytes = 0;
let hasAlertedStaging = false;
let hasAlertedDepleting = false;
let lastTargetRedirectId = null;

function getCurrentBillingMonth() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function getStagingThresholdBytes() {
  return Math.round(maxBandwidthBytes * STAGING_PERCENT);
}

export function getThresholdBytes() {
  if (customThresholdOverride !== null) return customThresholdOverride;
  const self = getSelf() || { id: 'self', priority: 99 };


  if (self.priority === 1) {
    return maxBandwidthBytes - DEFAULT_BUFFER_BYTES;
  }
  return maxBandwidthBytes;
}

export function isStaging() {
  checkMonthRollover();
  return egressBytes >= getStagingThresholdBytes();
}

export function isDepleting() {
  checkMonthRollover();
  return egressBytes >= getThresholdBytes();
}

export function isExhausted() {
  checkMonthRollover();
  return egressBytes >= maxBandwidthBytes;
}

export function getBandwidthStats() {
  checkMonthRollover();
  const currentThreshold = getThresholdBytes();
  const stagingThreshold = getStagingThresholdBytes();
  const remainingBytes = Math.max(0, maxBandwidthBytes - egressBytes);
  const remainingToThreshold = Math.max(0, currentThreshold - egressBytes);
  const remainingToStaging = Math.max(0, stagingThreshold - egressBytes);
  const percentageUsed = Math.min(100, Math.round((egressBytes / maxBandwidthBytes) * 1000) / 10);
  const self = getSelf() || { id: 'self', priority: 99 };

  return {
    month: currentMonthKey,
    priority: self.priority ?? 99,
    isPrimaryDispatcher: self.priority === 1,
    bufferReservedMb: self.priority === 1 ? Math.round(DEFAULT_BUFFER_BYTES / (1024 * 1024)) : 0,
    egressBytes,
    egressMb: Math.round((egressBytes / (1024 * 1024)) * 10) / 10,
    maxBytes: maxBandwidthBytes,
    maxMb: Math.round(maxBandwidthBytes / (1024 * 1024)),
    thresholdBytes: currentThreshold,
    thresholdMb: Math.round(currentThreshold / (1024 * 1024)),
    stagingBytes: stagingThreshold,
    stagingMb: Math.round(stagingThreshold / (1024 * 1024)),
    remainingBytes,
    remainingMb: Math.round((remainingBytes / (1024 * 1024)) * 10) / 10,
    remainingToThresholdMb: Math.round((remainingToThreshold / (1024 * 1024)) * 10) / 10,
    remainingToStagingMb: Math.round((remainingToStaging / (1024 * 1024)) * 10) / 10,
    percentageUsed,
    isStaging: isStaging(),
    isDepleting: isDepleting(),
    isExhausted: isExhausted()
  };
}

function checkMonthRollover() {
  const nowMonth = getCurrentBillingMonth();
  if (nowMonth !== currentMonthKey) {
    console.log(`[BandwidthMeter] Month rollover detected: ${currentMonthKey} -> ${nowMonth}`);
    currentMonthKey = nowMonth;
    egressBytes = 0;
    hasAlertedStaging = false;
    hasAlertedDepleting = false;
    lastTargetRedirectId = null;


    import('./renderLifecycleManager.js').then(m => {
      m.handleMonthRolloverClusterReset().catch(e => console.warn('[BandwidthMeter] Rollover reset error:', e.message));
    }).catch(() => null);
  }
}




export function recordEgress(bytes) {
  if (!bytes || bytes <= 0) return;
  checkMonthRollover();
  egressBytes += bytes;

  const stagingThreshold = getStagingThresholdBytes();
  if (egressBytes >= stagingThreshold && !hasAlertedStaging) {
    hasAlertedStaging = true;
    triggerStagingWakeup().catch(() => null);
  }

  const currentThreshold = getThresholdBytes();
  if (egressBytes >= currentThreshold && !hasAlertedDepleting) {
    hasAlertedDepleting = true;
    triggerDepletingHandover().catch(() => null);
  }
}




async function triggerStagingWakeup() {
  try {
    const self = getSelf() || { id: 'self', priority: 1 };
    const stats = getBandwidthStats();
    console.log(`[BandwidthMeter] ⚡ 95% Bandwidth threshold reached for ${self.id} (${stats.egressMb} MB / ${stats.maxMb} MB, ${stats.percentageUsed}%). Unsuspending next staging node...`);

    const { wakeNextStagingNode } = await import('./renderLifecycleManager.js');
    await wakeNextStagingNode(self.priority);
  } catch (err) {
    console.warn('[BandwidthMeter] Staging wake trigger error:', err.message);
  }
}




export function getActiveWorkerTarget(clusterStatus, self) {
  const targets = clusterStatus?.targets || [];

  const availableTargets = targets
    .filter(t => t.webTarget && t.id !== self.id && t.alive && !t.depleting && !t.health?.isExhausted && !t.health?.bandwidth?.isExhausted)
    .sort((a, b) => a.priority - b.priority);

  if (availableTargets.length > 0) return availableTargets[0];


  const anyAlive = targets
    .filter(t => t.webTarget && t.id !== self.id && t.alive)
    .sort((a, b) => a.priority - b.priority);

  return anyAlive.length > 0 ? anyAlive[0] : null;
}





async function triggerDepletingHandover() {
  try {
    const stats = getBandwidthStats();
    console.warn(`[BandwidthMeter] ⚠️ Bandwidth threshold reached for ${stats.isPrimaryDispatcher ? 'Priority 1 (Primary Dispatcher)' : 'Worker'}: ${stats.egressMb} MB used (${stats.remainingMb} MB remaining of ${stats.maxMb} MB).`);

    const { notifyOwner } = await import('./syncManager.js');
    const clusterStatus = await getClusterStatus();
    const self = getSelf() || { id: 'self', priority: 99 };

    const targetNode = getActiveWorkerTarget(clusterStatus, self);
    const nextUrl = targetNode ? targetNode.url : 'next backup server';

    await notifyOwner('BANDWIDTH_THRESHOLD_REACHED', {
      usedMb: stats.egressMb,
      remainingMb: stats.remainingMb,
      maxMb: stats.maxMb,
      nextTargetUrl: nextUrl
    });



    if (targetNode && targetNode.url) {
      try {
        console.log(`[BandwidthMeter] Waking active worker node: ${targetNode.url}/health...`);
        await fetch(`${targetNode.url}/health`, {
          signal: AbortSignal.timeout(6000),
          headers: { 'User-Agent': 'MoonStomper-Bandwidth-Drain/1.0' }
        });
      } catch {}
    }
  } catch (err) {
    console.warn('[BandwidthMeter] Handover trigger warning:', err.message);
  }
}




export function createBandwidthMiddleware() {
  return async (req, res, next) => {

    const isExempt = req.path === '/health' ||
                     req.path === '/api/instance' ||
                     req.path === '/api/dev/status' ||
                     req.path.startsWith('/api/cluster');

    if (!isExempt && isDepleting()) {
      try {
        const clusterStatus = await getClusterStatus();
        const self = getSelf() || { id: 'self', priority: 99 };
        const targetNode = getActiveWorkerTarget(clusterStatus, self);

        if (targetNode && targetNode.url) {
          const redirectUrl = `${targetNode.url}${req.originalUrl || req.url}`;
          res.setHeader('X-Cluster-Redirect', 'Bandwidth-Drain');
          res.setHeader('X-Cluster-Redirect-Target', targetNode.id);
          res.setHeader('X-Cluster-Remaining-MB', String(getBandwidthStats().remainingMb));
          return res.redirect(302, redirectUrl);
        }
      } catch (err) {

      }
    }


    const originalWrite = res.write;
    const originalEnd = res.end;

    res.write = function (chunk) {
      if (chunk) {
        try {
          if (Buffer.isBuffer(chunk)) {
            recordEgress(chunk.length);
          } else if (typeof chunk === 'string') {
            recordEgress(Buffer.byteLength(chunk));
          } else if (typeof chunk === 'object' && chunk.byteLength) {
            recordEgress(chunk.byteLength);
          }
        } catch {}
      }
      return originalWrite.apply(this, arguments);
    };

    res.end = function (chunk) {
      if (chunk) {
        try {
          if (Buffer.isBuffer(chunk)) {
            recordEgress(chunk.length);
          } else if (typeof chunk === 'string') {
            recordEgress(Buffer.byteLength(chunk));
          } else if (typeof chunk === 'object' && chunk.byteLength) {
            recordEgress(chunk.byteLength);
          }
        } catch {}
      }
      return originalEnd.apply(this, arguments);
    };

    next();
  };
}




export function resetBandwidthMeter(initialBytes = 0, customMax = null, customThreshold = null) {
  egressBytes = initialBytes;
  hasAlertedStaging = false;
  hasAlertedDepleting = false;
  lastTargetRedirectId = null;
  currentMonthKey = getCurrentBillingMonth();
  customMaxOverride = customMax;
  customThresholdOverride = customThreshold;
  if (customMax !== null) maxBandwidthBytes = customMax;
}
