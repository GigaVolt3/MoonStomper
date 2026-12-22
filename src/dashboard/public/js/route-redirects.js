// SH2/SH3: canonical shell destinations and old-URL redirect map.
// Imported by app.js (SPA router) and server.js (301 page redirects) so
// both layers agree. Pure module: no DOM access.
//
// Destinations (one nav model lives in core.js):
//   Home   -> home
//   Codes  -> codes         (public)
//   Events -> user-events   (Events, Tournaments)
//   Guild  -> guild-rewards (Weekly rewards, My guild, Players)
//   Wiki   -> wiki          (Guides, Builds)
//   Chat   -> chat          (Servers, Messages, AI assistant)
//   Me     -> me            (Profile, Inbox, Invitations, Settings, Get the app)
//   Manage -> manage       (server_admin/owner)
//   Admin  -> admin        (owner)
//
// Legacy URLs stay working but are not separate nav entries. They redirect
// to their canonical page through ROUTE_ALIASES. /messages keeps serving its
// standalone page, now embedded inside Chat, and /api/beta/* is untouched.

export const ROUTE_ALIASES = {
  events: 'user-events',
  chat: 'chat',
  me: 'me',
  profile: 'me',
  'community-chat': 'chat',
  notifications: 'user-notifications',
  advanced: 'me-advanced',
  'my-guild': 'me-guild',
  'get-the-app': 'downloads',
  'user-keys': 'me-advanced',
  'user-memory': 'me-advanced',
  'user-activity': 'me-advanced',
  // Legacy guild-* pages -> their canonical Manage page.
  'guild-select': 'manage',
  'guild-overview': 'manage-overview',
  'guild-members': 'manage-members',
  'guild-advanced-roster': 'manage-members',
  'guild-events': 'manage-events',
  'guild-modules': 'manage-modules',
  'guild-logs': 'manage-insights',
  'guild-analytics': 'manage-insights',
  // Legacy owner-* pages -> canonical Admin pages.
  'owner-overview': 'admin',
  'owner-analytics': 'admin-analytics',
  'owner-system': 'admin-system',
  'owner-controls': 'admin-controls',
  'owner-servers': 'admin-servers',
  'owner-console': 'admin-console',
  'owner-database': 'admin-data',
  'owner-storage': 'admin-storage',
  'owner-keys': 'admin-keys',
  // Admin route aliases that duplicate their section landing page.
  'admin-status': 'admin',
  'admin-database': 'admin-data',
};

export const SERVER_PAGE_REDIRECTS = [
  { from: '/wiki-mobile', to: '/wiki', status: 301 },
  // R1: standalone guild-rewards.html retired; SPA route keeps ?guild=.
  { from: '/guild-rewards.html', to: '/guild-rewards', status: 301 },
  { from: '/events', to: '/user-events', status: 301 },
];

// Which shell destination a route belongs to (for active nav state).
export const ROUTE_DESTINATION = {
  home: 'home',
  codes: 'codes',
  'player-search': 'guild',
  wwm: 'wiki',
  downloads: 'me',
  'get-the-app': 'me',
  'user-events': 'events',
  events: 'events',
  tournaments: 'events',
  'guild-rewards': 'guild',
  wiki: 'wiki',
  'wiki-mobile': 'wiki',
  'wiki-admin': 'manage',
  'user-chat': 'chat',
  chat: 'chat',
  'community-chat': 'chat',
  messages: 'chat',
  'user-profile': 'me',
  profile: 'me',
  me: 'me',
  'user-notifications': 'me',
  notifications: 'me',
  'notification-settings': 'me',
  invitations: 'me',
  'me-guild': 'guild',
  'my-guild': 'guild',
  settings: 'me',
  advanced: 'me',
  'me-advanced': 'me',
  'user-memory': 'me',
  'user-activity': 'me',
  'user-keys': 'me',
  'guild-public': 'guild',
  manage: 'manage',
  'manage-overview': 'manage',
  'manage-members': 'manage',
  'manage-events': 'manage',
  'manage-rewards': 'manage',
  'manage-codes': 'manage',
  'manage-notifications': 'manage',
  'manage-modules': 'manage',
  'manage-settings': 'manage',
  'manage-insights': 'manage',
  'guild-select': 'manage',
  'guild-overview': 'manage',
  'guild-advanced-roster': 'manage',
  'guild-members': 'manage',
  'guild-logs': 'manage',
  'guild-modules': 'manage',
  'guild-analytics': 'manage',
  'guild-events': 'manage',
  admin: 'admin',
  'admin-status': 'admin',
  'admin-analytics': 'admin',
  'admin-system': 'admin',
  'admin-controls': 'admin',
  'admin-servers': 'admin',
  'admin-console': 'admin',
  'admin-data': 'admin',
  'admin-database': 'admin',
  'admin-storage': 'admin',
  'admin-keys': 'admin',
  'admin-cluster': 'admin',
  'owner-overview': 'admin',
  'owner-analytics': 'admin',
  'owner-system': 'admin',
  'owner-controls': 'admin',
  'owner-servers': 'admin',
  'owner-console': 'admin',
  'owner-database': 'admin',
  'owner-storage': 'admin',
  'owner-keys': 'admin',
};

// Member routes under the guild- prefix that are not Manage pages.
const MANAGE_EXCLUDED = new Set(['guild-rewards', 'guild-public']);

export function destinationForRoute(baseRoute) {
  const base = String(baseRoute || '').split('?')[0].toLowerCase();
  if (!base) return null;
  if (ROUTE_DESTINATION[base]) return ROUTE_DESTINATION[base];
  if (base.startsWith('guild-') && !MANAGE_EXCLUDED.has(base)) return 'manage';
  if (base.startsWith('manage-')) return 'manage';
  if (base.startsWith('admin-') || base.startsWith('owner-')) return 'admin';
  if (base === 'wiki' || base.startsWith('wiki')) return 'wiki';
  return null;
}

export function entryForRoute(baseRoute) {
  const base = String(baseRoute || '').split('?')[0].toLowerCase();
  if (base === 'manage' || base.startsWith('manage-')) return 'manage';
  if (base === 'admin' || base.startsWith('admin-')) return 'admin';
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
