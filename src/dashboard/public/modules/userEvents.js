import { $, el, api, State, toast, showModal, closeModal, initIcons } from '../core.js';
import { escHtml, navigate } from '../app.js';

let cachedUserEvents = [];
let currentFilter = 'all';
let selectedServerFilter = 'all';

let renderToken = 0;

export async function renderUserEvents() {
  const container = $('page-content');
  if (!container) return;

  const currentToken = ++renderToken;
  container.innerHTML = '<div class="card" style="padding:30px; text-align:center;">Loading community events...</div>';

  cachedUserEvents = await api('/api/user-events') || [];
  if (currentToken !== renderToken) return;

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
    const gName = e.guild_name; // null if unresolvable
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
    `<option value="${s.id}" ${selectedServerFilter === s.id ? 'selected' : ''}>🏰 ${escHtml(s.name)}</option>`
  ).join('');

  // Header Card
  const header = el('div', 'card mb-3');
  header.style.marginBottom = '20px';
  header.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:16px;">
      <div>
        <div class="section-title" style="font-size:1.4rem; font-weight:700;">📅 Community Events & Signups</div>
        <p class="text-secondary text-sm" style="margin-top:4px;">Browse upcoming server events, register with your preferred role, and manage your signups.</p>
      </div>
      <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
        ${uniqueServers.length > 1 ? `
          <div style="display:flex; align-items:center; gap:6px;">
            <label style="font-size:0.88rem; font-weight:600;">Server:</label>
            <select id="user-event-server-select" class="input" style="padding:6px 10px; border-radius:6px; background:var(--bg-input,#1a1b1e); color:var(--text-normal,#fff); border:1px solid var(--border,#333); font-size:0.88rem; min-width:160px;">
              <option value="all" ${selectedServerFilter === 'all' ? 'selected' : ''}>All Servers (${cachedUserEvents.length})</option>
              ${serverSelectOptionsHtml}
            </select>
          </div>
        ` : ''}
        <button class="btn ${currentFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" id="btn-filter-all">Upcoming Events (${cachedUserEvents.filter(e => (e.start_time || e.timestamp) >= Date.now() || e.status === 'paused' || (e.recurrence_type && e.recurrence_type !== 'none')).length})</button>
        <button class="btn ${currentFilter === 'registered' ? 'btn-primary' : 'btn-secondary'}" id="btn-filter-mine">
          My Signups (${cachedUserEvents.filter(e => e.my_registration).length})
        </button>
        <button class="btn ${currentFilter === 'history' ? 'btn-primary' : 'btn-secondary'}" id="btn-filter-history">
          📜 Event History (${cachedUserEvents.filter(e => (e.start_time || e.timestamp) < Date.now() && e.status !== 'paused').length})
        </button>
      </div>
    </div>
  `;
  container.appendChild(header);

  // Events Container Grid
  const eventsGrid = el('div');
  eventsGrid.id = 'user-events-grid';
  eventsGrid.style.cssText = 'display:grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap:20px;';
  container.appendChild(eventsGrid);

  // Bind Server Filter Listener
  const serverSel = $('user-event-server-select');
  if (serverSel) {
    serverSel.addEventListener('change', (e) => {
      selectedServerFilter = e.target.value;
      renderEventsList();
    });
  }

  // Filter Event Listeners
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

  renderEventsList();
  initIcons();
}

function formatBrowserLocalTime(ts) {
  if (!ts) return 'TBD';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return 'TBD';

  const day = String(d.getDate()).padStart(2, '0');
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = monthNames[d.getMonth()];
  const year = d.getFullYear();
  let timeStr = '';
  try {
    timeStr = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  } catch (_) {
    timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  let tzName = '';
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(d);
    const tzPart = parts.find(p => p.type === 'timeZoneName');
    if (tzPart) tzName = tzPart.value;
  } catch (e) {}

  return `${day} ${month} ${year}, ${timeStr}${tzName ? ' (' + tzName + ')' : ''}`;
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
      return (isPast && e.status !== 'paused') || e.status === 'completed' || e.status === 'cancelled' || e.status === 'deleted';
    });
  } else if (currentFilter === 'registered') {
    filtered = filtered.filter(e => e.my_registration && e.my_registration.status !== 'declined');
  } else {
    // 'all' = Upcoming or active or paused events
    filtered = filtered.filter(e => {
      if (e.status === 'completed' || e.status === 'cancelled' || e.status === 'deleted') return false;
      const isPast = (e.start_time || e.timestamp) < now;
      return !isPast || e.status === 'paused' || (e.recurrence_type && e.recurrence_type !== 'none');
    });
  }

  // Sort History newest-first, Active soonest-first
  filtered.sort((a, b) => {
    const tA = a.start_time || a.timestamp;
    const tB = b.start_time || b.timestamp;
    return currentFilter === 'history' ? (tB - tA) : (tA - tB);
  });

  if (filtered.length === 0) {
    grid.style.display = 'block';
    const noEventsMsg = currentFilter === 'history' 
      ? 'No past event history recorded yet.' 
      : (currentFilter === 'registered' ? 'You have not registered for any upcoming events yet.' : 'There are currently no active events scheduled.');
    grid.innerHTML = `
      <div class="card" style="padding:40px; text-align:center;">
        <div style="font-size:2.5rem; margin-bottom:10px;">📅</div>
        <h3 style="font-size:1.2rem; font-weight:700;">${currentFilter === 'history' ? 'No Past Event History' : (currentFilter === 'registered' ? 'No Active Event Signups' : 'No Upcoming Events')}</h3>
        <p class="text-secondary text-sm" style="margin-top:4px;">${noEventsMsg}</p>
      </div>
    `;
    return;
  }

  grid.style.display = 'grid';
  filtered.forEach(ev => {
    const card = el('div', 'card');
    card.style.cssText = 'display:flex; flex-direction:column; justify-space-between; padding:0; overflow:hidden; border-radius:12px; position:relative;';

    const startTimeStr = formatBrowserLocalTime(ev.start_time || ev.timestamp);
    const capacityStr = ev.max_participants > 0 ? `${ev.participant_count}/${ev.max_participants}` : `${ev.participant_count} (Unlimited)`;
    const isFull = ev.is_full;
    const myReg = ev.my_registration;

    // Color Coding Logic for History & Active Cards:
    // 🟢 Green Hue: Signed Up & Accepted
    // 🟡 Yellow Hue: Missed Event (Did not register / Tentative)
    // 🔴 Red Hue: Suspended / Paused / On Hold
    let cardBgStyle = 'background:var(--bg-surface, #1e1f22); border:1px solid var(--border,#333);';

    let statusBadge = '<span class="badge secondary">Not Registered</span>';
    if (ev.status === 'paused') {
      statusBadge = '<span class="badge danger" style="background:rgba(231,76,60,0.2); color:#e74c3c; border:1px solid rgba(231,76,60,0.4);">⏸️ Suspended / Paused</span>';
      cardBgStyle = 'background: rgba(231, 76, 60, 0.08); border: 1px solid rgba(231, 76, 60, 0.35); box-shadow: 0 4px 20px rgba(231, 76, 60, 0.08);';
    } else if (myReg && myReg.status === 'accepted') {
      if (myReg.approval_status === 'pending') {
        statusBadge = '<span class="badge warning">⏳ Pending Approval</span>';
      } else {
        statusBadge = `<span class="badge success" style="background:rgba(46,204,113,0.2); color:#2ecc71; border:1px solid rgba(46,204,113,0.4);">✅ Signed Up${myReg.role_selected ? `: ${escHtml(myReg.role_selected)}` : ''}</span>`;
      }
      cardBgStyle = 'background: rgba(46, 204, 113, 0.08); border: 1px solid rgba(46, 204, 113, 0.35); box-shadow: 0 4px 20px rgba(46, 204, 113, 0.08);';
    } else if (currentFilter === 'history') {
      statusBadge = '<span class="badge warning" style="background:rgba(241,196,15,0.2); color:#f39c12; border:1px solid rgba(241,196,15,0.4);">⚠️ Missed Event</span>';
      cardBgStyle = 'background: rgba(241, 196, 15, 0.08); border: 1px solid rgba(241, 196, 15, 0.35); box-shadow: 0 4px 20px rgba(241, 196, 15, 0.08);';
    } else if (myReg) {
      if (myReg.status === 'waitlist') {
        statusBadge = '<span class="badge warning">⏳ On Waitlist</span>';
      } else if (myReg.status === 'tentative') {
        statusBadge = '<span class="badge info">❓ Tentative (Maybe)</span>';
      } else if (myReg.status === 'declined') {
        statusBadge = '<span class="badge secondary">❌ Declined</span>';
      }
    }

    card.style.cssText = `display:flex; flex-direction:column; justify-space-between; padding:0; overflow:hidden; border-radius:12px; position:relative; ${cardBgStyle}`;

    const rolesChips = (ev.event_roles || []).map(r => {
      const slotText = r.max_slots > 0 ? `${r.current_slots}/${r.max_slots}` : `${r.current_slots}`;
      const isMyRole = myReg?.role_selected === r.name;
      const isRoleFull = r.is_full;
      const roleIconHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
        ? `<img src="${escHtml(r.emoji)}" alt="Role Icon" style="width:16px; height:16px; border-radius:4px; object-fit:cover; display:inline-block; vertical-align:middle;" />`
        : (r.emoji || '🎭');

      return `<span style="font-size:0.78rem; padding:3px 10px; border-radius:12px; background:${isMyRole ? 'rgba(88,101,242,0.3)' : 'rgba(255,255,255,0.06)'}; border:1px solid ${isMyRole ? '#5865F2' : 'rgba(255,255,255,0.12)'}; color:${isRoleFull ? 'var(--text-muted)' : '#fff'}; display:inline-flex; align-items:center; gap:4px;">
        ${roleIconHtml} <strong>${escHtml(r.name)}</strong> (${slotText})
      </span>`;
    }).join(' ');

    const serverIconHtml = ev.guild_icon 
      ? `<img src="${escHtml(ev.guild_icon)}" alt="Icon" style="width:18px; height:18px; border-radius:50%; object-fit:cover; display:inline-block; vertical-align:middle;" />` 
      : '🏰';

    let recurrenceBadge = '';
    if (ev.recurrence_type && ev.recurrence_type !== 'none') {
      const daysStr = Array.isArray(ev.recurrence_days) && ev.recurrence_days.length > 0 ? ` (${ev.recurrence_days.join(', ')})` : '';
      const weeksStr = ev.recurrence_weeks > 0 ? ` for ${ev.recurrence_weeks} weeks` : ' (Indefinitely)';
      recurrenceBadge = `<div style="font-size:0.8rem; color:#3498db; font-weight:600; display:flex; align-items:center; gap:4px; margin-bottom:8px;">🔄 Repeats ${escHtml(ev.recurrence_type)}${escHtml(daysStr)}${escHtml(weeksStr)}</div>`;
    }

    const isPaused = ev.status === 'paused';
    const signupBtnHtml = isPaused
      ? `<button class="btn btn-secondary" disabled style="flex:1; opacity:0.6; cursor:not-allowed;">⏸️ Signups On Hold</button>`
      : `<button class="btn btn-primary btn-signup-event" data-id="${ev.id}" style="flex:1;">${myReg ? '✏️ Edit Signup' : '📝 Register Now'}</button>`;

    const tourneyBtnHtml = ev.event_type === 'tournament'
      ? `<a href="/tournament/${ev.id}" target="_blank" class="btn btn-primary" style="background:#e74c3c; border-color:#e74c3c; text-decoration:none; display:inline-flex; align-items:center; justify-content:center; gap:4px; font-weight:700;" title="View Live Tournament Brackets & Matches">⚔️ Bracket ↗</a>`
      : '';

    card.innerHTML = `
      ${ev.banner_url ? `<div style="height:120px; background:url('${escHtml(ev.banner_url)}') center/cover no-repeat; border-bottom:1px solid var(--border,#333);"></div>` : ''}
      <div style="padding:18px; display:flex; flex-direction:column; flex:1; justify-content:space-between; gap:14px;">
        
        <div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; gap:8px;">
            <span style="font-size:0.82rem; font-weight:700; color:#5865F2; background:rgba(88,101,242,0.15); padding:3px 10px; border-radius:12px; border:1px solid rgba(88,101,242,0.3); display:inline-flex; align-items:center; gap:6px;">${serverIconHtml} <span>${escHtml(ev.guild_name || 'MoonStep Server')}</span></span>
            ${statusBadge}
          </div>

          <h3 style="font-size:1.15rem; font-weight:700; margin:0 0 6px;">${escHtml(ev.title)}</h3>
          
          ${recurrenceBadge}

          <div style="font-size:0.85rem; color:var(--text-muted); display:flex; flex-direction:column; gap:4px; margin-bottom:10px;">
            <div>⏰ <strong>Start:</strong> ${startTimeStr}</div>
            <div>👥 <strong>Capacity:</strong> ${capacityStr} ${isFull ? '<span style="color:#e74c3c; font-weight:700;">(FULL)</span>' : ''}</div>
          </div>

          ${ev.description ? `<p style="font-size:0.88rem; color:var(--text-normal); margin-bottom:12px; line-height:1.4;">${escHtml(ev.description)}</p>` : ''}

          ${rolesChips ? `<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">${rolesChips}</div>` : ''}
        </div>

        <div style="display:flex; gap:8px; border-top:1px solid var(--border,#333); padding-top:12px; margin-top:auto;">
          ${signupBtnHtml}
          ${tourneyBtnHtml}
          <button class="btn btn-secondary btn-view-public-roster" data-id="${ev.id}" title="View Event Roster & Signups">
            📋 Roster
          </button>
          ${myReg ? `<button class="btn btn-danger btn-cancel-signup" data-id="${ev.id}" title="Cancel Registration">🚪</button>` : ''}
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
        if (!confirm(`Cancel your registration for "${ev.title}"?`)) return;

        // Optimistic update: clear the local registration and repaint from the
        // in-memory cache (renderPageLayout, not renderUserEvents — the latter
        // refetches and would reintroduce the round-trip we are avoiding).
        const previousReg = ev.my_registration;
        ev.my_registration = null;
        renderPageLayout();

        const res = await api(`/api/user-events/${ev.id}/cancel`, { method: 'POST' });
        if (res && res.success) {
          toast('Registration canceled.');
        } else {
          // Rollback: server rejected, restore the prior registration.
          ev.my_registration = previousReg;
          renderPageLayout();
          toast('Failed to cancel registration.', 'error');
        }
      });
    }

    grid.appendChild(card);
  });

  // Auto-open roster if deep link URL query parameter `?id=EVENT_ID` is present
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
      '⚠️ Player Card / IGN Required',
      `<p style="font-size:0.95rem; line-height:1.5;">You must set your <strong>In-Game Name (IGN)</strong> on your Player Card before registering for community events.</p>
       <p style="font-size:0.88rem; color:var(--text-muted); margin-top:8px;">Please navigate to <strong>My Profile</strong> to configure your IGN.</p>`,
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

  const backdrop = el('div');
  backdrop.style.cssText = 'position:fixed; top:0; left:0; width:100vw; height:100vh; background:rgba(0,0,0,0.75); z-index:10000; display:flex; align-items:center; justify-content:center; padding:20px;';

  const modal = el('div', 'card');
  modal.style.cssText = 'max-width:600px; width:100%; max-height:90vh; overflow-y:auto; background:var(--bg-surface, #1e1f22); color:var(--text-normal, #fff); padding:24px; border-radius:12px; box-shadow:0 8px 32px rgba(0,0,0,0.6);';

  const myReg = ev.my_registration;
  const roles = ev.event_roles || [];
  const fields = ev.custom_fields || [];
  const myResponses = ev.my_responses || {};

  const serverIconHtml = ev.guild_icon 
    ? `<img src="${escHtml(ev.guild_icon)}" alt="Icon" style="width:20px; height:20px; border-radius:50%; object-fit:cover; display:inline-block; vertical-align:middle;" />` 
    : '🏰';

  const rolesHtml = roles.length > 0 ? roles.map((r, idx) => {
    const isSelected = myReg?.role_selected === r.name || (idx === 0 && !myReg);
    const isFull = r.is_full;
    const roleIconHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
      ? `<img src="${escHtml(r.emoji)}" alt="Role Icon" style="width:22px; height:22px; border-radius:4px; object-fit:cover; display:inline-block; vertical-align:middle;" />`
      : `<span style="font-size:1.2rem;">${escHtml(r.emoji || '🎭')}</span>`;

    return `
      <label style="display:flex; align-items:center; justify-content:space-between; background:rgba(255,255,255,0.04); border:1px solid ${isSelected ? '#5865F2' : 'var(--border,#333)'}; padding:10px 14px; border-radius:8px; cursor:pointer; margin-bottom:8px;">
        <div style="display:flex; align-items:center; gap:10px;">
          <input type="radio" name="event-role-radio" value="${escHtml(r.name)}" ${isSelected ? 'checked' : ''}>
          ${roleIconHtml}
          <span style="font-weight:600;">${escHtml(r.name)}</span>
        </div>
        <span style="font-size:0.8rem; color:${isFull ? '#e74c3c' : 'var(--text-muted)'}; font-weight:500;">
          ${r.max_slots > 0 ? `${r.current_slots}/${r.max_slots} slots` : `${r.current_slots} signed up`} ${isFull ? '(Waitlist)' : ''}
        </span>
      </label>
    `;
  }).join('') : '';

  const fieldsHtml = fields.length > 0 ? fields.map(f => {
    const val = myResponses[f.id] || '';
    if (f.field_type === 'textarea') {
      return `
        <div style="margin-bottom:12px;">
          <label style="display:block; font-weight:600; font-size:0.9rem; margin-bottom:4px;">${escHtml(f.label)} ${f.required ? '*' : ''}</label>
          <textarea class="input custom-field-input" data-fid="${f.id}" ${f.required ? 'required' : ''} rows="3" style="width:100%; padding:8px 12px; border-radius:6px;">${escHtml(val)}</textarea>
        </div>
      `;
    }
    return `
      <div style="margin-bottom:12px;">
        <label style="display:block; font-weight:600; font-size:0.9rem; margin-bottom:4px;">${escHtml(f.label)} ${f.required ? '*' : ''}</label>
        <input type="${f.field_type === 'number' ? 'number' : 'text'}" class="input custom-field-input" data-fid="${f.id}" value="${escHtml(val)}" ${f.required ? 'required' : ''} style="width:100%; padding:8px 12px; border-radius:6px;">
      </div>
    `;
  }).join('') : '';

  modal.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
      <div>
        <h2 style="font-size:1.3rem; font-weight:700; margin:0;">📝 Event Registration</h2>
        <p style="font-size:0.9rem; color:var(--text-normal,#fff); margin-top:4px; font-weight:600; display:flex; align-items:center; gap:6px;">
          <span style="color:#5865F2; display:inline-flex; align-items:center; gap:6px;">${serverIconHtml} <span>${escHtml(ev.guild_name || 'MoonStep Server')}</span></span>
          <span>&bull;</span>
          <span>${escHtml(ev.title)}</span>
        </p>
      </div>
      <button class="btn btn-sm btn-secondary" id="reg-close">✖</button>
    </div>

    <form id="event-reg-form">

      <!-- Registration Status Select -->
      <div style="margin-bottom:18px;">
        <label style="display:block; font-weight:600; font-size:0.95rem; margin-bottom:6px;">Your Attendance Status</label>
        <select class="input" id="reg-status-select" style="width:100%; padding:9px 12px; border-radius:6px; font-weight:600;">
          <option value="accepted" ${!myReg || myReg.status === 'accepted' || myReg.status === 'waitlist' ? 'selected' : ''}>✅ Attending (Register)</option>
          <option value="tentative" ${myReg?.status === 'tentative' ? 'selected' : ''}>❓ Tentative (Maybe)</option>
          <option value="declined" ${myReg?.status === 'declined' ? 'selected' : ''}>❌ Declined (Not Attending)</option>
        </select>
      </div>

      <!-- Role Selection Section -->
      ${roles.length > 0 ? `
        <div style="margin-bottom:18px;">
          <label style="display:block; font-weight:600; font-size:0.95rem; margin-bottom:6px;">Select Registration Role</label>
          <div>${rolesHtml}</div>
        </div>
      ` : ''}

      <!-- Custom Fields Section -->
      ${fields.length > 0 ? `
        <div style="margin-bottom:18px; border-top:1px solid var(--border,#333); padding-top:14px;">
          <label style="display:block; font-weight:700; font-size:0.95rem; margin-bottom:8px;">📋 Event Registration Form</label>
          <div>${fieldsHtml}</div>
        </div>
      ` : ''}

      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:24px;">
        <button type="button" class="btn btn-secondary" id="reg-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Submit Registration</button>
      </div>
    </form>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const closeRegModal = () => { if (backdrop.isConnected) backdrop.remove(); };
  modal.querySelector('#reg-close').addEventListener('click', closeRegModal);
  modal.querySelector('#reg-cancel').addEventListener('click', closeRegModal);

  modal.querySelector('#event-reg-form').addEventListener('submit', async (e) => {
    e.preventDefault();

    const submitBtn = modal.querySelector('#event-reg-form button[type="submit"]');
    // Guard against double submission — a second POST would re-register and can
    // race the first one's waitlist/approval decision.
    if (submitBtn.disabled) return;
    submitBtn.disabled = true;
    const originalLabel = submitBtn.textContent;
    submitBtn.textContent = 'Submitting...';

    const status = modal.querySelector('#reg-status-select').value;
    const selectedRoleEl = modal.querySelector('input[name="event-role-radio"]:checked');
    const role_selected = selectedRoleEl ? selectedRoleEl.value : null;

    const form_responses = {};
    modal.querySelectorAll('.custom-field-input').forEach(inp => {
      form_responses[inp.dataset.fid] = inp.value.trim();
    });

    try {
      const res = await api(`/api/user-events/${ev.id}/register`, {
        method: 'POST',
        body: JSON.stringify({ status, role_selected, form_responses })
      });

      if (res && res.success) {
        if (res.status === 'waitlist') {
          toast('Event full — you have been placed on the waitlist!', 'info');
        } else if (res.approval_status === 'pending') {
          toast('Registration submitted! Pending host approval.', 'info');
        } else {
          toast('Registration updated!');
        }
        closeRegModal();
        renderUserEvents();
        return;
      }
    } finally {
      // Only reached when the modal stayed open (failure path) — re-enable so
      // the user can correct and retry instead of facing a dead button.
      if (submitBtn.isConnected) {
        submitBtn.disabled = false;
        submitBtn.textContent = originalLabel;
      }
    }
  });
}

export async function openPublicRosterModal(ev) {
  const backdrop = el('div');
  backdrop.style.cssText = 'position:fixed; top:0; left:0; width:100vw; height:100vh; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center; padding:20px;';

  const modal = el('div', 'card');
  modal.style.cssText = 'max-width:680px; width:100%; max-height:88vh; overflow-y:auto; background:var(--bg-surface, #1e1f22); color:var(--text-normal, #fff); padding:24px; border-radius:12px; box-shadow:0 8px 32px rgba(0,0,0,0.6);';

  const serverIconHtml = ev.guild_icon 
    ? `<img src="${escHtml(ev.guild_icon)}" alt="Icon" style="width:20px; height:20px; border-radius:50%; object-fit:cover; display:inline-block; vertical-align:middle;" />` 
    : '🏰';

  const tourneyBtnModalHtml = ev.event_type === 'tournament'
    ? `<a href="/tournament/${ev.id}" target="_blank" class="btn btn-sm btn-primary" style="background:#e74c3c; border-color:#e74c3c; display:inline-flex; align-items:center; gap:6px; text-decoration:none; font-weight:600; padding:6px 12px; border-radius:6px;">⚔️ Tournament Bracket ↗</a>`
    : '';

  modal.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px; border-bottom:1px solid var(--border,#333); padding-bottom:12px; gap:12px; flex-wrap:wrap;">
      <div>
        <div style="font-size:0.82rem; font-weight:700; color:#5865F2; display:inline-flex; align-items:center; gap:6px; margin-bottom:4px;">${serverIconHtml} <span>${escHtml(ev.guild_name || 'MoonStep Server')}</span></div>
        <h2 style="font-size:1.25rem; font-weight:700; margin:0;">📋 ${escHtml(ev.title)} — Event Roster</h2>
      </div>
      <div style="display:flex; align-items:center; gap:8px;">
        ${tourneyBtnModalHtml}
        <a href="/roster/${ev.id}" target="_blank" class="btn btn-sm btn-primary" style="display:inline-flex; align-items:center; gap:6px; text-decoration:none; font-weight:600; padding:6px 12px; border-radius:6px;" title="Open public shareable web page in a new tab">
          🔗 Shareable Link ↗
        </a>
        <button class="btn btn-sm btn-secondary" id="btn-copy-roster-link" title="Copy Shareable Link" style="padding:6px 10px;">📋 Copy Link</button>
        <button class="btn btn-sm btn-secondary" id="roster-close">✖</button>
      </div>
    </div>

    <div id="public-roster-content" style="padding:10px 0;">
      <div style="text-align:center; color:var(--text-muted); padding:20px;">Loading event roster...</div>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const closeModal = () => { if (backdrop.isConnected) backdrop.remove(); };
  modal.querySelector('#roster-close').addEventListener('click', closeModal);

  modal.querySelector('#btn-copy-roster-link')?.addEventListener('click', () => {
    const shareUrl = `${window.location.origin}/roster/${ev.id}`;
    navigator.clipboard.writeText(shareUrl).then(() => {
      toast('📋 Shareable roster link copied to clipboard!');
    }).catch(() => {
      prompt('Shareable Roster Link:', shareUrl);
    });
  });

  // Fetch event roster details via public endpoint (no auth required)
  const details = await api(`/api/events/${ev.id}/roster`);
  const rosterContent = modal.querySelector('#public-roster-content');

  if (!details || !details.event) {
    rosterContent.innerHTML = '<div style="text-align:center; color:#e74c3c; padding:20px;">Failed to load roster details.</div>';
    return;
  }

  const { eventRoles = [], participants = [] } = details;

  const accepted = participants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved');
  const waitlist = participants.filter(p => p.status === 'waitlist');
  const tentative = participants.filter(p => p.status === 'tentative');

  let html = `
    <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:12px; margin-bottom:18px; text-align:center;">
      <div style="background:rgba(46,204,113,0.12); border:1px solid rgba(46,204,113,0.3); border-radius:8px; padding:10px;">
        <div style="font-size:1.4rem; font-weight:800; color:#2ecc71;">${accepted.length}</div>
        <div style="font-size:0.78rem; font-weight:600; color:var(--text-muted);">Accepted</div>
      </div>
      <div style="background:rgba(230,126,34,0.12); border:1px solid rgba(230,126,34,0.3); border-radius:8px; padding:10px;">
        <div style="font-size:1.4rem; font-weight:800; color:#e67e22;">${waitlist.length}</div>
        <div style="font-size:0.78rem; font-weight:600; color:var(--text-muted);">Waitlist</div>
      </div>
      <div style="background:rgba(52,152,219,0.12); border:1px solid rgba(52,152,219,0.3); border-radius:8px; padding:10px;">
        <div style="font-size:1.4rem; font-weight:800; color:#3498db;">${tentative.length}</div>
        <div style="font-size:0.78rem; font-weight:600; color:var(--text-muted);">Tentative</div>
      </div>
    </div>
  `;

  if (eventRoles.length > 0) {
    html += `<h4 style="font-size:1rem; font-weight:700; margin-bottom:10px;">🎭 Signed-Up Classes & Roles</h4>`;
    eventRoles.forEach(r => {
      const roleParticipants = accepted.filter(p => p.role_selected === r.name);
      const roleIconHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
        ? `<img src="${escHtml(r.emoji)}" alt="Icon" style="width:18px; height:18px; border-radius:4px; object-fit:cover; display:inline-block; vertical-align:middle;" />`
        : (r.emoji || '🎭');

      const maxStr = r.max_slots > 0 ? `(${roleParticipants.length}/${r.max_slots})` : `(${roleParticipants.length})`;
      
      html += `
        <div style="background:rgba(255,255,255,0.03); border:1px solid var(--border,#333); border-radius:8px; padding:12px; margin-bottom:10px;">
          <div style="font-weight:700; font-size:0.92rem; display:flex; align-items:center; gap:6px; margin-bottom:8px;">
            ${roleIconHtml} <span>${escHtml(r.name)}</span> <span style="font-size:0.78rem; color:var(--text-muted);">${maxStr}</span>
          </div>
          ${roleParticipants.length > 0 ? `
            <div style="display:flex; flex-wrap:wrap; gap:8px;">
              ${roleParticipants.map(p => `
                <span style="font-size:0.82rem; background:rgba(88,101,242,0.15); border:1px solid rgba(88,101,242,0.3); padding:4px 10px; border-radius:12px; display:inline-flex; align-items:center; gap:4px;">
                  👤 ${escHtml(p.username)} ${p.check_in_time ? '📍' : ''}
                </span>
              `).join('')}
            </div>
          ` : '<span style="font-size:0.8rem; color:var(--text-muted); italic;">No participants signed up for this role yet.</span>'}
        </div>
      `;
    });
  } else {
    html += `
      <div style="background:rgba(255,255,255,0.03); border:1px solid var(--border,#333); border-radius:8px; padding:14px; margin-bottom:12px;">
        <h4 style="font-size:0.95rem; font-weight:700; margin:0 0 8px;">👥 Registered Members</h4>
        ${accepted.length > 0 ? `
          <div style="display:flex; flex-wrap:wrap; gap:8px;">
            ${accepted.map(p => `<span style="font-size:0.82rem; background:rgba(88,101,242,0.15); border:1px solid rgba(88,101,242,0.3); padding:4px 10px; border-radius:12px;">👤 ${escHtml(p.username)}</span>`).join('')}
          </div>
        ` : '<span style="font-size:0.8rem; color:var(--text-muted);">No signups yet.</span>'}
      </div>
    `;
  }

  rosterContent.innerHTML = html;
}
