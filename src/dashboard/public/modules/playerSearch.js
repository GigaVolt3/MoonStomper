import { $, badge, api, openOverlay, toast, State } from '../core.js';
import { delegate } from '../js/delegated.js';
import { escapeHtml } from '../js/render-safe.js';

const esc = escapeHtml;
const AVATAR_FALLBACK = 'https://cdn.discordapp.com/embed/avatars/0.png';

async function copyToClipboard(text) {
  if (!text) return false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function clearPlayerSearch() {
  const input = $('ps-input');
  if (!input) return;
  input.value = '';
  _lastQuery = null;
  updatePsClearButton();
  try { input.focus(); } catch {}
  fetchAndRender('');
}

function updatePsClearButton() {
  const input = $('ps-input');
  const clearBtn = $('ps-clear');
  if (clearBtn) clearBtn.hidden = !input || !input.value;
}

delegate('error', {
  'player.search.avatar-fallback': (element) => { element.src = AVATAR_FALLBACK; },
});

delegate('click', {
  'player.search.copy-discord': async (element) => {
    const value = element.dataset.copy || '';
    const ok = await copyToClipboard(value);
    toast(ok ? 'Discord username copied' : 'Could not copy Discord username', ok ? 'success' : 'error');
  },
  'player.search.copy-uid': async (element) => {
    const value = element.dataset.copy || '';
    const ok = await copyToClipboard(value);
    toast(ok ? 'UID copied' : 'Could not copy UID', ok ? 'success' : 'error');
  },
  'player.search.retry': () => {
    const input = $('ps-input');
    if (!input) return;
    _lastQuery = null;
    fetchAndRender(input.value);
  },
  'player.search.clear': () => clearPlayerSearch(),
});

// SH5/A13: the player card is reachable from global search results.
// A hit lands here pre-filtered (?q=); tapping a card opens the card.
let _lastResults = [];

function playerDisplayName(r) {
  const ign = String(r?.game_username || '').trim();
  const display = String(r?.display_name || r?.global_name || r?.displayName || r?.globalName || '').trim();
  const username = String(r?.username || '').trim();
  return ign || display || username || 'Player';
}

function openPlayerCard(r) {
  if (!r) return;
  const name = playerDisplayName(r);
  const username = String(r.username || '').trim();
  const status = r.onVacation ? 'On vacation' : r.onLeave ? 'On leave' : 'Active';
  const rows = [
    ['Discord', username ? '@' + username : 'Not set'],
    ['Sect', r.sect || 'Not set'],
    ['UID', r.game_uid || 'Not set'],
    ['Status', status],
  ].map(([k, v]) => `<div class="ps-card-row"><span class="ps-card-row-k">${esc(k)}</span><span>${esc(v)}</span></div>`).join('');
  const copyActions = `
    <div class="ps-card-actions" style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:12px">
      <button type="button" class="btn btn-secondary btn-sm" data-click="player.search.copy-discord" data-copy="@${esc(username)}" ${username ? '' : 'disabled'}>Copy Discord</button>
      <button type="button" class="btn btn-secondary btn-sm" data-click="player.search.copy-uid" data-copy="${esc(r.game_uid || '')}" ${r.game_uid ? '' : 'disabled'}>Copy UID</button>
    </div>`;
  openOverlay({
    title: name,
    bodyHtml: `<div class="ps-player-card">
      <img class="ps-avatar ps-player-card-avatar" src="${esc(r.avatar || AVATAR_FALLBACK)}" alt="" data-error="player.search.avatar-fallback" />
      <div class="ps-ign">${esc(name)}</div>
      ${rows}
      ${copyActions}
    </div>`,
    confirmLabel: 'Close',
  });
}

delegate('click', {
  'player.search.open-card': (element) => {
    const idx = Number(element.dataset.playerIndex);
    if (Number.isInteger(idx)) openPlayerCard(_lastResults[idx]);
  },
});

let _searchTimer = null;
let _lastQuery = null;

async function fetchAndRender(query, { force = false } = {}) {
  const grid = $('ps-results');
  const countEl = $('ps-count');
  if (!grid) return;

  const q = query.trim();
  if (!force && q === _lastQuery) return;
  _lastQuery = q;

  grid.innerHTML = '<div class="empty-state"><div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div><div class="empty-title">Searching…</div></div>';

  const data = await api(`/api/player-search?q=${encodeURIComponent(q)}`);
  if (State.currentPage !== 'player-search' || !grid.isConnected) return;
  if (!data) {
    grid.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div>
        <div class="empty-title">Search failed — try again</div>
        <p class="text-secondary" style="font-size:var(--fs-85)">We could not reach player search. Check your connection and retry.</p>
        <div class="ps-state-actions" style="display:flex;gap:.5rem;flex-wrap:wrap;justify-content:center;margin-top:.6rem">
          <button type="button" class="btn btn-secondary btn-sm" data-click="player.search.retry">Retry</button>
          <button type="button" class="btn btn-ghost btn-sm" data-click="player.search.clear">Clear search</button>
        </div>
      </div>`;
    return;
  }

  const { results = [], total = 0, shown = 0 } = data;
  _lastResults = results;
  if (countEl) {
    countEl.textContent = q
      ? `${total} match${total === 1 ? '' : 'es'}${shown < total ? ` · showing top ${shown}` : ''}`
      : `${total} registered member${total === 1 ? '' : 's'}`;
  }

  if (!results.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div>
        <div class="empty-title">No players found</div>
        <p class="text-secondary" style="font-size:var(--fs-85)">No member matches “${esc(q)}”. Try fewer letters — typos are forgiven up to a point.</p>
        <div class="ps-state-actions" style="display:flex;gap:.5rem;flex-wrap:wrap;justify-content:center;margin-top:.6rem">
          <button type="button" class="btn btn-secondary btn-sm" data-click="player.search.retry">Retry</button>
          <button type="button" class="btn btn-ghost btn-sm" data-click="player.search.clear">Clear search</button>
        </div>
      </div>`;
    return;
  }

  grid.innerHTML = results.map((r, idx) => {
    const avatar = r.avatar || 'https://cdn.discordapp.com/embed/avatars/0.png';
    const displayName = playerDisplayName(r);
    const username = String(r.username || '').trim();
    const showDiscord = Boolean(username && displayName.toLowerCase() !== username.toLowerCase());
    const statusBadges = [
      r.onVacation ? badge('Vacation', 'cyan') : '',
      r.onLeave ? badge('Leave', 'purple') : ''
    ].filter(Boolean).join(' ');
    return `
      <button type="button" class="ps-card ps-card-btn" data-click="player.search.open-card" data-player-index="${idx}" aria-label="View player card for ${esc(displayName)}">
        <div class="ps-card-top">
          <img class="ps-avatar" src="${esc(avatar)}" alt="" loading="lazy"
               data-error="player.search.avatar-fallback" />
          <div class="ps-id-block">
            <div class="ps-ign">${esc(displayName)}</div>
            ${showDiscord ? `<div class="ps-discord">@${esc(username)}</div>` : ''}
          </div>
        </div>
        ${(r.sect || r.game_uid || statusBadges) ? `<div class="ps-meta">
          ${r.sect ? `<span class="ps-chip">${esc(r.sect)}</span>` : ''}
          ${r.game_uid ? `<span class="ps-chip mono">UID ${esc(r.game_uid)}</span>` : ''}
          ${statusBadges}
        </div>` : ''}
      </button>`;
  }).join('');
}

function ensurePsStyles() {
  if (document.getElementById('ps-styles')) return;
  const s = document.createElement('style');
  s.id = 'ps-styles';
  s.textContent = `
      .ps-searchbar { display:flex; gap:8px; align-items:center; }
      .ps-grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap:12px; }
      .ps-card { background:var(--ds-surface); border:1px solid var(--ds-border); border-radius:var(--ds-r-card); padding:16px; transition: border-color var(--ds-motion-fast); }
      .ps-card-btn { width:100%; text-align:left; font:inherit; color:inherit; cursor:pointer; }
      .ps-card-btn:focus-visible { outline:2px solid var(--ds-focus); outline-offset:2px; }
      .ps-player-card { display:flex; flex-direction:column; align-items:center; gap:8px; text-align:center; }
      .ps-player-card-avatar { width:72px; height:72px; margin-bottom:4px; }
      .ps-card-row { display:flex; justify-content:space-between; gap:16px; width:100%; padding:8px 0; border-top:1px solid var(--ds-border); font-size:14px; }
      .ps-card-row-k { color:var(--ds-text-muted); font-weight:600; }
      .ps-card:hover { border-color:var(--ds-border-control); }
      .ps-card-top { display:flex; align-items:center; gap:12px; }
      .ps-avatar { width:48px; height:48px; border-radius:50%; object-fit:cover; border:1px solid var(--ds-border); background:var(--ds-surface-raised); flex-shrink:0; }
      .ps-id-block { min-width:0; }
      .ps-ign { font-family:'Outfit',sans-serif; font-size:16px; font-weight:700; color:var(--ds-text); line-height:1.25; word-break:break-word; }
      .ps-discord { font-size:12px; color:var(--ds-text-muted); margin-top:2px; word-break:break-all; }
      .ps-meta { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }
      .ps-chip { display:inline-flex; align-items:center; gap:4px; font-size:12px; font-weight:600; padding:4px 8px; border-radius:var(--ds-r-full); background:var(--ds-accent-soft); border:1px solid var(--ds-border); color:var(--ds-text); }`;
  document.head.appendChild(s);
}

async function renderPlayerSearch() {
  ensurePsStyles();

  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <h2 class="page-header-title sr-only">Players</h2>
        <p class="page-header-sub">Find any member by In-Game Name or Discord username — case doesn't matter and small typos are forgiven. Tap a card to view the player card.</p>
      </div>
    </div>

    <div class="card mb-2">
      <div class="ps-searchbar">
        <div class="ps-search-field" style="position:relative;flex:1;display:flex;align-items:center;min-width:0">
          <input type="text" id="ps-input" class="input" aria-label="Search players by in-game name or Discord username" style="padding-right:2.6rem" placeholder="Type an IGN or Discord username… (leave empty to browse everyone)" autocomplete="off" spellcheck="false" />
          <button type="button" id="ps-clear" class="btn btn-ghost btn-sm" aria-label="Clear search" title="Clear search" hidden style="position:absolute;right:4px;min-height:32px;padding:0 .5rem">&times;</button>
        </div>
      </div>
      <div class="text-secondary" id="ps-count" style="font-size:var(--fs-78);margin-top:.5rem"></div>
    </div>

    <div class="ps-grid" id="ps-results"></div>
  `;

  const input = $('ps-input');
  const clearBtn = $('ps-clear');
  clearBtn?.addEventListener('click', clearPlayerSearch);
  input.addEventListener('input', () => {
    updatePsClearButton();
    clearTimeout(_searchTimer);
    _searchTimer = setTimeout(() => fetchAndRender(input.value), 250);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { clearTimeout(_searchTimer); fetchAndRender(input.value, { force: true }); }
  });


  // SH5: global search lands here pre-filtered via ?q=.
  const initialQ = new URLSearchParams(window.location.search).get('q') || '';
  if (initialQ) input.value = initialQ;
  updatePsClearButton();

  _lastQuery = null;
  await fetchAndRender(initialQ);

  if (State.currentPage !== 'player-search' || !input.isConnected) return;
  try { input.focus(); } catch {}
}

export { renderPlayerSearch };
