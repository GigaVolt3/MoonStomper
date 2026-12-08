export const ADSENSE_CLIENT_ID = 'ca-pub-6333598799981403';

export const ADSENSE_SCRIPT_SRC = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT_ID}`;

export const ADSENSE_SCRIPT_TAG = `<script async src="${ADSENSE_SCRIPT_SRC}" crossorigin="anonymous"></script>`;

export const AD_CSP_EXTRAS = Object.freeze({
  scriptSrc: [
    'https://pagead2.googlesyndication.com',
    'https://tpc.googlesyndication.com',
    'https://www.googletagservices.com',
    'https://partner.googleadservices.com',
    'https://www.googleadservices.com',
    'https://adservice.google.com',
    'https://googleads.g.doubleclick.net',
    'https://ep1.adtrafficquality.google',
    'https://ep2.adtrafficquality.google',
    'https://fundingchoicesmessages.google.com',
    'https://www.google.com',
    'https://csi.gstatic.com',
    'https://www.gstatic.com'
  ].join(' '),
  connectSrc: [
    'https://pagead2.googlesyndication.com',
    'https://tpc.googlesyndication.com',
    'https://googleads.g.doubleclick.net',
    'https://ad.doubleclick.net',
    'https://cm.g.doubleclick.net',
    'https://stats.g.doubleclick.net',
    'https://ep1.adtrafficquality.google',
    'https://ep2.adtrafficquality.google',
    'https://adservice.google.com',
    'https://www.googleadservices.com',
    'https://fundingchoicesmessages.google.com',
    'https://www.google.com',
    'https://csi.gstatic.com'
  ].join(' '),
  frameSrc: [
    'https://pagead2.googlesyndication.com',
    'https://tpc.googlesyndication.com',
    'https://safeframe.googlesyndication.com',
    'https://googleads.g.doubleclick.net',
    'https://ep1.adtrafficquality.google',
    'https://ep2.adtrafficquality.google',
    'https://fundingchoicesmessages.google.com',
    'https://www.google.com'
  ].join(' '),
  fontSrc: 'https://www.gstatic.com'
});

const ELIGIBLE_HTML_FILES = new Set(['index.html', 'tournament.html', 'roster.html']);

const EXCLUDED_EXACT_PATHS = new Set([
  '/messages',
  '/messages.html',
  '/wiki-mobile',
  '/wiki-admin',
  '/user-chat'
]);

const EXCLUDED_PREFIXES = [
  '/beta',
  '/auth',
  '/api',
  '/owner-',
  '/guild-',
  '/wiki/mobile'
];

export function isAppEmbedQuery(query) {
  if (!query || typeof query !== 'object') return false;
  const app = query.app;
  if (Array.isArray(app)) return app.includes('1');
  return String(app || '') === '1';
}

export function isEligibleAdPage(reqPath = '/', query = {}, htmlName = 'index.html') {
  if (isAppEmbedQuery(query)) return false;
  if (htmlName && !ELIGIBLE_HTML_FILES.has(htmlName)) return false;
  const normalized = String(reqPath || '/').split('?')[0].toLowerCase().replace(/\/+$/, '') || '/';
  if (EXCLUDED_EXACT_PATHS.has(normalized)) return false;
  if (EXCLUDED_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(prefix))) {
    return false;
  }
  return true;
}

export function injectAdsenseScript(html, { enabled = false, reqPath = '/', query = {}, htmlName = 'index.html' } = {}) {
  if (!enabled || typeof html !== 'string' || !html) return html;
  if (!isEligibleAdPage(reqPath, query, htmlName)) return html;
  if (html.includes(ADSENSE_SCRIPT_SRC)) return html;
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `  ${ADSENSE_SCRIPT_TAG}\n</head>`);
  }
  return html;
}
