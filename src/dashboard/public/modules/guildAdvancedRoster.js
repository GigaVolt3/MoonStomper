import { State, $, fmt, api, toast } from '../core.js';
import { escHtml, navigate } from '../app.js';
import { pageHeader } from '../js/ui-kit.js';
import { weekText, weekRangeText } from '../js/reward-week.js';

const PERIODS = [
  ['weekly', 'This week'],
  ['last_week', 'Last week'],
  ['monthly', 'Monthly'],
  ['overall', 'Overall'],
];

function cell(value, fallback = '—') {
  return value === null || value === undefined || value === '' ? fallback : escHtml(value);
}

// Renders the advanced roster into any container. Used as the Members >
// Roster tab (M4) and by the legacy guild-advanced-roster route, so the
// two never drift. Standalone callers pass the page element.
export async function renderAdvancedRoster(root, { showHeader = true } = {}) {
  const mount = root || $('page-content');
  if (!mount) return;
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  const guildId = State.currentGuildId;
  let period = 'weekly';
  let week = '';
  let includeAll = false;
  let selected = null;
  let lastData = null;
  let weeks = [];

  mount.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading roster…</p></div>';
  const weeksRes = await api(`/api/guilds/${guildId}/activity/weeks`).catch(() => null);
  if (!mount.isConnected) return;
  weeks = (weeksRes?.weeks || []).map((w) => w.week_key);

  async function load() {
    const query = new URLSearchParams({ period, include_all: includeAll ? '1' : '0' });
    if (week && period === 'weekly') query.set('week', week);
    const data = await api(`/api/guilds/${guildId}/activity/roster/advanced?${query.toString()}`);
    if (!mount.isConnected) return;
    if (!data) {
      mount.innerHTML = `<div class="card"><div class="empty-state"><div class="empty-title">Could not load roster</div><div class="empty-sub">The roster did not answer. Check your connection and try again.</div><button class="btn btn-secondary btn-sm" type="button" data-ar-retry>Retry</button></div></div>`;
      mount.querySelectorAll('[data-ar-retry]').forEach((btn) => btn.addEventListener('click', load));
      return;
    }
    lastData = data;
    if (!selected || !data.players.some((p) => p === selected)) selected = data.players[0] || null;
    paint();
  }

  function paint() {
    const data = lastData;
    if (!data) return;
    const stats = data.stats || {};
    const players = data.players || [];
    mount.innerHTML = `
      ${showHeader ? `<div data-ar-header></div>` : ''}
      <div class="card mb-3">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          ${PERIODS.map(([id, label]) => `<button class="btn ${period === id ? 'btn-primary' : 'btn-secondary'} btn-sm" type="button" data-ar-period="${id}">${label}</button>`).join('')}
          <label style="display:inline-flex;align-items:center;gap:6px;margin-left:10px;cursor:pointer;font-size:var(--fs-85);color:var(--text-secondary);">
            <input id="ar-all" type="checkbox" ${includeAll ? 'checked' : ''} />
            <span>Show all names (admin)</span>
          </label>
          ${period === 'weekly' ? `<select id="ar-week" class="input" aria-label="Week" style="max-width:210px;margin-left:auto;">
            ${[...new Set([data.current_week, ...weeks].filter(Boolean))].map((w) => `<option value="${escHtml(w)}"${w === (week || data.current_week) ? ' selected' : ''}>${escHtml(weekText(w, data.current_week))}</option>`).join('')}
          </select>` : `<span class="text-secondary" style="margin-left:auto;font-size:var(--fs-85);">${escHtml((data.weeks || []).length === 1 ? weekRangeText(data.weeks[0]) : `${(data.weeks || []).length} weeks`)}</span>`}
        </div>
      </div>
      <div class="grid-4 mb-3">
        <div class="stat-card"><div class="stat-label">Players</div><div class="stat-value">${fmt(stats.players || 0)}</div></div>
        <div class="stat-card"><div class="stat-label">Registered</div><div class="stat-value text-green">${fmt(stats.registered || 0)}</div></div>
        <div class="stat-card"><div class="stat-label">Unregistered</div><div class="stat-value" style="color:var(--warning)">${fmt(stats.unregistered || 0)}</div></div>
        <div class="stat-card"><div class="stat-label">Weeks</div><div class="stat-value">${fmt(stats.weeks || 0)}</div></div>
      </div>
      <div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;">
      <div class="card" style="padding:0;overflow:hidden;flex:1 1 520px;min-width:0;">
        <div style="overflow:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:var(--fs-86);">
            <thead><tr style="background:var(--bg-raised);color:var(--text-secondary);text-align:left;">
              <th style="padding:10px 12px;">Member</th><th style="padding:10px 12px;">Position</th>
              <th style="padding:10px 12px;">Level</th>
              <th style="padding:10px 12px;">Latest</th><th style="padding:10px 12px;">Avg</th>
              <th style="padding:10px 12px;">Peak</th><th style="padding:10px 12px;">Clears</th>
              <th style="padding:10px 12px;">Weeks</th><th style="padding:10px 12px;">Reg</th><th style="padding:10px 12px;">Verified</th>
            </tr></thead>
            <tbody>
              ${players.length ? players.map((p, i) => `
                <tr style="border-top:1px solid var(--border);${p === selected ? 'background:var(--bg-raised);' : ''}">
                  <td style="padding:9px 12px;font-weight:600;"><button type="button" class="ar-player-select" data-ar-player="${i}" aria-pressed="${p === selected}" style="background:transparent;border:0;padding:0;font:inherit;font-weight:600;color:var(--accent);cursor:pointer;text-align:left;text-decoration:underline;">${escHtml(p.ign || 'Unknown')}</button></td>
                  <td style="padding:9px 12px;">${p.position ? `<span class="badge">${escHtml(p.position)}</span>` : '—'}</td>
                  <td style="padding:9px 12px;">${cell(p.level)}</td>
                  <td style="padding:9px 12px;">${p.latest_activity != null ? fmt(p.latest_activity) : '—'}</td>
                  <td style="padding:9px 12px;">${p.activity_avg != null ? fmt(p.activity_avg) : '—'}</td>
                  <td style="padding:9px 12px;">${p.activity_peak != null ? fmt(p.activity_peak) : '—'}</td>
                  <td style="padding:9px 12px;">${fmt(p.clears_total || 0)}</td>
                  <td style="padding:9px 12px;">${fmt(p.weeks_tracked || 0)}</td>
                  <td style="padding:9px 12px;">${p.registered ? '<span class="badge" style="color:var(--green)">yes</span>' : '<span class="badge" style="color:var(--warning)">no</span>'}</td>
                  <td style="padding:9px 12px;">${p.verified ? '<span style="color:var(--green);font-weight:800;">✓</span>' : '<span class="text-secondary">—</span>'}</td>
                </tr>`).join('') : `<tr><td colspan="11" style="padding:24px;text-align:center;color:var(--text-secondary);">No roster data for this period. <button type="button" class="btn btn-secondary btn-sm" data-ar-retry>Retry</button></td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
      ${selected ? `
        <aside class="card" style="flex:0 1 320px;min-width:240px;position:sticky;top:12px;">
          <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap;">
            <div>
              <div style="font-size:1.15rem;font-weight:700;">${escHtml(selected.ign || 'Unknown')}</div>
              <div class="text-secondary" style="font-size:var(--fs-85);">${selected.registered ? 'Registered MoonStomper player' : 'Not registered / OCR name'} · ${escHtml(selected.membership_status || 'unregistered')}</div>
            </div>
            <div class="text-secondary" style="font-size:var(--fs-85);text-align:right;">
              ${selected.card?.region ? `${escHtml(selected.card.region)} · ` : ''}${selected.card?.language ? `${escHtml(selected.card.language)} · ` : ''}
              ${selected.card?.highest_floor != null ? `Floor ${escHtml(selected.card.highest_floor)}` : ''}
            </div>
          </div>
          <div style="overflow:auto;margin-top:12px;">
            <table style="width:100%;border-collapse:collapse;font-size:var(--fs-84);">
              <thead><tr style="color:var(--text-secondary);text-align:left;">
                <th style="padding:8px 10px;">Week</th><th style="padding:8px 10px;">Activity</th>
                <th style="padding:8px 10px;">Clears</th><th style="padding:8px 10px;">Level</th>
                <th style="padding:8px 10px;">State</th>
              </tr></thead>
              <tbody>
                ${(selected.history || []).map((h) => `<tr style="border-top:1px solid var(--border);">
                  <td style="padding:7px 10px;">${escHtml(weekRangeText(h.week_key))}</td>
                  <td style="padding:7px 10px;">${h.activity != null ? fmt(h.activity) : '—'}</td>
                  <td style="padding:7px 10px;">${cell(h.clears)}</td>
                  <td style="padding:7px 10px;">${cell(h.level)}</td>
                  <td style="padding:7px 10px;">${h.locked ? 'closed' : 'open'}</td>
                </tr>`).join('') || '<tr><td colspan="5" style="padding:12px;color:var(--text-secondary);">No weekly history.</td></tr>'}
              </tbody>
            </table>
          </div>
        </aside>` : ''}
      </div>
    `;

    if (showHeader) {
      const slot = mount.querySelector('[data-ar-header]');
      if (slot) {
        slot.replaceWith(pageHeader({
          title: 'Roster',
          crumbs: [{ label: 'Manage', route: 'manage' }, { label: 'Members', route: 'manage-members' }],
          secondary: null,
        }));
        const sub = document.createElement('p');
        sub.className = 'page-header-sub';
        sub.textContent = 'Admin roster · all readable names from accepted screenshots · history by period';
        mount.querySelector('.page-header-main')?.appendChild(sub);
      }
    }

    document.querySelectorAll('[data-ar-period]').forEach((button) => {
      button.addEventListener('click', () => {
        period = button.getAttribute('data-ar-period');
        week = '';
        selected = null;
        load();
      });
    });
    document.getElementById('ar-week')?.addEventListener('change', (event) => {
      week = event.target.value;
      selected = null;
      load();
    });
    document.getElementById('ar-all')?.addEventListener('change', (event) => {
      includeAll = Boolean(event.target.checked);
      selected = null;
      load();
    });
    mount.querySelectorAll('[data-ar-retry]').forEach((btn) => btn.addEventListener('click', load));
    mount.querySelectorAll('[data-ar-player]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selected = players[Number(btn.getAttribute('data-ar-player'))] || null;
        paint();
      });
    });
  }

  await load();
}

export async function renderGuildAdvancedRoster() {
  await renderAdvancedRoster($('page-content'));
}
