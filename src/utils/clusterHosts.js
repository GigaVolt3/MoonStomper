// Exact host matching for the cluster failover gate and cluster-info
// disclosure. Substring checks (host.includes('localhost'),
// target.includes('://' + host)) let lookalikes such as `localhost.evil.com`
// or `evil.com.attacker.io` slip past gates that were meant to recognize
// the local machine or the primary instance.

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

function hostnameFromHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return null;
  try {
    // URL() both validates the header and splits any port off the hostname.
    return new URL('http://' + hostHeader).hostname.toLowerCase();
  } catch {
    return null;
  }
}

// True only for a Host header that is exactly the local machine.
export function isLocalRequestHost(hostHeader) {
  const hostname = hostnameFromHostHeader(hostHeader);
  return hostname !== null && LOCAL_HOSTNAMES.has(hostname);
}

// True only when the request's Host header is exactly the primary's host
// (or the primary is `www.<request host>`, preserving the old tolerance).
// Port-insensitive: proxies rewrite ports, hostnames are the identity.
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

// Origins allowed to read full cluster details from /health and
// /api/instance. Configured via CLUSTER_INFO_ORIGINS (comma separated,
// exact origins, e.g. `https://dashboard.example.com`).
function configuredClusterInfoOrigins() {
  return String(process.env.CLUSTER_INFO_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim().toLowerCase())
    .filter(Boolean);
}

// Cluster topology is only served to trusted origins: an explicitly
// allowlisted origin, a browser same-origin/same-site request, or an Origin
// whose host matches the host being served. Anonymous clients (curl,
// scanners, cross-site pages) get the redacted payload instead.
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
