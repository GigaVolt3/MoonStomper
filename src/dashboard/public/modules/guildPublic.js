import { State, $, fmt, api, setLoading } from '../core.js';
import { escHtml, navigate } from '../app.js';
import { pageHeader } from '../js/ui-kit.js';

// Public guild directory. The actual overview page is standalone at
// /guild/<id>, so anyone can open/share it without signing in.
export async function renderGuildPublic() {
  setLoading();
  const data = await api('/api/servers/discover').catch(() => null);
  if (State.currentPage && State.currentPage !== 'guild-public') return;
  const guilds = (data?.servers || []).filter((g) => g.botPresent);
  const container = $('page-content');
  container.innerHTML = `
    ${guilds.length ? `<div class="grid-auto">${guilds.map((g) => `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
        <div>
          <div style="font-weight:700;">${escHtml(g.name || 'Guild')}</div>
          <div class="text-secondary" style="font-size:.82rem;">${fmt(g.memberCount || 0)} server members</div>
        </div>
        <a class="btn btn-primary btn-sm" href="/guild/${encodeURIComponent(g.id)}" target="_blank" rel="noopener">Open overview</a>
      </div>`).join('')}</div>`
      : `<div class="card"><div class="empty-state"><div class="empty-title">No public guilds yet</div><div class="empty-sub">No server has shared a public roster yet. Discover servers you can join or check back later.</div><button class="btn btn-secondary btn-sm" type="button" id="guild-public-home">Go to Home</button></div></div>`}
  `;
  const header = pageHeader({
    title: 'Guild Overview',
    crumbs: [{ label: 'Me', route: 'me' }, { label: 'Guild Overview' }],
  });
  if (header) {
    const sub = document.createElement('p');
    sub.className = 'page-header-sub';
    sub.textContent = 'Public guild overviews built from member screenshots. No sign-in needed.';
    header.querySelector('.page-header-main')?.appendChild(sub);
    container.prepend(header);
  }
  document.getElementById('guild-public-home')?.addEventListener('click', () => navigate('home'));
}
