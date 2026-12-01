const API_BASE = 'https://api.render.com/v1';
const REQUEST_TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 60 * 1000;







const SUSTAINED_DOWN_MS = 180 * 1000;

let healthCache = null;
let unreachableSince = null;

export function isRenderApiConfigured() {
  return Boolean(process.env.RENDER_API_KEY);
}

function getServiceId() {
  return process.env.RENDER_MOONSTOMPER_SERVICE_ID || 'srv-d9vfhfu7bikc73dbt4kg';
}











export async function getRenderServiceHealth(force = false) {
  if (!isRenderApiConfigured()) return null;

  const now = Date.now();
  if (!force && healthCache && now - healthCache.at < CACHE_TTL_MS) return healthCache;

  try {
    const headers = { Authorization: `Bearer ${process.env.RENDER_API_KEY}` };
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const [svcRes, deploysRes] = await Promise.all([
      fetch(`${API_BASE}/services/${getServiceId()}`, { headers, signal }),
      fetch(`${API_BASE}/services/${getServiceId()}/deploys?limit=1`, { headers, signal })
    ]);

    const svc = await svcRes.json();
    const deploys = await deploysRes.json();
    const lastDeploy = Array.isArray(deploys) && deploys.length > 0 ? deploys[0].deploy : null;

    const deployStatus = lastDeploy ? lastDeploy.status : 'none';
    const url = svc.serviceDetails?.url || '';



    let probeOk = false;
    if (url) {
      try {
        const probe = await fetch(`${url}/health`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        probeOk = probe.ok;
      } catch {}
    }






    const suspended = svc.suspended === true || String(svc.suspended).toLowerCase() === 'suspended';

    let healthy;
    if (probeOk) {
      healthy = true;
      unreachableSince = null;
    } else if (deployStatus === 'live' && !suspended) {




      if (unreachableSince === null) unreachableSince = now;
      healthy = (now - unreachableSince >= SUSTAINED_DOWN_MS) ? false : null;
    } else {
      healthy = false;
      unreachableSince = null;
    }

    healthCache = {
      at: now,
      healthy,
      probeOk,
      service: {
        id: svc.id,
        name: svc.name,
        url,
        suspended
      },
      lastDeploy: {
        status: deployStatus,
        commit: lastDeploy?.commit?.id || null,
        message: lastDeploy?.commit?.message || null,
        finishedAt: lastDeploy?.finishedAt || null
      }
    };
    return healthCache;
  } catch (e) {
    healthCache = { at: now, healthy: null, error: String(e.message || e) };
    console.warn(`[RenderAPI] Health check failed: ${e.message}`);
    return healthCache;
  }
}

export function getRenderServiceId() {
  return getServiceId();
}




export async function getRenderEnvVars(serviceId, apiKey) {
  const key = apiKey || process.env.RENDER_API_KEY;
  if (!key) throw new Error('RENDER_API_KEY is not configured');
  const targetServiceId = serviceId || getServiceId();

  const res = await fetch(`${API_BASE}/services/${targetServiceId}/env-vars`, {
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });

  if (!res.ok) throw new Error(`Render API error: ${res.status} ${res.statusText}`);
  return await res.json();
}







export async function updateRenderEnvVars(serviceId, envVars, apiKey) {
  const key = apiKey || process.env.RENDER_API_KEY;
  if (!key) throw new Error('RENDER_API_KEY is not configured');
  const targetServiceId = serviceId || getServiceId();



  const results = [];
  for (const [k, v] of Object.entries(envVars)) {
    const res = await fetch(`${API_BASE}/services/${targetServiceId}/env-vars/${encodeURIComponent(k)}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ value: String(v) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });

    if (!res.ok) throw new Error(`Failed to update Render env vars: ${res.status} ${res.statusText}`);
    results.push(await res.json());
  }
  return results;
}






export async function suspendRenderService(serviceId, apiKey) {
  const key = apiKey || process.env.RENDER_API_KEY;
  if (!key) throw new Error('RENDER_API_KEY is not configured');
  const targetServiceId = serviceId || getServiceId();

  const res = await fetch(`${API_BASE}/services/${targetServiceId}/suspend`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });

  if (!res.ok && res.status !== 202) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Failed to suspend Render service ${targetServiceId}: HTTP ${res.status} ${errBody}`);
  }
  return { success: true, status: res.status, serviceId: targetServiceId };
}






export async function resumeRenderService(serviceId, apiKey) {
  const key = apiKey || process.env.RENDER_API_KEY;
  if (!key) throw new Error('RENDER_API_KEY is not configured');
  const targetServiceId = serviceId || getServiceId();

  const res = await fetch(`${API_BASE}/services/${targetServiceId}/resume`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });

  if (!res.ok && res.status !== 202) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Failed to resume Render service ${targetServiceId}: HTTP ${res.status} ${errBody}`);
  }
  return { success: true, status: res.status, serviceId: targetServiceId };
}




export async function getRenderServiceDetails(serviceId, apiKey) {
  const key = apiKey || process.env.RENDER_API_KEY;
  if (!key) throw new Error('RENDER_API_KEY is not configured');
  const targetServiceId = serviceId || getServiceId();

  const res = await fetch(`${API_BASE}/services/${targetServiceId}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });

  if (!res.ok) throw new Error(`Failed to fetch service ${targetServiceId}: HTTP ${res.status}`);
  const data = await res.json();
  const rawSuspended = data.suspended;
  const isSuspended = rawSuspended === 'suspended' || rawSuspended === true;
  return {
    id: data.id,
    name: data.name,
    suspended: isSuspended,
    rawSuspended,
    url: data.serviceDetails?.url || '',
    status: data.serviceDetails?.status || data.type
  };
}






export async function getRenderServiceLogs(serviceId, apiKey, { minutes = 15, limit = 200 } = {}) {
  const key = apiKey || process.env.RENDER_API_KEY;
  if (!key) throw new Error('RENDER_API_KEY is not configured');
  const targetServiceId = serviceId || getServiceId();
  const safeMinutes = Math.min(Math.max(Number(minutes) || 15, 1), 1440);
  const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 1000);

  const svcRes = await fetch(`${API_BASE}/services/${targetServiceId}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!svcRes.ok) throw new Error(`Failed to fetch service ${targetServiceId}: HTTP ${svcRes.status}`);
  const svc = await svcRes.json();
  const ownerId = svc.ownerId || svc.service?.ownerId;
  if (!ownerId) throw new Error('Could not determine service owner for log query');

  const end = new Date();
  const start = new Date(end.getTime() - safeMinutes * 60 * 1000);
  const res = await fetch(
    `${API_BASE}/logs?ownerId=${ownerId}&resource=${targetServiceId}` +
    `&startTime=${encodeURIComponent(start.toISOString())}` +
    `&endTime=${encodeURIComponent(end.toISOString())}&limit=${safeLimit}`,
    {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS + 4000)
    }
  );
  if (!res.ok) throw new Error(`Failed to fetch logs: HTTP ${res.status}`);
  const data = await res.json();
  return (data.logs || []).map(l => ({ timestamp: l.timestamp || null, message: String(l.message || '').slice(0, 2000) }));
}




export async function getRenderLastDeploy(serviceId, apiKey) {
  const key = apiKey || process.env.RENDER_API_KEY;
  if (!key) throw new Error('RENDER_API_KEY is not configured');
  const targetServiceId = serviceId || getServiceId();
  const res = await fetch(`${API_BASE}/services/${targetServiceId}/deploys?limit=1`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Failed to fetch deploys: HTTP ${res.status}`);
  const deploys = await res.json();
  const d = Array.isArray(deploys) && deploys.length > 0 ? (deploys[0].deploy || deploys[0]) : null;
  if (!d) return null;
  return {
    id: d.id || null,
    status: d.status || null,
    commitId: d.commit?.id ? String(d.commit.id).slice(0, 7) : null,
    commitMessage: d.commit?.message || null,
    createdAt: d.createdAt || null,
    finishedAt: d.finishedAt || null
  };
}




export async function restartRenderService(serviceId, apiKey) {
  const key = apiKey || process.env.RENDER_API_KEY;
  if (!key) throw new Error('RENDER_API_KEY is not configured');
  const targetServiceId = serviceId || getServiceId();
  const res = await fetch(`${API_BASE}/services/${targetServiceId}/restart`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!res.ok && res.status !== 202 && res.status !== 201) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Failed to restart Render service ${targetServiceId}: HTTP ${res.status} ${errBody}`);
  }
  return { success: true, status: res.status, serviceId: targetServiceId };
}