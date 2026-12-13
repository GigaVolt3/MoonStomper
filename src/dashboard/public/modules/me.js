import { State, $, escHtml } from '../core.js';
import { navigate } from '../app.js';

// C1: Me hub route (/me). Lists the existing Me pages so every current
// feature keeps its route and APIs; M1 flattens Profile into this hub
// in its own task. /user-profile and friends stay working unchanged.

const ME_ENTRIES = [
  { group: 'Me', items: [
    { id: 'user-profile', icon: 'user', label: 'Profile', detail: 'Game name, bio, weapons and nameplate' },
    { id: 'user-notifications', icon: 'bell', label: 'Notifications', detail: 'Inbox and notification settings' },
    { id: 'guild-public', icon: 'building-2', label: 'My guild', detail: 'Current guild, find a server and join requests' },
    { id: 'guild-rewards', icon: 'gift', label: 'Guild rewards', detail: 'Rewards status and claim progress' },
    { id: 'downloads', icon: 'download', label: 'Get the app', detail: 'App downloads and install steps' },
  ] },
  { group: 'Advanced', items: [
    { id: 'user-memory', icon: 'brain', label: 'AI memories', detail: 'What the assistant remembers about you' },
    { id: 'user-activity', icon: 'activity', label: 'My activity', detail: 'Your command activity' },
    { id: 'user-keys', icon: 'key', label: 'API keys', detail: 'Add, enable and remove your keys' },
  ] },
];

export function meEntries() {
  return ME_ENTRIES;
}

export async function renderMe() {
  const pc = $('page-content');
  if (!pc) return;
  const user = State.user || {};
  const roleName = user.isTestUser ? 'Demo' : ({ owner: 'Owner', server_admin: 'Server Admin', user: 'Member' }[user.role] || user.role || '');

  const groupsHtml = ME_ENTRIES.map((group) => `
    <section class="me-hub-group" aria-label="${escHtml(group.group)}">
      <h2 class="me-hub-title">${escHtml(group.group)}</h2>
      <div class="list me-hub-list">
        ${group.items.map((item) => `
          <button type="button" class="row-i me-hub-row" data-me-go="${escHtml(item.id)}">
            <i data-lucide="${escHtml(item.icon)}" aria-hidden="true"></i>
            <span class="grow"><span class="t">${escHtml(item.label)}</span><span class="xs muted">${escHtml(item.detail)}</span></span>
            <i data-lucide="chevron-right" aria-hidden="true"></i>
          </button>`).join('')}
      </div>
    </section>`).join('');

  pc.innerHTML = `
    <div class="me-hub">
      <div class="page-head">
        <h1>Me</h1>
        <p class="muted">${user.username ? `${escHtml(user.username)}${roleName ? ` · ${escHtml(roleName)}` : ''}` : 'Your profile, guild and settings.'}</p>
      </div>
      ${groupsHtml}
      <div class="me-hub-list">
        <a class="row-i me-hub-row" href="/auth/logout"><i data-lucide="log-out" aria-hidden="true"></i><span class="grow"><span class="t">Sign out</span></span></a>
      </div>
    </div>`;

  pc.querySelectorAll('[data-me-go]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.meGo));
  });
  if (window.lucide) lucide.createIcons();
}
