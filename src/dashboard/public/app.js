'use strict';

import { initContext } from './wiki/context.js';
import { State, UserNamesCache, resolveUserNames, NAV_CONFIG, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, showPromptDialog, closeModal, toast, api, setLoading, armStuckSkeletonWatch, disarmStuckSkeletonWatch, badge, registerShortcut, showCommandPalette, animateStats, setTextAnimated, ErrorState, escHtml } from './core.js';
import { delegate } from './js/delegated.js';
import { isNavigationStale } from './js/nav-state.js';
import { loadWikiVendor } from './js/wiki-vendor.js';
import { syncRouteAdsState } from './js/ads-guard.js';
import { resolveRouteAlias, destinationForRoute, entryForRoute } from './js/route-redirects.js';
import { syncManageChrome, sectionForRoute, MANAGE_SECTIONS } from './modules/manageShell.js';
import { syncAdminChrome, ADMIN_LEGACY_ROUTES, ADMIN_ROUTES, adminPageLabel } from './modules/adminShell.js';
import { initLiveNotifications, stopLiveNotifications } from './js/liveNotifications.js';

if (typeof window !== 'undefined') window.escapeHtml = escHtml;



delegate('click', {
  'app.navigate': (element) => navigate(element.dataset.page),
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

const PUBLIC_GUEST_ROUTES = new Set(['codes', 'home', 'wiki', 'downloads']);
const GUEST_NAV_ITEMS = [
  { section: 'EXPLORE' },
  { id: 'home',          icon: 'home', label: 'Home' },
  { id: 'codes',         icon: 'ticket', label: 'Redeem Codes' },
  { id: 'wiki',          icon: 'book-open', label: 'Wiki' },
  { id: 'downloads',     icon: 'download', label: 'Get the app' },
];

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

function bindShellAuthControls() {
  // SH5: top-bar global search entry (hidden under 600px with the topbar;
  // phones reach the same palette from the Menu sheet in openMobileNav).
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
}

async function enterGuestShell(initialPage = 'codes', pushState = false) {
  stopLiveNotifications();
  State.user = null;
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
  document.getElementById('hard-reload-btn')?.classList.add('hidden');
  const connStatus = $('connection-status');
  if (connStatus) connStatus.style.display = 'none';

  await navigate(initialPage, pushState);
}

async function init() {
  bindShellAuthControls();
  $('app').classList.remove('hidden');

  const data = await api('/auth/user');
  const rawUrlPageId = getPageIdFromUrl();
  const urlPageId = rawUrlPageId ? resolveRouteAlias(rawUrlPageId) : rawUrlPageId;
  const urlBase = urlPageId ? urlPageId.split('?')[0].toLowerCase() : '';
  if (!data || !data.loggedIn) {
    if (PUBLIC_GUEST_ROUTES.has(urlBase)) {
      await enterGuestShell(urlPageId, false);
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
  preloadAllDashboardModules();
  initLiveNotifications(State.user, { navigate });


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
  const badgeEl = $('nav-role-badge');
  const roleName = State.user.isTestUser ? 'Demo' : ({ owner: 'Owner', server_admin: 'Server Admin', user: 'Member' }[State.user.role] || State.user.role);
  badgeEl.textContent = roleName;
  badgeEl.className = State.user.isTestUser ? 'user-badge test' : `user-badge ${State.user.role}`;


  if (State.user.isTestUser) {
    showTestBanner(State.user.testExpiresAt);
  }


  setupSidebarCollapse();


  const hrBtn = document.getElementById('hard-reload-btn');
  if (hrBtn) hrBtn.classList.toggle('hidden', State.user.role !== 'owner');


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
  let savedPage = localStorage.getItem('moonstomper_page') || defaultPage;






  const items = getAllowedNavItems();
  const allowedPages = [
    ...items.map(i => i.id).filter(Boolean),
    ...getShellDestinations().map(d => d.id),
    'user-chat',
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
  if (!State.user) {
    return GUEST_NAV_ITEMS;
  }
  const items = NAV_CONFIG[State.user.role] || NAV_CONFIG.user;
  const visible = items.filter(item => {
    if (item.section) return true;
    // C4: Assistant is a Chat segment now; never a separate nav entry.
    if (item.id === 'user-chat') return false;
    return true;
  });
  // M1-M6 Me sub-pages are reachable from the Me hub; hidden keeps them out
  // of the sidebar and command palette while direct URLs stay allowed.
  return [
    ...visible,
    { id: 'me-guild', icon: 'users', label: 'My Guild', hidden: true },
    { id: 'notification-settings', icon: 'bell', label: 'Notification Settings', hidden: true },
    { id: 'settings', icon: 'settings', label: 'Settings', hidden: true },
    { id: 'me-advanced', icon: 'refresh-cw', label: 'Advanced', hidden: true },
    { id: 'invitations', icon: 'gift', label: 'Invitations', hidden: true },
  ];
}







// SH2: five shell destinations for every role (see route-redirects.js for
// why each destination targets the page it does until the hub tasks land).
// Manage/Admin are role entries, not primary destinations: Manage for
// server admins and owners, Admin for owners only.
function getShellDestinations() {
  const destinations = [
    { destination: 'home',   id: 'home',        icon: 'home',          label: 'Home' },
    { destination: 'events', id: 'user-events',  icon: 'calendar',      label: 'Events' },
    { destination: 'wiki',   id: 'wiki',         icon: 'book-open',     label: 'Wiki' },
    { destination: 'chat',   id: 'chat',         icon: 'message-circle', label: 'Chat' },
    { destination: 'me',     id: 'me',           icon: 'user',          label: 'Me' },
  ];
  return destinations.filter(item => {
    // H1: guests get Home, Wiki and Sign in only (sign-in lives in the
    // sidebar footer / mobile sheet account row).
    if (!State.user && item.destination !== 'home' && item.destination !== 'wiki') return false;
    if (!State.user && item.id !== 'codes' && item.id !== 'wiki') item.requiresAuth = true;
    return true;
  });
}

function getShellEntries() {
  const role = State.user?.role;
  const entries = [];
  if (role === 'server_admin' || role === 'owner') {
    entries.push({ entry: 'manage', id: 'manage', icon: 'server', label: 'Manage' });
  }
  if (role === 'owner') {
    entries.push({ entry: 'admin', id: 'admin', icon: 'shield', label: 'Admin' });
  }
  return entries;
}

function applyTheme(next) {
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('theme', next);
  // M5: a manual toggle overrides the Settings "System" preference.
  localStorage.setItem('moonstomper_theme_pref', next);
}

let mobileNavReturnFocus = null;

function closeMobileNav({ restoreFocus = true } = {}) {
  const backdrop = document.getElementById('mobile-nav-backdrop');
  if (!backdrop) return;
  const sheet = document.getElementById('mobile-nav-sheet');
  if (sheet && sheet._keyHandler) document.removeEventListener('keydown', sheet._keyHandler);
  document.body.classList.remove('mobile-nav-open');
  backdrop.remove();
  const menuBtn = document.getElementById('mobile-menu-btn');
  if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
  if (restoreFocus && mobileNavReturnFocus && typeof mobileNavReturnFocus.focus === 'function') {
    mobileNavReturnFocus.focus();
  }
  mobileNavReturnFocus = null;
}






function openMobileNav() {
  if (document.getElementById('mobile-nav-backdrop')) return;

  const items = getAllowedNavItems();
  const sections = [];
  let current = null;
  for (const item of items) {
    if (item.hidden) continue;
    if (item.section) {
      current = { title: item.section, items: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { title: 'Pages', items: [] };
      sections.push(current);
    }
    current.items.push(item);
  }

  const theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const groupsHtml = sections.map(group => `
    <div class="mobile-nav-group">
      <h3 class="mobile-nav-group-title">${escHtml(group.title)}</h3>
      ${group.items.map(item => item.href ? `
        <a class="mobile-nav-sheet-item" href="${escHtml(item.href)}">
          <i data-lucide="${escHtml(item.icon)}" aria-hidden="true"></i>
          <span>${escHtml(item.label)}</span>
        </a>` : `
        <button type="button" class="mobile-nav-sheet-item${State.currentPage === item.id ? ' active' : ''}" data-mobile-page="${escHtml(item.id)}"${item.requiresAuth ? ' data-requires-auth="1"' : ''}>
          <i data-lucide="${escHtml(item.icon)}" aria-hidden="true"></i>
          <span>${escHtml(item.label)}</span>${item.requiresAuth ? '<i data-lucide="lock" class="nav-lock-icon" aria-hidden="true"></i>' : ''}
        </button>`).join('')}
    </div>`).join('');

  const backdrop = el('div', 'mobile-nav-backdrop');
  backdrop.id = 'mobile-nav-backdrop';
  const accountActionHtml = State.user
    ? `<a class="mobile-nav-sheet-item mobile-nav-logout" href="/auth/logout">
        <i data-lucide="log-out" aria-hidden="true"></i><span>Logout</span>
      </a>`
    : `<button type="button" class="mobile-nav-sheet-item mobile-nav-signin" id="mobile-nav-signin">
        <i data-lucide="log-in" aria-hidden="true"></i><span>Sign in</span>
      </button>`;
  backdrop.innerHTML = `
    <div class="mobile-nav-sheet" id="mobile-nav-sheet" role="dialog" aria-modal="true" aria-label="All pages and account">
      <div class="mobile-nav-sheet-header">
        <h2>All pages</h2>
        <button type="button" class="btn btn-secondary btn-sm" id="mobile-nav-close">Close</button>
      </div>
      <div class="mobile-nav-sheet-body">
        <div class="mobile-nav-group mobile-nav-account">
          <h3 class="mobile-nav-group-title">Account</h3>
          <button type="button" class="mobile-nav-sheet-item" id="mobile-nav-search">
            <i data-lucide="search" aria-hidden="true"></i>
            <span>Search guides and players</span>
          </button>
          <button type="button" class="mobile-nav-sheet-item" id="mobile-nav-theme">
            <i data-lucide="${theme === 'light' ? 'sun' : 'moon'}" aria-hidden="true"></i>
            <span>${theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}</span>
          </button>
          ${accountActionHtml}
        </div>
        ${groupsHtml}
      </div>
    </div>`;
  document.body.appendChild(backdrop);
  document.body.classList.add('mobile-nav-open');

  const sheet = backdrop.querySelector('#mobile-nav-sheet');
  const focusables = () => Array.from(sheet.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'));

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeMobileNav();
  });
  backdrop.querySelector('#mobile-nav-close').addEventListener('click', () => closeMobileNav());

  const mobileSearchBtn = backdrop.querySelector('#mobile-nav-search');
  if (mobileSearchBtn) {
    mobileSearchBtn.addEventListener('click', () => {
      closeMobileNav({ restoreFocus: false });
      showCommandPalette();
    });
  }

  const themeBtn = backdrop.querySelector('#mobile-nav-theme');
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    applyTheme(next);
    const icon = themeBtn.querySelector('i');
    if (icon) icon.setAttribute('data-lucide', next === 'light' ? 'sun' : 'moon');
    const label = themeBtn.querySelector('span');
    if (label) label.textContent = next === 'light' ? 'Switch to dark theme' : 'Switch to light theme';
    if (window.lucide) lucide.createIcons();
  });

  const mobileSignInBtn = backdrop.querySelector('#mobile-nav-signin');
  if (mobileSignInBtn) {
    mobileSignInBtn.addEventListener('click', () => {
      closeMobileNav({ restoreFocus: false });
      openLoginScreen({ returnPath: '/codes', canReturnToCodes: true });
    });
  }

  backdrop.querySelectorAll('[data-mobile-page]').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.mobilePage;
      closeMobileNav({ restoreFocus: false });
      if (btn.dataset.requiresAuth === '1' && !State.user) {
        const labelText = btn.querySelector('span')?.textContent || 'this section';
        openLoginScreen({ returnPath: '/' + targetId, reason: `Sign in to open ${labelText}.`, canReturnToCodes: true });
        return;
      }
      navigate(targetId);
    });
  });

  sheet._keyHandler = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMobileNav();
      return;
    }
    if (event.key !== 'Tab') return;
    const list = focusables();
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  document.addEventListener('keydown', sheet._keyHandler);

  mobileNavReturnFocus = document.getElementById('mobile-menu-btn');
  const menuBtn = mobileNavReturnFocus;
  if (menuBtn) menuBtn.setAttribute('aria-expanded', 'true');
  if (window.lucide) lucide.createIcons();
  requestAnimationFrame(() => {
    const first = focusables()[0];
    if (first) first.focus();
  });
}

function buildNav() {
  const nav = $('sidebar-nav');
  const mobileBar = $('mobile-top-nav');
  const items = getAllowedNavItems();
  const destinations = getShellDestinations();
  const entries = getShellEntries();

  if (nav) nav.innerHTML = '';
  if (mobileBar) mobileBar.innerHTML = '';

  const wireNavClick = (item) => () => {
    if (item.requiresAuth && !State.user) {
      openLoginScreen({ returnPath: '/' + item.id, reason: `Sign in to open ${item.label}.`, canReturnToCodes: true });
      return;
    }
    navigate(item.id);
  };

  // Sidebar variant: icon + label span (labels hide when collapsed).
  const sidebarButton = (item) => {
    const node = el('button', item.destination ? 'nav-item nav-destination' : 'nav-item nav-entry');
    node.type = 'button';
    node.dataset.page = item.id;
    if (item.destination) node.dataset.destination = item.destination;
    if (item.entry) node.dataset.entry = item.entry;
    node.title = item.label;
    node.innerHTML = `<i data-lucide="${item.icon}" class="nav-icon"></i><span class="nav-label">${item.label}</span>${item.requiresAuth && !State.user ? '<i data-lucide="lock" class="nav-lock-icon" aria-hidden="true"></i>' : ''}`;
    node.addEventListener('click', wireNavClick(item));
    return node;
  };

  // Bottom-bar / rail variant: icon above a short label.
  const barButton = (item) => {
    const node = el('button', item.destination ? 'nav-item nav-destination' : 'nav-item nav-entry');
    node.type = 'button';
    node.dataset.page = item.id;
    if (item.destination) node.dataset.destination = item.destination;
    if (item.entry) node.dataset.entry = item.entry;
    node.title = item.label;
    node.innerHTML = `<i data-lucide="${item.icon}"></i><span>${item.label}</span>`;
    node.addEventListener('click', wireNavClick(item));
    return node;
  };

  // Sidebar: five destinations + role entries first, then every existing
  // page section below so no route loses its nav entry.
  if (nav) {
    const group = el('div', 'nav-section-group nav-destinations');
    const heading = el('span', 'sr-only');
    heading.textContent = 'Destinations';
    group.appendChild(heading);
    for (const item of destinations) group.appendChild(sidebarButton(item));
    for (const item of entries) group.appendChild(sidebarButton(item));
    nav.appendChild(group);
  }

  let sectionGroup = null;
  for (const item of items) {
    if (item.hidden) continue;
    if (item.section) {

      if (nav) {
        const group = el('div', 'nav-section-group');
        const label = el('button', 'nav-section-label');
        label.innerHTML = `<span>${item.section}</span><i data-lucide="chevron-down" class="nav-section-chevron"></i>`;
        label.setAttribute('aria-expanded', 'true');
        label.addEventListener('click', () => {
          const isOpen = group.classList.toggle('nav-section-collapsed');
          label.setAttribute('aria-expanded', !isOpen);
          localStorage.setItem('moonstomper_nav_section_' + item.section, isOpen ? 'collapsed' : 'expanded');
        });
        group.appendChild(label);
        nav.appendChild(group);
        sectionGroup = group;

        // Declutter: legacy sections start collapsed until the user opens them.
        if (localStorage.getItem('moonstomper_nav_section_' + item.section) !== 'expanded') {
          group.classList.add('nav-section-collapsed');
          label.setAttribute('aria-expanded', 'false');
        }
      }
      continue;
    }


    if (destinations.some(d => d.id === item.id) || entries.some(e => e.id === item.id)) continue;
    if (nav && sectionGroup) {
      const node = item.href ? el('a', 'nav-item') : el('button', 'nav-item');
      node.dataset.page = item.id;
      node.title = item.label;
      if (item.href) node.href = item.href;
      else node.type = 'button';
      node.innerHTML = `<i data-lucide="${item.icon}" class="nav-icon"></i><span class="nav-label">${item.label}</span>${item.requiresAuth && !State.user ? '<i data-lucide="lock" class="nav-lock-icon" aria-hidden="true"></i>' : ''}`;
      if (!item.href) {
        node.addEventListener('click', wireNavClick(item));
      }
      sectionGroup.appendChild(node);
    }
  }

  if (mobileBar) {
    for (const item of destinations) mobileBar.appendChild(barButton(item));
    for (const item of entries) mobileBar.appendChild(barButton(item));

    const menuBtn = el('button', 'nav-item mobile-menu-btn');
    menuBtn.id = 'mobile-menu-btn';
    menuBtn.type = 'button';
    menuBtn.title = 'All pages and account';
    menuBtn.setAttribute('aria-label', 'All pages and account');
    menuBtn.setAttribute('aria-haspopup', 'dialog');
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.innerHTML = `<i data-lucide="menu"></i><span>Menu</span>`;
    menuBtn.addEventListener('click', openMobileNav);
    mobileBar.appendChild(menuBtn);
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








let _navSeq = 0;
let _navAbort = null;

let _renderChain = Promise.resolve();

export function getNavigationSignal() {
  return _navAbort ? _navAbort.signal : null;
}

export async function navigate(pageId, pushState = true) {
  pageId = resolveRouteAlias(pageId);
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
  if (!State.user && !PUBLIC_GUEST_ROUTES.has(baseRoute)) {
    openLoginScreen({ returnPath: '/' + (baseRoute || ''), reason: 'Sign in to access this page.', canReturnToCodes: true });
    return;
  }
  const navId = ++_navSeq;
  if (_navAbort) _navAbort.abort();
  _navAbort = new AbortController();
  const navSignal = _navAbort.signal;


  document.querySelectorAll('.nav-item').forEach(b => {
    const active = b.dataset.page === baseRoute;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });

  // Grouped routes (tournaments, notifications, guild/owner pages) light
  // their shell destination / role entry instead of an exact-match button.
  const destId = destinationForRoute(baseRoute);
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

  const menuBtn = document.getElementById('mobile-menu-btn');
  if (menuBtn) {
    // Entries are hidden in the phone bottom bar, so only destinations
    // (plus entries on the rail/desktop) count as "on the bar".
    const onBar = !!destId || (!!entryId && window.matchMedia('(min-width: 600px)').matches);
    menuBtn.classList.toggle('active', !onBar);
    if (onBar) menuBtn.removeAttribute('aria-current');
    else menuBtn.setAttribute('aria-current', 'page');
  }
  closeMobileNav({ restoreFocus: false });

  const activeMobile = document.querySelector('#mobile-top-nav .nav-item.active');
  if (activeMobile) activeMobile.scrollIntoView({ behavior: _prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest', inline: 'center' });
  State.currentPage = baseRoute;



  document.body.dataset.page = baseRoute;
  localStorage.setItem('moonstomper_page', pageId);



  const allItems = Object.values(NAV_CONFIG).flat().filter(i => i.id === baseRoute);
  // Me sub-pages are hidden from nav (M1-M6) but still need a real title.
  const mePageLabels = {
    'me-guild': 'My Guild',
    'notification-settings': 'Notification Settings',
    settings: 'Settings',
    'me-advanced': 'Advanced',
    invitations: 'Invitations',
  };
  const label = allItems[0]?.label || mePageLabels[baseRoute] || adminPageLabel(baseRoute) || (baseRoute.startsWith('manage-') && MANAGE_SECTIONS.find(sec => sec.id === sectionForRoute(baseRoute))?.label) || getShellDestinations().find(item => item.destination === baseRoute)?.label || 'Dashboard';


  document.title = `${label} · MoonStomper`;

  if (pushState) {
    history.pushState({ pageId: baseRoute }, document.title, '/' + pageId);
  }



  const breadcrumbMap = {
    'guild-overview':   { parent: 'manage',    parentLabel: 'Manage' },
    'guild-members':    { parent: 'manage',    parentLabel: 'Manage' },
    'guild-logs':       { parent: 'manage',    parentLabel: 'Manage' },
    'guild-modules':    { parent: 'manage',    parentLabel: 'Manage' },
    'guild-analytics':  { parent: 'manage',    parentLabel: 'Manage' },
    'owner-overview':   { parent: 'admin',     parentLabel: 'Admin' },
    'owner-analytics':  { parent: 'admin',     parentLabel: 'Admin' },
    'owner-servers':    { parent: 'admin',     parentLabel: 'Admin' },
    'owner-console':    { parent: 'admin',     parentLabel: 'Admin' },
    'owner-system':     { parent: 'admin',     parentLabel: 'Admin' },
    'owner-controls':   { parent: 'admin',     parentLabel: 'Admin' },
    'owner-database':   { parent: 'admin',     parentLabel: 'Admin' },
    'owner-storage':    { parent: 'admin',     parentLabel: 'Admin' },
    'owner-keys':       { parent: 'admin',     parentLabel: 'Admin' },
    'admin':            { parent: 'admin',     parentLabel: 'Admin' },
    'admin-status':     { parent: 'admin',     parentLabel: 'Admin' },
    'admin-analytics':  { parent: 'admin',     parentLabel: 'Admin' },
    'admin-system':     { parent: 'admin',     parentLabel: 'Admin' },
    'admin-controls':   { parent: 'admin',     parentLabel: 'Admin' },
    'admin-servers':    { parent: 'admin',     parentLabel: 'Admin' },
    'admin-console':    { parent: 'admin',     parentLabel: 'Admin' },
    'admin-data':       { parent: 'admin',     parentLabel: 'Admin' },
    'admin-database':   { parent: 'admin',     parentLabel: 'Admin' },
    'admin-storage':    { parent: 'admin',     parentLabel: 'Admin' },
    'admin-keys':       { parent: 'admin',     parentLabel: 'Admin' },
    'admin-cluster':    { parent: 'admin',     parentLabel: 'Admin' },
  };
  const crumb = breadcrumbMap[baseRoute];
  const titleEl = $('topbar-title');
  const newHTML = crumb
    ? `<a class="topbar-breadcrumb-link" data-click="app.navigate" data-page="${crumb.parent}">${crumb.parentLabel}</a> <span class="topbar-breadcrumb-sep">/</span> ${label}`
    : label;
  if (titleEl && titleEl.innerHTML !== newHTML) {
    titleEl.innerHTML = newHTML;
    titleEl.classList.remove('title-swap');
    void titleEl.offsetWidth;
    titleEl.classList.add('title-swap');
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
    'manage':           () => import('./modules/manageShell.js').then(m => m.renderManageHome()),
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


  const fn = routes[baseRoute];
  let rendered;
  if (fn) {
    rendered = await renderRoute(fn, pageId, navId, navSignal);
  }
  else {
    console.warn('[routes] unmapped route:', baseRoute);
    rendered = await renderRoute(() => setLoading('<div class="empty-state"><div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div><div class="empty-title">Page not found</div></div>'), pageId, navId, navSignal);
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
    syncAdminChrome(baseRoute);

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
    let started = false;
    try {
      const vt = document.startViewTransition(() => { started = true; return run(); });
      await vt.finished;
    } catch (e) {
      if (!started) await run();
    } finally {
      document.body.classList.remove('vt-running');
      _vtActive = false;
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

function preloadAllDashboardModules() {
  const preload = () => {
    import('./modules/home.js').catch(() => {});
    import('./modules/userEvents.js').catch(() => {});
    import('./modules/codes.js').catch(() => {});
    import('./modules/userProfile.js').catch(() => {});
    import('./modules/userChat.js').catch(() => {});
    import('./modules/chat.js').catch(() => {});
    import('./modules/me.js').catch(() => {});
    import('./modules/userMemory.js').catch(() => {});
    import('./modules/userActivity.js').catch(() => {});
    import('./modules/userKeys.js').catch(() => {});
    import('./modules/guildManagement.js').catch(() => {});
    import('./modules/guildEvents.js').catch(() => {});
    import('./modules/ownerManagement.js').catch(() => {});
    import('./wiki/index.js').catch(() => {});
  };
  if ('requestIdleCallback' in window) {
    requestIdleCallback(preload);
  } else {
    setTimeout(preload, 100);
  }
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
    if (State.currentPage === 'owner-console') import('./modules/ownerManagement.js').then(m => m.renderOwnerConsole());
  }
  if (msg.event === 'perfHistory') {
    State.perfHistory = msg.data;
  }
  if (msg.event === 'log') {
    if (!State.logHistory) State.logHistory = [];
    State.logHistory.push(msg.data);
    if (State.logHistory.length > 1000) State.logHistory.shift();
    if (State.currentPage === 'owner-console') appendLogLine(msg.data);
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
registerShortcut('Ctrl+k', 'Command palette', function() { showCommandPalette(); });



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
        toast('MoonStomper was updated. Save your work, then refresh this page to get the latest version.', 'info');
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
