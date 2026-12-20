import { $, el, api, State, toast, initIcons, formatBrowserLocalTime, openOverlay, showOverlayConfirm, showUndoToast } from '../core.js';
import { escHtml, navigate } from '../app.js';
import { delegate } from '../js/delegated.js';
import { resolveListResponse, listErrorHtml, EVENTS_LOAD_ERROR } from '../js/list-state.js';
import { renderTournamentDirectory } from './tournaments.js';
import { getItemTimeMs, participantTimeMs, sortNewestFirst, sortSoonestFirst, sortUpcomingThenPast } from './eventSort.js';



delegate('error', {
  'user.events.icon-fallback': (element) => { element.replaceWith(''); },
});



delegate('click', {
  'user.events.retry-load': () => renderUserEvents(),
});

let cachedUserEvents = [];
let managedGuildServers = [];

function isHealerRoleName(name) {
  return /\bheal(?:er|ers|ing)?\b/i.test(String(name || ''));
}

function resolveManagedGuildForCreate(servers, filterId) {
  const guilds = (Array.isArray(servers) ? servers : []).filter((g) => g && g.id);
  if (!guilds.length) return null;
  const managedIds = guilds.map((g) => String(g.id));
  if (guilds.length === 1) return managedIds[0];
  const wanted = filterId && filterId !== 'all' ? String(filterId) : '';
  if (wanted && managedIds.includes(wanted)) return wanted;
  return managedIds[0];
}



let eventsLoadFailed = false;
let currentFilter = 'all';
let selectedServerFilter = 'all';


let selectedEventType = 'all';
let eventsSegment = 'events';

let renderToken = 0;




const rosterCheckedIds = new Set();
const rosterMissingIds = new Set();

async function verifyRosterExistence() {
  const grid = $('user-events-grid');
  if (!grid) return;
  const buttons = Array.from(grid.querySelectorAll('.btn-view-public-roster'));
  const toCheck = buttons
    .map(b => b.dataset.id)
    .filter(id => id && !rosterCheckedIds.has(id));
  if (toCheck.length) {
    await Promise.allSettled(toCheck.map(async id => {
      try {
        const res = await fetch(`/api/events/${encodeURIComponent(id)}/roster?_t=${Date.now()}`, { cache: 'no-store' });
        if (res.status === 404) rosterMissingIds.add(id);
      } catch {  }
      rosterCheckedIds.add(id);
    }));
  }
  applyRosterFlags(grid);
}

function applyRosterFlags(grid) {
  if (!rosterMissingIds.size) return;
  grid.querySelectorAll('.event-card').forEach(card => {
    const btn = card.querySelector('.btn-view-public-roster');
    if (!btn || !rosterMissingIds.has(btn.dataset.id)) return;
    btn.disabled = true;
    btn.title = 'This event no longer exists — roster unavailable';
    btn.textContent = 'Unavailable';
    if (!card.querySelector('.roster-missing-note')) {
      const note = el('div', 'roster-missing-note');
      note.textContent = 'This event is no longer available';
      card.appendChild(note);
    }
  });
}








function onUserEventsRoute() {
  return !State.currentPage || State.currentPage === 'user-events' || State.currentPage === 'tournaments';
}

async function restoreRegistration(ev) {
  const myReg = ev.my_registration;
  if (!myReg) return false;
  const status = myReg.status === 'waitlist' ? 'accepted' : (myReg.status || 'accepted');
  const res = await api(`/api/user-events/${ev.id}/register`, {
    method: 'POST',
    body: JSON.stringify({
      status,
      role_selected: myReg.role_selected || null,
      form_responses: ev.my_responses || {},
      note: myReg.note || '',
      team_id: myReg.team_id || null,
      is_healer: !!myReg.is_healer
    })
  });
  if (res && res.success) {
    toast('Registration restored.');
    if (onUserEventsRoute()) renderUserEvents();
    return true;
  }
  toast(res?.error || 'Failed to restore registration.', 'error');
  if (onUserEventsRoute()) renderUserEvents();
  return false;
}

async function cancelRegistrationWithUndo(ev) {
  const res = await api(`/api/user-events/${ev.id}/cancel`, { method: 'POST' });
  if (res && res.success) {
    showUndoToast(`Registration cancelled for "${ev.title}".`, () => restoreRegistration(ev));
    if (onUserEventsRoute()) renderUserEvents();
    return true;
  }
  toast(res?.error || 'Failed to cancel registration.', 'error');
  if (onUserEventsRoute()) renderUserEvents();
  return false;
}

function isHistoricalEvent(e, now) {
  const startMs = getItemTimeMs(e);
  return startMs < now || e.status === 'completed' || e.status === 'cancelled' || e.status === 'deleted';
}

function isUpcomingEvent(e, now, allEvents = null) {
  if (e.status === 'completed' || e.status === 'cancelled' || e.status === 'deleted') return false;
  const isPast = getItemTimeMs(e) < now;
  if (!isPast) return true;
  if (e.status === 'paused') return false;
  if (e.recurrence_type && e.recurrence_type !== 'none' && Array.isArray(allEvents)) {
    const seriesId = e.series_id || e.id;
    const hasFutureSession = allEvents.some(o =>
      o.id !== e.id &&
      (o.series_id || o.id) === seriesId &&
      getItemTimeMs(o) > now &&
      o.status !== 'completed' && o.status !== 'cancelled' && o.status !== 'deleted'
    );
    return !hasFutureSession;
  }
  return false;
}

export async function renderUserEvents(options = {}) {
  const container = $('page-content');
  if (!container) return;

  if (options.segment === 'tournaments' || options.segment === 'events') {
    eventsSegment = options.segment;
  }
  const segParam = new URLSearchParams(window.location.search).get('segment');
  if (segParam === 'tournaments' || segParam === 'events') {
    eventsSegment = segParam;
    syncSegmentUrl();
  } else if (!options.segment) {
    eventsSegment = State.currentPage === 'tournaments' ? 'tournaments' : 'events';
  }
  const routeAtStart = State.currentPage;

  const currentToken = ++renderToken;
  container.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading events...</p></div>';

  let response;
  try {
    response = await api('/api/user-events');
  } catch (err) {
    // The tournament directory has its own states and does not depend on
    // the events feed, so a failed events call must not blank it.
    if (eventsSegment !== 'tournaments') throw err;
    response = { items: [] };
  }
  if (currentToken !== renderToken) return;
  if (State.currentPage !== routeAtStart) return;



  const { failed, items } = resolveListResponse(response);
  eventsLoadFailed = failed;
  cachedUserEvents = items;

  managedGuildServers = [];
  if (State.user?.role === 'owner' || State.user?.role === 'server_admin') {
    const guildsResponse = await api('/api/my-guilds').catch(() => null);
    if (currentToken !== renderToken || State.currentPage !== routeAtStart) return;
    managedGuildServers = Array.isArray(guildsResponse) ? guildsResponse : [];
  }

  renderPageLayout();
}

function syncSegmentUrl() {
  const isTournaments = eventsSegment === 'tournaments';
  const nextPage = isTournaments ? 'tournaments' : 'user-events';
  State.currentPage = nextPage;
  if (typeof document !== 'undefined' && document.body && document.body.dataset) {
    document.body.dataset.page = nextPage;
  }
  if (!window.history || typeof window.history.replaceState !== 'function') return;
  const url = new URL(window.location.href);
  const path = isTournaments ? '/tournaments' : '/user-events';
  url.pathname = path;
  url.searchParams.delete('segment');
  window.history.replaceState({ pageId: nextPage }, '', path + url.search);
}

function renderPageLayout() {
  const container = $('page-content');
  if (!container) return;
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }

  const uniqueServers = [];
  const serverMap = new Map();
  cachedUserEvents.forEach(e => {
    const gId = e.guild_id || 'global';
    const gName = e.guild_name;
    if (gName && !serverMap.has(gId)) {
      serverMap.set(gId, gName);
    }
  });

  const seenNames = new Set();
  for (const [id, rawName] of serverMap.entries()) {
    let displayName = rawName;
    if (seenNames.has(rawName)) {
      displayName = `${rawName} (#${id.slice(-4)})`;
    } else {
      seenNames.add(rawName);
    }
    uniqueServers.push({ id, name: displayName });
  }

  const serverSelectOptionsHtml = uniqueServers.map(s =>
    `<option value="${escHtml(s.id)}" ${selectedServerFilter === s.id ? 'selected' : ''}>${escHtml(s.name)}</option>`
  ).join('');

  const canCreateDirect = (State.user?.role === 'owner' || State.user?.role === 'server_admin') && managedGuildServers.length > 0;
  const createButtonLabel = eventsSegment === 'tournaments' ? '+ Create tournament' : '+ Create event';

  function wireCreateDirectButton() {
    const createDirectBtn = $('btn-create-event-direct');
    if (!createDirectBtn) return;
    createDirectBtn.addEventListener('click', async () => {
      const resolvedGuildId = resolveManagedGuildForCreate(managedGuildServers, selectedServerFilter);
      if (!resolvedGuildId) {
        toast('No managed server available.', 'error');
        return;
      }
      const { openEventEditorModal } = await import('./guildEvents.js');
      const result = await openEventEditorModal(resolvedGuildId, null, {
        guilds: managedGuildServers,
        source: 'user-events',
        ...(eventsSegment === 'tournaments' ? { type: 'tournament' } : {})
      });
      if (result && result.saved && onUserEventsRoute()) renderUserEvents();
    });
  }

  const titleBlock = el('div', 'page-header');
  titleBlock.innerHTML = `
    <div>
      <h2>Events</h2>
      <p class="text-muted">${eventsSegment === 'tournaments'
        ? 'Brackets, standings and rules for every tournament.'
        : 'Sign up, check your role and see what is next.'}</p>
    </div>
    ${eventsSegment === 'tournaments' && canCreateDirect ? `
      <div class="page-header-actions">
        <button class="btn btn-primary" id="btn-create-event-direct" style="display:inline-flex; align-items:center; gap:6px;">
          <span>${createButtonLabel}</span>
        </button>
      </div>
    ` : ''}
  `;
  container.appendChild(titleBlock);

  // The Events/Tournaments switcher is now the shell section tab strip; the
  // old in-page control was removed.
  if (eventsSegment === 'tournaments') {
    const panel = el('div');
    panel.id = 'tournament-segment';
    panel.style.marginTop = '1rem';
    container.appendChild(panel);
    wireCreateDirectButton();
    void renderTournamentDirectory(panel);
    return;
  }

  const header = el('div', 'events-toolbar');
  header.innerHTML = `
    <div class="events-toolbar-row">
      <label class="filter-label" for="user-event-server-select">Server</label>
      <select id="user-event-server-select" class="input events-server-select" ${uniqueServers.length > 1 ? '' : 'disabled'} title="${uniqueServers.length > 1 ? 'Filter by server' : 'Only one server available'}">
        <option value="all" ${selectedServerFilter === 'all' ? 'selected' : ''}>All Servers (${cachedUserEvents.length})</option>
        ${serverSelectOptionsHtml}
      </select>
      ${canCreateDirect ? `
        <button class="btn btn-primary" id="btn-create-event-direct" style="display:inline-flex; align-items:center; gap:6px;">
          <span>${createButtonLabel}</span>
        </button>
      ` : ''}
    </div>
  `;
  container.appendChild(header);

  const filterRow = el('div', 'events-filter-row');
  filterRow.innerHTML = `
    <div class="ds-tabs" role="tablist" aria-label="Filter">
      <button type="button" role="tab" aria-selected="${currentFilter === 'all'}" id="btn-filter-all">Upcoming (${cachedUserEvents.filter(e => isUpcomingEvent(e, Date.now(), cachedUserEvents)).length})</button>
      <button type="button" role="tab" aria-selected="${currentFilter === 'registered'}" id="btn-filter-mine">My signups (${cachedUserEvents.filter(e => e.my_registration).length})</button>
      <button type="button" role="tab" aria-selected="${currentFilter === 'history'}" id="btn-filter-history">History (${cachedUserEvents.filter(e => isHistoricalEvent(e, Date.now())).length})</button>
    </div>
  `;

  const historyTypeBar = el('div', 'events-type-filter');
  historyTypeBar.id = 'event-type-bar';
  historyTypeBar.setAttribute('aria-label', 'Event type filter');
  const typeCount = (t) => cachedUserEvents.filter(e => t === 'all' || (e.event_type || 'standard') === t).length;
  historyTypeBar.innerHTML = `
    <button class="btn btn-sm ${selectedEventType === 'all' ? 'btn-primary' : 'btn-secondary'}" data-evtype="all">All (${typeCount('all')})</button>
    <button class="btn btn-sm ${selectedEventType === 'standard' ? 'btn-primary' : 'btn-secondary'}" data-evtype="standard">Standard (${typeCount('standard')})</button>
    <button class="btn btn-sm ${selectedEventType === 'giveaway' ? 'btn-primary' : 'btn-secondary'}" data-evtype="giveaway">Giveaway (${typeCount('giveaway')})</button>
    <button class="btn btn-sm ${selectedEventType === 'tournament' ? 'btn-primary' : 'btn-secondary'}" data-evtype="tournament">Tournament (${typeCount('tournament')})</button>
  `;
  filterRow.appendChild(historyTypeBar);
  container.appendChild(filterRow);
  historyTypeBar.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-evtype]');
    if (!btn) return;
    selectedEventType = btn.dataset.evtype;
    historyTypeBar.querySelectorAll('button[data-evtype]').forEach(b => {
      b.className = 'btn btn-sm ' + (b.dataset.evtype === selectedEventType ? 'btn-primary' : 'btn-secondary');
    });
    renderEventsList();
  });


  const eventsGrid = el('div');
  eventsGrid.id = 'user-events-grid';
  eventsGrid.className = 'events-grid';
  container.appendChild(eventsGrid);


  const serverSel = $('user-event-server-select');
  if (serverSel) {
    serverSel.addEventListener('change', (e) => {
      selectedServerFilter = e.target.value;
      renderEventsList();
    });
  }


  $('btn-filter-all').addEventListener('click', () => {
    currentFilter = 'all';
    renderPageLayout();
  });

  $('btn-filter-mine').addEventListener('click', () => {
    currentFilter = 'registered';
    renderPageLayout();
  });

  $('btn-filter-history').addEventListener('click', () => {
    currentFilter = 'history';
    renderPageLayout();
  });

  wireCreateDirectButton();


  renderEventsList();
  initIcons();
}

function renderEventsList() {
  const grid = $('user-events-grid');
  if (!grid) return;
  grid.innerHTML = '';

  const now = Date.now();
  let filtered = cachedUserEvents;
  if (selectedServerFilter !== 'all') {
    filtered = filtered.filter(e => e.guild_id === selectedServerFilter);
  }
  if (selectedEventType !== 'all') {
    filtered = filtered.filter(e => (e.event_type || 'standard') === selectedEventType);
  }

  if (currentFilter === 'history') {
    filtered = filtered.filter(e => {
      const isPast = getItemTimeMs(e) < now;
      const isHistorical = isPast || e.status === 'completed' || e.status === 'cancelled' || e.status === 'deleted';
      return isHistorical;
    });
  } else if (currentFilter === 'registered') {
    filtered = filtered.filter(e => e.my_registration && e.my_registration.status !== 'declined');
  } else {

    filtered = filtered.filter(e => isUpcomingEvent(e, now, cachedUserEvents));
  }


  if (currentFilter === 'history') {
    filtered = sortNewestFirst(filtered);
  } else if (currentFilter === 'registered') {
    filtered = sortUpcomingThenPast(filtered, (e) => isHistoricalEvent(e, now), getItemTimeMs);
  } else {
    filtered = sortSoonestFirst(filtered);
  }

  if (filtered.length === 0) {
    grid.style.display = 'block';



    if (eventsLoadFailed) {
      grid.innerHTML = listErrorHtml(EVENTS_LOAD_ERROR);
      return;
    }
    const noEventsMsg = currentFilter === 'history'
      ? 'No past event history recorded yet.'
      : (currentFilter === 'registered' ? 'You have not registered for any upcoming events yet.' : 'There are currently no active events scheduled.');
    grid.innerHTML = `
      <div class="empty-state" style="padding:4rem 1.5rem;">
        <div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg></div>
        <div class="empty-title">${currentFilter === 'history' ? 'No Past Event History' : (currentFilter === 'registered' ? 'No Active Event Signups' : 'No Upcoming Events')}</div>
        <div class="empty-sub">${noEventsMsg}</div>
        ${currentFilter === 'all' ? '<div style="margin-top:1rem;"><button type="button" class="btn btn-secondary" id="btn-empty-tournaments">See tournaments</button></div>' : ''}
      </div>
    `;
    grid.querySelector('#btn-empty-tournaments')?.addEventListener('click', () => {
      navigate('tournaments');
    });
    return;
  }

  grid.style.display = 'grid';
  filtered.forEach(ev => {
    const card = el('div', 'card event-card');

    const startTimeStr = formatBrowserLocalTime(ev.start_time || ev.timestamp);
    const capacityStr = ev.max_participants > 0 ? `${ev.participant_count}/${ev.max_participants}` : `${ev.participant_count} signed up (no limit)`;
    const isFull = ev.is_full;
    const myReg = ev.my_registration;





    let stateClass = '';

    let statusBadge = '<span class="badge badge-secondary">Not registered</span>';
    if (ev.status === 'paused') {
      statusBadge = '<span class="badge badge-danger">Paused</span>';
      stateClass = 'is-paused';
    } else if (myReg && myReg.status === 'accepted') {
      if (myReg.approval_status === 'pending') {
        statusBadge = '<span class="badge badge-warning">Pending approval</span>';
      } else {
        statusBadge = `<span class="badge badge-success">Signed up${myReg.role_selected ? `: ${escHtml(myReg.role_selected)}` : ''}</span>`;
      }
      stateClass = 'is-accepted';
    } else if (myReg?.status === 'waitlist') {
      statusBadge = '<span class="badge badge-warning">Waitlist</span>';
    } else if (myReg?.status === 'tentative') {
      statusBadge = '<span class="badge badge-info">Tentative</span>';
    } else if (myReg?.status === 'declined') {
      statusBadge = '<span class="badge badge-secondary">Declined</span>';
    } else if (currentFilter === 'history') {
      statusBadge = '<span class="badge badge-warning">Missed</span>';
      stateClass = 'is-missed';
    }

    if (stateClass) card.classList.add(stateClass);

    const rolesChips = (ev.event_roles || []).map(r => {
      const slotText = r.max_slots > 0 ? `${r.current_slots}/${r.max_slots}` : `${r.current_slots}`;
      const isMyRole = myReg?.role_selected === r.name;
      const isRoleFull = r.is_full;
      const roleIconHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
        ? `<img src="${escHtml(r.emoji)}" alt="Role Icon" style="width:15px; height:15px; border-radius:4px; object-fit:cover;" data-error="user.events.icon-fallback" />`
        : escHtml(r.emoji || '');

      return `<span class="chip ${isMyRole ? 'chip-brand' : (isRoleFull ? 'chip-muted' : '')}${r.current_slots === 0 ? ' role-pill-empty' : ''}">
        ${roleIconHtml} <strong>${escHtml(r.name)}</strong> (${slotText})
      </span>`;
    }).join(' ');

    const serverIconHtml = ev.guild_icon
      ? `<img src="${escHtml(ev.guild_icon)}" alt="Icon" style="width:17px; height:17px; border-radius:50%; object-fit:cover;" />`
      : '';

    let recurrenceBadge = '';
    if (ev.recurrence_type && ev.recurrence_type !== 'none') {
      const daysStr = Array.isArray(ev.recurrence_days) && ev.recurrence_days.length > 0 ? ` (${ev.recurrence_days.join(', ')})` : '';
      const weeksStr = ev.recurrence_weeks > 0 ? ` for ${ev.recurrence_weeks} weeks` : ' (Indefinitely)';
      recurrenceBadge = `<div class="event-recurrence">Repeats ${escHtml(ev.recurrence_type)}${escHtml(daysStr)}${escHtml(weeksStr)}</div>`;
    }

    const isPaused = ev.status === 'paused';
    const signupBtnHtml = isPaused
      ? `<button class="btn btn-secondary" disabled>Signups on hold</button>`
      : `<button class="btn btn-secondary btn-signup-event" data-id="${escHtml(ev.id)}">${myReg ? 'Edit signup' : 'Sign up'}</button>`;
    const typeLabel = ev.event_type === 'giveaway' ? 'Giveaway' : (ev.event_type === 'tournament' ? 'Tournament' : 'Standard');

    const tourneyBtnHtml = ev.event_type === 'tournament'
      ? `<a href="/tournament/${escHtml(ev.id)}" class="btn btn-danger" title="View tournament bracket">View bracket</a>`
      : '';

    card.innerHTML = `
      ${ev.banner_url ? `<div class="event-banner" style="background-image:url('${escHtml(ev.banner_url)}')"></div>` : ''}
      <div class="event-card-body">

        <div>
          <div class="event-card-top">
            <span class="chip chip-brand">${serverIconHtml} <span>${escHtml(ev.guild_name || 'MoonStep Server')}</span></span>
            <span class="chip">${typeLabel}</span>
            ${statusBadge}
          </div>

          <h3 class="event-title">${escHtml(ev.title)}</h3>

          ${recurrenceBadge}

          <div class="event-card-meta">
            <div><i data-lucide="alarm-clock" style="width:14px; height:14px; vertical-align:-2px;" aria-hidden="true"></i> <strong>Start:</strong> ${startTimeStr}</div>
            <div><strong>Capacity:</strong> ${capacityStr} ${isFull ? '<span class="event-full">(FULL)</span>' : ''}</div>
          </div>

          ${ev.description ? `<p class="event-desc">${escHtml(ev.description)}</p>` : ''}

          ${rolesChips ? `<div class="event-roles">${rolesChips}</div>` : ''}
        </div>

        <div class="event-card-actions">
          ${signupBtnHtml}
          ${tourneyBtnHtml}
          <button class="btn btn-secondary btn-view-public-roster" data-id="${escHtml(ev.id)}" title="View Event Roster & Signups">
            Roster
          </button>
        </div>

      </div>
    `;

    const mainSignupBtn = card.querySelector('.btn-signup-event');
    if (mainSignupBtn) {
      mainSignupBtn.addEventListener('click', () => {
        openEventSheet(ev);
      });
    }

    card.querySelector('.btn-view-public-roster').addEventListener('click', () => {
      openEventSheet(ev, 'roster');
    });

    grid.appendChild(card);
  });


  verifyRosterExistence();
  initIcons();


  const urlParams = new URLSearchParams(window.location.search);
  const targetId = urlParams.get('id');
  if (targetId) {
    const targetEv = cachedUserEvents.find(e => e.id === targetId);
    if (targetEv) {
      openPublicRosterModal(targetEv);
    }
  }
  const signupId = urlParams.get('signup');
  if (signupId) {
    const targetEv = cachedUserEvents.find(e => String(e.id) === String(signupId));
    if (targetEv) {
      if (window.history?.replaceState) {
        const clean = new URL(window.location.href);
        clean.searchParams.delete('signup');
        window.history.replaceState({}, '', clean.pathname + clean.search);
      }
      openEventSheet(targetEv);
    }
  }
}

function rosterDetailsHtml(details) {
  const { eventRoles = [], participants = [] } = details;

  const orderedParticipants = sortNewestFirst(participants, participantTimeMs);
  const accepted = orderedParticipants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved');
  const waitlist = sortSoonestFirst(participants, participantTimeMs).filter(p => p.status === 'waitlist');
  const tentative = orderedParticipants.filter(p => p.status === 'tentative');

  let html = `
    <div class="roster-stats">
      <div class="roster-stat accepted">
        <div class="roster-stat-value">${accepted.length}</div>
        <div class="roster-stat-label">Accepted</div>
      </div>
      <div class="roster-stat waitlist">
        <div class="roster-stat-value">${waitlist.length}</div>
        <div class="roster-stat-label">Waitlist</div>
      </div>
      <div class="roster-stat tentative">
        <div class="roster-stat-value">${tentative.length}</div>
        <div class="roster-stat-label">Tentative</div>
      </div>
    </div>
  `;

  if (eventRoles.length > 0) {
    html += `<h4 class="roster-section-title">Signed-Up Classes & Roles</h4>`;
    eventRoles.forEach(r => {
      const roleParticipants = accepted.filter(p => p.role_selected === r.name);
      const roleIconHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
        ? `<img src="${escHtml(r.emoji)}" alt="Icon" style="width:18px; height:18px; border-radius:4px; object-fit:cover;" data-error="user.events.icon-fallback" />`
        : escHtml(r.emoji || '');

      const maxStr = r.max_slots > 0 ? `(${roleParticipants.length}/${r.max_slots})` : `(${roleParticipants.length})`;

      html += `
        <div class="roster-role-block">
          <div class="roster-role-header">
            ${roleIconHtml} <span>${escHtml(r.name)}</span> <span class="roster-role-max">${maxStr}</span>
          </div>
          ${roleParticipants.length > 0 ? `
            <div class="chip-row">
              ${roleParticipants.map(p => `
                <span class="chip chip-brand">
                  ${escHtml(p.username)}${p.check_in_time ? ' (checked in)' : ''}
                </span>
              `).join('')}
            </div>
          ` : '<span class="text-muted text-sm">No participants signed up for this role yet.</span>'}
        </div>
      `;
    });
  } else {
    html += `
      <div class="roster-role-block">
        <h4 class="roster-section-title">Registered Members</h4>
        ${accepted.length > 0 ? `
          <div class="chip-row">
            ${accepted.map(p => `<span class="chip chip-brand">${escHtml(p.username)}</span>`).join('')}
          </div>
        ` : '<span class="text-muted text-sm">No signups yet.</span>'}
      </div>
    `;
  }

  return html;
}

async function loadRosterInto(container, ev) {
  const details = await api(`/api/events/${ev.id}/roster`);
  if (!container.isConnected) return;
  if (!details || !details.event) {
    rosterMissingIds.add(ev.id);
    rosterCheckedIds.add(ev.id);
    const grid = $('user-events-grid');
    if (grid) applyRosterFlags(grid);
    container.innerHTML = '<div class="empty-state" style="color:var(--danger)"><div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div><div class="empty-title">Event Not Found</div><div class="empty-sub">This event no longer exists — its roster was removed.</div></div>';
    return;
  }
  container.innerHTML = rosterDetailsHtml(details);
}

export async function openEventSheet(ev, initialTab = 'details') {
  const myRegEarly = ev.my_registration;
  if (initialTab !== 'roster' && !ev.is_paused && ev.status !== 'paused') {
    if (!State.user?.game_username) {
      const pData = await api('/api/user/profile');
      if (pData && pData.profile && pData.profile.game_username) {
        if (!State.user) State.user = {};
        State.user.game_username = pData.profile.game_username;
      }
    }
    const userIgn = State.user?.game_username?.trim();
    if (!userIgn) {
      const gate = openOverlay({
        title: 'Set your in-game name first',
        bodyText: 'Set your in-game name on your profile before registering for events.',
        confirmLabel: 'Go to My Profile',
        cancelLabel: 'Cancel',
        onConfirm: () => { navigate('user-profile'); }
      });
      await gate.promise;
      return;
    }
  }

  const myReg = ev.my_registration;
  const roles = ev.event_roles || [];
  const fields = ev.custom_fields || [];
  const myResponses = ev.my_responses || {};
  const startTimeStr = formatBrowserLocalTime(ev.start_time || ev.timestamp);
  const capacityStr = ev.max_participants > 0 ? `${ev.participant_count}/${ev.max_participants}` : `${ev.participant_count} signed up (no limit)`;
  const typeLabel = ev.event_type === 'giveaway' ? 'Giveaway' : (ev.event_type === 'tournament' ? 'Tournament' : 'Standard');
  const serverIconHtml = ev.guild_icon
    ? `<img src="${escHtml(ev.guild_icon)}" alt="Icon" style="width:20px; height:20px; border-radius:50%; object-fit:cover;" />`
    : '';
  const drawnWinners = Array.isArray(ev.winners) ? [...ev.winners] : [];
  if (drawnWinners.length === 0 && typeof ev.winners_json === 'string' && ev.winners_json.trim()) {
    try {
      const parsedWinners = JSON.parse(ev.winners_json);
      if (Array.isArray(parsedWinners)) drawnWinners.push(...parsedWinners);
    } catch {}
  }
  const winnerLabel = (w) => (w && typeof w === 'object') ? (w.username || w.user_id || 'Winner') : String(w ?? 'Winner');
  const canDrawGiveaway = ev.event_type === 'giveaway' && Boolean(State.user) && (
    String(State.user.userId) === String(ev.leader_id) ||
    State.user.role === 'owner' ||
    State.user.role === 'server_admin' ||
    (Array.isArray(State.user.managedGuilds) && State.user.managedGuilds.map(String).includes(String(ev.guild_id)))
  );

  const defaultRole = myReg?.role_selected || roles.find(r => !r.is_full)?.name || roles[0]?.name || 'DPS';
  const defaultRoleOptions = [
    { name: 'Tank', label: 'Tank (defense and crowd control)' },
    { name: 'Healer', label: 'Healer (support)' },
    { name: 'DPS', label: 'DPS (offense)' },
  ];
  const defaultRolesHtml = defaultRoleOptions.map((r) => {
    const isSelected = defaultRole === r.name;
    return `
      <label class="role-option ${isSelected ? 'selected' : ''}">
        <div class="role-option-main">
          <input type="radio" name="event-role-radio" value="${r.name}" ${isSelected ? 'checked' : ''}>
          <span style="font-weight:600;">${r.label}</span>
        </div>
      </label>
    `;
  }).join('');
  const rolesHtml = roles.map((r) => {
    const isSelected = defaultRole === r.name;
    const isFull = r.is_full;
    const roleDisabled = isFull && !isSelected;
    const roleIconHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
      ? `<img src="${escHtml(r.emoji)}" alt="Role Icon" style="width:22px; height:22px; border-radius:4px; object-fit:cover;" data-error="user.events.icon-fallback" />`
      : `<span style="font-size:1.2rem;">${escHtml(r.emoji || '')}</span>`;
    const slotsText = r.max_slots > 0 ? `${r.current_slots}/${r.max_slots} taken` : `${r.current_slots} signed up`;
    return `
      <label class="role-option ${isSelected ? 'selected' : ''}" ${roleDisabled ? 'aria-disabled="true"' : ''}>
        <div class="role-option-main">
          <input type="radio" name="event-role-radio" value="${escHtml(r.name)}" ${isSelected ? 'checked' : ''} ${roleDisabled ? 'disabled' : ''}>
          ${roleIconHtml}
          <span style="font-weight:600;">${escHtml(r.name)}</span>
        </div>
        <span class="role-option-slots ${isFull ? 'full' : ''}">
          ${slotsText}${isFull ? ' · Full — waitlist' : ''}
        </span>
      </label>
    `;
  }).join('');

  const fieldsHtml = fields.map(f => {
    const val = myResponses[f.id] || '';
    if (f.field_type === 'textarea') {
      return `
        <div class="form-group">
          <label class="form-label" for="cf-${escHtml(f.id)}">${escHtml(f.label)} ${f.required ? '*' : ''}</label>
          <textarea id="cf-${escHtml(f.id)}" class="input custom-field-input" data-fid="${escHtml(f.id)}" ${f.required ? 'required' : ''} rows="3">${escHtml(val)}</textarea>
        </div>
      `;
    }
    if (f.field_type === 'select' && Array.isArray(f.options) && f.options.length > 0) {
      const opts = f.options.map(o => `<option value="${escHtml(o)}" ${String(val) === String(o) ? 'selected' : ''}>${escHtml(o)}</option>`).join('');
      return `
        <div class="form-group">
          <label class="form-label" for="cf-${escHtml(f.id)}">${escHtml(f.label)} ${f.required ? '*' : ''}</label>
          <select id="cf-${escHtml(f.id)}" class="input custom-field-input" data-fid="${escHtml(f.id)}" ${f.required ? 'required' : ''}>
            <option value="">Select…</option>
            ${opts}
          </select>
        </div>
      `;
    }
    return `
      <div class="form-group">
        <label class="form-label" for="cf-${escHtml(f.id)}">${escHtml(f.label)} ${f.required ? '*' : ''}</label>
        <input id="cf-${escHtml(f.id)}" type="${f.field_type === 'number' ? 'number' : 'text'}" class="input custom-field-input" data-fid="${escHtml(f.id)}" value="${escHtml(val)}" ${f.required ? 'required' : ''}>
      </div>
    `;
  }).join('');

  const tourneyLinkHtml = ev.event_type === 'tournament'
    ? `<a href="/tournament/${escHtml(ev.id)}" class="btn btn-sm btn-danger">View bracket</a>`
    : '';

  const bodyHtml = `
    <div class="ds-tabs" role="tablist" aria-label="Event">
      <button type="button" role="tab" data-sheet-tab="details" aria-selected="${initialTab !== 'roster'}">Details</button>
      <button type="button" role="tab" data-sheet-tab="roster" aria-selected="${initialTab === 'roster'}">Roster</button>
    </div>

    <div id="ev-sheet-details" ${initialTab === 'roster' ? 'hidden' : ''}>
      <p class="text-muted" style="margin-top:0.75rem;">
        <span class="chip chip-brand">${serverIconHtml} <span>${escHtml(ev.guild_name || 'MoonStep Server')}</span></span>
        <span class="chip">${typeLabel}</span>
      </p>
      <p><strong>When:</strong> ${escHtml(startTimeStr)}<br>
      <strong>Capacity:</strong> ${escHtml(capacityStr)}${ev.is_full ? ' <span class="event-full">(FULL)</span>' : ''}</p>
      ${ev.description ? `<p>${escHtml(ev.description)}</p>` : ''}
      ${canDrawGiveaway ? `
        <div class="event-organizer-tools" style="border:1px solid var(--border); border-radius:12px; padding:12px; margin:12px 0; background:var(--bg-surface);">
          <h3 style="margin:0 0 6px; font-size:0.95rem;">Organizer tools</h3>
          <p class="text-muted" style="margin:0 0 8px;">This giveaway draws ${Math.max(1, parseInt(ev.winner_count, 10) || 1)} winner(s) from ${ev.participant_count || 0} entries. Drawing closes the giveaway and posts the winners.</p>
          ${drawnWinners.length > 0 ? `<p style="margin:0 0 8px;"><strong>Drawn winners:</strong> ${drawnWinners.map(w => escHtml(winnerLabel(w))).join(', ')}</p>` : ''}
          <button type="button" class="btn btn-secondary" id="btn-giveaway-draw" ${drawnWinners.length > 0 ? 'disabled' : ''}>${drawnWinners.length > 0 ? 'Winners drawn' : 'Draw winners'}</button>
        </div>
      ` : ''}
      ${ev.is_full ? '<p class="text-muted">This event is full — signing up joins the waitlist.</p>' : ''}
      <form id="event-reg-form">
        <div class="form-group">
          <label class="form-label" for="reg-status-select">Attendance</label>
          <select class="input" id="reg-status-select" style="width:100%; font-weight:600;">
            <option value="accepted" ${!myReg || myReg.status === 'accepted' || myReg.status === 'waitlist' ? 'selected' : ''}>Attending</option>
            <option value="tentative" ${myReg?.status === 'tentative' ? 'selected' : ''}>Tentative (Maybe)</option>
            <option value="declined" ${myReg?.status === 'declined' ? 'selected' : ''}>Declined (Not Attending)</option>
          </select>
        </div>
        <div class="form-group">
          <span class="form-label" id="reg-role-label">Role</span>
          <div role="radiogroup" aria-labelledby="reg-role-label">${roles.length > 0 ? rolesHtml : defaultRolesHtml}</div>
        </div>
        ${fields.length > 0 ? `
          <div class="form-group" style="border-top:1px solid var(--border); padding-top:1rem;">
            <span class="form-label">Event Registration Form</span>
            <div>${fieldsHtml}</div>
          </div>
        ` : ''}
        <div class="form-group">
          <label class="form-label" for="reg-note">Note for the leader <span class="text-muted">(optional)</span></label>
          <input id="reg-note" class="input" type="text" maxlength="500" placeholder="e.g. I can swap to Tank if needed" value="${escHtml(myReg?.note || '')}">
        </div>
        ${ev.event_type === 'tournament' && ev.tournament_format === '3v3' ? `
        ${ev.team_mode === 'fixed' ? `
        <div class="form-group">
          <label class="form-label" for="reg-team-name">Team name <span class="text-muted">(fixed teams — all 3 players enter the exact same name)</span></label>
          <input id="reg-team-name" class="input" type="text" maxlength="30" placeholder="e.g. Alpha" value="${escHtml(myReg?.team_id || '')}">
        </div>` : ''}
        <div class="form-group">
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer;">
            <input type="checkbox" id="reg-is-healer" ${(myReg ? myReg.is_healer : isHealerRoleName(defaultRole)) ? 'checked' : ''}> I play as Healer <span class="text-muted">(at most 1 healer per team)</span>
          </label>
        </div>` : ''}
        <div class="modal-actions">
          ${myReg ? '<button type="button" class="btn btn-danger" id="reg-cancel-signup">Cancel signup</button>' : ''}
          <button type="submit" class="btn btn-primary" id="reg-submit-btn">${myReg ? 'Save registration' : 'Confirm signup'}</button>
        </div>
      </form>
    </div>

    <div id="ev-sheet-roster" ${initialTab === 'roster' ? '' : 'hidden'}>
      <div style="display:flex; gap:0.5rem; flex-wrap:wrap; margin:0.75rem 0;">
        ${tourneyLinkHtml}
        <a href="/roster/${escHtml(ev.id)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary" title="Open public shareable web page in a new tab">Shareable link</a>
        <button type="button" class="btn btn-sm btn-secondary" id="btn-copy-roster-link">Copy Link</button>
      </div>
      <div id="public-roster-content">
        <div class="loading-spinner-wrap" style="padding:2rem;"><div class="loading-spinner"></div><p>Loading roster...</p></div>
      </div>
    </div>
  `;

  const handle = openOverlay({
    title: ev.title,
    bodyHtml,
    variant: 'dialog',
    size: 'lg',
    showClose: true
  });
  const panel = handle.element;

  let rosterLoaded = false;
  const ensureRoster = () => {
    if (rosterLoaded) return;
    rosterLoaded = true;
    loadRosterInto(panel.querySelector('#public-roster-content'), ev);
  };

  panel.querySelectorAll('[data-sheet-tab]').forEach(tabBtn => {
    tabBtn.addEventListener('click', () => {
      const which = tabBtn.dataset.sheetTab;
      panel.querySelectorAll('[data-sheet-tab]').forEach(b => b.setAttribute('aria-selected', String(b === tabBtn)));
      panel.querySelector('#ev-sheet-details').hidden = which !== 'details';
      panel.querySelector('#ev-sheet-roster').hidden = which !== 'roster';
      if (which === 'roster') ensureRoster();
    });
  });
  if (initialTab === 'roster') ensureRoster();

  panel.querySelector('#btn-copy-roster-link')?.addEventListener('click', () => {
    const shareUrl = `${window.location.origin}/roster/${ev.id}`;
    navigator.clipboard.writeText(shareUrl).then(() => {
      toast('Shareable roster link copied to clipboard');
    }).catch(() => {
      toast(`Shareable roster link: ${shareUrl}`, 'info');
    });
  });

  panel.querySelector('#btn-giveaway-draw')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    const winnerCount = Math.max(1, parseInt(ev.winner_count, 10) || 1);
    const approved = await showOverlayConfirm({
      title: 'Draw giveaway winners?',
      bodyText: `Picks ${winnerCount} winner(s) from ${ev.participant_count || 0} entries. The giveaway closes, the list replaces any previous winners, and the card updates for everyone.`,
      confirmLabel: 'Draw winners',
      cancelLabel: 'Cancel',
    });
    if (!approved) return;
    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = 'Drawing…';
    const res = await api(`/api/events/${ev.id}/giveaway/draw`, { method: 'POST' });
    if (res && res.success) {
      const names = (res.winners || []).map(winnerLabel).join(', ');
      toast(names ? `Winners: ${names}` : 'Winners drawn.');
      handle.close(true);
      if (onUserEventsRoute()) renderUserEvents();
      return;
    }
    toast(res?.error || 'Failed to draw winners.', 'error');
    btn.disabled = false;
    btn.textContent = original;
  });

  panel.querySelector('#reg-cancel-signup')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    const ok = await cancelRegistrationWithUndo(ev);
    if (ok) handle.close(false);
    else btn.disabled = false;
  });

  const form = panel.querySelector('#event-reg-form');
  panel.querySelectorAll('input[name="event-role-radio"]').forEach(radio => {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      const isHealerEl = panel.querySelector('#reg-is-healer');
      if (isHealerEl) isHealerEl.checked = isHealerRoleName(radio.value);
    });
  });
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = panel.querySelector('#reg-submit-btn');
    if (submitBtn && submitBtn.disabled) return;
    const originalLabel = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting…';
    }
    const status = panel.querySelector('#reg-status-select').value;
    const selectedRoleEl = panel.querySelector('input[name="event-role-radio"]:checked');
    const role_selected = selectedRoleEl ? selectedRoleEl.value : null;
    const form_responses = {};
    panel.querySelectorAll('.custom-field-input').forEach(inp => {
      form_responses[inp.dataset.fid] = inp.value.trim();
    });
    const note = panel.querySelector('#reg-note')?.value.trim() || '';
    const regBody = { status, role_selected, form_responses, note };
    const teamNameEl = panel.querySelector('#reg-team-name');
    if (teamNameEl) regBody.team_id = teamNameEl.value.trim() || null;
    const isHealerEl = panel.querySelector('#reg-is-healer');
    if (isHealerEl) regBody.is_healer = isHealerEl.checked;
    const res = await api(`/api/user-events/${ev.id}/register`, {
      method: 'POST',
      body: JSON.stringify(regBody)
    });
    if (res && res.success) {
      if (res.status === 'waitlist') {
        toast('Event full — you have been placed on the waitlist', 'info');
      } else if (res.approval_status === 'pending') {
        toast('Registration submitted! Pending host approval.', 'info');
      } else if (status === 'declined') {
        toast('Marked as declined.');
      } else if (status === 'tentative') {
        toast('Marked as tentative.');
      } else {
        toast('Registration updated');
      }
      handle.close(true);
      if (onUserEventsRoute()) renderUserEvents();
      return;
    }
    toast(res?.error || 'Failed to submit registration.', 'error');
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = originalLabel;
    }
  });

  return handle;
}

// Backwards-compatible name: roster deep links (?id=) open the sheet's Roster tab.
export async function openPublicRosterModal(ev) {
  return openEventSheet(ev, 'roster');
}
