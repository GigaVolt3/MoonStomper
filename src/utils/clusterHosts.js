import crypto from 'crypto';
import { verifyAuthToken } from '../dashboard/authTokens.js';
import { getBotOwnerId } from './constants.js';
import { isSessionRevoked } from '../database/appChatDb.js';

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

const CLUSTER_SECRET_LABEL = 'moonstomper-cluster-sync-v1';
let _warnedClusterSecretFallback = false;
let _warnedClusterSecretMissing = false;

export function getClusterSecret() {
  const explicit = process.env.CLUSTER_SYNC_SECRET || '';
  if (explicit) return explicit;
  const jwt = process.env.JWT_SECRET || '';
  if (jwt) {
    if (!_warnedClusterSecretFallback) {
      _warnedClusterSecretFallback = true;
      console.warn('[Cluster] CLUSTER_SYNC_SECRET is not set — using a key derived from JWT_SECRET for cluster peer sync. Set CLUSTER_SYNC_SECRET on every host.');
    }
    return crypto.createHmac('sha256', jwt).update(CLUSTER_SECRET_LABEL).digest('hex');
  }
  if (!_warnedClusterSecretMissing) {
    _warnedClusterSecretMissing = true;
    console.warn('[P2PSync] CLUSTER_SYNC_SECRET/JWT_SECRET is not set — peer snapshot fetch/serve is disabled until configured.');
  }
  return '';
}

export function isValidClusterSecret(provided) {
  const expected = getClusterSecret();
  if (!expected || provided == null || provided === '') return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function ownerTokenFromRequest(req) {
  const headers = req?.headers || {};
  const auth = String(headers.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookie = String(headers.cookie || '');
  for (const part of cookie.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith('jwt_token=')) continue;
    const raw = trimmed.slice('jwt_token='.length);
    try { return decodeURIComponent(raw); } catch { return raw; }
  }
  return '';
}

function isOwnerAuthRequest(req) {
  const token = ownerTokenFromRequest(req);
  if (!token) return false;
  try {
    const ownerId = getBotOwnerId();
    const decoded = verifyAuthToken(token, { ownerId });
    return decoded?.role === 'owner' && String(decoded.userId) === String(ownerId) && !isSessionRevoked(decoded, token);
  } catch {
    return false;
  }
}

// Cluster peers (shared secret header), the signed-in owner and the addresses
// the owner listed in CLUSTER_INFO_ORIGINS see operational telemetry. Being on
// the same site is not enough: that header can be made up.
export function isClusterInfoRequestAllowed(req) {
  const headers = req?.headers || {};
  if (isValidClusterSecret(headers['x-cluster-secret'])) return true;
  const origin = String(headers.origin || '').trim().toLowerCase();
  if (origin && String(process.env.CLUSTER_INFO_ORIGINS || '').toLowerCase().split(',').map((o) => o.trim()).includes(origin)) return true;
  return isOwnerAuthRequest(req);
}
