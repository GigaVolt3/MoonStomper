import net from 'node:net';

const DEFAULT_HOPS = 1;
const MAX_HOPS = 10;






export function normalizeIp(raw) {
  if (typeof raw !== 'string') return '';
  let value = raw.trim();
  if (!value) return '';

  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    value = end > 0 ? value.slice(1, end) : value.slice(1);
  } else {

    const withPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(value);
    if (withPort) value = withPort[1];
  }

  if (value.toLowerCase().startsWith('::ffff:')) value = value.slice(7);
  const zoneIndex = value.indexOf('%');
  if (zoneIndex !== -1) value = value.slice(0, zoneIndex);

  if (!net.isIP(value)) return '';
  return value.toLowerCase();
}


export function trustedProxyHops() {
  const parsed = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_HOPS;
  return Math.min(parsed, MAX_HOPS);
}

let extraPeersRaw = null;
let extraPeers = new Set();


function extraTrustedPeers() {
  const raw = process.env.TRUSTED_PROXY_IPS || '';
  if (raw !== extraPeersRaw) {
    extraPeersRaw = raw;
    extraPeers = new Set(
      raw.split(',').map(normalizeIp).filter(Boolean)
    );
  }
  return extraPeers;
}








export function isTrustedProxyPeer(ip) {
  const addr = normalizeIp(ip);
  if (!addr) return false;
  if (extraTrustedPeers().has(addr)) return true;

  if (net.isIPv4(addr)) {
    const [a, b] = addr.split('.').map(Number);
    return (
      a === 127 ||
      a === 10 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254) ||
      a === 0
    );
  }


  return (
    addr === '::1' ||
    addr === '::' ||
    addr.startsWith('fc') ||
    addr.startsWith('fd') ||
    /^fe[89ab]/.test(addr)
  );
}









export function getClientIp(req) {
  const peer = normalizeIp(req?.socket?.remoteAddress) || 'unknown';
  if (peer === 'unknown') return 'unknown';

  const hops = trustedProxyHops();
  if (hops === 0 || !isTrustedProxyPeer(peer)) return peer;

  const platformHeader = String(process.env.TRUSTED_CLIENT_IP_HEADER || '').trim().toLowerCase();
  if (platformHeader) {
    const fromPlatform = normalizeIp(req?.headers?.[platformHeader]);
    if (fromPlatform) return fromPlatform;
  }

  const forwarded = String(req?.headers?.['x-forwarded-for'] || '')
    .split(',')
    .map(normalizeIp)
    .filter(Boolean);



  const chain = [...forwarded, peer];
  const index = Math.max(0, chain.length - 1 - hops);
  return chain[index] || peer;
}
