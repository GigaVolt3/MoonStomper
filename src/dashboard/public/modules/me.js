import { State, $, escHtml, api, initIcons, toast } from '../core.js';
import { navigate } from '../app.js';
import { confirmAction } from '../js/ui-kit.js';

// M1: Me is a list hub. Every row opens an existing page; Profile is now a
// flattened page (modules/userProfile.js) and the other Me pages are their
// own routes (M2, M4, M5, M6). Legacy routes stay registered in app.js.

function initials(name) {
  const clean = String(name || '').trim();
  if (!clean) return '?';
  return clean.slice(0, 1).toUpperCase();
}

function vacationChip(profile) {
  const vac = profile?.vacation || {};
  const leave = profile?.leave_status || {};
  if (vac.on_vacation) {
    const until = vac.end_date ? ` until ${escHtml(String(vac.end_date))}` : '';
    return `<span class="chip chip-warning">Vacation${until}</span>`;
  }
  if (leave.on_leave) return '<span class="chip chip-warning">On leave</span>';
  return '';
}

function rowsForRole(user, unread, inviteCount = 0) {
  const rows = [
    { id: 'user-profile', icon: 'user', label: 'Profile', detail: 'Name, UID, weapons, Inner Ways and nameplate' },
    {
      id: 'user-notifications',
      icon: 'bell',
      label: 'Inbox',
      detail: 'Notifications - mentions, voice invites and system updates',
      badge: unread > 0 ? String(unread) : '',
      badgeAria: `${unread} unread in your inbox`,
    },
    {
      id: 'invitations',
      icon: 'gift',
      label: 'Invitations',
      detail: 'Partner, disciple and guild invites',
      badge: inviteCount > 0 ? String(inviteCount) : '',
      badgeAria: `${inviteCount} invitations waiting`,
    },
    { id: 'notification-settings', icon: 'bell-ring', label: 'Notification settings', detail: 'Quiet hours, categories, channels and voice overlay' },
    { id: 'settings', icon: 'settings', label: 'Settings', detail: 'Account, appearance, devices, chat translation and developer tools' },
    { id: 'codes', icon: 'ticket', label: 'Redeem codes', detail: 'Copy active game codes and track used ones' },
    { id: 'downloads', icon: 'download', label: 'Get the app', detail: 'PC, Android and web app for this account' },
  ];
  if (user?.role === 'server_admin' || user?.role === 'owner') {
    rows.push({ id: 'guild-select', icon: 'shield', label: 'Manage', detail: 'Guild admins only - events, members and rewards', chip: 'Admins' });
  }
  if (user?.role === 'owner') {
    rows.push({ id: 'owner-overview', icon: 'shield', label: 'Admin', detail: 'Owner only - servers, console and storage', chip: 'Owner' });
  }
  rows.push({ id: 'logout', action: 'logout', icon: 'log-out', label: 'Log out', detail: 'Log out on this device', danger: true });
  return rows;
}

function renderError() {
  const pc = $('page-content');
  if (!pc) return;
  pc.innerHTML = `
    <div class="me-page">
      <div class="page-head"><h1>Me</h1><p>Your profile, guild, notifications and account settings.</p></div>
      <div class="me-card" role="alert">
        <h2>Could not load Me</h2>
        <p class="me-muted">The server did not answer. Your saved profile and settings are not affected.</p>
        <div><button type="button" class="btn btn-primary" id="me-retry">Try again</button></div>
      </div>
    </div>`;
  $('me-retry')?.addEventListener('click', () => renderMe());
}

export async function renderMe() {
  const pc = $('page-content');
  if (!pc) return;
  const user = State.user || {};
  pc.innerHTML = '<div class="me-page" aria-busy="true"><div class="skeleton-page" aria-hidden="true"><div class="skeleton-block" style="height:96px;width:100%;margin-bottom:12px"></div><div class="skeleton-block" style="height:48px;width:100%;margin-bottom:8px"></div><div class="skeleton-block" style="height:48px;width:100%;margin-bottom:8px"></div><div class="skeleton-block" style="height:48px;width:70%"></div></div></div>';

  const [profileRes, guildRes, unreadRes, inviteRes] = await Promise.allSettled([
    api('/api/user/profile'),
    api('/api/guild-rewards/my-guilds'),
    api('/api/notifications/unread'),
    api('/api/invitations'),
  ]);

  if (!pc.isConnected || (State.currentPage && State.currentPage !== 'me')) return;

  const profilePayload = profileRes.status === 'fulfilled' ? profileRes.value : null;
  const profile = profilePayload?.profile || null;
  const guilds = guildRes.status === 'fulfilled' ? (guildRes.value?.guilds || []) : [];
  const unread = unreadRes.status === 'fulfilled' ? Number(unreadRes.value?.unread?.total ?? unreadRes.value?.unread ?? 0) : 0;
  const inviteCount = inviteRes.status === 'fulfilled'
    ? Number(inviteRes.value?.counts?.total ?? inviteRes.value?.count ?? 0)
    : 0;

  if (!profilePayload) {
    renderError();
    return;
  }

  const approved = guilds.filter((g) => g?.approved);
  const mainGuild = approved.find((g) => String(g.id) === String(guildRes.value?.resolvedMainGuildId)) || approved[0] || null;
  const ign = profile?.game_username || '';
  const uid = profile?.game_uid || '';
  const roleName = user.isTestUser ? 'Demo' : ({ owner: 'Owner', server_admin: 'Server Admin', user: 'Member' }[user.role] || user.role || '');
  const rows = rowsForRole(user, unread, inviteCount);

  pc.innerHTML = `
    <div class="me-page">
      <div class="page-head">
        <h1>Me</h1>
        <p>Your profile, guild, notifications and account settings.</p>
      </div>

      <section class="me-card" aria-label="Your account">
        <div class="me-hero">
          <span class="me-avatar" aria-hidden="true">${user.avatar ? `<img src="${escHtml(user.avatar)}" alt="">` : escHtml(initials(ign || user.username))}</span>
          <div class="me-hero-main">
            <h2>${escHtml(ign || user.username || 'Wanderer')}</h2>
            <div class="me-muted">${user.username ? `Discord @${escHtml(user.username)}` : 'Signed in'}${roleName ? ` &middot; ${escHtml(roleName)}` : ''}</div>
            ${uid ? `<div class="me-xs me-muted">UID <span class="me-code">${escHtml(uid)}</span></div>` : '<div class="me-xs me-muted">UID not set - add it in Profile</div>'}
          </div>
        </div>
        <div class="me-chips">
          ${mainGuild ? `<span class="chip chip-brand">${escHtml(mainGuild.name || 'Guild')}</span>` : '<span class="chip">No guild yet</span>'}
          ${profile?.sect && profile.sect !== 'None' ? `<span class="chip chip-info">Sect &middot; ${escHtml(profile.sect)}</span>` : ''}
          ${vacationChip(profile)}
        </div>
      </section>

      <div class="me-list">
        ${rows.map((row) => `
          <button type="button" class="me-row${row.danger ? ' me-row-danger' : ''}" ${row.action ? `data-me-action="${escHtml(row.action)}"` : `data-me-go="${escHtml(row.id)}"`}>
            <span class="me-row-icon" aria-hidden="true"><i data-lucide="${escHtml(row.icon)}"></i></span>
            <span class="me-row-main"><span class="me-row-title">${escHtml(row.label)}</span><span class="me-row-desc">${escHtml(row.detail)}</span></span>
            ${row.badge ? `<span class="chip chip-danger" aria-label="${escHtml(row.badgeAria || row.badge)}">${escHtml(row.badge)}</span>` : ''}
            ${row.chip ? `<span class="chip chip-warning">${escHtml(row.chip)}</span>` : ''}
            <i data-lucide="chevron-right" class="me-row-chevron" aria-hidden="true"></i>
          </button>`).join('')}
      </div>

      <section class="me-card" aria-label="Account security">
        <h2>Account security</h2>
        <p class="me-muted me-xs">Signed in as ${user.username ? `@${escHtml(user.username)}` : 'a member'}. A new sign-in from an unknown device triggers a Discord DM and a system notification. Manage devices from <button type="button" class="btn btn-ghost btn-sm" data-me-go="settings">Settings</button>.</p>
      </section>
    </div>`;

  pc.querySelectorAll('[data-me-go]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-me-go');
      if (target) navigate(target);
    });
  });
  pc.querySelector('[data-me-action="logout"]')?.addEventListener('click', async () => {
    const ok = await confirmAction({
      title: 'Log out?',
      body: 'You will be logged out on this device and returned to the login page.',
      confirmLabel: 'Log out',
      danger: true,
    });
    if (ok) window.location.href = '/auth/logout';
  });
  initIcons?.(pc);
}

// Kept for the contract test and for other modules that list Me entries.
export function meEntries() {
  return rowsForRole(State.user || {}, 0);
}
