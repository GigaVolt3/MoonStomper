import { escapeHtml } from '../js/render-safe.js';

// M8 Admin shell (web): owner-only area with five sections off the member
// navigation. Every existing owner-* page keeps rendering unchanged; this
// module only adds the Admin header, the section tabs and the sub-tab rows,
// and maps each route to the section it belongs to (mockup 09-admin).
//
// Status merges Overview, Analytics, System and Controls. Data merges
// Database, Storage and Contributed keys. The chrome is cosmetic: the
// owner gate and every API permission stay server-side and unchanged.

export const ADMIN_SECTIONS = [
  { id: 'status', label: 'Status', icon: 'shield', route: 'admin' },
  { id: 'servers', label: 'Servers', icon: 'users', route: 'admin-servers' },
  { id: 'console', label: 'Console', icon: 'terminal', route: 'admin-console' },
  { id: 'data', label: 'Data', icon: 'database', route: 'admin-data' },
  { id: 'cluster', label: 'Cluster', icon: 'refresh-cw', route: 'admin-cluster' },
];

export const ADMIN_SUBTABS = {
  status: [
    { id: 'overview', label: 'Overview', route: 'admin-status' },
    { id: 'analytics', label: 'Analytics', route: 'admin-analytics' },
    { id: 'system', label: 'System', route: 'admin-system' },
    { id: 'controls', label: 'Controls', route: 'admin-controls' },
  ],
  data: [
    { id: 'database', label: 'Database', route: 'admin-database' },
    { id: 'storage', label: 'Storage', route: 'admin-storage' },
    { id: 'keys', label: 'Contributed keys', route: 'admin-keys' },
  ],
};

const SECTION_IDS = new Set(ADMIN_SECTIONS.map((s) => s.id));

// Legacy owner-* routes, exported so the router can keep accepting direct
// links for owners even though the sidebar now shows one Admin entry.
export const ADMIN_LEGACY_ROUTES = [
  'owner-overview', 'owner-analytics', 'owner-system', 'owner-controls',
  'owner-servers', 'owner-console', 'owner-database', 'owner-storage',
  'owner-keys',
];

// Every legacy owner-* route maps into a section (and a sub-tab when the
// section merges several old pages). Unlisted owner-* routes still mount
// the chrome under Status rather than 404.
const LEGACY_ROUTE_MAP = {
  'owner-overview': { section: 'status', subtab: 'overview' },
  'owner-analytics': { section: 'status', subtab: 'analytics' },
  'owner-system': { section: 'status', subtab: 'system' },
  'owner-controls': { section: 'status', subtab: 'controls' },
  'owner-servers': { section: 'servers', subtab: null },
  'owner-console': { section: 'console', subtab: null },
  'owner-database': { section: 'data', subtab: 'database' },
  'owner-storage': { section: 'data', subtab: 'storage' },
  'owner-keys': { section: 'data', subtab: 'keys' },
};

// Canonical admin-* routes, including the sub-tab routes that keep the
// merged sections deep-linkable.
const ADMIN_ROUTE_MAP = {
  admin: { section: 'status', subtab: 'overview' },
  'admin-status': { section: 'status', subtab: 'overview' },
  'admin-analytics': { section: 'status', subtab: 'analytics' },
  'admin-system': { section: 'status', subtab: 'system' },
  'admin-controls': { section: 'status', subtab: 'controls' },
  'admin-servers': { section: 'servers', subtab: null },
  'admin-console': { section: 'console', subtab: null },
  'admin-data': { section: 'data', subtab: 'database' },
  'admin-database': { section: 'data', subtab: 'database' },
  'admin-storage': { section: 'data', subtab: 'storage' },
  'admin-keys': { section: 'data', subtab: 'keys' },
  'admin-cluster': { section: 'cluster', subtab: null },
};

function baseOf(route) {
  return String(route || '').split('?')[0].toLowerCase().replace(/^\/+/, '');
}

// Canonical admin routes (including sub-tab routes), exported for the
// router's allow-list so direct links and bookmarks keep working.
export const ADMIN_ROUTES = Object.keys(ADMIN_ROUTE_MAP);

// { section, subtab } for any Admin/owner route, or null for member pages.
export function adminLocationForRoute(route) {
  const base = baseOf(route);
  if (ADMIN_ROUTE_MAP[base]) return { ...ADMIN_ROUTE_MAP[base] };
  if (LEGACY_ROUTE_MAP[base]) return { ...LEGACY_ROUTE_MAP[base] };
  if (base.startsWith('owner-')) return { section: 'status', subtab: 'overview' };
  return null;
}

export function sectionForAdminRoute(route) {
  return adminLocationForRoute(route)?.section || null;
}

export function isAdminRoute(route) {
  const base = baseOf(route);
  return base === 'admin' || base.startsWith('admin-') || base.startsWith('owner-');
}

// Topbar label for an Admin/owner route ("Admin · Status"), or null for
// member pages. Keeps app.js free of a second route table.
export function adminPageLabel(route) {
  const location = adminLocationForRoute(route);
  if (!location) return null;
  const section = ADMIN_SECTIONS.find((s) => s.id === location.section);
  if (!section) return 'Admin';
  return `Admin · ${section.label}`;
}

const CHROME_ID = 'admin-chrome';

function tabButton(section, active) {
  return `<button type="button" class="admin-sectab${active ? ' sel' : ''}" role="tab" aria-selected="${active}" data-admin-section="${escapeHtml(section.id)}" data-click="app.navigate" data-page="${escapeHtml(section.route)}"><i data-lucide="${escapeHtml(section.icon)}" class="icon-sm" aria-hidden="true"></i>${escapeHtml(section.label)}</button>`;
}

function subtabButton(sub, active) {
  return `<button type="button" class="admin-subtab${active ? ' sel' : ''}" role="tab" aria-selected="${active}" data-admin-subtab="${escapeHtml(sub.id)}" data-click="app.navigate" data-page="${escapeHtml(sub.route)}">${escapeHtml(sub.label)}</button>`;
}

function buildChrome(location) {
  const chrome = document.createElement('div');
  chrome.id = CHROME_ID;
  chrome.className = 'admin-chrome google-anno-skip';
  const tabs = ADMIN_SECTIONS.map((s) => tabButton(s, s.id === location.section)).join('');
  const subDefs = ADMIN_SUBTABS[location.section] || [];
  const subtabs = subDefs.length
    ? `<div class="admin-subtabs" role="tablist" aria-label="Admin ${escapeHtml(location.section)} views">${subDefs.map((s) => subtabButton(s, s.id === location.subtab)).join('')}</div>`
    : '';
  chrome.innerHTML = `
    <div class="admin-chrome-bar">
      <span class="admin-chrome-title">Admin</span>
      <span class="admin-owner-chip"><i data-lucide="shield" class="icon-sm" aria-hidden="true"></i> Owner only</span>
      <span class="admin-chrome-sub">Bot, servers, data and cluster controls for MoonStomper.</span>
      <button type="button" class="btn btn-ghost btn-sm admin-back" data-click="app.navigate" data-page="user-profile">Back to app</button>
    </div>
    <div class="admin-sectabs" role="tablist" aria-label="Admin section">
      ${tabs}
    </div>
    ${subtabs}`;
  return chrome;
}

function updateChrome(chrome, location) {
  chrome.querySelectorAll('[data-admin-section]').forEach((tab) => {
    const on = tab.getAttribute('data-admin-section') === location.section;
    tab.classList.toggle('sel', on);
    tab.setAttribute('aria-selected', String(on));
    if (on) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  chrome.querySelectorAll('[data-admin-subtab]').forEach((tab) => {
    const on = tab.getAttribute('data-admin-subtab') === location.subtab;
    tab.classList.toggle('sel', on);
    tab.setAttribute('aria-selected', String(on));
    if (on) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
}

// Mounts (or removes) the Admin chrome for a base route. Like the Manage
// chrome, it sits beside #page-content inside .main-content so it survives
// the section pages re-rendering their own contents.
export function syncAdminChrome(baseRoute) {
  if (typeof document === 'undefined') return false;
  const base = baseOf(baseRoute);
  const existing = document.getElementById(CHROME_ID);
  const location = adminLocationForRoute(base);
  if (!location || !SECTION_IDS.has(location.section)) {
    if (existing) existing.remove();
    return false;
  }
  const pageContent = document.getElementById('page-content');
  if (!pageContent?.parentElement) return false;

  let chrome = existing;
  const alreadyBuiltFor = chrome?.dataset.adminSection;
  if (!chrome || alreadyBuiltFor !== location.section) {
    const fresh = buildChrome(location);
    if (chrome) chrome.replaceWith(fresh);
    else pageContent.parentElement.insertBefore(fresh, pageContent);
    chrome = fresh;
    chrome.dataset.adminSection = location.section;
    try {
      if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
    } catch {}
  }
  updateChrome(chrome, location);
  return true;
}
