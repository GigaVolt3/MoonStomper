import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, showPromptDialog, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, initIcons } from '../core.js';
import { navigate, escHtml, appendLogLine, updateTelemetryDisplay, renderSparkline } from '../app.js';
import { renderGuildMembers } from './guildManagement.js';
import { wikiEscape } from '../wiki/helpers.js';
import { delegate } from '../js/delegated.js';
import { syncRouteAdsState } from '../js/ads-guard.js';



const AVATAR_FALLBACK_SVG = "data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22%236366F1%22><circle cx=%2212%22 cy=%2212%22 r=%2210%22 fill=%22%23312E81%22/><text x=%2212%22 y=%2216%22 font-size=%2212%22 font-weight=%22bold%22 text-anchor=%22middle%22 fill=%22%23FFFFFF%22>MS</text></svg>";



delegate('click', {
  'owner.navigate': (btn) => navigate(btn.dataset.page),
  'owner.clear-console': () => window.clearConsole(),
  'owner.toggle-autoscroll': () => window.toggleAutoscroll(),
  'owner.clear-interactive-terminal': () => window.clearInteractiveTerminal(),
  'owner.run-console': () => window.executeConsoleCommand(),
  'owner.switch-db': (btn) => window.switchDb(btn.dataset.db),
  'owner.refresh-controls': () => renderOwnerControls(),
  'owner.wake-node': (btn) => window.wakeRenderNode(btn.dataset.nodeId),
  'owner.manage-node': (btn) => window.manageRenderNode(btn.dataset.nodeId),
  'owner.update-presence': () => window.botControl('status', {
    statusType: document.getElementById('ctrl-status-type').value,
    activityText: document.getElementById('ctrl-activity').value
  }),
  'owner.toggle-silence': () => window.toggleBotSilence(),
  'owner.send-announcement': () => window.botControl('announcement', {
    messageText: document.getElementById('ctrl-announce').value
  }),
  'owner.bump-cache': () => window.bumpWebCacheVersion(),
  'owner.confirm-update': () => window.confirmUpdate(),
  'owner.audit-deps': () => window.botControl('npm-audit-fix'),
  'owner.reload-commands': () => window.botControl('reload-commands'),
  'owner.reload-config': () => window.botControl('reload-config'),
  'owner.github-sync': () => window.triggerGithubSync(),
  'owner.github-restore': () => window.triggerGithubRestore(),


  'owner.download-backup': () => fetch('/api/bot/control/download-backup', { method: 'POST' }).catch(() => {}),
  'owner.toggle-maintenance': (btn) => window.toggleMaintenance(btn.dataset.enabled === 'true'),
  'owner.toggle-ads': (btn) => window.toggleWebsiteAds(btn.dataset.enabled === 'true'),
  'owner.confirm-restart': () => window.confirmRestart(),
  'owner.close-node-manager': () => window.closeNodeManager(),
  'owner.node-power': (btn) => window.nodePowerAction(btn.dataset.nodeId, btn.dataset.action),
  'owner.refresh-node': () => window.refreshNodeManager()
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
  if (!status) { $('page-content').innerHTML = `<div class="card"><p class="text-secondary">Failed to load bot status. Check server logs.</p></div>`; return; }
  if (!analytics) { $('page-content').innerHTML = `<div class="card"><p class="text-secondary">Failed to load analytics data. Check server logs.</p></div>`; return; }

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <div class="page-header-title">Global Overview</div>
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
      <div class="stat-card green">
        <div class="stat-label">WS Ping</div>
        <div class="stat-value text-green" id="tele-ping">${status.ping}ms</div>
        <i data-lucide="activity" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card">
        <div class="stat-label">Servers</div>
        <div class="stat-value">${fmt(status.counts.guilds)}</div>
        <i data-lucide="server" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card purple">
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
      <div class="stat-card green">
        <div class="stat-label">Success Rate</div>
        <div class="stat-value text-green">${analytics.successRate}%</div>
        <i data-lucide="check-circle-2" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card red">
        <div class="stat-label">Failures</div>
        <div class="stat-value text-red">${fmt(analytics.failures)}</div>
        <i data-lucide="alert-triangle" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card cyan">
        <div class="stat-label">Today</div>
        <div class="stat-value">${fmt(analytics.today)}</div>
        <i data-lucide="calendar" class="stat-bg-icon"></i>
      </div>
    </div>

    <div class="flex gap-2 flex-wrap">
      <button class="btn btn-primary" data-click="owner.navigate" data-page="owner-console"><i data-lucide="terminal"></i> Live Console</button>
      <button class="btn btn-secondary" data-click="owner.navigate" data-page="owner-analytics"><i data-lucide="bar-chart-2"></i> Analytics</button>
      <button class="btn btn-secondary" data-click="owner.navigate" data-page="owner-servers"><i data-lucide="castle"></i> All Servers</button>
      <button class="btn btn-secondary" data-click="owner.navigate" data-page="owner-controls"><i data-lucide="sliders"></i> Controls</button>
    </div>
  `;
  initIcons();
}

async function renderOwnerAnalytics() {
  setLoading();
  const data = await api('/api/bot/analytics');
  if (!data) { $('page-content').innerHTML = `<div class="card"><p class="text-secondary">Failed to load analytics. Check server logs for errors in <code>/api/bot/analytics</code>.</p></div>`; return; }

  const maxTotal = Math.max(...(data.failuresHistory || []).map(d => d.total), 1);

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <div class="page-header-title">Global Analytics</div>
        <p class="page-header-sub">Command usage, success rates, and top contributors across all servers.</p>
      </div>
    </div>
    <div class="grid-4 mb-4">
      <div class="stat-card">
        <div class="stat-label">All-Time Commands</div>
        <div class="stat-value">${fmt(data.total)}</div>
        <i data-lucide="bar-chart" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card green">
        <div class="stat-label">Success Rate</div>
        <div class="stat-value text-green">${data.successRate}%</div>
        <i data-lucide="check-circle" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card red">
        <div class="stat-label">All-Time Failures</div>
        <div class="stat-value text-red">${fmt(data.failures)}</div>
        <i data-lucide="alert-triangle" class="stat-bg-icon"></i>
      </div>
      <div class="stat-card cyan">
        <div class="stat-label">Today</div>
        <div class="stat-value">${fmt(data.today)}</div>
        <i data-lucide="calendar" class="stat-bg-icon"></i>
      </div>
    </div>

    <div class="grid-2 mb-2">
      <div class="card">
        <div class="card-title mb-2"><i data-lucide="calendar-days"></i> 7-Day Volume</div>
        <div class="bar-chart">
          ${(data.failuresHistory || []).map(d => `
            <div class="bar" style="height:${Math.max(4, (d.total/maxTotal)*76)}px">
              <div class="bar-tip">${escHtml(d.label)}: ${d.total} total, ${d.fails} failed</div>
            </div>
          `).join('')}
        </div>
        <div class="flex justify-between mt-1 text-xs text-muted">
          ${(data.failuresHistory || []).map(d => `<span>${escHtml(d.label.split(' ')[1])}</span>`).join('')}
        </div>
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
              <span class="text-muted" style="font-size:.8rem;width:16px">#${i+1}</span>
              <span class="truncate" style="max-width:150px">${escHtml(u.username)}</span>
            </div>
            <div class="flex items-center gap-2"><span class="text-muted font-mono" style="font-size:.75rem">${ago(u.lastUsed)}</span><strong>${fmt(u.count)}</strong></div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-title mb-2"><i data-lucide="zap"></i> Top Commands (Global)</div>
      <div class="table-wrap table-responsive-cards">
        <table>
          <thead><tr><th>Command</th><th>Uses</th><th>Avg Time</th><th>Success</th><th>Progress</th></tr></thead>
          <tbody>
            ${(data.mostUsed || []).length === 0 ? `
              <tr><td colspan="5" class="text-center text-muted" style="padding:1.25rem;">No command activity yet</td></tr>
            ` : (data.mostUsed || []).map(c => `
              <tr>
                <td data-label="Command" class="mono">/${escHtml(c.command_name)}</td>
                <td data-label="Uses">${fmt(c.count)}</td>
                <td data-label="Avg Time" class="mono">${(c.avgTime || 0).toFixed(0)}ms</td>
                <td data-label="Success">${(c.successRate||100).toFixed(1)}%</td>
                <td data-label="Progress"><div class="progress-bar-wrap" style="width:80px"><div class="progress-bar ${c.successRate >= 90 ? 'green' : c.successRate >= 70 ? '' : 'red'}" style="width:${c.successRate?.toFixed(0)||100}%"></div></div></td>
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
  if (!servers) return;

  if (servers.length === 0) {
    $('page-content').innerHTML = `
      <div class="page-header mb-4">
        <div><div class="page-header-title"><i data-lucide="server" class="icon-sm" style="vertical-align:middle;margin-right:8px"></i> All Servers</div><p class="page-header-sub">0 servers registered</p></div>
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
      <div><div class="page-header-title"><i data-lucide="server" class="icon-sm" style="vertical-align:middle;margin-right:8px"></i> All Servers</div><p class="page-header-sub">${servers.length} server${servers.length !== 1 ? 's' : ''} registered</p></div>
    </div>
    <div class="grid-auto" id="servers-grid"></div>
  `;

  const grid = document.getElementById('servers-grid');
  for (const g of servers) {
    const card = el('div', 'guild-card');


    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `Manage ${g.name}`);
    const mods = g.modules || {};
    card.innerHTML = `
      <div class="guild-card-header">
        ${g.icon ? `<img src="${escHtml(g.icon)}" class="guild-icon" alt="${escHtml(g.name)}" />` : `<div class="guild-icon"><i data-lucide="server"></i></div>`}
        <div class="flex-1">
          <div class="guild-name truncate">${escHtml(g.name)}</div>
          <div class="guild-meta">${fmt(g.memberCount)} members</div>
        </div>
        ${badge(escHtml(g.status), g.status === 'approved' ? 'green' : g.status === 'pending' ? 'yellow' : 'red')}
      </div>
      <div class="flex flex-wrap gap-1">
        ${Object.entries(mods).filter(([k,v])=>v && ['nameplate','ai'].includes(k)).map(([k]) => badge(escHtml(k), 'blue')).join('') || badge('no modules', 'gray')}
      </div>
    `;
    const openGuild = () => {
      State.currentGuildId = g.id;
      navigate('guild-overview');
    };
    card.addEventListener('click', openGuild);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openGuild();
      }
    });
    grid.appendChild(card);
  }
  initIcons();
}

function renderOwnerConsole() {
  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <div class="page-header-title">Live Console</div>
        <p class="page-header-sub">Real-time process logs, telemetry gauges, and an interactive terminal.</p>
      </div>
    </div>
    <div class="telemetry-grid mb-2">
      <div class="gauge-card">
        <div class="gauge-label">CPU Usage</div>
        <div class="gauge-value" id="tele-cpu">—</div>
        <div class="gauge-sparkline" id="spark-cpu"></div>
      </div>
      <div class="gauge-card">
        <div class="gauge-label">Heap Memory</div>
        <div class="gauge-value" id="tele-mem-used">—</div>
        <div class="gauge-sparkline" id="spark-ram"></div>
      </div>
      <div class="gauge-card">
        <div class="gauge-label">WS Ping</div>
        <div class="gauge-value" id="tele-ping">—</div>
      </div>
      <div class="gauge-card">
        <div class="gauge-label">Event Loop Latency</div>
        <div class="gauge-value" id="tele-event-loop">—</div>
      </div>
      <div class="gauge-card">
        <div class="gauge-label">Memory DB Latency</div>
        <div class="gauge-value" id="tele-db-mem">—</div>
      </div>
      <div class="gauge-card">
        <div class="gauge-label">Uptime</div>
        <div class="gauge-value" id="tele-uptime">—</div>
      </div>
    </div>

    <div class="console-grid">
      <div class="card log-panel">
        <div class="card-header">
          <div class="card-title"><i data-lucide="terminal"></i> Live Console</div>
          <div class="flex gap-1">
            <button class="btn btn-secondary btn-sm" data-click="owner.clear-console"><i data-lucide="trash-2" class="icon-sm"></i> Clear</button>
            <button class="btn btn-secondary btn-sm" id="autoscroll-btn" data-click="owner.toggle-autoscroll"><i data-lucide="arrow-down-to-line" class="icon-sm"></i> Autoscroll: ON</button>
          </div>
        </div>
        <div class="log-block tall" id="live-log-box"></div>
      </div>

      <div class="card log-panel">
        <div class="card-header">
          <div class="card-title"><i data-lucide="terminal-square"></i> Interactive Terminal</div>
          <div class="flex gap-1">
            <button class="btn btn-secondary btn-sm" data-click="owner.clear-interactive-terminal"><i data-lucide="trash-2" class="icon-sm"></i> Clear</button>
          </div>
        </div>
        <div class="log-block" id="interactive-log-box"></div>
        <div class="console-input-bar">
          <input type="text" id="console-cmd-input" class="input console-input" placeholder="Enter terminal command..." data-keydown="owner.console-enter">
          <button class="btn btn-primary" data-click="owner.run-console">Run</button>
        </div>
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
  if (!stats) return;

  const { memory } = stats;
  const dbType = State.dbBrowser.dbType;
  const tables = memory.tables;

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <div class="page-header-title">DB Explorer</div>
        <p class="page-header-sub">Browse live SQLite tables, search rows, and export data (JSON / CSV).</p>
      </div>
    </div>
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
          <button class="btn btn-primary btn-sm" data-click="owner.switch-db" data-db="memory">Memory DB</button>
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
  if (!data) return;

  view.innerHTML = `
    <div class="db-table-toolbar flex gap-1 mb-2">
      <div class="search-field">
        <i data-lucide="search"></i>
        <input class="form-control" id="db-search" placeholder="Search rows..." value="${escHtml(search)}" />
      </div>
      <button class="btn btn-secondary btn-sm" id="db-search-btn">Search</button>
      <div class="flex-1"></div>
      <a href="/api/database/export/${State.dbBrowser.dbType}/${tablePath}?format=json" class="btn btn-secondary btn-sm" download><i data-lucide="download" class="icon-sm"></i> JSON</a>
      <a href="/api/database/export/${State.dbBrowser.dbType}/${tablePath}?format=csv" class="btn btn-secondary btn-sm" download><i data-lucide="download" class="icon-sm"></i> CSV</a>
    </div>
    <div class="table-wrap table-responsive-cards">
      <table>
        <thead><tr>${data.columns.map(c => `<th>${escHtml(c)}</th>`).join('')}</tr></thead>
        <tbody>
          ${data.rows.map(row => `<tr>${data.columns.map(col => {
            const v = row[col];
            if (v === null || v === undefined) return '<td class="text-muted" data-label="">—</td>';
            const str = String(v);
            const display = str.length > 80 ? str.slice(0, 80) + '…' : str;
            return `<td class="mono-cell" data-label="${escHtml(col)}" title="${escHtml(str)}">${escHtml(display)}</td>`;
          }).join('')}</tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="flex justify-between items-center mt-1 text-secondary" style="font-size:.8rem">
      <span>${fmt(data.totalRows)} rows · Page ${data.page}/${data.totalPages || 1}</span>
      <div class="pagination">
        <button class="page-btn" id="db-page-prev" ${page <= 1 ? 'disabled' : ''}><i data-lucide="chevron-left" class="icon-sm"></i></button>
        <button class="page-btn active">${page}</button>
        <button class="page-btn" id="db-page-next" ${page >= data.totalPages ? 'disabled' : ''}><i data-lucide="chevron-right" class="icon-sm"></i></button>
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
};

async function renderOwnerSystem() {
  setLoading();
  const data = await api('/api/system/stats');
  if (!data) return;

  const stats = data.systemStats || {};
  const models = data.modelPerf || [];
  const keys = data.keys || {};
  const ver = data.version || {};
  const rt = data.runtime || {};
  const verDate = ver.timestamp ? new Date(ver.timestamp).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null;

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <div class="page-header-title">System Stats</div>
        <p class="page-header-sub">Runtime environment, running code version, AI model performance, and API key pool health.</p>
      </div>
    </div>
    <div class="card mb-2">
      <div class="card-title mb-2">Running Version</div>
      ${ver.source === 'git' ? `
        <div class="row-divider" style="font-size:.85rem">
          <span class="text-secondary font-mono">commit</span>
          <strong class="font-mono" title="${escHtml(ver.hash || '')}">${escHtml(ver.short || '')}</strong>
        </div>
        <div class="row-divider" style="font-size:.85rem">
          <span class="text-secondary font-mono">committed</span>
          <strong>${escHtml(verDate || ver.date || '')}</strong>
        </div>
        ${ver.branch ? `
        <div class="row-divider" style="font-size:.85rem">
          <span class="text-secondary font-mono">branch</span>
          <strong class="font-mono">${escHtml(ver.branch)}</strong>
        </div>` : ''}
        ${ver.subject ? `
        <div class="row-divider" style="font-size:.85rem">
          <span class="text-secondary font-mono">message</span>
          <strong>${escHtml(ver.subject)}</strong>
        </div>` : ''}
      ` : '<div class="text-muted">Version info unavailable (no git checkout on this host).</div>'}
    </div>
    <div class="grid-4 mb-2">
      <div class="stat-card">
        <div class="stat-label">Node Version</div>
        <div class="stat-value stat-value-md">${data.nodeVersion}</div>
      </div>
      <div class="stat-card green">
        <div class="stat-label">Platform</div>
        <div class="stat-value stat-value-md">${data.platform} / ${data.arch}</div>
      </div>
      <div class="stat-card cyan">
        <div class="stat-label">API Keys (Active)</div>
        <div class="stat-value">${keys.active}/${keys.total}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Database Backend</div>
        <div class="stat-value stat-value-sm">${rt.dbMode === 'sqlite' ? 'SQLite + GitHub' : escHtml(rt.dbMode || 'SQLite + GitHub')}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Uptime</div>
        <div class="stat-value stat-value-md">${rt.uptimeSec != null ? fmtUptime(rt.uptimeSec) : '—'}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Memory (heap)</div>
        <div class="stat-value stat-value-md">${rt.heapUsedMB != null ? fmt(rt.heapUsedMB) + ' MB' : '—'}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Environment</div>
        <div class="stat-value stat-value-md">${escHtml(rt.env || '—')}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Host</div>
        <div class="stat-value stat-value-sm">${escHtml(data.hostname || '—')}</div>
      </div>
    </div>

    <div class="grid-2 mb-2">
      <div class="card">
        <div class="card-title mb-2">System Stats</div>
        ${Object.entries(stats).map(([k, v]) => `
          <div class="row-divider" style="font-size:.85rem">
            <span class="text-secondary font-mono">${k}</span>
            <strong>${v}</strong>
          </div>
        `).join('') || '<div class="text-muted">No system stats</div>'}
      </div>
      <div class="card">
        <div class="card-title mb-2">AI Model Performance</div>
        ${models.slice(0, 8).map(m => `
          <div class="flex justify-between items-center mb-1">
            <span class="truncate text-secondary font-mono" style="font-size:.75rem;max-width:160px">${escHtml(m.model_name)}</span>
            <div class="flex items-center gap-1">
              <div class="progress-bar-wrap" style="width:60px">
                <div class="progress-bar green" style="width:${Math.min(100, m.score).toFixed(0)}%"></div>
              </div>
              <span class="text-muted" style="font-size:.75rem;width:40px;text-align:right">${m.score?.toFixed(0)}%</span>
            </div>
          </div>
        `).join('') || '<div class="text-muted">No model data</div>'}
      </div>
    </div>

    <div class="card">
      <div class="card-title mb-2">Contributed API Keys (${keys.total})</div>
      <p class="text-secondary text-sm">Manage the key pool — review contributors, revoke or restore keys — on the <button class="btn btn-secondary btn-sm" data-click="owner.navigate" data-page="owner-keys">Contributed Keys</button> page.</p>
    </div>
  `;
}



window.renderOwnerControls = renderOwnerControls;

async function renderOwnerControls() {
  setLoading();
  const status = await api('/api/bot/status');
  if (!status) return;

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <div class="page-header-title">Bot Controls</div>
        <p class="page-header-sub">Control bot presence, system maintenance, and cluster hosting. All actions take effect immediately and cannot be undone.</p>
      </div>
    </div>

    <div class="section-header mt-2">
      <div class="section-title">Cluster & Hosting</div>
    </div>
    <div class="card mb-3">
      <div class="card-title mb-2" style="display:flex; justify-content:space-between; align-items:center;">
        <div><i data-lucide="server"></i> Multi-Node Cluster & Render Telemetry</div>
        <button class="btn btn-sm btn-secondary" data-click="owner.refresh-controls"><i data-lucide="refresh-cw" class="icon-sm"></i> Refresh Cluster</button>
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
                      <button class="btn btn-xs btn-outline-accent" data-click="owner.wake-node" data-node-id="${escHtml(n.id)}"><i data-lucide="zap" class="icon-xs"></i> Wake</button>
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

    <div class="section-header mt-4">
      <div class="section-title">Bot Operations</div>
    </div>
    <div class="grid-2">

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="bot"></i> Bot Presence</div>
        <div class="form-group">
          <label class="form-label">Status</label>
          <select class="form-control" id="ctrl-status-type">
            <option value="online">Online</option>
            <option value="idle">Idle</option>
            <option value="dnd">Do Not Disturb</option>
            <option value="invisible">Invisible</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Activity Text</label>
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

    <div class="section-header mt-4">
      <div class="section-title">State & Communications</div>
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

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="settings"></i> System Actions</div>
        <div class="action-stack">
          <button class="btn btn-outline-purple" data-click="owner.bump-cache"><i data-lucide="zap" class="icon-sm"></i>Bump Web Version (Clear All Page Caches)</button>
          <button class="btn btn-outline-accent" data-click="owner.confirm-update"><i data-lucide="download" class="icon-sm"></i> Force Sync & Update</button>
          <button class="btn btn-outline-danger" data-click="owner.audit-deps" title="Read-only report — nothing is changed. Upgrades are a deliberate deploy-time decision."><i data-lucide="shield-alert" class="icon-sm"></i> Audit Dependencies (report only)</button>
          <button class="btn btn-secondary" data-click="owner.reload-commands"><i data-lucide="refresh-cw" class="icon-sm"></i> Reload Commands</button>
          <button class="btn btn-secondary" data-click="owner.reload-config"><i data-lucide="file-json" class="icon-sm"></i> Reload Config</button>
          <button class="btn btn-outline-accent" data-click="owner.github-sync">
            <i data-lucide="cloud-upload" class="icon-sm"></i> Sync to GitHub Database
          </button>
          <button class="btn btn-outline-purple" data-click="owner.github-restore">
            <i data-lucide="refresh-ccw" class="icon-sm"></i> Restore from GitHub Database
          </button>
          <a href="/api/bot/control/download-backup" class="btn btn-secondary" data-click="owner.download-backup">
            <i data-lucide="cloud-download" class="icon-sm"></i> Download DB Backup (.zip)
          </a>
        </div>
      </div>
    </div>

    <div class="section-header mt-4">
      <div class="section-title">Data & Persistence</div>
    </div>
    <div class="grid-2">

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
          <i data-lucide="cloud-upload" class="icon-sm"></i> Trigger Manual GitHub Sync
        </button>
      </div>

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="wrench"></i> Maintenance Mode</div>
        <p class="text-secondary mb-2 text-sm">When enabled, all Discord commands are blocked. Only the bot owner can still use commands.</p>
        <div class="flex items-center gap-2 mb-2">
          <span>Status:</span>
          <span class="badge badge-lg ${status.maintenanceMode ? 'badge-red' : 'badge-green'}">
            ${status.maintenanceMode ? 'MAINTENANCE ON' : 'MAINTENANCE OFF'}
          </span>
        </div>
        <button class="btn ${status.maintenanceMode ? 'btn-danger' : 'btn-success'} w-full" data-click="owner.toggle-maintenance" data-enabled="${status.maintenanceMode ? 'true' : 'false'}">
          ${status.maintenanceMode ? '<i data-lucide="x" class="icon-sm"></i> Disable Maintenance Mode' : '<i data-lucide="check" class="icon-sm"></i> Enable Maintenance Mode'}
        </button>
        <hr class="divider mt-2" />
        <div class="card-title mb-1 mt-1 text-danger"><i data-lucide="alert-octagon"></i> Danger Zone</div>
        <button class="btn btn-danger w-full" data-click="owner.confirm-restart"><i data-lucide="power" class="icon-sm"></i> Restart Bot Process</button>
      </div>
    </div>

    <div class="section-header mt-4">
      <div class="section-title">Website &amp; Ads</div>
    </div>
    <div class="card mb-3">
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
  `;
  initIcons();
}

window.botControl = async function(action, body = {}) {
  const result = await api(`/api/bot/control/${action}`, {
    method: 'POST',
    body: JSON.stringify(body)
  });


  if (result?.success) toast(result.message, 'success');
};

window.toggleBotSilence = async function() {
  const st = await api('/api/bot/status');
  const enabling = !st?.silentMode;
  if (enabling) {
    if (!(await showConfirmDialog('Silence the bot? NO Discord messages (announcements, DMs, replies, roster posts) will be sent until you resume. The bot keeps running internally.'))) return;
  }
  const result = await api('/api/bot/control/silent', {
    method: 'POST',
    body: JSON.stringify({ enable: enabling })
  });
  if (result?.success) {
    toast(result.message, 'success');
    renderOwnerControls();
  }
};



window.confirmRestart = async function() {
  if (!(await showConfirmDialog('Are you sure you want to restart the bot process? It will be offline for ~5 seconds.'))) return;
  botControl('restart');
};

window.confirmUpdate = async function() {
  if (!(await showConfirmDialog('Force sync & update? This discards any local code changes (git reset --hard), pulls the latest main, reinstalls dependencies, and restarts the bot. It will be offline for a minute or more.'))) return;
  botControl('update-bot');
};

window.bumpWebCacheVersion = async function() {
  if (!(await showConfirmDialog('Are you sure you want to bump the Website Cache Version? All connected user browser tabs across the ENTIRE website will automatically hard-reload fresh code & clear stale browser caches.'))) return;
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
  if (!data) return;

  const keys = data.keys || [];
  await resolveUserNames(keys.map(k => k.owner_id).filter(Boolean));

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <div class="page-header-title">Contributed API Keys</div>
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

window.adminClearVacation = async function(targetUserId, guildId) {
  if (!targetUserId) { toast('User not found.', 'error'); return; }
  if (!(await showConfirmDialog("Force-clear this member's vacation/leave status?"))) return;
  const gId = guildId || State.currentGuildId;
  const res = await api(`/api/guild/${gId}/vacation/clear`, {
    method: 'POST',
    body: JSON.stringify({ targetUserId })
  });
  if (res && res.success) { toast('Vacation cleared.', 'success'); renderGuildMembers(); }
};


window.ownerRevokeKey = async function(keyId) {
  if (!(await showConfirmDialog('Revoke this API key? The contributor loses model selection access.'))) return;
  const res = await api(`/api/owner/keys/${keyId}/revoke`, { method: 'POST' });
  if (res && res.success) { toast('Key revoked.', 'success'); renderOwnerKeys(); }
};

window.ownerRestoreKey = async function(keyId) {
  const res = await api(`/api/owner/keys/${keyId}/restore`, { method: 'POST' });
  if (res && res.success) { toast('Key restored.', 'success'); renderOwnerKeys(); }
};

window.toggleMaintenance = async function(currentlyEnabled) {
  const enable = !currentlyEnabled;
  if (!(await showConfirmDialog(enable
    ? 'Enable maintenance mode? All bot commands will be blocked for non-owners.'
    : 'Disable maintenance mode? Commands will be restored for everyone.'))) return;
  const result = await api('/api/bot/control/maintenance', {
    method: 'POST',
    body: JSON.stringify({ enable })
  });
  if (result && result.success) {
    toast(result.message, 'success');
    renderOwnerControls();
  }
};

window.toggleWebsiteAds = async function(currentlyEnabled) {
  const enable = !currentlyEnabled;
  if (!(await showConfirmDialog(enable
    ? 'Enable Google AdSense across all public & content website pages? Chat, admin tabs, and native apps stay excluded.'
    : 'Disable website ads across the entire website?'))) return;
  const result = await api('/api/bot/control/ads', {
    method: 'POST',
    body: JSON.stringify({ enable })
  });
  if (result && result.success) {
    State.adsEnabled = enable;
    syncRouteAdsState({ baseRoute: State.currentPage, adsEnabled: enable });
    toast(result.message, 'success');
    renderOwnerControls();
  }
};

window.triggerGithubSync = async function() {
  toast('Syncing database tables to GitHub...', 'info');
  const res = await api('/api/bot/control/github-sync', {
    method: 'POST',
    body: JSON.stringify({ action: 'github-sync' })
  });
  if (res && res.success) {
    toast(res.message || 'GitHub sync completed', 'success');
    renderOwnerControls();
  } else {
    toast(res?.error || 'GitHub sync failed', 'error');
  }
};

window.triggerGithubRestore = async function() {
  if (!(await showConfirmDialog('Restore database from GitHub? This will overwrite local SQLite tables with the latest schema and data from your GitHub database repository.'))) return;
  toast('Restoring database from GitHub...', 'info');
  const res = await api('/api/bot/control/github-restore', {
    method: 'POST',
    body: JSON.stringify({ action: 'github-restore' })
  });
  if (res && res.success) {
    toast(res.message || 'Database restored successfully', 'success');
    renderOwnerControls();
  } else {
    toast(res?.error || 'GitHub restore failed', 'error');
  }
};

window.wakeRenderNode = async function(nodeId) {
  try {
    toast('Waking node...', 'info');
    const result = await api(`/api/cluster/wake/${nodeId}`, { method: 'POST' });
    if (result && result.success) {
      toast(result.message || 'Wake ping sent', 'success');
      setTimeout(renderOwnerControls, 1500);
    } else {
      toast(result?.error || 'Failed to wake node', 'error');
    }
  } catch (err) {
    toast(`Error: ${err.message}`, 'error');
  }
};


window.manageRenderNode = async function(nodeId) {
  window.closeNodeManager();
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
  await window.refreshNodeManager(nodeId);
  if (typeof initIcons === 'function') initIcons();
};

window.closeNodeManager = function() {
  document.getElementById('node-manager-overlay')?.remove();
  document.removeEventListener('keydown', window.closeNodeManagerOnEscape);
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
    api(`/api/cluster/nodes/${encodeURIComponent(id)}/details`),
    api(`/api/cluster/nodes/${encodeURIComponent(id)}/logs?minutes=${mins}&limit=200`)
  ]);
  if (!details) { body.innerHTML = '<div class="text-danger">Failed to load node details.</div>'; return; }
  const d = details.details || {};
  const dep = details.lastDeploy || {};
  const logLines = (logs && logs.logs ? logs.logs : [])
    .map(l => `${l.timestamp ? l.timestamp.slice(11, 19) + ' ' : ''}${l.message}`)
    .join('\n');
  body.innerHTML = `
    <div class="grid-2 mb-2" style="font-size:.85rem">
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
    <pre class="node-log-view" style="background:var(--bg-base); border:1px solid var(--border); border-radius:var(--radius); padding:.75rem; max-height:320px; overflow:auto; font-size:.75rem; white-space:pre-wrap; word-break:break-word;">${escHtml(logLines) || 'No log lines in range.'}</pre>`;
};

window.nodePowerAction = async function(nodeId, action) {
  const labels = {
    wake: ['Wake this node (ping, no restart)?', `/api/cluster/wake/${nodeId}`],
    resume: ['Resume this node (unsuspend, starts serving + billing)?', `/api/cluster/resume/${nodeId}`],
    suspend: ['Suspend this node (stops serving immediately)?', `/api/cluster/suspend/${nodeId}`],
    restart: ['Restart this node (brief outage, new deploy of current commit)?', `/api/cluster/restart/${nodeId}`]
  };
  const [prompt, url] = labels[action] || [];
  if (!prompt) return;
  if (!(await showConfirmDialog(prompt))) return;
  toast(`${action} requested...`, 'info');
  const result = await api(url, { method: 'POST' });
  if (result && (result.success || result.result)) {
    toast(result.message || `${action} done.`, 'success');
    setTimeout(() => { window.refreshNodeManager(); renderOwnerControls(); }, 1500);
  } else {
    toast(result?.error || `Failed to ${action} node`, 'error');
  }
};



export { renderOwnerOverview, renderOwnerAnalytics, renderOwnerServers, renderOwnerConsole, renderOwnerDatabase, renderOwnerSystem, renderOwnerControls, renderOwnerKeys };
