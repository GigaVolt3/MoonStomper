import { $, api, toast, initIcons, formatBrowserLocalTime } from '../core.js';
import { escHtml } from '../app.js';
import { getItemTimeMs, parseDateMs, sortNewestFirst, sortSoonestFirst, sortUpcomingThenPast } from './eventSort.js';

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
    <section class="card mp-tournament-dir" aria-labelledby="tournament-directory-title">
      <div class="card-header">
        <h2 class="card-header-title" id="tournament-directory-title">Find a tournament</h2>
        <div class="search-field mp-tournament-search">
          <label class="sr-only" for="tournament-search-input">Search tournaments</label>
          <input type="search" id="tournament-search-input" class="input" placeholder="Try Weekly or Jianghu" value="${escHtml(searchQuery)}" autocomplete="off" />
          <i data-lucide="search" aria-hidden="true"></i>
        </div>
      </div>
      <div class="ds-segmented mp-tournament-filters" role="tablist" aria-label="Filter tournaments">
        <button type="button" role="tab" data-filter="all" aria-selected="${currentFilter === 'all'}">All</button>
        <button type="button" role="tab" data-filter="active" aria-selected="${currentFilter === 'active'}">Active</button>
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
    // api() answers null when the request failed; that is not an empty list.
    if (!res) throw new Error('No answer from the server');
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

// The server keeps a tournament on "published" while it is played; the matches
// tell whether it has begun.
function isTournamentRunning(t) {
  const s = String(t.status || '').toLowerCase();
  return s === 'in_progress' || s === 'live' || ((s === 'published' || s === 'active') && Number(t.match_count) > 0);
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

export function cleanChampionName(raw) {
  if (!raw) return '';
  if (typeof raw === 'object') {
    const pick = raw.ign || raw.game_username || raw.display || raw.label || raw.username || raw.name || '';
    return pick ? cleanChampionName(pick) : '';
  }
  const text = String(raw).trim();
  if (!text) return '';
  // A 3v3 team is three players joined by "|".
  if (text.includes('|') && text.includes('§')) {
    return text.split('|').map(cleanChampionName).filter(Boolean).join(', ');
  }
  const isId = (p) => /^\d{8,22}$/.test(p) || /^(?:user|team|player)[:_-]\d{8,22}$/i.test(p);
  if (text.includes('§')) {
    const parts = text.split('§').map((p) => p.trim()).filter(Boolean);
    // Server key order is userId§username§ign§uid; prefer IGN, then username, then any non-id token.
    if (parts.length >= 3 && parts[2] && !isId(parts[2])) return parts[2];
    if (parts.length >= 2 && parts[1] && !isId(parts[1])) return parts[1];
    const namePart = parts.find((p) => !isId(p));
    return namePart || '';
  }
  if (isId(text)) return '';
  return text;
}

function tournamentChampion(t) {
  const podium = t.podium && typeof t.podium === 'object' ? t.podium : {};
  const winner = podium['1st'] || podium['1'] || (Array.isArray(t.winners) ? t.winners[0] : null);
  return cleanChampionName(winner);
}

function hasTournamentStarted(t, now) {
  const startMs = parseDateMs(t.start_time);
  return startMs !== null && startMs > 0 && startMs < now;
}

function isTournamentClosed(t, now) {
  const s = String(t.status || '').toLowerCase();
  if (s === 'completed' || s === 'ended' || s === 'archived' || s === 'cancelled' || s === 'deleted') return true;
  const startMs = parseDateMs(t.start_time);
  if (isTournamentRunning(t)) return false;
  const isStaleActive = s === 'active' && startMs !== null && startMs > 0 && startMs < now - 86400000;
  if (isStaleActive) return true;
  // Without matches the organiser has not begun yet: late players may still
  // join until the sign-up deadline, as on the tournament's own page.
  const closesMs = parseDateMs(t.reg_close_time);
  if (closesMs !== null && closesMs > 0) return closesMs < now;
  return hasTournamentStarted(t, now - 86400000);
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
    const s = String(t.status || '').toLowerCase();
    const isClosed = isTournamentClosed(t, now);
    const isRunning = !isClosed && isTournamentRunning(t);
    const meta = isRunning ? statusMeta('live')
      : isClosed && s === 'published' ? { label: 'SIGN-UPS CLOSED', badge: 'badge-gray' } : statusMeta(t.status);
    const isPaused = s === 'paused';
    const hasBracket = Number(t.match_count) > 0;
    const startDate = t.start_time ? formatBrowserLocalTime(t.start_time) : 'Date TBA';
    const champion = tournamentChampion(t);
    const format = t.tournament_format || '1v1';
    let actionsHtml = '';
    if (isClosed) {
      actionsHtml = hasBracket || champion
        ? `<a class="btn btn-secondary mp-btn-grow" href="/tournament/${escHtml(encodeURIComponent(t.id))}" aria-label="View results for ${escHtml(t.title || 'tournament')}">View results</a>`
        : `<a class="btn btn-secondary mp-btn-grow" href="/roster/${escHtml(encodeURIComponent(t.id))}" aria-label="View roster for ${escHtml(t.title || 'tournament')}">Roster</a>`;
    } else if (isRunning) {
      actionsHtml = `<a class="btn btn-secondary mp-btn-grow" href="/tournament/${escHtml(encodeURIComponent(t.id))}" aria-label="View bracket for ${escHtml(t.title || 'tournament')}">View bracket</a>`;
    } else if (isPaused) {
      actionsHtml = `
        <button type="button" class="btn btn-secondary mp-btn-full" disabled>Signups on hold</button>
        <a class="btn btn-secondary mp-btn-grow" href="/tournament/${escHtml(encodeURIComponent(t.id))}" aria-label="View bracket for ${escHtml(t.title || 'tournament')}">View bracket</a>
      `;
    } else {
      const signedUp = Boolean(t.my_registration && t.my_registration.status !== 'declined');
      const signLabel = signedUp ? 'Edit sign-up' : 'Sign up';
      actionsHtml = `
        <a class="btn ${signedUp ? 'btn-secondary' : 'btn-primary'} mp-btn-full" href="/user-events?signup=${encodeURIComponent(t.id)}" aria-label="${signLabel} for ${escHtml(t.title || 'tournament')}">${signLabel}</a>
        <a class="btn btn-secondary mp-btn-grow" href="/tournament/${escHtml(encodeURIComponent(t.id))}" aria-label="View bracket for ${escHtml(t.title || 'tournament')}">View bracket</a>
      `;
    }
    return `
      <article class="card tournament-card mp-tournament-card">
        <div class="mp-tournament-head">
          <div class="mp-tournament-title-wrap">
            <h3 class="mp-tournament-title">${escHtml(t.title || 'Tournament')}</h3>
            <div class="text-muted mp-meta-text">${escHtml(format)} · ${escHtml(startDate)}</div>
          </div>
          <span class="badge ${meta.badge}">${meta.label === 'LIVE' ? '<span class="live-dot" aria-hidden="true"></span> ' : ''}${meta.label}</span>
        </div>
        <div class="mp-chip-wrap">
          <span class="badge badge-gray">${Number(t.participant_count) || 0} participants</span>
          <span class="badge badge-gray">${Number(t.match_count) || 0} ${Number(t.match_count) === 1 ? 'match' : 'matches'}</span>
          <span class="badge badge-gray">${Number(t.max_lives) || 1} ${Number(t.max_lives) === 1 ? 'life' : 'lives'}</span>
        </div>
        ${t.reward ? `<div class="mp-reward-line"><i data-lucide="gift" class="mp-icon-inline" aria-hidden="true"></i> Reward: ${escHtml(t.reward)}</div>` : ''}
        <div class="mp-tournament-desc${champion ? ' is-champion' : ' text-muted'}">
          ${champion ? `Champion: ${escHtml(champion)}` : escHtml(t.description || (isRunning ? 'Matches are being played.'
            : isClosed ? (hasBracket ? 'Results published.' : 'It has not been played.')
              : 'The bracket appears when the organiser starts the tournament.'))}
        </div>
        <div class="event-card-actions mp-tournament-actions">
          ${actionsHtml}
          <button type="button" class="btn btn-ghost btn-copy-link" data-id="${escHtml(t.id)}" data-title="${escHtml(t.title || 'tournament')}" aria-label="Copy link for ${escHtml(t.title || 'tournament')}">
            <i data-lucide="copy" class="mp-icon-inline" aria-hidden="true"></i> Copy link
          </button>
        </div>
      </article>
    `;
  }).join('');

  container.innerHTML = `<div class="mp-tournament-grid">${cardsHtml}</div>`;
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
