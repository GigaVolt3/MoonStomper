
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

function hostnameFromHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return null;
  try {
    return new URL('http://' + hostHeader).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isLocalRequestHost(hostHeader) {
  const hostname = hostnameFromHostHeader(hostHeader);
  return hostname !== null && LOCAL_HOSTNAMES.has(hostname);
}

export function requestHostMatchesPrimary(hostHeader, primaryUrl) {
  const hostname = hostnameFromHostHeader(hostHeader);
  if (!hostname) return false;
  let primaryHostname;
  try {
    primaryHostname = new URL(primaryUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hostname === primaryHostname || primaryHostname === 'www.' + hostname;
}

function configuredClusterInfoOrigins() {
  return String(process.env.CLUSTER_INFO_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim().toLowerCase())
    .filter(Boolean);
}

export function isClusterInfoRequestAllowed(req) {
  const origin = String(req.headers.origin || '').trim().toLowerCase();
  if (origin) {
    if (configuredClusterInfoOrigins().includes(origin)) return true;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const servedHost = String(req.headers.host || '').toLowerCase();
      return Boolean(servedHost) && originHost === servedHost;
    } catch {
      return false;
    }
  }
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  return fetchSite === 'same-origin' || fetchSite === 'same-site';
}
