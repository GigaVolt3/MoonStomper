import { getClusterSecret } from './clusterHosts.js';

export const DEFAULT_DASHBOARD_URL = 'https://moonstomper.onrender.com';






export const DEFAULT_INSTANCES = 'moonstomper:1:https://moonstomper.onrender.com|moonstomper2:2:https://moonstomper2.onrender.com|moonstomper3:3:https://moonstomper3.onrender.com|moonstomper4:4:https://moonstomper4.onrender.com|moonstomper5:5:https://moonstomper5.onrender.com|moonstomper6:6:https://moonstomper6.onrender.com|local:100:';

const PROBE_TIMEOUT_MS = 4000;
const PROBE_CACHE_TTL_MS = parseInt(process.env.CLUSTER_PROBE_TTL_MS || '30000', 10);
const FAIL_THRESHOLD = 2;

function parseInstances(raw) {
  return raw.split('|').map(part => {
    const m = part.trim().match(/^([^:]+):(\d+):(.*)$/);
    if (!m) return { id: part.trim(), priority: 99, url: '' };
    return { id: m[1].trim(), priority: parseInt(m[2], 10) || 99, url: (m[3] || '').trim() };
  }).sort((a, b) => a.priority - b.priority);
}

function parseCluster() {
  const raw = (process.env.INSTANCES || '').trim();
  if (raw) {

    _clusterConfigured = true;
    return parseInstances(raw);
  }
  if (Object.prototype.hasOwnProperty.call(process.env, 'INSTANCES')) {


    _clusterConfigured = false;
    warnClusterOptedOut();
    const legacyUrl = (process.env.DASHBOARD_URL || DEFAULT_DASHBOARD_URL).replace(/\/+$/, '');
    return [{ id: 'self', priority: 1, url: legacyUrl }];
  }

  _clusterConfigured = true;
  return parseInstances(DEFAULT_INSTANCES);
}




function warnClusterOptedOut() {
  console.warn(
    '\n' +
    '⚠️  CLUSTER OPTED OUT — INSTANCES env var is set to an empty value.\n' +
    '    This host is running in LEGACY lone-instance mode: no failover,\n' +
    '    no smart links, no redirects, no peer probing. It reports itself\n' +
    '    as the sole primary and points every link at DASHBOARD_URL.\n' +
    '    Remove the INSTANCES variable to use the baked-in\n' +
    '    Render 1..6 -> local failover chain.\n'
  );
}

let _warnedSelfNotIdentified = false;






function warnSelfNotIdentified() {
  if (_warnedSelfNotIdentified) return;
  _warnedSelfNotIdentified = true;
  console.warn(
    '\n' +
    '⚠️  CANNOT IDENTIFY THIS HOST — INSTANCE_PRIORITY is not set.\n' +
    '    The cluster chain is active (Render 1..6 -> local) but this\n' +
    '    host does not know which node it is, so it cannot probe peers,\n' +
    '    serve smart links, or participate in failover correctly.\n' +
    '    Set INSTANCE_PRIORITY=1..6 (Render) or =100 (local)\n' +
    '    in this host\'s environment. /health reports\n' +
    '    cluster.selfIdentified=false until then.\n'
  );
}

let _cluster = null;
let _clusterConfigured = false;

function getCluster() {
  if (!_cluster) _cluster = parseCluster();
  return _cluster;
}

export function getSelf() {
  const cluster = getCluster();
  const envId = process.env.INSTANCE_ID || '';
  const envPriority = parseInt(process.env.INSTANCE_PRIORITY || '', 10);


  let entry = envId ? cluster.find(i => i.id === envId) : null;
  if (!entry && !Number.isNaN(envPriority)) {
    entry = cluster.find(i => i.priority === envPriority) || cluster.find(i => i.id === 'self');
  }
  if (entry) return entry;
  if (cluster.length === 1) return cluster[0];
  if (_clusterConfigured) warnSelfNotIdentified();
  return { id: envId || 'self', priority: Number.isNaN(envPriority) ? 99 : envPriority, url: '' };
}





export function isSelfIdentified() {
  const cluster = getCluster();
  if (cluster.length === 1) return true;
  const self = getSelf();
  return cluster.some(i => i.id === self.id && i.priority === self.priority);
}

export function isWebTarget(instance) {
  return Boolean(instance && instance.url && /^https?:\/\//.test(instance.url));
}

export function getWebTargets() {
  return getCluster().filter(isWebTarget);
}


export function getPrimaryConfiguredUrl() {
  const targets = getWebTargets();
  return targets.length > 0 ? targets[0].url : '';
}







export function isClusterConfigured() {
  getCluster();
  return _clusterConfigured;
}


export function getClusterMode() {
  return isClusterConfigured() ? 'cluster' : 'legacy';
}


export function getClusterConfig() {
  const configured = isClusterConfigured();
  const selfIdentified = isSelfIdentified();
  let hint = null;
  if (!configured) {
    hint = 'INSTANCES is set to an empty value — remove it to use the baked-in Render -> local chain';
  } else if (!selfIdentified) {
    hint = 'Set INSTANCE_PRIORITY (1..6 = Render, 100 = local) so this host can identify itself';
  }
  return { mode: getClusterMode(), configured, selfIdentified, hint };
}



const probeState = new Map();

async function probeInstance(instance) {
  if (!isWebTarget(instance)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const start = Date.now();
  try {
    const res = await fetch(instance.url + '/health', {
      signal: controller.signal,
      redirect: 'error',
        headers: { Accept: 'application/json', ...(getClusterSecret() ? { 'x-cluster-secret': getClusterSecret() } : {}) }
    });
    let health = null;
    if (res.ok) {
      try { health = await res.json(); } catch {}
    }



    const ok = res.ok && Boolean(health) && health.status !== 'error';
    return { ok, latencyMs: Date.now() - start, health };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - start, error: e.name === 'AbortError' ? 'timeout' : (e.cause?.code || e.message) };
  } finally {
    clearTimeout(timer);
  }
}

function recordProbe(instance, result) {
  const prev = probeState.get(instance.id) || { failStreak: 0, alive: false, lastChecked: 0 };
  const now = Date.now();
  const failStreak = result.ok ? 0 : prev.failStreak + 1;
  const alive = result.ok ? true : (failStreak >= FAIL_THRESHOLD ? false : prev.alive);
  const depleting = Boolean(result.health?.isDepleting || result.health?.depleting || result.health?.bandwidth?.isDepleting || result.depleting);
  const state = {
    alive,
    failStreak,
    depleting,
    lastChecked: now,
    lastOkAt: result.ok ? now : prev.lastOkAt || null,
    lastHealth: result.health || null,
    lastError: result.error || null,
    latencyMs: result.latencyMs
  };
  probeState.set(instance.id, state);
  return state;
}

async function probeAll(force = false) {
  const cluster = getCluster();
  const now = Date.now();
  const { pooledMap } = await import('./bounded.js');
  await pooledMap(cluster, async (instance) => {
    if (!isWebTarget(instance)) return;




    if (getSelf().id === instance.id) {
      let selfDepleting = false;
      try {
        const { isDepleting } = await import('./bandwidthMeter.js');
        selfDepleting = isDepleting();
      } catch {}
      recordProbe(instance, { ok: true, latencyMs: 0, depleting: selfDepleting });
      return;
    }
    const cached = probeState.get(instance.id);
    if (!force && cached && now - cached.lastChecked < PROBE_CACHE_TTL_MS) return;
    recordProbe(instance, await probeInstance(instance));
  }, 3);
}

export async function getClusterStatus(force = false) {
  if (force) await probeAll(true);
  else await probeAll();
  const cluster = getCluster();
  const targets = cluster.map(instance => {
    const s = probeState.get(instance.id);
    return {
      id: instance.id,
      priority: instance.priority,
      url: instance.url || null,
      webTarget: isWebTarget(instance),
      alive: s ? s.alive : false,
      depleting: s ? Boolean(s.depleting) : false,
      lastChecked: s ? s.lastChecked : 0,
      lastOkAt: s ? s.lastOkAt : null,
      latencyMs: s ? s.latencyMs : null,
      health: s ? s.lastHealth : null,
      lastError: s ? s.lastError : null
    };
  });
  const aliveTargets = targets.filter(t => t.webTarget && t.alive);
  const aliveNonDepleting = aliveTargets.filter(t => !t.depleting);
  const primaryUrl = aliveNonDepleting.length > 0
    ? aliveNonDepleting[0].url
    : (aliveTargets.length > 0 ? aliveTargets[0].url : getPrimaryConfiguredUrl());
  return {
    self: getSelf(),
    primaryUrl,
    primaryAlive: aliveTargets.length > 0,
    targets,
    timestamp: Date.now()
  };
}


export async function getPrimaryUrl(force = false) {
  const status = await getClusterStatus(force);
  return status.primaryUrl;
}






export function getCachedPrimaryUrl() {
  const cluster = getCluster();
  const cached = cluster
    .filter(isWebTarget)
    .map(instance => ({ instance, state: probeState.get(instance.id) }))
    .sort((a, b) => a.instance.priority - b.instance.priority);


  const aliveNonDepleting = cached.find(c => c.state && c.state.alive && !c.state.depleting);
  if (aliveNonDepleting) return aliveNonDepleting.instance.url;


  const alive = cached.find(c => c.state && c.state.alive);
  if (alive) return alive.instance.url;
  return getPrimaryConfiguredUrl();
}

export function getCachedStatus() {
  const cluster = getCluster();
  const targets = cluster.map(instance => {
    const s = probeState.get(instance.id);
    return {
      id: instance.id,
      priority: instance.priority,
      url: instance.url || null,
      webTarget: isWebTarget(instance),
      alive: s ? s.alive : false,
      depleting: s ? Boolean(s.depleting) : false,
      lastChecked: s ? s.lastChecked : 0,
      lastOkAt: s ? s.lastOkAt : null,
      latencyMs: s ? s.latencyMs : null,
      health: s ? s.lastHealth : null,
      lastError: s ? s.lastError : null
    };
  });
  const aliveTargets = targets.filter(t => t.webTarget && t.alive);
  const aliveNonDepleting = aliveTargets.filter(t => !t.depleting);
  const primaryUrl = aliveNonDepleting.length > 0
    ? aliveNonDepleting[0].url
    : (aliveTargets.length > 0 ? aliveTargets[0].url : getPrimaryConfiguredUrl());
  return {
    self: getSelf(),
    primaryUrl,
    primaryAlive: aliveTargets.length > 0,
    targets,
    timestamp: Date.now()
  };
}

let _monitorInterval = null;


export function startClusterMonitor(intervalMs = 15000) {
  if (_monitorInterval) return _monitorInterval;
  probeAll(true).catch(() => null);
  _monitorInterval = setInterval(() => {
    probeAll().catch(() => null);
  }, intervalMs);
  _monitorInterval.unref?.();
  return _monitorInterval;
}

export function stopClusterMonitor() {
  if (_monitorInterval) {
    clearInterval(_monitorInterval);
    _monitorInterval = null;
  }
}

export function isSelfPrimary() {
  const self = getSelf();
  const targets = getWebTargets();
  if (targets.length === 0) return true;
  return targets[0].id === self.id;
}


export function resetProbeCache() {
  probeState.clear();
}


export function resetClusterCache() {
  _cluster = null;
  _clusterConfigured = false;
  _warnedSelfNotIdentified = false;
}
