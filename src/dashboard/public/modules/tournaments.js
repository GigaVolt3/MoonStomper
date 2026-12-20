import { $, api, toast, initIcons, formatBrowserLocalTime } from '../core.js';
import { escHtml } from '../app.js';
import { getItemTimeMs, sortNewestFirst, sortSoonestFirst, sortUpcomingThenPast } from './eventSort.js';

// TOUR-1: the tournament directory lives inside Events > Tournaments.
// renderTournaments() is the legacy /tournaments entry point; it now opens
// the Events page with the Tournaments segment selected so old links keep
// working without a second page shell.

let cachedTournaments = [];
let currentFilter = 'all';
let searchQuery = '';
let renderToken = 0;

export async function renderTournaments() {
  const host = $('page-content');
  if (!host) throw new Error('renderTournaments: mount host #page-content is missing');
  const { renderUserEvents } = await import('./userEvents.js');
  return renderUserEvents({ segment: 'tournaments' });
}

// Mount the directory into any host element. Used by the Events segment.
export async function renderTournamentDirectory(host) {
  if (!host) return;
  const token = ++renderToken;

  host.innerHTML = `
    <section class="card" aria-labelledby="tournament-directory-title">
      <div class="card-header">
        <h2 class="card-header-title" id="tournament-directory-title">Find a tournament</h2>
        <div class="search-field" style="min-width:min(100%, 260px); flex:1 1 240px; max-height:max-content;">
          <label class="sr-only" for="tournament-search-input">Search tournaments</label>
          <input type="search" id="tournament-search-input" class="input" placeholder="Try Weekly or Jianghu" value="${escHtml(searchQuery)}" autocomplete="off" />
          <i data-lucide="search" aria-hidden="true"></i>
        </div>
      </div>
      <div class="ds-segmented" role="tablist" aria-label="Filter tournaments" style="margin:8px 0 16px;">
        <button type="button" role="tab" data-filter="all" aria-selected="${currentFilter === 'all'}">All</button>
        <button type="button" role="tab" data-filter="active" aria-selected="${currentFilter === 'active'}">Active-Upcoming</button>
        <button type="button" role="tab" data-filter="completed" aria-selected="${currentFilter === 'completed'}">Completed</button>
      </div>
      <div id="tournaments-list-container" aria-live="polite">
        <div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading tournaments...</p></div>
      </div>
    </section>
  `;
  initIcons();

  host.querySelectorAll('[data-filter]').forEach(tab => {
    tab.addEventListener('click', () => {
      currentFilter = tab.dataset.filter;
      host.querySelectorAll('[data-filter]').forEach(t => t.setAttribute('aria-selected', String(t === tab)));
      renderTournamentCards();
    });
  });

  const searchInput = host.querySelector('#tournament-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value.toLowerCase().trim();
      renderTournamentCards();
    });
  }

  await fetchAndDisplayTournaments(token);
}

async function fetchAndDisplayTournaments(token) {
  const container = document.getElementById('tournaments-list-container');
  if (!container) return;

  try {
    const res = await api('/api/tournaments');
    if (token !== renderToken) return;
    cachedTournaments = Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : []);
    renderTournamentCards();
  } catch (err) {
    if (token !== renderToken) return;
    console.error('Failed to load tournaments:', err);
    container.innerHTML = `
      <div class="empty-state" role="alert">
        <div class="empty-icon"><i data-lucide="alert-triangle" aria-hidden="true"></i></div>
        <div class="empty-title">Could not load tournaments</div>
        <div class="empty-sub">The server did not answer. Your signups and saved bracket are not affected.</div>
        <button type="button" id="btn-retry-tournaments" class="btn btn-secondary">Retry</button>
      </div>
    `;
    initIcons();
    const retryBtn = document.getElementById('btn-retry-tournaments');
    if (retryBtn) retryBtn.addEventListener('click', () => fetchAndDisplayTournaments(renderToken));
  }
}

function statusMeta(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'in_progress' || s === 'live' || s === 'active') {
    return { label: 'LIVE', badge: 'badge-success' };
  }
  if (s === 'published' || s === 'open' || s === 'upcoming' || s === 'scheduled') {
    return { label: 'REGISTRATION OPEN', badge: 'badge-success' };
  }
  if (s === 'paused') return { label: 'PAUSED', badge: 'badge-warning' };
  if (s === 'completed' || s === 'ended' || s === 'archived') {
    return { label: 'COMPLETED', badge: 'badge-gray' };
  }
  if (s === 'cancelled') return { label: 'CANCELLED', badge: 'badge-danger' };
  return { label: 'UPCOMING', badge: 'badge-info' };
}

function tournamentChampion(t) {
  const podium = t.podium && typeof t.podium === 'object' ? t.podium : {};
  const winner = podium['1st'] || podium['1'] || (Array.isArray(t.winners) ? t.winners[0] : null);
  return typeof winner === 'string' ? winner : '';
}

function renderTournamentCards() {
  const container = document.getElementById('tournaments-list-container');
  if (!container) return;

  const now = Date.now();
  let filtered = cachedTournaments.filter(t => {
    const s = String(t.status || '').toLowerCase();
    const startMs = typeof t.start_time === 'number' ? t.start_time : Date.parse(t.start_time);
    const isStaleActive = s === 'active' && Number.isFinite(startMs) && startMs < now - 86400000;
    if (currentFilter === 'active') {
      return s === 'in_progress' || s === 'open' || s === 'published' || s === 'paused' || (s === 'active' && !isStaleActive);
    }
    if (currentFilter === 'completed') {
      return s === 'completed' || s === 'ended' || s === 'archived' || isStaleActive;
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

  if (currentFilter === 'completed') {
    filtered = sortNewestFirst(filtered);
  } else if (currentFilter === 'active') {
    filtered = sortSoonestFirst(filtered);
  } else {
    filtered = sortUpcomingThenPast(filtered, (t) => {
      const s = String(t.status || '').toLowerCase();
      if (s === 'completed' || s === 'ended' || s === 'archived' || s === 'cancelled') return true;
      const startMs = getItemTimeMs(t);
      return s === 'active' && startMs > 0 && startMs < now - 86400000;
    });
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon"><i data-lucide="trophy" aria-hidden="true"></i></div>
        <div class="empty-title">No tournaments ${searchQuery ? 'match this search' : 'in this filter yet'}</div>
        <div class="empty-sub">${searchQuery
          ? 'Clear the search to see every tournament.'
          : (currentFilter === 'completed'
            ? 'Completed tournaments are kept here with their champion and final standings.'
            : 'When an organiser posts a tournament it appears here with its format, date and reward.')}</div>
        ${searchQuery ? '<button type="button" class="btn btn-secondary" id="btn-clear-tournament-search">Clear search</button>' : ''}
      </div>
    `;
    initIcons();
    const clearBtn = document.getElementById('btn-clear-tournament-search');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        searchQuery = '';
        const input = document.getElementById('tournament-search-input');
        if (input) input.value = '';
        renderTournamentCards();
      });
    }
    return;
  }

  const cardsHtml = filtered.map(t => {
    const meta = statusMeta(t.status);
    const startDate = t.start_time ? formatBrowserLocalTime(t.start_time) : 'Date TBA';
    const champion = tournamentChampion(t);
    const format = t.tournament_format || '1v1';
    return `
      <article class="card tournament-card" style="display:flex; flex-direction:column; gap:12px; padding:18px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
          <div style="min-width:0;">
            <h3 style="font-size:1.05rem; font-weight:700; margin:0 0 4px; overflow:hidden; text-overflow:ellipsis;">${escHtml(t.title || 'Tournament')}</h3>
            <div class="text-muted" style="font-size:0.85rem;">${escHtml(format)} · ${escHtml(startDate)}</div>
          </div>
          <span class="badge ${meta.badge}">${meta.label === 'LIVE' ? '<span class="live-dot" aria-hidden="true"></span> ' : ''}${meta.label}</span>
        </div>
        <div class="flex gap-2" style="display:flex; flex-wrap:wrap; gap:6px;">
          <span class="badge badge-gray">${Number(t.participant_count) || 0} participants</span>
          <span class="badge badge-gray">${Number(t.match_count) || 0} matches</span>
          <span class="badge badge-gray">${Number(t.max_lives) || 1} ${Number(t.max_lives) === 1 ? 'life' : 'lives'}</span>
        </div>
        ${t.reward ? `<div style="font-size:0.86rem;"><i data-lucide="gift" aria-hidden="true" style="width:15px;height:15px;vertical-align:-2px;"></i> Reward: ${escHtml(t.reward)}</div>` : ''}
        <div style="font-size:0.86rem; font-weight:${champion ? '700' : '400'};" class="${champion ? '' : 'text-muted'}">
          ${champion ? `Champion: ${escHtml(champion)}` : escHtml(t.description || 'Bracket published when check-in closes.')}
        </div>
        <div class="event-card-actions" style="display:flex; gap:8px; flex-wrap:wrap; border-top:1px solid var(--border); padding-top:12px; margin-top:auto;">
          <a class="btn btn-primary" style="flex:1 1 100%; text-align:center;" href="/user-events?signup=${encodeURIComponent(t.id)}" aria-label="Register for ${escHtml(t.title || 'tournament')}">Register</a>
          <a class="btn btn-secondary" style="flex:1; text-align:center;" href="/tournament/${encodeURIComponent(t.id)}" aria-label="View bracket for ${escHtml(t.title || 'tournament')}">View bracket</a>
          <button type="button" class="btn btn-ghost btn-copy-link" data-id="${escHtml(t.id)}" data-title="${escHtml(t.title || 'tournament')}" aria-label="Copy link for ${escHtml(t.title || 'tournament')}">
            <i data-lucide="copy" aria-hidden="true"></i> Copy link
          </button>
        </div>
      </article>
    `;
  }).join('');

  container.innerHTML = `
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap:16px;">
      ${cardsHtml}
    </div>
  `;
  initIcons();

  container.querySelectorAll('.btn-copy-link').forEach(btn => {
    btn.addEventListener('click', () => {
      const url = `${window.location.origin}/tournament/${btn.dataset.id}`;
      navigator.clipboard.writeText(url).then(() => {
        toast(`Link copied for ${btn.dataset.title}.`);
      }).catch(() => {
        toast('Failed to copy link', 'error');
      });
    });
  });
}
