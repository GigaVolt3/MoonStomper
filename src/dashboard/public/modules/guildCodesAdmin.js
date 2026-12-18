import { State, $, api, setLoading, toast } from '../core.js';
import { escHtml, navigate } from '../app.js';
import { pageHeader } from '../js/ui-kit.js';

// Manage > Redeem codes (M7). The dashboard has no channel-binding endpoint
// today: guild_code_channels is only written by the Discord command
// /exchangecode. This page therefore shows the real sync state from
// /api/codes and tells admins exactly where to bind the channel, instead of
// rendering a toggle that cannot save.

function fmtSync(iso) {
  if (!iso) return 'never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export async function renderGuildCodesAdmin() {
  if (!State.currentGuildId) { toast('Select a server first', 'info'); navigate('guild-select'); return; }
  setLoading();
  const data = await api('/api/codes?status=active');
  if (State.currentPage && State.currentPage !== 'manage-codes') return;
  const container = $('page-content');
  if (!data) {
    container.innerHTML = `<div class="access-banner warning" role="alert"><span>Could not load redeem-code status.</span><button class="btn btn-secondary btn-sm" type="button" id="codes-admin-retry">Retry</button></div>`;
    document.getElementById('codes-admin-retry')?.addEventListener('click', renderGuildCodesAdmin);
    return;
  }
  const activeCodes = Array.isArray(data.codes) ? data.codes.length : 0;
  const stale = Boolean(data.stale);
  const commands = [
    { command: '/exchangecode enable', label: 'Bind a channel', desc: 'Run this in the text channel that should receive new codes.' },
    { command: '/exchangecode status', label: 'Check the current binding', desc: 'See the bound channel and the last post.' },
    { command: '/exchangecode disable', label: 'Turn auto-post off', desc: 'History is kept.' },
  ];
  container.innerHTML = `
    <div class="manage-narrow">
      <section class="card" aria-labelledby="codes-binding-title">
        <div class="manage-section-head">
          <h3 id="codes-binding-title">Auto-post binding</h3>
          <span class="chip ${stale ? 'chip-warning' : 'chip-success'}">${stale ? 'Sync stale' : 'Sync healthy'}</span>
        </div>
        <p class="manage-purpose">The channel binding is managed inside Discord, not on this website. There is no binding endpoint in the dashboard API yet, so this page does not show a switch that cannot save.</p>
        ${commands.map(({ command, label, desc }) => `
        <div class="manage-list-row">
          <div>
            <div style="font-weight:600;">${escHtml(label)}</div>
            <div class="text-secondary" style="font-size:0.82rem;">Run <code>${escHtml(command)}</code> in Discord. ${escHtml(desc)}</div>
          </div>
          <button class="btn btn-secondary btn-sm" type="button" data-copy-command="${escHtml(command)}" aria-label="Copy ${escHtml(command)}">Copy</button>
        </div>`).join('')}
      </section>

      <section class="card" aria-labelledby="codes-sync-title">
        <div class="manage-section-head"><h3 id="codes-sync-title">Code sync</h3></div>
        <div class="grid-2">
          <div class="stat-card"><div class="stat-label">Active codes</div><div class="stat-value">${activeCodes}</div></div>
          <div class="stat-card"><div class="stat-label">Last successful sync</div><div class="stat-value" style="font-size:1rem;">${escHtml(fmtSync(data.updatedAt))}</div></div>
        </div>
        <p class="field-hint mt-2">${stale ? 'The code source has not answered recently. Existing codes stay listed.' : 'The source is answering normally.'}</p>
        <div class="flex gap-2 flex-wrap mt-2">
          <button class="btn btn-secondary" type="button" id="codes-open-list">Open Redeem codes</button>
          <button class="btn btn-secondary" type="button" id="codes-refresh-status">Refresh status</button>
        </div>
      </section>
    </div>
  `;
  const header = pageHeader({
    title: 'Redeem codes',
    crumbs: [{ label: 'Manage', route: 'manage' }, { label: 'Redeem codes' }],
  });
  if (header) {
    const sub = document.createElement('p');
    sub.className = 'page-header-sub';
    sub.textContent = 'New codes post themselves to one Discord channel.';
    header.querySelector('.page-header-main')?.appendChild(sub);
    container.prepend(header);
  }
  document.getElementById('codes-open-list')?.addEventListener('click', () => navigate('codes'));
  document.getElementById('codes-refresh-status')?.addEventListener('click', renderGuildCodesAdmin);
  container.querySelectorAll('[data-copy-command]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.getAttribute('data-copy-command') || '';
      try {
        await navigator.clipboard.writeText(text);
        toast(`Copied ${text}`, 'success');
      } catch {
        toast('Could not copy the command. Copy it from the text.', 'error');
      }
    });
  });
}
