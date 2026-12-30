import { State, $, el, fmt, ago, showOverlayPrompt, showDestructiveConfirm, toast, api, setLoading, badge, feedbackBtn, initIcons } from '../core.js';
import { navigate, escHtml } from '../app.js';
import { guildHeaderHtml } from '../js/render-safe.js';
import { delegate } from '../js/delegated.js';
import { openOverlay } from '../js/overlay.js';
import { pageHeader, moreMenu } from '../js/ui-kit.js';
import { weekText, weekRangeText } from '../js/reward-week.js';
import { sortNewestFirst, firstDateMs } from './dateSort.js';

const SAVE_BAR_STYLE = 'position:sticky;bottom:0;z-index:5;display:flex;justify-content:flex-end;gap:8px;padding:12px 0;margin-top:12px;background:var(--ds-surface);border-top:1px solid var(--ds-border);';

function pageStillActive(routes) {
  return !State.currentPage || routes.includes(State.currentPage);
}

function appendMoreMenu(header, items) {
  if (!header || !items?.length) return;
  const actions = header.querySelector('.page-header-actions');
  if (!actions) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-secondary';
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.textContent = '⋯ More';
  btn.addEventListener('click', () => moreMenu(btn, items));
  actions.appendChild(btn);
}

function managePageHeader({ title, subtitle = '', section = title, primary = null, secondary = null }) {
  const header = pageHeader({
    title,
    crumbs: [{ label: 'Manage', route: 'manage' }, { label: section }],
    primary,
    secondary,
  });
  if (header && subtitle) {
    const sub = document.createElement('p');
    sub.className = 'page-header-sub';
    sub.textContent = subtitle;
    header.querySelector('.page-header-main')?.appendChild(sub);
  }
  return header;
}

function anchorAction({ label, href, target, rel, className = 'btn btn-secondary btn-sm', attrs = {} }) {
  const a = document.createElement('a');
  a.className = className;
  a.href = href;
  a.textContent = label;
  if (target) { a.target = target; a.rel = rel || 'noopener'; }
  Object.entries(attrs).forEach(([k, v]) => a.setAttribute(k, v));
  return a;
}

async function renderGuildSelect() {
  setLoading();
  const guilds = await api('/api/my-guilds');
  if (!pageStillActive(['guild-select', 'manage'])) return;
  if (!guilds) return;

  if (guilds.length === 0) {
    $('page-content').innerHTML = `<div class="card"><div class="empty-state"><div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg></div><div class="empty-title">No Servers Found</div><div class="empty-sub">You are not an admin of any approved MoonStomper server.</div><div class="flex gap-2 flex-wrap justify-center mt-2"><button id="btn-discover-servers" class="btn btn-primary" type="button"><i data-lucide="compass"></i> Discover Public Servers</button><a class="btn btn-secondary" href="/guild-public" data-click="app.navigate" data-page="guild-public">Browse public guilds</a></div></div></div>`;
    document.getElementById('btn-discover-servers')?.addEventListener('click', openServerDiscoveryModal);
    return;
  }


  if (guilds.length === 1 && !State.currentGuildId) {
    State.currentGuildId = guilds[0].id;
    // One server means nothing to choose, so the Manage link opens it directly.
    if (State.currentPage === 'manage') {
      localStorage.setItem('moonstomper_guild', guilds[0].id);
      navigate('manage-overview');
      return;
    }
  }

  $('page-content').innerHTML = `
    <div class="page-header mb-2" style="display: flex; justify-content: space-between; align-items: flex-start;">
      <div><p class="page-header-sub">Select a server to manage</p></div>
      <button id="btn-discover-servers" class="btn btn-secondary">
        <i data-lucide="compass"></i> Discover Public Servers
      </button>
    </div>
    <div class="grid-auto" id="guild-list"></div>
  `;

  document.getElementById('btn-discover-servers')?.addEventListener('click', openServerDiscoveryModal);

  const list = document.getElementById('guild-list');
  for (const g of guilds) {


    const card = el('div', 'guild-card');
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `Manage ${g.name}`);
    const modules = g.modules || {};
    const managedModules = ['nameplate', 'ai'];
    const modList = Object.entries(modules).filter(([k,v]) => v && managedModules.includes(k)).map(([k]) => badge(escHtml(moduleLabel(k)), 'blue')).join(' ');
    card.innerHTML = `
      <div class="guild-card-header">
        ${g.icon ? `<img src="${escHtml(g.icon)}" class="guild-icon" alt="${escHtml(g.name)}" />` : `<div class="guild-icon">${escHtml(((g.name || '?').trim().charAt(0) || '?').toUpperCase())}</div>`}
        <div>
          <div class="guild-name">${escHtml(g.name)}</div>
          <div class="guild-meta">${fmt(g.memberCount)} members</div>
        </div>
        ${badge(escHtml(g.status), g.status === 'approved' ? 'green' : g.status === 'pending' ? 'yellow' : 'red')}
      </div>
      <div class="flex flex-wrap gap-1">${modList || badge('No modules', 'gray')}</div>
      <div class="guild-card-open-hint" style="font-size:var(--fs-80);color:var(--text-secondary);">Open Manage &rarr;</div>
    `;
    const openGuild = () => {
      State.currentGuildId = g.id;
      localStorage.setItem('moonstomper_guild', g.id);
      navigate('guild-overview');
    };
    card.addEventListener('click', openGuild);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openGuild();
      }
    });
    list.appendChild(card);
  }
  initIcons();
}

async function openServerDiscoveryModal() {
  const res = await api('/api/servers/discover');
  if (!res || !res.servers) return;
  const servers = res.servers;

  const content = `
    <div class="mb-3">
      <p class="text-secondary" style="font-size:var(--fs-90);">
        Explore all Discord servers powered by MoonStomper bot. Request membership or join directly.
      </p>
    </div>
    <div style="display: flex; flex-direction: column; gap: 0.75rem; max-height: 480px; overflow-y: auto;">
      ${servers.map(s => {
        const policy = (typeof s.joiningPolicy === 'string' ? s.joiningPolicy : s.joiningPolicy?.policy) || 'request_to_join';
        const userStatus = s.userStatus || (s.hasJoined ? 'member' : (s.myRequest?.status || 'none'));
        const requestId = s.requestId || s.myRequest?.id || '';
        return `
          <div class="card" style="display: flex; justify-content: space-between; align-items: center; padding: 0.75rem 1rem;">
            <div style="display: flex; align-items: center; gap: 0.75rem;">
              ${s.icon ? `<img src="${escHtml(s.icon)}" style="width: 40px; height: 40px; border-radius: 8px; object-fit: cover;" />` : `<div style="width: 40px; height: 40px; border-radius: 8px; background: var(--bg-overlay); display: flex; align-items: center; justify-content: center;">${escHtml(((s.name || '?').trim().charAt(0) || '?').toUpperCase())}</div>`}
              <div>
                <div style="font-weight: 600;">${escHtml(s.name)}</div>
                <div class="text-secondary" style="font-size:var(--fs-80);">${fmt(s.memberCount)} members &middot; ${policy === 'allow_automatically' ? 'Open Access' : policy === 'disable_joining' ? 'Closed' : 'Request to Join'}</div>
              </div>
            </div>
            <div>
              ${userStatus === 'member' ? badge('Joined', 'green') :
                userStatus === 'pending' ? `
                  <button class="btn btn-sm btn-secondary btn-cancel-req" data-req-id="${escHtml(requestId)}">Cancel Request</button>
                ` : userStatus === 'approved' && s.myRequest?.inviteUrl ? `
                  <a class="btn btn-sm btn-primary" href="${escHtml(s.myRequest.inviteUrl)}" target="_blank" rel="noopener">Open Invite</a>
                ` : policy === 'disable_joining' ? badge('Closed', 'gray') : `
                  <button class="btn btn-sm btn-primary btn-join-req" data-guild-id="${escHtml(s.id)}" data-policy="${escHtml(policy)}">${policy === 'allow_automatically' ? 'Join Server' : 'Request to Join'}</button>
                `}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  const modalHandle = openOverlay({
    title: 'Discover Servers',
    bodyHtml: content,
    variant: 'dialog',
    cancelLabel: 'Close',
  });


  document.querySelectorAll('.btn-join-req').forEach(b => {
    b.addEventListener('click', async () => {
      const gid = b.dataset.guildId;
      const pol = b.dataset.policy;
      let reason = '';
      if (pol === 'request_to_join') {
        const entered = await showOverlayPrompt({
          title: 'Join server',
          label: 'Enter your In-Game Name (IGN) or note for the server leaders:',
          confirmLabel: 'Send request',
          variant: 'sheet',
        });
        if (entered === null) { b.disabled = false; return; }
        reason = entered;
      }
      b.disabled = true;
      try {
        const joinRes = await api(`/api/servers/${gid}/join-request`, {
          method: 'POST',
          body: JSON.stringify({ reason })
        });
        if (joinRes && joinRes.success) {
          if (joinRes.status === 'approved' && joinRes.added) {
            toast('Added to the server. You are now a member.', 'success');
          } else if (joinRes.status === 'approved' && joinRes.inviteUrl) {
            toast(`Approved. Discord invite: ${joinRes.inviteUrl}`, 'success');
          } else if (joinRes.status === 'approved') {
            toast('Approved. Check your notifications for the next steps.', 'success');
          } else {
            toast('Membership request submitted successfully', 'success');
          }
          modalHandle.close(true);
          if (pageStillActive(['guild-select', 'manage'])) renderGuildSelect();
        } else {
          toast(joinRes?.error || 'Join request failed', 'error');
        }
      } finally {
        b.disabled = false;
      }
    });
  });


  document.querySelectorAll('.btn-cancel-req').forEach(b => {
    b.addEventListener('click', async () => {
      const reqId = b.dataset.reqId;
      b.disabled = true;
      try {
        const cancelRes = await api(`/api/servers/requests/${reqId}/cancel`, { method: 'POST', body: '{}' });
        if (cancelRes && cancelRes.success) {
          toast('Request cancelled', 'success');
          modalHandle.close(true);
          if (pageStillActive(['guild-select', 'manage'])) openServerDiscoveryModal();
        }
      } finally {
        b.disabled = false;
      }
    });
  });
}

/* ── Join requests (Overview + Members > Joining) ──────────────────── */

// Two kinds of request reach an admin: people who are not in the Discord server
// yet, and members of it who ask to be accepted into the guild (needed for
// weekly rewards). Both are answered in the same list.
async function loadWaitingRequests() {
  const [joinRes, guildRes] = await Promise.all([
    api(`/api/guild/${State.currentGuildId}/join-requests`).catch(() => null),
    api(`/api/guilds/${State.currentGuildId}/rewards/memberships?status=pending`).catch(() => null),
  ]);
  const waiting = [
    ...(joinRes?.requests || []).filter((r) => r.status === 'pending').map((r) => ({
      kind: 'server',
      id: r.id,
      name: r.requester?.ign || r.requester?.username || r.userId,
      note: r.reason || '',
      createdAt: r.createdAt,
    })),
    ...(guildRes?.memberships || []).filter((m) => m.status === 'pending').map((m) => ({
      kind: 'guild',
      id: m.user_id,
      name: m.ign_snapshot || m.username || m.user_id,
      note: '',
      createdAt: m.requested_at,
    })),
  ];
  return {
    loaded: Boolean(joinRes && guildRes),
    waiting: sortNewestFirst(waiting, (r) => firstDateMs(r, ['createdAt']), (r) => `${r.kind}:${r.id}`),
  };
}

function joinRequestRowHtml(r) {
  const what = r.kind === 'guild' ? 'Wants to be accepted into the guild' : 'Wants to join the Discord server';
  return `<div class="card manage-list-row">
    <div style="min-width:0">
      <div style="font-weight:600;overflow-wrap:anywhere;">${escHtml(r.name)}</div>
      <div class="text-secondary" style="font-size:var(--fs-82);">${what} &middot; ${ago(r.createdAt)}</div>
      ${r.note ? `<div class="text-secondary" style="font-size:var(--fs-82);overflow-wrap:anywhere;">Note: ${escHtml(r.note)}</div>` : ''}
    </div>
    <div class="flex gap-2">
      <button class="btn btn-secondary btn-sm" type="button" data-join-approve="${escHtml(r.id)}" data-join-kind="${r.kind}" aria-label="Approve ${escHtml(r.name)}">Approve</button>
      <button class="btn btn-ghost btn-sm" type="button" data-join-reject="${escHtml(r.id)}" data-join-kind="${r.kind}" aria-label="Decline ${escHtml(r.name)}">Decline</button>
    </div>
  </div>`;
}

function reviewGuildMember(userId, body) {
  return api(`/api/guilds/${State.currentGuildId}/rewards/memberships/${encodeURIComponent(userId)}/review`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

async function approveJoinRequest(requestId, kind) {
  if (kind === 'guild') {
    const reviewed = await reviewGuildMember(requestId, { approve: true });
    toast(reviewed?.membership ? 'Member accepted into the guild.' : 'Could not accept the member. Try again.', reviewed?.membership ? 'success' : 'error');
    return Boolean(reviewed?.membership);
  }
  const res = await api(`/api/guild/${State.currentGuildId}/join-requests/${requestId}/approve`, { method: 'POST', body: '{}' });
  if (res && res.success) {
    toast(res.inviteUrl ? 'Request approved. Invite link generated.' : 'Request approved.', 'success');
    return true;
  }
  toast(res?.error || 'Failed to approve the request', 'error');
  return false;
}

async function declineJoinRequest(requestId, kind) {
  const entered = await showOverlayPrompt({
    title: 'Decline this request',
    label: 'Reason for declining (optional)',
    helpText: kind === 'guild' ? 'The player sees this reason on their guild page and can ask again.' : 'The player reads this reason in their notification.',
    confirmLabel: 'Decline request',
    variant: 'sheet',
    multiline: true,
  });
  if (entered === null) return false;
  if (kind === 'guild') {
    const reviewed = await reviewGuildMember(requestId, { approve: false, reason: entered || null });
    toast(reviewed?.membership ? 'Request declined.' : 'Could not decline the request. Try again.', reviewed?.membership ? 'success' : 'error');
    return Boolean(reviewed?.membership);
  }
  const res = await api(`/api/guild/${State.currentGuildId}/join-requests/${requestId}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reason: entered || '' }),
  });
  if (res && res.success) {
    toast('Request declined.', 'success');
    return true;
  }
  toast(res?.error || 'Failed to reject the request', 'error');
  return false;
}

function wireJoinRequestButtons(scope, refresh) {
  scope.querySelectorAll('[data-join-approve]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const ok = await approveJoinRequest(btn.dataset.joinApprove, btn.dataset.joinKind);
      if (ok) { if (refresh) await refresh(); }
      else btn.disabled = false;
    });
  });
  scope.querySelectorAll('[data-join-reject]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const ok = await declineJoinRequest(btn.dataset.joinReject, btn.dataset.joinKind);
      if (ok) { if (refresh) await refresh(); }
      else btn.disabled = false;
    });
  });
}

/* ── Overview ───────────────────────────────────────────────────────── */

async function renderGuildOverview() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const [data, requests, rosterRes] = await Promise.all([
    api(`/api/guild/${State.currentGuildId}/overview`),
    loadWaitingRequests(),
    api(`/api/guilds/${State.currentGuildId}/activity/roster`).catch(() => null),
  ]);
  if (!pageStillActive(['manage-overview', 'guild-overview'])) return;
  if (!data) {
    const container = $('page-content');
    if (container) {
      container.innerHTML = `<div class="access-banner warning" role="alert"><span>Could not load the server overview.</span><button class="btn btn-secondary btn-sm" type="button" id="overview-retry">Retry</button></div>`;
      document.getElementById('overview-retry')?.addEventListener('click', renderGuildOverview);
    }
    return;
  }

  const g = data.guild;
  const s = data.stats;
  const mods = data.approval.modules || {};
  const pendingRequests = requests.waiting;
  const rst = rosterRes?.stats || null;
  const rfoot = rosterRes?.footer || {};
  const rosterMembers = rosterRes?.members || [];

  // Roster summary: website-side counts only (registered, approved, detected
  // from screenshots). Game-screen counts such as apprentice slots, treasure
  // tokens, floors and regions are not tracked by the site, so they are not shown.
  const guildMgmtHtml = rst ? `
    <div class="card mb-4">
      <div class="manage-section-head">
        <h3>Roster</h3>
        <span class="chip chip-muted">${escHtml(weekText(rosterRes.week_key, rosterRes.current_week) || 'No week')}</span>
      </div>
      <p class="text-secondary mb-3" style="font-size:var(--fs-85);">
        ${escHtml(rosterRes.guild_name || g.name)} ·
        ${escHtml(rosterRes.counts?.screenshots ?? 0)} screenshot(s) read. Only players detected in uploaded screenshots are listed, so this is not the whole guild until everyone has uploaded.
      </p>
      <div class="grid-4 mb-3">
        <div class="stat-card"><div class="stat-label">Approved members</div><div class="stat-value">${fmt(rst.approved_members)}</div></div>
        <div class="stat-card"><div class="stat-label">Registered</div><div class="stat-value">${fmt(rst.registered)} <span class="text-secondary" style="font-size:var(--fs-80)">/ ${fmt(rst.total_seen)} seen</span></div></div>
        <div class="stat-card"><div class="stat-label">Total activity</div><div class="stat-value">${fmt(rst.total_activity)}</div></div>
      </div>
      ${rosterMembers.length ? `
      <div class="flex flex-col gap-2">
        ${rosterMembers.map((m) => {
          const pts = m.last_week_activity ?? m.weekly_activity_table;
          return `<div class="card manage-list-row">
            <div style="min-width:0">
              <div style="font-weight:600;">${escHtml(m.ign || m.user_id || '-')}</div>
              <div class="text-secondary" style="font-size:var(--fs-80)">${escHtml(m.position || '-')} · Lv ${escHtml(m.level ?? '-')}</div>
            </div>
            <div style="text-align:right;white-space:nowrap">
              <div style="font-weight:700;">${pts != null ? fmt(pts) : '-'}</div>
              <div>${m.registered ? (m.membership_status === 'approved' ? badge('Member', 'green') : badge(m.membership_status || 'none', 'yellow')) : badge('Not registered', 'red')}</div>
            </div>
          </div>`;
        }).join('')}
      </div>` : `<div class="text-secondary" style="font-size:var(--fs-85);">No screenshots for this week yet.${rosterRes.latest_week && rosterRes.latest_week !== rosterRes.week_key ? ` The newest saved week is ${escHtml(weekRangeText(rosterRes.latest_week))}. You find it under Members, Roster.` : ''}</div>`}
    </div>
  ` : '';

  const container = $('page-content');
  const header = managePageHeader({
    title: 'Overview',
    subtitle: 'Commands, members and what needs attention for this server.',
    section: 'Overview',
    primary: { label: 'Create event', onClick: () => navigate('manage-events?create=1') },
    secondary: [
      anchorAction({
        label: 'All members',
        href: '/manage-members',
        attrs: { 'data-click': 'app.navigate', 'data-page': 'manage-members' },
      }),
      anchorAction({
        label: 'Insights',
        href: '/manage-insights',
        attrs: { 'data-click': 'app.navigate', 'data-page': 'manage-insights' },
      }),
    ],
  });
  appendMoreMenu(header, [
    { label: 'Public guild page', onSelect: () => window.open(`/guild/${encodeURIComponent(State.currentGuildId)}`, '_blank', 'noopener') },
    { label: 'Manage rewards', onSelect: () => navigate('manage-rewards') },
    { label: 'Redeem codes', onSelect: () => navigate('manage-codes') },
    { label: 'Notifications', onSelect: () => navigate('manage-notifications') },
    { label: 'Modules', onSelect: () => navigate('manage-modules') },
    { label: 'Settings', onSelect: () => navigate('manage-settings') },
    { label: 'Wiki moderation', onSelect: () => navigate('wiki-admin') },
  ]);
  const joinRequestsHtml = `
    <section class="card mb-3" aria-labelledby="overview-join-title">
      <div class="manage-section-head">
        <h3 id="overview-join-title">Join requests</h3>
        ${pendingRequests.length
          ? `<span class="chip chip-warning" data-waiting-count aria-label="${pendingRequests.length} join requests waiting">${pendingRequests.length} waiting</span>`
          : `<span class="chip chip-muted">${requests.loaded ? 'None' : 'Not loaded'}</span>`}
      </div>
      ${pendingRequests.length
        ? `<div class="flex flex-col gap-2">${pendingRequests.map((r) => joinRequestRowHtml(r)).join('')}</div>`
        : `<p class="manage-purpose" style="margin:0;">${requests.loaded ? 'No one is waiting' : 'The requests could not be loaded. Reload the page to try again.'}</p>`}
    </section>`;

  container.innerHTML = `
    ${joinRequestsHtml}
    ${guildHeaderHtml({
      icon: g.icon,
      name: g.name,
      memberCountLabel: fmt(g.memberCount),
      approvalStatus: data.approval.status,
      modules: Object.entries(mods).filter(([k, v]) => v && ['nameplate', 'ai'].includes(k)).map(([k]) => moduleLabel(k)),
    })}

    <div class="grid-4 grid-stats-compact mb-2">
      <div class="stat-card"><div class="stat-label">Commands (7d)</div><div class="stat-value">${fmt(s.commandsLast7d)}</div></div>
      <div class="stat-card"><div class="stat-label">Success Rate</div><div class="stat-value text-green">${s.commandsLast7d ? s.commandSuccessRate + '%' : '—'}</div></div>
      <div class="stat-card"><div class="stat-label">On leave</div><div class="stat-value">${s.vacationingMembers}</div></div>
      <div class="stat-card"><div class="stat-label">Registered</div><div class="stat-value">${s.registeredMembers}</div></div>
    </div>

    <section class="card manage-attention mb-4" aria-labelledby="manage-attention-title">
      <div class="manage-section-head">
        <h3 id="manage-attention-title">Server setup</h3>
      </div>
      <div class="manage-attention-row">
        <div>
          <div class="manage-attention-title">Notification policy</div>
          <div class="manage-attention-desc">Choose which event, tournament and join alerts this server sends.</div>
        </div>
        <button class="btn btn-secondary btn-sm" type="button" data-click="guild.navigate" data-route="manage-notifications">Open policy</button>
      </div>
      <div class="manage-attention-row">
        <div>
          <div class="manage-attention-title">Server settings</div>
          <div class="manage-attention-desc">Channels, prefix, language and the Groq key for AI chat.</div>
        </div>
        <button class="btn btn-secondary btn-sm" type="button" data-click="guild.navigate" data-route="manage-settings">Open settings</button>
      </div>
    </section>

    ${guildMgmtHtml}
  `;
  container.prepend(header);
  wireJoinRequestButtons(container, () => {
    if (pageStillActive(['manage-overview', 'guild-overview'])) return renderGuildOverview();
  });
}

/* ── Members: roster / away / joining ───────────────────────────────── */

const MEMBER_TABS = [['roster', 'Roster'], ['joining', 'Joining'], ['away', 'Away']];

function membersTabsHtml(active, pendingCount = 0) {
  return `<div class="ds-tabs" role="tablist" aria-label="Members sections">
    ${MEMBER_TABS.map(([id, label]) => {
      const count = id === 'joining' && pendingCount > 0 ? ` <span class="badge" data-waiting-count aria-label="${pendingCount} join requests waiting">${pendingCount}</span>` : '';
      return `<button type="button" role="tab" id="members-tab-${id}" aria-controls="members-panel" aria-selected="${active === id}" class="${active === id ? 'is-selected' : ''}" data-mtab="${id}">${label}${count}</button>`;
    }).join('')}
  </div>`;
}

function emptyCard(title, sub, actionHtml = '') {
  return `<div class="card"><div class="empty-state">
    <div class="empty-title">${escHtml(title)}</div>
    <div class="empty-sub">${escHtml(sub)}</div>
    ${actionHtml}
  </div></div>`;
}

async function renderMembersAway(panel) {
  panel.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading away members…</p></div>';
  const data = await api(`/api/guild/${State.currentGuildId}/members`);
  if (!panel.isConnected) return;
  if (!data) {
    panel.innerHTML = `<div class="access-banner warning" role="alert"><span>Could not load the away list.</span><button class="btn btn-secondary btn-sm" type="button" data-members-retry="away">Retry</button></div>`;
    panel.querySelector('[data-members-retry]')?.addEventListener('click', () => renderMembersAway(panel));
    return;
  }
  const members = data.members || [];
  panel.innerHTML = `
    <p class="manage-purpose">Members who told an admin they are away. Clearing a status removes the away note and the return date; the member can set a new one any time.</p>
    ${members.length ? `<div class="grid-auto">${members.map((m) => {
      const isVac = m.onVacation;
      const vac = m.vacation || {};
      const leave = m.leaveStatus || {};
      return `<div class="member-card col">
        <div class="member-row">
          ${m.avatar ? `<img src="${escHtml(m.avatar)}" class="member-avatar" alt="${escHtml(m.username)}" />` : `<div class="member-avatar">${escHtml(((m.username || '?').trim().charAt(0) || '?').toUpperCase())}</div>`}
          <div class="member-meta">
            <div class="member-name truncate">${escHtml(m.username)}</div>
            <div class="member-sub">${badge('Away', 'warning')}</div>
            <div class="member-date">${isVac
              ? `Until: ${vac.end_date ? new Date(vac.end_date).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}`
              : `Return: ${leave.return_date ? new Date(leave.return_date).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}`}</div>
            ${isVac && !vac.is_private && vac.reason ? `<div class="member-reason">${escHtml(vac.reason)}</div>` : ''}
          </div>
        </div>
        <button class="btn btn-secondary btn-sm w-full" type="button" data-clear-away="${escHtml(m.userId)}">Clear status</button>
      </div>`;
    }).join('')}</div>` : emptyCard('All members active', 'No members are currently on leave.')}
  `;
  panel.querySelectorAll('[data-clear-away]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const approved = await showDestructiveConfirm({
        title: 'Clear this away status?',
        bodyText: 'The member can set a new away note at any time.',
        losses: ['The away note', 'The return date shown to admins'],
        confirmLabel: 'Clear status',
        variant: 'sheet',
      });
      if (!approved) return;
      btn.disabled = true;
      const res = await api(`/api/guild/${State.currentGuildId}/vacation/clear`, {
        method: 'POST',
        body: JSON.stringify({ targetUserId: btn.dataset.clearAway }),
      });
      if (res && res.success) {
        toast('Away status cleared.', 'success');
        if (panel.isConnected && pageStillActive(['manage-members', 'guild-members'])) renderMembersAway(panel);
      } else {
        toast(res?.error || 'Failed to clear the away status', 'error');
        btn.disabled = false;
      }
    });
  });
}

function channelSelectOptions(channels, selected, noneLabel = 'No channel') {
  const current = String(selected || '');
  const known = Array.isArray(channels) ? channels : [];
  const rows = [`<option value="">${escHtml(noneLabel)}</option>`];
  if (current && !known.some((c) => String(c.id) === current)) {
    rows.push(`<option value="${escHtml(current)}" selected>${escHtml(current)} (current)</option>`);
  }
  for (const c of known) {
    rows.push(`<option value="${escHtml(c.id)}"${String(c.id) === current ? ' selected' : ''}>#${escHtml(c.name || c.id)}</option>`);
  }
  return rows.join('');
}

async function renderMembersJoining(panel) {
  panel.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading joining settings…</p></div>';
  const [policyRes, channelsRes, requests] = await Promise.all([
    api(`/api/guild/${State.currentGuildId}/joining-policy`),
    api(`/api/guild/${State.currentGuildId}/channels-and-roles`).catch(() => null),
    loadWaitingRequests(),
  ]);
  if (!panel.isConnected) return;
  if (!policyRes) {
    panel.innerHTML = `<div class="access-banner warning" role="alert"><span>Could not load the joining policy.</span><button class="btn btn-secondary btn-sm" type="button" data-members-retry="joining">Retry</button></div>`;
    panel.querySelector('[data-members-retry]')?.addEventListener('click', () => renderMembersJoining(panel));
    return;
  }
  const policy = policyRes.policy || 'request_to_join';
  const rulesText = policyRes.rules_text || '';
  const autoChannel = policyRes.auto_invite_channel_id || '';
  const channels = Array.isArray(channelsRes?.channels) ? channelsRes.channels : null;
  const pending = requests.waiting;
  if (requests.loaded) panel.dispatchEvent(new CustomEvent('requests:count', { detail: pending.length }));

  panel.innerHTML = `
    <p class="manage-purpose">Choose how new members join, what they agree to, and where approved members are sent.</p>
    <section class="card mb-3" aria-labelledby="joining-requests-title">
      <div class="manage-section-head">
        <h3 id="joining-requests-title">Requests (${pending.length})</h3>
        ${pending.length ? '<span class="chip chip-warning">Waiting</span>' : `<span class="chip chip-muted">${requests.loaded ? 'None waiting' : 'Not loaded'}</span>`}
      </div>
      ${pending.length ? `<div class="flex flex-col gap-2">${pending.map((r) => joinRequestRowHtml(r)).join('')}</div>` : emptyCard(requests.loaded ? 'No pending requests' : 'The requests could not be loaded', requests.loaded ? 'New requests to join the server or the guild appear here.' : 'Check your connection and reload the page.', '<button class="btn btn-secondary btn-sm" type="button" data-click="guild.navigate" data-route="manage-overview">Back to Overview</button>')}
      <p class="field-hint mt-2">Declining asks for a reason first, so the player knows what to fix.</p>
    </section>
    <section class="card mb-3" aria-labelledby="joining-policy-title">
      <div class="manage-section-head"><h3 id="joining-policy-title">Joining policy</h3></div>
      <div class="manage-radio-list" role="radiogroup" aria-labelledby="joining-policy-title">
        ${[
          ['request_to_join', 'Request to join', 'An admin approves each request. Recommended for raiding guilds.'],
          ['allow_automatically', 'Allow automatically', 'Anyone with the invite joins at once and is added to the roster.'],
          ['disable_joining', 'Disable joining', 'Nobody new can join until an admin turns this back on.'],
        ].map(([value, label, desc]) => `<label class="manage-radio">
          <input type="radio" name="manage-joining-policy" value="${value}" ${policy === value ? 'checked' : ''}>
          <span><strong>${escHtml(label)}</strong><span class="manage-radio-desc">${escHtml(desc)}</span></span>
        </label>`).join('')}
      </div>
      <div class="form-group mt-2">
        <label class="form-label" for="manage-join-rules">Welcome rules shown to applicants</label>
        <textarea class="form-control" id="manage-join-rules" rows="4" placeholder="Be respectful. No spam. Weekly raid Sunday 19:00.">${escHtml(rulesText)}</textarea>
        <div class="field-hint">Applicants see this text in the join form. Leave empty for no rules note.</div>
      </div>
      <div class="form-group">
        <label class="form-label" for="manage-join-invite">Auto-invite channel</label>
        ${channels
          ? `<select class="form-control" id="manage-join-invite">${channelSelectOptions(channels, autoChannel, 'No auto-invite')}</select>
             <div class="field-hint">Approved members are invited here automatically.</div>`
          : `<input class="form-control" id="manage-join-invite" type="text" value="" placeholder="Channel list unavailable" disabled>
             <div class="field-hint">The channel list is unavailable. <button class="btn btn-secondary btn-sm" type="button" data-join-retry-channels>Retry</button></div>`}
      </div>
      <div style="${SAVE_BAR_STYLE}">
        <button class="btn btn-secondary" type="button" id="manage-cancel-joining">Cancel</button>
        <button class="btn btn-primary" type="button" id="manage-save-joining" ${channels ? '' : 'disabled'}>Save joining policy</button>
      </div>
    </section>
  `;

  panel.querySelector('[data-join-retry-channels]')?.addEventListener('click', () => renderMembersJoining(panel));
  panel.querySelector('#manage-cancel-joining')?.addEventListener('click', () => {
    if (panel.isConnected && pageStillActive(['manage-members', 'guild-members'])) renderMembersJoining(panel);
  });

  panel.querySelector('#manage-save-joining')?.addEventListener('click', async (ev) => {
    const button = ev.currentTarget;
    const selected = panel.querySelector('input[name="manage-joining-policy"]:checked')?.value || 'request_to_join';
    const nextRules = panel.querySelector('#manage-join-rules')?.value ?? '';
    const nextChannel = (panel.querySelector('#manage-join-invite')?.value || '').trim();
    button.disabled = true;
    const res = await api(`/api/guild/${State.currentGuildId}/joining-policy`, {
      method: 'PUT',
      body: JSON.stringify({ policy: selected, rules_text: nextRules, auto_invite_channel_id: nextChannel }),
    });
    button.disabled = false;
    if (res && res.success !== false && !res.error) toast('Joining policy saved.', 'success');
    else toast(res?.error || 'Failed to save the joining policy', 'error');
  });

  wireJoinRequestButtons(panel, () => {
    if (panel.isConnected && pageStillActive(['manage-members', 'guild-members'])) renderMembersJoining(panel);
  });
}

async function renderGuildMembers() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  const params = new URLSearchParams(window.location.search);
  const requested = params.get('tab');
  let active = MEMBER_TABS.some(([id]) => id === requested) ? requested : 'roster';
  const container = $('page-content');
  const header = managePageHeader({
    title: 'Members',
    subtitle: 'Roster, away list and who is joining.',
    section: 'Members',
    secondary: anchorAction({
      label: 'Public page',
      href: `/guild/${encodeURIComponent(State.currentGuildId)}`,
      target: '_blank',
      attrs: { rel: 'noopener' },
    }),
  });
  const waitingRes = await loadWaitingRequests();
  if (!pageStillActive(['manage-members', 'guild-members'])) return;
  let pendingCount = waitingRes.waiting.length;
  container.innerHTML = `
    <div id="members-tabs">${membersTabsHtml(active, pendingCount)}</div>
    <div id="members-panel" role="tabpanel" aria-labelledby="members-tab-${active}"></div>
  `;
  container.prepend(header);
  const panel = document.getElementById('members-panel');
  const tabsHost = document.getElementById('members-tabs');
  // The number on the Joining tab follows every answer given in the panel.
  panel.addEventListener('requests:count', (event) => {
    if (event.detail === pendingCount) return;
    pendingCount = event.detail;
    tabsHost.innerHTML = membersTabsHtml(active, pendingCount);
    wireTabs();
  });

  async function paint(next) {
    active = next;
    tabsHost.innerHTML = membersTabsHtml(active, pendingCount);
    wireTabs();
    panel.setAttribute('aria-labelledby', `members-tab-${active}`);
    if (active === 'away') await renderMembersAway(panel);
    else if (active === 'joining') await renderMembersJoining(panel);
    else {
      panel.innerHTML = '<div id="members-roster-root"></div>';
      const { renderAdvancedRoster } = await import('./guildAdvancedRoster.js');
      const root = document.getElementById('members-roster-root');
      if (root) await renderAdvancedRoster(root, { showHeader: false });
    }
  }

  function wireTabs() {
    tabsHost.querySelectorAll('[data-mtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.mtab;
        if (next === active) return;
        const url = new URL(window.location.href);
        url.searchParams.set('tab', next);
        const basePage = document.body.dataset.page || 'manage-members';
        window.history.replaceState({ pageId: basePage + '?tab=' + next }, '', url);
        paint(next);
      });
    });
  }

  wireTabs();
  await paint(active);
}

/* ── Modules ────────────────────────────────────────────────────────── */

function moduleLabel(key) {
  return MODULE_DEFS.find((m) => m.key === key)?.label || key;
}

const MODULE_DEFS = [
  { key: 'nameplate', label: 'Profiles', desc: 'Player profiles, levels and weekly points.' },
  { key: 'ai', label: 'AI chat', desc: 'Assistant answers in Chat using guild guides. Needs the Groq key in Settings.' },
];

async function renderGuildModules() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/settings`);
  if (!pageStillActive(['manage-modules', 'guild-modules'])) return;
  if (!data) return;
  const mods = data.modules || {};
  const cfg = data.config || {};
  const requests = Array.isArray(cfg.module_requests) ? cfg.module_requests : [];
  const isOwner = State.user.role === 'owner';
  window._moduleState = { ...mods };

  const container = $('page-content');
  const header = managePageHeader({
    title: 'Modules',
    subtitle: 'Turn guild features on for this server.',
    section: 'Modules',
    secondary: anchorAction({
      label: 'Open settings',
      href: '/manage-settings',
      className: 'btn btn-secondary btn-sm',
      attrs: { 'data-click': 'guild.navigate', 'data-route': 'manage-settings' },
    }),
  });
  container.innerHTML = `
    <div class="card mb-3">
      <div class="manage-section-head"><h3>Guild features</h3><span class="chip chip-muted">${MODULE_DEFS.filter((m) => mods[m.key]).length} on</span></div>
      ${MODULE_DEFS.map((mod) => {
        const enabled = Boolean(mods[mod.key]);
        const requested = requests.includes(mod.key);
        const locked = !isOwner && mod.key !== 'nameplate';
        return `<div class="manage-switch-row">
          <div class="manage-switch-text">
            <div class="manage-switch-label">${escHtml(mod.label)}${locked ? ' <span class="text-muted text-xs">(owner only)</span>' : ''}</div>
            <div class="manage-switch-desc">${escHtml(mod.desc)}</div>
          </div>
          ${locked
            ? (enabled
              ? '<span class="chip chip-success">Approved</span>'
              : (requested
                ? '<span class="chip chip-warning">Request pending</span>'
                : `<button class="btn btn-secondary btn-sm" type="button" data-click="guild.module.request" data-module-key="${escHtml(mod.key)}" data-module-label="${escHtml(mod.label)}">Request access</button>`))
            : `<button type="button" class="toggle ${enabled ? 'on' : ''}" id="toggle-${mod.key}" role="switch" aria-checked="${enabled ? 'true' : 'false'}" aria-label="${escHtml(mod.label)}" data-click="guild.module.toggle" data-module-key="${escHtml(mod.key)}"></button>`}
        </div>`;
      }).join('')}
    </div>
    ${isOwner ? `<section class="card">
      <div class="manage-section-head"><h3>Pending module requests</h3><span class="chip ${requests.length ? 'chip-warning' : 'chip-muted'}">${requests.length} waiting</span></div>
      ${requests.length ? requests.map((key) => {
        const def = MODULE_DEFS.find((m) => m.key === key);
        return `<div class="manage-list-row">
          <div><div style="font-weight:600;">${escHtml(def?.label || key)}</div><div class="text-secondary" style="font-size:var(--fs-82);">Requested by a server admin · needs owner approval</div></div>
          <div class="flex gap-2">
            <button class="btn btn-secondary btn-sm" type="button" data-click="guild.module.resolve" data-module-key="${escHtml(key)}" data-approve="true">Approve</button>
            <button class="btn btn-ghost btn-sm" type="button" data-click="guild.module.resolve" data-module-key="${escHtml(key)}" data-approve="false">Reject</button>
          </div>
        </div>`;
      }).join('') : '<p class="manage-purpose" style="margin:0;">No module requests waiting.</p>'}
      <p class="field-hint mt-2">Only the bot owner can approve a module request.</p>
    </section>` : `<div class="access-banner info"><span>Profiles are always available. AI chat needs an owner-approved module and a Groq key in Settings.</span></div>`}
  `;
  container.prepend(header);
}

/* ── Notification policy ────────────────────────────────────────────── */

function policySwitchRow(key, label, desc, checked) {
  return `<label class="manage-switch-row">
    <span class="manage-switch-text">
      <span class="manage-switch-label">${escHtml(label)}</span>
      <span class="manage-switch-desc">${escHtml(desc)}</span>
    </span>
    <input type="checkbox" class="manage-switch" data-policy-key="${escHtml(key)}" ${checked ? 'checked' : ''}>
  </label>`;
}

async function renderGuildNotifications() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const res = await api(`/api/guild/${State.currentGuildId}/notifications/policy`);
  if (!pageStillActive(['manage-notifications'])) return;
  const container = $('page-content');
  if (!res) {
    container.innerHTML = `<div class="access-banner warning" role="alert"><span>Could not load the notification policy.</span><button class="btn btn-secondary btn-sm" type="button" id="notif-policy-retry">Retry</button></div>`;
    document.getElementById('notif-policy-retry')?.addEventListener('click', renderGuildNotifications);
    return;
  }
  const p = res.policy || {};
  const read = (snake, camel, dflt = true) => (p[snake] !== undefined ? Boolean(p[snake]) : (p[camel] !== undefined ? Boolean(p[camel]) : dflt));
  const mode = p.policyMode === 'forced' ? 'forced' : 'recommended';

  const header = managePageHeader({
    title: 'Notifications',
    subtitle: 'Which events ping members, and how strict the rules are.',
    section: 'Notifications',
  });
  container.innerHTML = `
    <div class="manage-narrow">
      <section class="card">
        <div class="manage-section-head"><h3>Server notifications</h3><span class="chip chip-muted">Saved per server</span></div>
        ${policySwitchRow('events_enabled', 'Event announcements', 'Scheduled raid and guild event announcements.', read('events_enabled', 'eventsEnabled'))}
        ${policySwitchRow('tournaments_enabled', 'Tournament alerts', 'Tournament pairings, match results and advancements.', read('tournaments_enabled', 'tournamentsEnabled'))}
        ${policySwitchRow('membership_requests_enabled', 'Join requests', 'Ping admins when someone asks to join.', read('membership_requests_enabled', 'adminJoinRequestsEnabled'))}
        ${policySwitchRow('announcements_enabled', 'System and maintenance', 'Bot gateway status updates and maintenance notices.', read('announcements_enabled', 'systemAnnouncementsEnabled'))}
      </section>

      <section class="card">
        <div class="manage-section-head"><h3>Enforcement mode</h3></div>
        <div class="manage-radio-list" role="radiogroup" aria-label="Enforcement mode">
          <label class="manage-radio">
            <input type="radio" name="manage-policy-mode" value="recommended" ${mode === 'recommended' ? 'checked' : ''}>
            <span><strong>Recommended</strong><span class="manage-radio-desc">These switches are defaults. Members can still adjust their own levels.</span></span>
          </label>
          <label class="manage-radio">
            <input type="radio" name="manage-policy-mode" value="forced" ${mode === 'forced' ? 'checked' : ''}>
            <span><strong>Enforced</strong><span class="manage-radio-desc">Members cannot turn these categories off for this server. Do not disturb and quiet hours still work.</span></span>
          </label>
        </div>
        <p class="field-hint">Enforcement is saved with the policy. Every member can still mute direct messages.</p>
      </section>

      <div style="${SAVE_BAR_STYLE}">
        <button class="btn btn-secondary" type="button" id="notif-policy-cancel">Cancel</button>
        <button class="btn btn-primary" type="button" id="notif-policy-save">Save notification policy</button>
      </div>
    </div>
  `;
  container.prepend(header);

  document.getElementById('notif-policy-cancel')?.addEventListener('click', () => {
    if (pageStillActive(['manage-notifications'])) renderGuildNotifications();
  });

  document.getElementById('notif-policy-save')?.addEventListener('click', async (ev) => {
    const button = ev.currentTarget;
    const on = (key) => Boolean(container.querySelector(`[data-policy-key="${key}"]`)?.checked);
    const nextMode = container.querySelector('input[name="manage-policy-mode"]:checked')?.value === 'forced' ? 'forced' : 'recommended';
    const events = on('events_enabled');
    const tournaments = on('tournaments_enabled');
    const membership = on('membership_requests_enabled');
    const announcements = on('announcements_enabled');
    button.disabled = true;
    const payload = {
      events_enabled: events,
      tournaments_enabled: tournaments,
      membership_requests_enabled: membership,
      announcements_enabled: announcements,
      // Camel-case aliases keep the Flutter admin screen and older web
      // clients reading the same values.
      eventsEnabled: events,
      tournamentsEnabled: tournaments,
      adminJoinRequestsEnabled: membership,
      systemAnnouncementsEnabled: announcements,
      policyMode: nextMode,
      admin_channel_id: p.admin_channel_id ?? null,
    };
    const result = await api(`/api/guild/${State.currentGuildId}/notifications/policy`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    button.disabled = false;
    if (result && result.success !== false && !result.error) toast('Notification policy saved.', 'success');
    else toast(result?.error || 'Failed to save the notification policy', 'error');
  });
}

/* ── Server settings ────────────────────────────────────────────────── */

function settingChannelSelect(id, value, channels, noneLabel) {
  if (channels) {
    return `<select class="form-control" id="${id}">${channelSelectOptions(channels, value, noneLabel)}</select>`;
  }
  return `<select class="form-control" id="${id}" disabled><option value="${escHtml(value || '')}">${escHtml(value || 'Channel list unavailable')}</option></select>`;
}

async function renderGuildSettings() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const [data, channelsRes] = await Promise.all([
    api(`/api/guild/${State.currentGuildId}/settings`),
    api(`/api/guild/${State.currentGuildId}/channels-and-roles`).catch(() => null),
  ]);
  if (!pageStillActive(['manage-settings'])) return;
  const container = $('page-content');
  if (!data) {
    container.innerHTML = `<div class="access-banner warning" role="alert"><span>Could not load server settings.</span><button class="btn btn-secondary btn-sm" type="button" id="settings-retry">Retry</button></div>`;
    document.getElementById('settings-retry')?.addEventListener('click', renderGuildSettings);
    return;
  }
  const cfg = data.config || {};
  const channels = Array.isArray(channelsRes?.channels) ? channelsRes.channels : null;
  const keySet = Boolean(cfg.groq_api_key_set);

  const header = managePageHeader({
    title: 'Server settings',
    subtitle: 'Channels and server basics for the selected server.',
    section: 'Settings',
  });
  container.innerHTML = `
    <div class="manage-narrow">
      ${!channels ? `<div class="access-banner warning mb-2" role="alert"><span>Could not load the channel list. Retry to pick channels by name.</span><button class="btn btn-secondary btn-sm" type="button" id="settings-retry-channels">Retry</button></div>` : ''}
      <section class="card">
        <div class="manage-section-head"><h3>Server</h3></div>
        <div class="form-group">
          <label class="form-label" for="manage-leave-channel">Leave channel</label>
          ${settingChannelSelect('manage-leave-channel', cfg.leave_channel_id, channels, 'No leave channel')}
          <div class="field-hint">A short goodbye note posts here when a member leaves.</div>
        </div>
        <div class="form-group">
          <label class="form-label" for="manage-welcome-channel">Welcome channel</label>
          ${settingChannelSelect('manage-welcome-channel', cfg.welcomeChannel, channels, 'No welcome channel')}
        </div>
        <div class="form-group">
          <label class="form-label" for="manage-log-channel">Log channel</label>
          ${settingChannelSelect('manage-log-channel', cfg.logChannel, channels, 'No log channel')}
        </div>
        <div class="form-group">
          <label class="form-label" for="manage-welcome-message">Welcome message</label>
          <textarea class="form-control" id="manage-welcome-message" rows="3" placeholder="Welcome {user} to the server!">${escHtml(cfg.welcomeMessage || '')}</textarea>
          <div class="field-hint">Use {user} for the member name.</div>
        </div>
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label" for="manage-language">Language</label>
            <select class="form-control" id="manage-language">
              <option value="en" ${(!cfg.language || cfg.language === 'en') ? 'selected' : ''}>English</option>
              <option value="zh" ${cfg.language === 'zh' ? 'selected' : ''}>中文</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="manage-prefix">Command prefix</label>
            <input class="form-control" id="manage-prefix" type="text" maxlength="3" value="${escHtml(cfg.prefix || '!')}" placeholder="!">
          </div>
        </div>
      </section>

      <section class="card">
        <div class="manage-section-head"><h3>Groq key</h3><span class="chip ${keySet ? 'chip-success' : 'chip-muted'}">${keySet ? 'Set' : 'Not set'}</span></div>
        <p class="manage-purpose">Powers AI chat for this server. The key is stored encrypted and never shown in full.</p>
        ${keySet ? `<div class="manage-list-row">
          <div><div style="font-weight:600;">Groq API key</div><div class="text-secondary" style="font-size:var(--fs-82);">Stored · ${escHtml(cfg.groq_api_key_hint || 'hidden')}</div></div>
          <button class="btn btn-ghost btn-sm" type="button" id="manage-clear-groq">Remove key</button>
        </div>` : ''}
        <div class="form-group">
          <label class="form-label" for="manage-groq-key">${keySet ? 'New Groq API key' : 'Set Groq API key'}</label>
          <input class="form-control" type="password" id="manage-groq-key" value="" autocomplete="off" spellcheck="false" placeholder="gsk_...">
          <div class="field-hint">Only the Save key button changes the stored key. Leaving this field empty keeps the current key.</div>
          <button class="btn btn-secondary btn-sm mt-1" type="button" id="manage-save-groq" disabled>Save key</button>
        </div>
      </section>

      <div style="${SAVE_BAR_STYLE}">
        <button class="btn btn-secondary" type="button" id="manage-cancel-settings">Cancel</button>
        <button class="btn btn-primary" type="button" id="manage-save-settings" ${channels ? '' : 'disabled'}>Save settings</button>
      </div>
    </div>
  `;
  container.prepend(header);

  document.getElementById('settings-retry-channels')?.addEventListener('click', renderGuildSettings);
  document.getElementById('manage-cancel-settings')?.addEventListener('click', () => {
    if (pageStillActive(['manage-settings'])) renderGuildSettings();
  });

  const groqInput = document.getElementById('manage-groq-key');
  const groqSaveBtn = document.getElementById('manage-save-groq');
  groqInput?.addEventListener('input', () => {
    if (groqSaveBtn) groqSaveBtn.disabled = !groqInput.value.trim();
  });
  groqSaveBtn?.addEventListener('click', async (ev) => {
    const key = groqInput?.value.trim() || '';
    if (!key) {
      toast('Enter a new Groq API key first.', 'info');
      return;
    }
    const button = ev.currentTarget;
    button.disabled = true;
    const res = await api(`/api/guild/${State.currentGuildId}/settings`, {
      method: 'POST',
      body: JSON.stringify({ config: { groq_api_key: key } }),
    });
    button.disabled = false;
    if (res && res.success) {
      toast('Groq API key saved.', 'success');
      feedbackBtn(button, 'Saved!');
      if (pageStillActive(['manage-settings'])) renderGuildSettings();
    } else {
      toast(res?.error || 'Failed to save the Groq key', 'error');
    }
  });

  document.getElementById('manage-save-settings')?.addEventListener('click', async (ev) => {
    const button = ev.currentTarget;
    const config = {
      leave_channel_id: document.getElementById('manage-leave-channel')?.value || '',
      welcomeChannel: document.getElementById('manage-welcome-channel')?.value || '',
      logChannel: document.getElementById('manage-log-channel')?.value || '',
      welcomeMessage: document.getElementById('manage-welcome-message')?.value || '',
      language: document.getElementById('manage-language')?.value || 'en',
      prefix: document.getElementById('manage-prefix')?.value.trim() || '!',
    };
    button.disabled = true;
    const res = await api(`/api/guild/${State.currentGuildId}/settings`, {
      method: 'POST',
      body: JSON.stringify({ config }),
    });
    button.disabled = false;
    if (res && res.success) {
      toast('Settings saved.', 'success');
      feedbackBtn(button, 'Saved!');
    } else {
      toast(res?.error || 'Failed to save settings', 'error');
    }
  });

  document.getElementById('manage-clear-groq')?.addEventListener('click', async () => {
    if (!(await showDestructiveConfirm({
      title: 'Remove the Groq key?',
      bodyText: 'AI chat stops answering for this server until a new key is set.',
      losses: ['The stored Groq API key for this server'],
      confirmLabel: 'Remove key',
      variant: 'sheet',
    }))) return;
    const result = await api(`/api/guild/${State.currentGuildId}/settings`, {
      method: 'POST',
      body: JSON.stringify({ config: { groq_api_key_clear: true } }),
    });
    if (result?.success) {
      toast('Stored API key removed.', 'success');
      if (pageStillActive(['manage-settings'])) renderGuildSettings();
    } else {
      toast(result?.error || 'Failed to remove the key', 'error');
    }
  });
}

/* ── Insights: analytics + searchable command log ───────────────────── */

const LOG_PAGE_SIZE = 50;

function insightDayLabel(raw) {
  const parts = String(raw || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return String(raw || '');
  const day = parts.find((p) => /^\d{1,2}$/.test(p));
  const month = parts.find((p) => p !== day && /[A-Za-z]/.test(p));
  return day && month ? `${day} ${month}` : String(raw || '');
}

async function renderGuildInsights() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/analytics`);
  if (!pageStillActive(['manage-insights', 'guild-analytics', 'guild-logs'])) return;
  const container = $('page-content');
  if (!data) {
    container.innerHTML = `<div class="access-banner warning" role="alert"><span>Could not load server insights.</span><button class="btn btn-secondary btn-sm" type="button" id="insights-retry">Retry</button></div>`;
    document.getElementById('insights-retry')?.addEventListener('click', renderGuildInsights);
    return;
  }
  const daily = data.dailyActivity || [];
  const maxTotal = Math.max(1, ...daily.map((d) => d.total));
  const last7 = daily.reduce((sum, d) => sum + (Number(d.total) || 0), 0);
  let logState = { search: '', page: 0, rows: [], loading: false, failed: false, hasNext: false };

  const header = managePageHeader({
    title: 'Insights',
    subtitle: 'What members used, in plain numbers.',
    section: 'Insights',
  });
  container.innerHTML = `
    <div class="grid-4 grid-stats-compact mb-2">
      <div class="stat-card"><div class="stat-label">Commands in 7 days</div><div class="stat-value">${fmt(last7)}</div></div>
      <div class="stat-card"><div class="stat-label">Success rate (all time)</div><div class="stat-value text-green">${data.total ? data.successRate + '%' : '—'}</div></div>
      <div class="stat-card"><div class="stat-label">Failures (all time)</div><div class="stat-value text-red">${fmt(data.failures)}</div></div>
      <div class="stat-card"><div class="stat-label">Commands today</div><div class="stat-value">${fmt(data.today)}</div></div>
    </div>
    <section class="card mb-3">
      <div class="manage-section-head"><h3>Commands per day · 7 days</h3><span class="chip chip-brand">Last 7 days</span></div>
      <div class="bar-chart" role="img" aria-label="Bar chart of commands per day in the last 7 days">
        ${daily.map((d) => `<div class="bar" style="height:${Math.max(4, (d.total / maxTotal) * 76)}px"><div class="bar-tip">${escHtml(d.label)}: ${d.total} commands</div></div>`).join('')}
      </div>
      <div class="flex justify-between mt-1" style="font-size:var(--fs-75);color:var(--ds-text-muted)">
        ${daily.map((d) => `<span>${escHtml(insightDayLabel(d.label))}</span>`).join('')}
      </div>
    </section>
    <div class="grid-2 mb-3">
      <section class="card"><div class="card-title mb-2">Top users (all time)</div>
        ${(data.topUsers || []).slice(0, 8).map((u, i) => `<div class="flex justify-between items-center mb-1"><span><span style="color:var(--text-muted);font-size:var(--fs-80);width:18px;display:inline-block;">#${i + 1}</span>${escHtml(u.username)}</span><strong>${fmt(u.count)}</strong></div>`).join('') || '<p class="manage-purpose">No commands yet.</p>'}
      </section>
      <section class="card"><div class="card-title mb-2">Top commands (all time)</div>
        ${(data.mostUsed || []).slice(0, 8).map((c) => `<div class="flex justify-between items-center mb-1"><span class="mono">/${escHtml(c.command_name)}</span><strong>${fmt(c.count)}</strong></div>`).join('') || '<p class="manage-purpose">No commands yet.</p>'}
      </section>
    </div>
    <section class="card" aria-labelledby="command-log-title">
      <div class="manage-section-head">
        <h3 id="command-log-title">Command log</h3>
        <button class="btn btn-secondary btn-sm" type="button" id="log-export">Export this page CSV</button>
      </div>
      <div class="form-group">
        <label class="form-label" for="log-search">Search the log</label>
        <input class="form-control" id="log-search" type="search" placeholder="Search user or command">
      </div>
      <div id="log-results" aria-live="polite"></div>
      <div class="manage-pager">
        <button class="btn btn-secondary btn-sm" type="button" id="log-prev">Previous</button>
        <span id="log-page-label" class="manage-purpose">Page 1</span>
        <button class="btn btn-secondary btn-sm" type="button" id="log-next">Next</button>
      </div>
    </section>
  `;
  container.prepend(header);

  const results = document.getElementById('log-results');
  const pageLabel = document.getElementById('log-page-label');
  const prevBtn = document.getElementById('log-prev');
  const nextBtn = document.getElementById('log-next');

  function csvCell(value) {
    return `"${String(value ?? '').replace(/"/g, '""')}"`;
  }

  async function loadLogs() {
    logState.loading = true;
    results.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading log…</p></div>';
    const query = new URLSearchParams({ limit: String(LOG_PAGE_SIZE), offset: String(logState.page * LOG_PAGE_SIZE) });
    if (logState.search) query.set('search', logState.search);
    const res = await api(`/api/guild/${State.currentGuildId}/commands?${query.toString()}`);
    logState.loading = false;
    if (!res) {
      logState.failed = true;
      results.innerHTML = `<div class="access-banner warning" role="alert"><span>Could not load the command log.</span><button class="btn btn-secondary btn-sm" type="button" id="log-retry">Retry</button></div>`;
      document.getElementById('log-retry')?.addEventListener('click', loadLogs);
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      return;
    }
    logState.failed = false;
    logState.rows = res.history || [];
    logState.rows = sortNewestFirst(
      logState.rows,
      (l) => firstDateMs(l, ['timestamp', 'created_at', 'createdAt']),
      (l) => String(l?.id ?? `${l?.timestamp ?? ''}:${l?.command_name ?? ''}:${l?.user_id ?? ''}`)
    );
    logState.hasNext = logState.rows.length === LOG_PAGE_SIZE;
    results.innerHTML = logState.rows.length ? `<div class="table-wrap"><table class="data-table">
      <thead><tr><th scope="col">Command</th><th scope="col">User</th><th scope="col">Time</th><th scope="col">Status</th><th scope="col">Duration</th></tr></thead>
      <tbody>${logState.rows.map((l) => `<tr>
        <td><code>/${escHtml(l.command_name)}</code></td>
        <td>${escHtml(l.username || l.user_id || '?')}</td>
        <td style="font-size:var(--fs-80)">${ago(l.timestamp)}</td>
        <td>${l.success ? badge('OK', 'green') : badge('Failed', 'red')}</td>
        <td style="font-size:var(--fs-80)">${escHtml(l.execution_time || 0)}ms</td>
      </tr>`).join('')}</tbody></table></div>`
      : emptyCard('No commands logged', logState.search ? 'No log entry matches that search. Try another name or command.' : 'Commands appear here after members use the bot.');
    pageLabel.textContent = `Page ${logState.page + 1}`;
    prevBtn.disabled = logState.page === 0;
    nextBtn.disabled = !logState.hasNext;
  }

  let searchTimer = null;
  document.getElementById('log-search')?.addEventListener('input', (ev) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (!results.isConnected || !pageStillActive(['manage-insights', 'guild-analytics', 'guild-logs'])) return;
      logState.search = ev.target.value.trim();
      logState.page = 0;
      loadLogs();
    }, 300);
  });
  prevBtn.addEventListener('click', () => { if (logState.page > 0) { logState.page -= 1; loadLogs(); } });
  nextBtn.addEventListener('click', () => { if (logState.hasNext) { logState.page += 1; loadLogs(); } });
  document.getElementById('log-export')?.addEventListener('click', () => {
    if (!logState.rows.length) { toast('There is no log page to export yet.', 'info'); return; }
    const rows = [['command', 'user', 'timestamp', 'status', 'duration_ms']];
    for (const l of logState.rows) {
      rows.push([l.command_name, l.username || l.user_id || '', l.timestamp ? new Date(l.timestamp).toISOString() : '', l.success ? 'ok' : 'failed', l.execution_time || 0]);
    }
    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `command-log-page-${logState.page + 1}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('CSV export started.', 'success');
  });

  await loadLogs();
}

/* Compatibility wrappers: old routes keep working. */

async function renderGuildAnalytics() {
  return renderGuildInsights();
}

async function renderGuildLogs() {
  return renderGuildInsights();
}

/* ── Global helpers kept for owner pages ────────────────────────────── */

window.resolveModuleRequest = async function(key, approve) {
  const result = await api(`/api/guild/${State.currentGuildId}/resolve-module-request`, {
    method: 'POST',
    body: JSON.stringify({ moduleKey: key, approve })
  });
  if (result && result.success) {
    toast(`Module request ${approve ? 'approved' : 'rejected'}`, 'success');
    navigate('manage-modules');
  }
};

window.toggleModule = async function(key) {
  const t = document.getElementById(`toggle-${key}`);
  if (!t) return;
  const next = !window._moduleState[key];
  window._moduleState[key] = next;
  t.classList.toggle('on', next);
  t.setAttribute('aria-checked', String(next));
  t.style.pointerEvents = 'none';

  const result = await api(`/api/guild/${State.currentGuildId}/settings`, {
    method: 'POST',
    body: JSON.stringify({ modules: window._moduleState })
  });

  t.style.pointerEvents = 'auto';
  if (result?.success) {
    toast(`${key === 'nameplate' ? 'Profiles' : 'AI chat'} ${next ? 'enabled' : 'disabled'}`, 'success');
  } else {
    window._moduleState[key] = !next;
    t.classList.toggle('on', !next);
    t.setAttribute('aria-checked', String(!next));
    toast(`Failed to update ${key}`, 'error');
  }
};

window.requestModule = async function(moduleKey, moduleLabel) {
  const result = await api(`/api/guild/${State.currentGuildId}/request-module`, {
    method: 'POST',
    body: JSON.stringify({ moduleKey, moduleLabel })
  });
  if (result?.success) toast(`Request for ${moduleLabel} sent to the bot owner`, 'success');
};

delegate('click', {
  'guild.navigate': function(el) { navigate(el.dataset.route); },
  'guild.module.request': function(el) { window.requestModule(el.dataset.moduleKey, el.dataset.moduleLabel); },
  'guild.module.resolve': function(el) { window.resolveModuleRequest(el.dataset.moduleKey, el.dataset.approve === 'true'); },
  'guild.module.toggle': function(el) { window.toggleModule(el.dataset.moduleKey); },
});

delegate('error', {
  'guild.avatar.fallback': function(el) {
    el.style.display = 'none';
    if (el.nextElementSibling) el.nextElementSibling.style.display = 'flex';
  },
});

export {
  renderGuildSelect,
  renderGuildOverview,
  renderGuildMembers,
  renderGuildModules,
  renderGuildNotifications,
  renderGuildSettings,
  renderGuildInsights,
  renderGuildAnalytics,
  renderGuildLogs,
};
