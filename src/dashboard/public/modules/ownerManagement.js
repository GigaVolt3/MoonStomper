import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache } from '../core.js';
import { navigate, escHtml, appendLogLine, updateTelemetryDisplay, renderSparkline } from '../app.js';
import { renderUserGame } from './userGame.js';
import { renderGuildMembers } from './guildManagement.js';
import { wikiEscape } from '../wiki/helpers.js';

async function renderOwnerOverview() {
  setLoading();
  const [status, analytics] = await Promise.all([api('/api/bot/status'), api('/api/bot/analytics')]);
  if (!status) { $('page-content').innerHTML = `<div class="card"><p class="text-secondary">⚠️ Failed to load bot status. Check server logs.</p></div>`; return; }
  if (!analytics) { $('page-content').innerHTML = `<div class="card"><p class="text-secondary">⚠️ Failed to load analytics data. Check server logs.</p></div>`; return; }

  $('page-content').innerHTML = `
    <div class="card alert-card mb-2">
      <i data-lucide="shield-alert" class="text-accent"></i>
      <div>
        <div class="alert-title">Bot Owner Dashboard</div>
        <div class="alert-desc">You have full system access. All actions take effect immediately.</div>
      </div>
    </div>

    <div class="card hero-card mb-2">
      <img src="${status.botUser.avatar}" class="hero-avatar" alt="Bot" />
      <div class="hero-info">
        <div class="hero-title">${status.botUser.username}</div>
        <div class="hero-subtitle">${status.environment} &middot; ${status.hosting} &middot; v${status.version}</div>
        <div class="hero-badges">
          ${badge('<i data-lucide="check-circle" class="badge-icon"></i> Online', 'green')}
          ${badge(`<i data-lucide="database" class="badge-icon"></i> DB: ${status.dbMode?.toUpperCase() || 'TURSO'}`, 'blue')}
          ${badge(`<i data-lucide="zap" class="badge-icon"></i> ${status.state || 'ACTIVE'}`, 'purple')}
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
      <button class="btn btn-primary" onclick="navigate('owner-console')"><i data-lucide="terminal"></i> Live Console</button>
      <button class="btn btn-secondary" onclick="navigate('owner-analytics')"><i data-lucide="bar-chart-2"></i> Analytics</button>
      <button class="btn btn-secondary" onclick="navigate('owner-servers')"><i data-lucide="castle"></i> All Servers</button>
      <button class="btn btn-secondary" onclick="navigate('owner-controls')"><i data-lucide="sliders"></i> Controls</button>
    </div>
  `;
  if (window.lucide) lucide.createIcons();
}

async function renderOwnerAnalytics() {
  setLoading();
  const data = await api('/api/bot/analytics');
  if (!data) { $('page-content').innerHTML = `<div class="card"><p class="text-secondary">⚠️ Failed to load analytics. Check server logs for errors in <code>/api/bot/analytics</code>.</p></div>`; return; }

  const maxTotal = Math.max(...(data.failuresHistory || []).map(d => d.total), 1);

  $('page-content').innerHTML = `
    <div class="section-header">
      <div class="section-title">Command Analytics</div>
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
              <div class="bar-tip">${d.label}: ${d.total} total, ${d.fails} failed</div>
            </div>
          `).join('')}
        </div>
        <div class="flex justify-between mt-1" style="font-size:.7rem;color:var(--text-muted)">
          ${(data.failuresHistory || []).map(d => `<span>${d.label.split(' ')[1]}</span>`).join('')}
        </div>
      </div>
      <div class="card">
        <div class="card-title mb-2"><i data-lucide="award"></i> Top Users (Global)</div>
        ${(data.topUsers || []).slice(0, 8).map((u, i) => `
          <div class="flex justify-between items-center mb-1">
            <div class="flex items-center gap-1">
              <span style="color:var(--text-muted);font-size:.8rem;width:16px">#${i+1}</span>
              <span class="truncate" style="max-width:150px">${u.username}</span>
            </div>
            <div class="flex items-center gap-2"><span class="text-muted font-mono" style="font-size:.75rem">${ago(u.lastUsed)}</span><strong>${fmt(u.count)}</strong></div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-title mb-2"><i data-lucide="zap"></i> Top Commands (Global)</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Command</th><th>Uses</th><th>Avg Time</th><th>Success</th><th>Progress</th></tr></thead>
          <tbody>
            ${(data.mostUsed || []).map(c => `
              <tr>
                <td class="mono">/${c.command_name}</td>
                <td>${fmt(c.count)}</td>
                <td class="mono">${(c.avgTime || 0).toFixed(0)}ms</td>
                <td>${(c.successRate||100).toFixed(1)}%</td>
                <td><div class="progress-bar-wrap" style="width:80px"><div class="progress-bar ${c.successRate >= 90 ? 'green' : c.successRate >= 70 ? '' : 'red'}" style="width:${c.successRate?.toFixed(0)||100}%"></div></div></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      </div>
    </div>
  `;
  if (window.lucide) lucide.createIcons();
}

async function renderOwnerServers() {
  setLoading();
  const servers = await api('/api/servers');
  if (!servers) return;

  $('page-content').innerHTML = `
    <div class="section-header mb-4">
      <div><div class="section-title"><i data-lucide="server" style="vertical-align: middle; margin-right: 8px;"></i> All Servers</div><div class="section-sub">${servers.length} server${servers.length !== 1 ? 's' : ''} registered</div></div>
    </div>
    <div class="grid-auto" id="servers-grid"></div>
  `;

  const grid = document.getElementById('servers-grid');
  for (const g of servers) {
    const card = el('div', 'guild-card');
    const mods = g.modules || {};
    card.innerHTML = `
      <div class="guild-card-header">
        ${g.icon ? `<img src="${g.icon}" class="guild-icon" alt="${g.name}" />` : `<div class="guild-icon" style="display:flex;align-items:center;justify-content:center;color:var(--text-muted)"><i data-lucide="server"></i></div>`}
        <div style="flex:1;min-width:0">
          <div class="guild-name truncate">${g.name}</div>
          <div class="guild-meta">${fmt(g.memberCount)} members</div>
        </div>
        ${badge(g.status, g.status === 'approved' ? 'green' : g.status === 'pending' ? 'yellow' : 'red')}
      </div>
      <div class="flex flex-wrap gap-1">
        ${Object.entries(mods).filter(([,v])=>v).map(([k]) => badge(k, 'blue')).join('') || badge('no modules', 'gray')}
      </div>
    `;
    card.addEventListener('click', () => {
      State.currentGuildId = g.id;
      navigate('guild-overview');
    });
    grid.appendChild(card);
  }
  if (window.lucide) lucide.createIcons();
}

function renderOwnerConsole() {
  $('page-content').innerHTML = `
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
        <div class="gauge-label">Game DB Latency</div>
        <div class="gauge-value" id="tele-db-game">—</div>
      </div>
      <div class="gauge-card">
        <div class="gauge-label">Uptime</div>
        <div class="gauge-value" id="tele-uptime">—</div>
      </div>
    </div>

    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px;">
      <div class="card" style="display: flex; flex-direction: column;">
        <div class="card-header">
          <div class="card-title"><i data-lucide="terminal"></i> Live Console</div>
          <div class="flex gap-1">
            <button class="btn btn-secondary btn-sm" onclick="clearConsole()"><i data-lucide="trash-2" style="width:14px;height:14px"></i> Clear</button>
            <button class="btn btn-secondary btn-sm" id="autoscroll-btn" onclick="toggleAutoscroll()"><i data-lucide="arrow-down-to-line" style="width:14px;height:14px"></i> Autoscroll: ON</button>
          </div>
        </div>
        <div class="log-block" id="live-log-box" style="flex: 1; min-height: 400px; height: 400px; overflow-y: auto;"></div>
      </div>
      
      <div class="card" style="display: flex; flex-direction: column;">
        <div class="card-header">
          <div class="card-title"><i data-lucide="terminal-square"></i> Interactive Terminal</div>
          <div class="flex gap-1">
            <button class="btn btn-secondary btn-sm" onclick="clearInteractiveTerminal()"><i data-lucide="trash-2" style="width:14px;height:14px"></i> Clear</button>
          </div>
        </div>
        <div class="log-block" id="interactive-log-box" style="flex: 1; min-height: 350px; height: 350px; overflow-y: auto;"></div>
        <div class="console-input-wrap" style="display: flex; gap: 8px; padding: 12px; border-top: 1px solid var(--border-color); background: var(--bg-lighter); border-bottom-left-radius: var(--radius); border-bottom-right-radius: var(--radius);">
          <input type="text" id="console-cmd-input" class="input" style="flex: 1; font-family: monospace;" placeholder="Enter terminal command..." onkeypress="if(event.key === 'Enter') executeConsoleCommand()">
          <button class="btn btn-primary" onclick="executeConsoleCommand()">Run</button>
        </div>
      </div>
    </div>
  `;

  // Populate from history
  const box = document.getElementById('live-log-box');
  const history = State.logHistory || [];
  for (const entry of history.slice(-200)) appendLogLine(entry);

  // Apply current telemetry
  if (State.lastTelemetry) updateTelemetryDisplay(State.lastTelemetry);
  if (State.perfHistory.cpu.length) {
    renderSparkline('spark-cpu', State.perfHistory.cpu, 'accent');
    renderSparkline('spark-ram', State.perfHistory.ram, 'green');
  }
  if (window.lucide) lucide.createIcons();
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
      ? '<i data-lucide="arrow-down-to-line" style="width:14px;height:14px"></i> Autoscroll: ON' 
      : '<i data-lucide="pause" style="width:14px;height:14px"></i> Autoscroll: OFF';
    if (window.lucide) lucide.createIcons();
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
  if (box) {
    box.innerHTML += `<div style="color: var(--accent); margin-bottom: 4px;">> ${wikiEscape(command)}</div>`;
    box.scrollTop = box.scrollHeight;
  }
  
  try {
    const res = await api('/api/owner/console/exec', {
      method: 'POST',
      body: JSON.stringify({ command })
    });
    
    if (res.error) {
      if (box) box.innerHTML += `<div style="color: #ef4444; margin-bottom: 8px;">${wikiEscape(res.error)}</div>`;
    } else {
      if (box && res.stdout) box.innerHTML += `<div style="color: var(--text-primary); margin-bottom: 8px; white-space: pre-wrap; font-family: monospace;">${wikiEscape(res.stdout)}</div>`;
      if (box && res.stderr) box.innerHTML += `<div style="color: #ef4444; margin-bottom: 8px; white-space: pre-wrap; font-family: monospace;">${wikiEscape(res.stderr)}</div>`;
    }
    if (box) box.scrollTop = box.scrollHeight;
  } catch (err) {
    if (box) box.innerHTML += `<div style="color: #ef4444; margin-bottom: 8px;">${wikiEscape(err.message)}</div>`;
    if (box) box.scrollTop = box.scrollHeight;
  }
};

async function renderOwnerDatabase() {
  setLoading();
  const stats = await api('/api/database/stats');
  if (!stats) return;

  const { memory, game } = stats;
  const dbType = State.dbBrowser.dbType;
  const tables = dbType === 'game' ? game.tables : memory.tables;

  $('page-content').innerHTML = `
    <div class="grid-2 mb-2">
      <div class="stat-card">
        <div class="stat-label">Memory DB Size</div>
        <div class="stat-value">${memory.sizeLabel || fmtBytes(memory.size)}</div>
        <div class="stat-sub">${memory.tables.length} tables</div>
      </div>
      <div class="stat-card purple">
        <div class="stat-label">Game DB Size</div>
        <div class="stat-value">${game.sizeLabel || fmtBytes(game.size)}</div>
        <div class="stat-sub">${game.tables.length} tables</div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title"><i data-lucide="database"></i> Database Explorer</div>
        <div class="flex gap-1">
          <button class="btn ${dbType === 'memory' ? 'btn-primary' : 'btn-secondary'} btn-sm" onclick="switchDb('memory')">Memory DB</button>
          <button class="btn ${dbType === 'game' ? 'btn-primary' : 'btn-secondary'} btn-sm" onclick="switchDb('game')">Game DB</button>
        </div>
      </div>
      <div class="db-browser-layout" style="display:flex;gap:1.5rem;margin-top:1rem">
        <div class="db-browser-sidebar" style="width:240px;flex-shrink:0">
          <div class="db-table-list" id="table-list">
            ${tables.map(t => `<div class="db-table-item ${t === State.dbBrowser.table ? 'active' : ''}" onclick="loadTable('${t}')"><i data-lucide="table" style="width:14px;height:14px;margin-right:6px;vertical-align:middle;"></i>${t}</div>`).join('')}
          </div>
        </div>
        <div class="db-browser-view" style="flex:1;min-width:0" id="table-view">
          <div class="empty-state"><i data-lucide="database" class="empty-icon" style="width:48px;height:48px;margin-bottom:1rem;color:var(--text-muted);"></i><div class="empty-title" style="color:var(--text-secondary);font-size:1.1rem;">Select a table</div></div>
        </div>
      </div>
    </div>
  `;
  if (window.lucide) lucide.createIcons();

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
  view.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div></div>';

  const search = document.getElementById('db-search')?.value || '';
  const data = await api(`/api/database/tables/${State.dbBrowser.dbType}/${tableName}?page=${page}&limit=15${search ? '&search=' + encodeURIComponent(search) : ''}`);
  if (!data) return;

  view.innerHTML = `
    <div class="db-table-toolbar flex gap-1 mb-2">
      <div style="position:relative;flex:1;max-width:300px;">
        <i data-lucide="search" style="position:absolute;left:10px;top:50%;transform:translateY(-50%);width:16px;height:16px;color:var(--text-muted)"></i>
        <input class="form-control" id="db-search" placeholder="Search rows..." style="padding-left:36px;" onkeydown="if(event.key==='Enter')loadTable('${tableName}',1)" value="${escHtml(search)}" />
      </div>
      <button class="btn btn-secondary btn-sm" onclick="loadTable('${tableName}',1)">Search</button>
      <div style="flex:1"></div>
      <a href="/api/database/export/${State.dbBrowser.dbType}/${tableName}?format=json" class="btn btn-secondary btn-sm" download><i data-lucide="download" style="width:14px;height:14px"></i> JSON</a>
      <a href="/api/database/export/${State.dbBrowser.dbType}/${tableName}?format=csv" class="btn btn-secondary btn-sm" download><i data-lucide="download" style="width:14px;height:14px"></i> CSV</a>
    </div>
    <div class="table-wrap" style="overflow-x: auto;">
      <table>
        <thead><tr>${data.columns.map(c => `<th>${c}</th>`).join('')}</tr></thead>
        <tbody>
          ${data.rows.map(row => `<tr>${data.columns.map(col => {
            const v = row[col];
            if (v === null || v === undefined) return '<td class="text-muted">—</td>';
            const str = String(v);
            const display = str.length > 80 ? str.slice(0, 80) + '…' : str;
            return `<td class="mono" style="font-size:.75rem;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(str)}">${escHtml(display)}</td>`;
          }).join('')}</tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="flex justify-between items-center mt-1" style="font-size:.8rem;color:var(--text-secondary)">
      <span>${fmt(data.totalRows)} rows · Page ${data.page}/${data.totalPages || 1}</span>
      <div class="pagination">
        <button class="page-btn" ${page <= 1 ? 'disabled' : ''} onclick="loadTable('${tableName}', ${page-1})"><i data-lucide="chevron-left" style="width:16px;height:16px"></i></button>
        <button class="page-btn active">${page}</button>
        <button class="page-btn" ${page >= data.totalPages ? 'disabled' : ''} onclick="loadTable('${tableName}', ${page+1})"><i data-lucide="chevron-right" style="width:16px;height:16px"></i></button>
      </div>
    </div>
  `;
  if (window.lucide) lucide.createIcons();
};

async function renderOwnerSystem() {
  setLoading();
  const data = await api('/api/system/stats');
  if (!data) return;

  const stats = data.systemStats || {};
  const models = data.modelPerf || [];
  const keys = data.keys || {};

  $('page-content').innerHTML = `
    <div class="grid-4 mb-2">
      <div class="stat-card">
        <div class="stat-label">Node Version</div>
        <div class="stat-value" style="font-size:1.1rem">${data.nodeVersion}</div>
      </div>
      <div class="stat-card green">
        <div class="stat-label">Platform</div>
        <div class="stat-value" style="font-size:1.1rem">${data.platform} / ${data.arch}</div>
      </div>
      <div class="stat-card cyan">
        <div class="stat-label">API Keys (Active)</div>
        <div class="stat-value">${keys.active}/${keys.total}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">DB Mode</div>
        <div class="stat-value" style="font-size:1rem">${stats.turso_db_mode || 'turso'}</div>
      </div>
    </div>

    <div class="grid-2 mb-2">
      <div class="card">
        <div class="card-title mb-2">⚙️ System Stats</div>
        ${Object.entries(stats).map(([k, v]) => `
          <div class="flex justify-between mb-1" style="font-size:.85rem;border-bottom:1px solid var(--border);padding-bottom:.5rem">
            <span class="text-secondary font-mono">${k}</span>
            <strong>${v}</strong>
          </div>
        `).join('') || '<div class="text-muted">No system stats</div>'}
      </div>
      <div class="card">
        <div class="card-title mb-2">🤖 AI Model Performance</div>
        ${models.slice(0, 8).map(m => `
          <div class="flex justify-between items-center mb-1">
            <span class="truncate text-secondary font-mono" style="font-size:.75rem;max-width:160px">${m.model_name}</span>
            <div class="flex items-center gap-1">
              <div class="progress-bar-wrap" style="width:60px">
                <div class="progress-bar green" style="width:${Math.min(100, m.score).toFixed(0)}%"></div>
              </div>
              <span style="font-size:.75rem;width:40px;text-align:right">${m.score?.toFixed(0)}%</span>
            </div>
          </div>
        `).join('') || '<div class="text-muted">No model data</div>'}
      </div>
    </div>

    <div class="card">
      <div class="card-title mb-2">🔑 Contributed API Keys (${keys.total})</div>
      ${keys.list?.length === 0 ? '<div class="empty-state"><div class="empty-icon">🔑</div><div class="empty-title">No keys contributed</div></div>' : `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Contributor</th><th>Provider</th><th>Status</th><th>Requests Helped</th><th>Tokens</th><th>Added</th></tr></thead>
          <tbody>
            ${(keys.list || []).map(k => `
              <tr>
                <td>${k.owner_username || '—'}</td>
                <td>${k.provider}</td>
                <td>${badge(k.status, k.status === 'active' ? 'green' : 'red')}</td>
                <td>${fmt(k.requests_helped)}</td>
                <td>${fmt(k.tokens_contributed)}</td>
                <td class="text-secondary">${ago(k.added_at)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      `}
    </div>
  `;
}

async function renderOwnerControls() {
  setLoading();
  const status = await api('/api/bot/status');
  if (!status) return;

  $('page-content').innerHTML = `
    <div class="card alert-card mb-2" style="background:var(--yellow-bg);border-color:rgba(245,158,11,0.2);">
      <i data-lucide="alert-triangle" style="color:var(--yellow)"></i>
      <div>
        <div class="alert-title" style="color:var(--yellow)">Warning</div>
        <div class="alert-desc" style="color:var(--yellow)">All actions below take effect immediately and cannot be undone.</div>
      </div>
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
        <button class="btn btn-primary w-full" onclick="botControl('status', {statusType: document.getElementById('ctrl-status-type').value, activityText: document.getElementById('ctrl-activity').value})"><i data-lucide="refresh-cw" style="width:14px;height:14px"></i> Update Presence</button>
      </div>

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="megaphone"></i> Global Announcement</div>
        <div class="form-group">
          <label class="form-label">Message</label>
          <textarea class="form-control" id="ctrl-announce" rows="4" placeholder="Announce to all approved servers..."></textarea>
        </div>
        <button class="btn btn-primary w-full" onclick="botControl('announcement', {messageText: document.getElementById('ctrl-announce').value})"><i data-lucide="send" style="width:14px;height:14px"></i> Send Announcement</button>
      </div>

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="settings"></i> System Actions</div>
        <div style="display:flex;flex-direction:column;gap:.5rem">
          <button class="btn btn-secondary" onclick="botControl('update-bot')" style="border: 1px solid var(--accent); color: var(--accent)"><i data-lucide="download" style="width:14px;height:14px"></i> Force Sync & Update</button>
          <button class="btn btn-secondary" onclick="botControl('npm-audit-fix')" style="border: 1px solid var(--error); color: var(--error)"><i data-lucide="shield-alert" style="width:14px;height:14px"></i> Audit & Fix Dependencies</button>
          <button class="btn btn-secondary" onclick="botControl('reload-commands')"><i data-lucide="refresh-cw" style="width:14px;height:14px"></i> Reload Commands</button>
          <button class="btn btn-secondary" onclick="botControl('reload-config')"><i data-lucide="file-json" style="width:14px;height:14px"></i> Reload Config</button>
          <button class="btn btn-secondary" onclick="botControl('clear-cache')"><i data-lucide="trash-2" style="width:14px;height:14px"></i> Clear Cache</button>
          <button class="btn btn-secondary" ${status.standaloneTursoMode ? 'disabled style="opacity:0.5;cursor:not-allowed"' : ''} onclick="botControl('backup')">
            <i data-lucide="cloud-upload" style="width:14px;height:14px"></i> Sync to Turso${status.standaloneTursoMode ? ' (Disabled)' : ''}
          </button>
          <button class="btn btn-secondary" ${status.standaloneTursoMode ? 'disabled style="opacity:0.5;cursor:not-allowed"' : ''} onclick="botControl('toggle-db-mode')">
            <i data-lucide="shuffle" style="width:14px;height:14px"></i> Toggle DB Mode (Current: ${status.dbMode})${status.standaloneTursoMode ? ' (Disabled)' : ''}
          </button>
          ${status.standaloneTursoMode ? `
            <button class="btn btn-secondary" disabled style="opacity:0.5;cursor:not-allowed"><i data-lucide="cloud-download" style="width:14px;height:14px"></i> Download DB Backup (Disabled)</button>
          ` : `
            <a href="/api/bot/control/download-backup" class="btn btn-secondary" onclick="fetch('/api/bot/control/download-backup',{method:'POST'}).catch(()=>{})"><i data-lucide="cloud-download" style="width:14px;height:14px"></i> Download DB Backup</a>
          `}
        </div>
      </div>

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="flask-conical"></i> Experimental Settings</div>
        <p class="text-secondary mb-2" style="font-size:.875rem">
          Toggle experimental features under active evaluation.
        </p>
        <div class="flex items-center justify-between mb-2" style="padding:.5rem 0; border-bottom:1px solid var(--border)">
          <div style="display:flex;flex-direction:column">
            <span style="font-weight:bold;font-size:.9rem">Standalone Turso Mode</span>
            <span class="text-secondary" style="font-size:.75rem;max-width:225px">
              Queries Turso directly. Completely disables all local replica synchronization and heartbeat failover intervals.
            </span>
          </div>
          <span class="badge ${status.standaloneTursoMode ? 'badge-purple' : 'badge-gray'}" style="font-size:.85rem;padding:.3rem .75rem">
            ${status.standaloneTursoMode ? 'STANDALONE' : 'REPLICA'}
          </span>
        </div>
        <button class="btn ${status.standaloneTursoMode ? 'btn-danger' : 'btn-success'} w-full" onclick="toggleStandaloneTurso(${status.standaloneTursoMode})">
          ${status.standaloneTursoMode ? '<i data-lucide="x" style="width:14px;height:14px"></i> Disable Standalone Turso' : '<i data-lucide="check" style="width:14px;height:14px"></i> Enable Standalone Turso'}
        </button>
      </div>

      <div class="card">
        <div class="card-title mb-2"><i data-lucide="tool"></i> Maintenance Mode</div>
        <p class="text-secondary mb-2" style="font-size:.875rem">When enabled, all Discord commands are blocked. Only the bot owner can still use commands.</p>
        <div class="flex items-center gap-2 mb-2">
          <span>Status:</span>
          <span class="badge ${status.maintenanceMode ? 'badge-red' : 'badge-green'}" style="font-size:.85rem;padding:.3rem .75rem">
            ${status.maintenanceMode ? 'MAINTENANCE ON' : 'MAINTENANCE OFF'}
          </span>
        </div>
        <button class="btn ${status.maintenanceMode ? 'btn-danger' : 'btn-success'} w-full" onclick="toggleMaintenance(${status.maintenanceMode})">
          ${status.maintenanceMode ? '<i data-lucide="x" style="width:14px;height:14px"></i> Disable Maintenance Mode' : '<i data-lucide="check" style="width:14px;height:14px"></i> Enable Maintenance Mode'}
        </button>
        <hr class="divider mt-2" />
        <div class="card-title mb-1 mt-1" style="color:var(--red)"><i data-lucide="alert-octagon"></i> Danger Zone</div>
        <button class="btn btn-danger w-full" onclick="confirmRestart()"><i data-lucide="power" style="width:14px;height:14px"></i> Restart Bot Process</button>
      </div>
    </div>
  `;
  if (window.lucide) lucide.createIcons();
}

window.botControl = async function(action, body = {}) {
  const result = await api(`/api/bot/control/${action}`, {
    method: 'POST',
    body: JSON.stringify(body)
  });
  if (result?.success) toast(result.message, 'success');
};

window.confirmRestart = function() {
  if (!confirm('Are you sure you want to restart the bot process? It will be offline for ~5 seconds.')) return;
  botControl('restart');
};

// ── Guild Command Logs ────────────────────────────────────────────────────────
async function renderOwnerKeys() {
  setLoading();
  const data = await api('/api/owner/keys');
  if (!data) return;

  const keys = data.keys || [];
  await resolveUserNames(keys.map(k => k.owner_id).filter(Boolean));

  $('page-content').innerHTML = `
    <div class="section-header mb-2">
      <div>
        <div class="section-title">🗝️ Contributed API Keys</div>
        <div class="section-sub">${keys.length} key${keys.length !== 1 ? 's' : ''} contributed</div>
      </div>
    </div>
    ${keys.length === 0 ? `
      <div class="card">
        <div class="empty-state">
          <div class="empty-icon">🗝️</div>
          <div class="empty-title">No Keys Yet</div>
          <div class="empty-sub">No users have contributed API keys. Contributors unlock model selection in AI Chat.</div>
        </div>
      </div>
    ` : `
    <div class="card" style="overflow-x:auto">
      <table class="data-table">
        <thead>
          <tr><th>Contributor</th><th>Provider</th><th>Key Preview</th><th>Status</th><th>Added</th><th>Actions</th></tr>
        </thead>
        <tbody>
          ${keys.map(k => `
          <tr>
            <td><strong>${escHtml(UserNamesCache[k.owner_id] || k.owner_id)}</strong></td>
            <td>${escHtml(k.provider || 'Groq')}</td>
            <td><code style="font-size:.8rem">${escHtml(k.key_hint || '****...')}</code></td>
            <td>${k.status === 'ACTIVE' ? badge('✅ Active', 'green') : badge('❌ Revoked', 'red')}</td>
            <td style="font-size:.8rem">${ago(k.created_at)}</td>
            <td>
              ${k.status === 'ACTIVE'
                ? `<button class="btn btn-danger btn-sm" onclick="ownerRevokeKey('${k.id}')">🔒 Revoke</button>`
                : `<button class="btn btn-success btn-sm" onclick="ownerRestoreKey('${k.id}')">🔓 Restore</button>`}
            </td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    `}
  `;
}

window.adminClearVacation = async function(targetUserId, guildId) {
  if (!targetUserId) { toast('No user ID found', 'error'); return; }
  if (!confirm("Force-clear this member's vacation/leave status?")) return;
  const gId = guildId || State.currentGuildId;
  const res = await api(`/api/guild/${gId}/vacation/clear`, {
    method: 'POST',
    body: JSON.stringify({ targetUserId })
  });
  if (res && res.success) { toast('Vacation cleared.', 'success'); renderGuildMembers(); }
};

window.switchTownTab = function(tab) {
  State.activeTownTab = tab;
  renderUserGame();
};

window.triggerEquip = async function(itemId, slot) {
  const res = await api('/api/user/game/equip', {
    method: 'POST',
    body: JSON.stringify({ itemId, slot })
  });
  if (res && res.success) {
    toast(res.message, 'success');
    renderUserGame();
  }
};

window.triggerUnequip = async function(slot) {
  const res = await api('/api/user/game/unequip', {
    method: 'POST',
    body: JSON.stringify({ slot })
  });
  if (res && res.success) {
    toast(res.message, 'success');
    renderUserGame();
  }
};

window.triggerShopBuy = async function(item) {
  const res = await api('/api/user/game/shop/buy', {
    method: 'POST',
    body: JSON.stringify({ item })
  });
  if (res && res.success) {
    toast(res.message, 'success');
    renderUserGame();
  }
};

window.triggerCraft = async function(recipe) {
  const res = await api('/api/user/game/craft', {
    method: 'POST',
    body: JSON.stringify({ recipe })
  });
  if (res && res.success) {
    toast(res.message, 'success');
    renderUserGame();
  }
};


window.ownerRevokeKey = async function(keyId) {
  if (!confirm('Revoke this API key? The contributor loses model selection access.')) return;
  const res = await api(`/api/owner/keys/${keyId}/revoke`, { method: 'POST' });
  if (res && res.success) { toast('Key revoked.', 'success'); renderOwnerKeys(); }
};

window.ownerRestoreKey = async function(keyId) {
  const res = await api(`/api/owner/keys/${keyId}/restore`, { method: 'POST' });
  if (res && res.success) { toast('Key restored.', 'success'); renderOwnerKeys(); }
};

window.toggleMaintenance = async function(currentlyEnabled) {
  const enable = !currentlyEnabled;
  if (!confirm(enable
    ? 'Enable maintenance mode? All bot commands will be blocked for non-owners.'
    : 'Disable maintenance mode? Commands will be restored for everyone.')) return;
  const result = await api('/api/bot/control/maintenance', {
    method: 'POST',
    body: JSON.stringify({ enable })
  });
  if (result && result.success) {
    toast(result.message, 'success');
    renderOwnerControls();
  }
};

window.toggleStandaloneTurso = async function(currentlyEnabled) {
  const enable = !currentlyEnabled;
  if (!confirm(enable
    ? 'Enable Standalone Turso Mode? This will query Turso directly, completely disabling local SQLite sync, replication, backups, and local DB dashboard views.'
    : 'Disable Standalone Turso Mode? This will resume local database replica sync, replication intervals, and backup standby failover loops.')) return;
  const result = await api('/api/bot/control/toggle-standalone-turso', {
    method: 'POST',
    body: JSON.stringify({ enable })
  });
  if (result && result.success) {
    toast(result.message, 'success');
    renderOwnerControls();
  }
};


// ── Wiki v2 — Extracted to wiki/ modules ─────────────────────────────────────
export { renderOwnerOverview, renderOwnerAnalytics, renderOwnerServers, renderOwnerConsole, renderOwnerDatabase, renderOwnerSystem, renderOwnerControls, renderOwnerKeys };
