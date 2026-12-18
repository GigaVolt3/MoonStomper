import { escapeHtml } from '../js/render-safe.js';

// M3 Manage shell (web): nine sections over the guild-admin pages,
// a pinned server switcher, and legacy route preservation.
// Section content renders through the existing modules (guildManagement,
// guildEvents, guildRewards, guildCodesAdmin); this shell only adds
// navigation, the switcher and the section landing page, so every old
// guild-* URL keeps working unchanged.

export const MANAGE_SECTIONS = [
  { id: 'overview', label: 'Overview', route: 'manage-overview', description: 'Commands, members and what needs attention' },
  { id: 'members', label: 'Members', route: 'manage-members', description: 'Roster, away list and join requests' },
  { id: 'events', label: 'Events', route: 'manage-events', description: 'Upcoming events and the event editor' },
  { id: 'rewards', label: 'Rewards', route: 'manage-rewards', description: 'Reward cards, players, hand-out and schedules' },
  { id: 'codes', label: 'Redeem codes', route: 'manage-codes', description: 'Codes and auto-post for this server' },
  { id: 'notifications', label: 'Notifications', route: 'manage-notifications', description: 'Notification policy switches and enforcement' },
  { id: 'modules', label: 'Modules', route: 'manage-modules', description: 'Profiles, AI chat, Events and Notifications modules' },
  { id: 'settings', label: 'Settings', route: 'manage-settings', description: 'Server channels, language, prefix and Groq key' },
  { id: 'insights', label: 'Insights', route: 'manage-insights', description: 'Usage stats, top users and the command log' },
];

const SECTION_IDS = new Set(MANAGE_SECTIONS.map((s) => s.id));

// Legacy base route -> Manage section id. guild-public and guild-rewards
// are member pages (Me), so they stay out of the shell.
const LEGACY_ROUTE_SECTION = {
  'guild-overview': 'overview',
  'guild-members': 'members',
  'guild-advanced-roster': 'members',
  'guild-events': 'events',
  'guild-modules': 'modules',
  'guild-analytics': 'insights',
  'guild-logs': 'insights',
};

function baseOf(route) {
  return String(route || '').split('?')[0].toLowerCase().replace(/^\/+/, '');
}

export function sectionForRoute(route) {
  const base = baseOf(route);
  if (base.startsWith('manage-')) {
    const id = base.slice('manage-'.length);
    return SECTION_IDS.has(id) ? id : null;
  }
  return LEGACY_ROUTE_SECTION[base] || null;
}

export function isManageRoute(route) {
  const base = baseOf(route);
  if (base === 'manage' || base.startsWith('manage-') || base === 'wiki-admin') return true;
  // guild-rewards and guild-public are member (Me) pages, not Manage pages.
  return base.startsWith('guild-') && base !== 'guild-public' && base !== 'guild-rewards';
}

const CHROME_ID = 'manage-chrome';

function navButton(sectionId, label, route) {
  return `<button type="button" class="manage-subnav-link" data-manage-section="${escapeHtml(sectionId)}" data-click="app.navigate" data-page="${escapeHtml(route)}">${escapeHtml(label)}</button>`;
}

function buildChrome() {
  const chrome = document.createElement('div');
  chrome.id = CHROME_ID;
  chrome.className = 'manage-chrome google-anno-skip';
  const links = MANAGE_SECTIONS.map((s) => navButton(s.id, s.label, s.route)).join('');
  chrome.innerHTML = `
    <div class="manage-chrome-bar">
      <button type="button" class="btn btn-ghost btn-sm manage-back" data-click="app.navigate" data-page="manage" aria-label="Back to all Manage sections">&larr; Back</button>
      <span class="manage-chrome-title">Manage</span>
      <label class="manage-server-label" for="manage-server-select">Server</label>
      <select id="manage-server-select" class="manage-server-select" aria-label="Server to manage">
        <option value="">Loading servers...</option>
      </select>
      <span class="manage-server-fallback" hidden>Server switcher unavailable. <button type="button" class="btn btn-secondary btn-sm" data-click="app.navigate" data-page="guild-select">Choose a server</button></span>
    </div>
    <nav class="manage-subnav" aria-label="Manage sections">
      ${links}
      ${navButton('wiki', 'Wiki moderation', 'wiki-admin')}
    </nav>`;
  const select = chrome.querySelector('.manage-server-select');
  select.addEventListener('change', async () => {
    const guildId = select.value;
    if (!guildId) return;
    try {
      const core = await import('../core.js');
      core.State.currentGuildId = guildId;
      localStorage.setItem('moonstomper_guild', guildId);
      const app = await import('../app.js');
      app.navigate(document.body.dataset.page || 'manage', false);
    } catch {
      try { localStorage.setItem('moonstomper_guild', guildId); } catch {}
      window.location.href = '/' + (document.body.dataset.page || 'manage');
    }
  });
  populateServerSelect(select).catch(() => {});
  return chrome;
}

async function populateServerSelect(select) {
  const fallback = select.parentElement?.querySelector('.manage-server-fallback');
  const showFallback = () => {
    select.hidden = true;
    if (fallback) fallback.hidden = false;
  };
  try {
    const core = await import('../core.js');
    const guilds = await core.api('/api/my-guilds');
    if (!Array.isArray(guilds)) { showFallback(); return; }
    if (!guilds.length) {
      select.innerHTML = '<option value="">No servers yet</option>';
      select.disabled = true;
      return;
    }
    let current = '';
    try { current = core.State.currentGuildId || localStorage.getItem('moonstomper_guild') || ''; } catch {}
    if (!current && guilds.length === 1) current = guilds[0].id;
    select.innerHTML = guilds.map((g) => {
      const selected = String(g.id) === String(current) ? ' selected' : '';
      return `<option value="${escapeHtml(g.id)}"${selected}>${escapeHtml(g.name || g.id)}</option>`;
    }).join('');
  } catch {
    showFallback();
  }
}

// Mounts (or removes) the Manage chrome for a base route. The chrome
// sits beside #page-content inside .main-content, outside the element
// the section pages re-render, so it survives in-page re-renders.
export function syncManageChrome(baseRoute) {
  if (typeof document === 'undefined') return false;
  const base = baseOf(baseRoute);
  const existing = document.getElementById(CHROME_ID);
  if (!isManageRoute(base)) {
    if (existing) existing.remove();
    return false;
  }
  const pageContent = document.getElementById('page-content');
  if (!pageContent?.parentElement) return false;

  let chrome = existing;
  if (!chrome) {
    chrome = buildChrome();
    pageContent.parentElement.insertBefore(chrome, pageContent);
  }

  const backButton = chrome.querySelector('.manage-back');
  if (backButton) backButton.hidden = base === 'manage';
  const subnav = chrome.querySelector('.manage-subnav');
  if (subnav) subnav.hidden = base === 'manage';

  const activeSection = base === 'wiki-admin' ? 'wiki' : sectionForRoute(base);
  chrome.querySelectorAll('[data-manage-section]').forEach((link) => {
    const isActive = link.getAttribute('data-manage-section') === activeSection;
    link.classList.toggle('sel', isActive);
    if (isActive) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  return true;
}

export function renderManageHome() {
  const container = document.getElementById('page-content');
  if (!container) return;
  const row = (s) => `
      <button type="button" class="manage-section-row" data-click="app.navigate" data-page="${escapeHtml(s.route)}" aria-label="Open ${escapeHtml(s.label)}">
        <span class="manage-section-row-text">
          <span class="manage-section-row-label">${escapeHtml(s.label)}</span>
          <span class="manage-section-row-desc">${escapeHtml(s.description)}</span>
        </span>
        <span class="btn btn-secondary btn-sm">Open</span>
      </button>`;
  container.innerHTML = `
    <div class="manage-home">
      <div class="page-header mb-2">
        <div>
          <h2>Manage</h2>
          <p class="page-header-sub">Guild-admin area for the selected server. Pick a section.</p>
        </div>
      </div>
      <div class="manage-home-list">
        ${MANAGE_SECTIONS.map(row).join('')}
        <button type="button" class="manage-section-row" data-click="app.navigate" data-page="wiki-admin" aria-label="Open Wiki moderation">
          <span class="manage-section-row-text">
            <span class="manage-section-row-label">Wiki moderation</span>
            <span class="manage-section-row-desc">Edit requests, approvals and wiki admin</span>
          </span>
          <span class="btn btn-secondary btn-sm">Open</span>
        </button>
      </div>
      <div class="access-banner info mt-2">
        <span>Members see the 5 main tabs. Manage is only for guild admins of the server selected above.</span>
      </div>
    </div>`;
}
