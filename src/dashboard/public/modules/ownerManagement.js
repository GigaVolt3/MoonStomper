import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showOverlayConfirm, showDestructiveConfirm, showTypedConfirm, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, initIcons } from '../core.js';
import { navigate, escHtml, appendLogLine, updateTelemetryDisplay, renderSparkline } from '../app.js';
import '../wiki/helpers.js';
import { delegate } from '../js/delegated.js';
import { syncRouteAdsState } from '../js/ads-guard.js';
import { confirmAction } from '../js/ui-kit.js';
import { errorStateHtml } from '../js/list-state.js';
import { sortNewestFirst, firstDateMs } from './dateSort.js';



const OWNER_PAGE_ALIASES = {
  'owner-overview': 'admin',
  'owner-analytics': 'admin-analytics',
  'owner-system': 'admin-system',
  'owner-controls': 'admin-controls',
  'owner-servers': 'admin-servers',
  'owner-console': 'admin-console',
  'owner-database': 'admin-data',
  'owner-storage': 'admin-storage',
  'owner-keys': 'admin-keys',
  'admin-status': 'admin',
  'admin-database': 'admin-data',
};

function isOnOwnerRoute(...routes) {
  const raw = String(State.currentPage || '').split('?')[0].toLowerCase();
  if (!raw) return true;
  const current = OWNER_PAGE_ALIASES[raw] || raw;
  return routes.includes(current);
}

function showOwnerLoadError(title, retry) {
  const root = $('page-content');
  if (!root) return;
  root.innerHTML = `<div class="card">${errorStateHtml({ title, detail: 'The server did not answer. Nothing was changed.', retryAction: 'owner.retry-load' })}</div>`;
  root.querySelector('[data-click="owner.retry-load"]')?.addEventListener('click', () => retry());
}

const AVATAR_FALLBACK_SVG = "data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22%236366F1%22><circle cx=%2212%22 cy=%2212%22 r=%2210%22 fill=%22%23312E81%22/><text x=%2212%22 y=%2216%22 font-size=%2212%22 font-weight=%22bold%22 text-anchor=%22middle%22 fill=%22%23FFFFFF%22>MS</text></svg>";



delegate('click', {
  'owner.navigate': (btn) => navigate(btn.dataset.page),
  'owner.clear-console': () => window.clearConsole(),
  'owner.toggle-autoscroll': () => window.toggleAutoscroll(),
  'owner.clear-interactive-terminal': () => window.clearInteractiveTerminal(),
  'owner.run-console': () => window.executeConsoleCommand(),
  'owner.switch-db': (btn) => window.switchDb(btn.dataset.db),
  'owner.refresh-controls': () => renderOwnerControls(),
  'owner.refresh-cluster': () => renderOwnerCluster(),
  'owner.refresh-system': () => renderOwnerSystem(),
  'owner.wake-node': (btn) => window.wakeRenderNode(btn.dataset.nodeId),
  'owner.manage-node': (btn) => window.manageRenderNode(btn.dataset.nodeId),
  'owner.update-presence': () => window.updateBotPresence(),
  'owner.toggle-silence': () => window.toggleBotSilence(),
  'owner.send-announcement': () => window.sendGlobalAnnouncement(),
  'owner.bump-cache': () => window.bumpWebCacheVersion(),
  'owner.confirm-update': () => window.confirmUpdate(),
  'owner.audit-deps': () => window.botControl('npm-audit-fix'),
  'owner.reload-commands': () => window.reloadBotFeature('reload-commands'),
  'owner.reload-config': () => window.reloadBotFeature('reload-config'),
  'owner.github-sync': () => window.triggerGithubSync(),
  'owner.github-restore': () => window.triggerGithubRestore(),
  'owner.rollover-reset': () => window.rolloverReset(),


  'owner.download-backup': () => window.downloadDatabaseBackup(),
  'owner.toggle-maintenance': (btn) => window.toggleMaintenance(btn.dataset.enabled === 'true'),
  'owner.toggle-ads': (btn) => window.toggleWebsiteAds(btn.dataset.enabled === 'true'),
  'owner.confirm-restart': () => window.confirmRestart(),
  'owner.close-node-manager': () => window.closeNodeManager(),
  'owner.node-power': (btn) => window.nodePowerAction(btn.dataset.nodeId, btn.dataset.action),
  'owner.refresh-node': () => window.refreshNodeManager(),
  'owner.server-status': (btn, event) => {
    event.stopPropagation();
    window.setServerStatus(btn.dataset.guildId, btn.dataset.status, btn.dataset.guildName, btn.dataset.mode);
  },
  'owner.server-manage': (btn) => {
    State.currentGuildId = btn.dataset.guildId;
    navigate('guild-overview');
  }
});

delegate('keydown', {
  'owner.console-enter': (_input, event) => {
    if (event.key === 'Enter') window.executeConsoleCommand();
  }
});

delegate('input', {
  'owner.announce-count': (input) => {
    const count = document.getElementById('ctrl-announce-count');
    if (count) count.textContent = input.value.length + ' / 2000';
  }
});

delegate('change', {
  'owner.log-range': (select) => window.refreshNodeManager(null, select.value)
});

delegate('error', {
  'owner.avatar-fallback': (img) => {
    img.onerror = null;
    img.src = AVATAR_FALLBACK_SVG;
  }
});

async function renderOwnerOverview() {
  setLoading();
  const [status, analytics] = await Promise.all([api('/api/bot/status'), api('/api/bot/analytics')]);
  if (!status) {
    $('page-content').innerHTML = `<div class="card"><p class="text-secondary">Failed to load bot status. Check server logs.</p><div class="mt-2"><button class="btn btn-secondary" data-click="owner.navigate" data-page="admin-status">Retry</button></div></div>`;
    initIcons();
    return;
  }
  if (!analytics) {
    $('page-content').innerHTML = `<div class="card"><p class="text-secondary">Failed to load analytics data. Check server logs.</p><div class="mt-2"><button class="btn btn-secondary" data-click="owner.navigate" data-page="admin-status">Retry</button></div></div>`;
    initIcons();
    return;
  }

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <p class="page-header-sub">Live health and activity across the entire MoonStomper fleet. You have full system access — all actions take effect immediately.</p>
      </div>
    </div>

    <div class="card hero-card mb-2">
      <img src="${escHtml(status.botUser.avatar || '')}" class="hero-avatar" alt="Bot" data-error="owner.avatar-fallback" />
      <div class="hero-info">
        <div class="hero-title">${escHtml(status.botUser.username)}</div>
        <div class="hero-subtitle">${escHtml(status.environment)} &middot; ${escHtml(status.hosting)} &middot; v${escHtml(status.version)}</div>
        <div class="hero-badges">
          ${badge('<i data-lucide="check-circle" class="badge-icon"></i> Online', 'green')}
          ${badge(`<i data-lucide="database" class="badge-icon"></i> DB: ${status.dbMode === 'sqlite' ? (status.githubDb?.configured ? 'SQLite + GitHub' : 'SQLite') : (status.dbMode || 'SQLite')}`, 'blue')}
          ${badge(`<i data-lucide="zap" class="badge-icon"></i> ${escHtml(status.state || 'ACTIVE')}`, 'purple')}
        </div>
      </div>
    </div>

    <div class="section-header mt-4">
      <div class="section-title">System Health</div>
    </div>
    <div class="grid-4 mb-4">
      <div class="stat-card">
        <div class="stat-label">Uptime</div>
        <div class="stat-value" id="tele-uptime">${fmtUptime(status.uptime)}</div>
        <i data-lucide="clock" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card">
        <div class="stat-label">WS Ping</div>
        <div class="stat-value text-green" id="tele-ping">${status.ping}ms</div>
        <i data-lucide="activity" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card">
        <div class="stat-label">Servers</div>
        <div class="stat-value">${fmt(status.counts.guilds)}</div>
        <i data-lucide="server" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card">
        <div class="stat-label">Total Members</div>
        <div class="stat-value">${fmt(status.counts.members)}</div>
        <i class="stat-bg-icon" data-lucide="users"></i>
      </div>
    </div>

    <div class="section-header">
      <div class="section-title">Command Telemetry</div>
    </div>
    <div class="grid-4 mb-4">
      <div class="stat-card">
        <div class="stat-label">Total Commands</div>
        <div class="stat-value">${fmt(analytics.total)}</div>
        <i data-lucide="hash" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card">
        <div class="stat-label">Success Rate</div>
        <div class="stat-value text-green">${analytics.successRate}%</div>
        <i data-lucide="check-circle-2" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card">
        <div class="stat-label">Failures</div>
        <div class="stat-value text-red">${fmt(analytics.failures)}</div>
        <i data-lucide="alert-triangle" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card">
        <div class="stat-label">Today</div>
        <div class="stat-value">${fmt(analytics.today)}</div>
        <i data-lucide="calendar" class="stat-bg-icon"></i>
      </div>
    </div>

    <div class="section-header mt-4">
      <div class="section-title">Admin shortcuts</div>
    </div>
    <div class="grid-auto mb-3">
      ${[
        { label: 'Overview', desc: 'Live health and telemetry', icon: 'shield', route: 'admin-status' },
        { label: 'Analytics', desc: 'Global command usage', icon: 'bar-chart-2', route: 'admin-analytics' },
        { label: 'System', desc: 'Version, runtime and stats', icon: 'cpu', route: 'admin-system' },
        { label: 'Controls', desc: 'Presence, sync and danger zone', icon: 'sliders', route: 'admin-controls' },
        { label: 'Servers', desc: 'Approve, deny and block servers', icon: 'users', route: 'admin-servers' },
        { label: 'Console', desc: 'Live log and terminal', icon: 'terminal', route: 'admin-console' },
        { label: 'Database', desc: 'Browse and export tables', icon: 'database', route: 'admin-database' },
        { label: 'Storage', desc: 'Media files and quota', icon: 'hard-drive', route: 'admin-storage' },
        { label: 'Contributed keys', desc: 'Review, revoke or restore keys', icon: 'key-round', route: 'admin-keys' },
        { label: 'Cluster', desc: 'Render nodes and rollover', icon: 'server', route: 'admin-cluster' },
      ].map((tile) => `
        <button type="button" class="card admin-shortcut-tile" style="text-align:left;cursor:pointer" data-click="owner.navigate" data-page="${tile.route}">
          <div class="flex items-center gap-2"><i data-lucide="${tile.icon}"></i><strong>${escHtml(tile.label)}</strong></div>
          <div class="text-secondary text-xs mt-1">${escHtml(tile.desc)}</div>
        </button>
      `).join('')}
    </div>
  `;
  initIcons();
}

async function renderOwnerAnalytics() {
  setLoading();
  const data = await api('/api/bot/analytics');
  if (!data) {
    $('page-content').innerHTML = `<div class="card"><p class="text-secondary">Failed to load analytics. Check server logs for errors in <code>/api/bot/analytics</code>.</p><div class="mt-2"><button class="btn btn-secondary" data-click="owner.navigate" data-page="admin-analytics">Retry</button></div></div>`;
    initIcons();
    return;
  }

  const maxTotal = Math.max(...(data.failuresHistory || []).map(d => d.total), 1);

  $('page-content').innerHTML = `
    <div class="grid-4 mb-4">
      <div class="stat-card">
        <div class="stat-label">All-Time Commands</div>
        <div class="stat-value">${fmt(data.total)}</div>
        <div class="stat-sub">today: ${fmt(data.today)}</div>
        <i data-lucide="bar-chart" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card">
        <div class="stat-label">Success Rate</div>
        <div class="stat-value text-green">${data.successRate}%</div>
        <i data-lucide="check-circle" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card">
        <div class="stat-label">All-Time Failures</div>
        <div class="stat-value text-red">${fmt(data.failures)}</div>
        <i data-lucide="alert-triangle" class="stat-bg-icon"></i>
      </div>
    </div>

    <div class="grid-2 mb-2">
      <div class="card">
        <div class="card-title mb-2"><i data-lucide="calendar-days"></i> 7-Day Volume</div>
        <div class="bar-chart">
          ${(data.failuresHistory || []).map(d => `
            <div class="bar" tabindex="0" role="img" aria-label="${escHtml(d.label)}: ${d.total} total, ${d.fails} failed" title="${escHtml(d.label)}: ${d.total} total, ${d.fails} failed" style="height:${Math.max(4, (d.total/maxTotal)*76)}px">
              <div class="bar-tip">${escHtml(d.label)}: ${d.total} total, ${d.fails} failed</div>
            </div>
          `).join('')}
        </div>
        <div class="flex justify-between mt-1 text-xs text-muted">
          ${(data.failuresHistory || []).map(d => `<span>${escHtml(d.label.split(' ')[1])}</span>`).join('')}
        </div>
        <table class="table mt-2" aria-label="7-day command volume figures">
          <thead><tr><th>Day</th><th>Total</th><th>Failed</th></tr></thead>
          <tbody>
            ${(data.failuresHistory || []).slice().reverse().map(d => `<tr><td>${escHtml(d.label)}</td><td>${d.total}</td><td>${d.fails}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="card">
        <div class="card-title mb-2"><i data-lucide="award"></i> Top Users (Global)</div>
        ${(data.topUsers || []).length === 0 ? `
          <div class="empty-state" style="padding:1rem 0;">
            <div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></div>
            <div class="empty-title">No user activity yet</div>
            <div class="empty-sub">Command usage will appear here once members start using the bot.</div>
          </div>
        ` : (data.topUsers || []).slice(0, 8).map((u, i) => `
          <div class="flex justify-between items-center mb-1">
            <div class="flex items-center gap-1">
              <span class="text-muted" style="font-size:var(--fs-80);width:16px">#${i+1}</span>
              <span class="truncate" style="max-width:150px">${escHtml(u.username)}</span>
            </div>
            <div class="flex items-center gap-2"><span class="text-muted font-mono" style="font-size:var(--fs-75)">${ago(u.lastUsed)}</span><strong>${fmt(u.count)}</strong></div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-title mb-2"><i data-lucide="zap"></i> Top Commands (Global)</div>
      <div class="table-wrap table-responsive-cards">
        <table>
          <thead><tr><th>Command</th><th>Uses</th><th>Avg Time</th><th>Success</th></tr></thead>
          <tbody>
            ${(data.mostUsed || []).length === 0 ? `
              <tr><td colspan="4" class="text-center text-muted" style="padding:1.25rem;">No command activity yet</td></tr>
            ` : (data.mostUsed || []).map(c => `
              <tr>
                <td data-label="Command" class="mono">/${escHtml(c.command_name)}</td>
                <td data-label="Uses">${fmt(c.count)}</td>
                <td data-label="Avg Time" class="mono">${(c.avgTime || 0).toFixed(0)}ms</td>
                <td data-label="Success">${(c.successRate||100).toFixed(1)}%</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      </div>
    </div>
  `;
  initIcons();
}

async function renderOwnerServers() {
  setLoading();
  const servers = await api('/api/servers');
  if (!servers) {
    $('page-content').innerHTML = `<div class="card"><p class="text-secondary">Failed to load servers. Check server logs.</p><div class="mt-2"><button class="btn btn-secondary" data-click="owner.navigate" data-page="admin-servers">Retry</button></div></div>`;
    initIcons();
    return;
  }

  if (servers.length === 0) {
    $('page-content').innerHTML = `
      <div class="page-header mb-4">
        <div><p class="page-header-sub">0 servers registered</p></div>
      </div>
      <div class="card">
        <div class="empty-state">
          <div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg></div>
          <div class="empty-title">No Servers Yet</div>
          <div class="empty-sub">The bot is not registered in any approved servers. Invite it to a server to get started.</div>
        </div>
      </div>
    `;
    initIcons();
    return;
  }

  $('page-content').innerHTML = `
    <div class="page-header mb-4">
      <div><p class="page-header-sub">${servers.length} server${servers.length !== 1 ? 's' : ''} registered</p></div>
    </div>
    <div class="grid-auto" id="servers-grid"></div>
  `;

  const grid = document.getElementById('servers-grid');
  for (const g of servers) {
    const card = el('div', 'guild-card admin-server-card');


    const mods = g.modules || {};
    card.innerHTML = `
      <div class="guild-card-header">
        ${g.icon ? `<img src="${escHtml(g.icon)}" class="guild-icon" alt="${escHtml(g.name)}" />` : `<div class="guild-icon"><i data-lucide="server"></i></div>`}
        <div class="flex-1">
          <div class="guild-name">${escHtml(g.name)}</div>
          <div class="guild-meta">${fmt(g.memberCount)} members</div>
        </div>
        ${badge(escHtml(g.status), g.status === 'approved' ? 'green' : g.status === 'pending' ? 'yellow' : 'red')}
      </div>
      <div class="flex flex-wrap gap-1">
        ${Object.entries(mods).filter(([k,v])=>v && ['nameplate','ai'].includes(k)).map(([k]) => badge(k === 'ai' ? 'AI chat' : 'Profiles', 'blue')).join('') || badge('No modules', 'gray')}
      </div>
      <div class="flex flex-wrap gap-1 mt-2">
        ${g.status === 'pending' ? `
          <button class="btn btn-secondary btn-sm" type="button" data-click="owner.server-status" data-guild-id="${escHtml(g.id)}" data-guild-name="${escHtml(g.name)}" data-status="approved">Approve server</button>
          <button class="btn btn-outline-danger btn-sm" type="button" data-click="owner.server-status" data-guild-id="${escHtml(g.id)}" data-guild-name="${escHtml(g.name)}" data-status="blocked" data-mode="deny">Deny request</button>
        ` : g.status === 'blocked' ? `
          <button class="btn btn-secondary btn-sm" type="button" data-click="owner.server-status" data-guild-id="${escHtml(g.id)}" data-guild-name="${escHtml(g.name)}" data-status="approved">Unblock server</button>
        ` : `
          <button class="btn btn-outline-danger btn-sm" type="button" data-click="owner.server-status" data-guild-id="${escHtml(g.id)}" data-guild-name="${escHtml(g.name)}" data-status="blocked">Block server</button>
        `}
        <button class="btn btn-secondary btn-sm" type="button" data-click="owner.server-manage" data-guild-id="${escHtml(g.id)}">Manage</button>
      </div>
    `;
    grid.appendChild(card);
  }
  initIcons();
}

// M9: approving, blocking or denying a server changes access for a whole
// guild, so it always confirms and names the consequence first.
window.setServerStatus = async function(guildId, status, guildName, mode) {
  if (!guildId || !status) return;
  const name = guildName || guildId;
  const isDeny = status === 'blocked' && mode === 'deny';
  if (isDeny) {
    const denied = await showDestructiveConfirm({
      title: `Deny ${name}?`,
      bodyText: 'This pending server request is declined and the server stays off the whitelist. Its members see a short blocked notice when they try to use the bot.',
      losses: ['Bot replies, event sign-ups and reward uploads for this server'],
      confirmLabel: 'Deny request',
    });
    if (!denied) return;
  } else if (status === 'blocked') {
    const blocked = await showDestructiveConfirm({
      title: `Block ${name}?`,
      bodyText: 'The server is removed from the whitelist at once. Its members lose access and see a short blocked notice.',
      losses: ['Bot replies, event sign-ups and reward uploads for every member of this server'],
      confirmLabel: 'Block server',
    });
    if (!blocked) return;
  } else if (status === 'approved') {
    const approved = await showOverlayConfirm({
      title: `Approve ${name}?`,
      bodyText: 'The server joins the whitelist and can use MoonStomper right away. Its members can sign up for events and upload screenshots.',
      confirmLabel: 'Approve server',
    });
    if (!approved) return;
  } else {
    return;
  }
  const result = await api(`/api/guild/${guildId}/settings`, {
    method: 'POST',
    body: JSON.stringify({ status })
  });
  if (result?.success) {
    toast(isDeny ? `${name} request denied.` : status === 'blocked' ? `${name} blocked.` : `${name} approved and whitelisted.`, 'success');
    renderOwnerServers();
  } else {
    toast(result?.error || 'Server status not changed.', 'error');
  }
};

function renderOwnerConsole() {
  $('page-content').innerHTML = `
    <div class="card mb-2">
      <div class="console-readings">
        <span class="console-reading"><span class="text-secondary">CPU Usage:</span>
        <strong class="mono" id="tele-cpu">—</strong>
        <span class="gauge-sparkline" id="spark-cpu" style="width:56px;height:36px;vertical-align:middle;margin-left:.25rem"></span></span>
        <span class="console-reading"><span class="text-secondary">Heap Memory:</span>
        <strong class="mono" id="tele-mem-used">—</strong>
        <span class="gauge-sparkline" id="spark-ram" style="width:56px;height:36px;vertical-align:middle;margin-left:.25rem"></span></span>
        <span class="console-reading"><span class="text-secondary">WS Ping:</span>
        <strong class="mono" id="tele-ping">—</strong></span>
        <span class="console-reading"><span class="text-secondary">Event Loop Latency:</span>
        <strong class="mono" id="tele-event-loop">—</strong></span>
        <span class="console-reading"><span class="text-secondary">Memory DB Latency:</span>
        <strong class="mono" id="tele-db-mem">—</strong></span>
        <span class="console-reading"><span class="text-secondary">Uptime:</span>
        <strong class="mono" id="tele-uptime">—</strong></span>
      </div>
    </div>

    <div class="console-grid">
      <div class="card log-panel">
        <div class="card-header">
          <div class="card-title"><i data-lucide="terminal"></i> Live Console</div>
          <div class="flex gap-1">
            <button class="btn btn-secondary btn-sm" data-click="owner.clear-console"><i data-lucide="trash-2" class="icon-sm"></i> Clear live log</button>
            <button class="btn btn-secondary btn-sm" id="autoscroll-btn" data-click="owner.toggle-autoscroll"><i data-lucide="arrow-down-to-line" class="icon-sm"></i> Autoscroll: ON</button>
          </div>
        </div>
        <div class="log-block tall" id="live-log-box"></div>
      </div>

      <div class="card log-panel">
        <div class="card-header">
          <div class="card-title"><i data-lucide="terminal-square"></i> Interactive Terminal</div>
          <div class="flex gap-1">
            <button class="btn btn-secondary btn-sm" data-click="owner.clear-interactive-terminal"><i data-lucide="trash-2" class="icon-sm"></i> Clear terminal</button>
          </div>
        </div>
        <div class="log-block" id="interactive-log-box"></div>
        <div class="console-input-bar">
          <input type="text" id="console-cmd-input" class="input console-input" placeholder="Enter terminal command..." data-keydown="owner.console-enter" aria-label="Terminal command">
          <button class="btn btn-primary" data-click="owner.run-console">Run</button>
        </div>
        <div class="text-secondary text-xs mt-1">Press Enter in the command box or click Run. The command is shown back for confirmation before it runs.</div>
      </div>
    </div>
  `;


  const box = document.getElementById('live-log-box');
  const history = State.logHistory || [];
  for (const entry of history.slice(-200)) appendLogLine(entry);


  if (State.lastTelemetry) updateTelemetryDisplay(State.lastTelemetry);
  if (State.perfHistory.cpu.length) {
    renderSparkline('spark-cpu', State.perfHistory.cpu, 'accent');
    renderSparkline('spark-ram', State.perfHistory.ram, 'green');
  }
  initIcons();
}

window._autoscroll = true;
window.clearConsole = function() {
  const box = document.getElementById('live-log-box');
  if (box) box.innerHTML = '';
};
window.toggleAutoscroll = function() {
  window._autoscroll = !window._autoscroll;
  const btn = document.getElementById('autoscroll-btn');
  if (btn) {
    btn.innerHTML = window._autoscroll
      ? '<i data-lucide="arrow-down-to-line" class="icon-sm"></i> Autoscroll: ON'
      : '<i data-lucide="pause" class="icon-sm"></i> Autoscroll: OFF';
    initIcons();
  }
};

window.clearInteractiveTerminal = function() {
  const box = document.getElementById('interactive-log-box');
  if (box) box.innerHTML = '';
};

window.executeConsoleCommand = async function() {
  const input = document.getElementById('console-cmd-input');
  if (!input || !input.value.trim()) return;
  const command = input.value.trim();
  // M9: console exec names the command back and states its powers before
  // anything runs. The batch is sent to the bot, so a wrong command is a
  // real state change, not a view refresh.
  if (!(await showOverlayConfirm({
    title: 'Run this command?',
    body: `<p>The command runs as the bot, with full permissions:</p><pre class="admin-command-readback mono">${escHtml(command)}</pre><ul class="ds-overlay-losses"><li>It can change settings, post messages or delete data depending on the command.</li><li>The run is added to command history with this time.</li></ul><p class="text-secondary">If you are not sure what it does, cancel and check the command first.</p>`,
    confirmLabel: 'Run command',
    danger: true,
  }))) return;
  input.value = '';

  const box = document.getElementById('interactive-log-box');

  const appendLog = (text, className) => {
    if (!box) return;
    const div = document.createElement('div');
    div.className = className;
    div.textContent = text;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  };

  appendLog(`> ${command}`, 'log-cmd');

  try {
    const res = await api('/api/owner/console/exec', {
      method: 'POST',
      body: JSON.stringify({ command })
    });



    if (!res) {
      appendLog('Command failed — see the notification above (e.g. exec disabled in production or insufficient permissions).', 'log-err');
      return;
    }

    if (res.error) {
      appendLog(res.error, 'log-err');
    } else {
      if (res.stdout) appendLog(res.stdout, 'log-out');
      if (res.stderr) appendLog(res.stderr, 'log-err pre');
    }
  } catch (err) {
    appendLog(err.message, 'log-err');
  }
};

async function renderOwnerDatabase() {
  setLoading();
  const stats = await api('/api/database/stats');
  if (!isOnOwnerRoute('admin-data')) return;
  if (!stats) return showOwnerLoadError('Could not load the database', renderOwnerDatabase);

  const { memory } = stats;
  const dbType = State.dbBrowser.dbType;
  const tables = memory.tables;

  $('page-content').innerHTML = `
    <div class="grid-2 mb-2">
      <div class="stat-card">
        <div class="stat-label">Memory DB Size</div>
        <div class="stat-value">${escHtml(memory.sizeLabel) || fmtBytes(memory.size)}</div>
        <div class="stat-sub">${memory.tables.length} tables</div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title"><i data-lucide="database"></i> Database Explorer</div>
        <div class="flex gap-1">
          <span class="badge badge-gray text-xs">Memory DB (only backend)</span>
        </div>
      </div>
      <div class="db-browser-layout">
        <div class="db-browser-sidebar">
          <div class="db-table-list" id="table-list">
            ${tables.map(t => `<button type="button" class="db-table-item ${t === State.dbBrowser.table ? 'active' : ''}" data-table="${escHtml(t)}"><i data-lucide="table"></i>${escHtml(t)}</button>`).join('')}
          </div>
        </div>
        <div class="db-browser-view" id="table-view">
          <div class="empty-state"><i data-lucide="database" class="empty-icon"></i><div class="empty-title">Select a table</div></div>
        </div>
      </div>
    </div>
  `;
  initIcons();




  const tableList = document.getElementById('table-list');
  if (tableList) {
    tableList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-table]');
      if (btn) loadTable(btn.dataset.table);
    });
  }

  if (State.dbBrowser.table && tables.includes(State.dbBrowser.table)) {
    loadTable(State.dbBrowser.table);
  }
}

window.switchDb = function(dbType) {
  State.dbBrowser.dbType = dbType;
  State.dbBrowser.table = null;
  State.dbBrowser.page = 1;
  renderOwnerDatabase();
};

window.loadTable = async function(tableName, page = 1) {
  State.dbBrowser.table = tableName;
  State.dbBrowser.page = page;
  document.querySelectorAll('.db-table-item').forEach(el => el.classList.toggle('active', el.textContent === tableName));

  const view = document.getElementById('table-view');
  if (!view) return;


  const search = document.getElementById('db-search')?.value || '';
  view.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div></div>';

  const tablePath = encodeURIComponent(tableName);
  const data = await api(`/api/database/tables/${State.dbBrowser.dbType}/${tablePath}?page=${page}&limit=15${search ? '&search=' + encodeURIComponent(search) : ''}`);
  if (!data) {
    if (!view.isConnected) return;
    view.innerHTML = errorStateHtml({ title: 'Could not load this table', detail: 'The server did not answer.', retryAction: 'owner.retry-load' });
    view.querySelector('[data-click="owner.retry-load"]')?.addEventListener('click', () => window.loadTable(tableName, page));
    return;
  }

  view.innerHTML = `
    <div class="db-table-toolbar flex gap-1 mb-2">
      <div class="search-field">
        <i data-lucide="search"></i>
        <input class="form-control" id="db-search" aria-label="Search rows" placeholder="Search rows..." value="${escHtml(search)}" />
      </div>
      <button class="btn btn-secondary btn-sm" id="db-search-btn">Search</button>
      <div class="flex-1"></div>
      <button type="button" class="btn btn-secondary btn-sm" data-db-export="json"><i data-lucide="download" class="icon-sm"></i> JSON</button>
      <button type="button" class="btn btn-secondary btn-sm" data-db-export="csv"><i data-lucide="download" class="icon-sm"></i> CSV</button>
    </div>
    <div class="table-wrap table-responsive-cards">
      <table>
        <thead><tr>${data.columns.map(c => `<th>${escHtml(c)}</th>`).join('')}</tr></thead>
        <tbody>
          ${data.rows.map(row => `<tr>${data.columns.map(col => {
            const v = row[col];
            if (v === null || v === undefined) return '<td class="text-muted" data-label="">—</td>';
            const str = String(v);
            return `<td class="mono-cell" data-label="${escHtml(col)}" style="white-space:normal;word-break:break-word;max-width:360px">${escHtml(str)}</td>`;
          }).join('')}</tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="flex justify-between items-center mt-1 text-secondary" style="font-size:var(--fs-80)">
      <span>${fmt(data.totalRows)} rows · Page ${data.page}/${data.totalPages || 1}</span>
      <div class="pagination">
        <button class="page-btn" id="db-page-prev" aria-label="Previous page" ${page <= 1 ? 'disabled' : ''}><i data-lucide="chevron-left" class="icon-sm"></i></button>
        <span class="page-btn active" aria-current="page">${page}</span>
        <button class="page-btn" id="db-page-next" aria-label="Next page" ${page >= data.totalPages ? 'disabled' : ''}><i data-lucide="chevron-right" class="icon-sm"></i></button>
      </div>
    </div>
  `;
  initIcons();


  document.getElementById('db-search-btn')?.addEventListener('click', () => loadTable(tableName, 1));
  document.getElementById('db-search')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadTable(tableName, 1);
  });
  document.getElementById('db-page-prev')?.addEventListener('click', () => loadTable(tableName, page - 1));
  document.getElementById('db-page-next')?.addEventListener('click', () => loadTable(tableName, page + 1));
  view.querySelectorAll('[data-db-export]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const format = btn.dataset.dbExport;
      const totalRows = data.totalRows ?? data.rows.length;
      const ok = await confirmAction({
        title: `Export the whole ${tableName} table?`,
        body: `Downloads every row of ${tableName} (${fmt(totalRows)} rows) as ${String(format).toUpperCase()}. This is the whole table, not only the current page or search.`,
        confirmLabel: `Download ${String(format).toUpperCase()}`,
      });
      if (!ok) return;
      window.location.href = `/api/database/export/${State.dbBrowser.dbType}/${tablePath}?format=${encodeURIComponent(format)}`;
    });
  });
};

async function renderOwnerSystem() {
  setLoading();
  const data = await api('/api/system/stats');
  if (!data) {
    $('page-content').innerHTML = `<div class="card"><p class="text-secondary">Failed to load system stats. Check server logs.</p><div class="mt-2"><button class="btn btn-secondary" data-click="owner.refresh-system">Retry</button></div></div>`;
    initIcons();
    return;
  }

  const stats = data.systemStats || {};
  const models = data.modelPerf || [];
  const keys = data.keys || {};
  const ver = data.version || {};
  const rt = data.runtime || {};
  const verDate = ver.timestamp ? new Date(ver.timestamp).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null;

  $('page-content').innerHTML = `
    <div class="page-header mb-3">
      <div class="page-header-main"><h2 class="page-header-title sr-only">System</h2></div>
      <div class="page-header-actions">
        <button class="btn btn-secondary" data-click="owner.refresh-system"><i data-lucide="refresh-cw" class="icon-sm"></i> Refresh</button>
      </div>
    </div>
    <div class="card mb-2">
      <div class="card-title mb-2">Running Version</div>
      ${ver.source === 'git' ? `
        <div class="row-divider" style="font-size:var(--fs-85)">
          <span class="text-secondary font-mono">commit</span>
          <strong class="font-mono" style="word-break:break-all">${escHtml(ver.hash || ver.short || '')}</strong>
        </div>
        <div class="row-divider" style="font-size:var(--fs-85)">
          <span class="text-secondary font-mono">committed</span>
          <strong>${escHtml(verDate || ver.date || '')}</strong>
        </div>
        ${ver.branch ? `
        <div class="row-divider" style="font-size:var(--fs-85)">
          <span class="text-secondary font-mono">branch</span>
          <strong class="font-mono">${escHtml(ver.branch)}</strong>
        </div>` : ''}
        ${ver.subject ? `
        <div class="row-divider" style="font-size:var(--fs-85)">
          <span class="text-secondary font-mono">message</span>
          <strong>${escHtml(ver.subject)}</strong>
        </div>` : ''}
      ` : '<div class="text-muted">Version info unavailable (no git checkout on this host).</div>'}
    </div>
    <div class="card mb-2">
      <div class="card-title mb-2">Runtime</div>
      <div class="row-divider" style="font-size:var(--fs-85)">
        <span class="text-secondary font-mono">Node Version</span>
        <strong class="font-mono">${data.nodeVersion}</strong>
      </div>
      <div class="row-divider" style="font-size:var(--fs-85)">
        <span class="text-secondary font-mono">Platform</span>
        <strong class="font-mono">${data.platform} / ${data.arch}</strong>
      </div>
      <div class="row-divider" style="font-size:var(--fs-85)">
        <span class="text-secondary font-mono">Host</span>
        <strong class="font-mono">${escHtml(data.hostname || '—')}</strong>
      </div>
      <div class="row-divider" style="font-size:var(--fs-85)">
        <span class="text-secondary font-mono">Environment</span>
        <strong class="font-mono">${escHtml(rt.env || '—')}</strong>
      </div>
      <div class="row-divider" style="font-size:var(--fs-85)">
        <span class="text-secondary font-mono">Database Backend</span>
        <strong class="font-mono">${rt.dbMode === 'sqlite' ? 'SQLite + GitHub' : escHtml(rt.dbMode || 'SQLite + GitHub')}</strong>
      </div>
    </div>
    <div class="grid-3 mb-2">
      <div class="stat-card">
        <div class="stat-label">API Keys (Active)</div>
        <div class="stat-value">${keys.active}/${keys.total}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Uptime</div>
        <div class="stat-value stat-value-md">${rt.uptimeSec != null ? fmtUptime(rt.uptimeSec) : '—'}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Memory (heap)</div>
        <div class="stat-value stat-value-md">${rt.heapUsedMB != null ? fmt(rt.heapUsedMB) + ' MB' : '—'}</div>
      </div>
    </div>

    <div class="grid-2 mb-2">
      <div class="card">
        <div class="card-title mb-2">System Stats</div>
        ${Object.entries(stats).map(([k, v]) => `
          <div class="row-divider" style="font-size:var(--fs-85)">
            <span class="text-secondary font-mono">${k}</span>
            <strong>${v}</strong>
          </div>
        `).join('') || '<div class="text-muted">No system stats</div>'}
      </div>
      <div class="card">
        <div class="card-title mb-2">AI Model Performance</div>
        ${models.slice(0, 8).map(m => `
          <div class="flex justify-between items-center mb-1">
            <span class="truncate text-secondary font-mono" style="font-size:var(--fs-75);max-width:160px">${escHtml(m.model_name)}</span>
            <div class="flex items-center gap-1">
              <div class="progress-bar-wrap" style="width:60px">
                <div class="progress-bar green" style="width:${Math.min(100, m.score).toFixed(0)}%"></div>
              </div>
              <span class="text-muted" style="font-size:var(--fs-75);width:40px;text-align:right">${m.score?.toFixed(0)}%</span>
            </div>
          </div>
        `).join('') || '<div class="text-muted">No model data</div>'}
      </div>
    </div>

    <div class="card">
      <div class="card-title mb-2">Contributed API Keys (${keys.total})</div>
      <p class="text-secondary text-sm">Review contributors, revoke or restore keys in the key pool.</p>
      <button class="btn btn-secondary btn-sm" data-click="owner.navigate" data-page="admin-keys">Manage contributed keys</button>
    </div>
  `;
  initIcons();
}



window.renderOwnerControls = renderOwnerControls;

function ownerClusterPanelHtml(status) {
  return `
    <section id="owner-cluster-panel" class="admin-cluster-panel">
    <div class="section-header mt-2">
      <div class="section-title" id="controls-cluster">Cluster &amp; Hosting</div>
    </div>
    <div class="card mb-3">
      <div class="card-title mb-2" style="display:flex; justify-content:space-between; align-items:center;">
        <div><i data-lucide="server"></i> Multi-Node Cluster & Render Telemetry</div>
        <button class="btn btn-sm btn-secondary" data-click="owner.refresh-cluster"><i data-lucide="refresh-cw" class="icon-sm"></i> Refresh Cluster</button>
      </div>
      <div class="text-secondary text-xs mb-3">
        Active Web Traffic: <strong>${escHtml(status.clusterTelemetry?.primaryUrl || 'Local Host')}</strong> ·
        Viewing From: <strong>${escHtml(status.clusterTelemetry?.self?.id || 'this node')}</strong> (Priority ${status.clusterTelemetry?.self?.priority ?? 1}) ·
        Topology: <strong>6 Render Accounts (5GB each) ➔ Local (100)</strong>
      </div>
      <div class="table-responsive">
        <table class="table" style="width:100%; font-size:13px;">
          <thead>
            <tr style="border-bottom: 2px solid var(--border-color, var(--color-owner-surface)); color: var(--text-muted, var(--color-owner-muted)); text-align:left;">
              <th style="padding: 8px;">Node / Priority</th>
              <th style="padding: 8px; text-align:center;">Live Status</th>
              <th style="padding: 8px;">Bandwidth & Quota</th>
              <th style="padding: 8px;">Render Deployment</th>
              <th style="padding: 8px; text-align:center;">Ping</th>
              <th style="padding: 8px; text-align:right;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${(status.clusterTelemetry?.nodes || []).map(n => {
              let statusClass = 'badge-gray';
              let statusLabel = 'STANDBY / COLD';
              const isStagingTriggered = (status.clusterTelemetry?.nodes || []).some(lead => lead.priority < n.priority && (lead.health?.bandwidth?.isStaging || lead.renderBandwidth?.isStaging));

              if (n.suspended) {
                statusClass = 'badge-gray';
                statusLabel = 'SUSPENDED';
              } else if (n.health?.isExhausted || n.renderBandwidth?.isExhausted) {
                statusClass = 'badge-red';
                statusLabel = '5GB EXHAUSTED';
              } else if (isStagingTriggered && !n.suspended && n.priority > 1) {
                statusClass = 'badge-purple';
                statusLabel = 'SEMI-SUSPENDED (95% WAKE)';
              } else if (n.health?.isDepleting || n.renderBandwidth?.isDepleting) {
                statusClass = 'badge-yellow';
                statusLabel = n.priority === 1 ? 'DISPATCHING' : 'DEPLETING';
              } else if (n.alive) {
                statusClass = 'badge-green';
                statusLabel = 'ALIVE & SERVING';
              }


              const bw = n.renderBandwidth || n.health?.bandwidth;
              const bwTag = bw?.isRenderApiOfficial ? ' <span class="badge badge-xs badge-purple">Render Billing API</span>' : '';
              const breakdownText = bw?.breakdown ? `<div class="text-secondary text-xs mt-1" style="font-size:11px;">HTTP: ${bw.breakdown.http} MB · Outbound API: ${bw.breakdown.nat} MB · WS: ${bw.breakdown.ws} MB</div>` : '';
              const bwText = bw ? `<strong>${bw.egressMb} MB</strong> / ${bw.maxMb} MB (${bw.percentageUsed}%)${bwTag}${breakdownText}` : (n.priority <= 6 ? '5.0 GB Quota' : 'Standby Quota');
              const deployText = n.deploy ? `<strong>${n.deploy.status}</strong> ${n.deploy.commitId ? `(<code>${n.deploy.commitId}</code>)` : ''}` : '—';
              const latency = n.latencyMs != null ? `${n.latencyMs}ms` : '—';
              const isPrimaryTarget = (status.clusterTelemetry?.primaryUrl || '').replace(/\/+$/, '') === (n.url || '').replace(/\/+$/, '');

              return `
                <tr style="border-bottom: 1px solid var(--border-color, var(--color-owner-surface));">
                  <td style="padding: 10px 8px;">
                    <div style="font-weight:600; display:flex; align-items:center; gap:6px;">
                      ${n.priority === 1 ? 'Primary' : n.priority <= 6 ? 'Backup' : 'Local'} — ${escHtml(n.name)}
                      ${isPrimaryTarget ? '<span class="badge badge-sm badge-green">PRIMARY WEB</span>' : ''}
                    </div>
                    <div class="text-secondary text-xs mt-1">
                      ${n.url ? `<a href="${escHtml(n.url)}" target="_blank" rel="noopener noreferrer" class="text-accent">${escHtml(n.url)}</a>` : 'Local Process'}
                    </div>
                  </td>
                  <td style="padding: 10px 8px; text-align: center;">
                    <span class="badge ${statusClass}">${statusLabel}</span>
                  </td>
                  <td style="padding: 10px 8px; font-size: 12px;">
                    ${bwText}
                    ${bw && bw.isDepleting && n.priority === 1 ? '<br/><span class="text-warning text-xs">↪️ 302 Redirection Active (500MB Left)</span>' : ''}
                  </td>
                  <td style="padding: 10px 8px; font-size: 12px;">
                    ${deployText}
                    ${n.deploy?.commitMessage ? `<div class="text-secondary text-xs truncate" style="max-width:180px;">${escHtml(n.deploy.commitMessage)}</div>` : ''}
                  </td>
                  <td style="padding: 10px 8px; text-align: center; font-size: 12px;">
                    ${latency}
                  </td>
                  <td style="padding: 10px 8px; text-align: right; white-space:nowrap;">
                    ${n.url && n.priority <= 6 ? `
                      <button class="btn btn-xs btn-secondary" data-click="owner.manage-node" data-node-id="${escHtml(n.id)}">Manage</button>
                    ` : ''}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
    </section>
  `;
}

async function renderOwnerControls() {
  setLoading();
  const status = await api('/api/bot/status');
  if (!isOnOwnerRoute('admin-controls')) return;
  if (!status) return showOwnerLoadError('Could not load the controls', renderOwnerControls);

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <h2 class="page-header-title sr-only">Controls</h2>
        <p class="page-header-sub">Routine actions are grouped at the top. Restart, restore and maintenance live together in the Danger Zone at the bottom.</p>
      </div>
    </div>

    <nav class="flex gap-1 flex-wrap mb-3" aria-label="Controls sections">
      <a class="btn btn-secondary btn-sm" href="/admin-cluster" data-click="app.navigate" data-page="admin-cluster">Cluster</a>
      <a class="btn btn-secondary btn-sm" href="#controls-presence">Presence</a>
      <a class="btn btn-secondary btn-sm" href="#controls-announcements">Announcements</a>
      <a class="btn btn-secondary btn-sm" href="#controls-system">System</a>
      <a class="btn btn-outline-danger btn-sm" href="#controls-danger">Danger Zone</a>
    </nav>

    <section class="admin-cluster-panel">
      <div class="card mb-3">
        <div class="card-title mb-2"><i data-lucide="server"></i> Cluster &amp; Hosting</div>
        <p class="text-secondary mb-2">Node status, bandwidth, deployment and rollover controls are on the Cluster page.</p>
        <button class="btn btn-secondary" type="button" data-click="owner.navigate" data-page="admin-cluster">Open Cluster</button>
      </div>
    </section>

    <div class="section-header mt-4" id="controls-presence">
      <div class="section-title">Bot Operations</div>
    </div>
    <div class="grid-2">

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="bot"></i> Bot Presence</div>
        <div class="form-group">
          <label class="form-label" for="ctrl-status-type">Status</label>
          <select class="form-control" id="ctrl-status-type">
            <option value="online">Online</option>
            <option value="idle">Idle</option>
            <option value="dnd">Do Not Disturb</option>
            <option value="invisible">Invisible</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="ctrl-activity">Activity Text</label>
          <input class="form-control" id="ctrl-activity" placeholder="Playing..." />
        </div>
        <button class="btn btn-primary w-full" data-click="owner.update-presence"><i data-lucide="refresh-cw" class="icon-sm"></i> Update Presence</button>
      </div>

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="volume-x"></i> Bot Silent Mode</div>
        <div class="text-secondary text-xs mb-2" style="line-height:1.4;">Blocks <strong>ALL</strong> outbound Discord messages: channel sends, DMs, replies, edits, announcements, roster posts. The bot keeps running — commands, schedulers, and database syncs continue normally.</div>
        <div class="form-group">
          <label class="form-label">Status</label>
          <span class="badge ${status.silentMode ? 'badge-red' : 'badge-green'}">${status.silentMode ? 'SILENT - no messages out' : 'NORMAL - messages active'}</span>
        </div>
        <button class="btn ${status.silentMode ? 'btn-outline-accent' : 'btn-outline-danger'} w-full" data-click="owner.toggle-silence"><i data-lucide="${status.silentMode ? 'volume-2' : 'volume-x'}" class="icon-sm"></i> ${status.silentMode ? 'Resume Bot Messages' : 'Stop All Bot Messages'}</button>
      </div>
    </div>

    <div class="section-header mt-4" id="controls-announcements">
      <div class="section-title">State &amp; Communications</div>
    </div>
    <div class="grid-2">

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="megaphone"></i> Global Announcement</div>
        <div class="form-group">
          <label class="form-label" for="ctrl-announce">Message</label>
          <textarea class="form-control" id="ctrl-announce" rows="4" maxlength="2000" placeholder="Announce to all approved servers..." data-input="owner.announce-count"></textarea>
          <div class="text-muted text-xs mt-1" style="text-align:right"><span id="ctrl-announce-count">0 / 2000</span> · Discord limit</div>
        </div>
        <button class="btn btn-primary w-full" data-click="owner.send-announcement"><i data-lucide="send" class="icon-sm"></i> Send Announcement</button>
      </div>

      <div class="card" id="controls-system">
        <div class="card-title mb-2"><i data-lucide="settings"></i> Routine System Actions</div>
        <div class="action-stack">
          <button class="btn btn-secondary" data-click="owner.reload-commands"><i data-lucide="refresh-cw" class="icon-sm"></i> Reload Commands</button>
          <button class="btn btn-secondary" data-click="owner.reload-config"><i data-lucide="file-json" class="icon-sm"></i> Reload Config</button>
          <button class="btn btn-secondary" data-click="owner.audit-deps" title="Read-only report — nothing is changed. Upgrades are a deliberate deploy-time decision."><i data-lucide="shield-alert" class="icon-sm"></i> Audit Dependencies (report only)</button>
          <button class="btn btn-secondary" data-click="owner.bump-cache"><i data-lucide="zap" class="icon-sm"></i> Force all web clients to refresh</button>
          <button class="btn btn-outline-accent" data-click="owner.confirm-update"><i data-lucide="download" class="icon-sm"></i> Force Sync &amp; Update</button>
        </div>
      </div>
    </div>

    <div class="section-header mt-4">
      <div class="section-title">Data &amp; Persistence</div>
    </div>
    <div class="grid-2 mb-3">

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="git-branch"></i> GitHub Database Persistence</div>
        <p class="text-secondary mb-2 text-sm">
          Continuous SQLite cloud synchronization powered by GitHub repository Git Smart HTTP protocol.
        </p>
        <div class="row-divider">
          <span class="row-label">Repository</span>
          <span class="font-mono text-xs text-secondary">${status.githubDb?.repo || 'sujoykar0308-sys/MoonStomper-Database'}</span>
        </div>
        <div class="row-divider">
          <span class="row-label">Branch</span>
          <span class="font-mono text-xs text-secondary">${status.githubDb?.branch || 'main'}</span>
        </div>
        <div class="row-divider">
          <span class="row-label">Sync Cadence</span>
          <span class="badge badge-gray text-xs">Every 4 Hours</span>
        </div>
        <div class="row-divider">
          <span class="row-label">Status</span>
          <span class="badge ${status.githubDb?.lastSyncStatus === 'success' ? 'badge-green' : 'badge-blue'} text-xs">
            ${(status.githubDb?.lastSyncStatus || 'ACTIVE').toUpperCase()}
          </span>
        </div>
        ${status.githubDb?.lastCommitSha ? `
          <div class="row-divider">
            <span class="row-label">Latest Commit</span>
            <span class="font-mono text-xs text-secondary">${status.githubDb.lastCommitSha.slice(0, 7)} (${status.githubDb.tablesCount || 53} tables)</span>
          </div>
        ` : ''}
        <button class="btn btn-outline-accent w-full mt-2" data-click="owner.github-sync">
          <i data-lucide="cloud-upload" class="icon-sm"></i> Sync to GitHub Database
        </button>
        <button class="btn btn-secondary w-full mt-2" data-click="owner.download-backup">
          <i data-lucide="cloud-download" class="icon-sm"></i> Download DB Backup (.zip)
        </button>
      </div>

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="layout"></i> Website Ads (Google AdSense)</div>
        <div class="text-secondary text-xs mb-2" style="line-height:1.5;">
          Controls Google AdSense across all public &amp; content pages (Landing, Wiki, Events, Tournaments, Roster, Player Search).
          Chat/DMs, Admin panels, sidebars, modals, and the PC/Mobile app shells always remain ad-free.
        </div>
        <div class="flex items-center gap-2 mb-3">
          <span>Status:</span>
          <span class="badge badge-lg ${status.adsEnabled ? 'badge-green' : 'badge-gray'}" id="ads-status-badge">
            ${status.adsEnabled ? 'ADS ENABLED' : 'ADS DISABLED'}
          </span>
        </div>
        <button class="btn ${status.adsEnabled ? 'btn-outline-danger' : 'btn-success'} w-full" id="owner-toggle-ads-btn" data-click="owner.toggle-ads" data-enabled="${status.adsEnabled ? 'true' : 'false'}">
          ${status.adsEnabled ? '<i data-lucide="eye-off" class="icon-sm"></i> Disable Website Ads' : '<i data-lucide="eye" class="icon-sm"></i> Enable Website Ads'}
        </button>
      </div>
    </div>

    <div class="section-header mt-4" id="controls-danger">
      <div class="section-title text-danger"><i data-lucide="alert-octagon"></i> Danger Zone</div>
    </div>
    <div class="card mb-3" style="border: 1px solid var(--danger, var(--ds-danger));">
      <p class="text-secondary mb-2 text-sm">These actions interrupt the live bot, roll the database back, or block every member. Each one asks for confirmation first.</p>
      <div class="grid-2">
        <div>
          <div class="card-title mb-1"><i data-lucide="wrench"></i> Maintenance Mode</div>
          <p class="text-secondary mb-2 text-sm">When enabled, all Discord commands are blocked. Only the bot owner can still use commands.</p>
          <div class="flex items-center gap-2 mb-2">
            <span>Status:</span>
            <span class="badge badge-lg ${status.maintenanceMode ? 'badge-red' : 'badge-green'}">
              ${status.maintenanceMode ? 'MAINTENANCE ON' : 'MAINTENANCE OFF'}
            </span>
          </div>
          <button class="btn ${status.maintenanceMode ? 'btn-outline-danger' : 'btn-danger'} w-full" data-click="owner.toggle-maintenance" data-enabled="${status.maintenanceMode ? 'true' : 'false'}">
            ${status.maintenanceMode ? '<i data-lucide="x" class="icon-sm"></i> Disable Maintenance Mode' : '<i data-lucide="check" class="icon-sm"></i> Enable Maintenance Mode'}
          </button>
        </div>
        <div class="action-stack">
          <button class="btn btn-danger" data-click="owner.github-restore">
            <i data-lucide="refresh-ccw" class="icon-sm"></i> Restore from GitHub Database
          </button>
          <button class="btn btn-danger" data-click="owner.confirm-restart"><i data-lucide="power" class="icon-sm"></i> Restart Bot Process</button>
        </div>
      </div>
    </div>
  `;
  initIcons();
}

// M8/M9 Cluster section: node cards over the existing telemetry and node
// power endpoints, the month-rollover reset, and the forced web refresh.
// Every red control opens a named-loss sheet first.
async function renderOwnerCluster() {
  setLoading();
  const [telemetry, system, status] = await Promise.all([
    api('/api/cluster/telemetry'),
    api('/api/system/stats'),
    api('/api/bot/status').catch(() => null),
  ]);
  if (!telemetry) {
    $('page-content').innerHTML = `<div class="card"><p class="text-secondary">Could not load cluster telemetry. Retry from the Cluster tab or check Console for errors.</p><div class="mt-2"><button class="btn btn-secondary" data-click="owner.navigate" data-page="admin-cluster">Try again</button></div></div>`;
    initIcons();
    return;
  }

  const nodes = Array.isArray(telemetry.nodes) ? telemetry.nodes : [];
  const ver = system?.version || {};
  const liveVersion = ver.short || ver.hash || system?.nodeVersion || 'unknown';
  const nodeCards = nodes.map((n) => {
    const suspended = Boolean(n.suspended);
    const alive = Boolean(n.alive);
    const label = suspended ? 'Suspended' : alive ? 'Online' : 'Asleep';
    const chip = suspended ? 'badge-yellow' : alive ? 'badge-green' : 'badge-gray';
    const bw = n.renderBandwidth || n.health?.bandwidth;
    const latency = n.latencyMs != null ? `${n.latencyMs}ms` : '—';
    const meta = [
      n.priority === 1 ? 'Primary' : n.priority <= 6 ? 'Render node' : 'Local',
      latency !== '—' ? latency : null,
      bw ? `${bw.egressMb} MB / ${bw.maxMb} MB` : null,
    ].filter(Boolean).join(' · ');
    const actions = n.url && n.priority <= 6
      ? `<button class="btn btn-secondary btn-sm" data-click="owner.manage-node" data-node-id="${escHtml(n.id)}">Manage</button>`
      : '';
    return `
      <article class="card admin-node-card">
        <div class="admin-node-head">
          <div>
            <h3>${escHtml(n.name || n.id || 'Node')}</h3>
            <p class="admin-node-meta">${escHtml(meta || 'No telemetry yet')}</p>
          </div>
          <span class="badge ${chip}">${label}</span>
        </div>
        ${n.deploy?.status ? `<p class="admin-node-meta">Deploy: ${escHtml(n.deploy.status)}${n.deploy.commitId ? ` (${escHtml(n.deploy.commitId)})` : ''}</p>` : ''}
        ${actions ? `<div class="flex gap-1 flex-wrap">${actions}</div>` : ''}
      </article>`;
  }).join('');

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <h2 class="sr-only">Cluster</h2>
        <p class="page-header-sub">Owner only. Render nodes, the month rollover and the web cache version.</p>
      </div>
    </div>
    ${ownerClusterPanelHtml(status || { clusterTelemetry: { nodes: telemetry.nodes || [], primaryUrl: telemetry.primaryUrl || '', self: telemetry.self || null } })}
    <div class="section-header mt-4"><div class="section-title">Node controls</div></div>
    <div class="admin-node-list">
      ${nodeCards || '<div class="card"><p class="text-secondary">No nodes reporting. Wake a node once hosting credentials are configured.</p></div>'}
    </div>
    <div class="grid-2 mb-2">
      <section class="card">
        <h3>Month rollover</h3>
        <p class="text-secondary text-sm">Resumes the primary node and suspends the standby nodes for the new billing month. Chat can pause for about a minute during the switch.</p>
        <button class="btn btn-outline-danger" data-click="owner.rollover-reset">Reset month rollover</button>
      </section>
      <section class="card">
        <div class="admin-node-head">
          <h3>Web cache version</h3>
          <span class="badge badge-brand">${escHtml(liveVersion)}</span>
        </div>
        <p class="text-secondary text-sm">Forcing a refresh signs web clients out of the cached copy and reloads the latest version on their next visit. The bot and Flutter app are not affected.</p>
        <button class="btn btn-outline-danger" data-click="owner.bump-cache"><i data-lucide="zap" class="icon-sm"></i> Force all web clients to refresh</button>
      </section>
    </div>`;
  initIcons();
}

window.botControl = async function(action, body = {}) {
  const result = await api(`/api/bot/control/${action}`, {
    method: 'POST',
    body: JSON.stringify(body)
  });


  if (result?.success) toast(result.message, 'success');
};

window.updateBotPresence = async function() {
  const statusType = document.getElementById('ctrl-status-type')?.value || 'online';
  const activityText = document.getElementById('ctrl-activity')?.value || '';
  const ok = await confirmAction({
    title: 'Update bot presence?',
    body: `All servers see the new presence right away: status "${statusType}"${activityText ? ` with activity "${activityText}"` : ' with no activity text'}.`,
    confirmLabel: 'Update presence',
  });
  if (!ok) return;
  window.botControl('status', { statusType, activityText });
};

window.sendGlobalAnnouncement = async function() {
  const messageText = document.getElementById('ctrl-announce')?.value || '';
  if (!messageText.trim()) {
    toast('Write an announcement message first.', 'error');
    return;
  }
  const ok = await confirmAction({
    title: 'Send global announcement?',
    body: `This posts to every approved server's announcement channel right now (${messageText.length} characters):\n\n${messageText}`,
    confirmLabel: 'Send announcement',
    danger: false,
  });
  if (!ok) return;
  window.botControl('announcement', { messageText });
};

window.reloadBotFeature = async function(action) {
  const isConfig = action === 'reload-config';
  const ok = await confirmAction({
    title: isConfig ? 'Reload bot config?' : 'Reload bot commands?',
    body: isConfig
      ? 'The bot re-reads its configuration files from disk and applies changes to running features right away.'
      : 'The bot re-registers all slash commands with Discord. Command changes appear for members within a few minutes.',
    confirmLabel: isConfig ? 'Reload config' : 'Reload commands',
    danger: false,
  });
  if (!ok) return;
  window.botControl(action);
};

window.downloadDatabaseBackup = async function() {
  const ok = await confirmAction({
    title: 'Download database backup?',
    body: 'Builds and downloads a .zip of the whole live SQLite database. The file contains all servers, members, events, rewards and keys, so store it somewhere private.',
    confirmLabel: 'Download backup',
    danger: false,
  });
  if (!ok) return;
  try {
    const res = await fetch('/api/bot/control/download-backup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/i);
    const filename = (match && match[1]) || `moonstomper_db_backup_${Date.now()}.zip`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Database backup downloaded', 'success');
  } catch {
    toast('Failed to download database backup', 'error');
  }
};

window.toggleBotSilence = async function() {
  const st = await api('/api/bot/status');
  const enabling = !st?.silentMode;
  if (enabling) {
    if (!(await showOverlayConfirm({
      title: 'Silence the bot?',
      body: '<p>If you confirm:</p><ul class="ds-overlay-losses"><li>No Discord messages go out: announcements, DMs, replies, edits and roster posts all stop.</li><li>The bot keeps running internally. Commands, schedulers and database syncs continue.</li><li>Nothing is deleted. Resume Bot Messages brings sends back.</li></ul>',
      confirmLabel: 'Stop bot messages',
      danger: true,
    }))) return;
  }
  const result = await api('/api/bot/control/silent', {
    method: 'POST',
    body: JSON.stringify({ enable: enabling })
  });
  if (result?.success) {
    toast(result.message, 'success');
    if (isOnOwnerRoute('admin-controls')) renderOwnerControls();
  }
};



window.confirmRestart = async function() {
  if (!(await confirmAction({
    title: 'Restart the bot?',
    body: 'If you confirm:\n- Chat replies, checks and reminders pause for under a minute.\n- Queued uploads and reminders run after the restart.\n- Nothing is deleted.',
    confirmLabel: 'Restart bot',
    danger: true,
  }))) return;
  botControl('restart');
};

window.confirmUpdate = async function() {
  if (!(await showTypedConfirm({
    title: 'Force sync & update?',
    bodyText: 'This discards any local code changes (git reset --hard), pulls the latest main, reinstalls dependencies, and restarts the bot. It will be offline for a minute or more.',
    phrase: 'UPDATE',
    confirmLabel: 'Sync & update',
    danger: true,
  }))) return;
  botControl('update-bot', { confirm: true });
};

window.bumpWebCacheVersion = async function() {
  if (!(await confirmAction({
    title: 'Force all web clients to refresh?',
    body: 'If you confirm:\n- Every open web client drops the cached copy and loads the latest version on its next visit.\n- Anyone mid-signup on the web should finish first. The bot and Flutter app are not affected.\n- There is no undo, but a forced refresh is safe to repeat.',
    confirmLabel: 'Force refresh now',
    danger: true,
  }))) return;
  const result = await api('/api/system/bump-cache-version', { method: 'POST' });
  if (result?.success) {
    toast(result.message || 'Web cache version bumped! Re-loading website...', 'success');
    setTimeout(() => location.reload(true), 1200);
  } else {
    toast('' + (result?.error || 'Failed to bump web cache version'), 'error');
  }
};


async function renderOwnerKeys() {
  setLoading();
  const data = await api('/api/owner/keys');
  if (!isOnOwnerRoute('admin-keys')) return;
  if (!data) return showOwnerLoadError('Could not load the keys', renderOwnerKeys);

  const keys = sortNewestFirst(
    data.keys || [],
    (k) => firstDateMs(k, ['created_at', 'createdAt', 'added_at', 'addedAt', 'updated_at', 'updatedAt']),
    (k) => String(k?.id ?? k?.key_id ?? '')
  );
  await resolveUserNames(keys.map(k => k.owner_id).filter(Boolean));

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <p class="page-header-sub">${keys.length} key${keys.length !== 1 ? 's' : ''} contributed</p>
      </div>
    </div>
    ${keys.length === 0 ? `
      <div class="card">
        <div class="empty-state">
          <div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg></div>
          <div class="empty-title">No Keys Yet</div>
          <div class="empty-sub">No users have contributed API keys. Contributors unlock model selection in AI Chat.</div>
        </div>
      </div>
    ` : `
    <div class="card table-responsive-cards" id="owner-keys-table" style="overflow-x:auto">
      <table class="data-table">
        <thead>
          <tr><th>Contributor</th><th>Provider</th><th>Key Preview</th><th>Status</th><th>Added</th><th>Actions</th></tr>
        </thead>
        <tbody>
          ${keys.map(k => `
          <tr>
            <td data-label="Contributor"><strong>${escHtml(UserNamesCache[k.owner_id] || k.owner_id)}</strong></td>
            <td data-label="Provider">${escHtml(k.provider || 'Groq')}</td>
            <td data-label="Key Preview"><code class="text-xs font-mono">${escHtml(k.key_hint || '****...')}</code></td>
            <td data-label="Status">${k.status === 'ACTIVE' ? badge('Active', 'green') : badge('Revoked', 'red')}</td>
            <td data-label="Added" class="text-xs">${ago(k.created_at)}</td>
            <td data-label="Actions">
              ${k.status === 'ACTIVE'
                ? `<button class="btn btn-danger btn-sm" data-revoke-key="${escHtml(k.id)}">Revoke</button>`
                : `<button class="btn btn-success btn-sm" data-restore-key="${escHtml(k.id)}">Restore</button>`}
            </td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    `}
  `;




  const keyTable = $('owner-keys-table');
  if (keyTable) {
    keyTable.addEventListener('click', (e) => {
      const revoke = e.target.closest('[data-revoke-key]');
      if (revoke) {
        if (typeof window.ownerRevokeKey === 'function') window.ownerRevokeKey(revoke.dataset.revokeKey);
        return;
      }
      const restore = e.target.closest('[data-restore-key]');
      if (restore && typeof window.ownerRestoreKey === 'function') {
        window.ownerRestoreKey(restore.dataset.restoreKey);
      }
    });
  }
}

window.ownerRevokeKey = async function(keyId) {
  if (!(await confirmAction({
    title: 'Revoke this API key?',
    body: 'The contributor loses model selection access until the key is restored.\n\nLoss: the contributor loses model selection access in AI Chat.',
    confirmLabel: 'Revoke key',
    danger: true,
  }))) return;
  const res = await api(`/api/owner/keys/${keyId}/revoke`, { method: 'POST' });
  if (res && res.success) { toast('Key revoked.', 'success'); if (isOnOwnerRoute('admin-keys')) renderOwnerKeys(); }
};

window.ownerRestoreKey = async function(keyId) {
  const res = await api(`/api/owner/keys/${keyId}/restore`, { method: 'POST' });
  if (res && res.success) { toast('Key restored.', 'success'); if (isOnOwnerRoute('admin-keys')) renderOwnerKeys(); }
};

window.toggleMaintenance = async function(currentlyEnabled) {
  const enable = !currentlyEnabled;
  if (!(await confirmAction({
    title: enable ? 'Enable maintenance mode?' : 'Disable maintenance mode?',
    body: enable
      ? 'If you confirm:\n- All bot commands are blocked for every server and member.\n- Only the bot owner can still use commands.\n- Nothing is deleted. Disable maintenance mode restores commands.'
      : 'Commands are restored for everyone right away. No data changes.',
    confirmLabel: enable ? 'Enable maintenance' : 'Disable maintenance',
    danger: enable,
  }))) return;
  const result = await api('/api/bot/control/maintenance', {
    method: 'POST',
    body: JSON.stringify({ enable })
  });
  if (result && result.success) {
    toast(result.message, 'success');
    if (isOnOwnerRoute('admin-controls')) renderOwnerControls();
  }
};

window.toggleWebsiteAds = async function(currentlyEnabled) {
  const enable = !currentlyEnabled;
  const ok = await confirmAction({
    title: enable ? 'Enable website ads?' : 'Disable website ads?',
    body: enable
      ? 'Google AdSense ads appear on all public pages (Landing, Wiki, Events, Tournaments, Roster, Player Search). Chat, admin panels and the app shells stay ad-free.'
      : 'AdSense is removed from every public page right away. Existing ad slots stop rendering for all visitors.',
    confirmLabel: enable ? 'Enable website ads' : 'Disable website ads',
    danger: !enable,
  });
  if (!ok) return;
  const result = await api('/api/bot/control/ads', {
    method: 'POST',
    body: JSON.stringify({ enable })
  });
  if (result && result.success) {
    State.adsEnabled = enable;
    syncRouteAdsState({ baseRoute: State.currentPage, adsEnabled: enable });
    toast(result.message, 'success');
    if (isOnOwnerRoute('admin-controls')) renderOwnerControls();
  }
};

window.triggerGithubSync = async function() {
  const ok = await confirmAction({
    title: 'Sync database to GitHub?',
    body: 'All live SQLite tables are pushed to the GitHub database repository now. This overwrites the snapshot stored there with the current data.',
    confirmLabel: 'Sync to GitHub',
    danger: false,
  });
  if (!ok) return;
  toast('Syncing database tables to GitHub...', 'info');
  const res = await api('/api/bot/control/github-sync', {
    method: 'POST',
    body: JSON.stringify({ action: 'github-sync' })
  });
  if (res && res.success) {
    toast(res.message || 'GitHub sync completed', 'success');
    if (isOnOwnerRoute('admin-controls')) renderOwnerControls();
  } else {
    toast(res?.error || 'GitHub sync failed', 'error');
  }
};

window.triggerGithubRestore = async function() {
  if (!(await confirmAction({
    title: 'Restore from GitHub?',
    body: 'The live SQLite tables are replaced with the latest schema and data from the GitHub database repo. A snapshot of the current database is saved first.\n\nLoss: Everything changed on this copy since the last sync is replaced by the GitHub snapshot.',
    confirmLabel: 'Restore snapshot',
    danger: true,
  }))) return;
  toast('Restoring database from GitHub...', 'info');
  const res = await api('/api/bot/control/github-restore', {
    method: 'POST',
    body: JSON.stringify({ action: 'github-restore', confirm: true })
  });
  if (res && res.success) {
    toast(res.message || 'Database restored successfully', 'success');
    if (isOnOwnerRoute('admin-controls')) renderOwnerControls();
  } else {
    toast(res?.error || 'GitHub restore failed', 'error');
  }
};

window.wakeRenderNode = async function(nodeId) {
  return window.nodePowerAction(nodeId, 'wake');
};


let nodeManagerOpener = null;
window.manageRenderNode = async function(nodeId) {
  window.closeNodeManager();
  nodeManagerOpener = document.activeElement;
  const overlay = document.createElement('div');
  overlay.id = 'node-manager-overlay';
  overlay.className = 'modal-backdrop';
  overlay.innerHTML = `
    <div class="modal modal-lg" role="dialog" aria-modal="true" aria-label="Manage render node">
      <div class="modal-header">
        <div class="modal-title">Manage ${escHtml(nodeId)}</div>
        <button class="modal-close" data-click="owner.close-node-manager" aria-label="Close">✕</button>
      </div>
      <div class="modal-body" id="node-manager-body"><div class="text-muted">Loading node details...</div></div>
    </div>`;
  overlay.addEventListener('click', (e) => { if (e.target === overlay) window.closeNodeManager(); });
  document.body.appendChild(overlay);
  document.addEventListener('keydown', window.closeNodeManagerOnEscape);
  overlay.querySelector('.modal-close')?.focus();
  await window.refreshNodeManager(nodeId);
  if (typeof initIcons === 'function') initIcons();
};

window.closeNodeManager = function() {
  document.getElementById('node-manager-overlay')?.remove();
  document.removeEventListener('keydown', window.closeNodeManagerOnEscape);
  if (nodeManagerOpener?.isConnected) nodeManagerOpener.focus?.();
  nodeManagerOpener = null;
};

window.closeNodeManagerOnEscape = function(e) {
  if (e.key === 'Escape') window.closeNodeManager();
};

window.refreshNodeManager = async function(nodeId, minutes) {
  const id = nodeId || window._nodeManagerId;
  const mins = minutes || window._nodeManagerMinutes || 15;
  window._nodeManagerId = id;
  window._nodeManagerMinutes = mins;
  const body = document.getElementById('node-manager-body');
  if (!body) return;
  body.innerHTML = '<div class="text-muted">Loading node details...</div>';
  const [details, logs] = await Promise.all([
    api(`/api/cluster/nodes/${encodeURIComponent(id)}/details`, { silent: true }),
    api(`/api/cluster/nodes/${encodeURIComponent(id)}/logs?minutes=${mins}&limit=200`, { silent: true })
  ]);
  if (!details) {
    body.innerHTML = '<div class="text-danger" role="alert">Failed to load node details.</div><div class="mt-2"><button type="button" class="btn btn-secondary btn-sm" data-click="owner.refresh-node">Try again</button></div>';
    return;
  }
  const d = details.details || {};
  const dep = details.lastDeploy || {};
  const logLines = sortNewestFirst(
    Array.isArray(logs?.logs) ? logs.logs : [],
    (l) => firstDateMs(l, ['timestamp', 'created_at', 'createdAt', 'updated_at']),
    (l) => String(l?.id ?? `${l?.timestamp ?? ''}:${l?.message ?? ''}`)
  ).map(l => `${l.timestamp ? String(l.timestamp).slice(11, 19) + ' ' : ''}${l.message}`)
    .join('\n');
  body.innerHTML = `
    <div class="grid-2 mb-2" style="font-size:var(--fs-85)">
      <div class="row-divider"><span class="text-secondary font-mono">status</span><strong>${d.suspended ? 'SUSPENDED' : 'ACTIVE'}</strong></div>
      <div class="row-divider"><span class="text-secondary font-mono">url</span><strong class="font-mono">${escHtml(d.url || '—')}</strong></div>
      <div class="row-divider"><span class="text-secondary font-mono">deploy</span><strong>${escHtml(dep.status || '—')}${dep.commitId ? ` (<span class="font-mono">${escHtml(dep.commitId)}</span>)` : ''}</strong></div>
      <div class="row-divider"><span class="text-secondary font-mono">finished</span><strong>${dep.finishedAt ? escHtml(dep.finishedAt.slice(0, 19).replace('T', ' ')) : '—'}</strong></div>
    </div>
    <div class="mb-2" style="display:flex; gap:.5rem; flex-wrap:wrap;">
      <button class="btn btn-sm btn-secondary" data-click="owner.node-power" data-node-id="${escHtml(id)}" data-action="wake">Wake</button>
      <button class="btn btn-sm btn-secondary" data-click="owner.node-power" data-node-id="${escHtml(id)}" data-action="resume">Resume</button>
      <button class="btn btn-sm btn-outline-danger" data-click="owner.node-power" data-node-id="${escHtml(id)}" data-action="suspend">Suspend</button>
      <button class="btn btn-sm btn-outline-danger" data-click="owner.node-power" data-node-id="${escHtml(id)}" data-action="restart">Restart</button>
    </div>
    <div class="mb-2" style="display:flex; gap:.5rem; align-items:center;">
      <label class="form-label" for="node-log-minutes" style="margin:0">Logs (last</label>
      <select id="node-log-minutes" class="form-control" style="width:auto" data-change="owner.log-range">
        ${[5, 15, 60, 240].map(m => `<option value="${m}" ${String(mins) === String(m) ? 'selected' : ''}>${m} min</option>`).join('')}
      </select>
      <span class="text-muted">)</span>
      <button class="btn btn-sm btn-secondary" data-click="owner.refresh-node">Refresh</button>
    </div>
    <pre class="node-log-view" data-node-log-view style="background:var(--bg-base); border:1px solid var(--border); border-radius:var(--radius); padding:.75rem; max-height:320px; overflow:auto; font-size:var(--fs-75); white-space:pre-wrap; word-break:break-word;">${escHtml(logLines) || 'No log lines in range.'}</pre>`;
};

window.nodePowerAction = async function(nodeId, action) {
  const config = {
    wake: {
      url: `/api/cluster/wake/${nodeId}`,
      title: 'Wake this node?',
      bodyText: `A wake ping is sent to ${nodeId}. It starts catching up and hosting charges resume for this node.`,
      confirmLabel: 'Wake node',
      danger: false,
    },
    resume: {
      url: `/api/cluster/resume/${nodeId}`,
      title: 'Resume this node?',
      bodyText: `${nodeId} starts taking jobs again, works through queued uploads and hosting charges resume.`,
      confirmLabel: 'Resume node',
      danger: false,
    },
    suspend: {
      url: `/api/cluster/suspend/${nodeId}`,
      title: 'Suspend this node?',
      body: `<p>If you confirm:</p><ul class="ds-overlay-losses"><li>${escHtml(nodeId)} stops taking jobs immediately. Queued uploads wait.</li><li>Chat keeps running on the primary node.</li><li>Resume brings it back with the same data.</li></ul>`,
      confirmLabel: 'Suspend node',
      danger: true,
    },
    restart: {
      url: `/api/cluster/restart/${nodeId}`,
      title: 'Restart this node?',
      body: `<p>If you confirm:</p><ul class="ds-overlay-losses"><li>Jobs on ${escHtml(nodeId)} pause for under a minute while it redeploys its current commit.</li><li>The queue resumes after the restart. Nothing is deleted.</li></ul>`,
      confirmLabel: 'Restart node',
      danger: true,
    }
  };
  const cfg = config[action];
  if (!cfg) return;
  const ok = await confirmAction({
    title: cfg.title,
    body: cfg.bodyText && !cfg.body ? cfg.bodyText : String(cfg.body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    confirmLabel: cfg.confirmLabel,
    danger: cfg.danger,
  });
  if (!ok) return;
  const result = await api(cfg.url, { method: 'POST', silent: true });
  if (result && (result.success || result.result)) {
    toast(result.message || `${action} done.`, 'success');
    setTimeout(() => {
      const onCluster = isOnOwnerRoute('admin-cluster');
      const onControls = isOnOwnerRoute('admin-controls');
      if (!onCluster && !onControls) return;
      if (document.getElementById('node-manager-overlay')) window.refreshNodeManager();
      if (onCluster) renderOwnerCluster();
      else renderOwnerControls();
    }, 1500);
  } else {
    toast(result?.error || `Failed to ${action} node`, 'error');
  }
};



window.rolloverReset = async function() {
  if (!(await confirmAction({
    title: 'Reset the month rollover?',
    body: 'If you confirm:\n- The primary Render node is resumed and takes chat traffic.\n- The standby nodes are suspended to stop their hosting charges.\n- Chat can pause for about a minute during the switch. No data is deleted.',
    confirmLabel: 'Start rollover',
    danger: true,
  }))) return;
  toast('Rollover reset requested...', 'info');
  const result = await api('/api/cluster/rollover-reset', { method: 'POST' });
  if (result && result.success) {
    toast(result.running ? 'A rollover is already running.' : 'Rollover reset started.', 'success');
    setTimeout(() => { if (isOnOwnerRoute('admin-cluster')) renderOwnerCluster(); }, 2000);
  } else {
    toast(result?.error || 'Failed to reset the month rollover', 'error');
  }
};

export { renderOwnerOverview, renderOwnerAnalytics, renderOwnerServers, renderOwnerCluster, renderOwnerConsole, renderOwnerDatabase, renderOwnerSystem, renderOwnerControls, renderOwnerKeys };
