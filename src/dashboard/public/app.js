'use strict';

import { initContext } from './wiki/context.js';
import { State, $, el, fmtUptime, fmtBytes, showConfirmDialog, showPromptDialog, toast, api, setLoading, armStuckSkeletonWatch, disarmStuckSkeletonWatch, registerShortcut, showCommandPalette, showShortcutsHelp, animateStats, setTextAnimated, ErrorState, escHtml, getNavModel, getDestinationForRoute, getRouteMeta, getRouteAccess, getSectionTabs, breadcrumbHtml } from './core.js';
import { confirmAction } from './js/ui-kit.js';
import { delegate } from './js/delegated.js';
import { isNavigationStale } from './js/nav-state.js';
import { forgetPreviousAccount } from './js/account-change.js';
import { loadWikiVendor } from './js/wiki-vendor.js';
import { syncRouteAdsState } from './js/ads-guard.js';
import { resolveRouteAlias, destinationForRoute as redirectDestinationForRoute, entryForRoute } from './js/route-redirects.js';
import { syncManageChrome, MANAGE_SECTIONS } from './modules/manageShell.js';
import { syncAdminChrome, ADMIN_LEGACY_ROUTES, ADMIN_ROUTES, adminPageLabel } from './modules/adminShell.js';
import { initLiveNotifications, stopLiveNotifications } from './js/liveNotifications.js';

if (typeof window !== 'undefined') window.escapeHtml = escHtml;



delegate('click', {
  'app.navigate': (element, event) => {
    // Links keep their address so they open in a new tab with Ctrl or the middle button.
    if (element.tagName === 'A') {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0) return;
      event.preventDefault();
    }
    navigate(element.dataset.page);
  },
});


function getPageIdFromUrl() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path !== '/') {
    return path.slice(1) + window.location.search;
  }
  if (window.location.hash) {
    return window.location.hash.substring(1);
  }
  return null;
}

// Home and Wiki (plus their public child pages) are reachable as a guest.
const PUBLIC_GUEST_ROUTES = new Set(['codes', 'home', 'wiki', 'downloads']);
let _inviteCount = 0;

function applyInviteBadges() {
  document.querySelectorAll('[data-invite-badge]').forEach((node) => {
    let badge = node.querySelector('.nav-count-badge');
    if (!_inviteCount) { if (badge) badge.remove(); return; }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'mn-unread-badge nav-count-badge';
      node.appendChild(badge);
    }
    badge.textContent = _inviteCount > 99 ? '99+' : String(_inviteCount);
    badge.setAttribute('aria-label', `${_inviteCount} waiting invitations`);
  });
}

async function refreshInviteBadge() {
  if (!State.user) { _inviteCount = 0; applyInviteBadges(); return; }
  try {
    const data = await api('/api/invitations', { silent: true, cache: false });
    if (!data) return;
    const count = Number(data.counts?.total ?? data.count ?? (Array.isArray(data.invitations) ? data.invitations.length : 0)) || 0;
    _inviteCount = count;
    applyInviteBadges();
  } catch {}
}

function normalizeReturnPath(raw) {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  return trimmed;
}

function syncLoginReturnTarget(nextPath) {
  const clean = normalizeReturnPath(nextPath);
  try {
    if (clean && clean !== '/') sessionStorage.setItem('moonstomper_login_next', clean);
    else sessionStorage.removeItem('moonstomper_login_next');
  } catch {}
  const loginBtn = document.getElementById('login-btn');
  if (loginBtn) {
    loginBtn.href = clean && clean !== '/'
      ? `/auth/login?next=${encodeURIComponent(clean)}`
      : '/auth/login';
  }
}

export function openLoginScreen({ returnPath, reason, canReturnToCodes } = {}) {
  const fallback = State.currentPage ? `/${State.currentPage}` : '/codes';
  const cleanReturn = normalizeReturnPath(returnPath || fallback);
  syncLoginReturnTarget(cleanReturn);

  const returnWrap = document.getElementById('login-return-wrap');
  if (returnWrap) {
    returnWrap.classList.toggle('hidden', !canReturnToCodes && State.currentPage !== 'codes');
  }

  const alertBanner = document.getElementById('login-alert-banner');
  const alertTitle = document.getElementById('login-alert-title');
  const alertMsg = document.getElementById('login-alert-msg');
  const alertIcon = document.getElementById('login-alert-icon');
  if (reason && alertBanner && alertTitle && alertMsg) {
    alertBanner.className = 'login-alert alert-info';
    alertTitle.textContent = 'Sign in to continue';
    alertMsg.textContent = reason;
    if (alertIcon) alertIcon.setAttribute('data-lucide', 'lock');
    alertBanner.classList.remove('hidden');
    if (window.lucide) lucide.createIcons();
  }

  $('app')?.classList.add('hidden');
  $('login-screen')?.classList.remove('hidden');
}

function closeLoginScreenToCodes() {
  $('login-screen')?.classList.add('hidden');
  $('app')?.classList.remove('hidden');
  enterGuestShell('codes', true);
}

if (typeof window !== 'undefined') window.openLoginScreen = openLoginScreen;

function setupSidebarCollapse() {
  window._setSidebarCollapsed = function(collapsed) {
    const s = document.getElementById('sidebar');
    const m = document.getElementById('main-content');
    if (!s || !m) return;
    if (collapsed) {
      s.classList.add('collapsed');
      m.classList.add('sidebar-collapsed');
    } else {
      s.classList.remove('collapsed');
      m.classList.remove('sidebar-collapsed');
    }
  };

  const savedSidebarState = localStorage.getItem('moonstomper_sidebar_collapsed');
  window._setSidebarCollapsed(savedSidebarState === 'true');

  window.toggleSidebar = function() {
    const s = document.getElementById('sidebar');
    if (!s) return;
    const next = !s.classList.contains('collapsed');
    window._setSidebarCollapsed(next);
    const tbtn = document.getElementById('sidebar-toggle');
    const ticon = tbtn && (tbtn.querySelector('svg') || tbtn.querySelector('i'));
    if (ticon) {
      ticon.classList.remove('spin-collapse', 'spin-expand');
      void ticon.getBoundingClientRect();
      ticon.classList.add(next ? 'spin-collapse' : 'spin-expand');
    }
    localStorage.setItem('moonstomper_sidebar_collapsed', next);
  };
}

function confirmSignOut(event) {
  if (!event) return;
  event.preventDefault();
  confirmAction({
    title: 'Log out?',
    body: 'You will be logged out on this device.',
    confirmLabel: 'Log out',
    danger: true,
  }).then((ok) => {
    if (ok) window.location.href = '/auth/logout';
  });
}

function bindShellAuthControls() {
  // Top-bar search entry (an icon on phones).
  const searchBtn = document.getElementById('global-search-btn');
  if (searchBtn && !searchBtn.dataset.bound) {
    searchBtn.dataset.bound = '1';
    searchBtn.addEventListener('click', () => showCommandPalette());
  }
  const signinBtn = document.getElementById('sidebar-signin-btn');
  if (signinBtn && !signinBtn.dataset.bound) {
    signinBtn.dataset.bound = '1';
    signinBtn.addEventListener('click', () => {
      openLoginScreen({ returnPath: '/codes', canReturnToCodes: true });
    });
  }
  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn && !logoutBtn.dataset.bound) {
    logoutBtn.dataset.bound = '1';
    logoutBtn.addEventListener('click', confirmSignOut);
  }
  const browseCodesBtn = document.getElementById('browse-codes-btn');
  if (browseCodesBtn && !browseCodesBtn.dataset.bound) {
    browseCodesBtn.dataset.bound = '1';
    browseCodesBtn.addEventListener('click', closeLoginScreenToCodes);
  }
  const returnCodesBtn = document.getElementById('login-return-btn');
  if (returnCodesBtn && !returnCodesBtn.dataset.bound) {
    returnCodesBtn.dataset.bound = '1';
    returnCodesBtn.addEventListener('click', closeLoginScreenToCodes);
  }
  setupOwnerMenu();
}

function setupOwnerMenu() {
  const wrap = document.getElementById('owner-menu-wrap');
  const btn = document.getElementById('owner-menu-btn');
  const drop = document.getElementById('owner-menu-drop');
  if (!wrap || !btn || !drop || btn.dataset.bound) return;
  btn.dataset.bound = '1';
  const close = () => {
    drop.classList.add('hidden');
    drop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  };
  btn.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = drop.hidden;
    drop.hidden = !open;
    drop.classList.toggle('hidden', !open);
    btn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (event) => {
    if (!wrap.contains(event.target)) close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !drop.hidden) {
      close();
      try { btn.focus(); } catch {}
    }
  });
}

// Account entry points: sidebar card (desktop), avatar and inbox bell (top bar).
function syncAccountUi() {
  const signedIn = Boolean(State.user);
  document.body.classList.toggle('is-guest', !signedIn);
  const card = $('sidebar-user');
  if (card) card.disabled = !signedIn;
  const btn = $('topbar-account');
  if (btn) {
    btn.hidden = !signedIn;
    const img = btn.querySelector('img');
    const icon = btn.querySelector('.topbar-account-icon');
    const src = signedIn ? State.user.avatar : '';
    if (img) { if (src) img.src = src; else img.removeAttribute('src'); img.hidden = !src; }
    if (icon) icon.hidden = Boolean(src);
  }
  const bell = $('topbar-inbox');
  if (bell) bell.hidden = !signedIn;
}

async function enterGuestShell(initialPage = 'codes', pushState = false) {
  stopLiveNotifications();
  State.user = null;
  _inviteCount = 0;
  $('login-screen')?.classList.add('hidden');
  $('app')?.classList.remove('hidden');

  setupSidebarCollapse();
  buildNav();

  const avatarEl = $('nav-avatar');
  if (avatarEl) {
    avatarEl.removeAttribute('src');
    avatarEl.classList.add('hidden');
  }
  if ($('nav-username')) $('nav-username').textContent = 'Guest';
  const badgeEl = $('nav-role-badge');
  if (badgeEl) {
    badgeEl.textContent = 'Not signed in';
    badgeEl.className = 'user-badge guest';
  }
  document.getElementById('logout-btn')?.classList.add('hidden');
  document.getElementById('sidebar-signin-btn')?.classList.remove('hidden');
  syncAccountUi();
  document.getElementById('hard-reload-btn')?.classList.add('hidden');
  document.getElementById('owner-menu-wrap')?.classList.add('hidden');
  const connStatus = $('connection-status');
  if (connStatus) connStatus.style.display = 'none';

  await navigate(initialPage, pushState);
}

async function init() {
  bindShellAuthControls();
  $('app').classList.remove('hidden');

  const data = await api('/auth/user');
  // Without an answer nothing is known about the account, so nothing is removed.
  if (data) await forgetPreviousAccount(data.loggedIn ? data.user?.userId : '');
  const rawUrlPageId = getPageIdFromUrl();
  const urlPageId = rawUrlPageId ? resolveRouteAlias(rawUrlPageId) : rawUrlPageId;
  const urlBase = urlPageId ? urlPageId.split('?')[0].toLowerCase() : '';
  if (!data || !data.loggedIn) {
    if (PUBLIC_GUEST_ROUTES.has(urlBase) || (urlBase && getRouteAccess(null, urlBase) === 'unknown')) {
      await enterGuestShell(urlPageId, false);
      return;
    }
    if (urlBase) {
      openLoginScreen({ returnPath: '/' + urlPageId, reason: `Sign in to open ${getRouteMeta('user', urlPageId).pageLabel}.`, canReturnToCodes: true });
      return;
    }
    $('app').classList.add('hidden');
    $('login-screen').classList.remove('hidden');
    return;
  }

  $('login-screen')?.classList.add('hidden');
  document.getElementById('logout-btn')?.classList.remove('hidden');
  document.getElementById('sidebar-signin-btn')?.classList.add('hidden');

  State.user = data.user;


  buildNav();
  preloadCommonPages();
  initLiveNotifications(State.user, { navigate });
  refreshInviteBadge();


  const avatarEl = $('nav-avatar');
  if (avatarEl) {
    if (State.user.avatar) {
      avatarEl.src = State.user.avatar;
      avatarEl.classList.remove('hidden');
    } else {
      avatarEl.removeAttribute('src');
      avatarEl.classList.add('hidden');
    }
  }
  $('nav-username').textContent = State.user.username;
  syncAccountUi();
  const badgeEl = $('nav-role-badge');
  const roleName = State.user.isTestUser ? 'Demo' : ({ owner: 'Owner', server_admin: 'Server Admin', user: 'Member' }[State.user.role] || State.user.role);
  badgeEl.textContent = roleName;
  badgeEl.className = State.user.isTestUser ? 'user-badge test' : `user-badge ${State.user.role}`;


  if (State.user.isTestUser) {
    showTestBanner(State.user.testExpiresAt);
  }


  setupSidebarCollapse();


  const ownerMenuWrap = document.getElementById('owner-menu-wrap');
  if (ownerMenuWrap) ownerMenuWrap.classList.toggle('hidden', State.user.role !== 'owner');
  if (State.user.role !== 'owner') {
    document.getElementById('hard-reload-btn')?.classList.add('hidden');
  }


  if (State.user.role === 'owner') {
    connectWS();
  } else {
    const connStatus = $('connection-status');
    if (connStatus) connStatus.style.display = 'none';
  }




  try {
    const guildParam = new URLSearchParams(window.location.search).get('guild');
    if (guildParam && /^\d{8,25}$/.test(guildParam)) {
      const myGuilds = await api('/api/my-guilds');
      if (Array.isArray(myGuilds) && myGuilds.some(g => g.id === guildParam)) {
        State.currentGuildId = guildParam;
        localStorage.setItem('moonstomper_guild', guildParam);
      }
    }
  } catch {  }


  const savedGuild = localStorage.getItem('moonstomper_guild');
  if (savedGuild && !State.currentGuildId) State.currentGuildId = savedGuild;


  const defaultPage = 'home';
  let savedPage = resolveRouteAlias(localStorage.getItem('moonstomper_page') || defaultPage);






  const items = getAllowedNavItems();
  const modelRoutes = getNavModel(State.user?.role || null).map(d => String(d.route).split('?')[0].toLowerCase());
  const childRoutes = items.map(i => (i.route ? String(i.route).split('?')[0].toLowerCase() : i.id)).filter(Boolean);
  const allowedPages = [
    ...items.map(i => i.id).filter(Boolean),
    ...modelRoutes,
    ...childRoutes,
    'user-chat',
    'user-profile', 'user-notifications', 'downloads', 'invitations', 'settings', 'me-guild', 'notification-settings',
    'me-advanced', 'guild-public',
  ];
  if (['server_admin', 'owner'].includes(State.user?.role)) {
    allowedPages.push(...MANAGE_SECTIONS.map(s => s.route), 'wiki-admin');
  }
  if (State.user?.role === 'owner') allowedPages.push(...ADMIN_ROUTES, ...ADMIN_LEGACY_ROUTES);

  let pendingNext = null;
  try {
    pendingNext = sessionStorage.getItem('moonstomper_login_next');
    sessionStorage.removeItem('moonstomper_login_next');
  } catch {}

  if (urlPageId) {
    const urlBaseRoute = urlPageId.split('?')[0].toLowerCase();
    if (allowedPages.includes(urlBaseRoute)) {
      savedPage = urlPageId;
    } else {
      // Unknown address or missing permission: navigate() explains it.
      navigate(urlPageId, false);
      return;
    }
  } else if (pendingNext && pendingNext.startsWith('/') && !pendingNext.startsWith('//')) {
    const nextPageId = resolveRouteAlias(pendingNext.slice(1));
    const nextBase = nextPageId.split('?')[0].toLowerCase();
    if (allowedPages.includes(nextBase)) {
      savedPage = nextPageId;
    }
  }

  const savedBaseRoute = savedPage.split('?')[0].toLowerCase();
  if (!allowedPages.includes(savedBaseRoute)) {

    savedPage = allowedPages.includes('home')
      ? 'home'
      : (allowedPages.find(id => !id.startsWith('section-')) || defaultPage);
  }

  if (pendingNext && savedPage !== urlPageId && urlPageId) {
    const nextPageId = resolveRouteAlias(pendingNext.slice(1));
    const nextBase = nextPageId.split('?')[0].toLowerCase();
    if (allowedPages.includes(nextBase)) {
      savedPage = nextPageId;
      navigate(savedPage, true);
      return;
    }
  }

  navigate(savedPage, false);
}

function getAllowedNavItems() {
  const model = getNavModel(State.user?.role || null);
  const items = [];
  for (const dest of model) {
    items.push({ ...dest, id: dest.id, destination: dest.destination || dest.id, entry: dest.entry, route: dest.route });
    for (const child of dest.children || []) {
      items.push({ ...child, destination: dest.destination || dest.id, parent: dest.id });
    }
  }
  return items;
}







// Shell destinations and role entries are both views of the one NAV_MODEL
// in core.js. Home and Wiki are public; Manage (server_admin/owner) and
// Admin (owner) follow the five primary destinations.
function getShellDestinations() {
  return getNavModel(State.user?.role || null)
    .filter((dest) => !dest.entry)
    .map((dest) => ({ ...dest, destination: dest.id }));
}

function getShellEntries() {
  return getNavModel(State.user?.role || null)
    .filter((dest) => dest.entry)
    .map((dest) => ({ ...dest, entry: dest.entry, destination: dest.id }));
}


function renderSectionTabs(pageId) {
  const host = $('section-tabs');
  if (!host) return;
  const tabs = getSectionTabs(State.user?.role || null, pageId);
  if (!tabs) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  host.hidden = false;
  host.innerHTML = tabs.items.map((child) => {
    const active = child.id === tabs.activeChildId;
    return `<button type="button" class="section-tab" data-click="app.navigate" data-page="${escHtml(child.route)}"${active ? ' aria-current="page"' : ''}>${escHtml(child.label)}</button>`;
  }).join('');
  scrollTabIntoView(host.querySelector('[aria-current="page"]'));
}

// Moves only the tab strip, never the page.
function scrollTabIntoView(tab) {
  const strip = tab?.parentElement;
  if (!strip) return;
  strip.scrollLeft = tab.offsetLeft - strip.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
}

function buildNav() {
  const nav = $('sidebar-nav');
  const mobileBar = $('mobile-top-nav');
  const model = getNavModel(State.user?.role || null);
  const destinations = model.filter((dest) => !dest.entry);
  const entries = model.filter((dest) => dest.entry);

  if (nav) nav.innerHTML = '';
  if (mobileBar) mobileBar.innerHTML = '';

  const wireNavClick = (item) => () => {
    const route = item.route || item.id;
    const base = String(route || '').split('?')[0].toLowerCase();
    if (!State.user && base && !PUBLIC_GUEST_ROUTES.has(base)) {
      openLoginScreen({ returnPath: '/' + route, reason: `Sign in to open ${item.label}.`, canReturnToCodes: true });
      return;
    }
    navigate(route);
  };

  // Bottom-bar / rail variant: icon above a short label.
  const barButton = (item) => {
    const node = el('button', item.entry ? 'nav-item nav-destination nav-entry' : 'nav-item nav-destination');
    node.type = 'button';
    node.dataset.page = item.id;
    node.dataset.route = item.route || item.id;
    item.destination = item.destination || item.id;
    if (item.destination) node.dataset.destination = item.destination;
    if (item.entry) node.dataset.entry = item.entry;
    node.title = item.label;
    node.setAttribute('aria-label', item.label);
    if (item.phone === 'never' || (item.phone === 'guest' && State.user)) node.classList.add('nav-not-phone');
    node.innerHTML = `<i data-lucide="${item.icon}"></i><span>${escHtml(item.short || item.label)}</span>`;
    node.addEventListener('click', wireNavClick(item));
    return node;
  };

  // Sidebar variant: top-level sections only. Child pages live in the
  // section tab strip and in search.
  const sidebarDestination = (item) => {
    const node = el('button', item.entry ? 'nav-item nav-destination nav-entry' : 'nav-item nav-destination');
    node.type = 'button';
    node.dataset.page = item.id;
    node.dataset.route = item.route || item.id;
    const itemDest = item.destination || item.id;
    if (itemDest) node.dataset.destination = itemDest;
    if (item.entry) node.dataset.entry = item.entry;
    node.title = item.label;
    node.innerHTML = `<i data-lucide="${item.icon}" class="nav-icon"></i><span class="nav-label">${escHtml(item.label)}</span>`;
    node.addEventListener('click', wireNavClick(item));
    return node;
  };

  if (nav) {
    const destGroup = el('div', 'nav-destinations');
    const heading = el('span', 'sr-only');
    heading.textContent = 'Destinations';
    destGroup.appendChild(heading);
    // Me opens from the account card (sidebar) or picture (top bar).
    for (const item of destinations.filter((d) => d.id !== 'me')) destGroup.appendChild(sidebarDestination(item));
    nav.appendChild(destGroup);
    if (entries.length) {
      const entriesGroup = el('div', 'nav-entries');
      const entriesHeading = el('span', 'sr-only');
      entriesHeading.textContent = 'Administration';
      entriesGroup.appendChild(entriesHeading);
      let sectionGroup = entriesGroup;
      for (const item of entries) sectionGroup.appendChild(sidebarDestination(item));
      nav.appendChild(entriesGroup);
    }
  }

  if (mobileBar) {
    for (const item of destinations.filter((d) => d.id !== 'me')) mobileBar.appendChild(barButton(item));
    for (const item of entries) mobileBar.appendChild(barButton(item));

    if (!State.user) {
      const signIn = el('button', 'nav-item nav-signin');
      signIn.type = 'button';
      signIn.innerHTML = '<i data-lucide="log-in"></i><span>Sign in</span>';
      signIn.addEventListener('click', () => openLoginScreen({ returnPath: '/home', canReturnToCodes: true }));
      mobileBar.appendChild(signIn);
    }
  }

  if (window.lucide) {
    lucide.createIcons();
  }
}

window.addEventListener('popstate', (e) => {
  const urlPageId = getPageIdFromUrl();
  const targetPageId = resolveRouteAlias((e.state && e.state.pageId) ? e.state.pageId : (urlPageId || ''));
  const targetBase = targetPageId.split('?')[0].toLowerCase();

  if (!State.user && !PUBLIC_GUEST_ROUTES.has(targetBase)) {
    $('app')?.classList.add('hidden');
    $('login-screen')?.classList.remove('hidden');
    return;
  }

  if (targetBase === 'wiki' && State.currentPage === 'wiki') {
    return;
  }

  navigate(targetPageId, false);
});




window.navigate = navigate;








function routeProblemHtml(access) {
  const denied = access === 'denied';
  return `
    <div class="empty-state">
      <div class="empty-title">${denied ? 'You need admin access for this page' : 'Page not found'}</div>
      <p class="empty-sub">${denied
        ? 'Only guild admins or the bot owner can open it. Ask your guild leader if you need access.'
        : 'The link may be old or have a typo. Use the menu or search to find what you need.'}</p>
      <a class="btn btn-primary mt-3" href="/home" data-click="app.navigate" data-page="home">Go to Home</a>
    </div>`;
}

let _navSeq = 0;
let _navAbort = null;

let _renderChain = Promise.resolve();

export function getNavigationSignal() {
  return _navAbort ? _navAbort.signal : null;
}

export async function navigate(pageId, pushState = true) {
  pageId = resolveRouteAlias(pageId);
  // Manage opens on the chosen server; without one it shows the server list.
  if (pageId === 'manage' && State.currentGuildId) pageId = 'manage-overview';
  if (pageId === 'messages' || pageId.startsWith('messages?')) {
    window.location.assign('/messages');
    return;
  }
  const baseRoute = pageId.split('?')[0].toLowerCase();
  // TOUR-1: old deep links (/tournaments?eventId=x) open the bracket page
  // directly. The directory itself lives in Events > Tournaments.
  if (baseRoute === 'tournaments' && pageId.includes('?')) {
    const deepId = new URLSearchParams(pageId.slice(pageId.indexOf('?') + 1)).get('eventId');
    if (deepId) {
      window.location.assign(`/tournament/${encodeURIComponent(deepId)}`);
      return;
    }
  }
  const access = getRouteAccess(State.user?.role || null, baseRoute);
  if (!State.user && access !== 'unknown' && !PUBLIC_GUEST_ROUTES.has(baseRoute)) {
    openLoginScreen({ returnPath: '/' + pageId, reason: `Sign in to open ${getRouteMeta('user', pageId).pageLabel}.`, canReturnToCodes: true });
    return;
  }
  const navId = ++_navSeq;
  if (_navAbort) _navAbort.abort();
  _navAbort = new AbortController();
  const navSignal = _navAbort.signal;


  const activeMeta = getRouteMeta(State.user?.role || null, pageId);
  const destId = activeMeta.destinationId || getDestinationForRoute(baseRoute) || redirectDestinationForRoute(baseRoute);
  const childId = activeMeta.childId;
  document.querySelectorAll('.nav-item').forEach(b => {
    const active = Boolean(b.dataset.childId) && b.dataset.childId === childId;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });

  // Exactly one destination is highlighted from the canonical route map;
  // the matching child page is highlighted under it.
  document.querySelectorAll('[data-destination]').forEach(b => {
    const on = b.dataset.destination === destId;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const entryId = entryForRoute(baseRoute);
  document.querySelectorAll('[data-entry]').forEach(b => {
    const on = b.dataset.entry === entryId;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  renderSectionTabs(pageId);

  const activeMobile = document.querySelector('#mobile-top-nav .nav-item.active');
  if (activeMobile) activeMobile.scrollIntoView({ behavior: _prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest', inline: 'center' });
  State.currentPage = baseRoute;



  document.body.dataset.page = baseRoute;
  if (access === 'ok') localStorage.setItem('moonstomper_page', pageId);



  const label = access === 'unknown' ? 'Page not found' : access === 'denied' ? 'No access' : activeMeta.pageLabel;

  document.title = `${label} · MoonStomper`;

  if (pushState) {
    history.pushState({ pageId }, document.title, '/' + pageId);
  }



  const titleEl = $('topbar-title');
  const newHTML = activeMeta.crumbs && access === 'ok' ? breadcrumbHtml(activeMeta.crumbs) : escHtml(label);
  if (titleEl && titleEl.innerHTML !== newHTML) {
    titleEl.innerHTML = newHTML;
    titleEl.classList.remove('title-swap');
    void titleEl.offsetWidth;
    titleEl.classList.add('title-swap');
  }
  const backEl = $('topbar-back');
  if (backEl) {
    const backHtml = activeMeta.back
      ? `<button type="button" class="topbar-back-link" data-click="app.navigate" data-page="${escHtml(activeMeta.back.route)}" aria-label="Back to ${escHtml(activeMeta.back.label)}">&larr; Back to ${escHtml(activeMeta.back.label)}</button>`
      : '';
    if (backEl.innerHTML !== backHtml) backEl.innerHTML = backHtml;
  }


  if (State.user?.isTestUser) {
    const allowed = getAllowedNavItems().map(i => i.id);

    if (!allowed.includes(baseRoute) && !baseRoute.startsWith('wiki')) {
      const defaultPage = 'user-profile';
      return navigate(defaultPage, false);
    }
  }





  const routes = {

    'home':           () => import('./modules/home.js').then(m => m.renderHome()),
    'user-events':    () => import('./modules/userEvents.js').then(m => m.renderUserEvents()),
    'codes':          () => import('./modules/codes.js').then(m => m.renderCodes()),
    'tournaments':    () => import('./modules/userEvents.js').then(m => m.renderUserEvents({ segment: 'tournaments' })),
    'user-profile':   () => import('./modules/userProfile.js').then(m => m.renderUserProfile()),
    'user-notifications': () => import('./modules/userNotifications.js').then(m => m.renderUserNotifications()),
    'user-chat':      () => import('./modules/userChat.js').then(m => m.renderUserChat()),
    'chat':           () => import('./modules/chat.js').then(m => m.renderChat()),
    'me':             () => import('./modules/me.js').then(m => m.renderMe()),
    'me-guild':       () => import('./modules/meGuild.js').then(m => m.renderMeGuild()),
    'me-advanced':    () => import('./modules/meAdvanced.js').then(m => m.renderMeAdvanced()),
    'invitations':    () => import('./modules/invitations.js').then(m => m.renderInvitations()),
    'settings':       () => import('./modules/settings.js').then(m => m.renderSettings()),
    'notification-settings': () => import('./modules/userNotifications.js').then(m => m.renderNotificationSettings()),
    'downloads':      () => import('./modules/downloads.js').then(m => m.renderDownloads()),
    'user-memory':    () => import('./modules/userMemory.js').then(m => m.renderUserMemory()),
    'user-activity':  () => import('./modules/userActivity.js').then(m => m.renderUserActivity()),
    'user-keys':      () => import('./modules/userKeys.js').then(m => m.renderUserKeys()),
    'player-search':  () => import('./modules/playerSearch.js').then(m => m.renderPlayerSearch()),
    'wwm':            () => import('./modules/wwm.js').then(m => m.renderWwm()),

    'guild-select':   () => import('./modules/guildManagement.js').then(m => m.renderGuildSelect()),
    'guild-overview': () => import('./modules/guildManagement.js').then(m => m.renderGuildOverview()),
    'guild-members':  () => import('./modules/guildManagement.js').then(m => m.renderGuildMembers()),
    'guild-logs':     () => import('./modules/guildManagement.js').then(m => m.renderGuildInsights()),
    'guild-modules':  () => import('./modules/guildManagement.js').then(m => m.renderGuildModules()),
    'guild-analytics':() => import('./modules/guildManagement.js').then(m => m.renderGuildInsights()),
    'guild-events':   () => import('./modules/guildEvents.js').then(m => m.renderGuildEvents()),
    'guild-rewards':  () => import('./modules/guildRewards.js?v=20261214-48').then(m => m.renderGuildRewards()),
    'guild-public':   () => import('./modules/guildPublic.js').then(m => m.renderGuildPublic()),
    'guild-advanced-roster': () => import('./modules/guildAdvancedRoster.js').then(m => m.renderGuildAdvancedRoster()),

    // M3 Manage shell: section URLs alias the existing guild pages above.
    'manage':           () => import('./modules/guildManagement.js').then(m => m.renderGuildSelect()),
    'manage-overview':  () => import('./modules/guildManagement.js').then(m => m.renderGuildOverview()),
    'manage-members':   () => import('./modules/guildManagement.js').then(m => m.renderGuildMembers()),
    'manage-events':    () => import('./modules/guildEvents.js').then(m => m.renderGuildEvents()),
    'manage-rewards':   () => import('./modules/guildRewards.js?v=20261214-48').then(m => m.renderGuildRewards()),
    'manage-codes':     () => import('./modules/guildCodesAdmin.js').then(m => m.renderGuildCodesAdmin()),
    'manage-notifications': () => import('./modules/guildManagement.js').then(m => m.renderGuildNotifications()),
    'manage-modules':   () => import('./modules/guildManagement.js').then(m => m.renderGuildModules()),
    'manage-settings':  () => import('./modules/guildManagement.js').then(m => m.renderGuildSettings()),
    'manage-insights':  () => import('./modules/guildManagement.js').then(m => m.renderGuildInsights()),

    'owner-overview': () => import('./modules/ownerManagement.js').then(m => m.renderOwnerOverview()),
    'owner-analytics':() => import('./modules/ownerManagement.js').then(m => m.renderOwnerAnalytics()),
    'owner-servers':  () => import('./modules/ownerManagement.js').then(m => m.renderOwnerServers()),
    'owner-console':  () => import('./modules/ownerManagement.js').then(m => m.renderOwnerConsole()),
    'owner-storage':  () => import('./modules/ownerStorage.js').then(m => m.renderOwnerStorage()),
    'owner-database': () => import('./modules/ownerManagement.js').then(m => m.renderOwnerDatabase()),
    'owner-system':   () => import('./modules/ownerManagement.js').then(m => m.renderOwnerSystem()),
    'owner-controls': () => import('./modules/ownerManagement.js').then(m => m.renderOwnerControls()),
    'owner-keys':     () => import('./modules/ownerManagement.js').then(m => m.renderOwnerKeys()),

    // M8 Admin shell: five sections. The owner-* routes above stay as
    // aliases so bookmarks keep working; these are the canonical URLs.
    'admin':            () => import('./modules/ownerManagement.js').then(m => m.renderOwnerOverview()),
    'admin-status':     () => import('./modules/ownerManagement.js').then(m => m.renderOwnerOverview()),
    'admin-analytics':  () => import('./modules/ownerManagement.js').then(m => m.renderOwnerAnalytics()),
    'admin-system':     () => import('./modules/ownerManagement.js').then(m => m.renderOwnerSystem()),
    'admin-controls':   () => import('./modules/ownerManagement.js').then(m => m.renderOwnerControls()),
    'admin-servers':    () => import('./modules/ownerManagement.js').then(m => m.renderOwnerServers()),
    'admin-console':    () => import('./modules/ownerManagement.js').then(m => m.renderOwnerConsole()),
    'admin-data':       () => import('./modules/ownerManagement.js').then(m => m.renderOwnerDatabase()),
    'admin-database':   () => import('./modules/ownerManagement.js').then(m => m.renderOwnerDatabase()),
    'admin-storage':    () => import('./modules/ownerStorage.js').then(m => m.renderOwnerStorage()),
    'admin-keys':       () => import('./modules/ownerManagement.js').then(m => m.renderOwnerKeys()),
    'admin-cluster':    () => import('./modules/ownerManagement.js').then(m => m.renderOwnerCluster()),


    'wiki':           () => loadWikiVendor().then(() => import('./wiki/index.js')).then(m => m.renderWiki()),
    'wiki-admin':     () => loadWikiVendor().then(() => import('./wiki/index.js')).then(m => m.renderWikiAdmin()),
  };


  const fn = access === 'ok' ? routes[baseRoute] : null;
  let rendered;
  if (fn) {
    rendered = await renderRoute(fn, pageId, navId, navSignal);
  }
  else {
    if (access !== 'denied') console.warn('[routes] unmapped route:', baseRoute);
    rendered = await renderRoute(() => setLoading(routeProblemHtml(access)), pageId, navId, navSignal);
  }


  if (isNavigationStale(navId, _navSeq)) return;


  if (rendered !== false) announceRoute(label);
}




let _vtActive = false;
const _prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

async function renderRoute(fn, pageId, navId = _navSeq, navSignal = null) {





  const previous = _renderChain;
  let release;
  _renderChain = new Promise(resolve => { release = resolve; });
  try {
    await previous;
    return await renderNow(fn, pageId, navId, navSignal);
  } finally {
    release();
  }
}

async function renderNow(fn, pageId, navId, navSignal) {
  const isStale = () => isNavigationStale(navId, _navSeq, navSignal);
  if (isStale()) return false;


  let renderFailed = false;
  const run = async () => {
    if (isStale()) return;



    const isWiki = typeof pageId === 'string' && pageId.split('?')[0].toLowerCase().startsWith('wiki');
    document.body.classList.toggle('is-wiki', isWiki);


    try {
      if (new URLSearchParams(location.search).get('app') === '1') sessionStorage.setItem('ms_app', '1');
      document.body.classList.toggle('in-app', sessionStorage.getItem('ms_app') === '1');
    } catch {}

    const baseRoute = typeof pageId === 'string' ? pageId.split('?')[0].toLowerCase() : '';
    syncRouteAdsState({ baseRoute, adsEnabled: State.adsEnabled, clearPageAds: true });
    const manageBase = ['server_admin', 'owner'].includes(State.user?.role) ? baseRoute : '';
    syncManageChrome(manageBase); // syncManageChrome(baseRoute) for admins only
    syncAdminChrome(State.user?.role === 'owner' ? baseRoute : '');

    if (!isWiki) {
      document.body.classList.remove('wiki-theme-dark', 'wiki-theme-light');
    }
    setLoading();








    armStuckSkeletonWatch(() => navigate(pageId, false));
    try {
      await fn();


      if (isStale()) return;



      if (!$('page-content')?.querySelector('.skeleton-page')) disarmStuckSkeletonWatch();


      animateStats();
    } catch (err) {


      if (isStale()) return;
      renderFailed = true;




      if ($('page-content')?.querySelector('.skeleton-page')) {
        setLoading(
          ErrorState('Could not load this page', 'The page hit an error while loading.') +
          '<div style="text-align:center;margin-top:16px">' +
          '<button class="btn btn-primary" id="retry-page-btn">Try again</button>' +
          '</div>'
        );
        const retry = $('retry-page-btn');
        if (retry) retry.addEventListener('click', () => navigate(pageId, false));
      }





      if (err && err.name !== 'AbortError') {
        console.error(err);
        toast('Failed to load module: ' + err.message, 'error');
      }
    }
  };





  if (document.startViewTransition && !_prefersReducedMotion() && !_vtActive) {
    _vtActive = true;
    document.body.classList.add('vt-running');
    let job = null;
    try {
      // The browser shows a frozen picture of the old page until this callback
      // ends, so a slow answer must not hold it: the loading page shows instead.
      const vt = document.startViewTransition(() => {
        job = run();
        return Promise.race([job, new Promise((resolve) => setTimeout(resolve, 200))]);
      });
      // The next click does not wait for this animation.
      navSignal?.addEventListener('abort', () => vt.skipTransition(), { once: true });
      vt.ready.catch(() => {});
      vt.updateCallbackDone.catch(() => {});
      await vt.finished;
    } catch (e) {
      // A skipped animation (hidden tab, for example) still has to draw the page.
    } finally {
      try {
        await (job || run());
      } finally {
        document.body.classList.remove('vt-running');
        _vtActive = false;
      }
    }
    return !renderFailed;
  }





  const pc = $('page-content');
  if (!pc || !pc.firstElementChild) {
    await run();
    return !renderFailed;
  }
  pc.classList.add('page-exiting');
  await new Promise(r => setTimeout(r, 140));
  pc.classList.remove('page-exiting');
  if (isStale()) return;
  await run();
  return !renderFailed;
}





function announceRoute(label) {
  if (typeof document === 'undefined') return;
  const main = document.getElementById('main-content');
  if (main) {
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    try { main.focus({ preventScroll: true }); } catch { main.focus(); }
  }
  const live = document.getElementById('route-announcer');
  if (live) {
    live.textContent = '';
    requestAnimationFrame(() => { live.textContent = `${label} page loaded`; });
  }
}

// Loads the pages most people open next while the browser is idle. Everything
// else (wiki, event editor, owner pages) loads when it is opened.
function preloadCommonPages() {
  const preload = () => {
    for (const load of [
      () => import('./modules/home.js'),
      () => import('./modules/userEvents.js'),
      () => import('./modules/codes.js'),
      () => import('./modules/me.js'),
    ]) load().catch(() => {});
  };
  if (navigator.connection?.saveData) return;
  if ('requestIdleCallback' in window) requestIdleCallback(preload);
  else setTimeout(preload, 100);
}


var _wsRetryCount = 0;
var _wsRetryTimeout = null;
var _wsConnecting = false;

function connectWS() {
  if (_wsConnecting) return;
  _wsConnecting = true;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  State.ws = new WebSocket(`${proto}://${location.host}`);

  State.ws.onopen = () => {
    _wsRetryCount = 0;
    _wsConnecting = false;
    $('connection-status').querySelector('.status-dot').classList.remove('offline');
    $('connection-status').querySelector('.status-text').textContent = 'Connected';
  };
  State.ws.onclose = () => {
    _wsConnecting = false;
    $('connection-status').querySelector('.status-dot').classList.add('offline');
    $('connection-status').querySelector('.status-text').textContent = 'Disconnected';
    if (_wsRetryCount < 8) {
      _wsRetryCount++;
      var delay = Math.min(1000 * Math.pow(2, _wsRetryCount - 1), 30000);
      if (_wsRetryTimeout) clearTimeout(_wsRetryTimeout);
      _wsRetryTimeout = setTimeout(connectWS, delay);
    }
  };
  State.ws.onmessage = e => {
    try {
      const msg = JSON.parse(e.data);
      handleWS(msg);
    } catch {}
  };
}

function handleWS(msg) {
  if (msg.event === 'logHistory') {
    State.logHistory = msg.data;
    if (['owner-console', 'admin-console'].includes(State.currentPage)) import('./modules/ownerManagement.js').then(m => m.renderOwnerConsole());
  }
  if (msg.event === 'perfHistory') {
    State.perfHistory = msg.data;
  }
  if (msg.event === 'log') {
    if (!State.logHistory) State.logHistory = [];
    State.logHistory.push(msg.data);
    if (State.logHistory.length > 1000) State.logHistory.shift();
    if (['owner-console', 'admin-console'].includes(State.currentPage)) appendLogLine(msg.data);
  }
  if (msg.event === 'telemetry') {
    State.lastTelemetry = msg.data;
    updateTelemetryDisplay(msg.data);
  }
  if (msg.event === 'ads_toggled') {
    State.adsEnabled = Boolean(msg.enabled);
    syncRouteAdsState({ baseRoute: State.currentPage, adsEnabled: State.adsEnabled });
  }
}

export function appendLogLine(entry) {
  const box = document.getElementById('live-log-box');
  if (!box) return;
  const line = el('div', `log-line ${entry.type}`);
  line.innerHTML = `<span class="log-timestamp">${new Date(entry.timestamp).toLocaleTimeString()}</span>${escHtml(entry.content)}`;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;

  while (box.children.length > 100) box.removeChild(box.firstChild);
}

export function updateTelemetryDisplay(data) {

  const el = (id) => document.getElementById(id);
  if (el('tele-uptime')) setTextAnimated(el('tele-uptime'), fmtUptime(data.uptime));
  if (el('tele-ping')) setTextAnimated(el('tele-ping'), data.ping + 'ms');
  if (el('tele-cpu')) setTextAnimated(el('tele-cpu'), (data.cpu || 0).toFixed(1) + '%');
  if (el('tele-mem-used')) setTextAnimated(el('tele-mem-used'), fmtBytes(data.memory?.heapUsed || 0));
  if (el('tele-event-loop')) setTextAnimated(el('tele-event-loop'), data.eventLoopLatency + 'ms');
  if (el('tele-db-mem')) setTextAnimated(el('tele-db-mem'), data.dbLatency?.memory + 'ms');


  State.perfHistory.cpu.push(data.cpu || 0);
  State.perfHistory.ram.push((data.memory?.heapUsed / data.memory?.heapTotal * 100) || 0);
  if (State.perfHistory.cpu.length > 30) State.perfHistory.cpu.shift();
  if (State.perfHistory.ram.length > 30) State.perfHistory.ram.shift();
  renderSparkline('spark-cpu', State.perfHistory.cpu, 'accent');
  renderSparkline('spark-ram', State.perfHistory.ram, 'green');
}

export function renderSparkline(containerId, data, color = 'accent') {
  const c = document.getElementById(containerId);
  if (!c) return;
  const max = Math.max(...data, 1);
  c.innerHTML = data.map(v => `<div class="sp-bar ${color}" style="height:${Math.max(2, (v/max)*38)}px"></div>`).join('');
}




export { escHtml };


function showTestBanner(expiresAt) {
  const existing = document.getElementById('test-banner');
  if (existing) existing.remove();

  const banner = el('div', 'test-user-banner');
  banner.id = 'test-banner';
  banner.innerHTML = `
    <i data-lucide="alert-triangle" style="width:17px;height:17px;flex-shrink:0"></i>
    <span>Demo Mode — Session expires in <strong id="test-countdown">10:00</strong></span>
    <a href="/auth/logout" class="banner-exit-btn">Exit Demo</a>
  `;
  document.body.prepend(banner);


  document.body.classList.add('has-test-banner');

  const interval = setInterval(() => {
    const remaining = Math.max(0, expiresAt - Date.now());
    const mins = Math.floor(remaining / 60000);
    const secs = Math.floor((remaining % 60000) / 1000);
    const countdown = document.getElementById('test-countdown');
    if (countdown) {
      countdown.textContent = `${mins}:${secs.toString().padStart(2, '0')}`;
    }
    if (remaining <= 0) {
      clearInterval(interval);
      toast('Demo session expired. Redirecting...', 'warning');
      setTimeout(() => { window.location.href = '/auth/logout'; }, 2000);
    }
  }, 1000);


  if (window.lucide) {
    lucide.createIcons();
  }
}



initContext({ $, api, toast, State, el, showConfirmDialog, showPromptDialog });
init();


registerShortcut('b', 'Toggle sidebar', function() { var btn = $('sidebar-toggle'); if (btn) btn.click(); });
registerShortcut('Ctrl+k', 'Search', function() { showCommandPalette(); });
registerShortcut('?', 'Keyboard shortcuts', function() { showShortcutsHelp(); });



(function startVersionPoller() {
  let knownVersion = null;
  let intervalId = null;

  async function checkVersion() {
    try {
      const res = await fetch(`/api/version?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' }
      });
      if (!res.ok) return;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) return;
      const { version } = await res.json().catch(() => ({}));
      if (!version) return;
      if (knownVersion === null) {
        knownVersion = version;
      } else if (version !== knownVersion) {
        console.log('[MoonStomper] New version detected. Please refresh.');
        toast('MoonStomper was updated. Save your work, then reload.', 'info', { label: 'Reload', fn: () => window.location.reload() }, 60000);
        knownVersion = version;
      }
    } catch {}
  }

  function startPolling() {
    if (intervalId) return;
    intervalId = setInterval(checkVersion, 60_000);
  }

  function stopPolling() {
    if (intervalId) { clearInterval(intervalId); intervalId = null; }
  }

  document.addEventListener('visibilitychange', function() {
    if (document.hidden) { stopPolling(); } else { checkVersion(); startPolling(); }
  });

  checkVersion();
  startPolling();
})();


window.hardReload = async function() {
  if (window.caches) {
    const keys = await window.caches.keys();
    for (const key of keys) await window.caches.delete(key);
  }
  const noCacheUrl = window.location.pathname + '?v=' + new Date().getTime();
  window.location.replace(noCacheUrl);
};

document.getElementById('hard-reload-btn')?.addEventListener('click', () => window.hardReload());
