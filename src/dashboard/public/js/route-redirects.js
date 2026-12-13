// SH2/SH3: canonical shell destinations and old-URL redirect map.
// Imported by app.js (SPA router) and server.js (301 page redirects) so
// both layers agree. Pure module: no DOM access.
//
// New shell destinations map onto real pages. Home is its own hub route
// (HOME-W); Events, Chat and Me keep their existing pages until the hub
// tasks land:
//   Home   -> home         (hub, public for guests with codes + wiki)
//   Events -> user-events  (tournaments stays its own route, grouped here)
//   Wiki   -> wiki
//   Chat   -> user-chat    (Assistant today; C1-C4 build Servers/Messages)
//   Me     -> user-profile (M1 builds the Me hub)
//
// Old URLs are redirected, never 404'd. /messages keeps serving its
// standalone page (C3 moves it into Chat) and /api/beta/* is untouched.

export const ROUTE_ALIASES = {
  events: 'user-events',
  chat: 'user-chat',
  me: 'user-profile',
};

export const SERVER_PAGE_REDIRECTS = [
  { from: '/wiki-mobile', to: '/wiki', status: 301 },
  // R1: standalone guild-rewards.html retired; SPA route keeps ?guild=.
  { from: '/guild-rewards.html', to: '/guild-rewards', status: 301 },
  { from: '/events', to: '/user-events', status: 301 },
  { from: '/chat', to: '/user-chat', status: 301 },
  { from: '/me', to: '/user-profile', status: 301 },
];

// Which shell destination a route belongs to (for active nav state).
export const ROUTE_DESTINATION = {
  codes: 'home',
  home: 'home',
  'player-search': 'home',
  'user-events': 'events',
  events: 'events',
  tournaments: 'events',
  wiki: 'wiki',
  'user-chat': 'chat',
  chat: 'chat',
  messages: 'chat',
  'user-profile': 'me',
  me: 'me',
  'user-notifications': 'me',
  'user-memory': 'me',
  'user-activity': 'me',
  'user-keys': 'me',
  downloads: 'me',
  'guild-rewards': 'me',
  'guild-public': 'me',
};

// Member routes under the guild- prefix that are not Manage pages.
const MANAGE_EXCLUDED = new Set(['guild-rewards', 'guild-public']);

export function destinationForRoute(baseRoute) {
  return ROUTE_DESTINATION[String(baseRoute || '').toLowerCase()] || null;
}

export function entryForRoute(baseRoute) {
  const base = String(baseRoute || '').toLowerCase();
  if (base.startsWith('owner-')) return 'admin';
  if (base === 'wiki-admin') return 'manage';
  if (base.startsWith('guild-') && !MANAGE_EXCLUDED.has(base)) return 'manage';
  return null;
}

// Resolve a destination alias (home/events/chat/me) to its real route,
// preserving any ?query. Unknown routes pass through unchanged.
export function resolveRouteAlias(pageId) {
  if (typeof pageId !== 'string' || !pageId) return pageId;
  const qIndex = pageId.indexOf('?');
  const base = (qIndex >= 0 ? pageId.slice(0, qIndex) : pageId).toLowerCase();
  const target = ROUTE_ALIASES[base];
  if (!target) return pageId;
  return qIndex >= 0 ? target + pageId.slice(qIndex) : target;
}

// "?a=b" suffix of a request URL, or '' when there is no query string.
export function querySuffix(req) {
  const url = String(req?.originalUrl || '');
  const qIndex = url.indexOf('?');
  return qIndex >= 0 ? url.slice(qIndex) : '';
}
