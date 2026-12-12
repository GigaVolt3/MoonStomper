import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache } from '../core.js';
import { navigate, escHtml } from '../app.js';

async function renderUserActivity() {
  setLoading();
  const data = await api('/api/user/commands');
  if (!data) return;

  const { history = [], totals = {}, topCommands = [] } = data;
  const totalCommands = totals.total || 0;
  const successRate = totalCommands ? `${Math.round(totals.successes / totals.total * 100)}%` : '—';

  if (!totalCommands && history.length === 0 && topCommands.length === 0) {
    $('page-content').innerHTML = `
    <div class="card">
      <div class="empty-state"><div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/></svg></div><div class="empty-title">No activity yet — 0 commands run</div><div class="empty-sub">Total Commands: 0 &middot; Success Rate: — &middot; Favorite Command: — (0 uses) &middot; Top 5 Commands: none yet &middot; Recent Activity: none yet</div></div>
    </div>
  `;
    return;
  }

  $('page-content').innerHTML = `
    <div class="grid-4 mb-2">
      <div class="stat-card">
        <div class="stat-label">Total Commands</div>
        <div class="stat-value">${fmt(totals.total || 0)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Success Rate</div>
        <div class="stat-value text-green">${successRate}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Favorite Command</div>
        <div class="stat-value" style="font-size:1.1rem">${escHtml(topCommands[0]?.command_name || '—')}</div>
        <div class="stat-sub">${topCommands[0]?.count || 0} uses</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Top 5 Commands</div>
        <div style="margin-top:.5rem">
          ${topCommands.length === 0 ? '<div class="text-muted" style="font-size:.78rem;">No commands yet</div>' : topCommands.map(c => `
            <div class="flex justify-between" style="font-size:.78rem;margin-bottom:.2rem">
              <span class="text-secondary">${escHtml(c.command_name)}</span>
              <strong>${c.count}</strong>
            </div>
          `).join('')}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">Recent Activity (Last 50)</div>
      ${history.length === 0 ? '<div class="empty-state"><div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/></svg></div><div class="empty-title">No activity yet</div></div>' : `
      <div class="table-wrap mt-1">
        <table>
          <thead><tr><th>Command</th><th>Status</th><th>Time (ms)</th><th>When</th></tr></thead>
          <tbody>
            ${history.map(h => `
              <tr>
                <td class="mono">/${escHtml(h.command_name)}</td>
                <td>${h.success ? badge('Success', 'green') : badge('Failed', 'red')}</td>
                <td class="mono">${h.execution_time}ms</td>
                <td class="text-secondary">${ago(h.timestamp)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      `}
    </div>
  `;
}

export { renderUserActivity };
