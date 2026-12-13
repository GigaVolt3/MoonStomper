import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showOverlayPrompt, showDestructiveConfirm, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, feedbackBtn } from '../core.js';
import { navigate, escHtml } from '../app.js';
import { guildHeaderHtml } from '../js/render-safe.js';
import { delegate } from '../js/delegated.js';

async function renderGuildSelect() {
  setLoading();
  const guilds = await api('/api/my-guilds');
  if (!guilds) return;

  if (guilds.length === 0) {
    $('page-content').innerHTML = `<div class="card"><div class="empty-state"><div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg></div><div class="empty-title">No Servers Found</div><div class="empty-sub">You are not an admin of any approved MoonStomper server.</div></div></div>`;
    return;
  }


  if (guilds.length === 1 && !State.currentGuildId) {
    State.currentGuildId = guilds[0].id;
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
    const modList = Object.entries(modules).filter(([k,v]) => v && managedModules.includes(k)).map(([k]) => badge(escHtml(k), 'blue')).join(' ');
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
}

async function openServerDiscoveryModal() {
  const res = await api('/api/servers/discover');
  if (!res || !res.servers) return;
  const servers = res.servers;

  const content = `
    <div class="mb-3">
      <p class="text-secondary" style="font-size: 0.9rem;">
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
                <div class="text-secondary" style="font-size: 0.8rem;">${fmt(s.memberCount)} members &middot; ${policy === 'allow_automatically' ? 'Open Access' : policy === 'disable_joining' ? 'Closed' : 'Request to Join'}</div>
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

  showModal('Discover Servers', content, [
    { label: 'Close', variant: 'secondary', onClick: () => closeModal() }
  ]);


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
          closeModal();
          renderGuildSelect();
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
          closeModal();
          openServerDiscoveryModal();
        }
      } finally {
        b.disabled = false;
      }
    });
  });
}

async function renderGuildOverview() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const [data, policyRes, requestsRes, notifPolicyRes, rosterRes] = await Promise.all([
    api(`/api/guild/${State.currentGuildId}/overview`),
    api(`/api/guild/${State.currentGuildId}/joining-policy`).catch(() => null),
    api(`/api/guild/${State.currentGuildId}/join-requests`).catch(() => null),
    api(`/api/guild/${State.currentGuildId}/notifications/policy`).catch(() => null),
    api(`/api/guilds/${State.currentGuildId}/activity/roster`).catch(() => null)
  ]);
  if (!data) return;

  const g = data.guild;
  const s = data.stats;
  const mods = data.approval.modules || {};
  const currentPolicy = policyRes?.policy?.policy || 'request_to_join';
  const joinRequests = requestsRes?.requests || [];
  const notifPolicy = notifPolicyRes?.policy || {
    eventsEnabled: true,
    tournamentsEnabled: true,
    adminJoinRequestsEnabled: true,
    systemAnnouncementsEnabled: true,
    policyMode: 'recommended'
  };

  // In-game guild management: overall roster + stats from member screenshots
  // (not rewards). Latest snapshot week is used; card detail accumulates per
  // member across screenshots.
  const rst = rosterRes?.stats || null;
  const rfoot = rosterRes?.footer || {};
  const rosterMembers = rosterRes?.members || [];
  const guildMgmtHtml = rst ? `
    <div class="card mb-4">
      <div class="section-title mb-2" style="font-size: 1.1rem; font-weight: 600;">Guild Management — In-Game Roster &amp; Overall Stats</div>
      <p class="text-secondary mb-3" style="font-size: 0.85rem;">
        ${escHtml(rosterRes.guild_name || g.name)} · latest screenshot week ${escHtml(rosterRes.week_key || '-')} ·
        ${escHtml(rst.card_profiles)} member profile(s) from screenshots · ${escHtml(rosterRes.counts?.screenshots ?? 0)} screenshot(s) read
      </p>
      <div class="grid-4 mb-3">
        <div class="stat-card"><div class="stat-label">Guild Members</div><div class="stat-value">${rfoot.members_current != null ? `${fmt(rfoot.members_current)} / ${fmt(rfoot.members_total ?? '-')}` : fmt(rst.total_seen)}</div></div>
        <div class="stat-card"><div class="stat-label">Apprentice</div><div class="stat-value">${rfoot.apprentice_current != null ? `${fmt(rfoot.apprentice_current)} / ${fmt(rfoot.apprentice_total ?? '-')}` : '—'}</div></div>
        <div class="stat-card"><div class="stat-label">Registered</div><div class="stat-value">${fmt(rst.registered)} <span class="text-secondary" style="font-size:.8rem">/ ${fmt(rst.total_seen)} seen</span></div></div>
        <div class="stat-card"><div class="stat-label">Approved Members</div><div class="stat-value">${fmt(rst.approved_members)}</div></div>
        <div class="stat-card"><div class="stat-label">Card Profiles</div><div class="stat-value">${fmt(rst.card_profiles)}</div></div>
        <div class="stat-card"><div class="stat-label">Avg Level</div><div class="stat-value">${rst.avg_level != null ? escHtml(rst.avg_level) : '—'} <span class="text-secondary" style="font-size:.8rem">${fmt(rst.level100_count)} at Lv100</span></div></div>
        <div class="stat-card"><div class="stat-label">Total Activity</div><div class="stat-value">${fmt(rst.total_activity)}</div></div>
        <div class="stat-card"><div class="stat-label">Total Clears</div><div class="stat-value">${fmt(rst.total_clears)}</div></div>
      </div>
      <p class="text-secondary mb-2" style="font-size: 0.85rem;">
        Positions: ${(rst.positions || []).map((p) => `${escHtml(p.name)} ×${fmt(p.count)}`).join(' · ') || '—'}<br />
        Treasure tokens (${fmt(rst.card_profiles)} profiles): ${fmt(rst.weekly_tokens_total)} weekly · ${fmt(rst.total_tokens_total)} total ·
        Highest floor: ${rst.max_highest_floor != null ? fmt(rst.max_highest_floor) : '—'}
        ${(rst.regions || []).length ? `<br />Regions: ${rst.regions.map((r) => `${escHtml(r.name)} ×${fmt(r.count)}`).join(' · ')}` : ''}
      </p>
      ${rosterMembers.length ? `
      <div style="display:flex;flex-direction:column;gap:0.5rem;">
        ${rosterMembers.map((m) => {
          const pts = m.last_week_activity ?? m.weekly_activity_table;
          const c = m.card || {};
          const detail = [c.region, c.days_joined_days != null ? `${c.days_joined_days}d joined` : '',
            c.weekly_treasure_tokens != null ? `${fmt(c.weekly_treasure_tokens)} weekly tokens` : '',
            c.total_treasure_tokens != null ? `${fmt(c.total_treasure_tokens)} total tokens` : '',
            c.highest_floor != null ? `floor ${c.highest_floor}` : '',
            c.skyward_bond ? `Skyward Bond: ${c.skyward_bond}` : ''].filter(Boolean).join(' · ');
          return `<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;padding:0.6rem 0.9rem;">
            <div style="min-width:0">
              <div style="font-weight:600;">${escHtml(m.ign || m.user_id || '-')}</div>
              <div class="text-secondary" style="font-size:0.8rem">${escHtml(m.position || '-')} · Lv ${escHtml(m.level ?? '-')} · clears ${escHtml(m.hero_realm_clears ?? '-')}${detail ? ` · ${escHtml(detail)}` : ''}</div>
            </div>
            <div style="text-align:right;white-space:nowrap">
              <div style="font-weight:700;">${pts != null ? fmt(pts) : '-'}</div>
              <div>${m.registered ? (m.membership_status === 'approved' ? badge('Member', 'green') : badge(m.membership_status || 'none', 'yellow')) : badge('Not registered', 'red')}</div>
            </div>
          </div>`;
        }).join('')}
      </div>` : `<div class="text-secondary" style="font-size:0.85rem;">No members seen yet. Accept a member screenshot in Guild Rewards to build the roster.</div>`}
    </div>
  ` : '';

  $('page-content').innerHTML = `
    ${guildHeaderHtml({
      icon: g.icon,
      name: g.name,
      memberCountLabel: fmt(g.memberCount),
      approvalStatus: data.approval.status,
      modules: Object.entries(mods).filter(([k, v]) => v && ['nameplate', 'ai'].includes(k)).map(([k]) => k),
    })}

    <div class="grid-4 mb-2">
      <div class="stat-card">
        <div class="stat-label">Commands (7d)</div>
        <div class="stat-value">${fmt(s.commandsLast7d)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Success Rate</div>
        <div class="stat-value text-green">${s.commandsLast7d ? s.commandSuccessRate + '%' : '—'}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">On leave</div>
        <div class="stat-value">${s.vacationingMembers}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Registered</div>
        <div class="stat-value">${s.registeredMembers}</div>
      </div>
    </div>

    <div class="access-banner info mb-3">
      <span>You are viewing <strong>${escHtml(g.name)}</strong>. You can manage membership policies, notifications, modules, and member activity.</span>
    </div>

    <div class="flex gap-2 flex-wrap mb-4">
      <a class="btn btn-secondary" href="/guild/${encodeURIComponent(State.currentGuildId)}" target="_blank" rel="noopener">Public Guild Overview</a>
      <button class="btn btn-primary" data-click="guild.navigate" data-route="guild-members">View Members</button>
      <button class="btn btn-secondary" data-click="guild.navigate" data-route="guild-modules">Manage Modules</button>
      <button class="btn btn-secondary" data-click="guild.navigate" data-route="guild-analytics">Analytics</button>
      ${State.user.role !== 'owner' ? '' : `<button class="btn btn-secondary" data-click="guild.navigate" data-route="guild-select">← Back to Servers</button>`}
    </div>

    ${guildMgmtHtml}

    <!-- Server Joining Policy & Join Requests -->
    <div class="card mb-4">
      <div class="section-title mb-2" style="font-size: 1.1rem; font-weight: 600;">Server Joining Policy & Access Controls</div>
      <p class="text-secondary mb-3" style="font-size: 0.85rem;">Determine how new members can discover and request to join this server.</p>

      <div style="display: flex; flex-direction: column; gap: 0.75rem; margin-bottom: 1.25rem;">
        <label style="display: flex; align-items: center; gap: 0.75rem; cursor: pointer;">
          <input type="radio" name="joining-policy" value="request_to_join" ${currentPolicy === 'request_to_join' ? 'checked' : ''} />
          <div>
            <div style="font-weight: 600;">Request to Join (Default - Admin Approval Required)</div>
            <div class="text-secondary" style="font-size: 0.8rem;">Prospective members must submit a request. Admins approve to generate an invite.</div>
          </div>
        </label>
        <label style="display: flex; align-items: center; gap: 0.75rem; cursor: pointer;">
          <input type="radio" name="joining-policy" value="allow_automatically" ${currentPolicy === 'allow_automatically' ? 'checked' : ''} />
          <div>
            <div style="font-weight: 600;">Open Access (Allow Automatically)</div>
            <div class="text-secondary" style="font-size: 0.8rem;">Any verified MoonStomper user can join this server directly without manual approval.</div>
          </div>
        </label>
        <label style="display: flex; align-items: center; gap: 0.75rem; cursor: pointer;">
          <input type="radio" name="joining-policy" value="disable_joining" ${currentPolicy === 'disable_joining' ? 'checked' : ''} />
          <div>
            <div style="font-weight: 600;">Disable Joining (Applications Closed)</div>
            <div class="text-secondary" style="font-size: 0.8rem;">Hide or close membership applications for this server.</div>
          </div>
        </label>
      </div>

      <button id="btn-save-joining-policy" class="btn btn-sm btn-secondary mb-3">Save Joining Policy</button>

      <hr style="border: 0; border-top: 1px solid rgba(var(--rgb-white), 0.06); margin: 1rem 0;" />

      <div class="section-title mb-2" style="font-size: 1rem; font-weight: 600;">Pending Membership Requests (${joinRequests.length})</div>
      ${joinRequests.length === 0 ? `
        <div class="text-secondary" style="font-size: 0.85rem;">No pending membership requests for this server.</div>
      ` : `
        <div style="display: flex; flex-direction: column; gap: 0.75rem;">
          ${joinRequests.map(r => `
            <div class="card" style="display: flex; justify-content: space-between; align-items: center; padding: 0.75rem 1rem;">
              <div>
                <div style="font-weight: 600;">${escHtml(r.username || r.userId)} ${badge(escHtml(r.status), r.status === 'approved' ? 'green' : r.status === 'rejected' ? 'red' : 'yellow')}</div>
                <div class="text-secondary" style="font-size: 0.8rem; margin-top: 0.25rem;">Note: "${escHtml(r.reason || 'None')}" &middot; ${ago(r.createdAt)}</div>
              </div>
              <div style="display: flex; gap: 0.5rem;">
                ${r.status === 'pending' ? `
                  <button class="btn btn-sm btn-secondary btn-approve-join" data-id="${escHtml(r.id)}">Approve</button>
                  <button class="btn btn-sm btn-danger btn-reject-join" data-id="${escHtml(r.id)}">Reject</button>
                ` : r.inviteUrl ? `<a href="${escHtml(r.inviteUrl)}" target="_blank" class="btn btn-sm btn-secondary">Invite Link</a>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      `}
    </div>

    <!-- Server Notification Policy -->
    <div class="card mb-4">
      <div class="section-title mb-2" style="font-size: 1.1rem; font-weight: 600;">Server Administrative Notification Policy</div>
      <p class="text-secondary mb-3" style="font-size: 0.85rem;">Configure default automated broadcast behavior and admin alert rules for this guild.</p>

      <div style="display: flex; flex-direction: column; gap: 0.85rem;">
        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Server-Wide Event Announcements</div>
            <div class="text-secondary" style="font-size: 0.8rem;">Dispatch scheduled raid and guild event announcements</div>
          </div>
          <input type="checkbox" id="policy-events" ${notifPolicy.eventsEnabled !== false ? 'checked' : ''} style="width: 18px; height: 18px;" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Tournament & Bracket Alerts</div>
            <div class="text-secondary" style="font-size: 0.8rem;">Broadcast tournament pairings, match results, and advancements</div>
          </div>
          <input type="checkbox" id="policy-tournaments" ${notifPolicy.tournamentsEnabled !== false ? 'checked' : ''} style="width: 18px; height: 18px;" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Admin Alerts for Join Requests</div>
            <div class="text-secondary" style="font-size: 0.8rem;">Notify administrators when a user applies to join this server</div>
          </div>
          <input type="checkbox" id="policy-admin-requests" ${notifPolicy.adminJoinRequestsEnabled !== false ? 'checked' : ''} style="width: 18px; height: 18px;" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">System & Bot Maintenance Broadcasts</div>
            <div class="text-secondary" style="font-size: 0.8rem;">Deliver bot gateway status updates and maintenance notices</div>
          </div>
          <input type="checkbox" id="policy-system" ${notifPolicy.systemAnnouncementsEnabled !== false ? 'checked' : ''} style="width: 18px; height: 18px;" />
        </label>
      </div>

      <div style="margin-top: 1.25rem;">
        <button id="btn-save-notif-policy" class="btn btn-primary">
          <i data-lucide="check"></i> Save Notification Policy
        </button>
      </div>
    </div>
  `;


  $('btn-save-joining-policy')?.addEventListener('click', async () => {
    const selected = document.querySelector('input[name="joining-policy"]:checked')?.value || 'request_to_join';
    const res = await api(`/api/guild/${State.currentGuildId}/joining-policy`, {
      method: 'PUT',
      body: JSON.stringify({ policy: selected, requiresReason: selected === 'request_to_join' })
    });
    if (res && res.success) {
      toast('Joining policy updated successfully', 'success');
    } else {
      toast(res?.error || 'Failed to update joining policy', 'error');
    }
  });

  document.querySelectorAll('.btn-approve-join').forEach(b => {
    b.addEventListener('click', async () => {
      const rid = b.dataset.id;
      b.disabled = true;
      try {
        const res = await api(`/api/guild/${State.currentGuildId}/join-requests/${rid}/approve`, {
          method: 'POST',
          body: '{}'
        });
        if (res && res.success) {
          toast(`Request approved. Invite: ${res.inviteUrl || 'Generated'}`, 'success');
          renderGuildOverview();
        } else {
          toast(res?.error || 'Failed to approve request', 'error');
        }
      } finally {
        b.disabled = false;
      }
    });
  });

  document.querySelectorAll('.btn-reject-join').forEach(b => {
    b.addEventListener('click', async () => {
      const rid = b.dataset.id;
      const enteredReason = await showOverlayPrompt({
        title: 'Reject this request',
        label: 'Reason for rejecting (optional)',
        helpText: 'The player reads this reason in their notification.',
        confirmLabel: 'Send rejection',
        variant: 'sheet',
        multiline: true,
      });
      if (enteredReason === null) return;
      const reason = enteredReason || '';
      b.disabled = true;
      try {
        const res = await api(`/api/guild/${State.currentGuildId}/join-requests/${rid}/reject`, {
          method: 'POST',
          body: JSON.stringify({ reason })
        });
        if (res && res.success) {
          toast('Request rejected.', 'success');
          renderGuildOverview();
        } else {
          toast(res?.error || 'Failed to reject request', 'error');
        }
      } finally {
        b.disabled = false;
      }
    });
  });

  $('btn-save-notif-policy')?.addEventListener('click', async () => {
    const payload = {
      eventsEnabled: $('policy-events').checked,
      tournamentsEnabled: $('policy-tournaments').checked,
      adminJoinRequestsEnabled: $('policy-admin-requests').checked,
      systemAnnouncementsEnabled: $('policy-system').checked,
      policyMode: 'recommended'
    };
    const res = await api(`/api/guild/${State.currentGuildId}/notifications/policy`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    if (res && res.success) {
      toast('Server notification policy saved', 'success');
    } else {
      toast(res?.error || 'Failed to save policy', 'error');
    }
  });
}

async function renderGuildMembers() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/members`);
  if (!data) return;

  const members = data.members || [];
  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <p class="page-header-sub">${members.length} member${members.length !== 1 ? 's' : ''} currently on leave</p>
      </div>
      <div class="page-header-actions">
        <button class="btn btn-secondary btn-sm" data-click="guild.navigate" data-route="guild-overview">← Back</button>
      </div>
    </div>

    ${members.length === 0 ? `
    <div class="card"><div class="empty-state"><i data-lucide="check-circle" class="empty-icon" style="color:var(--green)"></i><div class="empty-title">All Members Active</div><div class="empty-sub">No members are currently on leave.</div></div></div>
    ` : `
    <div id="members-grid" class="grid-auto">
      ${members.map(m => {
        const isVac = m.onVacation;
        const vac = m.vacation || {};
        const leave = m.leaveStatus || {};
        return `
        <div class="member-card col">
          <div class="member-row">
            ${m.avatar ? `<img src="${escHtml(m.avatar)}" class="member-avatar" alt="${escHtml(m.username)}" />` : `<div class="member-avatar">${escHtml(((m.username || '?').trim().charAt(0) || '?').toUpperCase())}</div>`}
            <div class="member-meta">
              <div class="member-name truncate">${escHtml(m.username)}</div>
              <div class="member-sub">
                ${isVac ? badge('Leave', 'cyan') : badge('Leave', 'purple')}
              </div>
              <div class="member-date">
                ${isVac ? `Until: ${vac.end_date ? new Date(vac.end_date).toLocaleString(undefined, {year: 'numeric', month: 'short', day: 'numeric', hour:'2-digit', minute:'2-digit'}) : '—'}` : `Return: ${leave.return_date ? new Date(leave.return_date).toLocaleString(undefined, {year: 'numeric', month: 'short', day: 'numeric', hour:'2-digit', minute:'2-digit'}) : '—'}`}
              </div>
              ${isVac && !vac.is_private && vac.reason ? `<div class="member-reason">${escHtml(vac.reason)}</div>` : ''}
            </div>
          </div>
          <button class="btn btn-secondary btn-sm w-full" data-clear-vacation="${escHtml(m.userId)}">
            Clear leave status
          </button>
        </div>`;
      }).join('')}
    </div>
    `}
  `;




  const grid = $('members-grid');
  if (grid) {
    grid.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-clear-vacation]');
      if (btn && typeof window.adminClearVacation === 'function') {
        window.adminClearVacation(btn.dataset.clearVacation);
      }
    });
  }
}

async function renderGuildModules() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/settings`);
  if (!data) return;

  const mods = data.modules || {};
  const cfg = data.config || {};

  let saving = false;
  const currentModules = { ...mods };

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div><p class="page-header-sub">Enable or disable features for this server</p></div>
      <div class="page-header-actions">
        <button class="btn btn-secondary btn-sm" data-click="guild.navigate" data-route="guild-overview">← Back</button>
      </div>
    </div>

    <div class="grid-2">
      <div class="card" style="grid-column: 1 / -1; margin-bottom: 1rem;">
        <div class="card-title mb-1">Feature Modules</div>
        ${[
          { key: 'nameplate', label: 'Profiles', desc: 'Allow members to register and display profiles' },
          { key: 'ai', label: 'AI Chat', desc: 'Enable AI conversation features in this server' },
        ].map(mod => {
          const isLocked = State.user.role !== 'owner' && mod.key !== 'nameplate';
          const isRequested = State.user.role === 'owner' && cfg.module_requests && cfg.module_requests.includes(mod.key);

          return `
            <div class="toggle-row">
              <div class="toggle-info">
                <div class="toggle-label">
                  ${mod.label}
                  ${isLocked ? '<span class="text-muted text-xs">(Locked)</span>' : ''}
                  ${isRequested ? '<span class="chip chip-warning" style="margin-left:0.5rem">Pending Request</span>' : ''}
                </div>
                <div class="toggle-desc">${mod.desc}</div>
              </div>
              ${isLocked ? (
                currentModules[mod.key] ? `
                  <div class="toggle on" style="opacity:0.6; cursor:not-allowed;" title="Approved. Contact Bot Owner to disable." aria-disabled="true"></div>
                ` : `
                  <button class="btn btn-secondary btn-sm" data-click="guild.module.request" data-module-key="${escHtml(mod.key)}" data-module-label="${escHtml(mod.label)}">
                    Request Access
                  </button>
                `
              ) : isRequested ? `
                <div class="flex gap-2">
                  <button class="btn btn-success btn-sm" data-click="guild.module.resolve" data-module-key="${escHtml(mod.key)}" data-approve="true">Approve</button>
                  <button class="btn btn-danger btn-sm" data-click="guild.module.resolve" data-module-key="${escHtml(mod.key)}" data-approve="false">Reject</button>
                </div>
              ` : `
                <button type="button" class="toggle ${currentModules[mod.key] ? 'on' : ''}" id="toggle-${mod.key}" role="switch" aria-checked="${currentModules[mod.key] ? 'true' : 'false'}" aria-label="${escHtml(mod.label)}" data-click="guild.module.toggle" data-module-key="${escHtml(mod.key)}"></button>
              `}
            </div>
          `;
        }).join('')}
      </div>

      <div class="card">
        <div class="card-title mb-1">Server Configuration</div>
        <div class="form-group">
          <label class="form-label">Leave Channel ID</label>
          <input class="form-control" id="cfg-leave-channel" value="${cfg.leave_channel_id || ''}" placeholder="Discord channel ID" />
        </div>
        <div class="form-group">
          <label class="form-label">Welcome Message</label>
          <input class="form-control" id="cfg-welcome-msg" value="${escHtml(cfg.welcomeMessage || '')}" placeholder="Welcome {user} to the server!" />
        </div>
        <div class="form-group">
          <label class="form-label">Server Groq API Key</label>
          <input class="form-control" type="password" id="cfg-groq-api-key" value="" placeholder="${cfg.groq_api_key_set ? escHtml(cfg.groq_api_key_hint || 'A key is stored') : 'gsk_... (Optional server-wide key)'}" autocomplete="off" />
          <div class="field-hint" id="cfg-groq-api-key-hint">${cfg.groq_api_key_set
            ? 'A key is stored (' + escHtml(cfg.groq_api_key_hint || 'hidden') + '). Leave blank to keep it, or type a new key to replace it.'
            : 'No key stored. The bot uses its own key.'}</div>
          ${cfg.groq_api_key_set ? '<button class="btn btn-secondary btn-sm" id="cfg-groq-api-key-clear" type="button">Remove stored key</button>' : ''}
        </div>
        <button class="btn btn-primary w-full" id="save-config-btn" data-click="guild.config.save">Save Config</button>
      </div>
    </div>
  `;


  window._moduleState = { ...currentModules };



  const clearKeyBtn = document.getElementById('cfg-groq-api-key-clear');
  if (clearKeyBtn) {
    clearKeyBtn.addEventListener('click', async () => {
      if (!(await showDestructiveConfirm({
        title: 'Remove the Groq key?',
        bodyText: 'AI chat stops answering for this server until a new key is set.',
        losses: ['The stored Groq API key for this server'],
        confirmLabel: 'Remove key',
        variant: 'sheet',
      }))) return;
      const result = await api(`/api/guild/${State.currentGuildId}/settings`, {
        method: 'POST',
        body: JSON.stringify({ config: { groq_api_key_clear: true } })
      });
      if (result?.success) {
        toast('Stored API key removed.', 'success');
        renderGuildModules();
      } else {
        toast(result?.error || 'Failed to remove the key', 'error');
      }
    });
  }
}

window.resolveModuleRequest = async function(key, approve) {
  const result = await api(`/api/guild/${State.currentGuildId}/resolve-module-request`, {
    method: 'POST',
    body: JSON.stringify({ moduleKey: key, approve })
  });

  if (result && result.success) {
    toast(`Module request ${approve ? 'approved' : 'rejected'} successfully`, 'success');
    navigate('guild-modules');
  }
};

window.toggleModule = async function(key) {
  const t = document.getElementById(`toggle-${key}`);


  window._moduleState[key] = !window._moduleState[key];
  t.classList.toggle('on', window._moduleState[key]);
  t.setAttribute('aria-checked', String(window._moduleState[key]));
  t.style.pointerEvents = 'none';

  const result = await api(`/api/guild/${State.currentGuildId}/settings`, {
    method: 'POST',
    body: JSON.stringify({ modules: window._moduleState })
  });

  t.style.pointerEvents = 'auto';

  if (result?.success) {
    toast(`${key} module ${window._moduleState[key] ? 'enabled' : 'disabled'}`, 'success');
  } else {

    window._moduleState[key] = !window._moduleState[key];
    t.classList.toggle('on', window._moduleState[key]);
    t.setAttribute('aria-checked', String(window._moduleState[key]));
    toast(`Failed to update ${key} module`, 'error');
  }
};

window.saveServerStatus = async function() {
  const statusEl = document.getElementById('owner-server-status');
  if (!statusEl) return;
  const newStatus = statusEl.value;

  const result = await api(`/api/guild/${State.currentGuildId}/settings`, {
    method: 'POST',
    body: JSON.stringify({ status: newStatus })
  });
  if (result?.success) {
    toast(`Server status updated to ${newStatus.toUpperCase()}`, 'success');
  }
};

window.requestModule = async function(moduleKey, moduleLabel) {
  const result = await api(`/api/guild/${State.currentGuildId}/request-module`, {
    method: 'POST',
    body: JSON.stringify({ moduleKey, moduleLabel })
  });
  if (result?.success) {
    toast(`Request for ${moduleLabel} sent to Bot Owner`, 'success');
  }
};

window.saveConfig = async function() {
  const config = {
    leave_channel_id: document.getElementById('cfg-leave-channel')?.value || '',
    welcomeMessage: document.getElementById('cfg-welcome-msg')?.value || '',

    groq_api_key: document.getElementById('cfg-groq-api-key')?.value || '',
  };
  const result = await api(`/api/guild/${State.currentGuildId}/settings`, {
    method: 'POST',
    body: JSON.stringify({ config })
  });
  if (result?.success) {
    toast('Config saved', 'success');
    feedbackBtn(document.getElementById('save-config-btn'), 'Saved!');
  }
};

async function renderGuildAnalytics() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/analytics`);
  if (!data) return;

  const maxTotal = Math.max(...(data.dailyActivity || []).map(d => d.total), 1);

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div></div>
      <div class="page-header-actions">
        <button class="btn btn-secondary btn-sm" data-click="guild.navigate" data-route="guild-overview">← Back</button>
      </div>
    </div>

    <div class="grid-4 mb-2">
      <div class="stat-card"><div class="stat-label">Total Commands</div><div class="stat-value">${fmt(data.total)}</div></div>
      <div class="stat-card"><div class="stat-label">Success Rate</div><div class="stat-value text-green">${data.total ? data.successRate + '%' : '—'}</div></div>
      <div class="stat-card"><div class="stat-label">Total Failures</div><div class="stat-value text-red">${fmt(data.failures)}</div></div>
      <div class="stat-card"><div class="stat-label">Commands Today</div><div class="stat-value">${fmt(data.today)}</div></div>
    </div>

    <div class="grid-2 mb-2">
      <div class="card">
        <div class="card-title mb-2">7-Day Activity</div>
        <div class="bar-chart">
          ${(data.dailyActivity || []).map(d => `
            <div class="bar" style="height:${Math.max(4, (d.total/maxTotal)*76)}px">
              <div class="bar-tip">${escHtml(d.label)}: ${d.total} cmds</div>
            </div>
          `).join('')}
        </div>
        <div class="flex justify-between mt-1" style="font-size:.7rem;color:var(--text-muted)">
          ${(data.dailyActivity || []).map(d => `<span>${escHtml(d.label.split(' ')[1])}</span>`).join('')}
        </div>
      </div>
      <div class="card">
        <div class="card-title mb-2">Top Users</div>
        ${(data.topUsers || []).slice(0, 5).map((u, i) => `
          <div class="flex justify-between items-center mb-1">
            <div class="flex items-center gap-1">
              <span style="color:var(--text-muted);font-size:.8rem;width:16px">#${i+1}</span>
              <span class="truncate" style="max-width:140px">${escHtml(u.username)}</span>
            </div>
            <strong>${fmt(u.count)}</strong>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-title mb-2">Most Used Commands</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Command</th><th>Uses</th><th>Avg Time</th><th>Success Rate</th></tr></thead>
          <tbody>
            ${(data.mostUsed || []).map(c => `
              <tr>
                <td class="mono">/${escHtml(c.command_name)}</td>
                <td>${fmt(c.count)}</td>
                <td class="mono">${(c.avgTime || 0).toFixed(0)}ms</td>
                <td>
                  <div class="flex items-center gap-1">
                    <div class="progress-bar-wrap" style="width:60px"><div class="progress-bar ${c.successRate >= 90 ? 'green' : c.successRate >= 70 ? '' : 'red'}" style="width:${c.successRate?.toFixed(0)||100}%"></div></div>
                    <span class="text-secondary" style="font-size:.8rem">${(c.successRate||100).toFixed(0)}%</span>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}



async function renderGuildLogs() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/commands`);
  if (!data) return;

  const logs = data.logs || [];
  await resolveUserNames(logs.map(l => l.user_id).filter(Boolean));

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <p class="page-header-sub">${logs.length} recent command${logs.length !== 1 ? 's' : ''}</p>
      </div>
      <div class="page-header-actions">
        <button class="btn btn-secondary btn-sm" data-click="guild.navigate" data-route="guild-overview">← Back</button>
      </div>
    </div>
    ${logs.length === 0 ? `
      <div class="card"><div class="empty-state"><i data-lucide="clipboard-x" class="empty-icon" style="color:var(--text-muted)"></i><div class="empty-title">No Commands Logged</div></div></div>
    ` : `
    <div class="card" style="overflow-x:auto">
      <table class="data-table">
        <thead><tr><th>Command</th><th>User</th><th>Time</th><th>Status</th><th>Duration</th></tr></thead>
        <tbody>
          ${logs.map(l => `
          <tr>
            <td><code>/${escHtml(l.command_name)}</code></td>
            <td>${escHtml(UserNamesCache[l.user_id] || l.username || l.user_id || '?')}</td>
            <td style="font-size:.8rem">${ago(l.timestamp)}</td>
            <td>${l.success ? badge('OK', 'green') : badge('Failed', 'red')}</td>
            <td style="font-size:.8rem">${l.execution_time || 0}ms</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    `}
  `;
}




delegate('click', {
  'guild.navigate': function(el) { navigate(el.dataset.route); },
  'guild.module.request': function(el) { window.requestModule(el.dataset.moduleKey, el.dataset.moduleLabel); },
  'guild.module.resolve': function(el) { window.resolveModuleRequest(el.dataset.moduleKey, el.dataset.approve === 'true'); },
  'guild.module.toggle': function(el) { window.toggleModule(el.dataset.moduleKey); },
  'guild.config.save': function() { window.saveConfig(); },
});


delegate('error', {
  'guild.avatar.fallback': function(el) {
    el.style.display = 'none';
    if (el.nextElementSibling) el.nextElementSibling.style.display = 'flex';
  },
});

export { renderGuildSelect, renderGuildOverview, renderGuildMembers, renderGuildModules, renderGuildAnalytics, renderGuildLogs };
