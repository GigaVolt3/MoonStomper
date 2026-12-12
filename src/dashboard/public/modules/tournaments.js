import { $, el, api, State, toast, initIcons, formatBrowserLocalTime } from '../core.js';
import { escHtml } from '../app.js';

let cachedTournaments = [];
let currentFilter = 'all';
let searchQuery = '';

export async function renderTournaments() {
  const host = $('page-content');



  if (!host) throw new Error('renderTournaments: mount host #page-content is missing');

  host.innerHTML = `
    <div class="page-header" style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:16px; margin-bottom:24px;">
      <div>
        <h1 style="display:flex; align-items:center; gap:10px; font-size:1.8rem; font-weight:800;">
          <i data-lucide="trophy" style="color:var(--yellow); width:28px; height:28px;"></i> Tournaments
        </h1>
        <p style="color:var(--text-secondary); margin-top:4px;">Browse live brackets, competitive standings, and historical tournament matches.</p>
      </div>
      <div style="display:flex; gap:10px; align-items:center;">
        <a href="/tournament/active" target="_blank" rel="noopener noreferrer" class="btn btn-primary" style="display:inline-flex; align-items:center; gap:8px;">
          <i data-lucide="zap" style="width:16px; height:16px;"></i> Live Bracket ↗
        </a>
      </div>
    </div>

    <div class="controls-bar" style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:20px;">
      <div class="filter-tabs" style="display:flex; gap:6px; background:var(--bg-surface); padding:4px; border-radius:10px; border:1px solid var(--border); flex-wrap:wrap;">
        <button class="btn btn-sm ${currentFilter === 'all' ? 'btn-primary' : 'btn-ghost'}" data-filter="all">All Tournaments</button>
        <button class="btn btn-sm ${currentFilter === 'active' ? 'btn-primary' : 'btn-ghost'}" data-filter="active">Active / Upcoming</button>
        <button class="btn btn-sm ${currentFilter === 'completed' ? 'btn-primary' : 'btn-ghost'}" data-filter="completed">Completed</button>
      </div>
      <div style="position:relative; min-width:200px; flex:1 1 240px; max-width:100%;">
        <input type="text" id="tournament-search-input" class="form-control" placeholder="Search tournaments..." value="${escHtml(searchQuery)}" style="padding-left:36px; width:100%;" />
        <i data-lucide="search" style="position:absolute; left:12px; top:50%; transform:translateY(-50%); width:16px; height:16px; color:var(--text-muted); pointer-events:none;"></i>
      </div>
    </div>

    <div id="tournaments-list-container">
      <div class="card" style="padding:48px; text-align:center; color:var(--text-muted);">
        <div class="spinner" style="margin:0 auto 16px;"></div>
        Loading tournaments...
      </div>
    </div>
  `;

  initIcons();
  attachHeaderEvents();
  await fetchAndDisplayTournaments();
}

function attachHeaderEvents() {
  const tabs = document.querySelectorAll('.filter-tabs button');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => {
        t.classList.remove('btn-primary');
        t.classList.add('btn-ghost');
      });
      tab.classList.remove('btn-ghost');
      tab.classList.add('btn-primary');
      currentFilter = tab.dataset.filter;
      renderTournamentCards();
    });
  });

  const searchInput = document.getElementById('tournament-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value.toLowerCase().trim();
      renderTournamentCards();
    });
  }
}

async function fetchAndDisplayTournaments() {
  const container = document.getElementById('tournaments-list-container');
  if (!container) return;

  try {
    const res = await api('/api/tournaments');
    cachedTournaments = Array.isArray(res) ? res : [];
    renderTournamentCards();
  } catch (err) {
    console.error('Failed to load tournaments:', err);
    container.innerHTML = `
      <div class="card" style="padding:40px; text-align:center;">
        <p style="color:var(--red); font-weight:600; margin-bottom:12px;">Failed to load tournaments list.</p>
        <button id="btn-retry-tournaments" class="btn btn-secondary">Retry</button>
      </div>
    `;
    const retryBtn = document.getElementById('btn-retry-tournaments');
    if (retryBtn) retryBtn.addEventListener('click', fetchAndDisplayTournaments);
  }
}

function renderTournamentCards() {
  const container = document.getElementById('tournaments-list-container');
  if (!container) return;

  let filtered = cachedTournaments.filter(t => {
    if (currentFilter === 'active') {
      return t.status === 'in_progress' || t.status === 'open' || t.status === 'published';
    }
    if (currentFilter === 'completed') {
      return t.status === 'completed' || t.status === 'ended';
    }
    return true;
  });

  if (searchQuery) {
    filtered = filtered.filter(t =>
      (t.title && t.title.toLowerCase().includes(searchQuery)) ||
      (t.description && t.description.toLowerCase().includes(searchQuery)) ||
      (t.tournament_format && t.tournament_format.toLowerCase().includes(searchQuery))
    );
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="card" style="padding:56px 24px; text-align:center;">
        <i data-lucide="trophy" style="width:48px; height:48px; color:var(--text-muted); margin:0 auto 16px; opacity:0.5;"></i>
        <h3 style="font-size:1.15rem; font-weight:700; margin-bottom:8px;">No tournaments found</h3>
        <p style="color:var(--text-secondary); max-width:400px; margin:0 auto;">
          ${searchQuery ? 'No tournaments match your current search query.' : 'There are currently no tournaments in this category.'}
        </p>
      </div>
    `;
    initIcons();
    return;
  }

  const cardsHtml = filtered.map(t => {
    const isLive = t.status === 'in_progress' || t.status === 'open';
    const isDone = t.status === 'completed' || t.status === 'ended';
    const statusColor = isLive ? 'var(--green)' : (isDone ? 'var(--text-muted)' : 'var(--yellow)');
    const statusBg = isLive ? 'var(--green-bg)' : (isDone ? 'rgba(var(--rgb-white), 0.06)' : 'var(--yellow-bg)');
    const statusLabel = isLive ? 'LIVE' : (isDone ? 'COMPLETED' : escHtml((t.status || 'UPCOMING').toUpperCase()));

    const startDate = t.start_time ? formatBrowserLocalTime(t.start_time) : 'Date TBA';
    const bannerStyle = t.banner_url
      ? `background-image: url('${escHtml(t.banner_url)}'); background-size: cover; background-position: center;`
      : `background: linear-gradient(135deg, rgba(var(--rgb-purple-500), 0.25) 0%, rgba(var(--rgb-cyan-300), 0.15) 100%);`;

    return `
      <div class="card tournament-card" style="display:flex; flex-direction:column; overflow:hidden; border:1px solid var(--border); transition: transform 0.2s, box-shadow 0.2s;">
        <div style="height:120px; position:relative; ${bannerStyle}">
          <div style="position:absolute; inset:0; background:linear-gradient(to bottom, rgba(var(--rgb-black), 0.2) 0%, rgba(var(--rgb-bg-overlay), 0.85) 100%);"></div>
          <div style="position:absolute; top:12px; right:12px;">
            <span style="background:${statusBg}; color:${statusColor}; border:1px solid ${statusColor}; font-size:0.75rem; font-weight:800; padding:3px 10px; border-radius:20px; letter-spacing:0.5px;">
              ${statusLabel}
            </span>
          </div>
          <div style="position:absolute; bottom:12px; left:16px; right:16px;">
            <span style="font-size:0.75rem; font-weight:700; color:var(--text-muted); text-transform:uppercase; letter-spacing:1px;">
              ${escHtml(t.tournament_format || '1v1')} TOURNAMENT
            </span>
            <h3 style="font-size:1.2rem; font-weight:800; color:var(--color-white); text-shadow:0 2px 4px rgba(var(--rgb-black), 0.6); margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
              ${escHtml(t.title || 'Tournament')}
            </h3>
          </div>
        </div>

        <div style="padding:18px; flex:1; display:flex; flex-direction:column; justify-content:space-between; gap:16px;">
          <div>
            ${t.description ? `<p style="color:var(--text-secondary); font-size:0.88rem; line-height:1.45; margin-bottom:12px; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;">${escHtml(t.description)}</p>` : ''}

            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(130px, 1fr)); gap:10px; font-size:0.84rem; color:var(--text-secondary); margin-bottom:8px;">
              <div style="display:flex; align-items:center; gap:6px;">
                <i data-lucide="users" style="width:15px; height:15px; color:var(--cyan);"></i>
                <span>${t.participant_count || 0} Participants</span>
              </div>
              <div style="display:flex; align-items:center; gap:6px;">
                <i data-lucide="swords" style="width:15px; height:15px; color:var(--yellow);"></i>
                <span>${t.match_count || 0} Matches</span>
              </div>
              <div style="display:flex; align-items:center; gap:6px;">
                <i data-lucide="heart" style="width:15px; height:15px; color:var(--red);"></i>
                <span>${t.max_lives || 1} Lives Mode</span>
              </div>
              <div style="display:flex; align-items:center; gap:6px;">
                <i data-lucide="clock" style="width:15px; height:15px; color:var(--text-muted);"></i>
                <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${startDate}</span>
              </div>
            </div>

            ${t.reward ? `
              <div style="background:rgba(var(--rgb-yellow-300), 0.08); border:1px solid rgba(var(--rgb-yellow-300), 0.25); border-radius:8px; padding:6px 10px; font-size:0.82rem; color:var(--yellow); display:flex; align-items:center; gap:6px; margin-top:8px;">
                <i data-lucide="award" style="width:14px; height:14px;"></i>
                <span style="font-weight:600;">Reward:</span> ${escHtml(t.reward)}
              </div>
            ` : ''}
          </div>

          <div style="display:flex; gap:10px; align-items:center; padding-top:12px; border-top:1px solid var(--border);">
            <a href="/tournament/${escHtml(t.id)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary" style="flex:1; text-align:center; font-size:0.85rem; font-weight:700; display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:8px 12px;">
              <span>Interactive Bracket</span> <i data-lucide="external-link" style="width:14px; height:14px;"></i>
            </a>
            <button type="button" class="btn btn-secondary btn-copy-link" data-id="${escHtml(t.id)}" title="Copy Link" aria-label="Copy link" style="padding:8px 12px;">
              <i data-lucide="share-2" style="width:14px; height:14px;"></i>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap:20px;">
      ${cardsHtml}
    </div>
  `;

  initIcons();

  container.querySelectorAll('.btn-copy-link').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const tourneyId = btn.dataset.id;
      const url = `${window.location.origin}/tournament/${tourneyId}`;
      navigator.clipboard.writeText(url).then(() => {
        toast('Bracket link copied to clipboard');
      }).catch(() => {
        toast('Failed to copy link', 'error');
      });
    });
  });
}
