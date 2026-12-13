import { State, $, api, setLoading, toast } from '../core.js';
import { escHtml, navigate } from '../app.js';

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
  const container = $('page-content');
  if (!data) {
    container.innerHTML = `<div class="access-banner warning" role="alert"><span>Could not load redeem-code status.</span><button class="btn btn-secondary btn-sm" type="button" id="codes-admin-retry">Retry</button></div>`;
    document.getElementById('codes-admin-retry')?.addEventListener('click', renderGuildCodesAdmin);
    return;
  }
  const activeCodes = Array.isArray(data.codes) ? data.codes.length : 0;
  const stale = Boolean(data.stale);
  container.innerHTML = `
    <div class="page-header mb-2">
      <div><h2>Redeem codes</h2><p class="page-header-sub">New codes post themselves to one Discord channel.</p></div>
    </div>
    <div class="manage-narrow">
      <section class="card" aria-labelledby="codes-binding-title">
        <div class="manage-section-head">
          <h3 id="codes-binding-title">Auto-post binding</h3>
          <span class="chip ${stale ? 'chip-warning' : 'chip-success'}">${stale ? 'Sync stale' : 'Sync healthy'}</span>
        </div>
        <p class="manage-purpose">The channel binding is managed inside Discord, not on this website. There is no binding endpoint in the dashboard API yet, so this page does not show a switch that cannot save.</p>
        <div class="manage-list-row">
          <div>
            <div style="font-weight:600;">Bind a channel</div>
            <div class="text-secondary" style="font-size:0.82rem;">Run <code>/exchangecode enable</code> in the text channel that should receive new codes.</div>
          </div>
          <span class="chip chip-muted">Discord command</span>
        </div>
        <div class="manage-list-row">
          <div>
            <div style="font-weight:600;">Check the current binding</div>
            <div class="text-secondary" style="font-size:0.82rem;">Run <code>/exchangecode status</code> to see the bound channel and last post.</div>
          </div>
          <span class="chip chip-muted">Discord command</span>
        </div>
        <div class="manage-list-row">
          <div>
            <div style="font-weight:600;">Turn auto-post off</div>
            <div class="text-secondary" style="font-size:0.82rem;">Run <code>/exchangecode disable</code>; history is kept.</div>
          </div>
          <span class="chip chip-muted">Discord command</span>
        </div>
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
  document.getElementById('codes-open-list')?.addEventListener('click', () => navigate('codes'));
  document.getElementById('codes-refresh-status')?.addEventListener('click', renderGuildCodesAdmin);
}
