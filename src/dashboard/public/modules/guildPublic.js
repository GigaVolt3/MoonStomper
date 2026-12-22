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
      <div class="card mp-public-guild-card">
        <div>
          <div class="mp-guild-name"><strong>${escHtml(g.name || 'Guild')}</strong></div>
          <div class="text-secondary mp-meta-text">${fmt(g.memberCount || 0)} Discord server members</div>
        </div>
        <a class="btn btn-secondary btn-sm" href="/guild/${encodeURIComponent(g.id)}" target="_blank" rel="noopener">Open overview</a>
      </div>`).join('')}</div>`
      : `<div class="card"><div class="empty-state"><div class="empty-title">No public guilds yet</div><div class="empty-sub">No guild has shared a public roster yet. Check back later.</div><button class="btn btn-secondary btn-sm" type="button" id="guild-public-home">Go to Home</button></div></div>`}
  `;
  const header = pageHeader({
    title: 'Public guilds',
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
