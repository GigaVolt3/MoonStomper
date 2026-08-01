'use strict';

import { initContext } from './wiki/context.js';
import { State, UserNamesCache, resolveUserNames, NAV_CONFIG, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, showPromptDialog, closeModal, toast, api, setLoading, badge, syncHUD, registerShortcut, showCommandPalette } from './core.js';

// Returns the page ID from pathname (preferred) or hash (backward compat)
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

async function init() {
  $('app').classList.remove('hidden');

  const data = await api('/auth/user');
  if (!data || !data.loggedIn) {
    $('app').classList.add('hidden');
    $('login-screen').classList.remove('hidden');
    return;
  }

  State.user = data.user;

  // Populate nav
  buildNav();
  preloadAllDashboardModules();

  // Fill sidebar user info
  $('nav-avatar').src = State.user.avatar;
  $('nav-username').textContent = State.user.username;
  const badgeEl = $('nav-role-badge');
  const roleName = State.user.isTestUser ? '🧪 Demo' : ({ owner: '⭐ Owner', server_admin: '🛡️ Server Admin', user: '👤 Member' }[State.user.role] || State.user.role);
  badgeEl.textContent = roleName;
  badgeEl.className = State.user.isTestUser ? 'user-badge test' : `user-badge ${State.user.role}`;

  // Show test/demo user banner with countdown
  if (State.user.isTestUser) {
    showTestBanner(State.user.testExpiresAt);
  }

  // ── Sidebar toggle: collapse ↔ expand ─────────────────────────
  // Expose as window globals so onclick="" in HTML always works,
  // surviving any DOM/lucide replacements and ES module scope restrictions.
  window._sidebarTimer = null;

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

  window._resetSidebarTimer = function() {
    if (window._sidebarTimer) clearTimeout(window._sidebarTimer);
    // Auto-collapse after 8s of no mouse movement inside sidebar
    window._sidebarTimer = setTimeout(() => window._setSidebarCollapsed(true), 8000);
  };

  window.toggleSidebar = function() {
    const s = document.getElementById('sidebar');
    if (!s) return;
    const isCollapsed = s.classList.contains('collapsed');
    window._setSidebarCollapsed(!isCollapsed);
    if (!isCollapsed) {
      // just collapsed — clear timer
      if (window._sidebarTimer) { clearTimeout(window._sidebarTimer); window._sidebarTimer = null; }
    } else {
      // just expanded — start auto-collapse timer
      window._resetSidebarTimer();
    }
  };

  // Mouse activity inside sidebar resets the auto-collapse timer
  document.addEventListener('mousemove', function(e) {
    if (e.target.closest && e.target.closest('#sidebar')) {
      const s = document.getElementById('sidebar');
      if (s && !s.classList.contains('collapsed')) window._resetSidebarTimer();
    }
  });

  // Sidebar starts fully expanded; start the idle timer
  window._setSidebarCollapsed(false);
  window._resetSidebarTimer();

  // Only connect WebSocket and show indicator for the bot owner
  if (State.user.role === 'owner') {
    connectWS();
  } else {
    const connStatus = $('connection-status');
    if (connStatus) connStatus.style.display = 'none';
  }

  // Sync player HUD
  await syncHUD();

  // Read restored state
  const savedGuild = localStorage.getItem('moonstomper_guild');
  if (savedGuild) State.currentGuildId = savedGuild;

  // Navigate to default or saved page
  const defaultPage = { owner: 'owner-overview', server_admin: 'guild-select', user: 'user-profile' }[State.user.role];
  let savedPage = localStorage.getItem('moonstomper_page') || defaultPage;
  
  // Validate that the user is allowed to access this page
  const items = getAllowedNavItems();
  const allowedPages = items.map(i => i.id);

  const urlPageId = getPageIdFromUrl();
  if (urlPageId) {
    const urlBaseRoute = urlPageId.split('?')[0].toLowerCase();
    if (allowedPages.includes(urlBaseRoute)) {
      savedPage = urlPageId;
    }
  }

  const savedBaseRoute = savedPage.split('?')[0].toLowerCase();
  if (!allowedPages.includes(savedBaseRoute)) {
    // default to the first valid page if the requested one is blocked or hidden
    savedPage = allowedPages.find(id => !id.startsWith('section-')) || defaultPage;
  }

  navigate(savedPage, false);
}

function getAllowedNavItems() {
  const items = NAV_CONFIG[State.user.role] || NAV_CONFIG.user;
  const features = State.user.features || { game: true, ai: true }; // fallback if not loaded
  return items.filter(item => {
    if (item.section) return true;
    if (item.id === 'user-game' && !features.game) return false;
    if (item.id === 'user-chat' && !features.ai) return false;
    return true;
  });
}

// ── Navigation ────────────────────────────────────────────────────────────────
function buildNav() {
  const nav = $('sidebar-nav');
  const mobileBar = $('mobile-top-nav');
  const items = getAllowedNavItems();
  
  if (nav) nav.innerHTML = '';
  if (mobileBar) mobileBar.innerHTML = '';

  for (const item of items) {
    if (item.section) {
      if (nav) nav.appendChild(el('div', 'nav-section-label', item.section));
      continue;
    }
    
    // Create for desktop sidebar
    if (nav) {
      const btn = el('button', 'nav-item');
      btn.dataset.page = item.id;
      btn.title = item.label;
      btn.innerHTML = `<i data-lucide="${item.icon}" class="nav-icon"></i><span class="nav-label">${item.label}</span>`;
      btn.addEventListener('click', () => navigate(item.id));
      nav.appendChild(btn);
    }
    
    // Create for mobile scrollable tab bar
    if (mobileBar) {
      const mBtn = el('button', 'nav-item');
      mBtn.dataset.page = item.id;
      mBtn.title = item.label;
      mBtn.innerHTML = `<i data-lucide="${item.icon}"></i><span>${item.label}</span>`;
      mBtn.addEventListener('click', () => navigate(item.id));
      mobileBar.appendChild(mBtn);
    }
  }
  
  if (mobileBar) {
    const logoutBtn = el('a', 'nav-item');
    logoutBtn.href = '/auth/logout';
    logoutBtn.title = 'Logout';
    logoutBtn.style.color = 'var(--red)';
    logoutBtn.style.textDecoration = 'none';
    logoutBtn.innerHTML = `<i data-lucide="log-out"></i><span>Logout</span>`;
    mobileBar.appendChild(logoutBtn);
  }

  if (window.lucide) {
    lucide.createIcons();
  }
}

window.addEventListener('popstate', (e) => {
  const urlPageId = getPageIdFromUrl();
  const targetPageId = (e.state && e.state.pageId) ? e.state.pageId : (urlPageId || '');
  const targetBase = targetPageId.split('?')[0];

  if (targetBase === 'wiki' && State.currentPage === 'wiki') {
    return;
  }

  navigate(targetPageId, false);
});

export async function navigate(pageId, pushState = true) {
  const baseRoute = pageId.split('?')[0].toLowerCase();

  // Update active state
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.page === baseRoute));
  State.currentPage = baseRoute;
  localStorage.setItem('moonstomper_page', pageId);

  if (pushState) {
    history.pushState({ pageId: baseRoute }, '', '/' + pageId);
  }

  // Set topbar title
  const allItems = Object.values(NAV_CONFIG).flat().filter(i => i.id === baseRoute);
  const label = allItems[0]?.label || 'Dashboard';
  $('topbar-title').textContent = label;

  // Permission check — redirect test/admin pages for test users
  if (State.user?.isTestUser) {
    const allowed = getAllowedNavItems().map(i => i.id);
    if (!allowed.includes(pageId) && !pageId.startsWith('wiki')) {
      const defaultPage = 'user-profile';
      return navigate(defaultPage, false);
    }
  }

  if (pageId.startsWith('wiki')) {
    document.body.classList.add('is-wiki');
  } else {
    document.body.classList.remove('is-wiki');
  }



  // Route
  const routes = {
    // User tier
    'user-events':    () => import('./modules/userEvents.js').then(m => m.renderUserEvents()),
    'user-profile':   () => import('./modules/userProfile.js').then(m => m.renderUserProfile()),
    'user-story':     () => { State.activeTownTab = 'campaign'; return navigate('user-game'); },
    'user-game':      () => import('./modules/userGame.js').then(m => m.renderUserGame()),
    'user-chat':      () => import('./modules/userChat.js').then(m => m.renderUserChat()),
    'user-memory':    () => import('./modules/userMemory.js').then(m => m.renderUserMemory()),
    'user-activity':  () => import('./modules/userActivity.js').then(m => m.renderUserActivity()),
    'user-keys':      () => import('./modules/userKeys.js').then(m => m.renderUserKeys()),
    // Server Admin tier
    'guild-select':   () => import('./modules/guildManagement.js').then(m => m.renderGuildSelect()),
    'guild-overview': () => import('./modules/guildManagement.js').then(m => m.renderGuildOverview()),
    'guild-members':  () => import('./modules/guildManagement.js').then(m => m.renderGuildMembers()),
    'guild-logs':     () => import('./modules/guildManagement.js').then(m => m.renderGuildLogs()),
    'guild-modules':  () => import('./modules/guildManagement.js').then(m => m.renderGuildModules()),
    'guild-analytics':() => import('./modules/guildManagement.js').then(m => m.renderGuildAnalytics()),
    'guild-events':   () => import('./modules/guildEvents.js').then(m => m.renderGuildEvents()),
    // Owner tier
    'owner-overview': () => import('./modules/ownerManagement.js').then(m => m.renderOwnerOverview()),
    'owner-analytics':() => import('./modules/ownerManagement.js').then(m => m.renderOwnerAnalytics()),
    'owner-servers':  () => import('./modules/ownerManagement.js').then(m => m.renderOwnerServers()),
    'owner-console':  () => import('./modules/ownerManagement.js').then(m => m.renderOwnerConsole()),
    'owner-database': () => import('./modules/ownerManagement.js').then(m => m.renderOwnerDatabase()),
    'owner-system':   () => import('./modules/ownerManagement.js').then(m => m.renderOwnerSystem()),
    'owner-controls': () => import('./modules/ownerManagement.js').then(m => m.renderOwnerControls()),
    'owner-keys':     () => import('./modules/ownerManagement.js').then(m => m.renderOwnerKeys()),
    // Wiki tier (lazy-loaded for non-wiki users)
    'wiki':           () => import('./wiki/index.js').then(m => m.renderWiki()),
    'wiki-admin':     () => import('./wiki/index.js').then(m => m.renderWikiAdmin()),
  };


  const fn = routes[baseRoute];
  if (fn) {
    if (baseRoute !== 'user-story') setLoading();
    try {
      await fn();
    } catch(err) {
      if (err && err.name !== 'AbortError') {
        console.error(err);
        toast('Failed to load module: ' + err.message, 'error');
      }
    }
  }
  else setLoading('<div class="empty-state"><div class="empty-icon">🔍</div><div class="empty-title">Page not found</div></div>');
}

function preloadAllDashboardModules() {
  const preload = () => {
    import('./modules/userEvents.js').catch(() => {});
    import('./modules/userProfile.js').catch(() => {});
    import('./modules/userGame.js').catch(() => {});
    import('./modules/userChat.js').catch(() => {});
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

// ── WebSocket ────────────────────────────────────────────────────────────────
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
    } catch (_) {}
  };
}

function handleWS(msg) {
  if (msg.event === 'story_update') {
    if (msg.userId === State.user.userId && State.currentPage === 'user-game' && State.activeTownTab === 'campaign') {
      console.log('🔄 [WebSocket Sync] Story progressed, reloading scene...');
      import('./modules/userGame.js').then(m => m.renderUserGame());
    }
  }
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
  if (msg.event === 'perfHistory') {
    State.perfHistory = msg.data;
  }
}

export function appendLogLine(entry) {
  const box = document.getElementById('live-log-box');
  if (!box) return;
  const line = el('div', `log-line ${entry.type}`);
  line.innerHTML = `<span class="log-timestamp">${new Date(entry.timestamp).toLocaleTimeString()}</span>${escHtml(entry.content)}`;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
  // Trim display to 100 lines
  while (box.children.length > 100) box.removeChild(box.firstChild);
}

export function updateTelemetryDisplay(data) {
  // Update live gauges if on console page
  const el = (id) => document.getElementById(id);
  if (el('tele-uptime')) el('tele-uptime').textContent = fmtUptime(data.uptime);
  if (el('tele-ping')) el('tele-ping').textContent = data.ping + 'ms';
  if (el('tele-cpu')) el('tele-cpu').textContent = (data.cpu || 0).toFixed(1) + '%';
  if (el('tele-mem-used')) el('tele-mem-used').textContent = fmtBytes(data.memory?.heapUsed || 0);
  if (el('tele-event-loop')) el('tele-event-loop').textContent = data.eventLoopLatency + 'ms';
  if (el('tele-db-mem')) el('tele-db-mem').textContent = data.dbLatency?.memory + 'ms';
  if (el('tele-db-game')) el('tele-db-game').textContent = data.dbLatency?.game + 'ms';

  // Sparklines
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

export function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ── Test/Demo User Banner ───────────────────────────────────────────────────
function showTestBanner(expiresAt) {
  const existing = document.getElementById('test-banner');
  if (existing) existing.remove();

  const banner = el('div', 'test-user-banner');
  banner.id = 'test-banner';
  banner.innerHTML = `
    <i data-lucide="alert-triangle" style="width:18px;height:18px;flex-shrink:0"></i>
    <span>Demo Mode — Session expires in <strong id="test-countdown">10:00</strong></span>
    <a href="/auth/logout" class="btn btn-sm" style="margin-left:auto;padding:4px 12px;background:rgba(0,0,0,0.2);border-radius:6px;color:inherit;text-decoration:none;font-weight:600;font-size:13px;white-space:nowrap">Exit Demo</a>
  `;
  document.body.prepend(banner);

  // Push sidebar and topbar down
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

  // Re-create Lucide icons in the banner
  if (window.lucide) {
    lucide.createIcons();
  }
}

// ── ── ── ── USER TIER PAGES ── ── ── ── ── ── ── ── ── ── ── ── ── ── ──

initContext({ $, api, toast, State, el, showConfirmDialog, showPromptDialog });
init();

// ── Keyboard Shortcuts ───────────────────────────────────────────────────────
registerShortcut('b', 'Toggle sidebar', function() { var btn = $('sidebar-toggle'); if (btn) btn.click(); });
registerShortcut('Ctrl+k', 'Command palette', function() { showCommandPalette(); });

// ── Auto-Reload on New Deploy ─────────────────────────────────────────────────
// Polls /api/version every 60s. Pauses when tab is backgrounded.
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
        toast('A new version of the dashboard is available. Please save your work and refresh.', 'info');
        knownVersion = version;
      }
    } catch (e) {}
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

