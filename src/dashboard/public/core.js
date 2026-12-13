import { escapeHtml } from './js/render-safe.js';
import { syncRouteAdsState } from './js/ads-guard.js';
import { offlineBannerHtml, isOffline, skeletonHtml } from './js/list-state.js';
import { openOverlay, closeOverlay, showOverlayConfirm, showDestructiveConfirm, showTypedConfirm } from './js/overlay.js';

const State = {
  user: null,
  currentPage: null,
  currentGuildId: null,
  ws: null,
  adsEnabled: undefined,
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





const NAV_CONFIG = {
  user: [
    { section: 'EXPLORE' },
    { id: 'user-events',   icon: 'calendar', label: 'Events' },
    { id: 'codes',         icon: 'ticket', label: 'Redeem Codes' },
    { id: 'guild-rewards', icon: 'gift', label: 'Guild Rewards' },
    { id: 'guild-public',  icon: 'building-2', label: 'Guild Overview' },
    { id: 'tournaments',   icon: 'trophy', label: 'Tournaments' },
    { id: 'wiki',          icon: 'book-open', label: 'Game Wiki' },
    { id: 'player-search', icon: 'search', label: 'Player Search' },
    { id: 'downloads',     icon: 'download', label: 'Download Apps' },

    { section: 'PERSONAL' },
    { id: 'chat',          icon: 'message-circle', label: 'Chat' },
    { id: 'me',            icon: 'user', label: 'Me' },
    { id: 'user-profile',  icon: 'user', label: 'My Profile' },
    { id: 'user-notifications', icon: 'bell', label: 'Notifications' },
    { id: 'user-chat',     icon: 'bot', label: 'AI Chat' },
    { id: 'user-memory',   icon: 'brain', label: 'AI Memories' },
    { id: 'user-activity', icon: 'activity', label: 'My Activity' },
    { id: 'user-keys',     icon: 'key', label: 'API Keys' },
  ],
  server_admin: [
    { section: 'EXPLORE' },
    { id: 'user-events',   icon: 'calendar', label: 'Events' },
    { id: 'guild-events',  icon: 'calendar-plus', label: 'Event Management' },
    { id: 'codes',         icon: 'ticket', label: 'Redeem Codes' },
    { id: 'guild-rewards', icon: 'gift', label: 'Guild Rewards' },
    { id: 'guild-public',  icon: 'building-2', label: 'Guild Overview' },
    { id: 'tournaments',   icon: 'trophy', label: 'Tournaments' },
    { id: 'wiki',          icon: 'book-open', label: 'Game Wiki' },
    { id: 'player-search', icon: 'search', label: 'Player Search' },
    { id: 'downloads',     icon: 'download', label: 'Download Apps' },

    { section: 'PERSONAL' },
    { id: 'chat',          icon: 'message-circle', label: 'Chat' },
    { id: 'me',            icon: 'user', label: 'Me' },
    { id: 'user-profile',  icon: 'user', label: 'My Profile' },
    { id: 'user-notifications', icon: 'bell', label: 'Notifications' },
    { id: 'user-chat',     icon: 'bot', label: 'AI Chat' },
    { id: 'user-memory',   icon: 'brain', label: 'AI Memories' },
    { id: 'user-activity', icon: 'activity', label: 'My Activity' },
    { id: 'user-keys',     icon: 'key', label: 'API Keys' },

    { section: 'GUILD MANAGEMENT' },
    { id: 'guild-select',  icon: 'server', label: 'My Servers' },
    { id: 'guild-overview',icon: 'bar-chart', label: 'Server Overview' },
    { id: 'guild-advanced-roster',icon: 'table', label: 'Advanced Roster' },
    { id: 'guild-members', icon: 'users', label: 'Away Members' },
    { id: 'guild-logs',    icon: 'clipboard-list', label: 'Command Logs' },
    { id: 'guild-modules', icon: 'wrench', label: 'Modules' },
    { id: 'guild-analytics',icon:'trending-up', label: 'Server Analytics' },
  ],
  owner: [
    { section: 'EXPLORE' },
    { id: 'user-events',   icon: 'calendar', label: 'Events' },
    { id: 'guild-events',  icon: 'calendar-plus', label: 'Event Management' },
    { id: 'codes',         icon: 'ticket', label: 'Redeem Codes' },
    { id: 'guild-rewards', icon: 'gift', label: 'Guild Rewards' },
    { id: 'guild-public',  icon: 'building-2', label: 'Guild Overview' },
    { id: 'tournaments',   icon: 'trophy', label: 'Tournaments' },
    { id: 'wiki',          icon: 'book-open', label: 'Game Wiki' },
    { id: 'player-search', icon: 'search', label: 'Player Search' },
    { id: 'downloads',     icon: 'download', label: 'Download Apps' },

    { section: 'PERSONAL' },
    { id: 'chat',          icon: 'message-circle', label: 'Chat' },
    { id: 'me',            icon: 'user', label: 'Me' },
    { id: 'user-profile',  icon: 'user', label: 'My Profile' },
    { id: 'user-notifications', icon: 'bell', label: 'Notifications' },
    { id: 'user-chat',     icon: 'bot', label: 'AI Chat' },
    { id: 'user-memory',   icon: 'brain', label: 'AI Memories' },
    { id: 'user-activity', icon: 'activity', label: 'My Activity' },
    { id: 'user-keys',     icon: 'key', label: 'API Keys' },

    { section: 'GUILD MANAGEMENT' },
    { id: 'guild-select',  icon: 'server', label: 'My Servers' },
    { id: 'guild-overview',icon: 'bar-chart', label: 'Server Overview' },
    { id: 'guild-advanced-roster',icon: 'table', label: 'Advanced Roster' },
    { id: 'guild-members', icon: 'users', label: 'Away Members' },
    { id: 'guild-logs',    icon: 'clipboard-list', label: 'Command Logs' },
    { id: 'guild-modules', icon: 'wrench', label: 'Modules' },
    { id: 'guild-analytics',icon:'trending-up', label: 'Server Analytics' },

    { section: 'MONITORING' },
    { id: 'owner-overview',icon: 'globe', label: 'Global Overview' },
    { id: 'owner-analytics',icon:'bar-chart-2', label: 'Global Analytics' },
    { id: 'owner-servers', icon: 'server', label: 'All Servers' },
    { id: 'owner-console', icon: 'terminal', label: 'Live Console' },
    { id: 'owner-system',  icon: 'cpu', label: 'System Stats' },

    { section: 'ADMINISTRATION' },
    { id: 'owner-controls',icon: 'sliders', label: 'Bot Controls' },
    { id: 'owner-storage', icon: 'hard-drive', label: 'Storage & Media' },
    { id: 'owner-keys',    icon: 'key', label: 'Contributed Keys' },
    { id: 'owner-database',icon: 'database', label: 'DB Explorer' },
    { id: 'wiki-admin',    icon: 'shield', label: 'Wiki Admin' },
  ],
};


const $ = id => document.getElementById(id);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
const fmt = n => n?.toLocaleString() ?? '—';
const ago = ts => { if (!ts) return '—'; const d = (Date.now() - ts) / 1000; if (d < 60) return `${Math.floor(d)}s ago`; if (d < 3600) return `${Math.floor(d/60)}m ago`; if (d < 86400) return `${Math.floor(d/3600)}h ago`; return `${Math.floor(d/86400)}d ago`; };
const fmtUptime = s => { const h = Math.floor(s/3600); const m = Math.floor((s%3600)/60); return `${h}h ${m}m`; };
const fmtBytes = b => { if (b < 1024) return b + ' B'; if (b < 1048576) return (b/1024).toFixed(1) + ' KB'; return (b/1048576).toFixed(1) + ' MB'; };


const formatBrowserLocalTime = ts => {
  if (!ts) return 'TBD';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return 'TBD';
  const day = String(d.getDate()).padStart(2, '0');
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = monthNames[d.getMonth()];
  const year = d.getFullYear();
  let timeStr = '';
  try {
    timeStr = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  } catch {
    timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  let tzName = '';
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(d);
    const tzPart = parts.find(p => p.type === 'timeZoneName');
    if (tzPart) tzName = tzPart.value;
  } catch {}
  return `${day} ${month} ${year}, ${timeStr}${tzName ? ' (' + tzName + ')' : ''}`;
};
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
  overlay.className = 'modal-backdrop google-anno-skip';

  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', title);
  modal.style.maxWidth = '400px';

  modal.innerHTML = `
    <div class="modal-header">
      <h2 class="modal-title">${escHtml(title)}</h2>
    </div>
    <div class="modal-body">${contentHtml}</div>
    <div class="modal-footer">
      <button id="modal-cancel-btn" class="btn btn-secondary">${cancelText}</button>
      <button id="modal-confirm-btn" class="btn btn-primary">${confirmText}</button>
    </div>
  `;

  const appEl = document.getElementById('app');
  if (appEl) appEl.setAttribute('aria-hidden', 'true');


  overlay._returnFocus = (document.activeElement instanceof HTMLElement) ? document.activeElement : null;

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



  const cancelBtn = modal.querySelector('#modal-cancel-btn');
  const confirmBtn = modal.querySelector('#modal-confirm-btn');

  cancelBtn.addEventListener('click', () => {
    if (onCancel) onCancel();
    closeModal();
  });

  confirmBtn.addEventListener('click', async () => {
    const shouldClose = onConfirm ? await onConfirm() : true;
    if (shouldClose !== false) {
      closeModal();
    }
  });

  requestAnimationFrame(() => trapFocus(modal));
}









function showConfirmDialog(message, confirmText = 'Confirm', cancelText = 'Cancel', options = {}) {
  const asHtml = Boolean(options) && options.html === true;
  return new Promise((resolve) => {
    showModal(
      'Confirm',
      asHtml ? String(message ?? '') : '<p data-confirm-message></p>',
      () => { resolve(true); closeModal(); },
      () => { resolve(false); },
      confirmText,
      cancelText
    );
    if (!asHtml && currentModal) {
      const body = currentModal.querySelector('[data-confirm-message]');
      if (body) body.textContent = String(message ?? '');
    }
  });
}












export const escHtml = escapeHtml;

function showPromptDialog(label, defaultValue = '', confirmText = 'OK', cancelText = 'Cancel') {
  return new Promise((resolve) => {
    const id = 'prompt-input-' + Date.now();


    const html = `<label class="form-label" for="${id}">${escHtml(label)}</label><input id="${id}" class="form-control" value="${escHtml(defaultValue)}" style="margin-top:6px" />`;
    showModal('Input', html, () => {
      const val = document.getElementById(id)?.value || '';
      resolve(val);
    }, () => { resolve(null); }, confirmText, cancelText);
  });
}

function closeModal() {
  if (currentModal) {
    if (currentModal._handleEscape) document.removeEventListener('keydown', currentModal._handleEscape);
    const returnFocus = currentModal._returnFocus;
    closeBackdrop(currentModal);
    currentModal = null;
    const appEl = document.getElementById('app');
    if (appEl) appEl.removeAttribute('aria-hidden');
    if (returnFocus && returnFocus.isConnected) {
      try { returnFocus.focus({ preventScroll: true }); } catch {}
    }
  }
}

const _enhancedModalStack = [];

function enhanceModal(overlay, closeFn) {
  const dialog = (overlay.classList && overlay.classList.contains('modal'))
    ? overlay
    : (overlay.querySelector ? (overlay.querySelector('.modal') || overlay) : overlay);
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  if (!dialog.getAttribute('aria-label')) {
    const titleEl = dialog.querySelector('.modal-title');
    if (titleEl && titleEl.textContent.trim()) dialog.setAttribute('aria-label', titleEl.textContent.trim());
  }
  const opener = (document.activeElement instanceof HTMLElement && !dialog.contains(document.activeElement))
    ? document.activeElement
    : null;
  const entry = { dialog, opener, cleaned: false, onKeyDown: null };

  function focusableEls() {
    return Array.from(dialog.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
      .filter(elm => !elm.disabled && elm.getClientRects().length > 0);
  }

  function cleanup() {
    if (entry.cleaned) return;
    entry.cleaned = true;
    document.removeEventListener('keydown', entry.onKeyDown);
    const idx = _enhancedModalStack.indexOf(entry);
    if (idx >= 0) _enhancedModalStack.splice(idx, 1);
    if (opener && opener.isConnected) {
      try { opener.focus({ preventScroll: true }); } catch {}
    }
  }

  entry.onKeyDown = function(e) {
    if (_enhancedModalStack[_enhancedModalStack.length - 1] !== entry) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      cleanup();
      if (closeFn) closeFn();
    } else if (e.key === 'Tab') {
      const focusables = focusableEls();
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !dialog.contains(document.activeElement)) { e.preventDefault(); last.focus(); }
      } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
        e.preventDefault(); first.focus();
      }
    }
  };

  _enhancedModalStack.push(entry);
  document.addEventListener('keydown', entry.onKeyDown);

  const initial = focusableEls()[0];
  if (initial) {
    try { initial.focus({ preventScroll: true }); } catch {}
  } else {
    if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
    try { dialog.focus({ preventScroll: true }); } catch {}
  }
  return cleanup;
}

const TOAST_SVG = {
  success: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
  error: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
  warning: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  info: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
};

const TOAST_DURATION_MS = 5000;

function toast(msg, type = 'info', action = null) {
  const icon = TOAST_SVG[type] || TOAST_SVG.info;
  const t = el('div', `toast ${type}`);
  t.setAttribute('role', type === 'error' ? 'alert' : 'status');

  t.innerHTML = '<span class="toast-icon">' + icon + '</span>'
    + (action ? '<button class="toast-action"></button>' : '')
    + '<button class="toast-dismiss" aria-label="Dismiss">&times;</button>';
  const msgEl = document.createElement('span');
  msgEl.className = 'toast-msg';
  msgEl.textContent = msg == null ? '' : String(msg);
  t.insertBefore(msgEl, t.querySelector('.toast-action') || t.querySelector('.toast-dismiss'));
  if (action) {
    t.querySelector('.toast-action').textContent = action.label;
  }
  const container = $('toast-container');
  if (!container) return;
  container.appendChild(t);

  let timer = null;
  let startedAt = 0;
  let remaining = TOAST_DURATION_MS;
  let removed = false;
  function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }
  function dismiss() {
    if (removed) return;
    removed = true;
    clearTimer();
    t.remove();
  }
  function arm() {
    clearTimer();
    startedAt = Date.now();
    timer = setTimeout(dismiss, Math.max(0, remaining));
  }
  function pause() {
    if (!timer) return;
    clearTimer();
    remaining = Math.max(0, remaining - (Date.now() - startedAt));
  }
  function resume() { if (remaining > 0) arm(); }

  t.querySelector('.toast-dismiss').addEventListener('click', dismiss);
  if (action) {
    t.querySelector('.toast-action').addEventListener('click', function() {
      try { action.fn(); } finally { dismiss(); }
    });
  }
  t.addEventListener('mouseenter', pause);
  t.addEventListener('mouseleave', resume);
  t.addEventListener('focusin', pause);
  t.addEventListener('focusout', function(e) {
    if (!t.contains(e.relatedTarget)) resume();
  });
  arm();
}

function showUndoToast(message, onUndo) {
  toast(message, 'info', { label: 'Undo', fn: onUndo });
}

function showOfflineBanner(message) {
  let banner = document.getElementById('ds-offline-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'ds-offline-banner';
    document.body.appendChild(banner);
  }
  banner.innerHTML = offlineBannerHtml({ message });
  return banner;
}

function hideOfflineBanner() {
  const banner = document.getElementById('ds-offline-banner');
  if (banner) banner.remove();
}

if (typeof window !== 'undefined') {
  window.addEventListener('offline', function() { showOfflineBanner(); });
  window.addEventListener('online', hideOfflineBanner);
  if (typeof document !== 'undefined' && isOffline()) showOfflineBanner();
}













const _apiCache = new Map();
const _apiPending = new Map();


const API_CACHE_MAX = 200;

function apiCacheKey(url, opts) {
  return url + '|' + JSON.stringify(opts.headers || {});
}

async function api(url, opts = {}) {
  const isGet = !opts.method || opts.method === 'GET';
  let targetUrl = url;
  if (isGet) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    targetUrl += `${sep}_t=${Date.now()}`;
  }
  const cacheKey = apiCacheKey(url, opts);
  const cacheTtl = opts.cacheTtl || 5000;


  const cacheEnabled = isGet && opts.cache !== false;

  if (cacheEnabled && _apiCache.has(cacheKey)) {
    const entry = _apiCache.get(cacheKey);
    if (Date.now() - entry.ts < cacheTtl) {

      _apiCache.delete(cacheKey);
      _apiCache.set(cacheKey, entry);
      return entry.data;
    }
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
      // Strip api()-only options (cache/timeout) so they never reach fetch
      // RequestInit - an invalid `cache` enum value throws in Chrome.
      const { cache: _apiCacheOpt, timeout: _apiTimeoutOpt, ...fetchOpts } = opts;
      const r = await fetch(targetUrl, { signal: controller.signal, cache: 'no-store', ...fetchOpts, headers: mergedHeaders });
      clearTimeout(timer);


      const contentType = (r.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        console.warn(`[API Response Warning]: Expected JSON from ${url}, but received HTML payload (server may be restarting).`);
        return null;
      }

      if (r.status === 401) {


        const here = window.location.pathname + window.location.search + window.location.hash;
        window.location.href = '/auth/login?next=' + encodeURIComponent(here === '/' ? '/' : here);
        return null;
      }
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

  if (cacheEnabled) {
    _apiPending.set(cacheKey, fetchPromise);
    fetchPromise.finally(() => {
      _apiPending.delete(cacheKey);
    });
    const result = await fetchPromise;
    if (result !== null) {
      _apiCache.set(cacheKey, { data: result, ts: Date.now() });


      if (_apiCache.size > API_CACHE_MAX) {
        const oldest = _apiCache.keys().next();
        if (!oldest.done) _apiCache.delete(oldest.value);
      }
    }
    return result;
  }

  const result = await fetchPromise;



  if (!isGet && result !== null) {
    _apiCache.clear();
  }
  return result;
}

function setLoading(html) {
  if (html === undefined) {
    html = skeletonHtml({ lines: 7 });
  }
  $('page-content').innerHTML = html;
}















const STUCK_SKELETON_MS = 15000;
let _stuckSkeletonTimer = null;

function clearStuckSkeletonWatch() {
  if (_stuckSkeletonTimer) {
    clearTimeout(_stuckSkeletonTimer);
    _stuckSkeletonTimer = null;
  }
}

function armStuckSkeletonWatch(onRetry) {
  clearStuckSkeletonWatch();
  _stuckSkeletonTimer = setTimeout(() => {
    _stuckSkeletonTimer = null;
    const host = $('page-content');


    if (!host || !host.querySelector('.skeleton-page')) return;
    host.innerHTML =
      '<div class="empty-state" style="text-align:center;padding:48px 24px">' +
      '<div style="margin-bottom:12px"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div>' +
      '<h2 style="margin:0 0 8px">Could not load this page</h2>' +
      '<p style="color:var(--text-muted);margin:0 0 20px;max-width:420px;margin-inline:auto">' +
      'The server did not respond. It may be restarting after a deploy.</p>' +
      '<button class="btn btn-primary" id="retry-page-btn">Try again</button>' +
      '</div>';
    const btn = $('retry-page-btn');
    if (btn) btn.addEventListener('click', () => { clearStuckSkeletonWatch(); onRetry(); });
  }, STUCK_SKELETON_MS);
}


function disarmStuckSkeletonWatch() {
  clearStuckSkeletonWatch();
}






const _reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;






function countUp(el) {
  if (!el || _reducedMotion()) return;
  const raw = (el.textContent || '').trim();
  const m = raw.match(/^([\d,]+(?:\.\d+)?)(.*)$/);
  if (!m) return;
  const suffix = m[2].trim();
  if (suffix && !/^(%|ms|s|m|h|d|B|KB|MB|GB|TB|x|×|ps)$/.test(suffix)) return;
  const target = parseFloat(m[1].replace(/,/g, ''));
  if (!isFinite(target)) return;
  const prev = parseFloat(el.dataset.prevValue);
  const from = isFinite(prev) ? prev : 0;
  if (from === target) { el.dataset.prevValue = String(target); return; }
  const isInitial = !isFinite(prev);
  const duration = isInitial ? 700 : 450;
  const dec = (m[1].split('.')[1] || '').length;
  const fmtVal = (v) => {
    if (dec > 0) {
      const s = v.toFixed(dec);
      const dot = s.indexOf('.');
      return Number(s.slice(0, dot)).toLocaleString() + s.slice(dot);
    }
    return Math.round(v).toLocaleString();
  };

  let delay = 0;
  try { delay = (parseFloat(getComputedStyle(el).animationDelay) || 0) * 1000; } catch {}
  el.dataset.prevValue = String(target);
  const start = performance.now() + delay;


  const tick = () => {
    const t = Math.min(1, Math.max(0, (performance.now() - start) / duration));
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = fmtVal(from + (target - from) * eased) + m[2];
    if (t < 1) {
      setTimeout(tick, 16);
    } else {
      el.textContent = raw;
      if (isInitial) {
        el.classList.remove('stat-landed');
        void el.offsetWidth;
        el.classList.add('stat-landed');
      }
    }
  };
  setTimeout(tick, Math.max(0, delay));
}



const _statsAnimatedRoute = new WeakMap();

function animateStats() {
  const pc = $('page-content');
  if (!pc) return;
  const route = document.body?.dataset?.page || '';
  if (_statsAnimatedRoute.get(pc) === route) return;
  _statsAnimatedRoute.set(pc, route);
  pc.querySelectorAll('.stat-value, .gauge-value').forEach(countUp);
}


const _textAnimatedSeen = new WeakSet();

function setTextAnimated(el, text) {
  if (!el) return;
  el.textContent = text;
  if (_textAnimatedSeen.has(el)) return;
  _textAnimatedSeen.add(el);
  countUp(el);
}



function closeBackdrop(backdrop) {
  if (!backdrop || !backdrop.isConnected) return;
  if (_reducedMotion()) { backdrop.remove(); return; }
  backdrop.classList.add('closing');
  setTimeout(() => { if (backdrop.isConnected) backdrop.remove(); }, 180);
}


function feedbackBtn(btn, successText = 'Done', ms = 1500) {
  if (!btn) return;
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.classList.add('is-success');
  btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> ' + successText;
  setTimeout(() => {
    btn.classList.remove('is-success');
    btn.innerHTML = original;
    btn.disabled = false;
  }, ms);
}

function badge(text, type = 'gray') {
  return `<span class="badge badge-${type}">${text}</span>`;
}

function initIcons(root) {
  if (window.lucide) lucide.createIcons({ root: root || document.body });
}

function ErrorState(title, detail) {
  return '<div class="empty-state" style="color:var(--red)"><div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div><div class="empty-title">' + title + '</div>' + (detail ? '<div class="empty-sub">' + detail + '</div>' : '') + '</div>';
}


// SH5: global search. One field over pages, wiki guides and players.
// Nav matches render instantly; wiki/player hits arrive debounced (250 ms)
// from the existing search APIs, capped at 5 each. A player hit opens
// Player Search pre-filtered to that player, where the card opens the
// player card (modules/playerSearch.js).
function showCommandPalette() {
  if (document.getElementById('cmd-palette-overlay')) return;
  var rawItems = State.user
    ? (NAV_CONFIG[State.user.role] || NAV_CONFIG.user)
    : [{ id: 'codes', label: 'Redeem Codes' }];
  var allItems = rawItems.filter(function(i) { return i && i.id && i.label; });

  var overlay = document.createElement('div');
  overlay.id = 'cmd-palette-overlay';
  overlay.className = 'cmd-palette-overlay';
  overlay.innerHTML = '<div class="cmd-palette" role="dialog" aria-modal="true" aria-label="Search guides and players">' +
    '<div class="cmd-palette-header"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>' +
    '<input id="cmd-palette-input" class="cmd-palette-input" placeholder="Search guides and players" aria-label="Search guides and players" aria-controls="cmd-palette-results" autofocus></div>' +
    '<div class="cmd-palette-results" id="cmd-palette-results" role="listbox" aria-label="Search results"></div></div>';

  document.body.appendChild(overlay);
  overlay.addEventListener('click', function(e) { if (e.target === overlay) closeCommandPalette(); });
  var input = document.getElementById('cmd-palette-input');
  var results = document.getElementById('cmd-palette-results');
  var activeIndex = 0;
  var searchToken = 0;
  var debounceTimer = null;
  var wikiHits = [];
  var playerHits = [];

  function paletteItems() {
    return Array.prototype.slice.call(results.querySelectorAll('.cmd-palette-item'));
  }

  function setActiveIndex(idx, focusIt) {
    var items = paletteItems();
    if (!items.length) return;
    activeIndex = ((idx % items.length) + items.length) % items.length;
    items.forEach(function(btn, i) {
      btn.setAttribute('aria-selected', i === activeIndex ? 'true' : 'false');
    });
    if (focusIt) items[activeIndex].focus();
  }

  function esc(s) { return escapeHtml(String(s == null ? '' : s)); }

  function renderResults(query) {
    var q = query.trim().toLowerCase();
    var filtered = q ? allItems.filter(function(i) { return i.label.toLowerCase().includes(q); }) : allItems;
    activeIndex = 0;
    var html = '';
    var idx = 0;
    function section(title, itemsHtml) {
      if (!itemsHtml) return;
      html += '<div class="cmd-palette-group" role="presentation">' + esc(title) + '</div>' + itemsHtml;
    }
    function item(btn) {
      var out = '<button type="button" class="cmd-palette-item" id="cmd-palette-item-' + idx + '" role="option" aria-selected="' + (idx === 0 ? 'true' : 'false') + '" ' + btn.attrs + '><span>' + btn.label + '</span>' + (btn.sub ? '<span class="cmd-palette-sub">' + btn.sub + '</span>' : '') + '</button>';
      idx++;
      return out;
    }
    section('Pages', filtered.map(function(i) {
      return item({ attrs: 'data-page="' + i.id + '"', label: esc(i.label) });
    }).join(''));
    section('Wiki guides', wikiHits.map(function(r) {
      return item({
        attrs: 'data-wiki-slug="' + esc(r.slug) + '"',
        label: esc(r.title || r.slug),
        sub: esc([r.category, r.summary].filter(Boolean).join(' · '))
      });
    }).join(''));
    section('Players', playerHits.map(function(r) {
      var name = r.game_username || r.username || '';
      return item({
        attrs: 'data-player-q="' + esc(name) + '"',
        label: esc(name),
        sub: esc('@' + (r.username || '') + (r.sect ? ' · ' + r.sect : ''))
      });
    }).join(''));
    if (!html) {
      results.innerHTML = '<div class="cmd-palette-empty">' + (q ? 'No results for "' + esc(query.trim()) + '". Try a guide title or a player name.' : 'No results') + '</div>';
      return;
    }
    results.innerHTML = html;
    results.querySelectorAll('.cmd-palette-item').forEach(function(btn) {
      btn.addEventListener('focus', function() {
        var items = paletteItems();
        var at = items.indexOf(btn);
        if (at >= 0) setActiveIndex(at, false);
      });
      btn.addEventListener('click', function() {
        closeCommandPalette();
        if (!window.navigate) return;
        var slug = btn.getAttribute('data-wiki-slug');
        var playerQ = btn.getAttribute('data-player-q');
        if (slug) { window.navigate('wiki?page=' + encodeURIComponent(slug)); return; }
        if (playerQ) { window.navigate('player-search?q=' + encodeURIComponent(playerQ)); return; }
        window.navigate(btn.getAttribute('data-page'));
      });
    });
  }

  function runRemoteSearch(query) {
    var token = ++searchToken;
    var term = query.trim();
    if (term.length < 2) { wikiHits = []; playerHits = []; renderResults(query); return; }
    var jobs = [api('/api/wiki/search?q=' + encodeURIComponent(term)).then(function(rows) {
      wikiHits = Array.isArray(rows) ? rows.slice(0, 5) : [];
    }).catch(function() { wikiHits = []; })];
    if (State.user) {
      jobs.push(api('/api/player-search?q=' + encodeURIComponent(term) + '&limit=8').then(function(data) {
        var rows = data && Array.isArray(data.results) ? data.results : [];
        playerHits = rows.slice(0, 5);
      }).catch(function() { playerHits = []; }));
    } else {
      playerHits = [];
    }
    Promise.all(jobs).then(function() {
      if (token !== searchToken || !document.getElementById('cmd-palette-overlay')) return;
      renderResults(input.value);
    });
  }

  renderResults('');
  input.addEventListener('input', function() {
    wikiHits = []; playerHits = [];
    renderResults(input.value);
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function() { runRemoteSearch(input.value); }, 250);
  });
  overlay.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') { closeCommandPalette(); return; }
    if (e.key === 'Tab') {
      var focusables = [input].concat(paletteItems());
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      var items = paletteItems();
      if (!items.length) return;
      e.preventDefault();
      var delta = e.key === 'ArrowDown' ? 1 : -1;
      var current = items.indexOf(document.activeElement);
      if (current < 0) current = activeIndex;
      setActiveIndex(current + delta, true);
    }
  });
  input.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      var items = paletteItems();
      var chosen = items[activeIndex] || items[0];
      if (chosen) { chosen.click(); }
    }
  });
  setTimeout(function() { input.focus(); }, 50);
}

function closeCommandPalette() {
  var el = document.getElementById('cmd-palette-overlay');
  if (!el) return;
  if (_reducedMotion()) { el.remove(); return; }
  el.classList.add('closing');
  setTimeout(function() { if (el.isConnected) el.remove(); }, 160);
}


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
    if (data && typeof data.adsEnabled === 'boolean') {
      State.adsEnabled = data.adsEnabled;
      syncRouteAdsState({ baseRoute: State.currentPage, adsEnabled: data.adsEnabled });
    }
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
  } catch {}
}
checkGlobalWebCacheVersion();
setInterval(checkGlobalWebCacheVersion, 45000);




(function() {
  if (!('sendBeacon' in navigator)) return;
  var samples = [];
  var reported = false;

  function send() {
    if (reported || !samples.length) return;
    reported = true;
    var payload = new Blob([JSON.stringify(samples)], { type: 'application/json' });
    try { navigator.sendBeacon('/api/rum', payload); } catch {}
  }

  function record(metric, value) {
    if (typeof value !== 'number' || !isFinite(value) || value <= 0) return;
    samples.push({ metric: metric, value: Math.round(value), path: window.location.pathname });
    if (samples.length >= 4) send();
  }

  try {
    if ('PerformanceObserver' in window) {
      var po = new PerformanceObserver(function(list) {
        for (var i = 0; i < list.getEntries().length; i++) {
          var e = list.getEntries()[i];
          record(e.entryType === 'largest-contentful-paint' ? 'lcp' : 'inp', e.entryType === 'largest-contentful-paint' ? e.startTime : e.duration);
        }
      });
      po.observe({ type: 'largest-contentful-paint', buffered: true });
      try { po.observe({ type: 'event', durationThreshold: 100, buffered: true }); } catch {}
      var clsPo = new PerformanceObserver(function(list) {
        var cls = 0;
        for (var i = 0; i < list.getEntries().length; i++) {
          var e = list.getEntries()[i];
          if (!e.hadRecentInput) cls += e.value;
        }
        if (cls > 0) record('cls', cls * 1000);
      });
      clsPo.observe({ type: 'layout-shift', buffered: true });
    }
    if (performance.getEntriesByType && performance.getEntriesByType('navigation').length) {
      var nav = performance.getEntriesByType('navigation')[0];
      record('ttfb', nav.responseStart - nav.requestStart);
    }
    var paintPo = new PerformanceObserver(function(list) {
      for (var i = 0; i < list.getEntries().length; i++) {
        var p = list.getEntries()[i];
        if (p.name === 'first-contentful-paint') record('fcp', p.startTime);
      }
    });
    paintPo.observe({ type: 'paint', buffered: true });
  } catch {}

  window.addEventListener('pagehide', send, { once: true });
  setTimeout(send, 5000);
})();


export { State, UserNamesCache, resolveUserNames, NAV_CONFIG, $, el, fmt, ago, fmtUptime, fmtBytes, formatBrowserLocalTime, showModal, showConfirmDialog, showPromptDialog, closeModal, enhanceModal, toast, showUndoToast, showOfflineBanner, hideOfflineBanner, openOverlay, closeOverlay, showOverlayConfirm, showDestructiveConfirm, showTypedConfirm, api, setLoading, armStuckSkeletonWatch, disarmStuckSkeletonWatch, badge, initIcons, ErrorState, registerShortcut, showCommandPalette, animateStats, setTextAnimated, closeBackdrop, feedbackBtn };
