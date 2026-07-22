import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache } from '../core.js';
import { navigate, escHtml } from '../app.js';

async function renderGuildSelect() {
  setLoading();
  const guilds = await api('/api/my-guilds');
  if (!guilds) return;

  if (guilds.length === 0) {
    $('page-content').innerHTML = `<div class="card"><div class="empty-state"><div class="empty-icon">🏰</div><div class="empty-title">No Servers Found</div><div class="empty-sub">You are not an admin of any approved MoonStomper server.</div></div></div>`;
    return;
  }

  // If only one guild, auto-select it
  if (guilds.length === 1 && !State.currentGuildId) {
    State.currentGuildId = guilds[0].id;
  }

  $('page-content').innerHTML = `
    <div class="section-header mb-2">
      <div><div class="section-title">🏰 My Servers</div><div class="section-sub">Select a server to manage</div></div>
    </div>
    <div class="grid-auto" id="guild-list"></div>
  `;

  const list = document.getElementById('guild-list');
  for (const g of guilds) {
    const card = el('div', 'guild-card');
    const modules = g.modules || {};
    const modList = Object.entries(modules).filter(([,v]) => v).map(([k]) => badge(k, 'blue')).join(' ');
    card.innerHTML = `
      <div class="guild-card-header">
        ${g.icon ? `<img src="${g.icon}" class="guild-icon" alt="${g.name}" />` : `<div class="guild-icon">🏰</div>`}
        <div>
          <div class="guild-name">${g.name}</div>
          <div class="guild-meta">${fmt(g.memberCount)} members</div>
        </div>
        ${badge(g.status, g.status === 'approved' ? 'green' : g.status === 'pending' ? 'yellow' : 'red')}
      </div>
      <div class="flex flex-wrap gap-1">${modList || badge('No modules', 'gray')}</div>
    `;
    card.addEventListener('click', () => {
      State.currentGuildId = g.id;
      navigate('guild-overview');
    });
    list.appendChild(card);
  }
}

async function renderGuildOverview() {
  if (!State.currentGuildId) { navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/overview`);
  if (!data) return;

  const g = data.guild;
  const s = data.stats;
  const mods = data.approval.modules || {};

  $('page-content').innerHTML = `
    <div class="profile-header mb-2">
      ${g.icon ? `<img src="${g.icon}" class="profile-avatar" alt="${g.name}" style="border-radius:12px" />` : `<div class="profile-avatar" style="border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:2rem;background:var(--bg-overlay)">🏰</div>`}
      <div>
        <div class="profile-name">${g.name}</div>
        <div class="profile-username">${fmt(g.memberCount)} members</div>
        <div class="profile-badges">
          ${badge(data.approval.status, data.approval.status === 'approved' ? 'green' : 'yellow')}
          ${Object.entries(mods).filter(([,v])=>v).map(([k]) => badge(k, 'blue')).join('')}
        </div>
      </div>
    </div>

    <div class="grid-4 mb-2">
      <div class="stat-card">
        <div class="stat-label">Commands (7d)</div>
        <div class="stat-value">${fmt(s.commandsLast7d)}</div>
      </div>
      <div class="stat-card green">
        <div class="stat-label">Success Rate</div>
        <div class="stat-value text-green">${s.commandSuccessRate}%</div>
      </div>
      <div class="stat-card cyan">
        <div class="stat-label">On Vacation</div>
        <div class="stat-value">${s.vacationingMembers}</div>
      </div>
      <div class="stat-card purple">
        <div class="stat-label">Registered</div>
        <div class="stat-value">${s.registeredMembers}</div>
      </div>
    </div>

    <div class="access-banner info">
      <span>🛡️</span>
      <span>You are viewing <strong>${g.name}</strong>. You can manage modules, settings, and view member activity for this server only.</span>
    </div>

    <div class="flex gap-2 flex-wrap">
      <button class="btn btn-primary" onclick="navigate('guild-members')">👥 View Members</button>
      <button class="btn btn-secondary" onclick="navigate('guild-modules')">🔧 Manage Modules</button>
      <button class="btn btn-secondary" onclick="navigate('guild-analytics')">📉 Analytics</button>
      ${State.user.role !== 'owner' ? '' : `<button class="btn btn-secondary" onclick="navigate('guild-select')">← Back to Servers</button>`}
    </div>
  `;
}

async function renderGuildMembers() {
  if (!State.currentGuildId) { navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/members`);
  if (!data) return;

  const members = data.members || [];
  $('page-content').innerHTML = `
    <div class="section-header mb-2">
      <div>
        <div class="section-title">👥 Members on Vacation / Leave</div>
        <div class="section-sub">${members.length} member${members.length !== 1 ? 's' : ''} currently away</div>
      </div>
      <button class="btn btn-secondary btn-sm" onclick="navigate('guild-overview')">← Back</button>
    </div>

    ${members.length === 0 ? `
    <div class="card"><div class="empty-state"><i data-lucide="check-circle" class="empty-icon" style="width:48px;height:48px;color:var(--green);margin-bottom:1rem"></i><div class="empty-title">All Members Active</div><div class="empty-sub">No members are currently on vacation or leave.</div></div></div>
    ` : `
    <div id="members-grid" class="grid-auto">
      ${members.map(m => {
        const isVac = m.onVacation;
        const vac = m.vacation || {};
        const leave = m.leaveStatus || {};
        return `
        <div class="member-card" style="display:flex; flex-direction:column; gap:.75rem">
          <div style="display:flex; gap:.75rem; align-items:center; width:100%">
            ${m.avatar ? `<img src="${m.avatar}" class="member-avatar" alt="${m.username}" />` : `<div class="member-avatar">👤</div>`}
            <div style="flex:1;min-width:0">
              <div class="member-name truncate">${m.username}</div>
              <div class="member-sub">
                ${isVac ? badge('🏖️ Vacation', 'cyan') : badge('📋 Leave', 'purple')}
              </div>
              <div style="font-size:.75rem;color:var(--text-muted);margin-top:.25rem">
                ${isVac ? `Until: ${vac.end_date ? new Date(vac.end_date).toLocaleString(undefined, {year: 'numeric', month: 'short', day: 'numeric', hour:'2-digit', minute:'2-digit'}) : '—'}` : `Return: ${leave.return_date ? new Date(leave.return_date).toLocaleString(undefined, {year: 'numeric', month: 'short', day: 'numeric', hour:'2-digit', minute:'2-digit'}) : '—'}`}
              </div>
              ${isVac && !vac.is_private && vac.reason ? `<div style="font-size:.75rem;color:var(--text-secondary);margin-top:.15rem;font-style:italic">${escHtml(vac.reason)}</div>` : ''}
            </div>
          </div>
          <button class="btn btn-secondary btn-sm w-full" style="padding:.25rem; font-size:.75rem" onclick="adminClearVacation('${m.userId}')">
            ❌ Clear Away Status
          </button>
        </div>`;
      }).join('')}
    </div>
    `}
  `;
}

async function renderGuildModules() {
  if (!State.currentGuildId) { navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/settings`);
  if (!data) return;

  const mods = data.modules || {};
  const cfg = data.config || {};

  let saving = false;
  const currentModules = { ...mods };

  $('page-content').innerHTML = `
    <div class="section-header mb-2">
      <div><div class="section-title">🔧 Modules & Settings</div><div class="section-sub">Enable or disable features for this server</div></div>
      <button class="btn btn-secondary btn-sm" onclick="navigate('guild-overview')">← Back</button>
    </div>

    <div class="grid-2">
      <div class="card" style="grid-column: 1 / -1; margin-bottom: 1rem;">
        <div class="card-title mb-1">Feature Modules</div>
        ${[
          { key: 'game', label: '⚔️ RPG Game', desc: 'Enable the RPG game module for this server' },
          { key: 'nameplate', label: '🪪 Nameplates', desc: 'Allow members to register and display nameplates' },
          { key: 'ai', label: '🤖 AI Chat', desc: 'Enable AI conversation features in this server' },
        ].map(mod => {
          const isLocked = State.user.role !== 'owner' && mod.key !== 'nameplate';
          const isRequested = State.user.role === 'owner' && cfg.module_requests && cfg.module_requests.includes(mod.key);
          
          return `
            <div class="toggle-row">
              <div class="toggle-info">
                <div class="toggle-label">
                  ${mod.label} 
                  ${isLocked ? '<span style="font-size:0.75rem; color:var(--text-muted);">(Locked)</span>' : ''}
                  ${isRequested ? '<span style="font-size:0.65rem; padding:0.15rem 0.4rem; background:var(--yellow-bg); color:var(--yellow); border-radius:3px; margin-left:0.5rem; text-transform:uppercase; font-weight:bold;">Pending Request</span>' : ''}
                </div>
                <div class="toggle-desc">${mod.desc}</div>
              </div>
              ${isLocked ? (
                currentModules[mod.key] ? `
                  <div class="toggle on" style="opacity:0.6; cursor:not-allowed;" title="Approved. Contact Bot Owner to disable."></div>
                ` : `
                  <button class="btn btn-secondary btn-sm" onclick="requestModule('${mod.key}', '${mod.label}')">
                    Request Access
                  </button>
                `
              ) : isRequested ? `
                <div class="flex gap-2">
                  <button class="btn btn-success btn-sm" onclick="resolveModuleRequest('${mod.key}', true)">Approve</button>
                  <button class="btn btn-danger btn-sm" onclick="resolveModuleRequest('${mod.key}', false)">Reject</button>
                </div>
              ` : `
                <div class="toggle ${currentModules[mod.key] ? 'on' : ''}" id="toggle-${mod.key}" onclick="toggleModule('${mod.key}')"></div>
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
          <input class="form-control" type="password" id="cfg-groq-api-key" value="${escHtml(cfg.groq_api_key || '')}" placeholder="gsk_... (Optional server-wide key)" />
        </div>
        <button class="btn btn-primary w-full" onclick="saveConfig()">💾 Save Config</button>
      </div>
    </div>
  `;

  // Set up toggle state tracking
  window._moduleState = { ...currentModules };
}

window.requestModule = async function(key, label) {
  if (!(await showConfirmDialog(`Are you sure you want to request access to the ${label} module?`))) return;
  
  const result = await api(`/api/guild/${State.currentGuildId}/request-module`, {
    method: 'POST',
    body: JSON.stringify({ moduleKey: key, moduleLabel: label })
  });

  if (result && result.success) {
    toast(`Request for ${label} sent successfully!`, 'success');
  }
};

window.resolveModuleRequest = async function(key, approve) {
  const result = await api(`/api/guild/${State.currentGuildId}/resolve-module-request`, {
    method: 'POST',
    body: JSON.stringify({ moduleKey: key, approve })
  });

  if (result && result.success) {
    toast(`Module request ${approve ? 'approved' : 'rejected'} successfully!`, 'success');
    navigate('guild-modules'); // Refresh the page to show the normal toggle switch and updated status
  }
};

window.toggleModule = async function(key) {
  const t = document.getElementById(`toggle-${key}`);
  
  // Optimistically update UI
  window._moduleState[key] = !window._moduleState[key];
  t.classList.toggle('on', window._moduleState[key]);
  t.style.pointerEvents = 'none'; // Prevent double clicking
  
  const result = await api(`/api/guild/${State.currentGuildId}/settings`, {
    method: 'POST',
    body: JSON.stringify({ modules: window._moduleState })
  });
  
  t.style.pointerEvents = 'auto';
  
  if (result?.success) {
    toast(`${key} module ${window._moduleState[key] ? 'enabled' : 'disabled'}`, 'success');
  } else {
    // Revert on failure
    window._moduleState[key] = !window._moduleState[key];
    t.classList.toggle('on', window._moduleState[key]);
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
  if (!(await showConfirmDialog(`Send a request to the Bot Owner to enable the ${moduleLabel} module for this server?`))) return;
  const result = await api(`/api/guild/${State.currentGuildId}/request-module`, {
    method: 'POST',
    body: JSON.stringify({ moduleKey, moduleLabel })
  });
  if (result?.success) {
    toast(`Request for ${moduleLabel} sent to Bot Owner!`, 'success');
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
  if (result?.success) toast('Config saved!', 'success');
};

async function renderGuildAnalytics() {
  if (!State.currentGuildId) { navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/analytics`);
  if (!data) return;

  const maxTotal = Math.max(...(data.dailyActivity || []).map(d => d.total), 1);

  $('page-content').innerHTML = `
    <div class="section-header mb-2">
      <div><div class="section-title">📉 Server Analytics</div><div class="section-sub">Command usage statistics for this server</div></div>
      <button class="btn btn-secondary btn-sm" onclick="navigate('guild-overview')">← Back</button>
    </div>

    <div class="grid-4 mb-2">
      <div class="stat-card"><div class="stat-label">Total Commands</div><div class="stat-value">${fmt(data.total)}</div></div>
      <div class="stat-card green"><div class="stat-label">Success Rate</div><div class="stat-value text-green">${data.successRate}%</div></div>
      <div class="stat-card red"><div class="stat-label">Total Failures</div><div class="stat-value text-red">${fmt(data.failures)}</div></div>
      <div class="stat-card cyan"><div class="stat-label">Commands Today</div><div class="stat-value">${fmt(data.today)}</div></div>
    </div>

    <div class="grid-2 mb-2">
      <div class="card">
        <div class="card-title mb-2">📅 7-Day Activity</div>
        <div class="bar-chart">
          ${(data.dailyActivity || []).map(d => `
            <div class="bar" style="height:${Math.max(4, (d.total/maxTotal)*76)}px">
              <div class="bar-tip">${d.label}: ${d.total} cmds</div>
            </div>
          `).join('')}
        </div>
        <div class="flex justify-between mt-1" style="font-size:.7rem;color:var(--text-muted)">
          ${(data.dailyActivity || []).map(d => `<span>${d.label.split(' ')[1]}</span>`).join('')}
        </div>
      </div>
      <div class="card">
        <div class="card-title mb-2">🏆 Top Users</div>
        ${(data.topUsers || []).slice(0, 5).map((u, i) => `
          <div class="flex justify-between items-center mb-1">
            <div class="flex items-center gap-1">
              <span style="color:var(--text-muted);font-size:.8rem;width:16px">#${i+1}</span>
              <span class="truncate" style="max-width:140px">${u.username}</span>
            </div>
            <strong>${fmt(u.count)}</strong>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-title mb-2">⚡ Most Used Commands</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Command</th><th>Uses</th><th>Avg Time</th><th>Success Rate</th></tr></thead>
          <tbody>
            ${(data.mostUsed || []).map(c => `
              <tr>
                <td class="mono">/${c.command_name}</td>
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

// ── ── ── ── BOT OWNER TIER ── ── ── ── ── ── ── ── ── ── ── ── ── ── ── ──

async function renderGuildLogs() {
  if (!State.currentGuildId) { navigate('guild-select'); return; }
  setLoading();
  const data = await api(`/api/guild/${State.currentGuildId}/commands`);
  if (!data) return;

  const logs = data.logs || [];
  await resolveUserNames(logs.map(l => l.user_id).filter(Boolean));

  $('page-content').innerHTML = `
    <div class="section-header mb-2">
      <div>
        <div class="section-title">📋 Command Logs</div>
        <div class="section-sub">${logs.length} recent command${logs.length !== 1 ? 's' : ''}</div>
      </div>
      <button class="btn btn-secondary btn-sm" onclick="navigate('guild-overview')">← Back</button>
    </div>
    ${logs.length === 0 ? `
      <div class="card"><div class="empty-state"><i data-lucide="clipboard-x" class="empty-icon" style="width:48px;height:48px;color:var(--text-muted);margin-bottom:1rem"></i><div class="empty-title">No Commands Logged</div></div></div>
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
            <td>${l.success ? badge('✅ OK', 'green') : badge('❌ Failed', 'red')}</td>
            <td style="font-size:.8rem">${l.execution_time || 0}ms</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    `}
  `;
}

// ── Owner: Contributed API Keys Manager ───────────────────────────────────────
export { renderGuildSelect, renderGuildOverview, renderGuildMembers, renderGuildModules, renderGuildAnalytics, renderGuildLogs };
