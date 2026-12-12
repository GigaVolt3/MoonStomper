import { $, el, api, State, toast, showModal, closeModal, closeBackdrop, enhanceModal, initIcons, formatBrowserLocalTime, showConfirmDialog } from '../core.js';
import { escHtml, navigate } from '../app.js';
import { delegate } from '../js/delegated.js';
import { resolveListResponse, listErrorHtml, EVENTS_LOAD_ERROR } from '../js/list-state.js';



delegate('error', {
  'user.events.icon-fallback': (element) => { element.replaceWith(''); },
});



delegate('click', {
  'user.events.retry-load': () => renderUserEvents(),
});

let cachedUserEvents = [];



let eventsLoadFailed = false;
let currentFilter = 'all';
let selectedServerFilter = 'all';


let selectedHistoryType = 'all';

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








function isUpcomingEvent(e, now, allEvents = null) {
  if (e.status === 'completed' || e.status === 'cancelled' || e.status === 'deleted') return false;
  const isPast = (e.start_time || e.timestamp) < now;
  if (!isPast || e.status === 'paused') return true;
  if (e.recurrence_type && e.recurrence_type !== 'none' && Array.isArray(allEvents)) {
    const seriesId = e.series_id || e.id;
    const hasFutureSession = allEvents.some(o =>
      o.id !== e.id &&
      (o.series_id || o.id) === seriesId &&
      (o.start_time || o.timestamp || 0) > now &&
      o.status !== 'completed' && o.status !== 'cancelled' && o.status !== 'deleted'
    );
    return !hasFutureSession;
  }
  return false;
}

export async function renderUserEvents() {
  const container = $('page-content');
  if (!container) return;

  const currentToken = ++renderToken;
  container.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading events...</p></div>';

  const response = await api('/api/user-events');
  if (currentToken !== renderToken) return;



  const { failed, items } = resolveListResponse(response);
  eventsLoadFailed = failed;
  cachedUserEvents = items;

  renderPageLayout();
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


  const header = el('div', 'page-header');
  header.innerHTML = `
    <div>
      <div class="page-header-title">Community Events & Signups</div>
      <p class="page-header-sub">Browse upcoming server events, register with your preferred role, and manage your signups.</p>
    </div>
    <div class="page-header-actions">
      ${uniqueServers.length > 1 ? `
        <label class="filter-label" for="user-event-server-select">Server</label>
        <select id="user-event-server-select" class="input">
          <option value="all" ${selectedServerFilter === 'all' ? 'selected' : ''}>All Servers (${cachedUserEvents.length})</option>
          ${serverSelectOptionsHtml}
        </select>
      ` : ''}
      <button class="btn ${currentFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" id="btn-filter-all">Upcoming Events (${cachedUserEvents.filter(e => isUpcomingEvent(e, Date.now(), cachedUserEvents)).length})</button>
      <button class="btn ${currentFilter === 'registered' ? 'btn-primary' : 'btn-secondary'}" id="btn-filter-mine">
        My Signups (${cachedUserEvents.filter(e => e.my_registration).length})
      </button>
      <button class="btn ${currentFilter === 'history' ? 'btn-primary' : 'btn-secondary'}" id="btn-filter-history">
        Event history (${cachedUserEvents.filter(e => (e.start_time || e.timestamp) < Date.now() && e.status !== 'paused').length})
      </button>
      ${(State.user?.role === 'owner' || State.user?.role === 'server_admin') ? `
        <button class="btn btn-primary" id="btn-create-event-direct" style="display:inline-flex; align-items:center; gap:6px;">
          <span>+ Create Event</span>
        </button>
      ` : ''}
    </div>
  `;
  container.appendChild(header);



  const historyTypeBar = el('div');
  historyTypeBar.id = 'history-type-bar';
  historyTypeBar.className = 'flex gap-2';
  historyTypeBar.style.cssText = `display:${currentFilter === 'history' ? 'flex' : 'none'}; flex-wrap:wrap; margin:8px 0 0;`;
  historyTypeBar.innerHTML = `
    <button class="btn btn-sm ${selectedHistoryType === 'all' ? 'btn-primary' : 'btn-secondary'}" data-htype="all">All History (${cachedUserEvents.filter(e => { const isPast = (e.start_time || e.timestamp) < Date.now(); return isPast && e.status !== 'paused'; }).length})</button>
    <button class="btn btn-sm ${selectedHistoryType === 'standard' ? 'btn-primary' : 'btn-secondary'}" data-htype="standard">Standard (${cachedUserEvents.filter(e => { const isPast = (e.start_time || e.timestamp) < Date.now(); return isPast && e.status !== 'paused' && (e.event_type || 'standard') === 'standard'; }).length})</button>
    <button class="btn btn-sm ${selectedHistoryType === 'giveaway' ? 'btn-primary' : 'btn-secondary'}" data-htype="giveaway">Giveaway (${cachedUserEvents.filter(e => { const isPast = (e.start_time || e.timestamp) < Date.now(); return isPast && e.status !== 'paused' && e.event_type === 'giveaway'; }).length})</button>
    <button class="btn btn-sm ${selectedHistoryType === 'tournament' ? 'btn-primary' : 'btn-secondary'}" data-htype="tournament">Tournament (${cachedUserEvents.filter(e => { const isPast = (e.start_time || e.timestamp) < Date.now(); return isPast && e.status !== 'paused' && e.event_type === 'tournament'; }).length})</button>
  `;
  container.appendChild(historyTypeBar);
  historyTypeBar.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-htype]');
    if (!btn) return;
    selectedHistoryType = btn.dataset.htype;
    historyTypeBar.querySelectorAll('button[data-htype]').forEach(b => {
      b.className = 'btn btn-sm ' + (b.dataset.htype === selectedHistoryType ? 'btn-primary' : 'btn-secondary');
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

  const createDirectBtn = $('btn-create-event-direct');
  if (createDirectBtn) {
    createDirectBtn.addEventListener('click', () => {
      navigate('guild-events');
    });
  }


  const htBar = $('history-type-bar');
  if (htBar) htBar.style.display = currentFilter === 'history' ? 'flex' : 'none';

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

  if (currentFilter === 'history') {
    filtered = filtered.filter(e => {
      const isPast = (e.start_time || e.timestamp) < now;
      const isHistorical = (isPast && e.status !== 'paused') || e.status === 'completed' || e.status === 'cancelled' || e.status === 'deleted';
      if (!isHistorical) return false;

      if (selectedHistoryType !== 'all') {
        const evType = e.event_type || 'standard';
        if (evType !== selectedHistoryType) return false;
      }
      return true;
    });
  } else if (currentFilter === 'registered') {
    filtered = filtered.filter(e => e.my_registration && e.my_registration.status !== 'declined');
  } else {

    filtered = filtered.filter(e => isUpcomingEvent(e, now, cachedUserEvents));
  }


  filtered.sort((a, b) => {
    const tA = a.start_time || a.timestamp;
    const tB = b.start_time || b.timestamp;
    return currentFilter === 'history' ? (tB - tA) : (tA - tB);
  });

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
      </div>
    `;
    return;
  }

  grid.style.display = 'grid';
  filtered.forEach(ev => {
    const card = el('div', 'card event-card');

    const startTimeStr = formatBrowserLocalTime(ev.start_time || ev.timestamp);
    const capacityStr = ev.max_participants > 0 ? `${ev.participant_count}/${ev.max_participants}` : `${ev.participant_count} (Unlimited)`;
    const isFull = ev.is_full;
    const myReg = ev.my_registration;





    let stateClass = '';

    let statusBadge = '<span class="badge badge-secondary">Not Registered</span>';
    if (ev.status === 'paused') {
      statusBadge = '<span class="badge badge-danger">Suspended / Paused</span>';
      stateClass = 'is-paused';
    } else if (myReg && myReg.status === 'accepted') {
      if (myReg.approval_status === 'pending') {
        statusBadge = '<span class="badge badge-warning">Pending Approval</span>';
      } else {
        statusBadge = `<span class="badge badge-success">Signed Up${myReg.role_selected ? `: ${escHtml(myReg.role_selected)}` : ''}</span>`;
      }
      stateClass = 'is-accepted';
    } else if (currentFilter === 'history') {
      statusBadge = '<span class="badge badge-warning">Missed Event</span>';
      stateClass = 'is-missed';
    } else if (myReg) {
      if (myReg.status === 'waitlist') {
        statusBadge = '<span class="badge badge-warning">On Waitlist</span>';
      } else if (myReg.status === 'tentative') {
        statusBadge = '<span class="badge badge-info">Tentative (Maybe)</span>';
      } else if (myReg.status === 'declined') {
        statusBadge = '<span class="badge badge-secondary">Declined</span>';
      }
    }

    if (stateClass) card.classList.add(stateClass);

    const rolesChips = (ev.event_roles || []).map(r => {
      const slotText = r.max_slots > 0 ? `${r.current_slots}/${r.max_slots}` : `${r.current_slots}`;
      const isMyRole = myReg?.role_selected === r.name;
      const isRoleFull = r.is_full;
      const roleIconHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
        ? `<img src="${escHtml(r.emoji)}" alt="Role Icon" style="width:15px; height:15px; border-radius:4px; object-fit:cover;" data-error="user.events.icon-fallback" />`
        : escHtml(r.emoji || '');

      return `<span class="chip ${isMyRole ? 'chip-brand' : (isRoleFull ? 'chip-muted' : '')}">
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
      ? `<button class="btn btn-secondary" disabled>Signups On Hold</button>`
      : `<button class="btn btn-primary btn-signup-event" data-id="${escHtml(ev.id)}">${myReg ? 'Edit Signup' : 'Register Now'}</button>`;

    const tourneyBtnHtml = ev.event_type === 'tournament'
      ? `<a href="/tournament/${escHtml(ev.id)}" target="_blank" rel="noopener noreferrer" class="btn btn-danger" title="View Live Tournament Brackets & Matches">Bracket ↗</a>`
      : '';

    card.innerHTML = `
      ${ev.banner_url ? `<div class="event-banner" style="background-image:url('${escHtml(ev.banner_url)}')"></div>` : ''}
      <div class="event-card-body">

        <div>
          <div class="event-card-top">
            <span class="chip chip-brand">${serverIconHtml} <span>${escHtml(ev.guild_name || 'MoonStep Server')}</span></span>
            ${statusBadge}
          </div>

          <h3 class="event-title">${escHtml(ev.title)}</h3>

          ${recurrenceBadge}

          <div class="event-card-meta">
            <div>⏰ <strong>Start:</strong> ${startTimeStr}</div>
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
          ${myReg ? `<button class="btn btn-danger btn-icon-only btn-cancel-signup" data-id="${escHtml(ev.id)}" title="Cancel Registration" aria-label="Cancel registration">Cancel signup</button>` : ''}
        </div>

      </div>
    `;

    const mainSignupBtn = card.querySelector('.btn-signup-event');
    if (mainSignupBtn) {
      mainSignupBtn.addEventListener('click', () => {
        openRegistrationModal(ev);
      });
    }

    card.querySelector('.btn-view-public-roster').addEventListener('click', () => {
      openPublicRosterModal(ev);
    });

    const cancelBtn = card.querySelector('.btn-cancel-signup');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', async () => {
        if (!(await showConfirmDialog(`Cancel your registration for "${ev.title}"?`))) return;

        cancelBtn.disabled = true;
        cancelBtn.textContent = 'Canceling...';
        const res = await api(`/api/user-events/${ev.id}/cancel`, { method: 'POST' });
        if (res && res.success) {
          toast('Registration canceled.');
          renderUserEvents();
        } else {
          cancelBtn.disabled = false;
          cancelBtn.textContent = 'Cancel Registration';
          toast(res?.error || 'Failed to cancel registration.', 'error');
          renderUserEvents();
        }
      });
    }

    grid.appendChild(card);
  });


  verifyRosterExistence();


  const urlParams = new URLSearchParams(window.location.search);
  const targetId = urlParams.get('id');
  if (targetId) {
    const targetEv = cachedUserEvents.find(e => e.id === targetId);
    if (targetEv) {
      openPublicRosterModal(targetEv);
    }
  }
}

async function openRegistrationModal(ev) {
  if (!State.user?.game_username) {
    const pData = await api('/api/user/profile');
    if (pData && pData.profile && pData.profile.game_username) {
      if (!State.user) State.user = {};
      State.user.game_username = pData.profile.game_username;
    }
  }

  const userIgn = State.user?.game_username?.trim();
  if (!userIgn) {
    showModal(
      'Player card required',
      `<p style="font-size:0.95rem; line-height:1.5;">Set your <strong>in-game name</strong> on your profile before registering for events.</p>
       <p style="font-size:0.88rem; color:var(--text-muted); margin-top:8px;">Go to <strong>My Profile</strong> to set it.</p>`,
      () => {
        closeModal();
        navigate('user-profile');
      },
      null,
      'Go to My Profile',
      'Cancel'
    );
    return;
  }

  const backdrop = el('div', 'modal-backdrop');

  const modal = el('div', 'modal');
  modal.style.maxWidth = '600px';

  const myReg = ev.my_registration;
  const roles = ev.event_roles || [];
  const fields = ev.custom_fields || [];
  const myResponses = ev.my_responses || {};

  const serverIconHtml = ev.guild_icon
    ? `<img src="${escHtml(ev.guild_icon)}" alt="Icon" style="width:20px; height:20px; border-radius:50%; object-fit:cover;" />`
    : '';

  const rolesHtml = roles.length > 0 ? roles.map((r, idx) => {
    const isSelected = myReg?.role_selected === r.name || (idx === 0 && !myReg);
    const isFull = r.is_full;
    const roleIconHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
      ? `<img src="${escHtml(r.emoji)}" alt="Role Icon" style="width:22px; height:22px; border-radius:4px; object-fit:cover;" data-error="user.events.icon-fallback" />`
      : `<span style="font-size:1.2rem;">${escHtml(r.emoji || '')}</span>`;

    return `
      <label class="role-option ${isSelected ? 'selected' : ''}">
        <div class="role-option-main">
          <input type="radio" name="event-role-radio" value="${escHtml(r.name)}" ${isSelected ? 'checked' : ''}>
          ${roleIconHtml}
          <span style="font-weight:600;">${escHtml(r.name)}</span>
        </div>
        <span class="role-option-slots ${isFull ? 'full' : ''}">
          ${r.max_slots > 0 ? `${r.current_slots}/${r.max_slots} slots` : `${r.current_slots} signed up`} ${isFull ? '(Waitlist)' : ''}
        </span>
      </label>
    `;
  }).join('') : '';

  const fieldsHtml = fields.length > 0 ? fields.map(f => {
    const val = myResponses[f.id] || '';
    if (f.field_type === 'textarea') {
      return `
        <div class="form-group">
          <label class="form-label">${escHtml(f.label)} ${f.required ? '*' : ''}</label>
          <textarea class="input custom-field-input" data-fid="${escHtml(f.id)}" ${f.required ? 'required' : ''} rows="3">${escHtml(val)}</textarea>
        </div>
      `;
    }
    return `
      <div class="form-group">
        <label class="form-label">${escHtml(f.label)} ${f.required ? '*' : ''}</label>
        <input type="${f.field_type === 'number' ? 'number' : 'text'}" class="input custom-field-input" data-fid="${escHtml(f.id)}" value="${escHtml(val)}" ${f.required ? 'required' : ''}>
      </div>
    `;
  }).join('') : '';

  modal.innerHTML = `
    <div class="modal-header">
      <div>
        <h2 class="modal-title">Event Registration</h2>
        <p class="modal-subtitle">
          <span class="chip chip-brand">${serverIconHtml} <span>${escHtml(ev.guild_name || 'MoonStep Server')}</span></span>
          <span>&bull;</span>
          <span>${escHtml(ev.title)}</span>
        </p>
      </div>
      <button class="modal-close" id="reg-close" aria-label="Close">✕</button>
    </div>

    <div class="modal-body">
    <form id="event-reg-form">

      <!-- Registration Status Select -->
      <div class="form-group">
        <label class="form-label">Your Attendance Status</label>
        <select class="input" id="reg-status-select" style="width:100%; font-weight:600;">
          <option value="accepted" ${!myReg || myReg.status === 'accepted' || myReg.status === 'waitlist' ? 'selected' : ''}>Attending (Register)</option>
          <option value="tentative" ${myReg?.status === 'tentative' ? 'selected' : ''}>Tentative (Maybe)</option>
          <option value="declined" ${myReg?.status === 'declined' ? 'selected' : ''}>Declined (Not Attending)</option>
        </select>
      </div>

      <!-- Role Selection Section -->
      ${roles.length > 0 ? `
        <div class="form-group">
          <label class="form-label">Select Registration Role</label>
          <div>${rolesHtml}</div>
        </div>
      ` : ''}

      <!-- Custom Fields Section -->
      ${fields.length > 0 ? `
        <div class="form-group" style="border-top:1px solid var(--border); padding-top:1rem;">
          <label class="form-label">Event Registration Form</label>
          <div>${fieldsHtml}</div>
        </div>
      ` : ''}

      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="reg-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Submit Registration</button>
      </div>
    </form>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  let cleanupModalEnhance = null;
  const closeRegModal = () => { if (cleanupModalEnhance) cleanupModalEnhance(); closeBackdrop(backdrop); };
  cleanupModalEnhance = enhanceModal(backdrop, closeRegModal);
  modal.querySelector('#reg-close').addEventListener('click', closeRegModal);
  modal.querySelector('#reg-cancel').addEventListener('click', closeRegModal);

  modal.querySelector('#event-reg-form').addEventListener('submit', async (e) => {
    e.preventDefault();




    const submitBtn = modal.querySelector('#event-reg-form button[type="submit"]');
    if (submitBtn && submitBtn.disabled) return;
    const originalLabel = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting…';
    }

    const status = modal.querySelector('#reg-status-select').value;
    const selectedRoleEl = modal.querySelector('input[name="event-role-radio"]:checked');
    const role_selected = selectedRoleEl ? selectedRoleEl.value : null;

    const form_responses = {};
    modal.querySelectorAll('.custom-field-input').forEach(inp => {
      form_responses[inp.dataset.fid] = inp.value.trim();
    });

    const res = await api(`/api/user-events/${ev.id}/register`, {
      method: 'POST',
      body: JSON.stringify({ status, role_selected, form_responses })
    });

    if (res && res.success) {
      if (res.status === 'waitlist') {
        toast('Event full — you have been placed on the waitlist', 'info');
      } else if (res.approval_status === 'pending') {
        toast('Registration submitted! Pending host approval.', 'info');
      } else {
        toast('Registration updated');
      }
    } else {
      toast(res?.error || 'Failed to submit registration.', 'error');
    }
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = originalLabel;
    }
    closeRegModal();
    renderUserEvents();
  });
}

export async function openPublicRosterModal(ev) {
  const backdrop = el('div', 'modal-backdrop');

  const modal = el('div', 'modal');
  modal.style.maxWidth = '680px';

  const serverIconHtml = ev.guild_icon
    ? `<img src="${escHtml(ev.guild_icon)}" alt="Icon" style="width:20px; height:20px; border-radius:50%; object-fit:cover;" />`
    : '';

  const tourneyBtnModalHtml = ev.event_type === 'tournament'
    ? `<a href="/tournament/${escHtml(ev.id)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-danger">Tournament Bracket ↗</a>`
    : '';

  modal.innerHTML = `
    <div class="modal-header" style="flex-wrap:wrap;">
      <div>
        <div class="chip chip-brand">${serverIconHtml} <span>${escHtml(ev.guild_name || 'MoonStep Server')}</span></div>
        <h2 class="modal-title">${escHtml(ev.title)} — Event roster</h2>
      </div>
      <div class="modal-header-actions">
        ${tourneyBtnModalHtml}
        <a href="/roster/${escHtml(ev.id)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary" title="Open public shareable web page in a new tab">
          Shareable link
        </a>
        <button class="btn btn-sm btn-secondary" id="btn-copy-roster-link" title="Copy Shareable Link">Copy Link</button>
        <button class="modal-close" id="roster-close" aria-label="Close">✕</button>
      </div>
    </div>

    <div class="modal-body" id="public-roster-content">
      <div class="loading-spinner-wrap" style="padding:2rem;"><div class="loading-spinner"></div><p>Loading roster...</p></div>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  let cleanupModalEnhance = null;
  const closeModal = () => { if (cleanupModalEnhance) cleanupModalEnhance(); closeBackdrop(backdrop); };
  cleanupModalEnhance = enhanceModal(backdrop, closeModal);
  modal.querySelector('#roster-close').addEventListener('click', closeModal);

  modal.querySelector('#btn-copy-roster-link')?.addEventListener('click', () => {
    const shareUrl = `${window.location.origin}/roster/${ev.id}`;
    navigator.clipboard.writeText(shareUrl).then(() => {
      toast('Shareable roster link copied to clipboard');
    }).catch(() => {
      prompt('Shareable Roster Link:', shareUrl);
    });
  });


  const details = await api(`/api/events/${ev.id}/roster`);
  const rosterContent = modal.querySelector('#public-roster-content');

  if (!details || !details.event) {


    rosterMissingIds.add(ev.id);
    rosterCheckedIds.add(ev.id);
    const grid = $('user-events-grid');
    if (grid) applyRosterFlags(grid);
    rosterContent.innerHTML = '<div class="empty-state" style="color:var(--danger)"><div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div><div class="empty-title">Event Not Found</div><div class="empty-sub">This event no longer exists — its roster was removed.</div></div>';
    return;
  }

  const { eventRoles = [], participants = [] } = details;

  const accepted = participants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved');
  const waitlist = participants.filter(p => p.status === 'waitlist');
  const tentative = participants.filter(p => p.status === 'tentative');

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

  rosterContent.innerHTML = html;
}
