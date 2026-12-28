import fs from 'fs';
import crypto from 'crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_URL = 'https://fcm.googleapis.com/v1/projects/%s/messages:send';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

let cachedToken = { value: null, expiresAt: 0 };
let warnedUnconfigured = false;
let cachedSa = { key: null, sa: null };

function serviceAccountCacheKey(raw, env) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) return `json:${crypto.createHash('sha256').update(trimmed).digest('hex')}:${env.FCM_PROJECT_ID || ''}`;
  try {
    const st = fs.statSync(trimmed);
    return `file:${trimmed}:${st.mtimeMs}:${st.size}:${env.FCM_PROJECT_ID || ''}`;
  } catch {
    return `file:${trimmed}:${env.FCM_PROJECT_ID || ''}`;
  }
}

export function loadServiceAccount(env = process.env) {
  const raw = env.FCM_SERVICE_ACCOUNT_JSON;
  if (!raw || typeof raw !== 'string' || !raw.trim()) return null;
  const key = serviceAccountCacheKey(raw, env);
  if (cachedSa.key === key) return cachedSa.sa;
  let sa = null;
  try {
    const text = raw.trim().startsWith('{') ? raw : fs.readFileSync(raw, 'utf8');
    const parsed = JSON.parse(text);
    if (parsed.client_email && parsed.private_key) {
      sa = parsed;
      if (env.FCM_PROJECT_ID) sa.project_id = env.FCM_PROJECT_ID;
    }
  } catch (err) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.warn('[FCM] FCM_SERVICE_ACCOUNT_JSON unreadable:', err.message);
    }
    sa = null;
  }
  cachedSa = { key, sa };
  return sa;
}

export function resetServiceAccountCache() {
  cachedSa = { key: null, sa: null };
}

export function isFcmConfigured(env = process.env) {
  const sa = loadServiceAccount(env);
  return Boolean(sa && sa.project_id);
}

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}


export function buildServiceAccountJwt(sa, nowMs = Date.now()) {
  const iat = Math.floor(nowMs / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat,
    exp: iat + 3600
  }));
  const unsigned = `${header}.${claims}`;
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(unsigned);
  const sig = sign.sign(sa.private_key).toString('base64url');
  return `${unsigned}.${sig}`;
}

const FCM_TIMEOUT_MS = 10000;
let tokenRequest = null;

// Several pushes at once share one token request.
async function getAccessToken(sa, options = {}) {
  const { nowMs = Date.now() } = options;
  if (cachedToken.value && nowMs < cachedToken.expiresAt) return cachedToken.value;
  tokenRequest ??= requestAccessToken(sa, options).finally(() => { tokenRequest = null; });
  return tokenRequest;
}

async function requestAccessToken(sa, { fetchImpl = fetch, nowMs = Date.now() } = {}) {
  const jwt = buildServiceAccountJwt(sa, nowMs);
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(FCM_TIMEOUT_MS),
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(jwt)}`
  });
  if (!res.ok) throw new Error(`FCM token exchange failed: HTTP ${res.status}`);
  const json = await res.json();
  if (!json.access_token) throw new Error('FCM token exchange returned no access_token');
  const ttl = Math.max(60, Number(json.expires_in || 3600) - 60) * 1000;
  cachedToken = { value: json.access_token, expiresAt: nowMs + ttl };
  return cachedToken.value;
}


export function resetFcmTokenCache() {
  cachedToken = { value: null, expiresAt: 0 };
  cachedSa = { key: null, sa: null };
}

/** hidden: the user turned previews off, so the lock screen shows no content. */
export function buildPushBody({ token, title, message, hidden = false, data = {} }) {
  const stringData = {};
  for (const [k, v] of Object.entries(data)) {
    stringData[k] = typeof v === 'string' ? v : JSON.stringify(v);
  }


  if (!stringData.title && title) stringData.title = String(title);
  if (!stringData.body && message) stringData.body = String(message);







  // Notification + data payload: the OS displays the tray notification when
  // the app is backgrounded/killed (reliable on OEM builds), while the data
  // payload still reaches Dart handlers (foreground onMessage, tap routing,
  // and the background handler for data-only legacy messages). No
  // collapse_key: collapsing per channel silently drops all but the latest
  // message while the device is offline.
  const android = {
    priority: 'HIGH',
    notification: {
      channel_id: 'messages',
      notification_priority: 'PRIORITY_HIGH',
      visibility: hidden ? 'PRIVATE' : 'PUBLIC',
      sound: 'default'
    }
  };
  return {
    message: {
      token,
      notification: {
        title: stringData.title || 'MoonStomper',
        body: stringData.body || ''
      },
      data: stringData,
      android
    }
  };
}


const RETRY_DELAYS_MS = [250, 750];
function sleepMs(ms) {
  return new Promise((resolve) => { const t = setTimeout(resolve, ms); t.unref?.(); });
}
function isRetryableStatus(status) {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export async function sendFcmPush({ token, title, message, hidden = false, data = {} }, { env = process.env, fetchImpl = fetch, nowMs = Date.now(), retryDelaysMs = RETRY_DELAYS_MS } = {}) {
  const sa = loadServiceAccount(env);
  if (!sa || !sa.project_id) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.warn('[FCM] Not configured (FCM_SERVICE_ACCOUNT_JSON / FCM_PROJECT_ID missing) — push skipped.');
    }
    return { ok: false, reason: 'unconfigured' };
  }
  try {
    const accessToken = await getAccessToken(sa, { fetchImpl, nowMs });
    const url = FCM_URL.replace('%s', sa.project_id);
    const init = {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPushBody({ token, title, message, hidden, data }))
    };
    const attempts = (Array.isArray(retryDelaysMs) ? retryDelaysMs : []).length + 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) await sleepMs(retryDelaysMs[attempt - 1] + Math.random() * 100);
      // Each try gets its own time limit; a slow first one must not cancel the retry.
      const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(FCM_TIMEOUT_MS) });
      if (res.ok) return { ok: true };
      let errJson = null;
      try { errJson = await res.json(); } catch {}
      const status = errJson?.error?.status || '';
      const errBody = JSON.stringify(errJson?.error || {});
      // Only an answer about this token makes it invalid. A wrong project or key
      // also gives 404 or a sender mismatch and must not delete everyone's tokens.
      const invalid = status === 'UNREGISTERED'
        || /UNREGISTERED|registration-token-not-registered|not a valid FCM registration token|invalid.*registration/i.test(errBody);
      if (invalid) return { ok: false, reason: 'unregistered', invalid: true };
      if (isRetryableStatus(res.status) && attempt < attempts - 1) continue;
      return { ok: false, reason: `http_${res.status}` };
    }
    return { ok: false, reason: 'http_5xx' };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}
