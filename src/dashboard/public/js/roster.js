document.addEventListener('DOMContentLoaded', function () {
  function enable(link) {
    if (link.dataset.mediaOnload) link.media = link.dataset.mediaOnload;
  }
  document.querySelectorAll('link[data-media-onload]').forEach(function (link) {
    if (link.sheet) {
      enable(link);
    } else {
      link.addEventListener('load', function () { enable(link); });
    }
  });
});



document.addEventListener('click', function (ev) {
  const target = ev.target;
  if (!target || typeof target.closest !== 'function') return;
  const el = target.closest('[data-click]');
  if (el && el.getAttribute('data-click') === 'roster.retry') location.reload();
}, false);

(async function() {

  const pathParts = window.location.pathname.split('/').filter(Boolean);
  const urlParams = new URLSearchParams(window.location.search);
  const eventId = pathParts[1] || urlParams.get('id');

  document.getElementById('roster-back-manage')?.addEventListener('click', (event) => {
    let sameSiteManage = false;
    try {
      const ref = document.referrer ? new URL(document.referrer) : null;
      sameSiteManage = Boolean(ref) && ref.origin === window.location.origin && /\/manage/.test(ref.pathname);
    } catch {}
    if (sameSiteManage && window.history.length > 1) {
      event.preventDefault();
      window.history.back();
    }
  });

  const root = document.getElementById('roster-root');

  if (!eventId) {
    root.innerHTML = `<div class="state-card"><div class="icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div><h2>No Event Specified</h2><p>No event ID found in the URL.</p></div>`;
    return;
  }

  let data;
  let retries = 0;
  while (!data && retries < 15) {
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/roster?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' }
      });
      if (!root.isConnected) return;
      if (res.status === 404) {


        root.innerHTML = `<div class="state-card"><div class="icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div><h2>Event Not Found</h2><p>This event no longer exists or has been deleted, so this roster link is outdated.</p></div>`;
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) throw new Error('Invalid content type');
      data = await res.json();
    } catch (err) {
      retries++;
      if (retries < 15) {
        root.innerHTML = `<div class="state-card"><div class="icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg></div><h2>Server Restarting...</h2><p>Connecting to the roster server (attempt ${retries}/15)...</p><button class="btn btn-primary" style="margin-top:12px;" data-click="roster.retry">↻ Retry</button></div>`;
        await new Promise(r => setTimeout(r, 2000));
        if (!root.isConnected) return;
      } else {
        root.innerHTML = `<div class="state-card"><div class="icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div><h2>Could Not Load Roster</h2><p>The roster server didn't respond. Please try again in a moment.</p><button class="btn btn-primary" style="margin-top:12px;" data-click="roster.retry">↻ Retry</button></div>`;
        return;
      }
    }
  }

  const { event, participants = [], eventRoles = [] } = data;

  const backManageEl = document.getElementById('roster-back-manage');
  if (backManageEl) {
    backManageEl.hidden = data.canManage !== true;
  }

  document.title = `${event.title} — Event Roster`;

  // Past signups: newest signup first. Accepts ms, seconds or ISO/date strings.
  function signupTimeMs(value) {
    if (value === null || value === undefined || value === '') return 0;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return 0;
      return value < 1e12 ? value * 1000 : value;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return 0;
      if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
        const num = Number(trimmed);
        if (!Number.isFinite(num)) return 0;
        return num < 1e12 ? num * 1000 : num;
      }
      const parsed = Date.parse(trimmed);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    if (value instanceof Date) {
      const ms = value.getTime();
      return Number.isFinite(ms) ? ms : 0;
    }
    return 0;
  }
  function participantTimeMs(p) {
    for (const key of ['timestamp', 'created_at', 'updated_at']) {
      const ms = signupTimeMs(p && p[key]);
      if (ms) return ms;
    }
    return 0;
  }
  const orderedParticipants = participants.slice().sort((a, b) => {
    const diff = participantTimeMs(b) - participantTimeMs(a);
    if (diff) return diff;
    return String(a && a.id || '').localeCompare(String(b && b.id || ''));
  });
  const accepted  = orderedParticipants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved');
  // Waitlist is a queue: oldest signup first (FIFO).
  const waitlist = participants
    .filter(p => p.status === 'waitlist')
    .slice()
    .sort((a, b) => {
      const diff = participantTimeMs(a) - participantTimeMs(b);
      if (diff) return diff;
      return String(a && a.id || '').localeCompare(String(b && b.id || ''));
    });
  const tentative = orderedParticipants.filter(p => p.status === 'tentative');


  function fmtTime(ts) {
    if (!ts) return 'TBD';
    const d = new Date(ts);
    if (isNaN(d)) return 'TBD';
    return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function esc(s) {
    if (typeof window.escapeHtml === 'function') return window.escapeHtml(s);
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }


  function computeEventStatus(ev) {
    const s = String(ev?.status || '').toLowerCase();
    const now = Date.now();
    const startMs = signupTimeMs(ev?.start_time ?? ev?.timestamp);
    const endMs = signupTimeMs(ev?.end_time);
    if (['completed', 'ended', 'archived', 'finished', 'cancelled'].includes(s)) {
      return { label: 'Finished', cls: 'status-chip finished' };
    }
    if (endMs > 0 && now >= endMs) {
      return { label: 'Finished', cls: 'status-chip finished' };
    }
    if (s === 'paused') {
      return { label: 'Paused', cls: 'status-chip paused' };
    }
    if (['in_progress', 'live', 'active'].includes(s)) {
      return { label: 'Live', cls: 'status-chip live' };
    }
    if (startMs > 0 && now < startMs) {
      return { label: 'Upcoming', cls: 'status-chip upcoming' };
    }
    if (['upcoming', 'scheduled'].includes(s) && startMs === 0) {
      return { label: 'Upcoming', cls: 'status-chip upcoming' };
    }
    return { label: 'Live', cls: 'status-chip live' };
  }

  const statusInfo = computeEventStatus(event);
  const statusClass = statusInfo.cls;
  const statusLabel = statusInfo.label;


  const slotsChip = event.max_participants > 0
    ? `<span class="meta-chip">${accepted.length} / ${event.max_participants} slots</span>`
    : `<span class="meta-chip">${accepted.length} signed up</span>`;


  const eventCardHtml = `
    <div class="event-card">
      <div class="event-server">Community Event</div>
      <div class="event-title">${esc(event.title)}</div>
      ${event.description ? `<div class="event-desc">${esc(event.description)}</div>` : ''}
      <div class="event-meta">
        <span class="${statusClass}">${statusLabel}</span>
        ${event.start_time ? `<span class="meta-chip">${esc(fmtTime(event.start_time))}</span>` : ''}
        ${slotsChip}
      </div>
    </div>
  `;


  const statsHtml = `
    <div class="stats-row">
      <div class="stat-box stat-accepted"><div class="stat-num">${accepted.length}</div><div class="stat-label">Accepted</div></div>
      <div class="stat-box stat-waitlist"><div class="stat-num">${waitlist.length}</div><div class="stat-label">Waitlist</div></div>
      <div class="stat-box stat-tentative"><div class="stat-num">${tentative.length}</div><div class="stat-label">Tentative</div></div>
    </div>
  `;


  let rosterHtml = '';
  if (eventRoles.length > 0) {
    rosterHtml += `<div class="section-title">Signed-Up Classes &amp; Roles</div>`;
    for (const role of eventRoles) {
      const roleParticipants = accepted.filter(p => p.role_selected === role.name);
      const isFull = role.max_slots > 0 && roleParticipants.length >= role.max_slots;
      const slotsText = role.max_slots > 0
        ? `${roleParticipants.length}/${role.max_slots} slots${isFull ? ' · Full' : ''}`
        : `${roleParticipants.length} signed up`;
      const roleIconHtml = role.emoji && (role.emoji.startsWith('http') || role.emoji.startsWith('/uploads') || role.emoji.startsWith('data:'))
        ? `<img src="${esc(role.emoji)}" alt="Icon" />`
        : `<span class="emoji">${esc(role.emoji || '')}</span>`;
      const chips = roleParticipants.map(p => `
        <span class="p-chip ${p.check_in_time ? 'checked-in' : ''}">
          ${esc(p.username)}${p.check_in_time ? ' (checked in)' : ''}
        </span>
      `).join('');
      rosterHtml += `
        <div class="role-block">
          <div class="role-header">
            <div class="role-name">${roleIconHtml}<span>${esc(role.name)}</span></div>
            <span class="role-slots ${isFull ? 'full' : ''}">${slotsText}</span>
          </div>
          <div class="participants">
            ${roleParticipants.length > 0 ? chips : '<span class="empty-msg">No participants for this role yet.</span>'}
          </div>
        </div>
      `;
    }
  } else if (accepted.length > 0 || participants.length > 0) {
    rosterHtml += `<div class="section-title">Registered Members</div>`;
    rosterHtml += `<div class="role-block"><div class="participants">`;
    if (accepted.length > 0) {
      rosterHtml += accepted.map(p => `
        <span class="p-chip ${p.check_in_time ? 'checked-in' : ''}">${esc(p.username)}${p.check_in_time ? ' (checked in)' : ''}</span>
      `).join('');
    } else {
      rosterHtml += `<span class="empty-msg">No signups yet.</span>`;
    }
    rosterHtml += `</div></div>`;
  } else {
    rosterHtml += `<div class="role-block"><span class="empty-msg" style="display:block; padding:4px 0;">No signups yet — be the first to sign up!</span></div>`;
  }


  if (waitlist.length > 0) {
    rosterHtml += `<div class="section-title" style="margin-top:20px;">Waitlist</div>`;
    rosterHtml += `<div class="role-block"><div class="participants">`;
    rosterHtml += waitlist.map(p => `<span class="p-chip">${esc(p.username)}</span>`).join('');
    rosterHtml += `</div></div>`;
  }

  if (tentative.length > 0) {
    rosterHtml += `<div class="section-title" style="margin-top:20px;">Tentative</div>`;
    rosterHtml += `<div class="role-block"><div class="participants">`;
    rosterHtml += tentative.map(p => `<span class="p-chip">${esc(p.username)}</span>`).join('');
    rosterHtml += `</div></div>`;
  }


  const ctaHtml = `
    <div class="cta-banner">
      <div class="cta-text">
        <h3>Want to join this event?</h3>
        <p>Log in to MoonStomper to sign up, pick your role, and manage your signup.</p>
      </div>
      <a class="btn-primary" href="/user-events?signup=${encodeURIComponent(event.id)}">Sign up</a>
    </div>
  `;

  root.innerHTML = eventCardHtml + statsHtml + rosterHtml + ctaHtml;
})();
