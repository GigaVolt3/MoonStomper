// ── State ─────────────────────────────────────────────────────────────────────
const State = {
  user: null,           // { userId, username, avatar, role, managedGuilds }
  currentPage: null,
  currentGuildId: null,
  ws: null,
  perfHistory: { cpu: [], ram: [], timestamps: [] },
  dbBrowser: { dbType: 'memory', table: null, page: 1 },
};

const UserNamesCache = {};

async function resolveUserNames(ids) {
  const uniqueIds = [...new Set(ids)].map(String).filter(id => id && id.match(/^\d+$/) && !UserNamesCache[id]);
  if (uniqueIds.length === 0) return UserNamesCache;

  const data = await api(`/api/users/names?ids=${uniqueIds.join(',')}`);
  if (data) {
    for (const [id, name] of Object.entries(data)) {
      UserNamesCache[id] = name;
    }
  }
  return UserNamesCache;
}

// ── Navigation Config by Role ─────────────────────────────────────────────────
const NAV_CONFIG = {
  user: [
    { section: 'COMMUNITY & EVENTS' },
    { id: 'user-events',   icon: 'calendar', label: 'Events' },
    { id: 'user-game',     icon: 'swords', label: 'Game Character' },
    { id: 'wiki',          icon: 'book-open', label: 'Game Wiki' },

    { section: 'PERSONAL HUB' },
    { id: 'user-profile',  icon: 'user', label: 'My Profile' },
    { id: 'user-chat',     icon: 'bot', label: 'AI Chat' },
    { id: 'user-memory',   icon: 'brain', label: 'AI Memories' },
    { id: 'user-activity', icon: 'activity', label: 'My Activity' },
    { id: 'user-keys',     icon: 'key', label: 'API Keys' },
  ],
  server_admin: [
    { section: 'COMMUNITY & EVENTS' },
    { id: 'user-events',   icon: 'calendar', label: 'Events' },
    { id: 'guild-events',  icon: 'calendar-plus', label: 'Event Creation' },
    { id: 'user-game',     icon: 'swords', label: 'Game Character' },
    { id: 'wiki',          icon: 'book-open', label: 'Game Wiki' },

    { section: 'PERSONAL HUB' },
    { id: 'user-profile',  icon: 'user', label: 'My Profile' },
    { id: 'user-chat',     icon: 'bot', label: 'AI Chat' },
    { id: 'user-memory',   icon: 'brain', label: 'AI Memories' },
    { id: 'user-activity', icon: 'activity', label: 'My Activity' },
    { id: 'user-keys',     icon: 'key', label: 'API Keys' },

    { section: 'SERVER MANAGEMENT' },
    { id: 'guild-select',  icon: 'server', label: 'My Servers' },
    { id: 'guild-overview',icon: 'bar-chart', label: 'Server Overview' },
    { id: 'guild-members', icon: 'users', label: 'Away Members' },
    { id: 'guild-logs',    icon: 'clipboard-list', label: 'Command Logs' },
    { id: 'guild-modules', icon: 'wrench', label: 'Modules' },
    { id: 'guild-analytics',icon:'trending-up', label: 'Analytics' },
  ],
  owner: [
    { section: 'COMMUNITY & EVENTS' },
    { id: 'user-events',   icon: 'calendar', label: 'Events' },
    { id: 'guild-events',  icon: 'calendar-plus', label: 'Event Creation' },
    { id: 'user-game',     icon: 'swords', label: 'Game Character' },
    { id: 'wiki',          icon: 'book-open', label: 'Game Wiki' },

    { section: 'PERSONAL HUB' },
    { id: 'user-profile',  icon: 'user', label: 'My Profile' },
    { id: 'user-chat',     icon: 'bot', label: 'AI Chat' },
    { id: 'user-memory',   icon: 'brain', label: 'AI Memories' },
    { id: 'user-activity', icon: 'activity', label: 'My Activity' },
    { id: 'user-keys',     icon: 'key', label: 'API Keys' },

    { section: 'BOT OVERVIEW' },
    { id: 'owner-overview',icon: 'globe', label: 'Global Overview' },
    { id: 'owner-analytics',icon:'bar-chart-2', label: 'Analytics' },
    { id: 'owner-servers', icon: 'server', label: 'All Servers' },

    { section: 'ADMIN CONTROL & INFRASTRUCTURE' },
    { id: 'wiki-admin',    icon: 'shield', label: 'Wiki Admin' },
    { id: 'owner-controls',icon: 'sliders', label: 'Bot Controls' },
    { id: 'owner-keys',    icon: 'key', label: 'Contributed Keys' },
    { id: 'owner-console', icon: 'terminal', label: 'Live Console' },
    { id: 'owner-database',icon: 'database', label: 'DB Explorer' },
    { id: 'owner-system',  icon: 'cpu', label: 'System Stats' },
  ],
};

// ── DOM Helpers ───────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
const fmt = n => n?.toLocaleString() ?? '—';
const ago = ts => { if (!ts) return '—'; const d = (Date.now() - ts) / 1000; if (d < 60) return `${Math.floor(d)}s ago`; if (d < 3600) return `${Math.floor(d/60)}m ago`; if (d < 86400) return `${Math.floor(d/3600)}h ago`; return `${Math.floor(d/86400)}d ago`; };
const fmtUptime = s => { const h = Math.floor(s/3600); const m = Math.floor((s%3600)/60); return `${h}h ${m}m`; };
const fmtBytes = b => { if (b < 1024) return b + ' B'; if (b < 1048576) return (b/1024).toFixed(1) + ' KB'; return (b/1048576).toFixed(1) + ' MB'; };
let currentModal = null;

function removeModalStyles(el) {
  const els = el.querySelectorAll('[style]');
  for (let i = 0; i < els.length; i++) els[i].removeAttribute('style');
}

function trapFocus(container) {
  const focusable = container.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  first.focus();
  container.addEventListener('keydown', function handler(e) {
    if (e.key === 'Tab') {
      if (e.shiftKey) {
        if (document.activeElement === first) { e.preventDefault(); last.focus(); }
      } else {
        if (document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }
  });
}

function showModal(title, contentHtml, onConfirm, onCancel = null, confirmText = 'Confirm', cancelText = 'Cancel') {
  if (currentModal) closeModal();

  const overlay = document.createElement('div');
  overlay.className = 'modal-backdrop';

  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', title);
  modal.style.maxWidth = '400px';

  modal.innerHTML = `
    <div class="modal-header">
      <h2 class="modal-title">${title}</h2>
    </div>
    <div class="modal-body">${contentHtml}</div>
    <div class="modal-footer">
      <button id="modal-cancel-btn" class="btn btn-secondary">${cancelText}</button>
      <button id="modal-confirm-btn" class="btn btn-primary">${confirmText}</button>
    </div>
  `;

  const appEl = document.getElementById('app');
  if (appEl) appEl.setAttribute('aria-hidden', 'true');

  removeModalStyles(modal);
  overlay.appendChild(modal);
  document.body.appendChild(overlay);
  currentModal = overlay;

  overlay._handleEscape = function(e) {
    if (e.key === 'Escape') {
      if (onCancel) onCancel();
      closeModal();
    }
  };
  document.addEventListener('keydown', overlay._handleEscape);

  document.getElementById('modal-cancel-btn').addEventListener('click', () => {
    if (onCancel) onCancel();
    closeModal();
  });

  document.getElementById('modal-confirm-btn').addEventListener('click', async () => {
    const shouldClose = onConfirm ? await onConfirm() : true;
    if (shouldClose !== false) {
      closeModal();
    }
  });

  requestAnimationFrame(() => trapFocus(modal));
}

function showConfirmDialog(message, confirmText = 'Confirm', cancelText = 'Cancel') {
  return new Promise((resolve) => {
    showModal('Confirm', `<p>${message}</p>`, () => { resolve(true); closeModal(); }, () => { resolve(false); }, confirmText, cancelText);
  });
}

function showPromptDialog(label, defaultValue = '', confirmText = 'OK', cancelText = 'Cancel') {
  return new Promise((resolve) => {
    const id = 'prompt-input-' + Date.now();
    const html = `<label class="form-label" for="${id}">${label}</label><input id="${id}" class="form-control" value="${defaultValue}" style="margin-top:6px" />`;
    showModal('Input', html, () => {
      const val = document.getElementById(id)?.value || '';
      resolve(val);
    }, () => { resolve(null); }, confirmText, cancelText);
  });
}

function closeModal() {
  if (currentModal) {
    if (currentModal._handleEscape) document.removeEventListener('keydown', currentModal._handleEscape);
    currentModal.remove();
    currentModal = null;
    const appEl = document.getElementById('app');
    if (appEl) appEl.removeAttribute('aria-hidden');
  }
}

const TOAST_SVG = {
  success: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
  error: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
  warning: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  info: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
};

function toast(msg, type = 'info', action = null) {
  const icon = TOAST_SVG[type] || TOAST_SVG.info;
  const t = el('div', `toast ${type}`);
  t.innerHTML = '<span class="toast-icon">' + icon + '</span><span class="toast-msg">' + msg + '</span>' + (action ? '<button class="toast-action">' + action.label + '</button>' : '') + '<button class="toast-dismiss" aria-label="Dismiss">&times;</button>';
  const container = $('toast-container');
  container.appendChild(t);
  t.querySelector('.toast-dismiss').addEventListener('click', function() { t.remove(); });
  if (action) {
    t.querySelector('.toast-action').addEventListener('click', function() { action.fn(); t.remove(); });
  }
  var autoRemove = setTimeout(function() { if (t.parentNode) t.remove(); }, 4000);
  t.addEventListener('mouseenter', function() { clearTimeout(autoRemove); });
  t.addEventListener('mouseleave', function() { autoRemove = setTimeout(function() { if (t.parentNode) t.remove(); }, 2000); });
}

const _apiCache = new Map();
const _apiPending = new Map();
const API_CACHE_MAX = 200;

// Any write invalidates the read cache. Without this, a mutation followed by a
// re-fetch inside the TTL window would render pre-write data — the classic
// stale-state bug that makes an optimistic UI silently disagree with the server.
function invalidateApiCache() {
  _apiCache.clear();
}

async function api(url, opts = {}) {
  const isGet = !opts.method || opts.method === 'GET';
  let targetUrl = url;
  if (isGet) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    targetUrl += `${sep}_t=${Date.now()}`;
  }
  // Key on the ORIGINAL url: `targetUrl` carries a per-millisecond cache-buster,
  // so keying on it made every entry unique and disabled both the response cache
  // and in-flight request dedup entirely.
  const cacheKey = url + '|' + JSON.stringify(opts.headers || {});
  const cacheTtl = opts.cacheTtl || 5000;

  if (isGet && _apiCache.has(cacheKey)) {
    const entry = _apiCache.get(cacheKey);
    if (Date.now() - entry.ts < cacheTtl) return entry.data;
    _apiCache.delete(cacheKey);
  }

  if (isGet && _apiPending.has(cacheKey)) {
    return _apiPending.get(cacheKey);
  }

  const fetchPromise = (async () => {
    const controller = new AbortController();
    const timeoutMs = opts.timeout || 10000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const isFormData = opts.body instanceof FormData;
      const defaultHeaders = isFormData ? {} : { 'Content-Type': 'application/json' };
      const cacheHeaders = { 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' };
      const mergedHeaders = { ...defaultHeaders, ...cacheHeaders, ...(opts.headers || {}) };
      const r = await fetch(targetUrl, { signal: controller.signal, cache: 'no-store', ...opts, headers: mergedHeaders });
      clearTimeout(timer);

      // Guard against HTML payloads returned instead of JSON (server restarting / proxy error / auth redirect)
      const contentType = (r.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        console.warn(`[API Response Warning]: Expected JSON from ${url}, but received HTML payload (server may be restarting).`);
        return null;
      }

      if (r.status === 401) { window.location.href = '/auth/login'; return null; }
      if (r.status === 403) {
        const errData = await r.json().catch(() => ({}));
        if (errData.isTestUser) {
          toast('This feature is not available in demo mode. Sign in with Discord for full access.', 'warning');
        } else {
          toast('You do not have permission for that action.', 'error');
        }
        return null;
      }
      if (!r.ok) {
        const data = await r.json().catch(() => ({}));
        toast(data.error || `Error ${r.status}`, 'error');
        return null;
      }

      let result;
      const text = await r.text();
      try {
        result = JSON.parse(text);
      } catch (err) {
        if (r.status >= 500) {
          toast('Server is restarting or temporarily unavailable. Retrying...', 'warning');
        } else {
          console.error(`[API Parse Error for ${url}]:`, err.message);
          toast(`Server returned an unexpected response (${r.status})`, 'error');
        }
        return null;
      }
      return result;
    } catch (e) {
      clearTimeout(timer);
      if (e.name === 'AbortError') {
        console.error('[API Timeout]:', url);
        toast(`Request timed out: ${url}`, 'error');
      } else {
        console.error(`[API Fetch Error for ${url}]:`, e);
        toast(`Network error: ${e.message}`, 'error');
      }
      return null;
    }
  })();

  if (isGet) {
    _apiPending.set(cacheKey, fetchPromise);
    fetchPromise.finally(() => {
      _apiPending.delete(cacheKey);
    });
    const result = await fetchPromise;
    if (result !== null) {
      // Simple FIFO bound: the dashboard has a fixed set of endpoints, so this
      // only ever trims on pathological query-string churn.
      if (_apiCache.size >= API_CACHE_MAX) {
        _apiCache.delete(_apiCache.keys().next().value);
      }
      _apiCache.set(cacheKey, { data: result, ts: Date.now() });
    }
    return result;
  }

  // A write may have changed anything the cached GETs describe.
  return fetchPromise.finally(invalidateApiCache);
}

function setLoading(html) {
  if (html === undefined) {
    html = '<div class="skeleton-page">' +
      '<div class="skeleton-block" style="height:32px;width:40%;margin-bottom:24px"></div>' +
      '<div class="skeleton-block" style="height:16px;width:100%;margin-bottom:8px"></div>' +
      '<div class="skeleton-block" style="height:16px;width:85%;margin-bottom:8px"></div>' +
      '<div class="skeleton-block" style="height:16px;width:60%;margin-bottom:24px"></div>' +
      '<div class="skeleton-block" style="height:120px;width:100%;margin-bottom:16px"></div>' +
      '<div class="skeleton-block" style="height:16px;width:90%;margin-bottom:8px"></div>' +
      '<div class="skeleton-block" style="height:16px;width:70%"></div>' +
      '</div>';
  }
  $('page-content').innerHTML = html;
}

function badge(text, type = 'gray') {
  return `<span class="badge badge-${type}">${text}</span>`;
}

function initIcons(root) {
  if (window.lucide) lucide.createIcons({ root: root || document.body });
}

function EmptyState(icon, title, subtitle) {
  const i = icon || '🔍';
  return '<div class="empty-state"><div class="empty-icon">' + i + '</div><div class="empty-title">' + title + '</div>' + (subtitle ? '<div class="empty-sub">' + subtitle + '</div>' : '') + '</div>';
}

function ErrorState(title, detail) {
  return '<div class="empty-state" style="color:var(--red)"><div class="empty-icon">⚠️</div><div class="empty-title">' + title + '</div>' + (detail ? '<div class="empty-sub">' + detail + '</div>' : '') + '</div>';
}

async function syncHUD() {
  // Global topbar HUD has been removed.
}

// ── Command Palette (⌘K) ──────────────────────────────────────────────────────
function showCommandPalette() {
  if (document.getElementById('cmd-palette-overlay')) return;
  var allItems = [];
  for (var key in NAV_CONFIG) {
    allItems = allItems.concat(NAV_CONFIG[key]);
  }

  var overlay = document.createElement('div');
  overlay.id = 'cmd-palette-overlay';
  overlay.className = 'cmd-palette-overlay';
  overlay.innerHTML = '<div class="cmd-palette" role="dialog" aria-label="Command palette">' +
    '<div class="cmd-palette-header"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>' +
    '<input id="cmd-palette-input" class="cmd-palette-input" placeholder="Type to search..." autofocus></div>' +
    '<div class="cmd-palette-results" id="cmd-palette-results"></div></div>';

  document.body.appendChild(overlay);
  overlay.addEventListener('click', function(e) { if (e.target === overlay) closeCommandPalette(); });
  var input = document.getElementById('cmd-palette-input');
  var results = document.getElementById('cmd-palette-results');

  function renderResults(query) {
    var q = query.toLowerCase();
    var filtered = q ? allItems.filter(function(i) { return i.label.toLowerCase().includes(q); }) : allItems;
    if (!filtered.length) { results.innerHTML = '<div class="cmd-palette-empty">No results</div>'; return; }
    results.innerHTML = filtered.map(function(i) {
      return '<button class="cmd-palette-item" data-page="' + i.id + '"><span>' + i.label + '</span></button>';
    }).join('');
    results.querySelectorAll('.cmd-palette-item').forEach(function(btn) {
      btn.addEventListener('click', function() {
        closeCommandPalette();
        var pageId = btn.getAttribute('data-page');
        if (window.navigate) window.navigate(pageId);
      });
    });
  }

  renderResults('');
  input.addEventListener('input', function() { renderResults(input.value); });
  input.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') closeCommandPalette();
    if (e.key === 'Enter') {
      var first = results.querySelector('.cmd-palette-item');
      if (first) { first.click(); }
    }
  });
  setTimeout(function() { input.focus(); }, 50);
}

function closeCommandPalette() {
  var el = document.getElementById('cmd-palette-overlay');
  if (el) el.remove();
}

// ── Keyboard Shortcuts ────────────────────────────────────────────────────────
const _shortcuts = [];

function registerShortcut(keyCombo, description, fn) {
  _shortcuts.push({ keyCombo, description, fn });
}

document.addEventListener('keydown', function(e) {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return;
  var ctrl = e.ctrlKey || e.metaKey;
  for (var i = 0; i < _shortcuts.length; i++) {
    var s = _shortcuts[i];
    var parts = s.keyCombo.split('+');
    var needsCtrl = parts.length > 1 && parts[0] === 'Ctrl';
    var key = parts[needsCtrl ? 1 : 0];
    if (needsCtrl && !ctrl) continue;
    if (e.key.toLowerCase() === key.toLowerCase()) {
      e.preventDefault();
      s.fn();
      return;
    }
  }
});

// ── Global Website Cache Version Auto-Buster ────────────────────────────────
async function checkGlobalWebCacheVersion() {
  try {
    const res = await fetch(`/api/system/version?_t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Accept': 'application/json', 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' }
    });
    if (!res.ok) return;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return;

    const data = await res.json();
    if (data && data.version && (typeof data.version === 'number' || typeof data.version === 'string')) {
      const serverVer = String(data.version);
      if (!serverVer || serverVer === 'undefined' || serverVer === 'null') return;

      const localVer = localStorage.getItem('app_cache_version');
      if (!localVer) {
        localStorage.setItem('app_cache_version', serverVer);
        return;
      }

      if (localVer !== 'undefined' && localVer !== 'null' && localVer !== serverVer) {
        localStorage.setItem('app_cache_version', serverVer);
        console.log(`🚀 New website version detected (${serverVer})! Reloading fresh site code...`);
        location.reload(true);
        return;
      }
      localStorage.setItem('app_cache_version', serverVer);
    }
  } catch (_) {}
}
checkGlobalWebCacheVersion();
setInterval(checkGlobalWebCacheVersion, 45000);

// ── Init ──────────────────────────────────────────────────────────────────────
export { State, UserNamesCache, resolveUserNames, NAV_CONFIG, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, showPromptDialog, closeModal, toast, api, invalidateApiCache, setLoading, badge, syncHUD, initIcons, EmptyState, ErrorState, registerShortcut, showCommandPalette, closeCommandPalette };
