import { escapeHtml } from '../js/render-safe.js';

// M8 Admin shell (web): owner-only area off the member navigation. Every
// existing owner-* page keeps rendering unchanged; this module only adds the
// Admin header and a single flattened row of tabs so every Admin destination
// is one click away (no nested section -> sub-tab hunting).
//
// The chrome is cosmetic: the owner gate and every API permission stay
// server-side and unchanged.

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

// Flattened one-row tab model: every Admin destination is a direct tab with
// its canonical admin-* route. Data subsections are no longer nested.
export const ADMIN_TABS = [
  { id: 'overview', label: 'Overview', icon: 'shield', route: 'admin-status', section: 'status', subtab: 'overview' },
  { id: 'analytics', label: 'Analytics', icon: 'bar-chart-2', route: 'admin-analytics', section: 'status', subtab: 'analytics' },
  { id: 'system', label: 'System', icon: 'cpu', route: 'admin-system', section: 'status', subtab: 'system' },
  { id: 'controls', label: 'Controls', icon: 'sliders', route: 'admin-controls', section: 'status', subtab: 'controls' },
  { id: 'servers', label: 'Servers', icon: 'users', route: 'admin-servers', section: 'servers', subtab: null },
  { id: 'console', label: 'Console', icon: 'terminal', route: 'admin-console', section: 'console', subtab: null },
  { id: 'database', label: 'Database', icon: 'database', route: 'admin-database', section: 'data', subtab: 'database' },
  { id: 'storage', label: 'Storage', icon: 'hard-drive', route: 'admin-storage', section: 'data', subtab: 'storage' },
  { id: 'keys', label: 'Contributed keys', icon: 'key-round', route: 'admin-keys', section: 'data', subtab: 'keys' },
  { id: 'cluster', label: 'Cluster', icon: 'server', route: 'admin-cluster', section: 'cluster', subtab: null },
];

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

function tabForLocation(location) {
  if (!location) return null;
  return ADMIN_TABS.find((t) => t.section === location.section && (t.subtab || null) === (location.subtab || null))
    || ADMIN_TABS.find((t) => t.section === location.section)
    || null;
}

// Topbar label for an Admin/owner route ("Admin · <page>"), or null for
// member pages. Keeps app.js free of a second route table.
export function adminPageLabel(route) {
  const location = adminLocationForRoute(route);
  if (!location) return null;
  const tab = tabForLocation(location);
  if (!tab) return 'Admin';
  return `Admin · ${tab.label}`;
}

const CHROME_ID = 'admin-chrome';

function tabButton(tab, active) {
  const subAttr = tab.subtab ? ` data-admin-subtab="${escapeHtml(tab.subtab)}"` : '';
  return `<button type="button" class="admin-sectab${active ? ' sel' : ''}" role="tab" aria-selected="${active}" data-admin-section="${escapeHtml(tab.section)}"${subAttr} data-admin-tab="${escapeHtml(tab.id)}" data-click="app.navigate" data-page="${escapeHtml(tab.route)}"><i data-lucide="${escapeHtml(tab.icon || 'circle')}" class="icon-sm" aria-hidden="true"></i>${escapeHtml(tab.label)}</button>`;
}

function isTabActive(tab, location) {
  return tab.section === location.section && (tab.subtab || null) === (location.subtab || null);
}

function buildChrome(location) {
  const chrome = document.createElement('div');
  chrome.id = CHROME_ID;
  chrome.className = 'admin-chrome google-anno-skip';
  const tabs = ADMIN_TABS.map((t) => tabButton(t, isTabActive(t, location))).join('');
  chrome.innerHTML = `
    <div class="admin-chrome-bar">
      <button type="button" class="btn btn-ghost btn-sm admin-back" style="margin-left:0" data-click="app.navigate" data-page="user-profile">Back to app</button>
      <span class="admin-chrome-title">Admin</span>
      <span class="admin-owner-chip"><i data-lucide="shield" class="icon-sm" aria-hidden="true"></i> Owner only</span>
      <span class="admin-chrome-sub">Bot, servers, data and cluster controls for MoonStomper.</span>
    </div>
    <div class="admin-sectabs" role="tablist" aria-label="Admin section">
      ${tabs}
    </div>`;
  return chrome;
}

function updateChrome(chrome, location) {
  chrome.querySelectorAll('[data-admin-tab]').forEach((tab) => {
    const on = tab.getAttribute('data-admin-section') === location.section
      && (tab.getAttribute('data-admin-subtab') || null) === (location.subtab || null);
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
