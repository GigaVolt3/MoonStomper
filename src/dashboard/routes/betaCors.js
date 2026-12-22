const APP_SCHEME_ORIGINS = new Set([
  'capacitor://localhost',
  'ionic://localhost',
  'tauri://localhost',
  'app://localhost',
]);

const LOCAL_ORIGIN_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

function normalise(origin) {
  return String(origin || '').trim().replace(/\/+$/, '').toLowerCase();
}

function splitList(raw) {
  return String(raw || '')
    .split(',')
    .map((v) => normalise(v))
    .filter(Boolean);
}


export function betaAllowedOrigins() {
  const allowed = new Set(splitList(process.env.BETA_ALLOWED_ORIGINS));
  const renderUrl = normalise(process.env.RENDER_EXTERNAL_URL);
  if (renderUrl) allowed.add(renderUrl);
  return allowed;
}


export function isBetaOriginAllowed(origin) {
  if (!origin || typeof origin !== 'string') return false;
  const value = normalise(origin);
  if (!value) return false;
  if (APP_SCHEME_ORIGINS.has(value)) return true;
  if (betaAllowedOrigins().has(value)) return true;
  if (LOCAL_ORIGIN_RE.test(value)) return process.env.DEV_MODE === 'true';
  return false;
}














export function applyBetaCors(req, res, { allowMethods = 'GET, POST, PATCH, DELETE, OPTIONS' } = {}) {
  const origin = req?.headers?.origin;
  if (!isBetaOriginAllowed(origin)) return false;

  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  const requestedHeaders = String(req.headers['access-control-request-headers'] || '');
  const bearer = /^Bearer\s+/i.test(String(req.headers.authorization || ''))
    || /\bauthorization\b/i.test(requestedHeaders);
  const isLocal = LOCAL_ORIGIN_RE.test(normalise(origin));
  if (!bearer && (!isLocal || process.env.DEV_MODE === 'true')) {
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }

  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', allowMethods);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.status(204).end();
    return true;
  }
  return false;
}
