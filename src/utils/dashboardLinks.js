import { getCachedPrimaryUrl } from './instanceRegistry.js';







const KNOWN_PAGES = new Set([
  'user-events', 'user-profile', 'user-chat', 'user-memory', 'user-activity',
  'user-keys', 'player-search', 'codes',
  'guild-select', 'guild-overview', 'guild-members', 'guild-logs',
  'guild-modules', 'guild-analytics', 'guild-events', 'guild-rewards',
  'owner-overview', 'owner-analytics', 'owner-servers', 'owner-console',
  'owner-database', 'owner-system', 'owner-controls', 'owner-keys',
  'wiki', 'wiki-admin'
]);

export function dashboardUrl(page, params = {}) {
  if (!KNOWN_PAGES.has(page)) {
    throw new Error(`[dashboardLinks] Unknown dashboard page: ${page}`);
  }
  const base = getCachedPrimaryUrl().replace(/\/+$/, '');
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
  }
  const qs = search.toString();
  return `${base}/${page}${qs ? '?' + qs : ''}`;
}




export function isSafeRedirectTarget(target) {
  if (typeof target !== 'string' || target.length === 0 || target.length > 500) return false;
  if (!target.startsWith('/')) return false;
  if (target.startsWith('//')) return false;
  if (target.includes('\\')) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) return false;
  return true;
}
