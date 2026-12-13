import { $, fmt, api, setLoading } from '../core.js';
import { escHtml } from '../app.js';

// Public guild directory. The actual overview page is standalone at
// /guild/<id>, so anyone can open/share it without signing in.
export async function renderGuildPublic() {
  setLoading();
  const data = await api('/api/servers/discover').catch(() => null);
  const guilds = (data?.servers || []).filter((g) => g.botPresent);
  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <p class="page-header-sub">Public guild overviews built from member screenshots. No sign-in needed.</p>
      </div>
    </div>
    ${guilds.length ? `<div class="grid-auto">${guilds.map((g) => `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
        <div>
          <div style="font-weight:700;">${escHtml(g.name || 'Guild')}</div>
          <div class="text-secondary" style="font-size:.82rem;">${fmt(g.memberCount || 0)} server members</div>
        </div>
        <a class="btn btn-primary btn-sm" href="/guild/${encodeURIComponent(g.id)}" target="_blank" rel="noopener">Open overview</a>
      </div>`).join('')}</div>`
      : '<div class="card"><p class="text-secondary" style="margin:0;">No public guilds yet.</p></div>'}
  `;
}
