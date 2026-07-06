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
    { id: 'user-profile',  icon: 'user', label: 'My Profile' },
    { id: 'wiki',          icon: 'book-open', label: 'Game Wiki' },
    { id: 'user-game',     icon: 'swords', label: 'Game Character' },
    { id: 'user-chat',     icon: 'bot', label: 'AI Chat' },
    { id: 'user-memory',   icon: 'brain', label: 'AI Memories' },
    { id: 'user-activity', icon: 'activity', label: 'My Activity' },
    { id: 'user-keys',     icon: 'key', label: 'API Keys' },
    { section: 'KNOWLEDGE BASE' },
  ],
  server_admin: [
    { section: 'MY ACCOUNT' },
    { id: 'user-profile',  icon: 'user', label: 'My Profile' },
    { id: 'wiki',          icon: 'book-open', label: 'Game Wiki' },
    { id: 'user-game',     icon: 'swords', label: 'Game Character' },
    { id: 'user-chat',     icon: 'bot', label: 'AI Chat' },
    { id: 'user-activity', icon: 'activity', label: 'My Activity' },
    { id: 'user-keys',     icon: 'key', label: 'API Keys' },
    { section: 'KNOWLEDGE BASE' },
    { section: 'SERVER MANAGEMENT' },
    { id: 'guild-select',  icon: 'server', label: 'My Servers' },
    { id: 'guild-overview',icon: 'bar-chart', label: 'Server Overview' },
    { id: 'guild-events',  icon: 'calendar', label: 'Events & Templates' },
    { id: 'guild-members', icon: 'users', label: 'Away Members' },
    { id: 'guild-logs',    icon: 'clipboard-list', label: 'Command Logs' },
    { id: 'guild-modules', icon: 'wrench', label: 'Modules' },
    { id: 'guild-analytics',icon:'trending-up', label: 'Analytics' },
  ],
  owner: [
    { section: 'BOT OVERVIEW' },
    { id: 'owner-overview',icon: 'globe', label: 'Global Overview' },
    { id: 'wiki',          icon: 'book-open', label: 'Game Wiki' },
    { id: 'owner-analytics',icon:'bar-chart-2', label: 'Analytics' },
    { id: 'owner-servers', icon: 'server', label: 'All Servers' },
    { id: 'guild-events',  icon: 'calendar', label: 'Events & Templates' },
    { section: 'INFRASTRUCTURE' },
    { id: 'owner-console', icon: 'terminal', label: 'Live Console' },
    { id: 'owner-database',icon: 'database', label: 'DB Explorer' },
    { id: 'owner-system',  icon: 'cpu', label: 'System Stats' },
    { section: 'CONTROLS' },
    { id: 'owner-controls',icon: 'sliders', label: 'Bot Controls' },
    { section: 'MY ACCOUNT' },
    { id: 'user-profile',  icon: 'user', label: 'My Profile' },
    { id: 'user-game',     icon: 'swords', label: 'Game Character' },
    { id: 'user-chat',     icon: 'bot', label: 'AI Chat' },
    { id: 'user-memory',   icon: 'brain', label: 'AI Memories' },
    { id: 'user-activity', icon: 'activity', label: 'My Activity' },
    { id: 'user-keys',     icon: 'key', label: 'API Keys' },
    { section: 'KNOWLEDGE BASE' },
    { id: 'wiki-admin',    icon: 'shield', label: 'Wiki Admin' },
    { section: 'MANAGEMENT' },
    { id: 'owner-keys',    icon: 'key', label: 'Contributed Keys' },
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

function showModal(title, contentHtml, onConfirm, onCancel = null, confirmText = 'Confirm', cancelText = 'Cancel') {
  if (currentModal) closeModal();

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.className = 'modal-overlay wiki-overlay';

  const modal = document.createElement('div');
  modal.className = 'modal-content';
  modal.style.cssText = 'background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 12px; padding: 24px; max-width: 400px; width: 90%; box-shadow: 0 10px 40px rgba(0,0,0,0.5);';

  modal.innerHTML = `
    <h3 style="margin: 0 0 1rem 0; font-family: var(--font-cinzel); font-size: 1.5rem; color: var(--text-primary); border-bottom: 1px solid var(--border-color); padding-bottom: 0.5rem;">${title}</h3>
    <div style="margin-bottom: 1.5rem; color: var(--text-secondary);">${contentHtml}</div>
    <div style="display: flex; justify-content: flex-end; gap: 12px;">
      <button id="modal-cancel-btn" class="btn btn-secondary">${cancelText}</button>
      <button id="modal-confirm-btn" class="btn btn-primary">${confirmText}</button>
    </div>
  `;

  overlay.appendChild(modal);
  document.body.appendChild(overlay);
  currentModal = overlay;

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
}

function closeModal() {
  if (currentModal) {
    currentModal.remove();
    currentModal = null;
  }
}

function toast(msg, type = 'info') {
  const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };
  const t = el('div', `toast ${type}`);
  t.innerHTML = `<span class="toast-icon">${icons[type] || 'ℹ️'}</span><span>${msg}</span>`;
  $('toast-container').appendChild(t);
  setTimeout(() => t.remove(), 4000);
}

async function api(url, opts = {}) {
  const controller = new AbortController();
  const timeoutMs = opts.timeout || 10000;
  const timer = setTimeout(() => controller.abort(), timeoutMs); // configurable timeout
  try {
    const isFormData = opts.body instanceof FormData;
    const defaultHeaders = isFormData ? {} : { 'Content-Type': 'application/json' };
    const mergedHeaders = { ...defaultHeaders, ...(opts.headers || {}) };
    const r = await fetch(url, { signal: controller.signal, ...opts, headers: mergedHeaders });
    clearTimeout(timer);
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
    const result = await r.clone().json().catch(async (err) => {
      const text = await r.text();
      console.error(`[API Parse Error for ${url}]:`, err.message);
      console.error(`[Raw Response for ${url}]:`, text.substring(0, 200));
      throw err;
    });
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
}

function setLoading(html = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading...</p></div>') {
  $('page-content').innerHTML = html;
}

function badge(text, type = 'gray') {
  return `<span class="badge badge-${type}">${text}</span>`;
}

async function syncHUD() {
  // Global topbar HUD has been removed.
}

// ── Init ──────────────────────────────────────────────────────────────────────
export { State, UserNamesCache, resolveUserNames, NAV_CONFIG, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, syncHUD };
